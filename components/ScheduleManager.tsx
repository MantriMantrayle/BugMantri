'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Play, Trash2, Plus, Loader2, Power, CalendarClock } from 'lucide-react';
import type { Schedule } from '@/lib/types';
import { formatDate, timeAgo } from '@/lib/helpers';
import { Empty, Notice } from '@/components/ui';

function intervalLabel(min: number): string {
  if (min % 1440 === 0) return `every ${min / 1440} day${min / 1440 > 1 ? 's' : ''}`;
  if (min % 60 === 0) return `every ${min / 60} hour${min / 60 > 1 ? 's' : ''}`;
  return `every ${min} min`;
}

export default function ScheduleManager({ mode }: { mode: 'scheduled' | 'continuous' }) {
  const router = useRouter();
  const continuous = mode === 'continuous';
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [name, setName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [scopeText, setScopeText] = useState('');
  const [intervalMinutes, setIntervalMinutes] = useState(continuous ? 60 : 1440);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetch('/api/schedules')
      .then((r) => (r.ok ? r.json() : { schedules: [] }))
      .then((d) => setSchedules((d.schedules || []).filter((s: Schedule) => (continuous ? s.continuous : !s.continuous))))
      .catch(() => setSchedules([]));
  }, [continuous]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, targetUrl, scopeText, intervalMinutes, continuous }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not create schedule');
      setName('');
      setTargetUrl('');
      setScopeText('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create schedule');
    } finally {
      setBusy(false);
    }
  };

  const act = async (id: string, action: 'toggle' | 'delete' | 'run-now') => {
    if (action === 'delete' && !confirm('Delete this schedule?')) return;
    const res = await fetch(`/api/schedules/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    if (action === 'run-now' && res.ok) {
      const d = await res.json();
      if (d.auditId) router.push(`/audits/${d.auditId}`);
      return;
    }
    await load();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">{continuous ? 'Continuous testing' : 'Scheduled Audits'}</div>
          <div className="page-sub">
            {continuous
              ? 'Keep testing on an interval — every run creates a fresh audit with the full pipeline.'
              : 'Run one-off audits automatically at a chosen interval (daily, weekly…).'}
          </div>
        </div>
      </div>

      <div className="page-content">
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">New {continuous ? 'continuous scan' : 'scheduled audit'}</div>
              <div className="card-sub">The target is re-scanned automatically — findings, assets and the request log are kept per run.</div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            {error && <Notice kind="error">{error}</Notice>}
            <form onSubmit={create} className="col" style={{ gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label className="label">Target URL *</label>
                  <input
                    className="input"
                    required
                    placeholder="https://staging.example.com"
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label">Name (optional)</label>
                  <input className="input" placeholder="Acme staging monitor" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="field">
                  <label className="label">Interval</label>
                  <select className="select" value={intervalMinutes} onChange={(e) => setIntervalMinutes(Number(e.target.value))}>
                    <option value={1}>Every minute (demo)</option>
                    <option value={5}>Every 5 minutes</option>
                    <option value={15}>Every 15 minutes</option>
                    <option value={60}>Every hour</option>
                    <option value={360}>Every 6 hours</option>
                    <option value={1440}>Every day</option>
                    <option value={10080}>Every week</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label">Scope (optional)</label>
                  <input
                    className="input"
                    placeholder="Paste in-scope / out-of-scope hosts"
                    value={scopeText}
                    onChange={(e) => setScopeText(e.target.value)}
                  />
                </div>
              </div>
              <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy}>
                {busy ? <Loader2 size={13} className="spin" /> : <Plus size={13} />}
                Create {continuous ? 'continuous scan' : 'schedule'}
              </button>
            </form>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">{continuous ? 'Continuous scans' : 'Schedules'}</div>
              <div className="card-sub">{schedules ? `${schedules.length} configured` : 'Loading…'}</div>
            </div>
          </div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            {schedules === null ? (
              <Empty title="Loading…" />
            ) : schedules.length === 0 ? (
              <Empty
                title={continuous ? 'No continuous scans yet' : 'No scheduled audits yet'}
                sub="Create one above — it starts automatically on the server when due."
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Scan</th>
                      <th>Interval</th>
                      <th>Last run</th>
                      <th>Next run</th>
                      <th>Status</th>
                      <th style={{ width: 180 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedules.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{s.name}</div>
                          <div className="faint small">{s.targetUrl}</div>
                        </td>
                        <td>
                          <span className="row" style={{ gap: 6 }}>
                            <CalendarClock size={13} className="faint" /> {intervalLabel(s.intervalMinutes)}
                          </span>
                        </td>
                        <td className="faint small">{s.lastRunAt ? timeAgo(s.lastRunAt) : 'never'}</td>
                        <td className="faint small">
                          {s.enabled && s.nextRunAt ? formatDate(s.nextRunAt) : '—'}
                        </td>
                        <td>
                          <span className={`badge ${s.enabled ? 'badge-ok' : ''}`}>{s.enabled ? 'enabled' : 'paused'}</span>
                        </td>
                        <td>
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                            <button type="button" className="btn btn-sm" title="Run now" onClick={() => act(s.id, 'run-now')}>
                              <Play size={12} />
                            </button>
                            <button type="button" className="btn btn-sm" title={s.enabled ? 'Pause' : 'Enable'} onClick={() => act(s.id, 'toggle')}>
                              <Power size={12} />
                            </button>
                            <button type="button" className="btn btn-sm btn-danger" title="Delete" onClick={() => act(s.id, 'delete')}>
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
      </div>
    </>
  );
}
