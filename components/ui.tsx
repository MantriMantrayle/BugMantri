'use client';

import { useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import type { Severity } from '@/lib/types';

export function SevBadge({ severity }: { severity: Severity | string }) {
  const label = severity.charAt(0).toUpperCase() + severity.slice(1);
  return <span className={`badge badge-${severity}`}>{label}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    completed: 'badge-ok',
    running: 'badge-run',
    queued: 'badge',
    failed: 'badge-critical',
    stopped: 'badge-warn',
  };
  const cls = map[status] || 'badge';
  return (
    <span className={`badge ${cls}`}>
      {status === 'running' && <Loader2 className="spin" size={11} />}
      <span style={{ textTransform: 'capitalize' }}>{status}</span>
    </span>
  );
}

export function CopyButton({ text, size = 12 }: { text: string; size?: number }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn"
      title="Copy"
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        } catch {
          /* clipboard unavailable */
        }
      }}
    >
      {done ? <Check size={size} color="#46a758" /> : <Copy size={size} />}
    </button>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 className="spin" size={size} />;
}

export function Empty({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="empty">
      <div style={{ color: 'var(--text-2)', fontWeight: 600, fontSize: 13 }}>{title}</div>
      {sub && <div style={{ marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'warn' | 'ok'; children: React.ReactNode }) {
  const colors = {
    info: { border: '#25252e', bg: '#101015', color: '#b9b9c4' },
    error: { border: 'rgba(229,72,77,0.35)', bg: 'rgba(229,72,77,0.08)', color: '#ff9a9d' },
    warn: { border: 'rgba(226,181,62,0.3)', bg: 'rgba(226,181,62,0.07)', color: '#ecc35a' },
    ok: { border: 'rgba(70,167,88,0.3)', bg: 'rgba(70,167,88,0.08)', color: '#8fdd9f' },
  }[kind];
  return (
    <div
      style={{
        border: `1px solid ${colors.border}`,
        background: colors.bg,
        color: colors.color,
        borderRadius: 9,
        padding: '9px 12px',
        fontSize: 12,
        lineHeight: 1.5,
      }}
    >
      {children}
    </div>
  );
}
