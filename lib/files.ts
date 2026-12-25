// Uploaded documents (authorization proofs, scope papers, evidence, reports) — shared limits & helpers.
export const FILE_CATEGORIES = [
  'Authorization proof',
  'Scope document',
  'Evidence',
  'Report',
  'ID document',
  'Other',
];

export const MAX_FILE_BYTES = 4 * 1024 * 1024; // 4 MB — stored in the database, kept small for free Postgres plans

export function sanitizeFilename(name: string): string {
  const base = String(name || 'file')
    .replace(/[\\/]/g, '_')
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .trim();
  return (base || 'file').slice(0, 160);
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function fileKind(mime: string, name: string): 'image' | 'pdf' | 'text' | 'doc' | 'other' {
  const m = (mime || '').toLowerCase();
  const ext = (name || '').toLowerCase().split('.').pop() || '';
  if (m.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image';
  if (m.includes('pdf') || ext === 'pdf') return 'pdf';
  if (m.startsWith('text/') || ['txt', 'md', 'log', 'json', 'csv', 'xml', 'yaml', 'yml', 'html'].includes(ext)) return 'text';
  if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt'].includes(ext)) return 'doc';
  return 'other';
}
