'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Audit, LogEntry } from '@/lib/types';
import { LogView } from '@/components/LogView';

export default function ConsolePage() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [auditId, setAuditId] = useState('');
  const [types, setTypes] = useState<string>('all');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetch('/api/audits')
      .then((r) => (r.ok ? r.json() : { audits: [] }))
      .then((d) => setAudits(d.audits || []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () => {
      const params = new URLSearchParams({ limit: '600' });
      if (auditId) params.set('auditId', auditId);
      fetch(`/api/console?${params.toString()}`)
        .then((r) => (r.ok ? r.json() : { logs: [] }))
        .then((d) => {
          if (alive) {
            setLogs(d.logs || []);
            setLoaded(true);
          }
        })
        .catch(() => undefined);
    };
    load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [auditId]);

  const filtered = types === 'all' ? logs : logs.filter((l) => l.type === types);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Console</div>
          <div className="page-sub">The global command log: every curl, openssl and shell command BugMantri has executed server-side.</div>
        </div>
        <div className="page-actions">
          <span className="row small faint" style={{ gap: 6 }}>
            <RefreshCw size={12} /> auto-refresh 4s
          </span>
        </div>
      </div>

      <div className="page-content">
        <div className="card">
          <div className="card-body row wrap" style={{ gap: 10 }}>
            <select className="select" style={{ width: 260 }} value={auditId} onChange={(e) => setAuditId(e.target.value)}>
              <option value="">All audits (latest activity)</option>
              {audits.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select className="select" style={{ width: 160 }} value={types} onChange={(e) => setTypes(e.target.value)}>
              <option value="all">All entries</option>
              <option value="cmd">Commands only</option>
              <option value="finding">Findings</option>
              <option value="phase">Phases</option>
              <option value="error">Errors</option>
              <option value="ai">AI</option>
            </select>
            <span className="faint small">
              {loaded ? `${filtered.length} entries` : 'Loading…'} · {logs.filter((l) => l.type === 'cmd').length} commands
            </span>
          </div>
        </div>

        <div className="card">
          <div className="card-body">
            <LogView logs={filtered} height="72vh" />
          </div>
        </div>
      </div>
    </>
  );
}
