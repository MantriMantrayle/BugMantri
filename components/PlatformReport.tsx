'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Send, ShieldCheck, ChevronDown } from 'lucide-react';
import type { Audit, Finding } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/types';
import { PLATFORMS, CWE_OPTIONS, buildSubmission, platformById, suggestSubmission, type PlatformId } from '@/lib/reportPlatforms';
import { VRT_OPTIONS, VRT_RELEASE, vrtPriorityLabel } from '@/lib/vrtData';
import { H1_WEAKNESSES } from '@/lib/h1Weaknesses';

function sevRank(sev: string): number {
  return ({ critical: 0, high: 1, medium: 2, low: 3, info: 4 } as Record<string, number>)[sev] ?? 5;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export default function PlatformReport({
  findings,
  audit,
  initialFindingId,
  compact = false,
}: {
  findings: Finding[];
  audit?: Audit | null;
  initialFindingId?: string;
  compact?: boolean;
}) {
  const sorted = useMemo(() => [...findings].sort((a, b) => sevRank(a.severity) - sevRank(b.severity)), [findings]);
  const [platform, setPlatform] = useState<PlatformId | null>(null);
  const [findingId, setFindingId] = useState<string>(initialFindingId || sorted[0]?.id || '');
  const [target, setTarget] = useState('');
  const [customTarget, setCustomTarget] = useState('');
  const [vrtQuery, setVrtQuery] = useState('');
  const [vrtPath, setVrtPath] = useState('');
  const [h1Query, setH1Query] = useState('');
  const [h1Pick, setH1Pick] = useState('');
  const [cweQuery, setCweQuery] = useState('');
  const [cweId, setCweId] = useState('');
  const [severity, setSeverity] = useState('');
  const [ip, setIp] = useState('');
  const [techEnv, setTechEnv] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showOptions, setShowOptions] = useState(!compact);

  const finding = sorted.find((f) => f.id === findingId) || sorted[0] || null;

  useEffect(() => {
    if (!findingId && sorted[0]) setFindingId(sorted[0].id);
  }, [findingId, sorted]);

  useEffect(() => {
    // Reset per-finding / per-platform overrides when the selection changes.
    setTarget('');
    setCustomTarget('');
    setVrtPath('');
    setVrtQuery('');
    setH1Pick('');
    setH1Query('');
    setCweId('');
    setCweQuery('');
    setSeverity('');
    setIp('');
    setTechEnv('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findingId, platform]);

  const suggested = useMemo(() => (finding ? suggestSubmission(finding, audit || null, sorted) : null), [finding, audit, sorted]);

  const targetOptions = useMemo(() => {
    const set = new Set<string>();
    for (const h of audit?.scope?.inScope || []) set.add(h);
    if (audit?.targetUrl) {
      try {
        set.add(new URL(audit.targetUrl).hostname);
      } catch {
        /* ignore */
      }
    }
    for (const f of sorted) {
      for (const raw of [f.url, f.asset]) {
        if (!raw) continue;
        try {
          set.add(new URL(raw).hostname);
        } catch {
          /* ignore */
        }
      }
    }
    if (suggested?.target) set.add(suggested.target);
    return [...set].filter(Boolean);
  }, [audit, sorted, suggested]);

  const chosenTarget = target === '__custom__' ? customTarget.trim() : target || suggested?.target || targetOptions[0] || '';

  const defaultSeverity = useMemo(() => {
    if (!suggested || !platform) return '';
    if (platform === 'bugcrowd') return String(suggested.bugcrowdPriority);
    if (platform === 'hackerone') return suggested.h1Severity;
    if (platform === 'intigriti') return suggested.intigritiSeverity;
    return suggested.ywhSeverity;
  }, [platform, suggested]);

  const severityValue = severity || defaultSeverity;
  const spec = platform ? platformById(platform) || PLATFORMS[0] : null;

  const filteredVrt = useMemo(() => {
    const q = vrtQuery.trim().toLowerCase();
    const list = q ? VRT_OPTIONS.filter((v) => v.path.toLowerCase().includes(q)) : VRT_OPTIONS;
    return list.slice(0, 700);
  }, [vrtQuery]);

  const filteredH1 = useMemo(() => {
    const q = h1Query.trim().toLowerCase();
    const list = q ? H1_WEAKNESSES.filter((w) => w.id.toLowerCase().includes(q) || w.name.toLowerCase().includes(q)) : H1_WEAKNESSES;
    return list.slice(0, 300);
  }, [h1Query]);

  const filteredCwe = useMemo(() => {
    const q = cweQuery.trim().toLowerCase();
    const list = q ? CWE_OPTIONS.filter((c) => c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)) : [...CWE_OPTIONS];
    const chosenId = cweId || suggested?.cwe.id || '';
    if (chosenId && !list.some((c) => c.id === chosenId)) {
      list.unshift({ id: chosenId, name: suggested?.cwe.name || chosenId });
    }
    return list.slice(0, 300);
  }, [cweQuery, cweId, suggested]);

  const selectedH1 = useMemo(() => {
    if (!suggested) return null;
    if (h1Pick) {
      const [id, ...rest] = h1Pick.split('|');
      const name = rest.join('|');
      const hit = H1_WEAKNESSES.find((w) => w.id === id && w.name === name) || H1_WEAKNESSES.find((w) => w.id === id);
      if (hit) return hit;
    }
    return suggested.h1Weakness;
  }, [h1Pick, suggested]);

  const result = useMemo(() => {
    if (!platform || !finding) return null;
    const isBugcrowd = platform === 'bugcrowd';
    return buildSubmission({
      platform,
      finding,
      audit: audit || null,
      allFindings: sorted,
      target: chosenTarget || undefined,
      vrtPath: vrtPath || undefined,
      h1WeaknessId: selectedH1?.id,
      h1WeaknessName: selectedH1?.name,
      cweId: cweId || undefined,
      severity: severityValue || undefined,
      priority: isBugcrowd ? parseInt(severityValue, 10) || undefined : undefined,
      ip: ip.trim() || undefined,
      technicalEnv: techEnv.trim() || undefined,
    });
  }, [platform, finding, audit, sorted, chosenTarget, vrtPath, selectedH1, cweId, severityValue, ip, techEnv]);

  const copy = async (key: string, text: string) => {
    if (await copyToClipboard(text)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1600);
    }
  };

  if (sorted.length === 0) {
    return <div className="faint small">No vulnerability findings to submit yet — run the audit first.</div>;
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row-between wrap" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 8 }}>
          <Send size={14} color="#8fdd9f" />
          <strong style={{ fontSize: 12.5 }}>Submission template</strong>
        </div>
        {!compact && (
          <button type="button" className="btn btn-sm" onClick={() => setShowOptions((v) => !v)}>
            <ChevronDown size={12} style={{ transform: showOptions ? 'rotate(180deg)' : undefined }} /> {showOptions ? 'Hide options' : 'Show options'}
          </button>
        )}
      </div>

      {sorted.length > 1 && (
        <div className="field">
          <label className="label">Vulnerability to submit</label>
          <select className="select" value={finding?.id || ''} onChange={(e) => setFindingId(e.target.value)}>
            {sorted.map((f) => (
              <option key={f.id} value={f.id}>
                [{f.severity.toUpperCase()}] {f.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {!platform ? (
        <div className="card" style={{ background: 'rgba(143,221,159,0.03)', borderColor: 'rgba(143,221,159,0.25)' }}>
          <div className="card-body col" style={{ gap: 10 }}>
            <div>
              <div style={{ fontWeight: 650, fontSize: 13 }}>Which platform are you submitting this report to?</div>
              <div className="faint small" style={{ marginTop: 3 }}>
                Pick a platform and BugMantri builds the exact copy-paste fields for its submission form — VRT category &amp; priority for Bugcrowd,
                CWE weakness for HackerOne, vulnerability type &amp; CVSS for Intigriti, and CWE metadata for YesWeHack.
              </div>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {PLATFORMS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn"
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2, padding: '9px 12px', borderColor: `${p.color}55` }}
                  onClick={() => setPlatform(p.id)}
                >
                  <strong style={{ color: p.color, fontSize: 12.5 }}>{p.name}</strong>
                  <span className="faint" style={{ fontSize: 10.5 }}>
                    {p.severityLabel}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="row-between wrap" style={{ gap: 8 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <span className="badge" style={{ borderColor: `${spec?.color || '#9ec1ff'}66`, color: spec?.color || '#9ec1ff' }}>
                {spec?.name || ''}
              </span>
              <span className="faint small">{spec?.tagline || ''}</span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <a href={spec?.docsUrl || '#'} target="_blank" rel="noreferrer" className="btn btn-sm">
                <ExternalLink size={12} /> Form guide
              </a>
              <button type="button" className="btn btn-sm" onClick={() => setPlatform(null)}>
                Change platform
              </button>
            </div>
          </div>

          {finding && suggested && (
            <div className="card">
              <div className="card-body col" style={{ gap: 10 }}>
                <div className="row wrap small" style={{ gap: 8 }}>
                  <span className="badge">{CATEGORY_LABELS[finding.category] || finding.category}</span>
                  <span className="badge">CVSS {finding.cvss.toFixed(1)}</span>
                  <span className={`badge ${finding.severity === 'critical' ? 'badge-critical' : finding.severity === 'high' ? 'badge-high' : 'badge'}`}>
                    {finding.severity}
                  </span>
                  <span className="faint">
                    Suggested: {suggested.cwe.id} {suggested.cwe.name}
                    {suggested.vrt ? ` · VRT: ${suggested.vrt.path} (${vrtPriorityLabel(suggested.vrt.priority)})` : ''}
                  </span>
                </div>

                {showOptions && (
                  <>
                    <div className="form-grid">
                      <div className="field">
                        <label className="label">Target / asset (from scope)</label>
                        <select
                          className="select"
                          value={target || suggested.target || targetOptions[0] || ''}
                          onChange={(e) => setTarget(e.target.value)}
                        >
                          {targetOptions.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                          <option value="__custom__">Other / custom…</option>
                        </select>
                        {target === '__custom__' && (
                          <input
                            className="input"
                            style={{ marginTop: 6 }}
                            placeholder="scope asset or hostname (e.g. api.example.com)"
                            value={customTarget}
                            onChange={(e) => setCustomTarget(e.target.value)}
                          />
                        )}
                        <span className="hint">Only report on assets listed as in-scope in the program’s brief.</span>
                      </div>

                      <div className="field">
                        <label className="label">
                          {platform === 'bugcrowd'
                            ? 'Priority (P1–P5)'
                            : platform === 'hackerone'
                              ? 'Severity'
                              : platform === 'intigriti'
                                ? 'Manual severity'
                                : 'Severity label'}
                        </label>
                        {platform === 'bugcrowd' ? (
                          <select className="select" value={severityValue} onChange={(e) => setSeverity(e.target.value)}>
                            <option value="1">P1 — Critical</option>
                            <option value="2">P2 — High</option>
                            <option value="3">P3 — Medium</option>
                            <option value="4">P4 — Low</option>
                            <option value="5">P5 — Informational</option>
                          </select>
                        ) : (
                          <select className="select" value={severityValue} onChange={(e) => setSeverity(e.target.value)}>
                            {(spec?.severityOptions || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        )}
                        <span className="hint">
                          {platform === 'bugcrowd'
                            ? 'Auto-selected from the VRT baseline; adjust if your demonstrated impact differs.'
                            : 'Mapped from the finding severity; adjust to the demonstrated impact.'}
                        </span>
                      </div>
                    </div>

                    {platform === 'bugcrowd' && (
                      <div className="field">
                        <label className="label">Bugcrowd VRT classification (Technical Severity)</label>
                        <input
                          className="input"
                          placeholder={`Search ${VRT_OPTIONS.length} VRT entries (e.g. SQL Injection, IDOR, XSS, open redirect…)`}
                          value={vrtQuery}
                          onChange={(e) => setVrtQuery(e.target.value)}
                          style={{ marginBottom: 6 }}
                        />
                        <select className="select" value={vrtPath || suggested.vrt?.path || ''} onChange={(e) => setVrtPath(e.target.value)}>
                          {!suggested.vrt && !vrtPath && <option value="">— select a VRT entry —</option>}
                          {filteredVrt.map((v) => (
                            <option key={v.path} value={v.path}>
                              {v.path} · {vrtPriorityLabel(v.priority)}
                            </option>
                          ))}
                        </select>
                        <span className="hint">
                          Official Bugcrowd VRT list (release {VRT_RELEASE.slice(0, 10)}). {filteredVrt.length < VRT_OPTIONS.length ? `Showing ${filteredVrt.length} matching entries — refine the search to narrow further.` : `All ${VRT_OPTIONS.length} entries available.`}
                        </span>
                      </div>
                    )}

                    {platform === 'hackerone' && (
                      <div className="field">
                        <label className="label">Weakness (CWE / CAPEC)</label>
                        <input
                          className="input"
                          placeholder={`Search ${H1_WEAKNESSES.length} HackerOne weaknesses (e.g. XSS, SQL Injection, IDOR…)`}
                          value={h1Query}
                          onChange={(e) => setH1Query(e.target.value)}
                          style={{ marginBottom: 6 }}
                        />
                        <select
                          className="select"
                          value={selectedH1 ? `${selectedH1.id}|${selectedH1.name}` : ''}
                          onChange={(e) => setH1Pick(e.target.value)}
                        >
                          {filteredH1.map((w) => (
                            <option key={`${w.id}|${w.name}`} value={`${w.id}|${w.name}`}>
                              {w.id}: {w.name}
                            </option>
                          ))}
                        </select>
                        <span className="hint">Programs can enable, disable or hide individual weaknesses — pick the closest available option.</span>
                      </div>
                    )}

                    {(platform === 'intigriti' || platform === 'yeswehack') && (
                      <div className="field">
                        <label className="label">{platform === 'intigriti' ? 'Type of vulnerability (CWE)' : 'Bug type (CWE)'}</label>
                        <input
                          className="input"
                          placeholder="Search CWE types (e.g. XSS, SQL Injection, IDOR, SSRF…)"
                          value={cweQuery}
                          onChange={(e) => setCweQuery(e.target.value)}
                          style={{ marginBottom: 6 }}
                        />
                        <select className="select" value={cweId || suggested.cwe.id} onChange={(e) => setCweId(e.target.value)}>
                          {filteredCwe.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.id} — {c.name}
                            </option>
                          ))}
                        </select>
                        <span className="hint">
                          {platform === 'intigriti'
                            ? 'The form’s dropdown is provided by the program; use the closest option.'
                            : 'YesWeHack bug type uses CWE name + ID.'}
                        </span>
                      </div>
                    )}

                    <div className="form-grid">
                      {(platform === 'intigriti' || platform === 'yeswehack') && (
                        <div className="field">
                          <label className="label">IP used during testing (optional)</label>
                          <input className="input" placeholder="e.g. 203.0.113.10" value={ip} onChange={(e) => setIp(e.target.value)} />
                        </div>
                      )}
                      {platform === 'yeswehack' && (
                        <div className="field">
                          <label className="label">Technical environment (optional override)</label>
                          <input
                            className="input"
                            placeholder="OS, browser, tools and versions"
                            value={techEnv}
                            onChange={(e) => setTechEnv(e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {result && (
            <>
              <div className="row wrap" style={{ gap: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => copy('full', result.markdown)}>
                  {copiedKey === 'full' ? <Check size={12} /> : <Copy size={12} />} {copiedKey === 'full' ? 'Copied full report' : 'Copy full report'}
                </button>
                <span className="faint small">
                  {result.fields.length} fields · paste each field into the matching box on {result.platform.name}
                </span>
              </div>

              {result.fields.map((field) => (
                <div key={field.key} className="card" style={{ background: 'rgba(255,255,255,0.015)' }}>
                  <div className="card-body col" style={{ gap: 6 }}>
                    <div className="row-between" style={{ gap: 8 }}>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <strong style={{ fontSize: 12.5 }}>{field.label}</strong>
                        {field.required && <span className="badge badge-purple">required</span>}
                        {field.maxLength && <span className="badge">max {field.maxLength.toLocaleString()} chars</span>}
                      </div>
                      <button type="button" className="btn btn-sm" onClick={() => copy(field.key, field.value)}>
                        {copiedKey === field.key ? <Check size={12} /> : <Copy size={12} />} {copiedKey === field.key ? 'Copied' : 'Copy field'}
                      </button>
                    </div>
                    {field.hint && <div className="faint small">{field.hint}</div>}
                    {field.long ? (
                      <pre
                        className="mono small"
                        style={{
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          background: 'rgba(0,0,0,0.25)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          borderRadius: 8,
                          padding: 10,
                          margin: 0,
                          lineHeight: 1.55,
                          maxHeight: 300,
                          overflowY: 'auto',
                        }}
                      >
                        {field.value}
                      </pre>
                    ) : (
                      <div
                        className="small"
                        style={{
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          background: 'rgba(0,0,0,0.2)',
                          border: '1px solid rgba(255,255,255,0.06)',
                          borderRadius: 8,
                          padding: '8px 10px',
                          lineHeight: 1.5,
                        }}
                      >
                        {field.value}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              <div className="card" style={{ borderColor: 'rgba(143,221,159,0.2)' }}>
                <div className="card-body col" style={{ gap: 6 }}>
                  <div className="row" style={{ gap: 6 }}>
                    <ShieldCheck size={13} color="#8fdd9f" />
                    <strong style={{ fontSize: 12.5 }}>{result.platform.name} form notes</strong>
                  </div>
                  {result.platform.notes.map((n) => (
                    <div key={n} className="small faint" style={{ lineHeight: 1.5 }}>
                      • {n}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
