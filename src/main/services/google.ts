import http from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { noteHtmlToText } from '../../shared/noteHtml';
import { cleanName } from '../../shared/text';
import type { GoogleCalendarInfo, GoogleStatus, GoogleSyncResult } from '../../shared/types';
import { LIMITS } from '../../shared/validation';
import { AppError, now, str, type Ctx } from '../context';
import { readSettingValue, writeSettingValue } from './settings';

/**
 * Đồng bộ Google Calendar → Sự kiện tạm thời (CHỈ kéo về, quyền đọc `calendar.readonly`).
 *
 * Đăng nhập theo chuẩn OAuth cho ứng dụng desktop: mở trình duyệt mặc định, nhận mã trả về qua cổng loopback
 * 127.0.0.1 (PKCE + state), đổi lấy refresh token. Client ID / Secret do người dùng tự tạo trên Google Cloud Console
 * (xem docs/google-calendar.md). Refresh token và Client Secret được mã hóa như mật khẩu Warranty; access token chỉ giữ
 * trong bộ nhớ. Không ghi token / mã vào log.
 */

export interface GoogleEndpoints {
  authUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  apiBase: string;
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  revokeUrl: 'https://oauth2.googleapis.com/revoke',
  apiBase: 'https://www.googleapis.com/calendar/v3',
};

/** Máy chủ Google giả lập cho test / e2e — chỉ nhận địa chỉ loopback. */
export function testEndpoints(base: string): GoogleEndpoints | null {
  if (!/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(base)) return null;
  return { authUrl: `${base}/auth`, tokenUrl: `${base}/token`, revokeUrl: `${base}/revoke`, apiBase: `${base}/calendar/v3` };
}

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const CONNECT_TIMEOUT_MS = 5 * 60_000;
const MAX_EVENTS_PER_SYNC = 5000;

const KEY = {
  clientId: 'google_client_id',
  clientSecret: 'google_client_secret',
  refreshToken: 'google_refresh_token',
  account: 'google_account',
  calendars: 'google_calendar_ids',
  lastMonth: 'google_last_sync_month',
  lastAt: 'google_last_sync_at',
} as const;

export interface GoogleDeps {
  fetch: typeof fetch;
  openExternal(url: string): Promise<void>;
  endpoints: GoogleEndpoints;
  timeoutMs?: number;
}

/** Một sự kiện trong API Google Calendar (các trường app dùng). */
export interface GoogleApiEvent {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
}

export interface GoogleCalendarBatch {
  calendarId: string;
  calendarName: string;
  events: GoogleApiEvent[];
}

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function isValidMonth(month: unknown): month is string {
  return typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + days));
}

/** Sự kiện Google → các cột của temp_events (giờ theo múi giờ máy). null = bỏ qua (thiếu ngày). */
export function toLocalEvent(ev: GoogleApiEvent) {
  const s = ev.start ?? {};
  const e = ev.end ?? {};
  let date: string;
  let startTime: string | null = null;
  let endTime: string | null = null;
  let endDate: string | null = null;
  if (s.date && /^\d{4}-\d{2}-\d{2}$/.test(s.date)) {
    // Cả ngày: end.date của Google là ngày SAU ngày cuối.
    date = s.date;
    if (e.date && /^\d{4}-\d{2}-\d{2}$/.test(e.date)) {
      const last = addDays(e.date, -1);
      if (last > date) endDate = last;
    }
  } else if (s.dateTime) {
    const ds = new Date(s.dateTime);
    if (Number.isNaN(ds.getTime())) return null;
    date = localDate(ds);
    startTime = localTime(ds);
    const de = e.dateTime ? new Date(e.dateTime) : null;
    if (de && !Number.isNaN(de.getTime())) {
      endTime = localTime(de);
      if (localDate(de) !== date) endDate = localDate(de);
    }
  } else return null;
  const name = (cleanName(str(ev.summary)) || '(Không có tiêu đề)').slice(0, LIMITS.projectName);
  const link = typeof ev.htmlLink === 'string' && /^https:\/\//i.test(ev.htmlLink) ? ev.htmlLink : null;
  return {
    date,
    startTime,
    endTime,
    endDate,
    name,
    location: str(ev.location).trim().slice(0, 500),
    description: noteHtmlToText(str(ev.description)).slice(0, 5000),
    link,
  };
}

function hasLocalData(ctx: Ctx, id: string): boolean {
  return (
    (ctx.db.scalar<number>(
      `SELECT (SELECT COUNT(*) FROM temp_event_notes WHERE event_id = ?) + (SELECT COUNT(*) FROM temp_event_files WHERE event_id = ?)
       + (SELECT COUNT(*) FROM temp_event_imports WHERE event_id = ?) + (SELECT COUNT(*) FROM temp_event_brands WHERE event_id = ?)
       + (SELECT COUNT(*) FROM temp_events WHERE id = ? AND folder_path IS NOT NULL AND folder_path <> '')`,
      [id, id, id, id, id],
    ) ?? 0) > 0
  );
}

/**
 * Ghi kết quả một tháng vào Sự kiện tạm thời (một transaction). Chỉ sự kiện BẮT ĐẦU trong tháng thuộc tháng đó.
 * - Mới → thêm (STT tiếp theo). Đã có → cập nhật phần do Google quản lý; ghi chú / Hãng / file / import giữ nguyên.
 * - Không còn trên Google: không có dữ liệu local thì gỡ; có thì giữ và đánh dấu `google_deleted`.
 */
export function applyGoogleMonth(ctx: Ctx, month: string, batches: GoogleCalendarBatch[]): GoogleSyncResult {
  if (!isValidMonth(month)) throw new AppError('Tháng không hợp lệ.');
  const res: GoogleSyncResult = { month, added: 0, updated: 0, removed: 0, kept: 0, total: 0 };
  const stamp = now();
  ctx.db.tx(() => {
    for (const b of batches) {
      const seen = new Set<string>();
      for (const ev of b.events) {
        if (!ev || typeof ev.id !== 'string' || !ev.id || ev.status === 'cancelled') continue;
        const t = toLocalEvent(ev);
        if (!t || t.date.slice(0, 7) !== month || seen.has(ev.id)) continue;
        seen.add(ev.id);
        res.total++;
        const cur = ctx.db.get<Record<string, any>>('SELECT * FROM temp_events WHERE google_calendar_id = ? AND google_event_id = ?', [b.calendarId, ev.id]);
        const values = [t.name, t.date, t.startTime, t.endTime, t.endDate, t.location, t.description, t.link, b.calendarName];
        if (!cur) {
          const stt = (ctx.db.scalar<number>('SELECT COALESCE(MAX(stt), 0) FROM temp_events') ?? 0) + 1;
          ctx.db.run(
            `INSERT INTO temp_events (id, stt, name, event_date, start_time, end_time, end_date, location, description, google_link, google_calendar_name,
               note, source, google_calendar_id, google_event_id, google_deleted, synced_at, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,'','GOOGLE',?,?,0,?,?,?)`,
            [randomUUID(), stt, ...values, b.calendarId, ev.id, stamp, stamp, stamp],
          );
          res.added++;
          continue;
        }
        const before = [cur.name, cur.event_date, cur.start_time, cur.end_time, cur.end_date, cur.location, cur.description, cur.google_link, cur.google_calendar_name];
        const changed = before.some((v, i) => (v ?? null) !== (values[i] ?? null)) || !!cur.google_deleted;
        if (changed) {
          ctx.db.run(
            `UPDATE temp_events SET name = ?, event_date = ?, start_time = ?, end_time = ?, end_date = ?, location = ?, description = ?, google_link = ?,
               google_calendar_name = ?, google_deleted = 0, synced_at = ?, updated_at = ? WHERE id = ?`,
            [...values, stamp, stamp, cur.id],
          );
          res.updated++;
        } else ctx.db.run('UPDATE temp_events SET synced_at = ? WHERE id = ?', [stamp, cur.id]);
      }
      const existing = ctx.db.all<{ id: string; google_event_id: string; google_deleted: number }>(
        `SELECT id, google_event_id, google_deleted FROM temp_events WHERE source = 'GOOGLE' AND google_calendar_id = ? AND substr(event_date, 1, 7) = ?`,
        [b.calendarId, month],
      );
      for (const r of existing) {
        if (seen.has(r.google_event_id)) continue;
        if (hasLocalData(ctx, r.id)) {
          if (!r.google_deleted) {
            ctx.db.run('UPDATE temp_events SET google_deleted = 1, synced_at = ?, updated_at = ? WHERE id = ?', [stamp, stamp, r.id]);
            res.kept++;
          }
        } else {
          ctx.db.run('DELETE FROM temp_events WHERE id = ?', [r.id]);
          res.removed++;
        }
      }
    }
  });
  return res;
}

interface PendingConnect {
  cancel(): void;
}

export class GoogleCalendarClient {
  private access: { token: string; expires: number } | null = null;
  private pending: PendingConnect | null = null;

  constructor(
    private readonly ctx: Ctx,
    private readonly deps: GoogleDeps,
  ) {}

  /* ---------- cấu hình & trạng thái (app_settings) ---------- */

  private read(key: string): string {
    return readSettingValue(this.ctx, key) ?? '';
  }

  private readSecret(key: string): string {
    const v = this.read(key);
    if (!v) return '';
    try {
      return this.ctx.platform.decrypt(v);
    } catch {
      // Ví dụ: dữ liệu restore từ máy khác (DPAPI không giải mã được) → coi như chưa có.
      return '';
    }
  }

  private writeSecret(key: string, plain: string) {
    writeSettingValue(this.ctx, key, plain ? this.ctx.platform.encrypt(plain) : '');
  }

  status(): GoogleStatus {
    let calendarIds: string[] = [];
    try {
      const parsed = JSON.parse(this.read(KEY.calendars) || '[]');
      if (Array.isArray(parsed)) calendarIds = parsed.filter((x) => typeof x === 'string');
    } catch {
      calendarIds = [];
    }
    return {
      clientId: this.read(KEY.clientId),
      hasClientSecret: !!this.readSecret(KEY.clientSecret),
      connected: !!this.readSecret(KEY.refreshToken),
      account: this.read(KEY.account) || null,
      calendarIds,
      lastSyncMonth: this.read(KEY.lastMonth) || null,
      lastSyncAt: this.read(KEY.lastAt) || null,
    };
  }

  /** `clientSecret` null = giữ Secret đã lưu. Đổi Client ID thì phải kết nối lại. */
  saveConfig(clientId: unknown, clientSecret: unknown): GoogleStatus {
    const id = str(clientId).trim();
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) throw new AppError('Client ID không hợp lệ — có dạng "xxxx.apps.googleusercontent.com".');
    const secret = clientSecret === null || clientSecret === undefined ? null : str(clientSecret).trim();
    if (secret !== null && (!secret || secret.length > 200)) throw new AppError('Hãy nhập Client Secret.');
    if (secret === null && !this.readSecret(KEY.clientSecret)) throw new AppError('Hãy nhập Client Secret.');
    if (id !== this.read(KEY.clientId)) this.clearTokens();
    writeSettingValue(this.ctx, KEY.clientId, id);
    if (secret !== null) this.writeSecret(KEY.clientSecret, secret);
    return this.status();
  }

  private clearTokens() {
    this.access = null;
    this.writeSecret(KEY.refreshToken, '');
    writeSettingValue(this.ctx, KEY.account, '');
  }

  private credentials() {
    const clientId = this.read(KEY.clientId);
    const clientSecret = this.readSecret(KEY.clientSecret);
    if (!clientId || !clientSecret) throw new AppError('Chưa nhập Client ID / Client Secret của Google.');
    return { clientId, clientSecret };
  }

  /* ---------- đăng nhập ---------- */

  cancelConnect(): void {
    this.pending?.cancel();
    this.pending = null;
  }

  async connect(): Promise<GoogleStatus> {
    const { clientId, clientSecret } = this.credentials();
    this.cancelConnect();
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const state = b64url(randomBytes(16));
    const { code, redirectUri } = await this.waitForCode(state, (redirectUri) => {
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: GOOGLE_SCOPE,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        prompt: 'consent',
      });
      return `${this.deps.endpoints.authUrl}?${q}`;
    });
    const tok = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    });
    if (!tok.refresh_token) throw new AppError('Google không trả về quyền truy cập lâu dài — hãy thử kết nối lại.');
    this.writeSecret(KEY.refreshToken, String(tok.refresh_token));
    this.access = { token: String(tok.access_token), expires: Date.now() + (Number(tok.expires_in) || 3600) * 1000 };
    const cals = await this.listCalendars();
    writeSettingValue(this.ctx, KEY.account, cals.find((c) => c.primary)?.id ?? '');
    return this.status();
  }

  /** Mở trình duyệt tới trang đăng nhập Google và chờ Google chuyển về cổng loopback với mã xác nhận. */
  private waitForCode(state: string, buildUrl: (redirectUri: string) => string): Promise<{ code: string; redirectUri: string }> {
    return new Promise((resolve, reject) => {
      let done = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (err: Error | null, code?: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        server.close();
        if (this.pending === pending) this.pending = null;
        if (err) reject(err);
        else resolve({ code: code!, redirectUri });
      };
      const page = (title: string, text: string) =>
        `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui,sans-serif;padding:48px;text-align:center"><h2>${title}</h2><p>${text}</p></body>`;
      let redirectUri = '';
      const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname !== '/') {
          res.writeHead(404).end();
          return;
        }
        const send = (status: number, title: string, text: string) => {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(page(title, text));
        };
        if (url.searchParams.get('state') !== state) {
          send(400, 'Yêu cầu không hợp lệ', 'Hãy bấm "Đăng nhập Google" lại trong Personal Project Manager.');
          return;
        }
        const error = url.searchParams.get('error');
        if (error) {
          send(200, 'Chưa kết nối', 'Bạn đã hủy hoặc từ chối quyền truy cập. Có thể đóng tab này.');
          finish(new AppError(error === 'access_denied' ? 'Bạn đã từ chối quyền truy cập Google Calendar.' : `Google báo lỗi đăng nhập: ${error}.`));
          return;
        }
        const code = url.searchParams.get('code');
        if (!code) {
          send(400, 'Thiếu mã xác nhận', 'Hãy thử lại.');
          return;
        }
        send(200, 'Đã kết nối Google Calendar', 'Quay lại Personal Project Manager để chọn lịch và đồng bộ. Có thể đóng tab này.');
        finish(null, code);
      });
      const pending: PendingConnect = { cancel: () => finish(new AppError('Đã hủy đăng nhập Google.')) };
      this.pending = pending;
      server.on('error', (e) => finish(new AppError(`Không mở được cổng nhận đăng nhập: ${e.message}`)));
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        redirectUri = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
        timer = setTimeout(() => finish(new AppError('Hết thời gian chờ đăng nhập Google (5 phút) — hãy thử lại.')), this.deps.timeoutMs ?? CONNECT_TIMEOUT_MS);
        this.deps.openExternal(buildUrl(redirectUri)).catch((e) => finish(new AppError(`Không mở được trình duyệt: ${e?.message ?? e}`)));
      });
    });
  }

  async disconnect(): Promise<GoogleStatus> {
    this.cancelConnect();
    const refresh = this.readSecret(KEY.refreshToken);
    this.clearTokens();
    if (refresh) {
      // Thu hồi quyền phía Google — lỗi mạng không ảnh hưởng (token đã xóa khỏi máy).
      await this.deps
        .fetch(this.deps.endpoints.revokeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: refresh }),
        })
        .catch(() => undefined);
    }
    return this.status();
  }

  /* ---------- gọi API ---------- */

  private async tokenRequest(params: Record<string, string>): Promise<Record<string, unknown>> {
    let r: Response;
    try {
      r = await this.deps.fetch(this.deps.endpoints.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
      });
    } catch {
      throw new AppError('Không kết nối được Google — kiểm tra mạng rồi thử lại.');
    }
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.ok && data.access_token) return data;
    const code = String(data.error ?? r.status);
    if (code === 'invalid_grant' && params.grant_type === 'refresh_token') {
      this.clearTokens();
      throw new AppError('Phiên đăng nhập Google đã hết hạn hoặc bị thu hồi — hãy kết nối lại.');
    }
    if (code === 'invalid_client' || code === 'unauthorized_client') throw new AppError('Client ID / Client Secret không đúng — kiểm tra lại trong Google Cloud Console.');
    throw new AppError(`Google từ chối yêu cầu: ${String(data.error_description ?? code)}`);
  }

  private async accessToken(): Promise<string> {
    if (this.access && this.access.expires - 60_000 > Date.now()) return this.access.token;
    const refresh = this.readSecret(KEY.refreshToken);
    if (!refresh) throw new AppError('Chưa kết nối Google Calendar.');
    const { clientId, clientSecret } = this.credentials();
    const tok = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId, client_secret: clientSecret });
    this.access = { token: String(tok.access_token), expires: Date.now() + (Number(tok.expires_in) || 3600) * 1000 };
    return this.access.token;
  }

  private async apiGet(pathname: string, query: Record<string, string>, retried = false): Promise<any> {
    const token = await this.accessToken();
    let r: Response;
    try {
      r = await this.deps.fetch(`${this.deps.endpoints.apiBase}${pathname}?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      throw new AppError('Không kết nối được Google — kiểm tra mạng rồi thử lại.');
    }
    if (r.status === 401 && !retried) {
      this.access = null;
      return this.apiGet(pathname, query, true);
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new AppError(`Google Calendar báo lỗi: ${String(data?.error?.message ?? r.status)}`);
    return data;
  }

  async listCalendars(): Promise<GoogleCalendarInfo[]> {
    const out: GoogleCalendarInfo[] = [];
    let pageToken = '';
    for (let i = 0; i < 20; i++) {
      const data = await this.apiGet('/users/me/calendarList', { minAccessRole: 'reader', maxResults: '250', ...(pageToken ? { pageToken } : {}) });
      for (const c of Array.isArray(data.items) ? data.items : [])
        if (typeof c?.id === 'string')
          out.push({ id: c.id, name: str(c.summaryOverride || c.summary || c.id), primary: !!c.primary, color: typeof c.backgroundColor === 'string' ? c.backgroundColor : null });
      pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
      if (!pageToken) break;
    }
    return out.sort((a, b) => Number(b.primary) - Number(a.primary));
  }

  /** Kéo sự kiện của các lịch đã chọn trong một tháng (yyyy-mm) về Sự kiện tạm thời. */
  async syncMonth(month: unknown, calendarIds: unknown): Promise<GoogleSyncResult> {
    if (!isValidMonth(month)) throw new AppError('Hãy chọn tháng cần đồng bộ.');
    if (!Array.isArray(calendarIds) || !calendarIds.length) throw new AppError('Hãy chọn ít nhất một lịch.');
    const ids = [...new Set(calendarIds.map(String))].slice(0, 50);
    const cals = await this.listCalendars();
    const byId = new Map(cals.map((c) => [c.id, c]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw new AppError('Có lịch đã chọn không còn trong tài khoản Google — hãy chọn lại.');
    const [y, m] = month.split('-').map(Number);
    const timeMin = new Date(y, m - 1, 1).toISOString();
    const timeMax = new Date(y, m, 1).toISOString();
    const batches: GoogleCalendarBatch[] = [];
    let count = 0;
    for (const id of ids) {
      const events: GoogleApiEvent[] = [];
      let pageToken = '';
      do {
        const data = await this.apiGet(`/calendars/${encodeURIComponent(id)}/events`, {
          timeMin,
          timeMax,
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '250',
          ...(pageToken ? { pageToken } : {}),
        });
        const items = Array.isArray(data.items) ? data.items : [];
        events.push(...items);
        count += items.length;
        if (count > MAX_EVENTS_PER_SYNC) throw new AppError(`Tháng này có hơn ${MAX_EVENTS_PER_SYNC} sự kiện — hãy chọn ít lịch hơn.`);
        pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
      } while (pageToken);
      batches.push({ calendarId: id, calendarName: byId.get(id)!.name, events });
    }
    const res = applyGoogleMonth(this.ctx, month, batches);
    writeSettingValue(this.ctx, KEY.calendars, JSON.stringify(ids));
    writeSettingValue(this.ctx, KEY.lastMonth, month);
    writeSettingValue(this.ctx, KEY.lastAt, now());
    return res;
  }
}
