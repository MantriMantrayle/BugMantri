'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  Play,
  Square,
  Trash2,
  Network,
  Clock,
  CheckCircle2,
  XCircle,
  MinusCircle,
  Loader2,
  Globe,
  ShieldAlert,
  Sparkles,
  Camera,
  FileText,
  Upload,
  Download,
  Copy,
  Check,
  RefreshCw,
  ClipboardCopy,
  ExternalLink,
  Link2,
  Send,
} from 'lucide-react';
import type { Audit, Finding, LogEntry, UserFile } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/types';
import { formatDate, formatDuration } from '@/lib/helpers';
import { CopyButton, Empty, Notice, SevBadge, StatusBadge } from '@/components/ui';
import { LogView } from '@/components/LogView';
import FindingPanel from '@/components/FindingPanel';
import PlatformReport from '@/components/PlatformReport';

function sevOrder(sev: string): number {
  return ({ critical: 0, high: 1, medium: 2, low: 3, info: 4 } as Record<string, number>)[sev] ?? 5;
}

export default function AuditDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const [audit, setAudit] = useState<(Audit & { isRunning?: boolean }) | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [assetsCount, setAssetsCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState('');
  const [reportEngine, setReportEngine] = useState<string>('');
  const [reportBusy, setReportBusy] = useState<'ai' | 'template' | null>(null);
  const [reportErr, setReportErr] = useState('');
  const [copied, setCopied] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [files, setFiles] = useState<UserFile[]>([]);
  const [fileBusy, setFileBusy] = useState(false);
  const [fileMsg, setFileMsg] = useState('');
  const [revAllBusy, setRevAllBusy] = useState(false);
  const [revAllMsg, setRevAllMsg] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/audits/${id}`);
    if (!res.ok) {
      setNotFound(true);
      return;
    }
    const d = await res.json();
    setAudit(d.audit);
    setFindings(d.findings || []);
    setLogs(d.logs || []);
    setAssetsCount((d.assets || []).length);
    if (d.audit?.report) {
      setReport(d.audit.report);
      setReportEngine(d.audit.reportEngine || 'template');
    }
    fetch(`/api/files?auditId=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((fd) => {
        if (fd?.files) setFiles(fd.files);
      })
      .catch(() => undefined);
  }, [id]);

  const genReport = async (engine: 'ai' | 'template') => {
    setReportBusy(engine);
    setReportErr('');
    try {
      const res = await fetch(`/api/audits/${id}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not generate the report');
      setReport(d.report || '');
      setReportEngine(d.engine || engine);
    } catch (e) {
      setReportErr(e instanceof Error ? e.message : 'Could not generate the report');
    } finally {
      setReportBusy(null);
    }
  };

  const copyText = async (text: string): Promise<boolean> => {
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
  };

  const copyReport = async () => {
    if (await copyText(report)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const downloadReport = () => {
    const blob = new Blob([report], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(audit?.name || 'bugmantri-report').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}-report.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const reverifyAll = async () => {
    const targets = findings.filter((f) => f.url && /^https?:\/\//i.test(f.url)).slice(0, 10);
    if (targets.length === 0) {
      setRevAllMsg('No findings carry a URL to re-check.');
      return;
    }
    setRevAllBusy(true);
    setRevAllMsg('');
    let confirmed = 0;
    let inconclusive = 0;
    for (const f of targets) {
      try {
        const res = await fetch(`/api/findings/${f.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reverify' }),
        });
        const d = await res.json();
        if (res.ok && d.finding) {
          const updated = d.finding as Finding;
          setFindings((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          if (updated.reverify?.ok) confirmed++;
          else inconclusive++;
        }
      } catch {
        inconclusive++;
      }
    }
    setRevAllBusy(false);
    setRevAllMsg(`Re-verified ${targets.length} finding(s): ${confirmed} confirmed, ${inconclusive} inconclusive.`);
  };

  const uploadAuditFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileBusy(true);
    setFileMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('category', 'Evidence');
      fd.append('auditId', id);
      const res = await fetch('/api/files', { method: 'POST', body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Upload failed');
      setFileMsg(`Attached ${file.name}`);
      setFiles((prev) => [d.file, ...prev]);
    } catch (err) {
      setFileMsg(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setFileBusy(false);
      e.target.value = '';
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const es = new EventSource(`/api/audits/${id}/stream`);
    es.addEventListener('snapshot', (e) => {
      try {
        const d = JSON.parse((e as MessageEvent).data);
        setLogs(d.logs || []);
      } catch {
        /* ignore */
      }
    });
    es.addEventListener('log', (e) => {
      try {
        const entry = JSON.parse((e as MessageEvent).data) as LogEntry;
        setLogs((prev) => [...prev.slice(-900), entry]);
      } catch {
        /* ignore */
      }
    });
    es.addEventListener('finding', (e) => {
      try {
        const f = JSON.parse((e as MessageEvent).data) as Finding;
        setFindings((prev) => {
          const i = prev.findIndex((x) => x.id === f.id);
          if (i === -1) return [...prev, f];
          const copy = [...prev];
          copy[i] = f;
          return copy;
        });
      } catch {
        /* ignore */
      }
    });
    es.addEventListener('audit', (e) => {
      try {
        const a = JSON.parse((e as MessageEvent).data) as Audit;
        setAudit((prev) => ({ ...(prev || ({} as Audit & { isRunning?: boolean })), ...a }));
      } catch {
        /* ignore */
      }
    });
    es.addEventListener('done', () => {
      void load();
    });
    return () => es.close();
  }, [id, load]);

  const selected = selectedId ? findings.find((f) => f.id === selectedId) || null : null;

  const sortedFindings = useMemo(() => [...findings].sort((a, b) => sevOrder(a.severity) - sevOrder(b.severity)), [findings]);

  const fullText = useMemo(() => {
    if (!audit) return '';
    const L: string[] = [];
    L.push(`# ${audit.name}`);
    L.push(`Target: ${audit.targetUrl}`);
    L.push(`Status: ${audit.status}${audit.phase ? ` — ${audit.phase}` : ''}`);
    L.push(`Created: ${formatDate(audit.createdAt)}${audit.finishedAt ? ` · Finished: ${formatDate(audit.finishedAt)}` : ''}`);
    if (audit.durationMs) L.push(`Duration: ${formatDuration(audit.durationMs)}`);
    if (audit.requestCount !== undefined) L.push(`HTTP requests: ${audit.requestCount}`);
    if (audit.description) L.push('', '## Description', audit.description);
    if (audit.plan) {
      if (audit.plan.targets?.length) L.push('', '## Targets', audit.plan.targets.join(', '));
      if (audit.plan.focus?.length) L.push('', '## Priority focus areas', audit.plan.focus.map((x) => `- ${x}`).join('\n'));
      if (audit.plan.rules?.length) L.push('', '## What to perform (program rules)', audit.plan.rules.map((x) => `- ${x}`).join('\n'));
      if (audit.plan.avoid?.length) L.push('', '## What not to do (restrictions)', audit.plan.avoid.map((x) => `- ${x}`).join('\n'));
    }
    if (audit.scope?.notes) L.push('', '## Scope notes', audit.scope.notes);
    L.push('', '## Scope');
    L.push(`In scope: ${audit.scope?.inScope?.join(', ') || 'n/a'}`);
    L.push(`Out of scope: ${audit.scope?.outOfScope?.length ? audit.scope.outOfScope.join(', ') : 'none'}`);
    if (audit.scope?.source) L.push(`Scope source: ${audit.scope.source}`);
    if (audit.summary) L.push('', '## AI description & executive summary', audit.summary);
    if (audit.smartIntel?.length) L.push('', '## Smart intelligence — next exploitation steps', audit.smartIntel.map((x, i) => `${i + 1}. ${x}`).join('\n'));
    if (audit.error) L.push('', '## Error', audit.error);
    const techs = audit.techniques || [];
    if (techs.length) {
      L.push('', `## Techniques (${techs.length})`);
      for (const t of techs) L.push(`- ${t.name}: ${t.status} (${t.findings} finding${t.findings === 1 ? '' : 's'})`);
    }
    L.push('', `## Findings (${sortedFindings.length})`);
    for (const f of sortedFindings) {
      L.push('', `### [${f.severity.toUpperCase()}] ${f.title}`);
      if (f.url) L.push(`URL: ${f.url}`);
      L.push(
        `Category: ${CATEGORY_LABELS[f.category] || f.category} · Technique: ${f.technique} · CVSS: ${f.cvss} · Confidence: ${f.confidence} · Status: ${f.status}`
      );
      if (f.description) L.push('', 'Description:', f.description);
      if (f.impact) L.push('', 'Impact:', f.impact);
      if (f.remediation) L.push('', 'Remediation:', f.remediation);
      if (f.ai) {
        L.push('', `AI verification: ${f.ai.verdict} (suggested severity: ${f.ai.severitySuggestion}, model: ${f.ai.model})`);
        if (f.ai.summary) L.push(f.ai.summary);
        if (f.ai.remediation) L.push(`AI remediation: ${f.ai.remediation}`);
      }
      if (f.reverify) L.push('', `Evidence re-verification: ${f.reverify.ok ? 'confirmed' : 'inconclusive'} — ${f.reverify.note}`);
      if (f.duplicate) {
        L.push(
          '',
          `Duplicate check: ${
            f.duplicate.local
              ? `seen before (${f.duplicate.local.title})`
              : f.duplicate.matches.length
                ? `${f.duplicate.matches.length} public reference(s)`
                : 'no public match found'
          }`
        );
        for (const m of f.duplicate.matches || []) L.push(`- ${m.title}: ${m.url}`);
      }
      if (f.chain?.from?.length) L.push('', `Chain combined from: ${f.chain.from.join(', ')} (rule: ${f.chain.rule})`);
      if (f.evidence?.length) {
        L.push('', `Evidence (${f.evidence.length}):`);
        for (const ev of f.evidence) {
          L.push(`--- ${ev.label} ---`);
          L.push(ev.content);
        }
      }
    }
    if (report) L.push('', '## Bug bounty report', report);
    if (logs.length) {
      L.push('', `## Console log (${logs.length} entries)`);
      for (const l of logs) L.push(`[${l.ts}] [${l.type}] ${l.msg}`);
    }
    return L.join('\n');
  }, [audit, sortedFindings, report, logs]);

  const copyAll = async () => {
    if (await copyText(fullText)) {
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    }
  };

  const act = async (action: 'start' | 'stop' | 'delete') => {
    if (action === 'delete' && !confirm('Delete this audit and all its findings?')) return;
    setBusy(true);
    try {
      await fetch(`/api/audits/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (action === 'delete') {
        router.push('/audits');
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (notFound) {
    return (
      <div className="page-content" style={{ paddingTop: 28 }}>
        <Notice kind="error">Audit not found.</Notice>
        <Link href="/audits" className="link">
          ← Back to audits
        </Link>
      </div>
    );
  }

  if (!audit) {
    return <div className="page-content" style={{ paddingTop: 28, color: 'var(--text-3)' }}>Loading audit…</div>;
  }

  const running = audit.status === 'running' || audit.status === 'queued';
  const techniques = audit.techniques || [];
  const vulnCount = findings.filter((f) => f.category !== 'recon').length;
  const chains = findings.filter((f) => f.category === 'chain');
  const description =
    audit.description ||
    (audit.scope?.notes ? `Scope notes: ${audit.scope.notes}` : '') ||
    audit.summary ||
    'BugMantri auto-identified the target and its scope from the program description below.';

  return (
    <>
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <Link href="/audits" className="row faint small" style={{ gap: 5, marginBottom: 6 }}>
            <ArrowLeft size={12} /> Audits
          </Link>
          <div className="page-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {audit.name}
          </div>
          <div className="row wrap page-sub" style={{ gap: 8 }}>
            <StatusBadge status={audit.status} />
            <span>{audit.targetUrl}</span>
            <CopyButton text={audit.targetUrl} />
          </div>
        </div>
        <div className="page-actions">
          <a href="#submit" className="btn" title="Platform submission templates: Bugcrowd VRT, HackerOne, Intigriti, YesWeHack">
            <Send size={13} /> Submit report
          </a>
          <button
            type="button"
            className="btn btn-primary"
            onClick={copyAll}
            title="Copy the entire audit page as text (description, scope, findings, evidence, report, console)"
          >
            {copiedAll ? <Check size={13} /> : <ClipboardCopy size={13} />} {copiedAll ? 'Copied whole page' : 'Copy whole page'}
          </button>
          {running ? (
            <button type="button" className="btn" onClick={() => act('stop')} disabled={busy}>
              <Square size={13} /> Stop
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => act('start')} disabled={busy}>
              <Play size={13} /> Rerun
            </button>
          )}
          <Link href={`/graph?auditId=${audit.id}`} className="btn">
            <Network size={13} /> Attack graph
          </Link>
          <button type="button" className="btn btn-danger" onClick={() => act('delete')} disabled={busy}>
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <div className="page-content audit-document">
        <div className="small faint row wrap" style={{ gap: 6 }}>
          <Copy size={12} />
          <span>
            This whole page is a selectable document — press <strong>Ctrl+A</strong> then <strong>Ctrl+C</strong> to copy everything (description, in-scope,
            out-of-scope, findings, evidence, report and console), or use <strong>Copy whole page</strong>.
          </span>
        </div>

        {audit.error && <Notice kind="error">Audit failed: {audit.error}</Notice>}

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Audit description &amp; status</div>
              <div className="card-sub">Auto-identified target context, scope and progress.</div>
            </div>
            <div className="row wrap" style={{ gap: 14 }}>
              <div className="small">
                <span className="faint">Findings </span>
                <strong>{vulnCount}</strong>
              </div>
              <div className="small">
                <span className="faint">Chains </span>
                <strong>{chains.length}</strong>
              </div>
              <div className="small">
                <span className="faint">Requests </span>
                <strong>{audit.requestCount ?? '—'}</strong>
              </div>
              <div className="small">
                <span className="faint">Assets </span>
                <strong>{assetsCount}</strong>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div>
              <div className="label" style={{ marginBottom: 4 }}>
                Description
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.65 }}>{description}</div>
            </div>
            {audit.scopeText && (
              <div>
                <div className="label" style={{ marginBottom: 4 }}>
                  Program description / scope text
                </div>
                <div className="small muted" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
                  {audit.scopeText}
                </div>
              </div>
            )}
            <div className="row-between">
              <div className="row" style={{ gap: 10 }}>
                {running ? <Loader2 size={15} className="spin" color="#9ec1ff" /> : <Clock size={15} className="faint" />}
                <div>
                  <div style={{ fontWeight: 650, fontSize: 13 }}>{audit.phase || 'Queued'}</div>
                  <div className="faint small">
                    {audit.status === 'running'
                      ? `${audit.progress || 0}% complete`
                      : `${formatDuration(audit.durationMs)} · started ${formatDate(audit.startedAt || audit.createdAt)}`}
                    {audit.finishedAt ? ` · finished ${formatDate(audit.finishedAt)}` : ''}
                  </div>
                </div>
              </div>
              <span className="faint small">Started {formatDate(audit.createdAt)}</span>
            </div>
            <div className="progress">
              <span style={{ width: `${audit.status === 'completed' || audit.status === 'stopped' ? 100 : audit.progress || 3}%` }} />
            </div>
          </div>
        </div>

        {audit.plan && (audit.plan.rules?.length || audit.plan.avoid?.length || audit.plan.focus?.length || audit.plan.targets?.length) && (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Intake plan — what to perform &amp; what not to do</div>
                <div className="card-sub">Extracted from the pasted program brief; the scanner and AI agents follow these focus areas and restrictions.</div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 10 }}>
              {audit.plan.targets && audit.plan.targets.length > 0 && (
                <div>
                  <div className="label" style={{ marginBottom: 4 }}>Targets ({audit.plan.targets.length})</div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {audit.plan.targets.slice(0, 16).map((t) => (
                      <span key={t} className="chip mono" style={{ fontSize: 11 }}>
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {audit.plan.focus && audit.plan.focus.length > 0 && (
                <div>
                  <div className="label" style={{ marginBottom: 4 }}>Priority focus areas</div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {audit.plan.focus.map((t) => (
                      <span key={t} className="badge badge-purple">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {audit.plan.rules && audit.plan.rules.length > 0 && (
                <div>
                  <div className="label" style={{ marginBottom: 4, color: '#8fdd9f' }}>What to perform (program rules)</div>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>
                    {audit.plan.rules.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              )}
              {audit.plan.avoid && audit.plan.avoid.length > 0 && (
                <div>
                  <div className="label" style={{ marginBottom: 4, color: '#ff9a9d' }}>What not to do (restrictions)</div>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>
                    {audit.plan.avoid.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}

        {audit.summary && (
          <div className="card" style={{ borderColor: 'rgba(167,139,250,0.28)', background: 'rgba(167,139,250,0.04)' }}>
            <div className="card-body col" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <Sparkles size={14} color="#c4b5fd" />
                <strong style={{ fontSize: 12.5 }}>AI description &amp; executive summary</strong>
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.65 }}>{audit.summary}</div>
            </div>
          </div>
        )}

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Scope</div>
              <div className="card-sub">
                In-scope and out-of-scope hosts identified by the AI scope parser (source: {audit.scope?.source || 'auto'}). Only in-scope hosts are ever
                touched.
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="form-grid">
              <div>
                <div className="label" style={{ marginBottom: 6, color: '#8fdd9f' }}>
                  In scope ({audit.scope?.inScope?.length || 0})
                </div>
                <div className="col" style={{ gap: 4 }}>
                  {audit.scope?.inScope?.length ? (
                    audit.scope.inScope.map((h) => (
                      <div key={h} className="mono small" style={{ color: '#8fdd9f' }}>
                        {h}
                      </div>
                    ))
                  ) : (
                    <span className="faint small">n/a</span>
                  )}
                </div>
              </div>
              <div>
                <div className="label" style={{ marginBottom: 6, color: '#ff9a9d' }}>
                  Out of scope ({audit.scope?.outOfScope?.length || 0})
                </div>
                <div className="col" style={{ gap: 4 }}>
                  {audit.scope?.outOfScope?.length ? (
                    audit.scope.outOfScope.map((h) => (
                      <div key={h} className="mono small" style={{ color: '#ff9a9d' }}>
                        {h}
                      </div>
                    ))
                  ) : (
                    <span className="faint small">None</span>
                  )}
                </div>
              </div>
            </div>
            {audit.scope?.notes && (
              <div className="small">
                <strong className="faint">Scope notes: </strong>
                {audit.scope.notes}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Techniques ({techniques.length})</div>
              <div className="card-sub">Every technique runs automatically — each command is logged in the console below.</div>
            </div>
          </div>
          <div className="card-body">
            {techniques.length === 0 ? (
              <Empty title="Techniques start when the audit runs" />
            ) : (
              <div className="tech-grid">
                {techniques.map((t) => {
                  const icon =
                    t.status === 'done' ? (
                      <CheckCircle2 size={14} color="#46a758" />
                    ) : t.status === 'running' ? (
                      <Loader2 size={14} className="spin" color="#9ec1ff" />
                    ) : t.status === 'error' ? (
                      <XCircle size={14} color="#e5484d" />
                    ) : t.status === 'skipped' ? (
                      <MinusCircle size={14} color="#666671" />
                    ) : (
                      <Clock size={14} color="#666671" />
                    );
                  return (
                    <div key={t.id} className={`tech-card ${t.status}`}>
                      <div className="tech-name">
                        <span>{t.name}</span>
                        {icon}
                      </div>
                      <div className="tech-meta">
                        {t.status} · {t.findings} finding{t.findings === 1 ? '' : 's'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <ShieldAlert size={15} color="#ff8a3d" />
              <div>
                <div className="card-title">Findings ({findings.length})</div>
                <div className="card-sub">
                  Full descriptions, impact, remediation and evidence are expanded below so Ctrl+A copies them. Use “Actions” for duplicate check, AI verification,
                  re-verification and status.
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={reverifyAll} disabled={revAllBusy || findings.length === 0}>
              {revAllBusy ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Re-verify all
            </button>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            {revAllMsg && <div className="small" style={{ color: 'var(--text-3)' }}>{revAllMsg}</div>}
            {sortedFindings.length === 0 ? (
              <Empty
                title={running ? 'No findings yet' : 'No findings recorded'}
                sub={running ? 'Results appear live as modules complete.' : undefined}
              />
            ) : (
              sortedFindings.map((f) => (
                <div key={f.id} className="card" style={{ background: 'rgba(255,255,255,0.015)' }}>
                  <div className="card-body col" style={{ gap: 8 }}>
                    <div className="row-between" style={{ gap: 10, alignItems: 'flex-start' }}>
                      <div className="row wrap" style={{ gap: 8 }}>
                        <SevBadge severity={f.severity} />
                        <strong style={{ fontSize: 13.5 }}>{f.title}</strong>
                      </div>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {f.url && /^https?:\/\//i.test(f.url) && (
                          <a className="btn btn-sm" href={f.url} target="_blank" rel="noreferrer" title="Open finding URL">
                            <ExternalLink size={12} />
                          </a>
                        )}
                        <button type="button" className="btn btn-sm" onClick={() => setSelectedId(f.id)}>
                          Actions
                        </button>
                      </div>
                    </div>
                    <div className="row wrap small faint" style={{ gap: 10 }}>
                      <span>{CATEGORY_LABELS[f.category] || f.category}</span>
                      <span>CVSS {f.cvss.toFixed(1)}</span>
                      <span>{f.confidence} confidence</span>
                      <span>status: {f.status}</span>
                      <span>technique: {f.technique}</span>
                    </div>
                    {f.url && (
                      <div className="mono small" style={{ wordBreak: 'break-all', color: '#9ec1ff' }}>
                        {f.url}
                      </div>
                    )}
                    <div className="row wrap" style={{ gap: 4 }}>
                      {f.ai && <span className="badge badge-purple">AI: {f.ai.verdict}</span>}
                      {f.hypothesis && <span className="badge badge-warn">hypothesis</span>}
                      {f.hypothesisCheck && (
                        <span className={`badge ${f.hypothesisCheck.status === 'proven' ? 'badge-ok' : f.hypothesisCheck.status === 'refuted' ? 'badge-critical' : 'badge-warn'}`} title={f.hypothesisCheck.note}>
                          hypothesis {f.hypothesisCheck.status}
                        </span>
                      )}
                      {f.emit === false && <span className="badge badge-critical">held · not emitted</span>}
                      {f.verifier?.verdict === 'needs-review' && <span className="badge badge-warn">needs-review</span>}
                      <span className="badge">{f.collector === 'browser' ? 'browser' : 'http-client'} · {f.responseSource === 'app' ? 'APP response' : 'edge challenge'}</span>
                      {f.reverify && (
                        <span className={`badge ${f.reverify.ok ? 'badge-ok' : 'badge-warn'}`} title={f.reverify.note}>
                          {f.reverify.ok ? 're-verified (confirmed)' : f.reverify.outcome === 'failed' ? 're-check failed' : 're-check inconclusive'}
                        </span>
                      )}
                      {f.duplicate?.local && <span className="badge badge-warn">seen before</span>}
                      {f.duplicate && !f.duplicate.local && f.duplicate.matches.length > 0 && (
                        <span className="badge badge-warn">{f.duplicate.matches.length} refs</span>
                      )}
                      {f.duplicate && !f.duplicate.local && f.duplicate.matches.length === 0 && <span className="badge badge-ok">unique</span>}
                    </div>
                    {f.description && (
                      <div>
                        <div className="label" style={{ marginBottom: 3 }}>
                          Description
                        </div>
                        <div style={{ fontSize: 12.5, lineHeight: 1.65 }}>{f.description}</div>
                      </div>
                    )}
                    {f.impact && (
                      <div>
                        <div className="label" style={{ marginBottom: 3 }}>
                          Impact
                        </div>
                        <div className="small muted" style={{ lineHeight: 1.65 }}>
                          {f.impact}
                        </div>
                      </div>
                    )}
                    {f.remediation && (
                      <div>
                        <div className="label" style={{ marginBottom: 3 }}>
                          Remediation
                        </div>
                        <div className="small muted" style={{ lineHeight: 1.65 }}>
                          {f.remediation}
                        </div>
                      </div>
                    )}
                    {f.ai && (
                      <div className="small muted" style={{ lineHeight: 1.6 }}>
                        <strong className="faint">AI verification ({f.ai.model}): </strong>
                        {f.ai.verdict} · suggested severity {f.ai.severitySuggestion}
                        {f.ai.summary ? ` — ${f.ai.summary}` : ''}
                      </div>
                    )}
                    {f.reverify && (
                      <div className="small muted">
                        <strong className="faint">Re-verification: </strong>
                        {f.reverify.ok ? 'confirmed' : 'inconclusive'} — {f.reverify.note}
                      </div>
                    )}
                    {f.duplicate && (
                      <div className="small muted">
                        <strong className="faint">Duplicate check: </strong>
                        {f.duplicate.local
                          ? `seen before — ${f.duplicate.local.title}`
                          : f.duplicate.matches.length
                            ? `${f.duplicate.matches.length} public reference(s): ${f.duplicate.matches.map((m) => m.title).join('; ')}`
                            : f.duplicate.note || 'no public match found'}
                      </div>
                    )}
                    {f.chain && (f.chain.from || []).length > 0 && (
                      <div className="small muted row" style={{ gap: 6 }}>
                        <Link2 size={12} /> Chain combined from {f.chain.from.length} finding(s) · rule {f.chain.rule}
                      </div>
                    )}
                    {f.evidence?.length > 0 && (
                      <div className="col" style={{ gap: 8 }}>
                        <div className="label">Evidence ({f.evidence.length})</div>
                        {f.evidence.map((ev, i) => (
                          <div className="evidence-block" key={i}>
                            <div className="evidence-label">
                              <span>{ev.label}</span>
                              <CopyButton text={ev.content} />
                            </div>
                            <pre className="evidence-pre">{ev.content}</pre>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {audit.smartIntel && audit.smartIntel.length > 0 && (
          <div className="card" style={{ borderColor: 'rgba(226,181,62,0.28)', background: 'rgba(226,181,62,0.035)' }}>
            <div className="card-head">
              <div className="row" style={{ gap: 8 }}>
                <Sparkles size={15} color="#ecc35a" />
                <div>
                  <div className="card-title">Smart intelligence — what else to exploit</div>
                  <div className="card-sub">AI chain &amp; escalation analyst ideas based on this audit&apos;s findings: deeper chains, rare bug classes and next tests to raise severity.</div>
                </div>
              </div>
            </div>
            <div className="card-body col" style={{ gap: 8 }}>
              {audit.smartIntel.map((idea, i) => (
                <div key={i} className="small" style={{ lineHeight: 1.6 }}>
                  <strong style={{ color: '#ecc35a' }}>{i + 1}. </strong>
                  {idea}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="card" id="submit">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Send size={15} color="#8fdd9f" />
              <div>
                <div className="card-title">Submit to bug bounty platform</div>
                <div className="card-sub">
                  Choose the platform you are submitting to — Bugcrowd (full VRT classification + priority), HackerOne (CWE weakness + severity),
                  Intigriti (vulnerability type + CVSS) or YesWeHack (CWE metadata + CVSS 3.1) — and copy the ready-to-paste report fields.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body">
            <PlatformReport findings={sortedFindings.filter((f) => f.category !== 'recon' && f.category !== 'chain' && f.emit !== false)} audit={audit} />
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <FileText size={15} color="#c4b5fd" />
              <div>
                <div className="card-title">Bug bounty report</div>
                <div className="card-sub">
                  Submission-ready Markdown report built from this audit&apos;s verified findings and evidence.
                  {reportEngine ? ` Current draft: ${reportEngine === 'ai' ? 'AI-written' : 'deterministic template'}.` : ''}
                </div>
              </div>
            </div>
            <div className="row wrap" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => genReport('template')} disabled={reportBusy !== null}>
                {reportBusy === 'template' ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Template
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => genReport('ai')} disabled={reportBusy !== null}>
                {reportBusy === 'ai' ? <Loader2 size={12} className="spin" /> : <Sparkles size={12} />} Write with AI
              </button>
              {report && (
                <>
                  <button type="button" className="btn btn-sm" onClick={copyReport}>
                    {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={downloadReport}>
                    <Download size={12} /> .md
                  </button>
                  <a className="btn btn-sm" href={`/api/audits/${audit.id}/report/pdf`} title="Download the report as a PDF file">
                    <Download size={12} /> PDF
                  </a>
                </>
              )}
            </div>
          </div>
          <div className="card-body col" style={{ gap: 8 }}>
            {reportErr && <Notice kind="error">{reportErr}</Notice>}
            {report ? (
              <pre
                className="mono small"
                style={{
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  background: 'rgba(0,0,0,0.25)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: 8,
                  padding: 12,
                  margin: 0,
                  lineHeight: 1.55,
                }}
              >
                {report}
              </pre>
            ) : (
              <div className="faint small">
                No report yet — click “Template” for an instant draft (no LLM needed) or “Write with AI” to have the Report Writer agent compose it.
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <FileText size={15} color="#8fdd9f" />
              <div>
                <div className="card-title">Attached documents ({files.length})</div>
                <div className="card-sub">Authorization papers, scope PDFs, evidence screenshots or reports attached to this audit.</div>
              </div>
            </div>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              {fileBusy ? <Loader2 size={12} className="spin" /> : <Upload size={12} />} Attach file
              <input type="file" style={{ display: 'none' }} onChange={uploadAuditFile} />
            </label>
          </div>
          <div className="card-body col" style={{ gap: 8 }}>
            {fileMsg && <Notice kind="info">{fileMsg}</Notice>}
            {files.length === 0 ? (
              <div className="faint small">No documents attached to this audit yet.</div>
            ) : (
              files.map((f) => (
                <div key={f.id} className="row-between" style={{ gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12.5, wordBreak: 'break-all' }}>{f.label || f.name}</div>
                    <div className="faint small">
                      {f.category} · {(f.size / 1024).toFixed(1)} KB · {formatDate(f.uploadedAt)}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <a className="btn btn-sm" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                      Open
                    </a>
                    <a className="btn btn-sm" href={`/api/files/${f.id}?download=1`}>
                      <Download size={12} />
                    </a>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Live console</div>
              <div className="card-sub">Every curl / openssl / shell command executed by the engine against {audit.targetUrl}.</div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <span className="row small faint" style={{ gap: 6 }}>
                <Globe size={12} /> {logs.filter((l) => l.type === 'cmd').length} commands
              </span>
              <a
                className="btn btn-sm"
                href={`/api/audits/${audit.id}/evidence`}
                target="_blank"
                rel="noreferrer"
                title="Terminal evidence image rendered from the real execution log"
              >
                <Camera size={12} /> Evidence image
              </a>
            </div>
          </div>
          <div className="card-body">
            <LogView logs={logs} height={380} />
          </div>
        </div>
      </div>

      {selected && (
        <FindingPanel
          finding={selected}
          audit={audit}
          onClose={() => setSelectedId(null)}
          onUpdate={(f) => setFindings((prev) => prev.map((x) => (x.id === f.id ? f : x)))}
        />
      )}
    </>
  );
}
