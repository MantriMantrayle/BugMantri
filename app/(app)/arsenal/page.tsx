'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Bot, Wrench, Search, Brain, CheckCircle2, XCircle, Settings as SettingsIcon } from 'lucide-react';
import { Empty, Spinner } from '@/components/ui';
import { MODULE_LIST } from '@/lib/moduleList';

interface ArsenalData {
  tools: Record<string, boolean>;
  knowledge: {
    total: number;
    skills: number;
    playbooks: number;
    skillNames: string[];
    playbookTitles: { id: string; title: string }[];
    bytes: number;
  };
  hits: { id: string; title: string; category: string; score: number; snippet: string }[];
  query: string;
  agents: { id: string; name: string; role: string; description: string }[];
  llm: { configured: boolean; model: string; baseUrl: string; agent: { enabled: boolean; maxSteps: number } };
}

export default function ArsenalPage() {
  const [data, setData] = useState<ArsenalData | null>(null);
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);

  const load = useCallback((query: string) => {
    setSearching(true);
    fetch(`/api/arsenal${query ? `?q=${encodeURIComponent(query)}` : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setData(d))
      .catch(() => undefined)
      .finally(() => setSearching(false));
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    load(q.trim());
  };

  const tools = data ? Object.entries(data.tools) : [];
  const installed = tools.filter(([, ok]) => ok).length;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Arsenal &amp; Knowledge</div>
          <div className="page-sub">
            Every agent, tool and knowledge pack BugMantri can call on — the full security stack behind the audits.
          </div>
        </div>
        <div className="page-actions">
          <Link href="/settings" className="btn">
            <SettingsIcon size={13} /> LLM settings
          </Link>
        </div>
      </div>

      <div className="page-content">
        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">Knowledge documents</div>
            <div className="stat-value">{data ? data.knowledge.total : '—'}</div>
            <div className="stat-foot">
              {data ? `${data.knowledge.skills} skills · ${data.knowledge.playbooks} playbooks · ${(data.knowledge.bytes / 1024).toFixed(0)} KB` : 'loading…'}
            </div>
            <BookOpen size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Technique modules</div>
            <div className="stat-value">{MODULE_LIST.length}</div>
            <div className="stat-foot">each runs its own probes</div>
            <Wrench size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Server tools ready</div>
            <div className="stat-value">{data ? `${installed}/${tools.length}` : '—'}</div>
            <div className="stat-foot">installed on this host</div>
            <Bot size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">AI agents</div>
            <div className="stat-value">{data ? data.agents.length : '—'}</div>
            <div className="stat-foot">{data?.llm.configured ? data.llm.model : 'no LLM key configured'}</div>
            <Brain size={15} className="stat-icon" />
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Bot size={16} color="#ff8a3d" />
              <div>
                <div className="card-title">Agents</div>
                <div className="card-sub">How the engine divides the work — deterministic scanners plus LLM agents with a sandboxed shell.</div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 10 }}>
            {data?.agents.map((a) => (
              <div key={a.id} className="evidence-block">
                <div className="evidence-label" style={{ cursor: 'default', textTransform: 'none', letterSpacing: 0 }}>
                  <span className="row" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 12.5, color: 'var(--text)' }}>{a.name}</strong>
                    <span className="badge badge-purple">{a.role}</span>
                  </span>
                  {a.id === 'agent' && (
                    <span className="badge">
                      {data.llm.agent.enabled ? `enabled · ${data.llm.agent.maxSteps} steps` : 'disabled'}
                    </span>
                  )}
                </div>
                <div style={{ padding: '9px 12px', fontSize: 12, lineHeight: 1.6, color: 'var(--text-2)' }}>{a.description}</div>
              </div>
            ))}
            {!data && <Empty title="Loading agents…" />}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <BookOpen size={16} color="#4c8dff" />
              <div>
                <div className="card-title">Knowledge base</div>
                <div className="card-sub">
                  Playbooks and imported skills live in <span className="mono">knowledge/</span> and are searched by the autonomous agent before every run.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <form onSubmit={submit} className="row wrap" style={{ gap: 8 }}>
              <div className="row grow" style={{ position: 'relative', minWidth: 240 }}>
                <Search size={14} style={{ position: 'absolute', left: 11, color: 'var(--text-3)' }} />
                <input
                  className="input"
                  style={{ paddingLeft: 32 }}
                  placeholder="Search the knowledge base — e.g. ssrf, jwt, idor, android, reentrancy…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              <button type="submit" className="btn" disabled={searching}>
                {searching ? <Spinner size={13} /> : <Search size={13} />} Search
              </button>
            </form>

            {data && data.query && (
              <div className="col" style={{ gap: 10 }}>
                {data.hits.length === 0 ? (
                  <Empty title="No matching documents" sub="Try another keyword." />
                ) : (
                  data.hits.map((h) => (
                    <div key={h.id} className="evidence-block">
                      <div className="evidence-label" style={{ cursor: 'default', textTransform: 'none', letterSpacing: 0 }}>
                        <span style={{ color: 'var(--text)', fontSize: 12.5 }}>{h.title}</span>
                        <span className="badge">{h.category}</span>
                      </div>
                      <pre className="evidence-pre">{h.snippet}</pre>
                      <div className="faint small mono" style={{ padding: '6px 12px', textTransform: 'none' }}>
                        knowledge/{h.id}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {data && (
              <div className="col" style={{ gap: 8 }}>
                <div className="row wrap" style={{ gap: 6 }}>
                  {data.knowledge.playbookTitles.map((p) => (
                    <span key={p.id} className="chip">
                      {p.title}
                    </span>
                  ))}
                </div>
                <div className="label" style={{ marginTop: 4 }}>
                  Imported skills ({data.knowledge.skills})
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  {data.knowledge.skillNames.slice(0, 60).map((n) => (
                    <span key={n} className="chip" style={{ fontSize: 11 }}>
                      {n}
                    </span>
                  ))}
                  {data.knowledge.skillNames.length > 60 && (
                    <span className="faint small">+{data.knowledge.skillNames.length - 60} more</span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Wrench size={16} color="#46a758" />
              <div>
                <div className="card-title">Tool arsenal</div>
                <div className="card-sub">
                  Server-side tools installed by <span className="mono">scripts/install-tools.sh</span> in the Docker image — this list reflects live{' '}
                  <span className="mono">command -v</span> checks on the server. Desktop and external platforms (Wireshark, Metasploit, Splunk, …) are in the{' '}
                  <Link href="/toolbox" className="link">Toolbox</Link>.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body row wrap" style={{ gap: 8 }}>
            {!data && <Empty title="Checking tools…" />}
            {tools.map(([name, ok]) => (
              <span key={name} className={`chip`} style={{ color: ok ? '#8fdd9f' : '#7c7c88', borderColor: ok ? 'rgba(70,167,88,0.35)' : undefined }}>
                {ok ? <CheckCircle2 size={12} color="#46a758" /> : <XCircle size={12} color="#55555f" />}
                {name}
              </span>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Brain size={16} color="#c4b5fd" />
              <div>
                <div className="card-title">Model & agent runtime</div>
                <div className="card-sub">All LLM calls (scope parsing, agent steps, triage, summary) use this endpoint; usage is on the Inference page.</div>
              </div>
            </div>
          </div>
          <div className="card-body row wrap" style={{ gap: 20 }}>
            <div>
              <div className="stat-label">Provider</div>
              <div style={{ fontWeight: 600, marginTop: 4 }}>{data?.llm.baseUrl || '—'}</div>
            </div>
            <div>
              <div className="stat-label">Model</div>
              <div style={{ fontWeight: 600, marginTop: 4 }}>{data?.llm.model || '—'}</div>
            </div>
            <div>
              <div className="stat-label">Agent</div>
              <div style={{ fontWeight: 600, marginTop: 4 }}>
                {data?.llm.agent.enabled ? `enabled (up to ${data.llm.agent.maxSteps} steps per audit)` : 'disabled'}
              </div>
            </div>
            <div>
              <div className="stat-label">Status</div>
              <div style={{ marginTop: 4 }}>
                <span className={`badge ${data?.llm.configured ? 'badge-ok' : 'badge-warn'}`}>
                  {data?.llm.configured ? 'key configured' : 'no key'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
