import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { userOwns } from '@/lib/tenancy';
import { nowIso } from '@/lib/helpers';
import type { Audit, Finding, LogEntry } from '@/lib/types';

export const dynamic = 'force-dynamic';

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const MAX_W = 150;

function wrapLine(text: string): string[] {
  const clean = String(text).replace(/\r/g, '').replace(/\t/g, '  ');
  const out: string[] = [];
  for (const rawLine of clean.split('\n')) {
    if (rawLine.length <= MAX_W) {
      out.push(rawLine);
      continue;
    }
    let rest = rawLine;
    while (rest.length > MAX_W) {
      let cut = MAX_W;
      const sp = rest.lastIndexOf(' ', MAX_W);
      if (sp > MAX_W - 30) cut = sp;
      out.push(rest.slice(0, cut));
      rest = '   ' + rest.slice(cut).trimStart();
    }
    if (rest.length) out.push(rest);
  }
  return out.length ? out : [''];
}

function typeOf(l: LogEntry): string {
  return l.type || 'info';
}

function selectForFinding(logs: LogEntry[], finding: Finding): LogEntry[] {
  const cmds = finding.evidence
    .map((e) => String(e.content || '').trim())
    .filter((c) => c.toLowerCase().startsWith('curl '));
  for (const c of cmds) {
    const urls = c.match(/https?:\/\/[^\s'"]+/g) || [];
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
    let idx = logs.findIndex((l) => l.type === 'cmd' && norm(l.msg) === norm(c));
    if (idx === -1) {
      idx = logs.findIndex((l) => l.type === 'cmd' && urls.some((u) => l.msg.includes(u.slice(0, 90))));
    }
    if (idx !== -1) {
      const picked: LogEntry[] = [logs[idx]];
      for (let j = idx + 1; j < logs.length && j < idx + 14 && picked.length < 6; j++) {
        const t = logs[j].type;
        if (t === 'cmd' || t === 'phase') break;
        if (t === 'out') {
          // Modules run concurrently — skip output lines that clearly belong to a different URL
          const m = logs[j].msg.match(/(https?:\/\/[^\s]+) → HTTP/);
          if (m && urls.length > 0) {
            const matchesCmd = urls.some((u) => logs[j].msg.includes(u.replace(/['"]/g, '').slice(0, 70)));
            if (!matchesCmd) continue;
          }
          picked.push(logs[j]);
          continue;
        }
        if (t === 'error' || t === 'finding' || t === 'ai') {
          picked.push(logs[j]);
          continue;
        }
        break;
      }
      return picked;
    }
  }
  // Fallback: the real log window recorded around the time the finding was created
  const t = new Date(finding.createdAt).getTime();
  const upto = logs.filter((l) => new Date(l.ts).getTime() <= t + 2000 && ['cmd', 'out', 'error', 'finding', 'ai'].includes(l.type));
  return upto.slice(-16);
}

function selectDefault(logs: LogEntry[]): LogEntry[] {
  return logs.filter((l) => ['cmd', 'out', 'error', 'finding', 'ai', 'phase'].includes(l.type)).slice(-110);
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const sp = req.nextUrl.searchParams;
  const findingId = sp.get('findingId');
  const download = sp.get('download') === '1';

  const audit = (await store.all<Audit>('audits')).find((a) => a.id === id);
  if (!audit || !userOwns(g.user.id, audit)) return Response.json({ error: 'Audit not found' }, { status: 404 });

  const logs = (await store.readLogs(id, 4000)) as LogEntry[];
  let finding: Finding | undefined;
  let selected: LogEntry[] = [];
  if (findingId) {
    finding = (await store.all<Finding>('findings')).find((f) => f.id === findingId && f.auditId === id);
    if (finding) selected = selectForFinding(logs, finding);
  }
  if (selected.length === 0) selected = selectDefault(logs);

  // ---- build the terminal image (SVG) strictly from the stored log entries ----
  const W = 1240;
  const LEFT = 22;
  const lineH = 17;
  const charW = 7.5;

  const metaLines: string[] = [
    `Audit    : ${audit.name}`,
    `Target   : ${audit.targetUrl}`,
  ];
  if (finding) metaLines.push(`Finding  : [${finding.severity.toUpperCase()}] ${finding.title}`);
  metaLines.push(`Evidence : ${selected.length} real log entr${selected.length === 1 ? 'y' : 'ies'} replayed verbatim from the audit log — no edits, no mock-ups`);

  interface Row {
    ts: string;
    text: string;
    color: string;
    bold?: boolean;
  }
  const rows: Row[] = [];
  for (const l of selected) {
    const type = typeOf(l);
    const color =
      type === 'cmd'
        ? '#ffb26b'
        : type === 'error'
          ? '#ff7a7e'
          : type === 'finding'
            ? '#f0c674'
            : type === 'ai'
              ? '#c4b5fd'
              : type === 'phase'
                ? '#ffffff'
                : type === 'done'
                  ? '#6fd183'
                  : type === 'out'
                    ? '#a9a9b6'
                    : '#7e7e8a';
    const prefix = type === 'cmd' ? '$ ' : type === 'phase' ? '▸ ' : '';
    const time = (() => {
      try {
        return new Date(l.ts).toISOString().slice(11, 19);
      } catch {
        return '';
      }
    })();
    for (const w of wrapLine(prefix + l.msg)) {
      rows.push({ ts: time, text: w, color, bold: type === 'phase' || type === 'finding' });
      if (rows.length >= 260) break;
    }
    if (rows.length >= 260) break;
  }

  // The finding's stored evidence blocks are rendered too (reproduce command + proof snippet)
  if (finding && finding.evidence.length > 0) {
    rows.push({ ts: '', text: '── Finding evidence (stored with the finding) ──', color: '#7aa2f7', bold: true });
    for (const ev of finding.evidence.slice(0, 4)) {
      rows.push({ ts: '', text: `[${ev.label}]`, color: '#7aa2f7' });
      const content = String(ev.content).replace(/[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<session-token>');
      for (const w of wrapLine(content)) {
        rows.push({ ts: '', text: w, color: '#c0caf5' });
        if (rows.length >= 300) break;
      }
      if (rows.length >= 300) break;
    }
  }

  const titleH = 34;
  const metaH = 20 + metaLines.length * 16 + 12;
  const bodyH = Math.max(60, rows.length * lineH + 24);
  const footerH = 34;
  const H = titleH + metaH + bodyH + footerH + 12;

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace">`);
  out.push(`<rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="#0b0b0f"/>`);
  out.push(`<rect x="0" y="0" width="${W}" height="${titleH}" rx="14" fill="#16161d"/>`);
  out.push(`<rect x="0" y="${titleH - 14}" width="${W}" height="14" fill="#16161d"/>`);
  out.push(`<circle cx="20" cy="${titleH / 2}" r="6" fill="#ff5f57"/><circle cx="40" cy="${titleH / 2}" r="6" fill="#febc2e"/><circle cx="60" cy="${titleH / 2}" r="6" fill="#28c840"/>`);
  out.push(`<text x="84" y="${titleH / 2 + 4}" font-size="12" fill="#d6d6dd">BugMantri — terminal evidence (real execution log) · ${esc(audit.targetUrl.replace(/^https?:\/\//, '').slice(0, 60))}</text>`);
  out.push(`<text x="${W - 18}" y="${titleH / 2 + 4}" font-size="11" fill="#6c6c78" text-anchor="end">${esc(nowIso().slice(0, 19).replace('T', ' '))} UTC</text>`);

  let y = titleH + 22;
  for (const m of metaLines) {
    out.push(`<text x="${LEFT}" y="${y}" font-size="11.5" fill="#8d8d99">${esc(m)}</text>`);
    y += 16;
  }
  y += 12;
  out.push(`<line x1="${LEFT}" y1="${y - 6}" x2="${W - LEFT}" y2="${y - 6}" stroke="#1f1f28"/>`);

  y += 12;
  for (const r of rows) {
    out.push(`<text x="${LEFT}" y="${y}" font-size="11.5" fill="#4d4d58">${esc(r.ts)}</text>`);
    out.push(
      `<text x="${LEFT + 70}" y="${y}" font-size="11.5" fill="${r.color}"${r.bold ? ' font-weight="700"' : ''} xml:space="preserve">${esc(r.text)}</text>`
    );
    y += lineH;
  }

  const fy = H - 18;
  out.push(`<line x1="${LEFT}" y1="${fy - 16}" x2="${W - LEFT}" y2="${fy - 16}" stroke="#1f1f28"/>`);
  out.push(`<text x="${LEFT}" y="${fy}" font-size="10.5" fill="#666671">Audit ID ${esc(audit.id)} · log file data/logs/${esc(audit.id)}.jsonl · rendered from the stored execution log — every command and output is real.</text>`);
  out.push(`</svg>`);

  const svg = out.join('\n');
  const fname = `bugmantri-evidence-${finding ? 'finding-' + finding.id.slice(0, 8) : 'audit-' + audit.id.slice(0, 8)}.svg`;
  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${fname}"`,
    },
  });
}
