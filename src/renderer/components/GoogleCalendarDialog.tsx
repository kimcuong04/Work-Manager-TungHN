import { useCallback, useEffect, useState } from 'react';
import { BookOpen, CalendarSync, LogIn, LogOut, RefreshCw } from 'lucide-react';
import { formatDateTime } from '../../shared/dates';
import type { GoogleCalendarInfo, GoogleStatus, GoogleSyncResult } from '../../shared/types';
import { api } from '../api';
import { useAppData } from '../state/AppData';
import { useUi } from '../state/ui';
import { Field } from './common';
import { Modal } from './Modal';

/** Hướng dẫn tạo OAuth Client ID (file trong repo, mở bằng trình duyệt). */
export const GOOGLE_GUIDE_URL = 'https://github.com/kimcuong04/Work-Manager-TungHN/blob/main/docs/google-calendar.md';

export function syncSummary(r: GoogleSyncResult): string {
  const [y, m] = r.month.split('-');
  const parts = [`thêm ${r.added}`, `cập nhật ${r.updated}`];
  if (r.removed) parts.push(`gỡ ${r.removed}`);
  if (r.kept) parts.push(`giữ ${r.kept} sự kiện đã xóa trên Google (còn ghi chú / file)`);
  return `Tháng ${Number(m)}/${y}: ${r.total} sự kiện trên Google — ${parts.join(', ')}.`;
}

/**
 * Kết nối Google Calendar và kéo sự kiện theo tháng về Sự kiện tạm thời (chỉ chiều Google → app).
 * 1) Client ID / Secret (người dùng tự tạo) → 2) Đăng nhập Google trên trình duyệt → 3) chọn lịch + tháng → Đồng bộ.
 */
export function GoogleCalendarDialog({ onClose, onSynced }: { onClose: () => void; onSynced: (r: GoogleSyncResult) => void }) {
  const { today } = useAppData();
  const { toast, toastError, confirm } = useUi();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [editConfig, setEditConfig] = useState(false);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState<null | 'save' | 'connect' | 'sync'>(null);
  const [calendars, setCalendars] = useState<GoogleCalendarInfo[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [result, setResult] = useState<GoogleSyncResult | null>(null);

  useEffect(() => {
    api
      .googleStatus()
      .then((s) => {
        setStatus(s);
        setClientId(s.clientId);
        if (s.lastSyncMonth) setMonth(s.lastSyncMonth);
      })
      .catch(toastError);
  }, [toastError]);

  const loadCalendars = useCallback(
    (s: GoogleStatus) => {
      setCalendars(null);
      api
        .googleListCalendars()
        .then((list) => {
          setCalendars(list);
          const keep = s.calendarIds.filter((id) => list.some((c) => c.id === id));
          setSelected(keep.length ? keep : list.filter((c) => c.primary).map((c) => c.id));
        })
        .catch((e) => {
          setCalendars([]);
          toastError(e);
          void api.googleStatus().then(setStatus);
        });
    },
    [toastError],
  );
  useEffect(() => {
    if (status?.connected && calendars === null) loadCalendars(status);
  }, [status, calendars, loadCalendars]);

  const configured = !!status?.clientId && status.hasClientSecret;
  const showConfig = !!status && (!configured || editConfig);

  const saveConfig = async () => {
    setBusy('save');
    try {
      const s = await api.googleSaveConfig(clientId.trim(), secret.trim() ? secret.trim() : status?.hasClientSecret ? null : '');
      setStatus(s);
      setSecret('');
      setEditConfig(false);
      if (!s.connected) setCalendars(null);
      toast('success', 'Đã lưu Client ID. Bấm "Đăng nhập Google" để kết nối.');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    setBusy('connect');
    try {
      const s = await api.googleConnect();
      setStatus(s);
      setCalendars(null);
      toast('success', `Đã kết nối Google Calendar${s.account ? ` (${s.account})` : ''}.`);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (
      !(await confirm({
        title: 'Ngắt kết nối Google',
        message: 'Ngắt kết nối và thu hồi quyền đọc lịch của app? Các sự kiện đã đồng bộ về vẫn được giữ trong Sự kiện tạm thời.',
        confirmText: 'Ngắt kết nối',
      }))
    )
      return;
    try {
      setStatus(await api.googleDisconnect());
      setCalendars(null);
      setResult(null);
      toast('success', 'Đã ngắt kết nối Google Calendar.');
    } catch (e) {
      toastError(e);
    }
  };

  const sync = async () => {
    setBusy('sync');
    try {
      const r = await api.googleSync(month, selected);
      setResult(r);
      setStatus(await api.googleStatus());
      toast('success', syncSummary(r));
      onSynced(r);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };

  const shiftMonth = (d: number) => {
    const [y, m] = month.split('-').map(Number);
    const t = new Date(y, m - 1 + d, 1);
    setMonth(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`);
  };

  return (
    <Modal
      title="Google Calendar"
      size="md"
      onClose={() => {
        if (busy === 'connect') void api.googleCancelConnect();
        onClose();
      }}
      footer={(close) => (
        <button className="btn" onClick={close}>
          Đóng
        </button>
      )}
    >
      {!status ? (
        <div className="faint">Đang tải…</div>
      ) : (
        <div className="stack google-cal" style={{ gap: 18 }}>
          <div className="small muted">
            Kéo lịch họp / sự kiện từ Google Calendar về <b>Sự kiện tạm thời</b> theo tháng. App chỉ <b>đọc</b> lịch: tên, ngày giờ, địa điểm, mô tả lấy theo Google;
            ghi chú, Hãng, file và bảng import bạn thêm trong app được giữ khi đồng bộ lại.
          </div>

          <section className="stack" style={{ gap: 8 }}>
            <h3 className="card-title" style={{ fontSize: 14, margin: 0 }}>
              1. Ứng dụng Google (OAuth Client)
            </h3>
            {showConfig ? (
              <>
                <Field label="Client ID" htmlFor="g-client-id" hint='Dạng "xxxx.apps.googleusercontent.com" — loại "Desktop app" tạo trên Google Cloud Console.'>
                  <input id="g-client-id" className="input" value={clientId} onChange={(e) => setClientId(e.target.value)} spellCheck={false} autoComplete="off" />
                </Field>
                <Field label="Client Secret" htmlFor="g-client-secret" hint={status.hasClientSecret ? 'Để trống = giữ Secret đã lưu.' : 'Lưu mã hóa trên máy, không gửi đi đâu ngoài Google.'}>
                  <input id="g-client-secret" className="input" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
                </Field>
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn primary" disabled={busy !== null} onClick={() => void saveConfig()}>
                    {busy === 'save' ? 'Đang lưu…' : 'Lưu'}
                  </button>
                  {editConfig && (
                    <button className="btn" onClick={() => (setEditConfig(false), setClientId(status.clientId), setSecret(''))}>
                      Hủy
                    </button>
                  )}
                  <button className="btn ghost" onClick={() => void api.openExternalUrl(GOOGLE_GUIDE_URL).catch(toastError)}>
                    <BookOpen size={15} /> Hướng dẫn tạo Client ID
                  </button>
                </div>
              </>
            ) : (
              <div className="row" style={{ gap: 8 }}>
                <span className="small ellipsis" style={{ minWidth: 0 }} title={status.clientId}>
                  Client ID: <code>{status.clientId}</code>
                </span>
                <button className="btn sm" onClick={() => setEditConfig(true)} disabled={busy !== null}>
                  Đổi
                </button>
              </div>
            )}
          </section>

          {configured && !editConfig && (
            <section className="stack" style={{ gap: 8 }}>
              <h3 className="card-title" style={{ fontSize: 14, margin: 0 }}>
                2. Tài khoản Google
              </h3>
              {status.connected ? (
                <div className="row" style={{ gap: 8 }}>
                  <span className="badge accent">Đã kết nối</span>
                  <span className="small">{status.account ?? 'Tài khoản Google'}</span>
                  <div className="grow" />
                  <button className="btn sm" onClick={() => void disconnect()} disabled={busy !== null}>
                    <LogOut size={14} /> Ngắt kết nối
                  </button>
                </div>
              ) : busy === 'connect' ? (
                <div className="row" style={{ gap: 8 }}>
                  <RefreshCw size={15} className="spin" />
                  <span className="small">Đang chờ bạn đăng nhập và cho phép trên trình duyệt…</span>
                  <div className="grow" />
                  <button className="btn sm" onClick={() => void api.googleCancelConnect()}>
                    Hủy
                  </button>
                </div>
              ) : (
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn primary" onClick={() => void connect()} disabled={busy !== null}>
                    <LogIn size={15} /> Đăng nhập Google
                  </button>
                  <span className="small muted">Mở trình duyệt để chọn tài khoản và cho phép app đọc lịch.</span>
                </div>
              )}
            </section>
          )}

          {configured && !editConfig && status.connected && (
            <section className="stack" style={{ gap: 10 }}>
              <h3 className="card-title" style={{ fontSize: 14, margin: 0 }}>
                3. Đồng bộ theo tháng
              </h3>
              <Field label="Lịch">
                {calendars === null ? (
                  <div className="faint small">Đang tải danh sách lịch…</div>
                ) : calendars.length === 0 ? (
                  <div className="faint small">Không đọc được danh sách lịch.</div>
                ) : (
                  <div className="google-cal-list" role="group" aria-label="Lịch Google">
                    {calendars.map((c) => (
                      <label key={c.id} className="row small" style={{ gap: 8, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={selected.includes(c.id)}
                          onChange={(e) => setSelected(e.target.checked ? [...selected, c.id] : selected.filter((x) => x !== c.id))}
                        />
                        <span className="cal-dot" style={{ background: c.color ?? 'var(--accent)' }} />
                        <span className="ellipsis">{c.name}</span>
                        {c.primary && <span className="badge">Chính</span>}
                      </label>
                    ))}
                  </div>
                )}
              </Field>
              <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
                <Field label="Tháng" htmlFor="g-month">
                  <div className="row" style={{ gap: 4 }}>
                    <button className="btn sm icon" aria-label="Tháng trước" onClick={() => shiftMonth(-1)}>
                      ‹
                    </button>
                    <input id="g-month" className="input" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} style={{ width: 210 }} />
                    <button className="btn sm icon" aria-label="Tháng sau" onClick={() => shiftMonth(1)}>
                      ›
                    </button>
                  </div>
                </Field>
                <div className="grow" />
                <button className="btn primary" disabled={busy !== null || !selected.length || !calendars?.length} onClick={() => void sync()}>
                  <CalendarSync size={15} /> {busy === 'sync' ? 'Đang đồng bộ…' : 'Đồng bộ tháng này'}
                </button>
              </div>
              {result ? (
                <div className="small google-sync-result">{syncSummary(result)}</div>
              ) : (
                status.lastSyncAt && (
                  <div className="small faint">
                    Lần đồng bộ trước: tháng {status.lastSyncMonth?.split('-').reverse().join('/')} lúc {formatDateTime(status.lastSyncAt)}
                  </div>
                )
              )}
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}
