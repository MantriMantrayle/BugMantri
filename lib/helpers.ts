// Pure helpers shared by server and client code (no Node imports).
export function nowIso(): string {
  return new Date().toISOString();
}

export function uid(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return (url || '').replace(/^https?:\/\//, '').split('/')[0];
  }
}

export function truncate(s: string, max = 4000): string {
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + `\n… (${s.length - max} more chars)` : s;
}

export function safeJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return `${m}m ${r}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function timeAgo(iso?: string): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '—';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function formatDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return iso;
  }
}

export function severityColor(sev: string): string {
  switch (sev) {
    case 'critical':
      return '#e5484d';
    case 'high':
      return '#f76b15';
    case 'medium':
      return '#e2b53e';
    case 'low':
      return '#4c8dff';
    case 'info':
      return '#8b8b96';
    default:
      return '#8b8b96';
  }
}

export function cvssBand(sev: string): string {
  switch (sev) {
    case 'critical':
      return 'CVSS 9.0+';
    case 'high':
      return '7.0 – 8.9';
    case 'medium':
      return '4.0 – 6.9';
    case 'low':
      return '0.1 – 3.9';
    default:
      return 'Advisory';
  }
}
