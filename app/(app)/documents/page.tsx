'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, FileImage, FileCode2, FileType, Upload, Trash2, ExternalLink, Download, RefreshCw, ShieldCheck } from 'lucide-react';
import { Empty, Notice, Spinner } from '@/components/ui';
import { formatDate } from '@/lib/helpers';
import type { Audit, UserFile } from '@/lib/types';

function fmtBytes(n: number): string {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function kindOf(f: UserFile): 'image' | 'pdf' | 'text' | 'other' {
  const m = (f.mime || '').toLowerCase();
  const ext = (f.name || '').toLowerCase().split('.').pop() || '';
  if (m.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image';
  if (m.includes('pdf') || ext === 'pdf') return 'pdf';
  if (m.startsWith('text/') || ['txt', 'md', 'log', 'json', 'csv', 'xml'].includes(ext)) return 'text';
  return 'other';
}

function FileIcon({ f }: { f: UserFile }) {
  const k = kindOf(f);
  if (k === 'image') return <FileImage size={16} color="#9ec1ff" />;
  if (k === 'text') return <FileCode2 size={16} color="#8fdd9f" />;
  if (k === 'pdf') return <FileType size={16} color="#ff9a9d" />;
  return <FileText size={16} color="#c4b5fd" />;
}

export default function DocumentsPage() {
  const [files, setFiles] = useState<UserFile[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [maxBytes, setMaxBytes] = useState<number>(4 * 1024 * 1024);
  const [isAdmin, setIsAdmin] = useState(false);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [category, setCategory] = useState('Authorization proof');
  const [auditId, setAuditId] = useState('');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<File[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const [fRes, aRes] = await Promise.all([fetch('/api/files'), fetch('/api/audits')]);
      const fData = await fRes.json().catch(() => ({}));
      if (fRes.ok) {
        setFiles(fData.files || []);
        setCategories(fData.categories || []);
        setMaxBytes(fData.maxBytes || 4 * 1024 * 1024);
        setIsAdmin(Boolean(fData.admin));
        if (!category && fData.categories?.[0]) setCategory(fData.categories[0]);
      }
      const aData = await aRes.json().catch(() => ({}));
      if (aRes.ok) setAudits(aData.audits || []);
    } catch {
      setError('Could not load documents');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const auditName = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of audits) m.set(a.id, a.name);
    return m;
  }, [audits]);

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || []);
    setPicked(list);
    setError('');
    setMsg('');
    const tooBig = list.find((f) => f.size > maxBytes);
    if (tooBig) setError(`${tooBig.name} is larger than ${Math.round(maxBytes / (1024 * 1024))} MB`);
  };

  const upload = async () => {
    if (picked.length === 0) {
      setError('Choose one or more files first');
      return;
    }
    setBusy(true);
    setError('');
    setMsg('');
    let okCount = 0;
    let lastErr = '';
    for (const file of picked) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('category', category);
      if (auditId) fd.append('auditId', auditId);
      if (label.trim()) fd.append('label', label.trim());
      if (note.trim()) fd.append('note', note.trim());
      try {
        const res = await fetch('/api/files', { method: 'POST', body: fd });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) lastErr = d.error || `Upload failed (${res.status})`;
        else okCount += 1;
      } catch {
        lastErr = 'Network error during upload';
      }
    }
    setBusy(false);
    if (okCount > 0) {
      setMsg(`Uploaded ${okCount} file${okCount === 1 ? '' : 's'}.`);
      setPicked([]);
      setLabel('');
      setNote('');
      if (inputRef.current) inputRef.current.value = '';
    }
    if (lastErr) setError(lastErr);
    await load();
  };

  const remove = async (f: UserFile) => {
    if (!confirm(`Delete "${f.name}"?`)) return;
    const res = await fetch(`/api/files/${f.id}`, { method: 'DELETE' });
    if (!res.ok) {
      setError('Could not delete the file');
      return;
    }
    setFiles((prev) => prev.filter((x) => x.id !== f.id));
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Documents</div>
          <div className="page-sub">
            Attach authorization letters, scope documents, evidence and reports — stored in your workspace and readable here (administrators can review all uploads).
          </div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn" onClick={() => load()} disabled={loading}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="page-content col" style={{ gap: 16 }}>
        {error && <Notice kind="error">{error}</Notice>}
        {msg && <Notice kind="ok">{msg}</Notice>}

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Upload a document</div>
              <div className="card-sub">
                Files up to {Math.round(maxBytes / (1024 * 1024))} MB each (images, PDF, text, office documents). Stored with your account and downloadable any time.
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="form-grid">
              <div className="field">
                <label className="label">Category</label>
                <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                  {(categories.length ? categories : ['Authorization proof', 'Scope document', 'Evidence', 'Report', 'ID document', 'Other']).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="label">Link to an audit (optional)</label>
                <select className="select" value={auditId} onChange={(e) => setAuditId(e.target.value)}>
                  <option value="">— no audit —</option>
                  {audits.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="label">Short label (optional)</label>
                <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Signed authorization — Acme" maxLength={160} />
              </div>
              <div className="field">
                <label className="label">Files</label>
                <input ref={inputRef} className="input" type="file" multiple onChange={onPick} />
              </div>
            </div>
            <div className="field">
              <label className="label">Note for the reviewer (optional)</label>
              <textarea
                className="textarea"
                style={{ minHeight: 60 }}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What is this document for? Any instructions for the administrator…"
              />
            </div>
            <div className="row wrap" style={{ gap: 10 }}>
              <button type="button" className="btn btn-primary" onClick={upload} disabled={busy || picked.length === 0}>
                {busy ? <Spinner size={13} /> : <Upload size={13} />} Upload {picked.length > 0 ? `${picked.length} file${picked.length === 1 ? '' : 's'}` : ''}
              </button>
              {picked.length > 0 && (
                <span className="faint small">
                  Selected: {picked.map((p) => `${p.name} (${fmtBytes(p.size)})`).join(', ')}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Stored documents ({files.length})</div>
              <div className="card-sub">
                {isAdmin ? 'Administrator view — every user’s uploads are listed.' : 'Click Open to read a document in the browser, or Download to save it.'}
              </div>
            </div>
          </div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            {loading ? (
              <Empty title="Loading documents…" />
            ) : files.length === 0 ? (
              <Empty title="No documents yet" sub="Upload authorization papers, scope PDFs or report drafts with the form above." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Document</th>
                      <th>Category</th>
                      <th>Linked audit</th>
                      {isAdmin && <th>Owner</th>}
                      <th>Size</th>
                      <th>Uploaded</th>
                      <th style={{ width: 190 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {files.map((f) => (
                      <tr key={f.id}>
                        <td>
                          <div className="row" style={{ gap: 8 }}>
                            <FileIcon f={f} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>{f.label || f.name}</div>
                              <div className="faint small" style={{ wordBreak: 'break-all' }}>
                                {f.name}
                                {f.note ? ` · ${f.note.slice(0, 80)}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="badge">{f.category}</span>
                        </td>
                        <td className="small faint">{f.auditId ? auditName.get(f.auditId) || f.auditId.slice(0, 8) : '—'}</td>
                        {isAdmin && (
                          <td className="small">
                            {f.ownerName || '—'}
                            <div className="faint">{f.ownerEmail}</div>
                          </td>
                        )}
                        <td className="small faint">{fmtBytes(f.size)}</td>
                        <td className="small faint">{formatDate(f.uploadedAt)}</td>
                        <td>
                          <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                            <a className="btn btn-sm" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" title="Open in browser">
                              <ExternalLink size={12} /> Open
                            </a>
                            <a className="btn btn-sm" href={`/api/files/${f.id}?download=1`} title="Download">
                              <Download size={12} />
                            </a>
                            <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(f)} title="Delete">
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

        <div className="small faint row" style={{ gap: 6 }}>
          <ShieldCheck size={12} />
          Documents are visible to you and the workspace administrator only. Files are served sandboxed so uploaded HTML/SVG cannot run scripts.
        </div>
      </div>
    </>
  );
}
