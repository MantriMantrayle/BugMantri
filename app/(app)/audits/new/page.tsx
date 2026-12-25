'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  Sparkles,
  Loader2,
  Plus,
  X,
  Rocket,
  ShieldCheck,
  Info,
  Globe,
  Target,
  Network,
  Paperclip,
  FileText,
  Trash2,
  CircleAlert,
  Code2,
  Wand2,
} from 'lucide-react';
import type { ScopeConfig } from '@/lib/types';
import type { ParsedPlan, PlanFile } from '@/lib/intake';
import { Notice } from '@/components/ui';

const QUICK_TEMPLATES: Record<'website' | 'program' | 'network', string> = {
  website:
    'Target URL: https://\nWhat should be tested: website / web application\nFeatures to focus on (login, API, uploads, payments…): \nWhat to skip (out of scope): \n',
  program: '',
  network:
    'Hosts / IP range:\n192.168.1.0/24\nTarget URL: http://\nOut of scope:\nWhat not to do: no DoS, no destructive tests, no brute force\n',
};

const PLACEHOLDERS: Record<string, string> = {
  website: 'Describe the website or app — its URL, what to test, what to skip…',
  program: 'Paste the whole bug bounty program brief here — scope, out-of-scope, rules, focus areas, rewards… BugMantri extracts the plan for you.',
  network: 'List the IPs, CIDRs or hosts in scope, the target URL and what not to touch…',
  '': 'Describe what to test, or paste a bug bounty program, a scope list or a brief.',
};

function NewAuditPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Intake box
  const [scopeText, setScopeText] = useState(searchParams.get('scope') || '');
  const [files, setFiles] = useState<PlanFile[]>([]);
  const [fileMsg, setFileMsg] = useState('');
  const [intakeMode, setIntakeMode] = useState<'' | 'website' | 'program' | 'network'>('');

  // Parsed plan (review & edit)
  const [plan, setPlan] = useState<ParsedPlan | null>(null);
  const [planVisible, setPlanVisible] = useState(false);
  const [aiUsed, setAiUsed] = useState(false);
  const [analysedSnapshot, setAnalysedSnapshot] = useState('');
  const [name, setName] = useState(searchParams.get('name') || '');
  const [targetUrl, setTargetUrl] = useState(searchParams.get('target') || '');
  const [description, setDescription] = useState(searchParams.get('description') || '');
  const [scope, setScope] = useState<ScopeConfig | null>(null);
  const [newIn, setNewIn] = useState('');
  const [newOut, setNewOut] = useState('');
  const [analysing, setAnalysing] = useState(false);
  const [scopeError, setScopeError] = useState('');

  // AI + engine options
  const [useAi, setUseAi] = useState(true);
  const [aiReady, setAiReady] = useState(false);
  const [aiModels, setAiModels] = useState<string[]>([]);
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

  const addFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setFileMsg('');
    const next = [...files];
    for (const file of Array.from(list)) {
      if (next.length >= 6) {
        setFileMsg('Maximum 6 attachments — extra files skipped.');
        break;
      }
      if (file.size > 4_000_000) {
        setFileMsg(`${file.name} is larger than 4 MB — skipped.`);
        continue;
      }
      try {
        const text = await file.text();
        next.push({ name: file.name, content: text.slice(0, 280_000) });
      } catch {
        setFileMsg(`Could not read ${file.name}`);
      }
    }
    setFiles(next);
    if (fileRef.current) fileRef.current.value = '';
  };

  const removeFile = (idx: number) => setFiles((prev) => prev.filter((_, i) => i !== idx));

  const applyPlan = (p: ParsedPlan, sc: ScopeConfig, usedAi: boolean, snapshot: string) => {
    setPlan(p);
    setScope(sc);
    setAiUsed(usedAi);
    setAnalysedSnapshot(snapshot);
    setName((prev) => p.name || prev);
    setTargetUrl((prev) => p.targetUrl || prev);
    setDescription((prev) => p.description || prev);
    setPlanVisible(true);
    setTimeout(() => {
      document.getElementById('plan-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const analyse = async (useAiFlag: boolean) => {
    setScopeError('');
    setError('');
    if (!scopeText.trim() && files.length === 0) {
      setScopeError('Paste the bug bounty program or describe the target first.');
      return;
    }
    setAnalysing(true);
    try {
      const snapshot = scopeText;
      const res = await fetch('/api/scope/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: scopeText,
          files,
          targetUrl: targetUrl.trim() || undefined,
          useAi: useAiFlag && aiReady,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not analyse the text');
      const p = data.plan as ParsedPlan | undefined;
      const sc = data.scope as ScopeConfig | undefined;
      if (!p || !sc) throw new Error('The analyser returned no plan');
      if (!sc.inScope.length && p.targetUrl) {
        try {
          sc.inScope = [new URL(p.targetUrl).hostname.toLowerCase()];
        } catch {
          /* ignore */
        }
      }
      applyPlan(p, sc, Boolean(data.aiUsed), snapshot);
      if (!p.targetUrl) {
        setScopeError('No target URL was found in the text — enter it below before starting.');
      }
    } catch (err) {
      setScopeError(err instanceof Error ? err.message : 'Could not analyse the text');
    } finally {
      setAnalysing(false);
    }
  };

  const startManually = () => {
    setScopeError('');
    const p: ParsedPlan = {
      name: name || '',
      targetUrl: targetUrl,
      description: description || '',
      mode: 'website',
      inScope: [],
      outOfScope: [],
      targets: [],
      rules: [],
      avoid: [],
      focus: [],
      notes: '',
      source: 'heuristics',
    };
    const sc: ScopeConfig = {
      inScope: [],
      outOfScope: [],
      notes: '',
      source: 'manual',
    };
    if (targetUrl.trim()) {
      try {
        const u = new URL(targetUrl.startsWith('http') ? targetUrl : `https://${targetUrl}`);
        setTargetUrl(u.toString());
        p.targetUrl = u.toString();
        p.inScope = [u.hostname.toLowerCase()];
        sc.inScope = [u.hostname.toLowerCase()];
        if (!p.name) p.name = `Audit — ${u.hostname}`;
        if (!p.description) p.description = `Black-box security audit of ${u.hostname}.`;
      } catch {
        /* user can fix below */
      }
    }
    applyPlan(p, sc, false, scopeText);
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
    !scope ||
    scope.inScope.length === 0 ||
    (targetHost !== '' &&
      scope.inScope.some((p) => {
        const pat = p.replace(/^https?:\/\//, '').toLowerCase();
        const h = targetHost.toLowerCase();
        if (pat.startsWith('*.')) return h === pat.slice(2) || h.endsWith('.' + pat.slice(2));
        return h === pat || h.endsWith('.' + pat);
      }));

  const stalePlan = Boolean(plan && scopeText !== analysedSnapshot);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!plan) {
      setError('Analyse the pasted text first (or use “Enter manually”), then review the plan and start the audit.');
      return;
    }
    if (!targetUrl.trim()) {
      setError('Enter the target URL in the plan.');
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
          outOfScopeText: scope?.outOfScope?.join('\n') || '',
          scope: scope
            ? { ...scope, notes: scope.notes || plan.notes || '' }
            : { inScope: [targetHost].filter(Boolean), outOfScope: [], notes: plan.notes || '', source: 'manual' },
          plan: {
            mode: plan.mode,
            targets: plan.targets,
            rules: plan.rules,
            avoid: plan.avoid,
            focus: plan.focus,
          },
          options: {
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
          <div className="page-sub">Paste the program or describe the target — AI turns it into a plan you can check before anything runs.</div>
        </div>
      </div>

      <div className="page-content" style={{ maxWidth: 980 }}>
        <form onSubmit={submit} className="col" style={{ gap: 16 }}>
          {error && <Notice kind="error">{error}</Notice>}
          {!aiReady && (
            <Notice kind="warn">
              No AI provider is configured yet — the plan will still be parsed with deterministic heuristics (scope, rules, focus areas) and every scan technique
              runs normally. Add a provider in{' '}
              <Link href="/settings" className="link">
                Settings → AI model
              </Link>{' '}
              to unlock AI plan simplification, the exploitation agent, chain analysis and AI reports.
            </Notice>
          )}

          {/* ---------- Intake: what should we test? ---------- */}
          <div className="card" style={{ borderColor: 'rgba(158,193,255,0.22)' }}>
            <div className="card-body col" style={{ gap: 14 }}>
              <div>
                <div style={{ fontSize: 22, fontWeight: 750, letterSpacing: '-0.02em' }}>What should we test?</div>
                <div className="faint small" style={{ marginTop: 4 }}>
                  Paste the whole bug bounty program, scope list or brief — or describe the site in your own words. BugMantri extracts in-scope targets,
                  out-of-scope assets, description, what to perform and what not to do, then turns it into a plan you can check before anything runs.
                </div>
              </div>

              <textarea
                className="textarea"
                style={{ minHeight: 190, fontSize: 13.5, lineHeight: 1.65 }}
                placeholder={PLACEHOLDERS[intakeMode] || PLACEHOLDERS['']}
                value={scopeText}
                onChange={(e) => setScopeText(e.target.value)}
              />

              <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  accept=".har,.json,.xml,.txt,.md,.yaml,.yml,.csv,.log"
                  style={{ display: 'none' }}
                  onChange={(e) => void addFiles(e.target.files)}
                />
                <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                  <Paperclip size={13} /> Attach files
                </button>
                <span className="faint small">HAR, OpenAPI, Postman or Burp files</span>
                <span className="grow" />
                <label className="checkbox-row">
                  <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} />
                  Use AI ({aiReady ? `provider ready (${aiModels.length} model${aiModels.length === 1 ? '' : 's'})` : 'no provider — heuristics only'})
                </label>
                <button type="button" className="btn btn-primary" onClick={() => void analyse(true)} disabled={analysing}>
                  {analysing ? <Loader2 size={13} className="spin" /> : <Wand2 size={13} />}
                  {analysing ? 'Analysing…' : 'Analyse & build plan'}
                </button>
              </div>

              {files.length > 0 && (
                <div className="col" style={{ gap: 6 }}>
                  {files.map((f, i) => (
                    <div key={`${f.name}-${i}`} className="row-between evidence-block" style={{ padding: '7px 10px' }}>
                      <span className="row" style={{ gap: 8, minWidth: 0 }}>
                        <FileText size={13} color="#9ec1ff" />
                        <span className="small" style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {f.name}
                        </span>
                        <span className="faint small">{(f.content.length / 1024).toFixed(0)} KB read</span>
                      </span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeFile(i)} aria-label={`Remove ${f.name}`}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  <span className="hint">
                    HAR / OpenAPI / Postman / Burp attachments are summarised into hosts, requests and endpoints before the plan is built.
                  </span>
                </div>
              )}
              {fileMsg && <Notice kind="warn">{fileMsg}</Notice>}

              <div className="form-grid" style={{ gap: 10 }}>
                <button
                  type="button"
                  className="card"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    padding: '12px 14px',
                    borderColor: intakeMode === 'website' ? 'rgba(158,193,255,0.5)' : undefined,
                    background: intakeMode === 'website' ? 'rgba(158,193,255,0.05)' : undefined,
                  }}
                  onClick={() => {
                    setIntakeMode('website');
                    if (!scopeText.trim()) setScopeText(QUICK_TEMPLATES.website);
                  }}
                >
                  <span className="row" style={{ gap: 8, marginBottom: 6 }}>
                    <Globe size={15} color="#9ec1ff" />
                    <strong style={{ fontSize: 13 }}>A website or app</strong>
                  </span>
                  <span className="faint small">Give its address, and what to skip</span>
                </button>
                <button
                  type="button"
                  className="card"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    padding: '12px 14px',
                    borderColor: intakeMode === 'program' ? 'rgba(167,139,250,0.5)' : undefined,
                    background: intakeMode === 'program' ? 'rgba(167,139,250,0.05)' : undefined,
                  }}
                  onClick={() => setIntakeMode('program')}
                >
                  <span className="row" style={{ gap: 8, marginBottom: 6 }}>
                    <Target size={15} color="#c4b5fd" />
                    <strong style={{ fontSize: 13 }}>A bug bounty program</strong>
                  </span>
                  <span className="faint small">BugMantri reads its scope and rules</span>
                </button>
                <button
                  type="button"
                  className="card"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    padding: '12px 14px',
                    borderColor: intakeMode === 'network' ? 'rgba(143,221,159,0.5)' : undefined,
                    background: intakeMode === 'network' ? 'rgba(143,221,159,0.05)' : undefined,
                  }}
                  onClick={() => {
                    setIntakeMode('network');
                    if (!scopeText.trim()) setScopeText(QUICK_TEMPLATES.network);
                  }}
                >
                  <span className="row" style={{ gap: 8, marginBottom: 6 }}>
                    <Network size={15} color="#8fdd9f" />
                    <strong style={{ fontSize: 13 }}>A network</strong>
                  </span>
                  <span className="faint small">An IP range, or a list of hosts</span>
                </button>
              </div>

              <div className="row-between wrap" style={{ gap: 8 }}>
                <div className="row small faint" style={{ gap: 8 }}>
                  <Sparkles size={13} color="#ecc35a" />
                  <span>
                    Scans that start from real traffic usually find more. Browse the app with DevTools open, then save the Network tab as a HAR file.
                  </span>
                </div>
                <button type="button" className="link" style={{ background: 'none', border: 'none', padding: 0, fontSize: 12 }} onClick={() => fileRef.current?.click()}>
                  Attach a HAR file
                </button>
              </div>

              <div className="row-between wrap" style={{ gap: 8 }}>
                <Link href="/code-reviews" className="small link row" style={{ gap: 6 }}>
                  <Code2 size={13} /> Testing a repository? Use Code Reviews
                </Link>
                <div className="row wrap" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-sm" onClick={startManually}>
                    Enter manually
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => void analyse(false)} disabled={analysing}>
                    {analysing ? <Loader2 size={12} className="spin" /> : <Sparkles size={12} />} Build plan without AI
                  </button>
                </div>
              </div>

              {scopeError && <Notice kind="warn">{scopeError}</Notice>}
            </div>
          </div>

          {/* ---------- Plan: review before anything runs ---------- */}
          {planVisible && plan && (
            <div id="plan-card" className="card" style={{ borderColor: 'rgba(143,221,159,0.3)' }}>
              <div className="card-head">
                <div className="row" style={{ gap: 8 }}>
                  <Sparkles size={15} color="#8fdd9f" />
                  <div>
                    <div className="card-title">Plan — check before anything runs</div>
                    <div className="card-sub">
                      {aiUsed ? 'AI + heuristics' : 'Deterministic heuristics'} · edit anything below, then start the audit. All 19 techniques run
                      automatically.
                    </div>
                  </div>
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  {stalePlan && (
                    <span className="badge badge-warn">
                      <CircleAlert size={11} /> brief changed — re-analyse
                    </span>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => void analyse(true)} disabled={analysing}>
                    {analysing ? <Loader2 size={12} className="spin" /> : <Wand2 size={12} />} Re-analyse
                  </button>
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
                    <input className="input" placeholder="e.g. Storefront staging" value={name} onChange={(e) => setName(e.target.value)} />
                  </div>
                </div>

                <div className="field">
                  <label className="label">Description / summary (used by the report and AI agents)</label>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 68 }}
                    placeholder="What is this application? Anything specific to test?"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>

                {plan.targets.length > 0 && (
                  <div>
                    <div className="label" style={{ marginBottom: 5 }}>Targets &amp; assets identified ({plan.targets.length})</div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {plan.targets.map((t) => (
                        <span key={t} className="chip mono" style={{ fontSize: 11 }}>
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="form-grid">
                  <div className="field">
                    <label className="label" style={{ color: '#8fdd9f' }}>
                      In scope ({scope?.inScope.length || 0})
                    </label>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {(scope?.inScope || []).length === 0 && <span className="faint small">None yet — add a domain.</span>}
                      {(scope?.inScope || []).map((h) => (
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
                    <label className="label" style={{ color: '#ff9a9d' }}>
                      Out of scope ({scope?.outOfScope.length || 0})
                    </label>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {(scope?.outOfScope || []).length === 0 && <span className="faint small">None.</span>}
                      {(scope?.outOfScope || []).map((h) => (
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

                {!targetInScope && targetHost && (
                  <Notice kind="warn">
                    Target host <strong>{targetHost}</strong> is not inside the in-scope list — add it before running, otherwise the audit will refuse to scan.{' '}
                    <button
                      type="button"
                      className="link"
                      style={{ background: 'none', border: 'none', padding: 0 }}
                      onClick={() => {
                        setScope((prev) => (prev ? { ...prev, inScope: [...new Set([...prev.inScope, targetHost])] } : prev));
                      }}
                    >
                      Add {targetHost}
                    </button>
                  </Notice>
                )}

                {plan.focus.length > 0 && (
                  <div>
                    <div className="label" style={{ marginBottom: 5 }}>Priority focus areas (what the AI and agents will look for)</div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {plan.focus.map((f) => (
                        <span key={f} className="badge badge-purple">
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="form-grid">
                  <div>
                    <div className="label" style={{ marginBottom: 5, color: '#8fdd9f' }}>
                      What to perform
                    </div>
                    {plan.rules.length === 0 ? (
                      <span className="faint small">No specific rules found in the brief — standard black-box testing applies.</span>
                    ) : (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.65 }}>
                        {plan.rules.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <div className="label" style={{ marginBottom: 5, color: '#ff9a9d' }}>
                      What not to do
                    </div>
                    {plan.avoid.length === 0 ? (
                      <span className="faint small">No restrictions found — stay inside scope and use non-destructive probes.</span>
                    ) : (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.65 }}>
                        {plan.avoid.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {plan.notes && (
                  <div className="small faint">
                    <strong>Plan note: </strong>
                    {plan.notes}
                  </div>
                )}

                <details>
                  <summary className="small link" style={{ cursor: 'pointer' }}>
                    View / edit the pasted brief (used by the AI agents)
                  </summary>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 120, marginTop: 8 }}
                    value={scopeText}
                    onChange={(e) => setScopeText(e.target.value)}
                  />
                  <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
                    <button type="button" className="btn btn-sm" onClick={() => void analyse(true)} disabled={analysing}>
                      {analysing ? <Loader2 size={12} className="spin" /> : <Wand2 size={12} />} Re-analyse this text
                    </button>
                    <span className="faint small">The brief is stored with the audit and shared with the chain analyst and report writer.</span>
                  </div>
                </details>

                <Notice>
                  <Info size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
                  Every technique runs automatically on the server — recon, headers, cookies, CORS, TLS, exposures, XSS, SQLi, redirect, traversal, SSRF, SSTI,
                  DOM XSS, CSRF, broken object access, IDOR (two accounts + temp mail), CAPTCHA, nuclei, the AI agent, chain &amp; escalation analyst and report
                  writer. The hard scope gate blocks anything outside the in-scope list above.
                </Notice>
              </div>
            </div>
          )}

          {planVisible && plan && (
            <>
              {/* ---------- IDOR accounts ---------- */}
              <div className="card">
                <div className="card-head">
                  <div>
                    <div className="card-title">IDOR test accounts (optional)</div>
                    <div className="card-sub">
                      IDOR testing signs in as two accounts (A and B) and checks whether B can read A&apos;s objects. Leave these empty and BugMantri registers
                      both accounts automatically with temporary mail (smailpro first, then tempmail.ai → emailnator → internxt → openinbox → mail.tm / Guerrilla
                      Mail, switching provider if the target rejects temporary addresses). Or type two existing accounts on the target instead.
                    </div>
                  </div>
                </div>
                <div className="card-body col" style={{ gap: 12 }}>
                  <div className="form-grid">
                    <div className="field">
                      <label className="label">Account A email</label>
                      <input className="input" type="email" autoComplete="off" placeholder="tester-a@example.com" value={idorEmailA} onChange={(e) => setIdorEmailA(e.target.value)} />
                    </div>
                    <div className="field">
                      <label className="label">Account A password</label>
                      <input className="input" type="password" autoComplete="new-password" placeholder="••••••••" value={idorPassA} onChange={(e) => setIdorPassA(e.target.value)} />
                    </div>
                    <div className="field">
                      <label className="label">Account B email</label>
                      <input className="input" type="email" autoComplete="off" placeholder="tester-b@example.com" value={idorEmailB} onChange={(e) => setIdorEmailB(e.target.value)} />
                    </div>
                    <div className="field">
                      <label className="label">Account B password</label>
                      <input className="input" type="password" autoComplete="new-password" placeholder="••••••••" value={idorPassB} onChange={(e) => setIdorPassB(e.target.value)} />
                    </div>
                  </div>
                  <span className="hint">
                    Provide both accounts to sign in with them, or leave all four fields empty for automatic temp-mail registration.
                  </span>
                </div>
              </div>

              {/* ---------- Engine options & authorisation ---------- */}
              <div className="card">
                <div className="card-head">
                  <div>
                    <div className="card-title">Engine options &amp; authorisation</div>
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
                  <span className="faint small" style={{ textAlign: 'center' }}>
                    Starting the audit immediately runs all 19 techniques, the AI agent, the chain &amp; escalation analyst and the report writer.
                  </span>
                </div>
              </div>
            </>
          )}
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
