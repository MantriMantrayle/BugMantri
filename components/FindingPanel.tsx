'use client';

import { useState } from 'react';
import { X, Sparkles, Search, ExternalLink, Loader2, CheckCircle2, Link2, Camera, ThumbsUp, ThumbsDown, RefreshCw } from 'lucide-react';
import type { Audit, Finding } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/types';
import { CopyButton, Notice, SevBadge } from './ui';
import { formatDate } from '@/lib/helpers';
import PlatformReport from './PlatformReport';

export default function FindingPanel({
  finding,
  audit,
  onClose,
  onUpdate,
}: {
  finding: Finding;
  audit?: Audit | null;
  onClose: () => void;
  onUpdate: (f: Finding) => void;
}) {
  const [busy, setBusy] = useState<'dup' | 'ai' | 'verify' | 'prove' | null>(null);
  const [error, setError] = useState('');
  const [openEvidence, setOpenEvidence] = useState<number | null>(0);
  const [fbNote, setFbNote] = useState('');
  const [fbSeverity, setFbSeverity] = useState('');
  const [fbBusy, setFbBusy] = useState(false);
  const [fbDone, setFbDone] = useState('');

  const sendFeedback = async (helpful: boolean) => {
    setFbBusy(true);
    setError('');
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ findingId: finding.id, helpful, note: fbNote.trim() || undefined, correctSeverity: fbSeverity || undefined }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save feedback');
      setFbDone(helpful ? 'Recorded as confirmed true positive — training signal saved.' : 'Recorded as rejected false positive — training signal saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save feedback');
    } finally {
      setFbBusy(false);
    }
  };

  const act = async (action: 'duplicate-check' | 'triage' | 'status' | 'reverify' | 'prove-hypothesis', extra?: Record<string, unknown>) => {
    setError('');
    setBusy(action === 'duplicate-check' ? 'dup' : action === 'triage' ? 'ai' : action === 'reverify' ? 'verify' : action === 'prove-hypothesis' ? 'prove' : null);
    try {
      const res = await fetch(`/api/findings/${finding.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      onUpdate(data.finding);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <div className="row wrap" style={{ gap: 8 }}>
            <SevBadge severity={finding.severity} />
            <span className="badge">{CATEGORY_LABELS[finding.category] || finding.category}</span>
            <span className="badge">CVSS {finding.cvss.toFixed(1)}</span>
            <span className="badge">{finding.confidence} confidence</span>
            <span className="badge">{finding.collector === 'browser' ? 'browser evidence' : 'HTTP-client evidence'}</span>
            <span className="badge">{finding.responseSource === 'edge-challenge' ? 'edge challenge' : 'APP response'}</span>
            {finding.hypothesis && <span className="badge badge-warn">hypothesis</span>}
            {finding.hypothesisCheck && (
              <span className={`badge ${finding.hypothesisCheck.status === 'proven' ? 'badge-ok' : finding.hypothesisCheck.status === 'refuted' ? 'badge-critical' : 'badge-warn'}`}>
                hypothesis {finding.hypothesisCheck.status}
              </span>
            )}
            {finding.emit === false && <span className="badge badge-critical">held · emit:false</span>}
            {finding.verifier?.verdict === 'needs-review' && <span className="badge badge-warn">needs-review</span>}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div>
          <h2 style={{ margin: 0, fontSize: 19, letterSpacing: '-0.01em', lineHeight: 1.3 }}>{finding.title}</h2>
          {finding.url && (
            <div className="row" style={{ gap: 6, marginTop: 8 }}>
              <span className="mono small muted" style={{ wordBreak: 'break-all' }}>
                {finding.url}
              </span>
              <CopyButton text={finding.url} />
            </div>
          )}
          <div className="faint small" style={{ marginTop: 6 }}>
            Found {formatDate(finding.createdAt)} · kind <span className="mono">{finding.kind || finding.category}</span> · technique <span className="mono">{finding.technique}</span>
          </div>
          <div className="row wrap small faint" style={{ gap: 8, marginTop: 6 }}>
            <span>impact demonstrated: <strong style={{ color: finding.impactDemonstrated ? '#8fdd9f' : 'var(--text-2)' }}>{finding.impactDemonstrated ? 'yes' : 'no'}</strong></span>
            <span>· duplicate check: <strong>{finding.duplicateCheck || 'no-match'}</strong></span>
            {(finding.reproductions || 0) > 0 && <span>· reproductions: <strong>{finding.reproductions}</strong></span>}
            {finding.emit === false && <span style={{ color: '#f0a6a6' }}>· held by verifier — not counted/emitted in reports</span>}
          </div>
        </div>

        {error && <Notice kind="error">{error}</Notice>}

        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={() => act('duplicate-check')} disabled={busy !== null}>
            {busy === 'dup' ? <Loader2 size={13} className="spin" /> : <Search size={13} />}
            {finding.duplicate ? 'Re-check duplicates' : 'Check if reported before'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => act('triage')} disabled={busy !== null}>
            {busy === 'ai' ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
            {finding.ai ? 'Re-verify with AI' : 'Verify with AI'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => act('reverify')}
            disabled={busy !== null}
            title="Re-fetch this finding URL (scope-checked) and look for the stored evidence marker"
          >
            {busy === 'verify' ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            {finding.reverify ? 'Re-verify now' : 'Re-verify evidence'}
          </button>
          {(finding.hypothesis || finding.category === 'chain' || finding.hypothesisCheck) && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => act('prove-hypothesis')}
              disabled={busy !== null}
              title="Run deterministic scope-safe checks to prove or refute this hypothesis"
            >
              {busy === 'prove' ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
              {finding.hypothesisCheck ? 'Re-check hypothesis' : 'Prove hypothesis'}
            </button>
          )}
          <a
            className="btn btn-sm"
            href={`/api/audits/${finding.auditId}/evidence?findingId=${finding.id}`}
            target="_blank"
            rel="noreferrer"
            title="Terminal evidence image — rendered from the real execution log, not hand-written"
          >
            <Camera size={13} /> Terminal evidence (image)
          </a>
          <select
            className="select"
            style={{ width: 160, padding: '5px 8px', fontSize: 12 }}
            value={finding.status}
            onChange={(e) => act('status', { status: e.target.value })}
          >
            <option value="open">Status: Open</option>
            <option value="triaged">Triaged</option>
            <option value="accepted">Accepted</option>
            <option value="false-positive">False positive</option>
            <option value="fixed">Fixed</option>
          </select>
        </div>

        {finding.hypothesisCheck && (
          <div
            className="card"
            style={{
              borderColor:
                finding.hypothesisCheck.status === 'proven'
                  ? 'rgba(143,221,159,0.35)'
                  : finding.hypothesisCheck.status === 'refuted'
                    ? 'rgba(240,140,140,0.35)'
                    : 'rgba(226,181,62,0.3)',
              background:
                finding.hypothesisCheck.status === 'proven'
                  ? 'rgba(143,221,159,0.05)'
                  : finding.hypothesisCheck.status === 'refuted'
                    ? 'rgba(240,140,140,0.05)'
                    : 'rgba(226,181,62,0.05)',
            }}
          >
            <div className="card-body col" style={{ gap: 8 }}>
              <div className="row-between">
                <strong style={{ fontSize: 12.5 }}>Hypothesis verification</strong>
                <span
                  className={`badge ${
                    finding.hypothesisCheck.status === 'proven'
                      ? 'badge-ok'
                      : finding.hypothesisCheck.status === 'refuted'
                        ? 'badge-critical'
                        : 'badge-warn'
                  }`}
                >
                  {finding.hypothesisCheck.status}
                </span>
              </div>
              <div className="small" style={{ lineHeight: 1.55 }}>{finding.hypothesisCheck.note}</div>
              <div className="faint small">
                method: <span className="mono">{finding.hypothesisCheck.method}</span> · {formatDate(finding.hypothesisCheck.at)}
              </div>
              {finding.hypothesisCheck.checks.length > 0 && (
                <div className="col" style={{ gap: 6 }}>
                  {finding.hypothesisCheck.checks.map((c, i) => (
                    <div key={`${c.name}-${i}`} className="evidence-block">
                      <div className="evidence-label">
                        <span className="row" style={{ gap: 6 }}>
                          <span className={`badge ${c.status === 'passed' ? 'badge-ok' : c.status === 'failed' ? 'badge-critical' : 'badge-warn'}`}>
                            {c.status}
                          </span>
                          <span>{c.name}</span>
                        </span>
                      </div>
                      {c.evidence && <div className="evidence-pre" style={{ whiteSpace: 'pre-wrap' }}>{c.evidence}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {finding.ai && (
          <div className="card" style={{ borderColor: 'rgba(167,139,250,0.3)', background: 'rgba(167,139,250,0.05)' }}>
            <div className="card-body col" style={{ gap: 8 }}>
              <div className="row-between">
                <div className="row" style={{ gap: 8 }}>
                  <Sparkles size={14} color="#c4b5fd" />
                  <strong style={{ fontSize: 12.5 }}>AI verification</strong>
                </div>
                <span className={`badge ${finding.ai.verdict === 'false-positive' ? 'badge-warn' : 'badge-purple'}`}>
                  {finding.ai.verdict}
                </span>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <span className="badge">Suggested severity: {finding.ai.severitySuggestion}</span>
                {finding.verifier?.applied === 'downgraded-one-band' && <span className="badge badge-warn">downgraded one band (needs-review)</span>}
                {finding.verifier?.applied === 'held' && <span className="badge badge-critical">held · emit:false (false-positive)</span>}
                <span className="faint small">
                  {finding.ai.model} · {formatDate(finding.ai.triagedAt)}
                </span>
              </div>
              {finding.ai.summary && <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>{finding.ai.summary}</div>}
              {finding.ai.remediation && (
                <div className="small muted">
                  <strong className="faint">Remediation: </strong>
                  {finding.ai.remediation}
                </div>
              )}
            </div>
          </div>
        )}

        {finding.reverify && (
          <div
            className="card"
            style={{
              borderColor: finding.reverify.ok ? 'rgba(143,221,159,0.3)' : 'rgba(226,181,62,0.3)',
              background: finding.reverify.ok ? 'rgba(143,221,159,0.05)' : 'rgba(226,181,62,0.05)',
            }}
          >
            <div className="card-body col" style={{ gap: 6 }}>
              <div className="row-between">
                <strong style={{ fontSize: 12.5 }}>Evidence re-verification</strong>
                <span className={`badge ${finding.reverify.ok ? 'badge-ok' : 'badge-warn'}`}>
                  {finding.reverify.ok ? 'confirmed (marker matched)' : finding.reverify.outcome === 'failed' ? 'failed' : 'inconclusive'}
                </span>
              </div>
              <div className="small" style={{ lineHeight: 1.55 }}>{finding.reverify.note}</div>
              {finding.reverify.markerChecked && (
                <div className="faint small mono">marker checked: {finding.reverify.markerChecked}</div>
              )}
              <div className="faint small">
                {formatDate(finding.reverify.at)}
                {finding.reverify.collector ? ` · collector: ${finding.reverify.collector}` : ''}
                {finding.reverify.responseSource ? ` · response source: ${finding.reverify.responseSource}` : ''}
              </div>
            </div>
          </div>
        )}

        <div className="card" style={{ borderColor: 'rgba(143,221,159,0.22)' }}>
          <div className="card-body col" style={{ gap: 8 }}>
            <strong style={{ fontSize: 12.5 }}>Train the agents — is this finding real?</strong>
            <div className="small faint">
              Your verdict is saved as feedback and fed back into the triage, scope and report agents (learning loop).
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <select
                className="select"
                style={{ width: 180, padding: '5px 8px', fontSize: 12 }}
                value={fbSeverity}
                onChange={(e) => setFbSeverity(e.target.value)}
              >
                <option value="">Correct severity (optional)</option>
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
                <option value="info">info</option>
              </select>
              <input
                className="input"
                style={{ flex: 1, minWidth: 180, padding: '5px 8px', fontSize: 12 }}
                placeholder="Optional note (e.g. not exploitable here because…)"
                value={fbNote}
                onChange={(e) => setFbNote(e.target.value)}
                maxLength={400}
              />
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => sendFeedback(true)} disabled={fbBusy}>
                {fbBusy ? <Loader2 size={12} className="spin" /> : <ThumbsUp size={12} />} True positive
              </button>
              <button type="button" className="btn btn-sm" onClick={() => sendFeedback(false)} disabled={fbBusy}>
                <ThumbsDown size={12} /> False positive
              </button>
              {fbDone && <span className="small" style={{ color: '#8fdd9f' }}>{fbDone}</span>}
            </div>
          </div>
        </div>

        <div className="col" style={{ gap: 12 }}>
          <div>
            <div className="label" style={{ marginBottom: 4 }}>Description</div>
            <div style={{ fontSize: 13, lineHeight: 1.65, color: 'var(--text)' }}>{finding.description}</div>
          </div>
          <div>
            <div className="label" style={{ marginBottom: 4 }}>Impact</div>
            <div style={{ fontSize: 13, lineHeight: 1.65, color: 'var(--text-2)' }}>{finding.impact}</div>
          </div>
          <div>
            <div className="label" style={{ marginBottom: 4 }}>Remediation</div>
            <div style={{ fontSize: 13, lineHeight: 1.65, color: 'var(--text-2)' }}>{finding.remediation}</div>
          </div>
        </div>

        {finding.preconditions && finding.preconditions.length > 0 && (
          <div>
            <div className="label" style={{ marginBottom: 6 }}>Preconditions (evidence-first gate)</div>
            <div className="col" style={{ gap: 6 }}>
              {finding.preconditions.map((p, i) => (
                <div key={`${p.name}-${i}`} className="evidence-block">
                  <div className="evidence-label">
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`badge ${p.status === 'verified' ? 'badge-ok' : p.status === 'failed' ? 'badge-critical' : 'badge-warn'}`}>{p.status}</span>
                      <span>{p.name}</span>
                    </span>
                  </div>
                  {p.evidence && <div className="evidence-pre" style={{ whiteSpace: 'pre-wrap' }}>{p.evidence}</div>}
                </div>
              ))}
            </div>
          </div>
        )}

        {finding.chain && (
          <div>
            <div className="label" style={{ marginBottom: 6 }}>
              Chain {finding.chain.kind ? `(${finding.chain.kind})` : ''} — combined from
            </div>
            {finding.chain.steps && finding.chain.steps.length > 0 && (
              <div className="small" style={{ lineHeight: 1.55, marginBottom: 8 }}>
                {finding.chain.steps.map((st, i) => (
                  <div key={i}>{i + 1}. {st}</div>
                ))}
              </div>
            )}
            {finding.chain.links && finding.chain.links.length > 0 && (
              <div className="col" style={{ gap: 6, marginBottom: 8 }}>
                {finding.chain.links.map((l, i) => (
                  <div key={i} className="evidence-block">
                    <div className="evidence-label">
                      <span className="row" style={{ gap: 6 }}>
                        <span className={`badge ${l.preconditionStatus === 'verified' ? 'badge-ok' : l.preconditionStatus === 'failed' ? 'badge-critical' : 'badge-warn'}`}>{l.preconditionStatus}</span>
                        <span>{l.role}: {l.primitive}</span>
                      </span>
                    </div>
                    {l.evidence && <div className="evidence-pre" style={{ whiteSpace: 'pre-wrap' }}>{l.evidence}</div>}
                  </div>
                ))}
              </div>
            )}
            <div className="col" style={{ gap: 6 }}>
              {(finding.chain.from || []).map((fid, i) => (
                <div key={fid} className="evidence-block">
                  <div className="evidence-label">
                    <span className="row" style={{ gap: 6 }}>
                      <Link2 size={11} /> Source finding {i + 1}
                    </span>
                  </div>
                  <div className="evidence-pre" style={{ whiteSpace: 'pre-wrap' }}>
                    Finding id: {fid}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="label" style={{ marginBottom: 6 }}>Duplicate check</div>
          {finding.duplicate ? (
            <div className="card">
              <div className="card-body col" style={{ gap: 8 }}>
                <div className="small muted">
                  Checked {formatDate(finding.duplicate.checkedAt)} · query:{' '}
                  <span className="mono">{finding.duplicate.query || 'n/a'}</span>
                </div>
                {finding.duplicate.local && (
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge badge-warn">Seen before</span>
                    <span className="small">
                      Also found in an earlier audit: <strong>{finding.duplicate.local.title}</strong>
                    </span>
                  </div>
                )}
                {finding.duplicate.matches.length > 0 ? (
                  <div className="col" style={{ gap: 6 }}>
                    <div className="small muted">Public references that may already document this issue:</div>
                    {finding.duplicate.matches.map((m, i) => (
                      <a
                        key={i}
                        href={m.url}
                        target="_blank"
                        rel="noreferrer"
                        className="row"
                        style={{ gap: 6, fontSize: 12.5, color: '#9ec1ff' }}
                      >
                        <ExternalLink size={12} />
                        <span>{m.title}</span>
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="small faint">{finding.duplicate.note || 'No public match found — likely unreported (check the program rules before submitting).'}</div>
                )}
              </div>
            </div>
          ) : (
            <div className="small faint">Not checked yet. Use “Check if reported before”.</div>
          )}
        </div>

        <div>
          <div className="label" style={{ marginBottom: 6 }}>Evidence</div>
          <div className="col" style={{ gap: 8 }}>
            {finding.evidence.map((ev, i) => (
              <div className="evidence-block" key={i}>
                <div
                  className="evidence-label"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setOpenEvidence(openEvidence === i ? null : i)}
                >
                  <span>{ev.label}</span>
                  <span className="row" style={{ gap: 8 }}>
                    <CopyButton text={ev.content} />
                    <CheckCircle2 size={11} style={{ opacity: openEvidence === i ? 1 : 0.2 }} />
                  </span>
                </div>
                {(ev.collector || ev.responseSource || ev.bodySha256 || ev.status) && (
                  <div className="faint small row wrap" style={{ gap: 8, padding: '4px 10px' }}>
                    {ev.kind && <span>kind: {ev.kind}</span>}
                    {ev.collector && <span>collector: {ev.collector}</span>}
                    {ev.responseSource && <span>response source: {ev.responseSource}</span>}
                    {ev.status && <span>HTTP {ev.status}</span>}
                    {ev.bodySha256 && <span className="mono">sha256: {ev.bodySha256.slice(0, 16)}…</span>}
                    {ev.bodyLength !== undefined && <span>{ev.bodyLength} bytes</span>}
                    {ev.domMarker && <span>DOM marker: “{ev.domMarker.slice(0, 48)}”</span>}
                  </div>
                )}
                {openEvidence === i && <pre className="evidence-pre">{ev.content}</pre>}
              </div>
            ))}
          </div>
        </div>

        <details className="card">
          <summary
            className="card-body"
            style={{ cursor: 'pointer', fontWeight: 650, fontSize: 12.5, listStyle: 'none' }}
          >
            Platform submission template — Bugcrowd (VRT) · HackerOne · Intigriti · YesWeHack
          </summary>
          <div className="card-body" style={{ paddingTop: 0 }}>
            <PlatformReport findings={[finding]} audit={audit || null} compact />
          </div>
        </details>
      </div>
    </div>
  );
}
