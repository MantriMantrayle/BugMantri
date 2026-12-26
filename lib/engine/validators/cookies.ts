// Pure cookie validator (v2 §3.4, §10): parses every flag, recognises anti-bot/analytics cookies
// as readable by design, never calls missing HttpOnly alone "session theft", and skips missing
// SameSite alone.
import type { ResponseSource } from '../../types';

export interface CookieSampleLike {
  status: number;
  responseSource: ResponseSource;
  setCookies: string[];
}

export interface ParsedCookie {
  name: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string | null;
  raw: string;
}

export interface CookieDraft {
  name: string;
  missing: string[];
  thirdParty: boolean;
  severity: 'info' | 'low';
  cvss: number;
  cvssVector?: string;
  title: string;
  description: string;
  impact: string;
  remediation: string;
  tags: string[];
  raw: string;
}

export interface CookieEvalContext {
  isHttps: boolean;
  /** Cookie names that were observed only after login. */
  sessionCookieNames?: string[];
  /** True only when a browser comparison confirmed the session requirement / auth state. */
  sessionConfirmed?: boolean;
}

const THIRD_PARTY_COOKIE_PATTERNS: RegExp[] = [
  /^datadome$/i,
  /^_cfuvid$/i,
  /^__cf_bm$/i,
  /^cf_clearance$/i,
  /^_dd_s$/i,
  /^_dd_cookie_test/i,
  /^visid_incap/i,
  /^incap_ses/i,
  /^nlbi_/i,
  /^_abck$/i,
  /^bm_sz$/i,
  /^ak_bmsc$/i,
  /^akavpau_/i,
  /^AWSALB/i,
  /^AWSALBCORS/i,
  /^__cflb/i,
  /^_ga(_|$)/i,
  /^_gid$/i,
  /^_gat/i,
  /^_fbp$/i,
  /^_gcl_/i,
  /^__utm/i,
];

export function isThirdPartyCookie(name: string): boolean {
  const n = String(name || '').trim();
  return THIRD_PARTY_COOKIE_PATTERNS.some((re) => re.test(n));
}

export function parseSetCookie(raw: string): ParsedCookie {
  const parts = String(raw || '').split(';').map((p) => p.trim());
  const first = parts[0] || '';
  const eq = first.indexOf('=');
  const name = (eq >= 0 ? first.slice(0, eq) : first).trim();
  const sameSiteMatch = String(raw || '').match(/;\s*samesite\s*=\s*([^;]+)/i);
  return {
    name,
    httpOnly: /(?:^|;)\s*httponly\b/i.test(raw),
    secure: /(?:^|;)\s*secure\b/i.test(raw),
    sameSite: sameSiteMatch ? sameSiteMatch[1].trim() : null,
    raw,
  };
}

export function evaluateCookies(
  sample: CookieSampleLike,
  ctx: CookieEvalContext
): { drafts: CookieDraft[]; skipped: string[] } {
  const drafts: CookieDraft[] = [];
  const skipped: string[] = [];
  if (sample.responseSource === 'edge-challenge' || sample.status < 200 || sample.status >= 300) {
    return { drafts, skipped: [`response is not a 2xx application response (HTTP ${sample.status}, ${sample.responseSource})`] };
  }
  const seen = new Set<string>();
  for (const raw of (sample.setCookies || []).slice(0, 6)) {
    const cookie = parseSetCookie(raw);
    if (!cookie.name || seen.has(cookie.name)) continue;
    seen.add(cookie.name);
    const missing: string[] = [];
    if (!cookie.httpOnly) missing.push('HttpOnly');
    if (!cookie.secure && ctx.isHttps) missing.push('Secure');
    if (!cookie.sameSite) missing.push('SameSite');
    if (missing.length === 0) continue;

    const thirdParty = isThirdPartyCookie(cookie.name);
    const isSession = Boolean(ctx.sessionConfirmed && (ctx.sessionCookieNames || []).includes(cookie.name));
    const onlySameSite = missing.length === 1 && missing[0] === 'SameSite';
    if (onlySameSite) {
      skipped.push(`"${cookie.name}": missing SameSite alone is not a finding`);
      continue;
    }
    const httponlyOnly = missing.length === 1 && missing[0] === 'HttpOnly';
    const tags: string[] = ['cookies'];
    for (const m of missing) tags.push(m.toLowerCase());

    if (thirdParty) {
      tags.push('by-design', 'third-party', 'httponly-only');
      drafts.push({
        name: cookie.name,
        missing,
        thirdParty,
        severity: 'info',
        cvss: 0,
        title: `Anti-bot/analytics cookie "${cookie.name}" missing ${missing.join(', ')} — readable by design`,
        description: `Set-Cookie for "${cookie.name}" is missing: ${missing.join(', ')}. This is a third-party/anti-bot cookie that client-side scripts are expected to read; it is not a session secret, so missing HttpOnly is by design here.`,
        impact: 'Informational — flag hygiene only; not a session secret.',
        remediation: 'No action required for the anti-bot cookie itself; keep real session cookies HttpOnly, Secure and SameSite.',
        tags,
        raw,
      });
      continue;
    }

    if (!isSession) {
      tags.push(httponlyOnly ? 'httponly-only' : 'no-confirmed-session');
      drafts.push({
        name: cookie.name,
        missing,
        thirdParty,
        severity: 'info',
        cvss: 0,
        title: `Cookie "${cookie.name}" missing ${missing.join(', ')}`,
        description: `Set-Cookie for "${cookie.name}" is missing: ${missing.join(', ')}. It was not confirmed as a session cookie (not compared logged-out vs logged-in), so this is a flag-hygiene observation, not a demonstrated session risk.`,
        impact: 'Informational — missing cookie flags without demonstrated impact.',
        remediation: `Set the cookie with ${missing.map((m) => (m === 'SameSite' ? 'SameSite=Lax' : m)).join(', ')}.`,
        tags,
        raw,
      });
      continue;
    }

    if (httponlyOnly) {
      tags.push('httponly-only');
      drafts.push({
        name: cookie.name,
        missing,
        thirdParty,
        severity: 'info',
        cvss: 0,
        title: `Session cookie "${cookie.name}" missing HttpOnly`,
        description: `The confirmed session cookie "${cookie.name}" is readable by JavaScript (no HttpOnly). Missing HttpOnly alone is informational on the never-submit list unless an XSS or demonstrated read is chained.`,
        impact: 'Informational — readable by script if an XSS exists; not demonstrated by itself.',
        remediation: 'Add HttpOnly (and keep Secure/SameSite) to the session cookie.',
        tags,
        raw,
      });
      continue;
    }

    tags.push('confirmed-session');
    drafts.push({
      name: cookie.name,
      missing,
      thirdParty,
      severity: 'low',
      cvss: 3.7,
      cvssVector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:N/A:N',
      title: `Session cookie "${cookie.name}" missing ${missing.join(', ')}`,
      description: `The session cookie "${cookie.name}" (observed only after login, session requirement confirmed) is missing ${missing.join(', ')}. Missing flags weaken the session against script access, plaintext theft or cross-site sending; impact is only claimed to the extent the session comparison demonstrated.`,
      impact: 'Weakened session-cookie protection (needs an additional trigger such as XSS or network position to exploit).',
      remediation: `Set the session cookie with ${missing.map((m) => (m === 'SameSite' ? 'SameSite=Lax' : m)).join(', ')}.`,
      tags,
      raw,
    });
  }
  return { drafts, skipped };
}
