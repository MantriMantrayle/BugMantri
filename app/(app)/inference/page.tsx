'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Brain, Settings as SettingsIcon } from 'lucide-react';
import { timeAgo } from '@/lib/helpers';
import { Empty } from '@/components/ui';

interface InferenceRow {
  id: string;
  at: string;
  auditId?: string;
  purpose: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  ms: number;
  ok: boolean;
  error?: string;
}

export default function InferencePage() {
  const [logs, setLogs] = useState<InferenceRow[] | null>(null);
  const [totals, setTotals] = useState({ calls: 0, ok: 0, promptTokens: 0, completionTokens: 0 });
  const [config, setConfig] = useState<{ model: string; baseUrl: string; configured: boolean } | null>(null);

  useEffect(() => {
    const load = () =>
      fetch('/api/inference')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) {
            setLogs(d.logs || []);
            setTotals(d.totals || totals);
            setConfig(d.config);
          }
        })
        .catch(() => setLogs([]));
    void load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Inference</div>
          <div className="page-sub">Every LLM call BugMantri makes — scope parsing, finding triage and summaries — with token usage.</div>
        </div>
        <div className="page-actions">
          <Link href="/settings" className="btn">
            <SettingsIcon size={13} /> LLM settings
          </Link>
        </div>
      </div>

      <div className="page-content">
        <div className="card">
          <div className="card-body row wrap" style={{ gap: 20 }}>
            <div className="row" style={{ gap: 10 }}>
              <span
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  background: 'rgba(167,139,250,0.12)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Brain size={17} color="#c4b5fd" />
              </span>
              <div>
                <div style={{ fontWeight: 650 }}>
                  {config?.configured ? 'Model connected' : 'No model configured'}
                </div>
                <div className="faint small">
                  {config ? `${config.model} · ${config.baseUrl}` : '—'}
                </div>
              </div>
            </div>
            <div className="row wrap grow" style={{ gap: 26, justifyContent: 'flex-end' }}>
              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{totals.calls}</div>
                <div className="faint" style={{ fontSize: 9.5, letterSpacing: '0.08em' }}>CALLS</div>
              </div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{totals.ok}</div>
                <div className="faint" style={{ fontSize: 9.5, letterSpacing: '0.08em' }}>SUCCEEDED</div>
              </div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{totals.promptTokens.toLocaleString()}</div>
                <div className="faint" style={{ fontSize: 9.5, letterSpacing: '0.08em' }}>PROMPT TOKENS</div>
              </div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{totals.completionTokens.toLocaleString()}</div>
                <div className="faint" style={{ fontSize: 9.5, letterSpacing: '0.08em' }}>COMPLETION TOKENS</div>
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          {logs === null ? (
            <Empty title="Loading inference log…" />
          ) : logs.length === 0 ? (
            <Empty
              title="No LLM calls yet"
              sub="Add a DeepSeek / TokenRouter / OpenRouter key in Settings. The next audit will triage findings and write a summary."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Purpose</th>
                    <th>Model</th>
                    <th>Tokens (in → out)</th>
                    <th>Latency</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="faint small">{timeAgo(l.at)}</td>
                      <td>{l.purpose}</td>
                      <td className="mono small">{l.model}</td>
                      <td className="small">
                        {l.promptTokens ?? '—'} → {l.completionTokens ?? '—'}
                      </td>
                      <td className="small">{l.ms}ms</td>
                      <td>
                        {l.ok ? (
                          <span className="badge badge-ok">ok</span>
                        ) : (
                          <span className="badge badge-critical" title={l.error || ''}>
                            error
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
