'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bot, Play, Square, Trash2, Loader2, Sparkles, Clock, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { Empty, Notice } from '@/components/ui';
import { formatDate, timeAgo } from '@/lib/helpers';
import { HERMES_TEMPLATES } from '@/lib/hermesTemplates';
import type { HermesStep, HermesTask } from '@/lib/types';

type TaskSummary = HermesTask & { stepCount?: number; isRunning?: boolean };

const TOOL_OPTIONS = [
  { id: 'run', label: 'Shell (sandboxed curl / python / openssl / dig …)' },
  { id: 'http', label: 'HTTP GET' },
  { id: 'remember', label: 'Durable memory' },
  { id: 'finish', label: 'Finish' },
];

function stepColor(type: HermesStep['type']): string {
  switch (type) {
    case 'thought':
      return '#c4b5fd';
    case 'tool':
      return '#9ec1ff';
    case 'output':
      return '#a1a1aa';
    case 'final':
      return '#8fdd9f';
    case 'error':
      return '#ff8c90';
    default:
      return '#a1a1aa';
  }
}

export default function HermesPage() {
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [tools, setTools] = useState<string[]>(['run', 'http', 'remember', 'finish']);
  const [maxSteps, setMaxSteps] = useState(6);
  const [intervalMinutes, setIntervalMinutes] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HermesTask | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/hermes');
      const d = await res.json().catch(() => ({}));
      if (res.ok) setTasks(d.tasks || []);
    } catch {
      /* ignore polling errors */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/hermes/${id}`);
      const d = await res.json().catch(() => ({}));
      if (res.ok) setDetail(d.task);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!openId) {
      setDetail(null);
      return;
    }
    void loadDetail(openId);
    const t = setInterval(() => void loadDetail(openId), 3000);
    return () => clearInterval(t);
  }, [openId, loadDetail]);

  const useTemplate = (id: string) => {
    const tpl = HERMES_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    setName(tpl.name);
    setGoal(tpl.goal);
    setTools(tpl.tools);
    setMaxSteps(tpl.maxSteps);
    setIntervalMinutes(tpl.intervalMinutes ? String(tpl.intervalMinutes) : '');
    setError('');
    setMsg(`Template loaded: ${tpl.name}. Edit the example URL(s) to your authorised target before starting.`);
  };

  const tile = () => {
    setError('');
    setMsg('');
    setBusyId(null);
  };

  const create = async () => {
    init();
    if (goal.trim().length < 8) {
      setError('Describe what Hermes should do (at least 8 characters).');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/hermes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          goal,
          tools,
          maxSteps,
          intervalMinutes: intervalMinutes.trim() ? Number(intervalMinutes) : null,
          enabled: Boolean(intervalMinutes.trim()),
          start: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not create the Hermes task');
      setMsg('Hermes task started. Open it below to watch every step live.');
      setName('');
      setGoal('');
      setIntervalMinutes('');
      if (d.task?.id) setOpenId(d.task.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the Hermes task');
    } finally {
      setCreating(false);
    }
  };

  function init() {
    setError('');
    setMsg('');
  }

  const act = async (id: string, action: 'start' | 'stop' | 'delete' | 'toggle') => {
    if (action === 'delete' && !confirm('Delete this Hermes task and its steps log?')) return;
    setBusyId(id);
    setError('');
    setMsg('');
    try {
      const res = await fetch(`/api/hermes/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Action failed');
      if (action === 'delete' && openId === id) setOpenId(null);
      await load();
      if (openId === id) await loadDetail(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const toggleTool = (id: string) => {
    setTools((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Hermes Agent</div>
          <div className="page-sub">
            A Hermes-style autonomous assistant for background work: give it a goal, it plans steps and runs sandboxed shell commands, HTTP requests and durable
            memory notes — now or on a schedule.
          </div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={() => load()} disabled={loading}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="page-content col" style={{ gap: 16 }}>
        {error && <Notice kind="error">{error}</Notice>}
        {msg && <Notice kind="ok">{msg}</Notice>}

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Bot size={16} color="#8fdd9f" />
              <div>
                <div className="card-title">New Hermes task</div>
                <div className="card-sub">Start from a template or describe any workflow on a target you own or are authorised to test.</div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              {HERMES_TEMPLATES.map((t) => (
                <button key={t.id} type="button" className="btn btn-sm" onClick={() => useTemplate(t.id)} title={t.description}>
                  <Sparkles size={12} /> {t.name}
                </button>
              ))}
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="label">Task name (optional)</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Nightly header check" maxLength={120} />
              </div>
              <div className="field">
                <label className="label">Repeat every N minutes (optional)</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(e.target.value)}
                  placeholder="Leave empty for one-off run"
                />
              </div>
            </div>
            <div className="field">
              <label className="label">Goal</label>
              <textarea
                className="textarea"
                style={{ minHeight: 110 }}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Example: Fetch https://staging.example.com with the http tool, inspect its security headers, try /.env and /robots.txt, and finish with a prioritized list of issues."
              />
              <span className="hint">Only test targets you are authorised to test. Hermes commands run in the same sandbox as the audit agent (curl, python3, openssl, dig, …).</span>
            </div>
            <div className="row wrap" style={{ gap: 14 }}>
              {TOOL_OPTIONS.map((t) => (
                <label key={t.id} className="checkbox-row">
                  <input type="checkbox" checked={tools.includes(t.id)} onChange={() => toggleTool(t.id)} />
                  {t.label}
                </label>
              ))}
              <label className="row small faint" style={{ gap: 6 }}>
                Max steps
                <select className="select" style={{ width: 72, padding: '4px 6px' }} value={maxSteps} onChange={(e) => setMaxSteps(Number(e.target.value))}>
                  {[3, 4, 5, 6, 8, 10, 12].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div>
              <button type="button" className="btn btn-primary" onClick={create} disabled={creating}>
                {creating ? <Loader2 size={13} className="spin" /> : <Play size={13} />} Start Hermes task
              </button>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Hermes tasks ({tasks.length})</div>
              <div className="card-sub">Each task runs in the background on the server; open one to watch its thoughts, tool calls and outputs step by step.</div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 10 }}>
            {loading ? (
              <Empty title="Loading Hermes tasks…" />
            ) : tasks.length === 0 ? (
              <Empty title="No Hermes tasks yet" sub="Pick a template above or write a goal to get started." />
            ) : (
              tasks.map((t) => {
                const running = t.isRunning || t.status === 'running';
                const open = openId === t.id;
                return (
                  <div key={t.id} className="card" style={{ background: 'var(--bg-2, rgba(255,255,255,0.015))' }}>
                    <div className="card-body col" style={{ gap: 8 }}>
                      <div className="row-between" style={{ gap: 10 }}>
                        <div style={{ minWidth: 0 }}>
                          <div className="row wrap" style={{ gap: 8 }}>
                            <strong style={{ fontSize: 13 }}>{t.name}</strong>
                            <span
                              className={`badge ${
                                running ? 'badge-run' : t.status === 'done' ? 'badge-ok' : t.status === 'failed' ? 'badge-critical' : 'badge-warn'
                              }`}
                            >
                              {running ? 'running' : t.status}
                            </span>
                            {t.intervalMinutes ? (
                              <span className="badge">
                                <Clock size={10} /> every {t.intervalMinutes}m {t.enabled ? '' : '(paused)'}
                              </span>
                            ) : null}
                            {t.model ? <span className="badge badge-purple">{t.model}</span> : null}
                          </div>
                          <div className="faint small" style={{ marginTop: 4 }}>
                            {formatDate(t.createdAt)} · {t.runCount || 0} run(s) · {t.stepCount ?? (t.steps || []).length} step(s) · last run{' '}
                            {t.lastRunAt ? timeAgo(t.lastRunAt) : '—'}
                          </div>
                        </div>
                        <div className="row wrap" style={{ gap: 6 }}>
                          {running ? (
                            <button type="button" className="btn btn-sm" onClick={() => act(t.id, 'stop')} disabled={busyId === t.id}>
                              <Square size={12} /> Stop
                            </button>
                          ) : (
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => act(t.id, 'start')} disabled={busyId === t.id}>
                              {busyId === t.id ? <Loader2 size={12} className="spin" /> : <Play size={12} />} Run
                            </button>
                          )}
                          {t.intervalMinutes ? (
                            <button type="button" className="btn btn-sm" onClick={() => act(t.id, 'toggle')} disabled={busyId === t.id}>
                              {t.enabled ? 'Pause' : 'Resume'}
                            </button>
                          ) : null}
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => act(t.id, 'delete')} disabled={busyId === t.id}>
                            <Trash2 size={12} />
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => setOpenId(open ? null : t.id)}>
                            {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />} {open ? 'Hide' : 'Steps'}
                          </button>
                        </div>
                      </div>
                      <div className="small" style={{ whiteSpace: 'pre-wrap', color: 'var(--text-2, #b4b4bd)' }}>
                        {t.goal.length > 420 ? `${t.goal.slice(0, 420)}…` : t.goal}
                      </div>
                      {t.result && !open && (
                        <div className="small" style={{ color: '#8fdd9f', whiteSpace: 'pre-wrap' }}>
                          <strong>Result:</strong> {t.result.slice(0, 500)}
                          {t.result.length > 500 ? '…' : ''}
                        </div>
                      )}
                      {open && detail && detail.id === t.id && (
                        <div className="col" style={{ gap: 6, marginTop: 6 }}>
                          {(detail.steps || []).length === 0 && <div className="faint small">No steps yet{running ? ' — Hermes is thinking…' : '.'}</div>}
                          {(detail.steps || []).map((s, i) => (
                            <div
                              key={i}
                              style={{
                                borderLeft: `2px solid ${stepColor(s.type)}`,
                                padding: '4px 10px',
                                background: 'rgba(255,255,255,0.02)',
                                borderRadius: 6,
                              }}
                            >
                              <div className="faint small">
                                {new Date(s.at).toLocaleTimeString()} · {s.type}
                                {s.tool ? ` · ${s.tool}` : ''}
                              </div>
                              <div
                                className={s.type === 'tool' || s.type === 'output' ? 'mono small' : 'small'}
                                style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: stepColor(s.type) === '#a1a1aa' ? undefined : stepColor(s.type) }}
                              >
                                {s.text}
                              </div>
                            </div>
                          ))}
                          {detail.result && (
                            <div style={{ border: '1px solid rgba(143,221,159,0.35)', background: 'rgba(143,221,159,0.06)', borderRadius: 8, padding: '8px 10px' }}>
                              <div className="small" style={{ fontWeight: 650, marginBottom: 4 }}>
                                Final result
                              </div>
                              <div className="small" style={{ whiteSpace: 'pre-wrap' }}>
                                {detail.result}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </>
  );
}
