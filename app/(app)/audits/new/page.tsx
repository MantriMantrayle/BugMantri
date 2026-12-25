'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Sparkles, Loader2, Plus, X, Rocket, ShieldCheck, Info } from 'lucide-react';
import { MODULE_LIST } from '@/lib/moduleList';
import type { ScopeConfig } from '@/lib/types';
import { Notice } from '@/components/ui';

function NewAuditPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [name, setName] = useState(searchParams.get('name') || '');
  const [targetUrl, setTargetUrl] = useState(searchParams.get('target') || '');
  const [description, setDescription] = useState(searchParams.get('description') || '');
  const [scopeText, setScopeText] = useState(searchParams.get('scope') || '');
  const [outOfScopeText, setOutOfScopeText] = useState('');
  const [scope, setScope] = useState<ScopeConfig | null>(null);
  const [useAi, setUseAi] = useState(true);
  const [aiReady, setAiReady] = useState(false);
  const [aiModels, setAiModels] = useState<string[]>([]);
  const [analysing, setAnalysing] = useState(false);
  const [scopeError, setScopeError] = useState('');
  const [newIn, setNewIn] = useState('');
  const [newOut, setNewOut] = useState('');
  const [modules, setModules] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(MODULE_LIST.map((m) => [m.id, true]))
  );
  const [concurrency, setConcurrency] = useState(2);
  const [maxCrawl, setMaxCrawl] = useState(10);
  const [proxyUrl, setProxyUrl] = useState('');
  const [headersText, setHeadersText] = useState('');
  const [useAgent, setUseAgent] = useState(true);
  const [idorEmailA, setIdorEmailA] = useState('');
  const [idorPassA, setIdorPassA] = useState('');
  const [idorEmailB, setIdorEmailB] = useState('');
  const [idorPassB, setIdorPassB] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const s = d?.settings;
        if (!s) return;
        const list: string[] = [];
        if (s.llm?.apiKey && s.llm?.model) list.push(s.llm.model);
        for (const p of s.providers || []) {
          if (p.enabled !== false && p.apiKey && p.baseUrl && p.model && !list.includes(p.model)) list.push(p.model);
        }
        setAiModels(list);
        setAiReady(list.length > 0);
      })
      .catch(() => undefined);
  }, []);

  const analyseScope = async () => {
    setScopeError('');
    if (!scopeText.trim()) {
      setScopeError('Paste the program scope or scope list first.');
      return;
    }
    setAnalysing(true);
    try {
      const res = await fetch('/api/scope/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: scopeText, targetUrl, useAi: useAi && aiReady }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not analyse scope');
      const s: ScopeConfig = data.scope;
      setScope(s);
      if (s.outOfScope?.length && !outOfScopeText.trim()) {
        setOutOfScopeText(s.outOfScope.join('\n'));
      }
      if (!s.inScope?.length) setScopeError('No in-scope hosts detected — add them manually below.');
    } catch (err) {
      setScopeError(err instanceof Error ? err.message : 'Could not analyse scope');
    } finally {
      setAnalysing(false);
    }
  };

  const addHost = (kind: 'in' | 'out') => {
    const value = (kind === 'in' ? newIn : newOut).trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    if (!value) return;
    setScope((prev) => {
      const base: ScopeConfig = prev || { inScope: [], outOfScope: [], notes: '', source: 'manual' };
      if (kind === 'in') {
        return { ...base, inScope: [...new Set([...base.inScope, value])], outOfScope: base.outOfScope.filter((h) => h !== value) };
      }
      return { ...base, outOfScope: [...new Set([...base.outOfScope, value])], inScope: base.inScope.filter((h) => h !== value) };
    });
    if (kind === 'in') setNewIn('');
    else setNewOut('');
  };

  const removeHost = (kind: 'in' | 'out', host: string) => {
    setScope((prev) => {
      if (!prev) return prev;
      return kind === 'in'
        ? { ...prev, inScope: prev.inScope.filter((h) => h !== host) }
        : { ...prev, outOfScope: prev.outOfScope.filter((h) => h !== host) };
    });
  };

  const targetHost = (() => {
    try {
      return new URL(targetUrl.startsWith('http') ? targetUrl : `https://${targetUrl}`).hostname;
    } catch {
      return '';
    }
  })();

  const targetInScope =
    !scope || scope.inScope.length === 0 || (targetHost !== '' && scope.inScope.some((p) => {
      const pat = p.replace(/^https?:\/\//, '').toLowerCase();
      const h = targetHost.toLowerCase();
      if (pat.startsWith('*.')) return h === pat.slice(2) || h.endsWith('.' + pat.slice(2));
      return h === pat || h.endsWith('.' + pat);
    }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!targetUrl.trim()) {
      setError('Enter the target URL.');
      return;
    }
    if (!authorized) {
      setError('Confirm you are authorised to test this target.');
      return;
    }
    const customHeaders: Record<string, string> = {};
    for (const line of headersText.split('\n')) {
      const idx = line.indexOf(':');
      if (idx > 0) customHeaders[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    const idorAccounts = [
      { email: idorEmailA.trim(), password: idorPassA },
      { email: idorEmailB.trim(), password: idorPassB },
    ].filter((a) => a.email && a.password);
    if (idorAccounts.length === 1) {
      setError('IDOR test accounts: provide both account A and account B (or leave all four fields empty to auto-create them).');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          targetUrl,
          description,
          scopeText,
          outOfScopeText,
          scope: scope || undefined,
          options: {
            modules,
            concurrency,
            maxCrawlUrls: maxCrawl,
            useAgent,
            proxyUrl: proxyUrl.trim() || undefined,
            auth: Object.keys(customHeaders).length ? { headers: customHeaders } : undefined,
            idorAccounts: idorAccounts.length === 2 ? idorAccounts : undefined,
          },
          authorizationConfirmed: authorized,
          start: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create audit');
      router.push(`/audits/${data.audit.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create audit');
      setCreating(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <Link href="/audits" className="row faint small" style={{ gap: 5, marginBottom: 6 }}>
            <ArrowLeft size={12} /> Audits
          </Link>
          <div className="page-title">New audit</div>
          <div className="page-sub">Give BugMantri the target and the scope — it plans and runs every technique on the server.</div>
        </div>
      </div>

      <div className="page-content" style={{ maxWidth: 980 }}>
        <form onSubmit={submit} className="col" style={{ gap: 16 }}>
          {error && <Notice kind="error">{error}</Notice>}
          {!aiReady && (
            <Notice kind="warn">
              No AI provider is configured yet — deterministic modules (recon, headers, CORS, XSS, SQLi, IDOR, CAPTCHA, …), the graph and the report template still
              run. To enable the AI exploitation agent, triage and AI report writer, add a provider in{' '}
              <Link href="/settings" className="link">
                Settings → AI provider
              </Link>{' '}
              (TokenRouter, FreeModel, OpenRouter, Groq, Gemini or any OpenAI-compatible base URL) and press <strong>Test connection</strong>.
            </Notice>
          )}

          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">1 · Target</div>
                <div className="card-sub">The URL BugMantri should test (black-box, from the outside).</div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 12 }}>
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
                  <label className="label">Audit name (optional)</label>
                  <input
                    className="input"
                    placeholder="e.g. Storefront staging"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label className="label">Description / notes for the report (optional)</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 70 }}
                  placeholder="What is this application? Anything specific to test?"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">2 · Scope</div>
                <div className="card-sub">
                  Paste the program description / scope rules. BugMantri extracts in-scope and out-of-scope hosts and never scans outside the in-scope list.
                </div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 12 }}>
              <div className="field">
                <label className="label">Program description / scope text</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 130 }}
                  placeholder={`Paste from the bug-bounty page or program brief, e.g.\n\nIn scope:\n*.example.com\napi.example.com\n\nOut of scope:\nblog.example.com\nOnly test staging, no destructive requests.`}
                  value={scopeText}
                  onChange={(e) => setScopeText(e.target.value)}
                />
              </div>
              <div className="row wrap" style={{ gap: 10 }}>
                <button type="button" className="btn" onClick={analyseScope} disabled={analysing}>
                  {analysing ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
                  Analyse scope
                </button>
                <label className="checkbox-row">
                  <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} />
                  Use AI ({aiReady ? `provider ready (${aiModels.length} model${aiModels.length === 1 ? '' : 's'})` : 'no provider — deterministic only'})
                </label>
                {scope && (
                  <span className="faint small">
                    Source: {scope.source === 'ai' ? 'AI + heuristics' : 'heuristics'} · {scope.inScope.length} in · {scope.outOfScope.length} out
                  </span>
                )}
              </div>
              {scopeError && <Notice kind="warn">{scopeError}</Notice>}

              {scope && (
                <>
                  {!targetInScope && targetHost && (
                    <Notice kind="warn">
                      Target host <strong>{targetHost}</strong> is not inside the in-scope list — add it before running, otherwise the audit will refuse to scan.{' '}
                      <button
                        type="button"
                        className="link"
                        style={{ background: 'none', border: 'none', padding: 0 }}
                        onClick={() => {
                          setScope((prev) =>
                            prev ? { ...prev, inScope: [...new Set([...prev.inScope, targetHost])] } : prev
                          );
                        }}
                      >
                        Add {targetHost}
                      </button>
                    </Notice>
                  )}

                  <div className="form-grid">
                    <div className="field">
                      <label className="label">In scope ({scope.inScope.length})</label>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {scope.inScope.length === 0 && <span className="faint small">None yet — add a domain.</span>}
                        {scope.inScope.map((h) => (
                          <span className="chip" key={h} style={{ color: '#8fdd9f', borderColor: 'rgba(70,167,88,0.35)' }}>
                            {h}
                            <button type="button" onClick={() => removeHost('in', h)} aria-label={`Remove ${h}`}>
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="row" style={{ gap: 6, marginTop: 4 }}>
                        <input
                          className="input"
                          placeholder="*.example.com or api.example.com"
                          value={newIn}
                          onChange={(e) => setNewIn(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addHost('in');
                            }
                          }}
                        />
                        <button type="button" className="btn btn-sm" onClick={() => addHost('in')}>
                          <Plus size={12} /> Add
                        </button>
                      </div>
                    </div>
                    <div className="field">
                      <label className="label">Out of scope ({scope.outOfScope.length})</label>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {scope.outOfScope.length === 0 && <span className="faint small">None.</span>}
                        {scope.outOfScope.map((h) => (
                          <span className="chip" key={h} style={{ color: '#ff9a9d', borderColor: 'rgba(229,72,77,0.35)' }}>
                            {h}
                            <button type="button" onClick={() => removeHost('out', h)} aria-label={`Remove ${h}`}>
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="row" style={{ gap: 6, marginTop: 4 }}>
                        <input
                          className="input"
                          placeholder="blog.example.com"
                          value={newOut}
                          onChange={(e) => setNewOut(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addHost('out');
                            }
                          }}
                        />
                        <button type="button" className="btn btn-sm" onClick={() => addHost('out')}>
                          <Plus size={12} /> Add
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {!scope && (
                <Notice>
                  <Info size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
                  Optional: if you skip “Analyse scope”, the scope text is parsed automatically when the audit starts. If you leave it empty, the target host becomes the scope.
                </Notice>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">3 · Techniques</div>
                <div className="card-sub">Each technique runs as its own module. Results from all of them are linked in the attack graph.</div>
              </div>
            </div>
            <div className="card-body">
              <div className="tech-grid">
                {MODULE_LIST.map((m) => (
                  <label key={m.id} className={`module-toggle ${modules[m.id] ? 'on' : ''}`}>
                    <input
                      type="checkbox"
                      checked={!!modules[m.id]}
                      onChange={(e) => setModules((prev) => ({ ...prev, [m.id]: e.target.checked }))}
                    />
                    <span>
                      <span className="module-name">{m.name}</span>
                      <span className="module-desc" style={{ display: 'block' }}>
                        {m.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">4 · IDOR test accounts (optional)</div>
                <div className="card-sub">
                  IDOR testing signs in as two accounts (A and B) and checks whether B can read A&apos;s objects. Leave these empty and BugMantri registers both accounts automatically with temporary mail (smailpro first, then tempmail.ai → emailnator → internxt → openinbox → mail.tm / Guerrilla Mail, switching provider if the target rejects temporary addresses). Or type two existing accounts on the target to sign in with those instead.
                </div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label className="label">Account A email</label>
                  <input
                    className="input"
                    type="email"
                    autoComplete="off"
                    placeholder="tester-a@example.com"
                    value={idorEmailA}
                    onChange={(e) => setIdorEmailA(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label">Account A password</label>
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={idorPassA}
                    onChange={(e) => setIdorPassA(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label">Account B email</label>
                  <input
                    className="input"
                    type="email"
                    autoComplete="off"
                    placeholder="tester-b@example.com"
                    value={idorEmailB}
                    onChange={(e) => setIdorEmailB(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label">Account B password</label>
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={idorPassB}
                    onChange={(e) => setIdorPassB(e.target.value)}
                  />
                </div>
              </div>
              <span className="hint">
                Provide both accounts to sign in with them, or leave all four fields empty for automatic temp-mail registration. Credentials stay in this audit&apos;s options on your workspace.
              </span>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">5 · Engine options & authorisation</div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label className="label">Parallel techniques</label>
                  <select className="select" value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))}>
                    <option value={1}>1 — sequential (quietest)</option>
                    <option value={2}>2 — balanced</option>
                    <option value={3}>3 — fast</option>
                    <option value={4}>4 — fastest</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label">Max pages to crawl</label>
                  <select className="select" value={maxCrawl} onChange={(e) => setMaxCrawl(Number(e.target.value))}>
                    <option value={0}>0 — only the target URL</option>
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label">Egress proxy (optional)</label>
                  <input
                    className="input"
                    placeholder="http://user:pass@host:port or socks5://…"
                    value={proxyUrl}
                    onChange={(e) => setProxyUrl(e.target.value)}
                  />
                  <span className="hint">Leave empty to use the default from Settings (direct).</span>
                </div>
                <div className="field">
                  <label className="label">Extra request headers (optional)</label>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 70 }}
                    placeholder={'X-Test-Env: staging\nAuthorization: Bearer …'}
                    value={headersText}
                    onChange={(e) => setHeadersText(e.target.value)}
                  />
                  <span className="hint">Injected into probes (e.g. test login tokens).</span>
                </div>
              </div>

              <label className="checkbox-row">
                <input type="checkbox" checked={useAgent} onChange={(e) => setUseAgent(e.target.checked)} />
                Run the autonomous AI agent after the technique modules (uses LLM tokens; slower on free models — configurable in Settings)
              </label>

              <label className="checkbox-row" style={{ alignItems: 'flex-start' }}>
                <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} />
                <span>
                  <ShieldCheck size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                  I own this target or have written permission to test it, and the scan stays within the scope I provided.
                </span>
              </label>

              <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '10px 16px' }} disabled={creating}>
                {creating ? <Loader2 size={14} className="spin" /> : <Rocket size={14} />}
                {creating ? 'Creating audit…' : 'Start audit'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
}

export default function NewAuditPage() {
  return (
    <Suspense fallback={<div className="page-content" style={{ paddingTop: 28, color: 'var(--text-3)' }}>Loading…</div>}>
      <NewAuditPageInner />
    </Suspense>
  );
}
