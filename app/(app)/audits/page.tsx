'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Play, Square, Trash2, ExternalLink, RefreshCw } from 'lucide-react';
import type { Audit } from '@/lib/types';
import { formatDuration, timeAgo } from '@/lib/helpers';
import { Empty, SevBadge, StatusBadge } from '@/components/ui';

interface AuditRow extends Audit {
  isRunning?: boolean;
  findingCount?: number;
  counts?: Record<string, number>;
}

export default function AuditsPage() {
  const router = useRouter();
  const [audits, setAudits] = useState<AuditRow[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () =>
    fetch('/api/audits')
      .then((r) => (r.ok ? r.json() : { audits: [] }))
      .then((d) => setAudits(d.audits || []))
      .catch(() => setAudits([]));

  useEffect(() => {
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const act = async (id: string, action: 'start' | 'stop' | 'delete') => {
    if (action === 'delete' && !confirm('Delete this audit and all its findings and assets?')) return;
    setBusyId(id);
    try {
      await fetch(`/api/audits/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (action === 'delete') {
        setAudits((prev) => (prev || []).filter((a) => a.id !== id));
      } else {
        await load();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Audits</div>
          <div className="page-sub">Every pipeline run — manual, scheduled and continuous.</div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={() => load()}>
            <RefreshCw size={14} /> Refresh
          </button>
          <Link href="/audits/new" className="btn btn-primary">
            <Plus size={14} /> New audit
          </Link>
        </div>
      </div>

      <div className="page-content">
        <div className="card">
          {audits === null ? (
            <Empty title="Loading audits…" />
          ) : audits.length === 0 ? (
            <div className="empty">
              <div style={{ color: 'var(--text-2)', fontWeight: 600, fontSize: 13.5 }}>No audits yet</div>
              <div style={{ marginTop: 4 }}>Start with a target URL and paste the program scope — BugMantri does the rest.</div>
              <Link href="/audits/new" className="btn btn-primary" style={{ marginTop: 14 }}>
                <Plus size={14} /> Create your first audit
              </Link>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Target</th>
                    <th>Status</th>
                    <th>Findings</th>
                    <th>Duration</th>
                    <th>Started</th>
                    <th style={{ width: 130 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {audits.map((a) => (
                    <tr key={a.id} className="clickable" onClick={() => router.push(`/audits/${a.id}`)}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{a.name}</div>
                        <div className="faint small">{a.targetUrl}</div>
                      </td>
                      <td>
                        <StatusBadge status={a.status} />
                        {a.continuous && (
                          <span className="badge badge-purple" style={{ marginLeft: 6 }}>
                            continuous
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="row wrap" style={{ gap: 4 }}>
                          {(a.counts?.critical || 0) > 0 && <SevBadge severity="critical" />}
                          {(a.counts?.critical || 0) > 0 && <span className="small">{a.counts?.critical}</span>}
                          {(a.counts?.high || 0) > 0 && <SevBadge severity="high" />}
                          {(a.counts?.high || 0) > 0 && <span className="small">{a.counts?.high}</span>}
                          {(a.counts?.critical || 0) + (a.counts?.high || 0) === 0 && (
                            <span className="faint small">{a.findingCount ?? 0} total</span>
                          )}
                        </div>
                      </td>
                      <td>{formatDuration(a.durationMs)}</td>
                      <td className="faint">{timeAgo(a.createdAt)}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                          {a.status === 'running' ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              title="Stop"
                              disabled={busyId === a.id}
                              onClick={() => act(a.id, 'stop')}
                            >
                              <Square size={12} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm"
                              title="Run / re-run"
                              disabled={busyId === a.id}
                              onClick={() => act(a.id, 'start')}
                            >
                              <Play size={12} />
                            </button>
                          )}
                          <Link href={`/audits/${a.id}`} className="btn btn-sm" title="Open" onClick={(e) => e.stopPropagation()}>
                            <ExternalLink size={12} />
                          </Link>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            title="Delete"
                            disabled={busyId === a.id}
                            onClick={() => act(a.id, 'delete')}
                          >
                            <Trash2 size={12} />
                          </button>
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
    </>
  );
}
