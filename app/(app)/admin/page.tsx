'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  KeyRound,
  Copy,
  ShieldCheck,
  Check,
  Ban,
  Trash2,
  RotateCcw,
  RefreshCw,
  Users,
  Clock,
  Mail,
  Globe,
  Monitor,
  Activity,
  FileText,
  Download,
  X,
  ExternalLink,
  Target,
  Wifi,
  Bot,
  ListChecks,
  CircleDot,
  UserCheck,
  MapPin,
  Languages,
  Timer,
} from 'lucide-react';
import { Empty, Notice, Spinner } from '@/components/ui';
import MailSettings from '@/components/MailSettings';
import { formatDate, timeAgo } from '@/lib/helpers';
import type { ActivityDevice } from '@/lib/types';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  status: 'pending' | 'active' | 'blocked';
  isMainAdmin: boolean;
  createdAt: string;
  lastActiveAt?: string;
  firstSeenAt?: string;
  online: boolean;
  totalSeconds: number;
  pageViews: number;
  events: number;
  lastPath?: string;
  lastIp?: string;
  geo?: string;
  device?: ActivityDevice;
  ips: { ip: string; count: number }[];
  topPages: { path: string; count: number }[];
  audits: number;
  targets: { id: string; name: string; targetUrl: string; status: string; findings: number; createdAt: string; finishedAt?: string }[];
  files: number;
}

interface RequestRow extends UserRow {
  requestedAt: string;
  signupIp?: string;
  signupGeo?: string;
  signupDevice?: ActivityDevice;
  timeline: { ts: string; type: string; path?: string; ip?: string; geo?: string; meta?: Record<string, unknown> }[];
}

interface EventRow {
  id: string;
  userId?: string;
  email?: string;
  name?: string;
  type: string;
  path?: string;
  ip?: string;
  geo?: string;
  device?: ActivityDevice;
  seconds?: number;
  meta?: Record<string, unknown>;
  ts: string;
}

interface AuditRow {
  id: string;
  name: string;
  targetUrl: string;
  status: string;
  userId?: string;
  ownerEmail: string;
  ownerName: string;
  findings: number;
  requests?: number;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
}

interface FileRow {
  id: string;
  name: string;
  label?: string;
  category: string;
  note?: string;
  mime: string;
  size: number;
  uploadedAt: string;
  auditId?: string;
  ownerEmail?: string;
  ownerName?: string;
}

interface HermesRow {
  id: string;
  name: string;
  goal: string;
  status: string;
  ownerEmail: string;
  ownerName: string;
  createdAt: string;
  steps: number;
  runCount: number;
  intervalMinutes?: number | null;
}

interface ResetRow {
  id: string;
  userId: string;
  email?: string;
  name?: string;
  token: string;
  requestedAt: string;
  expiresAt: string;
  ip?: string;
  device?: ActivityDevice;
}

interface DashboardData {
  fetchedAt: string;
  resetRequests: ResetRow[];
  totals: {
    users: number;
    activeUsers: number;
    pending: number;
    blocked: number;
    onlineNow: number;
    activeToday: number;
    audits: number;
    runningAudits: number;
    findings: number;
    files: number;
    hermesTasks: number;
    activityEvents: number;
  };
  users: UserRow[];
  requests: RequestRow[];
  events: EventRow[];
  audits: AuditRow[];
  files: FileRow[];
  hermes: HermesRow[];
}

type Tab = 'overview' | 'users' | 'requests' | 'resets' | 'email' | 'audits' | 'documents' | 'hermes';

function fmtSeconds(s: number): string {
  if (!s || s <= 0) return '0s';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

function fmtBytes(n: number): string {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function deviceLine(d?: ActivityDevice): string {
  if (!d) return 'Unknown device';
  const parts = [d.browser, d.os, d.device].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Unknown device';
}

function eventLabel(e: { type: string; path?: string; meta?: Record<string, unknown> }): string {
  const m = e.meta || {};
  switch (e.type) {
    case 'signup':
      return 'Created an account (waiting for approval)';
    case 'login':
      return 'Signed in';
    case 'login_failed':
      return `Failed sign-in (${String(m.reason || 'bad credentials')})`;
    case 'logout':
      return 'Signed out';
    case 'page':
      return `Opened ${e.path || 'a page'}`;
    case 'heartbeat':
      return `Active on ${e.path || 'a page'}`;
    case 'audit_created':
      return `Created audit “${String(m.name || '')}” on ${String(m.targetUrl || '')}`;
    case 'audit_started':
      return `Started audit “${String(m.name || '')}” on ${String(m.targetUrl || '')}`;
    case 'audit_finished':
      return `Finished audit “${String(m.name || '')}” — ${String(m.findings ?? '?')} finding(s)`;
    case 'upload':
      return `Uploaded ${String(m.name || 'a file')} (${String(m.category || 'document')})`;
    case 'hermes':
      return `Hermes: ${String(m.action || 'task')} “${String(m.name || '')}”`;
    case 'admin_action':
      return `Admin ${String(m.action || 'action')} → ${String(m.targetEmail || '')}`;
    case 'feedback':
      return `Feedback on a finding (${m.helpful ? 'confirmed' : 'rejected'})`;
    case 'password_reset_requested':
      return 'Requested a password reset';
    case 'password_reset':
      return 'Set a new password via reset link';
    default:
      return e.type;
  }
}

function statusBadge(u: { status: string; isMainAdmin?: boolean; role?: string }) {
  if (u.isMainAdmin) return <span className="badge badge-purple"><ShieldCheck size={11} /> main admin</span>;
  if (u.status === 'pending') return <span className="badge badge-warn"><Clock size={11} /> pending</span>;
  if (u.status === 'blocked') return <span className="badge badge-critical"><Ban size={11} /> blocked</span>;
  if (u.role === 'admin') return <span className="badge badge-purple"><ShieldCheck size={11} /> admin</span>;
  return <span className="badge badge-ok">active</span>;
}

export default function AdminDashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [mailMsg, setMailMsg] = useState('');
  const [mailOk, setMailOk] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mailBusy, setMailBusy] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [userEvents, setUserEvents] = useState<EventRow[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/dashboard');
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not load dashboard');
      setData(d);
      setErr('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load dashboard');
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  const selectedUser = useMemo(() => data?.users.find((u) => u.id === selectedUserId) || null, [data, selectedUserId]);

  useEffect(() => {
    if (!selectedUserId) {
      setUserEvents([]);
      return;
    }
    let stop = false;
    const loadEvents = () =>
      fetch(`/api/admin/dashboard?userId=${encodeURIComponent(selectedUserId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!stop && d?.events) setUserEvents(d.events.slice(0, 120));
        })
        .catch(() => undefined);
    void loadEvents();
    const t = setInterval(loadEvents, 10_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [selectedUserId]);

  const act = async (userId: string, action: 'approve' | 'block' | 'unblock' | 'remove', email: string) => {
    if (action === 'remove' && !confirm(`Remove ${email}? Their account and workspace data are deleted and they can no longer sign in.`)) return;
    if (action === 'block' && !confirm(`Block ${email}? They will be signed out immediately and can't sign in.`)) return;
    setBusyId(userId);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, userId }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Action failed');
      setMsg(
        action === 'approve'
          ? `Approved ${email} — they can sign in now.`
          : action === 'block'
            ? `Blocked ${email}.`
            : action === 'unblock'
              ? `Unblocked ${email}.`
              : `Removed ${email} and their workspace data.`
      );
      if (action === 'remove' && selectedUserId === userId) setSelectedUserId(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const testEmail = async () => {
    setMailBusy(true);
    setMailMsg('');
    setErr('');
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test-email' }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not send the test email');
      if (d.ok) {
        setMailOk(true);
        setMailMsg('Test email sent to the administrator inbox.');
      } else {
        setMailOk(false);
        setMailMsg(`Test email not delivered (${d.via}): ${d.detail || 'check the mail settings'}`);
      }
    } catch (e) {
      setMailOk(false);
      setMailMsg(e instanceof Error ? e.message : 'Could not send the test email');
    } finally {
      setMailBusy(false);
    }
  };

  const copyResetLink = async (r: ResetRow) => {
    const link = `${window.location.origin}/reset-password?token=${r.token}`;
    try {
      await navigator.clipboard.writeText(link);
      setMsg(`Reset link for ${r.email} copied — send it to the user. It expires ${new Date(r.expiresAt).toLocaleTimeString()}.`);
    } catch {
      setMsg(`Reset link: ${link}`);
    }
  };

  const cancelReset = async (r: ResetRow) => {
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel-reset', resetId: r.id }),
    });
    if (!res.ok) setErr('Could not dismiss the reset request');
    else setMsg(`Dismissed reset request for ${r.email}.`);
    await load();
  };

  const deleteFile = async (f: FileRow) => {
    if (!confirm(`Delete "${f.name}" uploaded by ${f.ownerEmail || 'user'}?`)) return;
    const res = await fetch(`/api/files/${f.id}`, { method: 'DELETE' });
    if (!res.ok) setErr('Could not delete the file');
    await load();
  };

  const tabs: { id: Tab; label: string; count?: number; icon: React.ComponentType<{ size?: number }> }[] = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'users', label: 'Users & activity', count: data?.users.length, icon: Users },
    { id: 'requests', label: 'Access requests', count: data?.totals.pending, icon: UserCheck },
    { id: 'resets', label: 'Password resets', count: data?.resetRequests?.length, icon: KeyRound },
    { id: 'email', label: 'Email delivery', icon: Mail },
    { id: 'audits', label: 'Targets & work', count: data?.audits.length, icon: ListChecks },
    { id: 'documents', label: 'Documents', count: data?.files.length, icon: FileText },
    { id: 'hermes', label: 'Hermes tasks', count: data?.hermes.length, icon: Bot },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Admin Dashboard</div>
          <div className="page-sub">
            Live monitoring of every account: who is active, what they do, which targets they scan, screen time, devices, network and uploaded documents — and detailed
            access requests to approve or reject.
          </div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={testEmail} disabled={mailBusy}>
            {mailBusy ? <Spinner size={12} /> : <Mail size={13} />} Send test email
          </button>
          <button type="button" className="btn" onClick={() => load()}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="page-content col" style={{ gap: 14 }}>
        {err && <Notice kind="error">{err}</Notice>}
        {msg && <Notice kind="ok">{msg}</Notice>}
        {mailMsg && <Notice kind={mailOk ? 'ok' : 'warn'}>{mailMsg}</Notice>}

        <div className="row wrap" style={{ gap: 6 }}>
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                onClick={() => setTab(t.id)}
                style={{ gap: 6 }}
              >
                <Icon size={12} /> {t.label}
                {typeof t.count === 'number' && t.count > 0 && (
                  <span className="badge" style={{ marginLeft: 2 }}>
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {!data ? (
          <Empty title="Loading admin dashboard…" />
        ) : tab === 'overview' ? (
          <>
            <div className="stat-grid">
              <div className="stat-card">
                <div className="stat-label">Online now</div>
                <div className="stat-value">{data.totals.onlineNow}</div>
                <div className="stat-foot">active in the last 90s</div>
                <CircleDot size={15} className="stat-icon" />
              </div>
              <div className="stat-card">
                <div className="stat-label">Active today</div>
                <div className="stat-value">{data.totals.activeToday}</div>
                <div className="stat-foot">{data.totals.activeUsers} active accounts</div>
                <Activity size={15} className="stat-icon" />
              </div>
              <div className="stat-card">
                <div className="stat-label">Access requests</div>
                <div className="stat-value">{data.totals.pending}</div>
                <div className="stat-foot">waiting for approval</div>
                <UserCheck size={15} className="stat-icon" />
              </div>
              <div className="stat-card">
                <div className="stat-label">Audits</div>
                <div className="stat-value">{data.totals.audits}</div>
                <div className="stat-foot">{data.totals.runningAudits} running · {data.totals.findings} findings</div>
                <Target size={15} className="stat-icon" />
              </div>
              <div className="stat-card">
                <div className="stat-label">Documents</div>
                <div className="stat-value">{data.totals.files}</div>
                <div className="stat-foot">uploaded by users</div>
                <FileText size={15} className="stat-icon" />
              </div>
              <div className="stat-card">
                <div className="stat-label">Hermes tasks</div>
                <div className="stat-value">{data.totals.hermesTasks}</div>
                <div className="stat-foot">background automations</div>
                <Bot size={15} className="stat-icon" />
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Who is on the platform right now</div>
                  <div className="card-sub">Users with a heartbeat in the last 90 seconds — click a user to open their full dossier.</div>
                </div>
              </div>
              <div className="card-body">
                {data.users.filter((u) => u.online).length === 0 ? (
                  <Empty title="Nobody is online right now" sub="The live activity feed below shows what happened recently." />
                ) : (
                  <div className="row wrap" style={{ gap: 10 }}>
                    {data.users
                      .filter((u) => u.online)
                      .map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          className="btn"
                          onClick={() => {
                            setSelectedUserId(u.id);
                            setTab('users');
                          }}
                          style={{ textAlign: 'left', height: 'auto', padding: '8px 12px' }}
                        >
                          <span className="row" style={{ gap: 8 }}>
                            <CircleDot size={13} color="#46a758" />
                            <span>
                              <strong style={{ fontSize: 12.5 }}>{u.name}</strong>
                              <span className="faint small" style={{ display: 'block' }}>
                                {u.email} · {deviceLine(u.device)} {u.geo ? `· ${u.geo}` : ''}
                              </span>
                            </span>
                          </span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Live activity feed</div>
                  <div className="card-sub">The latest {data.events.length} events across all users — sign-ins, pages, actions, uploads, audits.</div>
                </div>
              </div>
              <div className="card-body col" style={{ gap: 6 }}>
                {data.events.length === 0 ? (
                  <Empty title="No activity yet" />
                ) : (
                  data.events.slice(0, 80).map((e) => (
                    <div key={e.id} className="row-between" style={{ gap: 10, padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <div style={{ minWidth: 0 }}>
                        <div className="row wrap" style={{ gap: 6 }}>
                          <span
                            className={`badge ${
                              e.type === 'login_failed' ? 'badge-warn' : e.type === 'signup' ? 'badge-purple' : e.type.startsWith('audit') ? 'badge-run' : ''
                            }`}
                          >
                            {e.type}
                          </span>
                          <strong style={{ fontSize: 12.5 }}>{e.name || e.email || 'Visitor'}</strong>
                          {e.email && <span className="faint small">{e.email}</span>}
                        </div>
                        <div className="small" style={{ marginTop: 2 }}>
                          {eventLabel(e)}
                        </div>
                        <div className="faint small">
                          {e.ip || '—'} {e.geo ? `· ${e.geo}` : ''} · {deviceLine(e.device)}
                          {e.type === 'heartbeat' && e.seconds ? ` · ${e.seconds}s` : ''}
                        </div>
                      </div>
                      <span className="faint small" style={{ whiteSpace: 'nowrap' }}>
                        {timeAgo(e.ts)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        ) : tab === 'users' ? (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">All accounts ({data.users.length})</div>
                <div className="card-sub">Screen time, last activity, device, network and targets per account. Click a row for the complete dossier and event timeline.</div>
              </div>
            </div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Status</th>
                      <th>Live</th>
                      <th>Screen time</th>
                      <th>Pages</th>
                      <th>Last activity</th>
                      <th>Device</th>
                      <th>Network</th>
                      <th>Targets</th>
                      <th style={{ width: 230 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.users.map((u) => (
                      <tr key={u.id} className="clickable" onClick={() => setSelectedUserId(u.id)}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{u.name}</div>
                          <div className="faint small">{u.email}</div>
                        </td>
                        <td>{statusBadge(u)}</td>
                        <td>
                          {u.online ? (
                            <span className="badge badge-ok">
                              <CircleDot size={10} /> online
                            </span>
                          ) : (
                            <span className="faint small">offline</span>
                          )}
                        </td>
                        <td className="small">{fmtSeconds(u.totalSeconds)}</td>
                        <td className="small">{u.pageViews}</td>
                        <td className="small faint">
                          {u.lastActiveAt ? timeAgo(u.lastActiveAt) : 'never'}
                          <div>{u.lastPath || ''}</div>
                        </td>
                        <td className="small">{deviceLine(u.device)}</td>
                        <td className="small faint">
                          {u.lastIp || '—'}
                          <div>{u.geo || ''}</div>
                        </td>
                        <td className="small">{u.audits}</td>
                        <td onClick={(ev) => ev.stopPropagation()}>
                          <div className="row wrap" style={{ gap: 5, justifyContent: 'flex-end' }}>
                            {u.status === 'pending' && (
                              <button type="button" className="btn btn-sm btn-primary" disabled={busyId === u.id} onClick={() => act(u.id, 'approve', u.email)}>
                                <Check size={12} /> Approve
                              </button>
                            )}
                            {!u.isMainAdmin && u.status === 'active' && (
                              <button type="button" className="btn btn-sm" disabled={busyId === u.id} onClick={() => act(u.id, 'block', u.email)}>
                                <Ban size={12} /> Block
                              </button>
                            )}
                            {!u.isMainAdmin && u.status === 'blocked' && (
                              <button type="button" className="btn btn-sm" disabled={busyId === u.id} onClick={() => act(u.id, 'unblock', u.email)}>
                                <RotateCcw size={12} /> Unblock
                              </button>
                            )}
                            {!u.isMainAdmin && (
                              <button type="button" className="btn btn-sm btn-danger" disabled={busyId === u.id} onClick={() => act(u.id, 'remove', u.email)}>
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : tab === 'requests' ? (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Access requests ({data.requests.length})</div>
                <div className="card-sub">
                  People who created an account and are waiting for approval — with every detail captured at signup: device, browser, OS, screen, timezone, language,
                  IP, approximate location and what they did on the site.
                </div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 12 }}>
              {data.requests.length === 0 ? (
                <Empty title="No pending access requests" />
              ) : (
                data.requests.map((r) => (
                  <div key={r.id} className="card" style={{ borderColor: 'rgba(226,181,62,0.3)', background: 'rgba(226,181,62,0.03)' }}>
                    <div className="card-body col" style={{ gap: 10 }}>
                      <div className="row-between" style={{ gap: 10 }}>
                        <div>
                          <div className="row wrap" style={{ gap: 8 }}>
                            <strong style={{ fontSize: 14 }}>{r.name}</strong>
                            <span className="badge badge-warn">
                              <Clock size={11} /> waiting for approval
                            </span>
                          </div>
                          <div className="faint small">
                            {r.email} · requested {timeAgo(r.requestedAt)} ({formatDate(r.requestedAt)})
                          </div>
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-sm btn-primary" disabled={busyId === r.id} onClick={() => act(r.id, 'approve', r.email)}>
                            {busyId === r.id ? <Spinner size={12} /> : <Check size={12} />} Approve access
                          </button>
                          <button type="button" className="btn btn-sm btn-danger" disabled={busyId === r.id} onClick={() => act(r.id, 'remove', r.email)}>
                            <Trash2 size={12} /> Reject
                          </button>
                        </div>
                      </div>

                      <div className="form-grid" style={{ gap: 10 }}>
                        <div className="small">
                          <div className="faint">Device</div>
                          <div className="row" style={{ gap: 6 }}>
                            <Monitor size={12} /> {deviceLine(r.signupDevice || r.device)}
                          </div>
                          {(r.signupDevice || r.device)?.screen && (
                            <div className="faint">
                              Screen {(r.signupDevice || r.device)?.screen} · viewport {(r.signupDevice || r.device)?.viewport || '—'}
                            </div>
                          )}
                        </div>
                        <div className="small">
                          <div className="faint">System</div>
                          <div className="row" style={{ gap: 6 }}>
                            <Languages size={12} /> {(r.signupDevice || r.device)?.lang || '—'} · {(r.signupDevice || r.device)?.tz || 'timezone unknown'}
                          </div>
                          <div className="faint">
                            {(r.signupDevice || r.device)?.platform || '—'} · {(r.signupDevice || r.device)?.cores || '?'} cores
                          </div>
                        </div>
                        <div className="small">
                          <div className="faint">Network</div>
                          <div className="row" style={{ gap: 6 }}>
                            <Wifi size={12} /> {r.signupIp || r.lastIp || '—'}
                          </div>
                          <div className="row faint" style={{ gap: 4 }}>
                            <MapPin size={11} /> {r.signupGeo || r.geo || 'location unavailable'}
                          </div>
                        </div>
                        <div className="small">
                          <div className="faint">Activity before approval</div>
                          <div className="row" style={{ gap: 6 }}>
                            <Timer size={12} /> {fmtSeconds(r.totalSeconds)} on site · {r.pageViews} page(s) · {r.events} event(s)
                          </div>
                          <div className="faint">last page: {r.lastPath || '—'}</div>
                        </div>
                      </div>

                      {(r.signupDevice || r.device)?.ua && (
                        <div className="mono faint small" style={{ wordBreak: 'break-all' }}>
                          UA: {(r.signupDevice || r.device)?.ua}
                        </div>
                      )}

                      {r.timeline.length > 0 && (
                        <div className="col" style={{ gap: 3 }}>
                          <div className="faint small">Activity timeline</div>
                          {r.timeline.map((e, i) => (
                            <div key={i} className="small row-between">
                              <span>
                                <span className="faint mono">{new Date(e.ts).toLocaleTimeString()}</span> · {eventLabel(e)}
                                {e.ip ? ` · ${e.ip}` : ''}
                              </span>
                              <span className="faint">{timeAgo(e.ts)}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div>
                        <button type="button" className="btn btn-sm" onClick={() => setSelectedUserId(r.id)}>
                          <Users size={12} /> Open full dossier
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : tab === 'resets' ? (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Password reset requests ({(data.resetRequests || []).length})</div>
                <div className="card-sub">
                  Users who asked to reset their password. Copy the single-use link (valid 30 minutes) and send it to the user — or they receive it automatically once
                  an SMTP / Resend mail transport is configured in Render.
                </div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 10 }}>
              {(data.resetRequests || []).length === 0 ? (
                <Empty title="No pending password reset requests" />
              ) : (
                (data.resetRequests || []).map((r) => (
                  <div key={r.id} className="card" style={{ borderColor: 'rgba(158,193,255,0.25)', background: 'rgba(158,193,255,0.03)' }}>
                    <div className="card-body col" style={{ gap: 8 }}>
                      <div className="row-between" style={{ gap: 10 }}>
                        <div>
                          <div className="row wrap" style={{ gap: 8 }}>
                            <strong style={{ fontSize: 13.5 }}>{r.name || 'User'}</strong>
                            <span className="badge badge-warn">
                              <KeyRound size={11} /> reset requested
                            </span>
                          </div>
                          <div className="faint small">
                            {r.email} · requested {timeAgo(r.requestedAt)} · expires {new Date(r.expiresAt).toLocaleTimeString()} ({timeAgo(r.expiresAt)})
                          </div>
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => copyResetLink(r)}>
                            <Copy size={12} /> Copy reset link
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => cancelReset(r)}>
                            Dismiss
                          </button>
                        </div>
                      </div>
                      <div className="small faint">
                        <Wifi size={12} /> {r.ip || '—'} · {deviceLine(r.device)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : tab === 'email' ? (
          <MailSettings />
        ) : tab === 'audits' ? (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Targets &amp; work performed ({data.audits.length})</div>
                <div className="card-sub">Every audit across all accounts: who created it, the target, status, findings and timing.</div>
              </div>
            </div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              {data.audits.length === 0 ? (
                <Empty title="No audits yet" />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Owner</th>
                        <th>Audit</th>
                        <th>Target</th>
                        <th>Status</th>
                        <th>Findings</th>
                        <th>Requests</th>
                        <th>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.audits.map((a) => (
                        <tr key={a.id}>
                          <td className="small">
                            {a.ownerName}
                            <div className="faint">{a.ownerEmail}</div>
                          </td>
                          <td>
                            <Link href={`/audits/${a.id}`} className="link">
                              {a.name}
                            </Link>
                          </td>
                          <td className="mono small" style={{ wordBreak: 'break-all' }}>
                            {a.targetUrl}
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                a.status === 'running'
                                  ? 'badge-run'
                                  : a.status === 'completed'
                                    ? 'badge-ok'
                                    : a.status === 'failed'
                                      ? 'badge-critical'
                                      : 'badge-warn'
                              }`}
                            >
                              {a.status}
                            </span>
                          </td>
                          <td>{a.findings}</td>
                          <td className="small faint">{a.requests ?? '—'}</td>
                          <td className="small faint">
                            {timeAgo(a.createdAt)}
                            <div>{formatDate(a.createdAt)}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : tab === 'documents' ? (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Uploaded documents ({data.files.length})</div>
                <div className="card-sub">Everything users attached — authorization proofs, scope documents, evidence, reports. Open to read them directly.</div>
              </div>
            </div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              {data.files.length === 0 ? (
                <Empty title="No documents uploaded yet" />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Document</th>
                        <th>Category</th>
                        <th>Owner</th>
                        <th>Audit</th>
                        <th>Size</th>
                        <th>Uploaded</th>
                        <th style={{ width: 170 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.files.map((f) => (
                        <tr key={f.id}>
                          <td>
                            <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>{f.label || f.name}</div>
                            <div className="faint small" style={{ wordBreak: 'break-all' }}>
                              {f.name}
                              {f.note ? ` · ${f.note.slice(0, 100)}` : ''}
                            </div>
                          </td>
                          <td>
                            <span className="badge">{f.category}</span>
                          </td>
                          <td className="small">
                            {f.ownerName}
                            <div className="faint">{f.ownerEmail}</div>
                          </td>
                          <td className="small faint">{f.auditId ? f.auditId.slice(0, 8) : '—'}</td>
                          <td className="small faint">{fmtBytes(f.size)}</td>
                          <td className="small faint">{timeAgo(f.uploadedAt)}</td>
                          <td>
                            <div className="row" style={{ gap: 5, justifyContent: 'flex-end' }}>
                              <a className="btn btn-sm" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                                <ExternalLink size={12} /> Open
                              </a>
                              <a className="btn btn-sm" href={`/api/files/${f.id}?download=1`}>
                                <Download size={12} />
                              </a>
                              <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteFile(f)}>
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Hermes background tasks ({data.hermes.length})</div>
                <div className="card-sub">Workflows users automated with the Hermes Agent.</div>
              </div>
            </div>
            <div className="card-body" style={{ padding: '8px 0 0' }}>
              {data.hermes.length === 0 ? (
                <Empty title="No Hermes tasks yet" />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Owner</th>
                        <th>Task</th>
                        <th>Goal</th>
                        <th>Status</th>
                        <th>Runs</th>
                        <th>Schedule</th>
                        <th>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.hermes.map((h) => (
                        <tr key={h.id}>
                          <td className="small">
                            {h.ownerName}
                            <div className="faint">{h.ownerEmail}</div>
                          </td>
                          <td style={{ fontWeight: 600 }}>{h.name}</td>
                          <td className="small faint">{h.goal}</td>
                          <td>
                            <span
                              className={`badge ${
                                h.status === 'done' ? 'badge-ok' : h.status === 'failed' ? 'badge-critical' : h.status === 'running' ? 'badge-run' : 'badge-warn'
                              }`}
                            >
                              {h.status}
                            </span>
                          </td>
                          <td>{h.runCount}</td>
                          <td className="small faint">{h.intervalMinutes ? `every ${h.intervalMinutes}m` : 'once'}</td>
                          <td className="small faint">{timeAgo(h.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {selectedUser && (
        <div className="drawer-backdrop" onClick={() => setSelectedUserId(null)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640, overflowY: 'auto' }}>
            <div className="row-between">
              <div className="row wrap" style={{ gap: 8 }}>
                <strong style={{ fontSize: 17 }}>{selectedUser.name}</strong>
                {statusBadge(selectedUser)}
                {selectedUser.online && (
                  <span className="badge badge-ok">
                    <CircleDot size={10} /> online
                  </span>
                )}
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedUserId(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="faint small" style={{ wordBreak: 'break-all' }}>
              {selectedUser.email} · joined {formatDate(selectedUser.createdAt)} · last active {selectedUser.lastActiveAt ? timeAgo(selectedUser.lastActiveAt) : 'never'}
            </div>

            <div className="row wrap" style={{ gap: 6 }}>
              {selectedUser.status === 'pending' && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => act(selectedUser.id, 'approve', selectedUser.email)}>
                  <Check size={12} /> Approve
                </button>
              )}
              {!selectedUser.isMainAdmin && selectedUser.status === 'active' && (
                <button type="button" className="btn btn-sm" onClick={() => act(selectedUser.id, 'block', selectedUser.email)}>
                  <Ban size={12} /> Block
                </button>
              )}
              {!selectedUser.isMainAdmin && selectedUser.status === 'blocked' && (
                <button type="button" className="btn btn-sm" onClick={() => act(selectedUser.id, 'unblock', selectedUser.email)}>
                  <RotateCcw size={12} /> Unblock
                </button>
              )}
              {!selectedUser.isMainAdmin && (
                <button type="button" className="btn btn-sm btn-danger" onClick={() => act(selectedUser.id, 'remove', selectedUser.email)}>
                  <Trash2 size={12} /> Remove account
                </button>
              )}
            </div>

            <div className="card">
              <div className="card-body col" style={{ gap: 8 }}>
                <strong style={{ fontSize: 12.5 }}>Usage</strong>
                <div className="row wrap" style={{ gap: 14 }}>
                  <span className="small">
                    <Timer size={12} /> Screen time <strong>{fmtSeconds(selectedUser.totalSeconds)}</strong>
                  </span>
                  <span className="small">
                    <Globe size={12} /> Pages <strong>{selectedUser.pageViews}</strong>
                  </span>
                  <span className="small">
                    <Activity size={12} /> Events <strong>{selectedUser.events}</strong>
                  </span>
                  <span className="small">
                    <Target size={12} /> Audits <strong>{selectedUser.audits}</strong>
                  </span>
                  <span className="small">
                    <FileText size={12} /> Docs <strong>{selectedUser.files}</strong>
                  </span>
                </div>
                {selectedUser.topPages.length > 0 && (
                  <div className="faint small">
                    Top pages: {selectedUser.topPages.map((p) => `${p.path} (${p.count})`).join(' · ')}
                  </div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-body col" style={{ gap: 6 }}>
                <strong style={{ fontSize: 12.5 }}>Device &amp; network</strong>
                <div className="small">
                  <Monitor size={12} /> {deviceLine(selectedUser.device)}
                </div>
                <div className="small faint">
                  Screen {selectedUser.device?.screen || '—'} · viewport {selectedUser.device?.viewport || '—'} · {selectedUser.device?.platform || '—'} ·{' '}
                  {selectedUser.device?.cores || '?'} cores{selectedUser.device?.memory ? ` · ${selectedUser.device.memory} GB RAM` : ''}
                </div>
                <div className="small faint">
                  {selectedUser.device?.lang || '—'} · {selectedUser.device?.tz || 'timezone unknown'}
                </div>
                <div className="small">
                  <Wifi size={12} /> IPs:{' '}
                  {selectedUser.ips.length > 0 ? selectedUser.ips.map((x) => `${x.ip} (${x.count}×)`).join(', ') : selectedUser.lastIp || '—'}
                </div>
                <div className="small">
                  <MapPin size={12} /> {selectedUser.geo || 'location unavailable'}
                </div>
                {selectedUser.device?.ua && (
                  <div className="mono faint small" style={{ wordBreak: 'break-all' }}>
                    {selectedUser.device.ua}
                  </div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-body col" style={{ gap: 6 }}>
                <strong style={{ fontSize: 12.5 }}>Targets &amp; work</strong>
                {selectedUser.targets.length === 0 ? (
                  <div className="faint small">No audits created yet.</div>
                ) : (
                  selectedUser.targets.map((t) => (
                    <div key={t.id} className="row-between" style={{ gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <Link href={`/audits/${t.id}`} className="link small">
                          {t.name}
                        </Link>
                        <div className="mono faint small" style={{ wordBreak: 'break-all' }}>
                          {t.targetUrl}
                        </div>
                      </div>
                      <span className="faint small" style={{ whiteSpace: 'nowrap' }}>
                        {t.status} · {t.findings} finding(s) · {timeAgo(t.createdAt)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-body col" style={{ gap: 5 }}>
                <strong style={{ fontSize: 12.5 }}>Event timeline (latest {userEvents.length})</strong>
                {userEvents.length === 0 ? (
                  <div className="faint small">No events recorded.</div>
                ) : (
                  userEvents.slice(0, 80).map((e) => (
                    <div key={e.id} className="row-between small" style={{ gap: 8, borderBottom: '1px solid rgba(255,255,255,0.04)', padding: '3px 0' }}>
                      <span style={{ minWidth: 0 }}>
                        <span className="faint mono">{new Date(e.ts).toLocaleString()}</span> · {eventLabel(e)}
                        <span className="faint"> · {deviceLine(e.device)}</span>
                      </span>
                      <span className="faint" style={{ whiteSpace: 'nowrap' }}>
                        {timeAgo(e.ts)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
