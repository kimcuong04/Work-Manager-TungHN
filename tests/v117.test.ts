import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ctx } from '../src/main/context';
import { Db } from '../src/main/db/database';
import { MIGRATIONS } from '../src/main/db/migrations';
import * as events from '../src/main/services/events';
import { GoogleCalendarClient, applyGoogleMonth, testEndpoints, toLocalEvent, type GoogleApiEvent } from '../src/main/services/google';
import * as master from '../src/main/services/master';
import * as notes from '../src/main/services/notes';
import { readSettingValue } from '../src/main/services/settings';
import { TEST_TODAY, makeCtx, tmpDir } from './helpers';

let ctx: Ctx;
beforeEach(async () => {
  ctx = await makeCtx();
});

/** ISO của một thời điểm theo giờ máy (test chạy được ở mọi múi giờ). */
const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const timed = (id: string, summary: string, start: string, end: string, extra: Partial<GoogleApiEvent> = {}): GoogleApiEvent => ({
  id,
  summary,
  status: 'confirmed',
  start: { dateTime: start },
  end: { dateTime: end },
  ...extra,
});

describe('Migration 17: nguồn sự kiện', () => {
  it('sự kiện cũ (schema 16) thành Local, giữ nguyên Hãng / dữ liệu', async () => {
    const f = path.join(tmpDir(), 'ppm.sqlite');
    const old = await Db.open(f, MIGRATIONS.slice(0, 16));
    old.tx(() => {
      old.run("INSERT INTO brands (id, name, sort_order, is_active, created_at, updated_at) VALUES ('b1', 'Axis', 0, 1, 't', 't')");
      old.run("INSERT INTO temp_events (id, stt, name, event_date, note, created_at, updated_at) VALUES ('e1', 1, 'Demo', '2026-11-20', '', 't', 't')");
      old.run("INSERT INTO temp_event_brands (event_id, brand_id, sort_order) VALUES ('e1', 'b1', 0)");
    });
    old.close();
    const db = await Db.open(f);
    expect(db.scalar('PRAGMA user_version')).toBe(17);
    const [e] = events.listEvents({ ...ctx, db });
    expect(e).toMatchObject({ id: 'e1', name: 'Demo', eventDate: '2026-11-20', source: 'LOCAL', google: null, brands: [{ id: 'b1', name: 'Axis' }] });
  });
});

describe('Chuyển sự kiện Google → cột của app', () => {
  it('giờ theo máy, cả ngày nhiều ngày, mô tả HTML thành chữ, không có tiêu đề', () => {
    expect(toLocalEvent(timed('a', ' Họp  khách ', at(2026, 12, 3, 9, 30), at(2026, 12, 3, 10, 45)))).toMatchObject({
      date: '2026-12-03',
      startTime: '09:30',
      endTime: '10:45',
      endDate: null,
      name: 'Họp khách',
    });
    expect(toLocalEvent({ id: 'b', start: { date: '2026-12-08' }, end: { date: '2026-12-11' } })).toMatchObject({
      date: '2026-12-08',
      startTime: null,
      endDate: '2026-12-10',
      name: '(Không có tiêu đề)',
    });
    expect(toLocalEvent({ id: 'c', start: { date: '2026-12-08' }, end: { date: '2026-12-09' } })?.endDate).toBeNull();
    expect(toLocalEvent({ id: 'd', description: 'Dòng 1<br>Dòng &amp; 2', htmlLink: 'javascript:alert(1)', start: { date: '2026-12-01' } })).toMatchObject({
      description: 'Dòng 1\nDòng & 2',
      link: null,
    });
    expect(toLocalEvent({ id: 'e' })).toBeNull();
  });
});

describe('Đồng bộ một tháng', () => {
  const cal = (events: GoogleApiEvent[]) => [{ calendarId: 'me@gmail.com', calendarName: 'Lịch của tôi', events }];

  it('thêm mới, cập nhật phần của Google nhưng giữ Hãng / ghi chú, bỏ qua sự kiện tháng khác và đã hủy', () => {
    const local = events.createEvent(ctx, { name: 'Sự kiện local', eventDate: '2026-12-02', brandIds: [] });
    const r1 = applyGoogleMonth(
      ctx,
      '2026-12',
      cal([
        timed('g1', 'Họp BOQ', at(2026, 12, 3, 9), at(2026, 12, 3, 10), { location: 'Văn phòng', htmlLink: 'https://calendar.google.com/event?eid=1' }),
        { id: 'g2', summary: 'Triển lãm', start: { date: '2026-12-15' }, end: { date: '2026-12-17' } },
        timed('g3', 'Từ tháng trước', at(2026, 11, 30, 9), at(2026, 12, 1, 9)),
        { id: 'g4', status: 'cancelled', start: { date: '2026-12-20' } },
      ]),
    );
    expect(r1).toEqual({ month: '2026-12', added: 2, updated: 0, removed: 0, kept: 0, total: 2 });
    const all = events.listEvents(ctx);
    const g1 = all.find((e) => e.name === 'Họp BOQ')!;
    expect(g1).toMatchObject({ source: 'GOOGLE', eventDate: '2026-12-03', stt: local.stt + 1 });
    expect(g1.google).toMatchObject({ calendarId: 'me@gmail.com', calendarName: 'Lịch của tôi', startTime: '09:00', endTime: '10:00', location: 'Văn phòng', deleted: false });
    expect(all.find((e) => e.name === 'Triển lãm')!.google).toMatchObject({ startTime: null, endDate: '2026-12-16' });

    // Người dùng thêm Hãng + ghi chú, sửa STT; Google đổi giờ và tên.
    const axis = master.createMaster(ctx, 'brands', 'Axis');
    events.updateEvent(ctx, g1.id, { stt: 50, name: 'Tên sửa tay', eventDate: '2026-01-01', brandIds: [axis.id] });
    notes.saveEventNote(ctx, g1.id, { noteDate: TEST_TODAY, html: '<div>Mang laptop</div>' });
    const afterEdit = events.getEvent(ctx, g1.id);
    expect(afterEdit).toMatchObject({ stt: 50, name: 'Họp BOQ', eventDate: '2026-12-03' });

    const r2 = applyGoogleMonth(
      ctx,
      '2026-12',
      cal([
        timed('g1', 'Họp BOQ (dời giờ)', at(2026, 12, 3, 14), at(2026, 12, 3, 15), { location: 'Văn phòng', htmlLink: 'https://calendar.google.com/event?eid=1' }),
        { id: 'g2', summary: 'Triển lãm', start: { date: '2026-12-15' }, end: { date: '2026-12-17' } },
      ]),
    );
    expect(r2).toMatchObject({ added: 0, updated: 1, removed: 0, total: 2 });
    const g1b = events.getEvent(ctx, g1.id);
    expect(g1b).toMatchObject({ stt: 50, name: 'Họp BOQ (dời giờ)', brands: [{ id: axis.id, name: 'Axis' }] });
    expect(g1b.google?.startTime).toBe('14:00');
    expect(notes.listEventNotes(ctx, g1.id)).toHaveLength(1);
    expect(events.getEvent(ctx, local.id).source).toBe('LOCAL');
  });

  it('xóa trên Google: không có dữ liệu local thì gỡ, có thì giữ + đánh dấu; xuất hiện lại thì bỏ đánh dấu; tháng khác không bị đụng', () => {
    applyGoogleMonth(ctx, '2026-11', cal([{ id: 'nov', summary: 'Tháng 11', start: { date: '2026-11-05' } }]));
    applyGoogleMonth(
      ctx,
      '2026-12',
      cal([
        { id: 'a', summary: 'Trống', start: { date: '2026-12-05' } },
        { id: 'b', summary: 'Có ghi chú', start: { date: '2026-12-06' } },
      ]),
    );
    const b = events.listEvents(ctx).find((e) => e.name === 'Có ghi chú')!;
    notes.saveEventNote(ctx, b.id, { noteDate: TEST_TODAY, html: '<div>x</div>' });
    const r = applyGoogleMonth(ctx, '2026-12', cal([]));
    expect(r).toMatchObject({ removed: 1, kept: 1, total: 0 });
    const names = events.listEvents(ctx).map((e) => e.name);
    expect(names).toEqual(['Tháng 11', 'Có ghi chú']);
    expect(events.getEvent(ctx, b.id).google?.deleted).toBe(true);
    // Đồng bộ lại khi vẫn đã xóa: không đếm "giữ" lần nữa.
    expect(applyGoogleMonth(ctx, '2026-12', cal([])).kept).toBe(0);
    applyGoogleMonth(ctx, '2026-12', cal([{ id: 'b', summary: 'Có ghi chú', start: { date: '2026-12-06' } }]));
    expect(events.getEvent(ctx, b.id).google?.deleted).toBe(false);
  });

  it('cùng mã sự kiện ở hai lịch khác nhau là hai sự kiện', () => {
    const ev = { id: 'same', summary: 'Họp', start: { date: '2026-12-05' } };
    applyGoogleMonth(ctx, '2026-12', [
      { calendarId: 'a@x', calendarName: 'A', events: [ev] },
      { calendarId: 'b@x', calendarName: 'B', events: [ev] },
    ]);
    expect(events.listEvents(ctx).map((e) => e.google?.calendarName)).toEqual(['A', 'B']);
  });
});

/** Máy chủ Google giả lập (token + Calendar API) cho GoogleCalendarClient. */
function fakeGoogle() {
  const calls: { url: string; body?: string; auth?: string | null }[] = [];
  let tokenError: string | null = null;
  let accessN = 0;
  const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  const base = 'http://127.0.0.1:9999';
  const endpoints = testEndpoints(base)!;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? String(init.body) : undefined;
    calls.push({ url, body, auth: new Headers(init?.headers).get('Authorization') });
    if (url === endpoints.tokenUrl) {
      if (tokenError) return json({ error: tokenError }, 400);
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'authorization_code' && p.get('code') !== 'good-code') return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: `at-${++accessN}`, expires_in: 3600, ...(p.get('grant_type') === 'authorization_code' ? { refresh_token: 'rt-secret' } : {}) });
    }
    if (url === endpoints.revokeUrl) return json({});
    if (url.startsWith(`${endpoints.apiBase}/users/me/calendarList`))
      return json({ items: [{ id: 'team@group', summary: 'Nhóm' }, { id: 'me@gmail.com', summary: 'me@gmail.com', primary: true, backgroundColor: '#039be5' }] });
    if (url.startsWith(`${endpoints.apiBase}/calendars/me%40gmail.com/events`)) {
      const u = new URL(url);
      if (!u.searchParams.get('pageToken'))
        return json({ items: [{ id: 'm1', summary: 'Họp tuần', start: { date: '2026-12-07' } }], nextPageToken: 'p2' });
      return json({ items: [{ id: 'm2', summary: 'Demo khách', start: { date: '2026-12-09' } }] });
    }
    return json({ error: { message: 'not found' } }, 404);
  }) as typeof fetch;
  return {
    endpoints,
    fetchFn,
    calls,
    setTokenError: (e: string | null) => (tokenError = e),
  };
}

/** Giả lập trình duyệt: người dùng đăng nhập xong, Google chuyển về cổng loopback với mã. */
const browser = (code: string | null, opts: { wrongState?: boolean; error?: string } = {}) => {
  const opened: string[] = [];
  return {
    opened,
    async open(url: string) {
      opened.push(url);
      const u = new URL(url);
      const back = new URL(u.searchParams.get('redirect_uri')!);
      if (opts.wrongState) {
        const r = await fetch(`${back.origin}/?code=x&state=sai`);
        expect(r.status).toBe(400);
      }
      back.searchParams.set('state', u.searchParams.get('state')!);
      if (opts.error) back.searchParams.set('error', opts.error);
      if (code) back.searchParams.set('code', code);
      const r = await fetch(back);
      expect(await r.text()).toContain(opts.error ? 'Chưa kết nối' : 'Đã kết nối Google Calendar');
    },
  };
};

describe('Kết nối Google (OAuth desktop: loopback + PKCE)', () => {
  const CLIENT = '1234-abc.apps.googleusercontent.com';

  it('lưu Client ID, đăng nhập, mã hóa token, đồng bộ nhiều trang, ngắt kết nối', async () => {
    const g = fakeGoogle();
    const b = browser('good-code', { wrongState: true });
    const client = new GoogleCalendarClient(ctx, { fetch: g.fetchFn, openExternal: (u) => b.open(u), endpoints: g.endpoints });
    await expect(client.connect()).rejects.toThrow(/Client ID/);
    expect(() => client.saveConfig('abc', 'x')).toThrow(/Client ID không hợp lệ/);
    expect(() => client.saveConfig(CLIENT, '')).toThrow(/Client Secret/);
    expect(client.saveConfig(CLIENT, 'GOCSPX-secret')).toMatchObject({ clientId: CLIENT, hasClientSecret: true, connected: false });

    const st = await client.connect();
    expect(st).toMatchObject({ connected: true, account: 'me@gmail.com' });
    const auth = new URL(b.opened[0]);
    expect(auth.origin + auth.pathname).toBe(g.endpoints.authUrl);
    expect(auth.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar.readonly');
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(auth.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const exchange = new URLSearchParams(g.calls.find((c) => c.url === g.endpoints.tokenUrl)!.body);
    expect(exchange.get('code_verifier')).toMatch(/^[\w-]{43}$/);
    // Secret / refresh token không lưu dạng chữ thường.
    expect(readSettingValue(ctx, 'google_refresh_token')).not.toContain('rt-secret');
    expect(readSettingValue(ctx, 'google_client_secret')).not.toContain('GOCSPX');

    const cals = await client.listCalendars();
    expect(cals[0]).toMatchObject({ id: 'me@gmail.com', primary: true });
    await expect(client.syncMonth('2026-13', ['me@gmail.com'])).rejects.toThrow(/tháng/);
    await expect(client.syncMonth('2026-12', ['khong-co'])).rejects.toThrow(/không còn trong tài khoản/);
    const r = await client.syncMonth('2026-12', ['me@gmail.com']);
    expect(r).toMatchObject({ added: 2, total: 2 });
    expect(events.listEvents(ctx).map((e) => e.name)).toEqual(['Họp tuần', 'Demo khách']);
    expect(g.calls.filter((c) => c.url.includes('/events')).every((c) => c.auth === 'Bearer at-1')).toBe(true);
    expect(client.status()).toMatchObject({ calendarIds: ['me@gmail.com'], lastSyncMonth: '2026-12' });

    const off = await client.disconnect();
    expect(off).toMatchObject({ connected: false, account: null, clientId: CLIENT });
    expect(new URLSearchParams(g.calls.find((c) => c.url === g.endpoints.revokeUrl)!.body).get('token')).toBe('rt-secret');
    expect(events.listEvents(ctx)).toHaveLength(2);
    await expect(client.listCalendars()).rejects.toThrow(/Chưa kết nối/);
  });

  it('từ chối quyền / hủy / token bị thu hồi', async () => {
    const g = fakeGoogle();
    const denied = new GoogleCalendarClient(ctx, { fetch: g.fetchFn, openExternal: (u) => browser(null, { error: 'access_denied' }).open(u), endpoints: g.endpoints });
    denied.saveConfig(CLIENT, 's');
    await expect(denied.connect()).rejects.toThrow(/từ chối quyền/);

    const waiting = new GoogleCalendarClient(ctx, { fetch: g.fetchFn, openExternal: async () => undefined, endpoints: g.endpoints });
    const p = waiting.connect();
    await new Promise((r) => setTimeout(r, 50));
    waiting.cancelConnect();
    await expect(p).rejects.toThrow(/Đã hủy/);

    const slow = new GoogleCalendarClient(ctx, { fetch: g.fetchFn, openExternal: async () => undefined, endpoints: g.endpoints, timeoutMs: 50 });
    await expect(slow.connect()).rejects.toThrow(/Hết thời gian/);

    const ok = new GoogleCalendarClient(ctx, { fetch: g.fetchFn, openExternal: (u) => browser('good-code').open(u), endpoints: g.endpoints });
    await ok.connect();
    // Client mới (app khởi động lại): chưa có access token trong bộ nhớ → dùng refresh token; Google báo đã thu hồi.
    const restarted = new GoogleCalendarClient(ctx, { fetch: g.fetchFn, openExternal: async () => undefined, endpoints: g.endpoints });
    g.setTokenError('invalid_grant');
    await expect(restarted.listCalendars()).rejects.toThrow(/hết hạn hoặc bị thu hồi/);
    expect(restarted.status().connected).toBe(false);
  });

  it('đổi Client ID thì phải kết nối lại; chỉ nhận máy chủ giả lập trên loopback', async () => {
    const g = fakeGoogle();
    const c = new GoogleCalendarClient(ctx, { fetch: g.fetchFn, openExternal: (u) => browser('good-code').open(u), endpoints: g.endpoints });
    c.saveConfig(CLIENT, 's');
    await c.connect();
    expect(c.saveConfig(CLIENT, null).connected).toBe(true);
    expect(c.saveConfig('9999-zzz.apps.googleusercontent.com', null)).toMatchObject({ connected: false, hasClientSecret: true });
    expect(testEndpoints('https://evil.example.com')).toBeNull();
    expect(testEndpoints('http://127.0.0.1:4567')?.tokenUrl).toBe('http://127.0.0.1:4567/token');
  });
});
