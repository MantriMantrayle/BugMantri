'use client';

import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Check, Ban, Trash2, RotateCcw, RefreshCw, Users, Clock, Mail } from 'lucide-react';
import { Empty, Notice, Spinner } from '@/components/ui';
import { formatDate, timeAgo } from '@/lib/helpers';

interface AdminUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  role: 'admin' | 'user';
  status: 'pending' | 'active' | 'blocked';
  isMainAdmin: boolean;
  audits: number;
}

interface AdminData {
  users: AdminUser[];
  totals: { total: number; pending: number; active: number; blocked: number };
  adminEmail: string;
}

export default function AdminPage() {
  const [data, setData] = useState<AdminData | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mailBusy, setMailBusy] = useState(false);
  const [mailMsg, setMailMsg] = useState('');
  const [mailOk, setMailOk] = useState(true);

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
        setMailMsg(
          `Test email not delivered yet: ${d.detail || 'the administrator inbox needs to click the one-time "Activate Form" email first, then try again'}.`
        );
      }
    } catch (e) {
      setMailOk(false);
      setMailMsg(e instanceof Error ? e.message : 'Could not send the test email');
    } finally {
      setMailBusy(false);
    }
  };

  const load = useCallback(() => {
    fetch('/api/admin/users')
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(d?.error || 'Could not load users');
        return d;
      })
      .then((d) => {
        setData(d);
        setErr('');
      })
      .catch((e) => setErr(e instanceof Error ? e.message : 'Could not load users'));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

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
      setData(d);
      setMsg(
        action === 'approve'
          ? `Approved ${email} — they can sign in now.`
          : action === 'block'
            ? `Blocked ${email}.`
            : action === 'unblock'
              ? `Unblocked ${email}.`
              : `Removed ${email} and their workspace data.`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const badge = (u: AdminUser) => {
    if (u.isMainAdmin) return <span className="badge badge-purple"><ShieldCheck size={11} /> main admin</span>;
    if (u.status === 'pending') return <span className="badge badge-warn"><Clock size={11} /> pending approval</span>;
    if (u.status === 'blocked') return <span className="badge badge-critical"><Ban size={11} /> blocked</span>;
    return <span className="badge badge-ok">active</span>;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Admin · Users</div>
          <div className="page-sub">
            {data ? (
              <>
                New signups wait here until you approve them. You can block or remove any account at any time.
              </>
            ) : (
              'Manage who can use this BugMantri instance.'
            )}
          </div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={testEmail} disabled={mailBusy}>
            {mailBusy ? <Spinner size={12} /> : <Mail size={13} />} Send test email
          </button>
          <button type="button" className="btn" onClick={load}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="page-content">
        {err && <Notice kind="error">{err}</Notice>}
        {msg && <Notice kind="ok">{msg}</Notice>}
        {mailMsg && <Notice kind={mailOk ? 'ok' : 'warn'}>{mailMsg}</Notice>}

        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">Pending approval</div>
            <div className="stat-value">{data ? data.totals.pending : '—'}</div>
            <div className="stat-foot">waiting for the admin</div>
            <Clock size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Active accounts</div>
            <div className="stat-value">{data ? data.totals.active : '—'}</div>
            <div className="stat-foot">can sign in</div>
            <Users size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Blocked</div>
            <div className="stat-value">{data ? data.totals.blocked : '—'}</div>
            <div className="stat-foot">access disabled</div>
            <Ban size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Total accounts</div>
            <div className="stat-value">{data ? data.totals.total : '—'}</div>
            <div className="stat-foot">including the admin</div>
            <ShieldCheck size={15} className="stat-icon" />
          </div>
        </div>

        <div className="card">
          {!data ? (
            <Empty title="Loading users…" />
          ) : data.users.length === 0 ? (
            <Empty title="No users yet" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Status</th>
                    <th>Audits</th>
                    <th>Joined</th>
                    <th style={{ width: 250 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{u.name}</div>
                        <div className="faint small">{u.email}</div>
                      </td>
                      <td>{badge(u)}</td>
                      <td>{u.audits}</td>
                      <td className="faint small" title={u.createdAt}>
                        {timeAgo(u.createdAt)} <span className="faint">· {formatDate(u.createdAt)}</span>
                      </td>
                      <td>
                        {!u.isMainAdmin && (
                          <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                            {u.status === 'pending' && (
                              <>
                                <button type="button" className="btn btn-sm btn-primary" disabled={busyId === u.id} onClick={() => act(u.id, 'approve', u.email)}>
                                  {busyId === u.id ? <Spinner size={12} /> : <Check size={12} />} Approve
                                </button>
                                <button type="button" className="btn btn-sm btn-danger" disabled={busyId === u.id} onClick={() => act(u.id, 'remove', u.email)}>
                                  <Trash2 size={12} /> Reject
                                </button>
                              </>
                            )}
                            {u.status === 'active' && (
                              <>
                                <button type="button" className="btn btn-sm" disabled={busyId === u.id} onClick={() => act(u.id, 'block', u.email)}>
                                  <Ban size={12} /> Block
                                </button>
                                <button type="button" className="btn btn-sm btn-danger" disabled={busyId === u.id} onClick={() => act(u.id, 'remove', u.email)}>
                                  <Trash2 size={12} /> Remove
                                </button>
                              </>
                            )}
                            {u.status === 'blocked' && (
                              <>
                                <button type="button" className="btn btn-sm" disabled={busyId === u.id} onClick={() => act(u.id, 'unblock', u.email)}>
                                  <RotateCcw size={12} /> Unblock
                                </button>
                                <button type="button" className="btn btn-sm btn-danger" disabled={busyId === u.id} onClick={() => act(u.id, 'remove', u.email)}>
                                  <Trash2 size={12} /> Remove
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="small faint">
          You are signed in as the main administrator — that account is always active and admin. New signups
          send an approval email to the administrator inbox (use “Send test email” to check delivery; the first
          email may ask you to click “Activate Form” once). Removing an account deletes the user and their
          audits/schedules/settings/wallet, and signs them out immediately.
        </div>
      </div>
    </>
  );
}
