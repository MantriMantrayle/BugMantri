// Pure header validator (v2 §2, §3.3, §10): only evaluates real APP 2xx responses, treats a CSP
// containing frame-ancestors as a CSP, and treats missing security headers as hygiene (max P5/Low).
import type { ResponseSource } from '../../types';
import type { EvidenceSample } from '../evidence';

export interface HeaderSampleLike {
  status: number;
  headers: Record<string, string>;
  body: string;
  responseSource: ResponseSource;
  url?: string;
  collector?: 'browser' | 'http-client';
}

export interface HeaderCheckResult {
  eligible: boolean;
  reason: string;
  source: ResponseSource;
  missing: string[];
  coreMissing: string[];
  hygieneMissing: string[];
  framable: boolean;
  hasCsp: boolean;
  cspReportOnly: boolean;
  cspFrameAncestors: string | null;
  banner: string;
  poweredBy: string;
}

function getHeader(headers: Record<string, string>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower) return String(v ?? '').trim();
  }
  return '';
}

function frameAncestorsAllowsAny(value: string): boolean {
  const tokens = value.split(/\s+/).filter(Boolean);
  if (tokens.some((t) => t === '*')) return true;
  if (tokens.some((t) => /^https?:$/i.test(t))) return true;
  return false;
}

export function evaluateHeaders(sample: HeaderSampleLike, targetUrl: string): HeaderCheckResult {
  const headers = sample.headers || {};
  const csp = getHeader(headers, 'content-security-policy');
  const cspReportOnlyRaw = getHeader(headers, 'content-security-policy-report-only');
  const hsts = getHeader(headers, 'strict-transport-security');
  const xfo = getHeader(headers, 'x-frame-options');
  const xcto = getHeader(headers, 'x-content-type-options');
  const referrer = getHeader(headers, 'referrer-policy');
  const permissions = getHeader(headers, 'permissions-policy');
  const ct = getHeader(headers, 'content-type').toLowerCase();
  const banner = getHeader(headers, 'server');
  const poweredBy = getHeader(headers, 'x-powered-by');
  const hasCsp = csp.length > 0;
  const cspReportOnly = cspReportOnlyRaw.length > 0;
  const faMatch = csp.match(/frame-ancestors\s+([^;]+)/i);
  const cspFrameAncestors = faMatch ? faMatch[1].trim() : null;

  const base: HeaderCheckResult = {
    eligible: false,
    reason: '',
    source: sample.responseSource,
    missing: [],
    coreMissing: [],
    hygieneMissing: [],
    framable: false,
    hasCsp,
    cspReportOnly,
    cspFrameAncestors,
    banner,
    poweredBy,
  };

  if (sample.responseSource === 'edge-challenge') {
    return { ...base, reason: 'sample is an edge/WAF challenge response — headers/cookies/CORS findings must not come from it' };
  }
  if (sample.status < 200 || sample.status >= 300) {
    return { ...base, reason: `HTTP ${sample.status} is not a 2xx application response` };
  }
  if (ct && !ct.includes('html') && !ct.includes('xhtml') && !ct.includes('json') && !ct.includes('xml') && !ct.includes('text/')) {
    return { ...base, reason: `content-type ${ct} does not look like an application page` };
  }

  let framable = true;
  if (cspFrameAncestors) {
    framable = frameAncestorsAllowsAny(cspFrameAncestors);
  } else if (xfo) {
    // X-Frame-Options: DENY / SAMEORIGIN (or anything else browser-enforced) blocks attacker framing.
    framable = !/\b(deny|sameorigin)\b/i.test(xfo);
  }

  const isHttps = /^https:\/\//i.test(targetUrl);
  const coreMissing: string[] = [];
  if (!hasCsp) coreMissing.push('Content-Security-Policy');
  if (!hsts && isHttps) coreMissing.push('Strict-Transport-Security');
  if (framable) coreMissing.push('X-Frame-Options / frame-ancestors');

  const hygieneMissing: string[] = [];
  if (!xcto) hygieneMissing.push('X-Content-Type-Options');
  if (!referrer) hygieneMissing.push('Referrer-Policy');
  if (!permissions) hygieneMissing.push('Permissions-Policy');

  return {
    ...base,
    eligible: true,
    reason: `HTTP ${sample.status} ${ct || 'app response'} — application response`,
    missing: [...coreMissing, ...hygieneMissing],
    coreMissing,
    hygieneMissing,
    framable,
    banner,
    poweredBy,
  };
}

/** Convenience for tests: returns true when a missing-headers finding would be emitted. */
export function headersFindingRequired(sample: HeaderSampleLike, targetUrl: string): boolean {
  const r = evaluateHeaders(sample, targetUrl);
  return r.eligible && r.coreMissing.length > 0;
}

export type { EvidenceSample };
