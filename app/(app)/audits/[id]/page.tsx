'use client';

import { useCallback, useEffect, useState } from 'react';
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
} from 'lucide-react';
import type { Audit, Finding, LogEntry, UserFile } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/types';
import { formatDate, formatDuration } from '@/lib/helpers';
import { CopyButton, Empty, Notice, SevBadge, StatusBadge } from '@/components/ui';
import { LogView } from '@/components/LogView';
import FindingPanel from '@/components/FindingPanel';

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

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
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

      <div className="page-content">
        {audit.error && <Notice kind="error">Audit failed: {audit.error}</Notice>}

        {audit.summary && (
          <div className="card" style={{ borderColor: 'rgba(167,139,250,0.28)', background: 'rgba(167,139,250,0.04)' }}>
            <div className="card-body col" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <Sparkles size={14} color="#c4b5fd" />
                <strong style={{ fontSize: 12.5 }}>Executive summary (AI)</strong>
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.65 }}>{audit.summary}</div>
            </div>
          </div>
        )}

        <div className="card">
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="row-between">
              <div className="row" style={{ gap: 10 }}>
                {running ? <Loader2 size={15} className="spin" color="#9ec1ff" /> : <Clock size={15} className="faint" />}
                <div>
                  <div style={{ fontWeight: 650, fontSize: 13 }}>{audit.phase || 'Queued'}</div>
                  <div className="faint small">
                    {audit.status === 'running'
                      ? `${audit.progress || 0}% complete`
                      : `${formatDuration(audit.durationMs)} · started ${formatDate(audit.startedAt || audit.createdAt)}`}
                  </div>
                </div>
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
                  <span className="faint">Credit </span>
                  <strong>{audit.creditUsed !== undefined ? `$${audit.creditUsed}` : '—'}</strong>
                </div>
              </div>
            </div>
            <div className="progress">
              <span style={{ width: `${audit.status === 'completed' || audit.status === 'stopped' ? 100 : audit.progress || 3}%` }} />
            </div>
            <div className="row wrap small faint" style={{ gap: 16 }}>
              <span>
                <strong className="muted">In scope:</strong> {audit.scope?.inScope?.join(', ') || 'n/a'}
              </span>
              {audit.scope?.outOfScope?.length > 0 && (
                <span>
                  <strong className="muted">Out of scope:</strong> {audit.scope.outOfScope.join(', ')}
                </span>
              )}
              <span>
                <strong className="muted">Assets:</strong> {assetsCount}
              </span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Techniques</div>
              <div className="card-sub">Each technique runs as its own module — every command is logged in the console below.</div>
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
                <div className="card-sub">Click a finding for evidence, duplicate check, AI verification and automatic re-verification.</div>
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={reverifyAll} disabled={revAllBusy || findings.length === 0}>
              {revAllBusy ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Re-verify all
            </button>
          </div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            {revAllMsg && <div className="small" style={{ padding: '0 14px 8px', color: 'var(--text-3)' }}>{revAllMsg}</div>}
            {findings.length === 0 ? (
              <Empty
                title={running ? 'No findings yet' : 'No findings recorded'}
                sub={running ? 'Results appear live as modules complete.' : undefined}
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Severity</th>
                      <th>Finding</th>
                      <th>Technique</th>
                      <th>Status</th>
                      <th>Signals</th>
                    </tr>
                  </thead>
                  <tbody>
                    {findings
                      .slice()
                      .sort((a, b) => {
                        const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
                        return order[a.severity] - order[b.severity];
                      })
                      .map((f) => (
                        <tr key={f.id} className="clickable" onClick={() => setSelectedId(f.id)}>
                          <td>
                            <SevBadge severity={f.severity} />
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{f.title}</div>
                            <div className="faint small mono" style={{ wordBreak: 'break-all' }}>
                              {(f.url || f.asset || '').slice(0, 80)}
                            </div>
                          </td>
                          <td>{CATEGORY_LABELS[f.category] || f.category}</td>
                          <td>
                            <span className="badge">{f.status}</span>
                          </td>
                          <td>
                            <div className="row wrap" style={{ gap: 4 }}>
                              {f.ai && <span className="badge badge-purple">AI: {f.ai.verdict}</span>}
                              {f.reverify && (
                                <span className={`badge ${f.reverify.ok ? 'badge-ok' : 'badge-warn'}`} title={f.reverify.note}>
                                  {f.reverify.ok ? 're-verified' : 're-check inconclusive'}
                                </span>
                              )}
                              {f.duplicate?.local && <span className="badge badge-warn">seen before</span>}
                              {f.duplicate && !f.duplicate.local && f.duplicate.matches.length > 0 && (
                                <span className="badge badge-warn">{f.duplicate.matches.length} refs</span>
                              )}
                              {f.duplicate && !f.duplicate.local && f.duplicate.matches.length === 0 && (
                                <span className="badge badge-ok">unique</span>
                              )}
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
                  maxHeight: 360,
                  overflowY: 'auto',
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
              <a className="btn btn-sm" href={`/api/audits/${audit.id}/evidence`} target="_blank" rel="noreferrer" title="Terminal evidence image rendered from the real execution log">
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
          onClose={() => setSelectedId(null)}
          onUpdate={(f) => setFindings((prev) => prev.map((x) => (x.id === f.id ? f : x)))}
        />
      )}
    </>
  );
}
