'use client';

import { useEffect, useRef } from 'react';
import type { LogEntry } from '@/lib/types';
import { CopyButton } from './ui';

function timeOf(ts: string): string {
  try {
    return new Date(ts).toLocaleTimeString('en-GB', { hour12: false });
  } catch {
    return '';
  }
}

export function LogView({
  logs,
  height,
  autoScroll = true,
  showAudit = false,
}: {
  logs: LogEntry[];
  height?: number | string;
  autoScroll?: boolean;
  showAudit?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (autoScroll && pinned.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs, autoScroll]);

  return (
    <div
      ref={ref}
      className="console"
      style={{ height: height ?? 340 }}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      {logs.length === 0 && <span className="log-info">Waiting for engine output…</span>}
      {logs.map((l, i) => (
        <div key={i} className="log-line">
          <span className="log-ts">{timeOf(l.ts)}</span>
          <span className={`log-${l.type}`} style={{ flex: 1 }}>
            {l.type === 'cmd' ? `$ ${l.msg}` : l.type === 'phase' ? `▸ ${l.msg}` : l.msg}
          </span>
          {l.type === 'cmd' && <CopyButton text={l.msg} size={11} />}
        </div>
      ))}
    </div>
  );
}
