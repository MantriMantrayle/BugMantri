'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Search, Filter } from 'lucide-react';
import type { Audit, Finding } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/types';
import { formatDate } from '@/lib/helpers';
import { Empty, SevBadge } from '@/components/ui';
import FindingPanel from '@/components/FindingPanel';

interface FindingRow extends Finding {
  auditName?: string;
  targetUrl?: string;
}

function FindingsView() {
  const searchParams = useSearchParams();
  const [findings, setFindings] = useState<FindingRow[] | null>(null);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [severity, setSeverity] = useState('all');
  const [category, setCategory] = useState('all');
  const [auditId, setAuditId] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/audits')
      .then((r) => (r.ok ? r.json() : { audits: [] }))
      .then((d) => setAudits(d.audits || []))
      .catch(() => undefined);
  }, []);

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (severity !== 'all') params.set('severity', severity);
    if (category !== 'all') params.set('category', category);
    if (auditId !== 'all') params.set('auditId', auditId);
    fetch(`/api/findings?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : { findings: [] }))
      .then((d) => setFindings(d.findings || []))
      .catch(() => setFindings([]));
  }, [q, severity, category, auditId]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const categories = useMemo(() => Object.keys(CATEGORY_LABELS), []);
  const selected = selectedId && findings ? findings.find((f) => f.id === selectedId) || null : null;

  const applyUpdate = (f: Finding) => {
    setFindings((prev) => (prev ? prev.map((x) => (x.id === f.id ? { ...x, ...f } : x)) : prev));
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Findings</div>
          <div className="page-sub">Every vulnerability found across audits — with evidence, duplicate checks and AI verdicts.</div>
        </div>
        <div className="page-actions">
          <span className="badge">{findings ? findings.length : '—'} results</span>
        </div>
      </div>

      <div className="page-content">
        <div className="card">
          <div className="card-body row wrap" style={{ gap: 10 }}>
            <div className="row grow" style={{ position: 'relative', minWidth: 220 }}>
              <Search size={14} style={{ position: 'absolute', left: 11, color: 'var(--text-3)' }} />
              <input
                className="input"
                style={{ paddingLeft: 32 }}
                placeholder="Search title, description, URL…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <select className="select" style={{ width: 140 }} value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="all">All severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="info">Info</option>
            </select>
            <select className="select" style={{ width: 190 }} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="all">All techniques</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
            <select className="select" style={{ width: 220 }} value={auditId} onChange={(e) => setAuditId(e.target.value)}>
              <option value="all">All audits</option>
              {audits.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <span className="faint small row" style={{ gap: 5 }}>
              <Filter size={12} />
            </span>
          </div>
        </div>

        <div className="card">
          {findings === null ? (
            <Empty title="Loading findings…" />
          ) : findings.length === 0 ? (
            <Empty title="No findings match" sub="Adjust the filters, or run a new audit." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Finding</th>
                    <th>Technique</th>
                    <th>Audit</th>
                    <th>Status</th>
                    <th>Signals</th>
                    <th>Found</th>
                  </tr>
                </thead>
                <tbody>
                  {findings.map((f) => (
                    <tr key={f.id} className="clickable" onClick={() => setSelectedId(f.id)}>
                      <td>
                        <SevBadge severity={f.severity} />
                      </td>
                      <td style={{ maxWidth: 380 }}>
                        <div style={{ fontWeight: 600 }}>{f.title}</div>
                        <div className="faint small mono" style={{ wordBreak: 'break-all' }}>
                          {(f.url || f.asset || '').slice(0, 90)}
                        </div>
                      </td>
                      <td>{CATEGORY_LABELS[f.category] || f.category}</td>
                      <td className="faint">{f.auditName || '—'}</td>
                      <td>
                        <span className="badge">{f.status}</span>
                      </td>
                      <td>
                        <div className="row wrap" style={{ gap: 4 }}>
                          {f.ai && <span className="badge badge-purple">AI: {f.ai.verdict}</span>}
                          {f.hypothesis && <span className="badge badge-warn">hypothesis</span>}
                          {f.hypothesisCheck && (
                            <span className={`badge ${f.hypothesisCheck.status === 'proven' ? 'badge-ok' : f.hypothesisCheck.status === 'refuted' ? 'badge-critical' : 'badge-warn'}`}>
                              hypothesis {f.hypothesisCheck.status}
                            </span>
                          )}
                          {f.emit === false && <span className="badge badge-critical">held · not emitted</span>}
                          {f.verifier?.verdict === 'needs-review' && <span className="badge badge-warn">needs-review</span>}
                          {f.duplicate?.local && <span className="badge badge-warn">seen before</span>}
                          {f.duplicate && !f.duplicate.local && f.duplicate.matches.length > 0 && (
                            <span className="badge badge-warn">{f.duplicate.matches.length} refs</span>
                          )}
                          {f.chain && <span className="badge badge-critical">chain</span>}
                          {f.category === 'chain' && f.chain?.kind && <span className="badge">{f.chain.kind}</span>}
                        </div>
                      </td>
                      <td className="faint small">{formatDate(f.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {selected && (
        <FindingPanel finding={selected} onClose={() => setSelectedId(null)} onUpdate={applyUpdate} />
      )}
    </>
  );
}

export default function FindingsPage() {
  return (
    <Suspense fallback={null}>
      <FindingsView />
    </Suspense>
  );
}
