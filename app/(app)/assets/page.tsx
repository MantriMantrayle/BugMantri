'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import type { Asset } from '@/lib/types';
import { timeAgo } from '@/lib/helpers';
import { Empty } from '@/components/ui';

interface AssetRow extends Asset {
  auditName?: string;
}

export default function AssetsPage() {
  const router = useRouter();
  const [assets, setAssets] = useState<AssetRow[] | null>(null);
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');

  const load = useCallback(() => {
    fetch('/api/assets')
      .then((r) => (r.ok ? r.json() : { assets: [] }))
      .then((d) => setAssets(d.assets || []))
      .catch(() => setAssets([]));
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const filtered = (assets || []).filter((a) => {
    if (type !== 'all' && a.type !== type) return false;
    if (q && !`${a.url} ${a.host} ${a.title || ''} ${(a.tech || []).join(' ')}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Assets</div>
          <div className="page-sub">Everything the engine discovered: URLs, subdomains, endpoints, forms and parameters.</div>
        </div>
        <div className="page-actions">
          <span className="badge">{assets ? assets.length : '—'} assets</span>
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
                placeholder="Filter by URL, host, tech…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <select className="select" style={{ width: 160 }} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="all">All types</option>
              <option value="url">URL</option>
              <option value="subdomain">Subdomain</option>
              <option value="endpoint">Endpoint</option>
              <option value="form">Form</option>
            </select>
          </div>
        </div>

        <div className="card">
          {assets === null ? (
            <Empty title="Loading assets…" />
          ) : filtered.length === 0 ? (
            <Empty title="No assets discovered yet" sub="Assets appear as soon as an audit's recon module runs." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>URL / host</th>
                    <th>Status</th>
                    <th>Title / tech</th>
                    <th>Audit</th>
                    <th>First seen</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, 500).map((a) => (
                    <tr key={a.id}>
                      <td>
                        <span className="badge">{a.type}</span>
                      </td>
                      <td style={{ maxWidth: 420 }}>
                        <div className="mono small" style={{ wordBreak: 'break-all' }}>
                          {a.url}
                        </div>
                      </td>
                      <td>{a.statusCode ?? '—'}</td>
                      <td className="faint small">
                        {a.title || (a.tech && a.tech.length ? a.tech.join(', ') : '—')}
                      </td>
                      <td className="faint small">
                        <button
                          type="button"
                          className="link"
                          style={{ background: 'none', border: 'none', padding: 0 }}
                          onClick={() => router.push(`/audits/${a.auditId}`)}
                        >
                          {a.auditName || 'view'}
                        </button>
                      </td>
                      <td className="faint small">{timeAgo(a.firstSeen)}</td>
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
