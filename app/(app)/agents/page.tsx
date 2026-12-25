'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Cpu, Brain, Sparkles, ThumbsUp, ThumbsDown, Settings as SettingsIcon, RefreshCw, Layers, ShieldCheck } from 'lucide-react';
import { Empty, Notice } from '@/components/ui';
import { timeAgo } from '@/lib/helpers';

interface AgentSpec {
  id: string;
  name: string;
  stage: string;
  description: string;
  skills: string[];
  modelRole?: string;
}

interface AgentsData {
  configured: boolean;
  chain: { id: string; kind: 'primary' | 'fallback'; label: string; baseUrl: string; model: string; key: string; tags?: string[] }[];
  pool?: { id: string; label: string; model: string; key: string; tags: string[]; inFlight: number; coolingForSec: number; uses: number; ok: number; failures: number }[];
  models: Record<string, string>;
  agents: AgentSpec[];
  learning: {
    total: number;
    confirmed: number;
    rejected: number;
    accuracy: number | null;
    recent: { id: string; findingTitle: string; helpful: boolean; note?: string; createdAt: string; category?: string }[];
  };
  inference: { model: string; calls: number; ok: number; okRate: number; avgMs: number; purposes: string[] }[];
  inferenceTotal: number;
}

export default function AgentsPage() {
  const [data, setData] = useState<AgentsData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/agents');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not load agent status');
      setData(d);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load agent status');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">AI &amp; Agents</div>
          <div className="page-sub">
            The multi-agent pipeline, the model fallback chain and the learning loop — every agent works even without one specific provider.
          </div>
        </div>
        <div className="page-actions">
          <Link href="/settings" className="btn">
            <SettingsIcon size={13} /> Model settings
          </Link>
          <button type="button" className="btn" onClick={() => load()} disabled={loading}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="page-content col" style={{ gap: 16 }}>
        {error && <Notice kind="error">{error}</Notice>}

        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">Agents in the pipeline</div>
            <div className="stat-value">{data ? data.agents.length : '—'}</div>
            <div className="stat-foot">specialised roles</div>
            <Layers size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Model chain</div>
            <div className="stat-value">{data ? data.chain.length : '—'}</div>
            <div className="stat-foot">{data?.configured ? 'provider(s) ready with fallback' : 'no provider configured yet'}</div>
            <Cpu size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Model calls logged</div>
            <div className="stat-value">{data ? data.inferenceTotal : '—'}</div>
            <div className="stat-foot">across every agent</div>
            <Brain size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Feedback accuracy</div>
            <div className="stat-value">{data?.learning.accuracy !== null && data?.learning.accuracy !== undefined ? `${data.learning.accuracy}%` : '—'}</div>
            <div className="stat-foot">
              {data ? `${data.learning.confirmed} confirmed · ${data.learning.rejected} rejected` : 'no feedback yet'}
            </div>
            <Sparkles size={15} className="stat-icon" />
          </div>
        </div>

        {data && !data.configured && (
          <Notice kind="warn">
            No LLM provider configured yet. Deterministic agents (recon, web auditor, injection, access-control, correlation, report template) still run without a
            key. <Link href="/settings" className="link">Add a provider in Settings</Link> to enable the AI agents.
          </Notice>
        )}

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Model routing &amp; fallback chain</div>
              <div className="card-sub">
                All configured keys form a worker pool. Concurrent tasks are spread across keys (least-busy first, then rotation), keys tagged for a task are
                preferred for it, and failed / rate-limited keys cool down while work rolls over to the next key. You are never tied to one vendor or model.
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 10 }}>
            {!data || data.chain.length === 0 ? (
              <Empty title="No provider configured" sub="Settings → AI model: add a primary key, then add fallback providers to the model chain." />
            ) : (
              data.chain.map((c, i) => (
                <div key={`${c.id}-${i}`} className="row-between" style={{ gap: 10, border: '1px solid var(--border, rgba(255,255,255,0.08))', borderRadius: 10, padding: '10px 12px' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row wrap" style={{ gap: 8 }}>
                      <span className={`badge ${c.kind === 'primary' ? 'badge-ok' : 'badge-purple'}`}>{c.kind === 'primary' ? '1 · primary' : `${i + 1} · fallback`}</span>
                      <strong style={{ fontSize: 13 }}>{c.label}</strong>
                    </div>
                    <div className="faint small mono" style={{ wordBreak: 'break-all', marginTop: 4 }}>
                      {c.model} · {c.baseUrl} · key {c.key}
                    </div>
                    <div className="row wrap" style={{ gap: 4, marginTop: 6 }}>
                      {(c.tags && c.tags.length ? c.tags : ['general']).map((t) => (
                        <span key={t} className="badge badge-purple">
                          {t}
                        </span>
                      ))}
                      {(() => {
                        const p = (data.pool || []).find((x) => x.id === c.id);
                        if (!p) return null;
                        return (
                          <span className="faint small">
                            {p.uses} call(s) · {p.ok} ok · {p.failures} failed{p.coolingForSec > 0 ? ` · cooling ${p.coolingForSec}s` : ''}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              ))
            )}
            <div className="faint small">
              Per-agent model overrides (Settings → models):{' '}
              {data && Object.keys(data.models).length
                ? Object.entries(data.models)
                    .map(([k, v]) => `${k} → ${v}`)
                    .join(' · ')
                : 'none — every agent uses the chain above.'}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Agent roster</div>
              <div className="card-sub">Each stage of an audit and background automation is handled by a specialised agent with its own skills.</div>
            </div>
          </div>
          <div className="card-body">
            <div className="tech-grid">
              {(data?.agents || []).map((a) => (
                <div key={a.id} className="tech-card" style={{ alignItems: 'stretch' }}>
                  <div className="tech-name">
                    <span>{a.name}</span>
                    <ShieldCheck size={14} color="#8fdd9f" />
                  </div>
                  <div className="tech-meta" style={{ marginBottom: 6 }}>
                    {a.stage}
                    {a.modelRole ? ` · model role: ${a.modelRole}` : ''}
                  </div>
                  <div className="small" style={{ lineHeight: 1.5 }}>
                    {a.description}
                  </div>
                  <div className="row wrap" style={{ gap: 4, marginTop: 8 }}>
                    {a.skills.map((s) => (
                      <span key={s} className="badge">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Learning loop (“training”)</div>
              <div className="card-sub">
                Every time you confirm or reject an AI verdict on a finding (thumbs up / down in the finding panel), the correction is stored and fed back into
                the triage, scope and report prompts as few-shot guidance — the agents get sharper with use on your own targets.
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 10 }}>
            {!data || data.learning.recent.length === 0 ? (
              <Empty title="No feedback yet" sub="Open any finding with an AI verification and press 👍 or 👎 — it becomes training signal for the agents." />
            ) : (
              data.learning.recent.map((f) => (
                <div key={f.id} className="row-between" style={{ gap: 10, border: '1px solid var(--border, rgba(255,255,255,0.08))', borderRadius: 10, padding: '8px 12px' }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {f.helpful ? <ThumbsUp size={13} color="#8fdd9f" /> : <ThumbsDown size={13} color="#ff8c90" />}
                      <strong style={{ fontSize: 12.5 }}>{f.findingTitle}</strong>
                      <span className="badge">{f.category || 'finding'}</span>
                    </div>
                    {f.note && <div className="small faint" style={{ marginTop: 3 }}>{f.note}</div>}
                  </div>
                  <span className="faint small">{timeAgo(f.createdAt)}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Model performance</div>
              <div className="card-sub">Real calls recorded by the inference logger for this workspace — success rate and latency per model.</div>
            </div>
          </div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            {!data || data.inference.length === 0 ? (
              <Empty title="No inference calls yet" sub="Run an audit with an AI provider configured to see per-model stats." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Calls</th>
                      <th>Success</th>
                      <th>Avg latency</th>
                      <th>Used by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.inference.map((r) => (
                      <tr key={r.model}>
                        <td className="mono small" style={{ wordBreak: 'break-all' }}>
                          {r.model}
                        </td>
                        <td>{r.calls}</td>
                        <td>
                          <span className={`badge ${r.okRate >= 80 ? 'badge-ok' : r.okRate >= 40 ? 'badge-warn' : 'badge-critical'}`}>{r.okRate}%</span>
                        </td>
                        <td className="small faint">{r.avgMs} ms</td>
                        <td className="small faint">{r.purposes.join(', ')}</td>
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
