'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { RefreshCw, Search, Plus, Trash2, ExternalLink, Radar, Rocket, Globe, Activity, Clock } from 'lucide-react';
import { Empty, Notice, Spinner } from '@/components/ui';
import { formatDate, timeAgo } from '@/lib/helpers';

interface ProgramRow {
  id: string;
  source: string;
  platform: string;
  slug: string;
  name: string;
  url?: string;
  kind?: string;
  bounty: boolean;
  maxBounty?: number | null;
  status?: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

interface EventRow {
  id: string;
  at: string;
  source: string;
  platform?: string;
  programId?: string;
  name: string;
  url?: string;
  type: string;
  detail: string;
  quote?: string;
}

interface WatchRow {
  id: string;
  domain: string;
  lastCheckedAt?: string;
  status?: string;
  contact?: string;
  policy?: string;
  error?: string;
}

interface Overview {
  totals: { programs: number; removed: number; events: number; changes24h: number; watched: number; platforms: number };
  platformCounts: Record<string, number>;
  lastSyncAt: string | null;
  sources: { id: string; name: string; note: string }[];
  syncState: Record<string, { at: string; count: number; baseline: boolean; ok?: boolean; error?: string; lastAttemptAt?: string }>;
  programs: ProgramRow[];
  programsTotal: number;
  events: EventRow[];
  watch: WatchRow[];
}

const EVENT_BADGE: Record<string, string> = {
  added: 'badge-ok',
  scope_added: 'badge-ok',
  removed: 'badge-critical',
  scope_removed: 'badge-critical',
  updated: 'badge-warn',
  info: '',
};

const EVENT_LABEL: Record<string, string> = {
  added: 'new program',
  scope_added: 'scope added',
  removed: 'removed',
  scope_removed: 'scope removed',
  updated: 'updated',
  info: 'info',
};

function rewardText(p: ProgramRow): string {
  if (!p.bounty && !p.maxBounty) return '—';
  if (p.maxBounty) return `up to $${Number(p.maxBounty).toLocaleString()}`;
  return p.bounty ? 'bounty' : 'VDP';
}

export default function ProgramsPage() {
  const router = useRouter();
  const [data, setData] = useState<Overview | null>(null);
  const [tab, setTab] = useState<'events' | 'programs' | 'watch'>('events');
  const [q, setQ] = useState('');
  const [platform, setPlatform] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [watchInput, setWatchInput] = useState('');
  const [watchBusy, setWatchBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (platform) params.set('platform', platform);
    fetch(`/api/programs?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setData(d))
      .catch(() => undefined);
  }, [q, platform]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const sync = async () => {
    setSyncing(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/programs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync' }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Sync failed');
      const lines = (d.results || [])
        .map((r: { source: string; ok: boolean; count: number; added: number; removed: number; updated: number; baseline?: boolean; error?: string }) =>
          r.ok
            ? `${r.source}: ${r.baseline ? `baseline ${r.count} programs` : `${r.count} tracked · +${r.added} new · ${r.updated} updated · −${r.removed} removed`}`
            : `${r.source}: failed (${r.error})`
        )
        .join(' · ');
      setMsg(`Sync finished — ${lines}`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const addWatch = async (domain: string) => {
    if (!domain.trim()) return;
    setWatchBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/programs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'watch-add', domain }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not add domain');
      setMsg(
        d.watch?.status === 'ok'
          ? `Watching ${d.watch.domain} — security.txt found${d.watch.contact ? ` (contact: ${d.watch.contact})` : ''}. Future changes will be recorded as events.`
          : `Watching ${d.watch.domain} — no security.txt found yet; checked again on every sync.`
      );
      setWatchInput('');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not add domain');
    } finally {
      setWatchBusy(false);
    }
  };

  const removeWatch = async (domain: string) => {
    setWatchBusy(true);
    try {
      await fetch('/api/programs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'watch-remove', domain }),
      });
      load();
    } finally {
      setWatchBusy(false);
    }
  };

  const auditTarget = (item: { name: string; url?: string; quote?: string }) => {
    const target = item.url || '';
    const params = new URLSearchParams();
    if (target) params.set('target', target);
    params.set('name', item.name || 'Program audit');
    if (item.quote) params.set('scope', `In scope:\n${item.quote}`);
    router.push(`/audits/new?${params.toString()}`);
  };

  const platforms = data ? Object.entries(data.platformCounts).sort((a, b) => b[1] - a[1]) : [];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Program Monitor</div>
          <div className="page-sub">
            HuntDeck-style target tracking: new, updated and removed bug bounty / disclosure programs across platforms — aggregated from free public sources plus your self-hosted watches.
          </div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={sync} disabled={syncing}>
            {syncing ? <Spinner size={13} /> : <RefreshCw size={13} />} Sync now
          </button>
        </div>
      </div>

      <div className="page-content">
        {err && <Notice kind="error">{err}</Notice>}
        {msg && <Notice kind="ok">{msg}</Notice>}

        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">Programs tracked</div>
            <div className="stat-value">{data ? data.totals.programs.toLocaleString() : '—'}</div>
            <div className="stat-foot">{data ? `${data.totals.platforms} platforms · ${data.totals.removed} removed` : 'loading…'}</div>
            <Radar size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Changes (24h)</div>
            <div className="stat-value">{data ? data.totals.changes24h : '—'}</div>
            <div className="stat-foot">{data ? `${data.totals.events.toLocaleString()} events stored` : 'loading…'}</div>
            <Activity size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Watched domains</div>
            <div className="stat-value">{data ? data.totals.watched : '—'}</div>
            <div className="stat-foot">self-hosted security.txt</div>
            <Globe size={15} className="stat-icon" />
          </div>
          <div className="stat-card">
            <div className="stat-label">Last sync</div>
            <div className="stat-value" style={{ fontSize: 20 }}>{data?.lastSyncAt ? timeAgo(data.lastSyncAt) : 'never'}</div>
            <div className="stat-foot">auto-sync every 6h</div>
            <Clock size={15} className="stat-icon" />
          </div>
        </div>

        <div className="card">
          <div className="card-body col" style={{ gap: 10 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              {data?.sources.map((s) => {
                const st = data.syncState[s.id];
                const failed = st && st.ok === false;
                return (
                  <span
                    key={s.id}
                    className={`badge ${st ? (failed ? 'badge-warn' : 'badge-ok') : ''}`}
                    title={st?.error ? `${s.note}\nLast error: ${st.error}` : s.note}
                  >
                    {s.name}
                    {st
                      ? failed
                        ? ` · error: ${(st.error || 'failed').slice(0, 40)} (${timeAgo(st.lastAttemptAt || st.at)})`
                        : ` · ${st.count} · ${timeAgo(st.at)}`
                      : ' · not synced yet'}
                  </span>
                );
              })}
            </div>
            <div className="row wrap" style={{ gap: 10 }}>
              <div className="row grow" style={{ position: 'relative', minWidth: 240 }}>
                <Search size={14} style={{ position: 'absolute', left: 11, color: 'var(--text-3)' }} />
                <input
                  className="input"
                  style={{ paddingLeft: 32 }}
                  placeholder="Search programs, platforms, changed targets…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              <select className="select" style={{ width: 200 }} value={platform} onChange={(e) => setPlatform(e.target.value)}>
                <option value="">All platforms</option>
                {platforms.map(([p, n]) => (
                  <option key={p} value={p}>
                    {p} ({n})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="tabs">
          <button type="button" className={`tab ${tab === 'events' ? 'active' : ''}`} onClick={() => setTab('events')}>
            Changes feed ({data?.events.length ?? 0})
          </button>
          <button type="button" className={`tab ${tab === 'programs' ? 'active' : ''}`} onClick={() => setTab('programs')}>
            Programs ({data?.programsTotal ?? 0})
          </button>
          <button type="button" className={`tab ${tab === 'watch' ? 'active' : ''}`} onClick={() => setTab('watch')}>
            Self-hosted watches ({data?.watch.length ?? 0})
          </button>
        </div>

        {tab === 'events' && (
          <div className="card">
            {!data ? (
              <Empty title="Loading changes…" />
            ) : data.events.length === 0 ? (
              <Empty
                title="No change events yet"
                sub="Press “Sync now” to pull the latest scope-added / scope-removed changes across platforms and diff all tracked programs."
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Change</th>
                      <th>Program</th>
                      <th>Details</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((e) => (
                      <tr key={e.id}>
                        <td className="faint small" style={{ whiteSpace: 'nowrap' }} title={e.at}>
                          {formatDate(e.at)}
                        </td>
                        <td>
                          <span className={`badge ${EVENT_BADGE[e.type] || ''}`}>{EVENT_LABEL[e.type] || e.type}</span>
                        </td>
                        <td style={{ maxWidth: 220 }}>
                          <div style={{ fontWeight: 600 }}>{e.name}</div>
                          <div className="faint small">{[e.platform, e.source].filter(Boolean).join(' · ')}</div>
                        </td>
                        <td style={{ maxWidth: 380 }}>
                          <div className="small">{e.detail}</div>
                          {e.quote && <div className="mono faint small" style={{ wordBreak: 'break-all' }}>{e.quote}</div>}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                            {e.url && (
                              <a className="btn btn-sm" href={e.url} target="_blank" rel="noreferrer" title="Open program page">
                                <ExternalLink size={12} />
                              </a>
                            )}
                            {e.url && (
                              <button type="button" className="btn btn-sm" onClick={() => auditTarget({ name: e.name, url: e.url, quote: e.quote })}>
                                <Rocket size={12} /> Audit
                              </button>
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
        )}

        {tab === 'programs' && (
          <div className="card">
            {!data ? (
              <Empty title="Loading programs…" />
            ) : data.programs.length === 0 ? (
              <Empty title="No programs match" sub="Sync first or adjust filters." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Program</th>
                      <th>Platform</th>
                      <th>Type / reward</th>
                      <th>Status</th>
                      <th>Last seen</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.programs.map((p) => (
                      <tr key={p.id}>
                        <td style={{ maxWidth: 280 }}>
                          <div style={{ fontWeight: 600 }}>{p.name}</div>
                          <div className="faint small mono">{p.slug}</div>
                        </td>
                        <td>
                          <span className="badge">{p.platform}</span>
                        </td>
                        <td className="small">
                          {p.kind || '—'}
                          <div className="faint">{rewardText(p)}</div>
                        </td>
                        <td>
                          <span className={`badge ${/open|live|ok/i.test(p.status || '') ? 'badge-ok' : ''}`}>{p.status || '—'}</span>
                        </td>
                        <td className="faint small">{timeAgo(p.lastSeenAt)}</td>
                        <td>
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                            {p.url && (
                              <a className="btn btn-sm" href={p.url} target="_blank" rel="noreferrer" title="Open program page">
                                <ExternalLink size={12} />
                              </a>
                            )}
                            {p.url && (
                              <button type="button" className="btn btn-sm" onClick={() => auditTarget({ name: p.name, url: p.url })}>
                                <Rocket size={12} /> Audit
                              </button>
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
        )}

        {tab === 'watch' && (
          <>
            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Watch self-hosted programs &amp; VDPs</div>
                  <div className="card-sub">
                    Add a domain: BugMantri fetches <span className="mono">/.well-known/security.txt</span> (RFC 9116) and records an event whenever the
                    policy changes — covering self-hosted bug bounty programs that aren&apos;t on any platform.
                  </div>
                </div>
              </div>
              <div className="card-body row wrap" style={{ gap: 8 }}>
                <input
                  className="input grow"
                  style={{ minWidth: 240 }}
                  placeholder="example.com"
                  value={watchInput}
                  onChange={(e) => setWatchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addWatch(watchInput);
                  }}
                />
                <button type="button" className="btn btn-primary" onClick={() => addWatch(watchInput)} disabled={watchBusy || !watchInput.trim()}>
                  {watchBusy ? <Spinner size={13} /> : <Plus size={13} />} Watch domain
                </button>
              </div>
            </div>

            <div className="card">
              {!data ? (
                <Empty title="Loading watches…" />
              ) : data.watch.length === 0 ? (
                <Empty title="No watched domains yet" sub="Add a domain above to monitor its security.txt / disclosure policy for changes." />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Domain</th>
                        <th>Status</th>
                        <th>Contact / policy</th>
                        <th>Last checked</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.watch.map((w) => (
                        <tr key={w.id}>
                          <td style={{ fontWeight: 600 }}>{w.domain}</td>
                          <td>
                            <span className={`badge ${w.status === 'ok' ? 'badge-ok' : w.status === 'error' ? 'badge-critical' : 'badge-warn'}`}>
                              {w.status || 'pending'}
                            </span>
                          </td>
                          <td className="small" style={{ maxWidth: 340 }}>
                            {w.contact && <div className="mono" style={{ wordBreak: 'break-all' }}>{w.contact}</div>}
                            {w.policy && (
                              <a href={w.policy} target="_blank" rel="noreferrer" className="link" style={{ wordBreak: 'break-all' }}>
                                {w.policy}
                              </a>
                            )}
                            {!w.contact && !w.policy && <span className="faint">{w.error || 'no security.txt found'}</span>}
                          </td>
                          <td className="faint small">{w.lastCheckedAt ? timeAgo(w.lastCheckedAt) : '—'}</td>
                          <td>
                            <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                              <button type="button" className="btn btn-sm" onClick={() => addWatch(w.domain)} disabled={watchBusy} title="Re-check now">
                                <RefreshCw size={12} />
                              </button>
                              <button type="button" className="btn btn-sm btn-danger" onClick={() => removeWatch(w.domain)} disabled={watchBusy} title="Remove">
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
          </>
        )}

        <div className="row small faint wrap" style={{ gap: 12 }}>
          <span>Sources: bountyindex.in · bugbounty.fyi · disclose.io · bugbountydirectory.com · self-hosted security.txt</span>
          <Link href="/audits/new" className="link">
            Start a new audit →
          </Link>
        </div>
      </div>
    </>
  );
}
