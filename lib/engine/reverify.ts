// Automatic re-verification of a finding: re-fetch the stored URL (only if it is still inside the audit
// scope) and look for a previously stored evidence marker. The result is reported honestly as
// confirmed / inconclusive / failed — it never fabricates a match.
import { isHostInScope } from '../scope';
import type { Audit, Finding } from '../types';

const COMMON = new Set([
  'http',
  'https',
  'server',
  'content',
  'status',
  'response',
  'request',
  'curl',
  'body',
  'text',
  'html',
  'title',
  'application',
  'javascript',
  'charset',
  'utf',
  'true',
  'false',
  'null',
  'error',
  'length',
  'bytes',
  'placeholder',
  'search',
  'submit',
  'button',
  'input',
  'form',
  'text/html',
  'utf-8',
]);

function candidateMarkers(finding: Finding): string[] {
  const out = new Set<string>();
  for (const ev of finding.evidence || []) {
    const label = String(ev.label || '').toLowerCase();
    if (/curl|command|request|agent|ping|timing/.test(label)) continue;
    const text = String(ev.content || '');
    for (const raw of text.match(/[A-Za-z0-9_.@:-]{10,72}/g) || []) {
      const token = raw.replace(/^[.:-]+|[.:-]+$/g, '');
      if (token.length < 10 || COMMON.has(token.toLowerCase())) continue;
      if (/^https?:\/\//i.test(raw)) continue;
      out.add(token);
    }
  }
  return [...out].slice(0, 12);
}

export async function reverifyFinding(
  finding: Finding,
  audit: Audit
): Promise<NonNullable<Finding['reverify']>> {
  const at = new Date().toISOString();
  const url = finding.url || '';
  if (!/^https?:\/\//i.test(url)) {
    return { at, ok: false, status: 0, note: 'No URL stored for this finding — verify manually.' };
  }
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  if (!host) return { at, ok: false, status: 0, note: 'Stored URL is invalid.' };
  if (!isHostInScope(host, audit.scope)) {
    return { at, ok: false, status: 0, note: `${host} is outside the audit scope — request skipped to respect scope.` };
  }
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BugMantri-Reverify/1.0)' },
      signal: AbortSignal.timeout(12_000),
    });
    const body = await res.text();
    const markers = candidateMarkers(finding);
    const hit = markers.find((m) => body.includes(m));
    if (hit) {
      return {
        at,
        ok: true,
        status: res.status,
        note: `Re-fetched ${url} → HTTP ${res.status}; stored evidence marker "${hit.slice(0, 48)}" is still present.`,
      };
    }
    if (/header/i.test(finding.category)) {
      const hdr =
        (finding.title.match(/\b(X-[A-Za-z-]+|Content-Security-Policy|Strict-Transport-Security|Referrer-Policy|Permissions-Policy)\b/) || [])[1] || '';
      if (hdr && !res.headers.get(hdr.toLowerCase())) {
        return { at, ok: true, status: res.status, note: `Re-fetched ${url} → HTTP ${res.status}; ${hdr} is still missing.` };
      }
    }
    return {
      at,
      ok: false,
      status: res.status,
      note: `Re-fetched ${url} → HTTP ${res.status} (${body.length} bytes); automatic marker check was inconclusive — review manually.`,
    };
  } catch (err) {
    return {
      at,
      ok: false,
      status: 0,
      note: `Re-fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
