'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Network, Share2, Layers } from 'lucide-react';
import type { Audit, GraphData } from '@/lib/types';
import { GraphView } from '@/components/GraphView';
import { Empty } from '@/components/ui';

function GraphViewInner() {
  const searchParams = useSearchParams();
  const [audits, setAudits] = useState<Audit[]>([]);
  const [auditId, setAuditId] = useState(searchParams.get('auditId') || '');
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [auditName, setAuditName] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/audits')
      .then((r) => (r.ok ? r.json() : { audits: [] }))
      .then((d) => {
        const list = (d.audits || []) as Audit[];
        setAudits(list);
        if (!auditId && list.length > 0) setAuditId(list[0].id);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(() => {
    if (!audits.length && !auditId) return;
    setLoading(true);
    const qs = auditId ? `?auditId=${auditId}` : '';
    fetch(`/api/graph${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.graph) {
          setGraph(d.graph);
          setAuditName(d.audit?.name || '');
        } else {
          setGraph(null);
        }
      })
      .catch(() => setGraph(null))
      .finally(() => setLoading(false));
  }, [auditId, audits.length]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const findings = graph?.nodes.filter((n) => n.kind === 'finding' || n.kind === 'chain') || [];
  const chains = graph?.nodes.filter((n) => n.kind === 'chain') || [];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Attack Graph</div>
          <div className="page-sub">
            Every technique is a node; its findings hang off it; correlations link findings into chains.
          </div>
        </div>
        <div className="page-actions">
          <select className="select" style={{ width: 280 }} value={auditId} onChange={(e) => setAuditId(e.target.value)}>
            {audits.length === 0 && <option value="">No audits yet</option>}
            {audits.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="page-content">
        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">Techniques run</div>
            <div className="stat-value">{graph?.techniques.filter((t) => t.status !== 'skipped').length ?? '—'}</div>
            <div className="stat-foot">each ran as its own module</div>
            <Layers size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Findings</div>
            <div className="stat-value">{findings.length - chains.length}</div>
            <div className="stat-foot">individual detections</div>
            <Share2 size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Chains</div>
            <div className="stat-value">{chains.length}</div>
            <div className="stat-foot">findings correlated together</div>
            <Network size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Edges</div>
            <div className="stat-value">{graph?.edges.length ?? '—'}</div>
            <div className="stat-foot">links in the graph</div>
          </div>
        </div>

        <div className="card">
          {loading && !graph ? (
            <Empty title="Loading graph…" />
          ) : graph ? (
            <GraphView graph={graph} />
          ) : (
            <Empty
              title="No audit selected"
              sub="Run an audit first, then open its attack graph."
            />
          )}
          {auditName && (
            <div className="card-body row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <span className="faint small">Showing graph for “{auditName}”</span>
              {auditId && (
                <Link className="link small" href={`/audits/${auditId}`}>
                  Open audit →
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export default function GraphPage() {
  return (
    <Suspense fallback={null}>
      <GraphViewInner />
    </Suspense>
  );
}
