'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, Plus, ListChecks, ShieldAlert, Globe, Wallet, ArrowRight, Clock } from 'lucide-react';
import { cvssBand, formatDuration, timeAgo, severityColor } from '@/lib/helpers';
import { StatusBadge, Empty } from '@/components/ui';

interface Stats {
  totalAudits: number;
  vulnerabilities: number;
  criticalOpen: number;
  newThisWeek: number;
  targetsScanned: number;
  wallet: number;
  severity: Record<string, number>;
  status: { completed: number; running: number; failed: number; stopped: number };
  avgDurationMs: number;
  auditCount: number;
}

interface RecentAudit {
  id: string;
  name: string;
  targetUrl: string;
  status: string;
  findings: number;
  durationMs?: number;
  createdAt: string;
  startedAt?: string;
}

const SEV_ROWS: { key: string; label: string; band: string; letter: string }[] = [
  { key: 'critical', label: 'Critical', band: 'CVSS 9.0+', letter: 'C' },
  { key: 'high', label: 'High', band: '7.0 – 8.9', letter: 'H' },
  { key: 'medium', label: 'Medium', band: '4.0 – 6.9', letter: 'M' },
  { key: 'low', label: 'Low', band: '0.1 – 3.9', letter: 'L' },
  { key: 'info', label: 'Info', band: 'Advisory', letter: 'I' },
];

export default function OverviewPage() {
  const router = useRouter();
  const [stats, setStats] = useState<Stats | null>(null);
  const [recent, setRecent] = useState<RecentAudit[]>([]);
  const [date, setDate] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    setDate(new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }));
    const load = () =>
      fetch('/api/stats')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) {
            setStats(d.stats);
            setRecent(d.recent || []);
          }
        })
        .catch(() => undefined);
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, []);

  const totalFindings = stats ? Object.values(stats.severity).reduce((a, b) => a + b, 0) : 0;
  const maxSev = stats ? Math.max(1, ...Object.values(stats.severity)) : 1;
  const done = stats?.status.completed || 0;
  const failed = stats?.status.failed || 0;
  const running = stats?.status.running || 0;
  const totalRuns = done + failed + running + (stats?.status.stopped || 0);
  const successPct = totalRuns ? Math.round((done / totalRuns) * 100) : 0;
  const perAudit = stats && stats.auditCount > 0 ? (totalFindings / stats.auditCount).toFixed(1) : '0.0';
  const donutCircum = 2 * Math.PI * 40;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Overview</div>
          <div className="page-sub">{date || '\u00A0'}</div>
        </div>
        <div className="page-actions">
          <form
            className="row"
            style={{ position: 'relative' }}
            onSubmit={(e) => {
              e.preventDefault();
              router.push(q.trim() ? `/findings?q=${encodeURIComponent(q.trim())}` : '/findings');
            }}
          >
            <Search size={14} style={{ position: 'absolute', left: 11, color: 'var(--text-3)' }} />
            <input
              className="input"
              style={{ paddingLeft: 32, width: 250 }}
              placeholder="Search targets, findings..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </form>
          <Link href="/audits/new" className="btn btn-primary">
            <Plus size={14} /> New audit
          </Link>
        </div>
      </div>

      <div className="page-content">
        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">Total audits</div>
            <div className="stat-value">{stats?.totalAudits ?? '—'}</div>
            <div className="stat-foot">server-side pipelines run</div>
            <ListChecks size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Vulnerabilities</div>
            <div className="stat-value">{stats?.vulnerabilities ?? '—'}</div>
            <div className="stat-foot" style={{ color: stats?.criticalOpen ? '#ff7377' : undefined }}>
              {stats?.criticalOpen ?? 0} critical open now
            </div>
            <ShieldAlert size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Targets scanned</div>
            <div className="stat-value">{stats?.targetsScanned ?? '—'}</div>
            <div className="stat-foot">unique domains</div>
            <Globe size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Wallet</div>
            <div className="row" style={{ alignItems: 'baseline', gap: 8 }}>
              <div className="stat-value">{stats ? `$${stats.wallet.toFixed(2)}` : '—'}</div>
              <span className="small faint">available</span>
            </div>
            <Link href="/wallet" className="stat-foot link" style={{ display: 'inline-block' }}>
              Top up →
            </Link>
            <Wallet size={15} className="stat-icon" />
          </div>
        </div>

        <div className="overview-mid">
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Findings by severity</div>
                <div className="card-sub">
                  {stats ? `${stats.vulnerabilities} open · ${stats.newThisWeek} new this week` : 'Loading…'}
                </div>
              </div>
            </div>
            <div className="card-body" style={{ paddingTop: 6 }}>
              {SEV_ROWS.map((row) => {
                const count = stats?.severity[row.key] ?? 0;
                const pct = Math.max(count > 0 ? 6 : 0, Math.round((count / maxSev) * 100));
                const color = severityColor(row.key);
                return (
                  <div className="sev-row" key={row.key}>
                    <span className="sev-dot" style={{ color }}>
                      {row.letter}
                    </span>
                    <div className="sev-main">
                      <div className="sev-name">{row.label}</div>
                      <div className="sev-band">{row.band}</div>
                    </div>
                    <div className="sev-bar">
                      <span style={{ width: `${pct}%`, background: color }} />
                    </div>
                    <span className="faint small">–</span>
                    <div className="sev-count">{count}</div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Audit status</div>
                <div className="card-sub">All time</div>
              </div>
            </div>
            <div className="card-body">
              <div className="row" style={{ gap: 18, alignItems: 'center' }}>
                <div style={{ position: 'relative', width: 108, height: 108, flexShrink: 0 }}>
                  <svg width="108" height="108" viewBox="0 0 108 108">
                    <circle cx="54" cy="54" r="40" fill="none" stroke="#1c1c23" strokeWidth="9" />
                    <circle
                      cx="54"
                      cy="54"
                      r="40"
                      fill="none"
                      stroke="#f4f4f5"
                      strokeWidth="9"
                      strokeLinecap="round"
                      strokeDasharray={`${(successPct / 100) * donutCircum} ${donutCircum}`}
                      transform="rotate(-90 54 54)"
                    />
                  </svg>
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <div style={{ fontSize: 20, fontWeight: 700 }}>{successPct}%</div>
                    <div className="faint" style={{ fontSize: 9, letterSpacing: '0.08em' }}>
                      SUCCESS
                    </div>
                  </div>
                </div>
                <div className="col grow" style={{ gap: 8 }}>
                  <div className="row-between">
                    <span className="row" style={{ gap: 7 }}>
                      <span style={{ width: 7, height: 7, borderRadius: 2, background: 'var(--ok)' }} /> Completed
                    </span>
                    <strong>{done}</strong>
                  </div>
                  <div className="row-between">
                    <span className="row" style={{ gap: 7 }}>
                      <span style={{ width: 7, height: 7, borderRadius: 2, background: '#7e7e8a' }} /> Running
                    </span>
                    <strong>{running}</strong>
                  </div>
                  <div className="row-between">
                    <span className="row" style={{ gap: 7 }}>
                      <span style={{ width: 7, height: 7, borderRadius: 2, background: 'var(--critical)' }} /> Failed
                    </span>
                    <strong>{failed}</strong>
                  </div>
                </div>
              </div>

              <div className="divider" style={{ margin: '18px 0 14px' }} />

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700 }}>{formatDuration(stats?.avgDurationMs)}</div>
                  <div className="faint" style={{ fontSize: 9.5, letterSpacing: '0.08em' }}>AVG TIME</div>
                </div>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700 }}>{perAudit}</div>
                  <div className="faint" style={{ fontSize: 9.5, letterSpacing: '0.08em' }}>PER AUDIT</div>
                </div>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700 }}>{stats?.targetsScanned ?? 0}</div>
                  <div className="faint" style={{ fontSize: 9.5, letterSpacing: '0.08em' }}>TARGETS</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Recent audits</div>
            </div>
            <Link href="/audits" className="link small">
              View all →
            </Link>
          </div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            {recent.length === 0 ? (
              <Empty title="No audits yet" sub="Create your first audit — paste a target and your scope." />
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
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((a) => (
                      <tr key={a.id} className="clickable" onClick={() => router.push(`/audits/${a.id}`)}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{a.name}</div>
                          <div className="faint small">{a.targetUrl.replace(/^https?:\/\//, '').slice(0, 52)}</div>
                        </td>
                        <td>
                          <StatusBadge status={a.status} />
                        </td>
                        <td>{a.findings}</td>
                        <td>{formatDuration(a.durationMs)}</td>
                        <td className="faint">{timeAgo(a.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="row small faint" style={{ gap: 8 }}>
          <Clock size={13} />
          Every probe runs on the server (curl / openssl / python). Open any audit to watch the live console.
          <ArrowRight size={12} />
          <Link href="/audits/new" className="link">
            Start an audit
          </Link>
        </div>
      </div>
    </>
  );
}
