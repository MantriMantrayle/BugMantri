'use client';

import { useEffect, useMemo, useState } from 'react';
import { Wrench, Search, CheckCircle2, Circle, ExternalLink, Loader2, Server, TriangleAlert, Layers } from 'lucide-react';
import { Notice } from '@/components/ui';

interface CatalogTool {
  name: string;
  bin?: string;
  category: string;
  description: string;
  url?: string;
  install: string;
  installed: boolean;
}

interface ToolsResponse {
  catalog: CatalogTool[];
  categories: string[];
  totals: { catalog: number; serverTools: number; installed: number; missing: number };
}

const INSTALL_LABEL: Record<string, string> = {
  core: 'base image',
  apt: 'apt (Docker)',
  pip: 'pip (Docker)',
  github: 'GitHub release (Docker)',
  vendor: 'vendor download (Docker)',
  source: 'built from source (Docker)',
  desktop: 'desktop app',
  manual: 'external / self-hosted',
};

export default function ToolboxPage() {
  const [data, setData] = useState<ToolsResponse | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('all');
  const [onlyMissing, setOnlyMissing] = useState(false);

  useEffect(() => {
    fetch('/api/tools')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setData(d))
      .catch(() => undefined);
  }, []);

  const filtered = useMemo(() => {
    if (!data) return [];
    const query = q.trim().toLowerCase();
    return data.catalog.filter((t) => {
      if (category !== 'all' && t.category !== category) return false;
      if (onlyMissing && (t.installed || !t.bin || t.install === 'manual' || t.install === 'desktop')) return false;
      if (!query) return true;
      return (
        t.name.toLowerCase().includes(query) ||
        t.description.toLowerCase().includes(query) ||
        t.category.toLowerCase().includes(query)
      );
    });
  }, [data, q, category, onlyMissing]);

  const grouped = useMemo(() => {
    const map = new Map<string, CatalogTool[]>();
    for (const t of filtered) {
      if (!map.has(t.category)) map.set(t.category, []);
      map.get(t.category)!.push(t);
    }
    return [...map.entries()].sort((a, b) => {
      const order = data?.categories || [];
      return order.indexOf(a[0]) - order.indexOf(b[0]);
    });
  }, [filtered, data]);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Toolbox</div>
          <div className="page-sub">
            The full BugMantri cybersecurity tool registry — recon, web, exploitation, network, forensics, cloud, mobile, Web3, AI security and
            governance. Installed server tools run inside the scan engine; everything else is documented with where it fits.
          </div>
        </div>
      </div>

      <div className="page-content col" style={{ gap: 14 }}>
        {!data ? (
          <div className="faint" style={{ padding: 20 }}>
            <Loader2 size={15} className="spin" /> Checking the server toolchain…
          </div>
        ) : (
          <>
            <div className="stat-grid">
              <div className="stat-card">
                <div className="stat-label">Installed on server</div>
                <div className="stat-value">{data.totals.installed}</div>
                <div className="stat-foot">of {data.totals.serverTools} command-line tools</div>
                <Server size={15} className="stat-icon" />
              </div>
              <div className="stat-card">
                <div className="stat-label">Not installed</div>
                <div className="stat-value">{data.totals.missing}</div>
                <div className="stat-foot">added by the Docker toolchain installer</div>
                <TriangleAlert size={15} className="stat-icon" />
              </div>
              <div className="stat-card">
                <div className="stat-label">Catalog size</div>
                <div className="stat-value">{data.totals.catalog}</div>
                <div className="stat-foot">across {data.categories.length} categories</div>
                <Layers size={15} className="stat-icon" />
              </div>
            </div>

            <Notice>
              The Docker image installs its toolchain automatically via <span className="mono">scripts/install-tools.sh</span>. Desktop tools (Wireshark,
              Burp Suite GUI, Ghidra, Maltego…) and external platforms (Splunk, DefectDojo, Metasploit, OWASP ZAP…) run on your own machine or server — the
              catalog marks each one and links to its documentation. The scan engine itself executes everything server-side; you never paste terminal commands.
            </Notice>

            <div className="card">
              <div className="card-body col" style={{ gap: 12 }}>
                <div className="row wrap" style={{ gap: 10 }}>
                  <div className="row" style={{ position: 'relative', flex: '1 1 260px' }}>
                    <Search size={14} style={{ position: 'absolute', left: 11, color: 'var(--text-3)' }} />
                    <input
                      className="input"
                      style={{ paddingLeft: 32, width: '100%' }}
                      placeholder="Search tools (nmap, wireshark, zap, burp, trivy…)"
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                    />
                  </div>
                  <select className="select" style={{ width: 260 }} value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="all">All categories ({data.totals.catalog})</option>
                    {data.categories.map((c) => (
                      <option key={c} value={c}>
                        {c} ({data.catalog.filter((t) => t.category === c).length})
                      </option>
                    ))}
                  </select>
                  <label className="checkbox-row">
                    <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
                    Only missing server tools
                  </label>
                  <span className="faint small">{filtered.length} shown</span>
                </div>
              </div>
            </div>

            {grouped.length === 0 ? (
              <div className="card">
                <div className="empty">No tool matches “{q}”.</div>
              </div>
            ) : (
              grouped.map(([cat, tools]) => {
                const installedHere = tools.filter((t) => t.installed).length;
                return (
                  <div className="card" key={cat}>
                    <div className="card-head">
                      <div className="row" style={{ gap: 8 }}>
                        <Wrench size={15} color="#9ec1ff" />
                        <div>
                          <div className="card-title">{cat}</div>
                          <div className="card-sub">
                            {tools.length} tool{tools.length === 1 ? '' : 's'} · {installedHere} installed on this server
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="card-body">
                      <div className="tool-grid">
                        {tools.map((t) => (
                          <div className={`tool-card ${t.installed ? 'installed' : ''}`} key={`${t.category}:${t.name}`}>
                            <div className="tool-card-head">
                              <strong>{t.name}</strong>
                              {t.installed ? (
                                <span className="badge badge-ok">
                                  <CheckCircle2 size={10} /> installed
                                </span>
                              ) : t.install === 'manual' || t.install === 'desktop' || !t.bin ? (
                                <span className="badge">{INSTALL_LABEL[t.install] || 'external'}</span>
                              ) : (
                                <span className="badge">
                                  <Circle size={10} /> not installed
                                </span>
                              )}
                            </div>
                            <div className="tool-desc">{t.description}</div>
                            <div className="tool-meta">
                              <span>{t.bin ? `server · ${INSTALL_LABEL[t.install] || t.install}` : INSTALL_LABEL[t.install] || 'external'}</span>
                              {t.url && (
                                <a href={t.url} target="_blank" rel="noreferrer" className="row" style={{ gap: 4, color: '#9ec1ff' }}>
                                  docs <ExternalLink size={11} />
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}
      </div>
    </>
  );
}
