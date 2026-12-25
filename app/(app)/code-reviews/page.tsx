'use client';

import { useEffect, useState } from 'react';
import { FileSearch, Loader2, Github, AlertTriangle } from 'lucide-react';
import { formatDate } from '@/lib/helpers';
import { Empty, Notice, SevBadge } from '@/components/ui';

interface ReviewFinding {
  id: string;
  rule: string;
  title: string;
  severity: string;
  file: string;
  line: number;
  snippet: string;
  description: string;
  remediation: string;
}

interface Review {
  id: string;
  repoUrl: string;
  branch: string;
  createdAt: string;
  filesScanned: number;
  bytes: number;
  findings: ReviewFinding[];
  status: string;
}

export default function CodeReviewsPage() {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);

  const load = () => {
    fetch('/api/code-reviews')
      .then((r) => (r.ok ? r.json() : { reviews: [] }))
      .then((d) => {
        const list: Review[] = d.reviews || [];
        setReviews(list);
        setActiveId((prev) => prev || (list[0]?.id ?? null));
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    load();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/code-reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl, branch }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Review failed');
      setRepoUrl('');
      setBranch('');
      setActiveId(d.review.id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed');
    } finally {
      setBusy(false);
    }
  };

  const active = reviews.find((r) => r.id === activeId) || null;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Code Reviews</div>
          <div className="page-sub">
            White-box review of a public GitHub repository: the server downloads, unpacks and scans the code for secrets and risky sinks — file and line included.
          </div>
        </div>
      </div>

      <div className="page-content" style={{ maxWidth: 1000 }}>
        {error && <Notice kind="error">{error}</Notice>}

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Github size={16} />
              <div>
                <div className="card-title">Review a public repository</div>
                <div className="card-sub">No clone or install needed — the server fetches the archive and inspects it.</div>
              </div>
            </div>
          </div>
          <div className="card-body">
            <form onSubmit={submit} className="row wrap" style={{ gap: 10 }}>
              <input
                className="input grow"
                style={{ minWidth: 280 }}
                required
                placeholder="https://github.com/owner/repo"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
              />
              <input
                className="input"
                style={{ width: 160 }}
                placeholder="branch (optional)"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? <Loader2 size={13} className="spin" /> : <FileSearch size={13} />}
                {busy ? 'Reviewing…' : 'Run code review'}
              </button>
            </form>
          </div>
        </div>

        {reviews.length > 0 && (
          <div className="card">
            <div className="card-body row wrap" style={{ gap: 8 }}>
              {reviews.slice(0, 8).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`btn btn-sm ${r.id === activeId ? 'btn-primary' : ''}`}
                  onClick={() => setActiveId(r.id)}
                >
                  {r.repoUrl.replace('https://github.com/', '')} · {r.findings.length}
                </button>
              ))}
            </div>
          </div>
        )}

        {active ? (
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">{active.repoUrl}</div>
                <div className="card-sub">
                  branch {active.branch} · {formatDate(active.createdAt)} · {active.filesScanned} files ·{' '}
                  {(active.bytes / 1024).toFixed(0)} KB scanned
                </div>
              </div>
              <span className={`badge ${active.findings.length > 0 ? 'badge-warn' : 'badge-ok'}`}>
                {active.findings.length} finding{active.findings.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="card-body col" style={{ gap: 10 }}>
              {active.findings.length === 0 ? (
                <Empty title="No issues matched" sub="Secrets and sink rules found nothing in the scanned files." />
              ) : (
                active.findings.map((f) => (
                  <div key={f.id} className="evidence-block">
                    <div className="evidence-label" style={{ cursor: 'default' }}>
                      <span className="row" style={{ gap: 8 }}>
                        <SevBadge severity={f.severity} />
                        <span style={{ textTransform: 'none', letterSpacing: 0, fontSize: 12, color: 'var(--text)' }}>
                          {f.title}
                        </span>
                      </span>
                      <span className="mono" style={{ fontSize: 11, textTransform: 'none' }}>
                        {f.file}:{f.line}
                      </span>
                    </div>
                    <div className="evidence-pre" style={{ color: '#ffb26b' }}>{f.snippet}</div>
                    <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--text-2)', lineHeight: 1.6 }}>
                      {f.description}
                      <div className="small faint" style={{ marginTop: 4 }}>
                        <strong>Fix:</strong> {f.remediation}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="card">
            <Empty
              title="No code reviews yet"
              sub="Paste a public GitHub repository URL above — BugMantri scans it server-side for hardcoded secrets and risky sinks."
            />
            <div className="row small faint" style={{ justifyContent: 'center', paddingBottom: 18, gap: 6 }}>
              <AlertTriangle size={12} /> Only public repositories are supported. Private repo support can be added with a GitHub token.
            </div>
          </div>
        )}
      </div>
    </>
  );
}
