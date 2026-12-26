// Evidence-first primitives (v2): response classification (application vs edge/WAF challenge),
// body hashing, DOM markers and sample construction. Pure server-side helpers used by the
// collector, validators, re-verification and the regression tests.
import { createHash } from 'node:crypto';
import type { CollectorKind, Evidence, FindingFingerprint, ResponseSource } from '../types';

export interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  cookies?: string;
  body?: string;
}

/** A stored HTTP observation with everything the evidence-first gates need. */
export interface EvidenceSample {
  url: string;
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  rawHeaders: string;
  body: string;
  bodyLength: number;
  bodySha256: string;
  bodyExcerpt: string;
  domMarker: string | null;
  collector: CollectorKind;
  responseSource: ResponseSource;
  responseReasons: string[];
  request?: CapturedRequest;
  mode: 'navigate' | 'request';
  ms: number;
  cmd: string;
  error?: string;
}

export interface ResponseClassification {
  source: ResponseSource;
  reasons: string[];
}

export const ATTACKER_ORIGIN_PLACEHOLDER = 'https://evil.bugmantri.test';

const CHALLENGE_TEXT_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /please enable js/i, label: 'body: "Please enable JS"' },
  { re: /checking your browser/i, label: 'body: "Checking your browser"' },
  { re: /attention required/i, label: 'body: "Attention Required"' },
  { re: /access denied/i, label: 'body: "Access Denied"' },
  { re: /just a moment\.\.\./i, label: 'body: "Just a moment..."' },
  { re: /enable javascript and cookies to continue/i, label: 'Cloudflare challenge text' },
  { re: /cf-chl/i, label: 'Cloudflare challenge marker' },
  { re: /captcha-delivery\.com|geo\.captcha-delivery\.com/i, label: 'DataDome challenge marker' },
  { re: /incapsula incident id|request unsuccessful\. incapsula/i, label: 'Imperva challenge text' },
  { re: /pardon our interruption/i, label: 'bot-protection challenge text' },
  { re: /_incapsula_resource|visid_incap/i, label: 'Imperva resource marker' },
  { re: /bm-verify|bot manager/i, label: 'bot manager challenge marker' },
];

const CHALLENGE_HEADER_NAMES = [
  'x-datadome',
  'x-dd-b',
  'cf-mitigated',
  'cf-chl-bypass',
  'cf-chl-out',
  'x-amzn-waf-action',
  'x-amzn-waf-request-id',
  'x-amzn-waf-status',
];

const EDGE_SERVER_RE = /\b(datadome|cloudflare|akamaighost|imperva|incapsula)\b/i;
const HARD_EDGE_SERVER_RE = /\b(datadome|akamaighost|imperva|incapsula)\b/i;

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function headerValue(headers: Record<string, string>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower) return String(v ?? '');
  }
  return '';
}

function headerEntries(headers: Record<string, string>, prefix: string): [string, string][] {
  const p = prefix.toLowerCase();
  return Object.entries(headers || {}).filter(([k]) => k.toLowerCase().startsWith(p));
}

function contentLengthOf(headers: Record<string, string>, body: string): number {
  const raw = Number(headerValue(headers, 'content-length'));
  if (Number.isFinite(raw) && raw > 0) return raw;
  return byteLength(body);
}

export function byteLength(body: string): number {
  return Buffer.byteLength(body || '', 'utf8');
}

function looksLikeHtml(headers: Record<string, string>, body: string): boolean {
  const ct = headerValue(headers, 'content-type').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return true;
  if (ct) return false;
  return /^\s*(?:<!doctype html|<html|<head|<body)/i.test(body || '');
}

function isAppDataContentType(headers: Record<string, string>): boolean {
  const ct = headerValue(headers, 'content-type').toLowerCase();
  return ct.includes('application/json') || ct.includes('text/html') || ct.includes('application/xhtml') || ct.includes('text/plain') || ct.includes('application/xml');
}

/**
 * Response Classification Gate (v2 §2): decides whether a response is a real application
 * response or an edge / WAF / bot-protection challenge. Every finding derived from headers,
 * cookies, CORS or status must only use APP samples.
 */
export function classifyResponse(
  res: { status: number; headers: Record<string, string>; body: string },
  opts: { expectAppPage?: boolean } = {}
): ResponseClassification {
  const headers = res.headers || {};
  const body = res.body || '';
  const status = Number(res.status || 0);
  const reasons: string[] = [];

  if (!status) {
    return { source: 'edge-challenge', reasons: ['no HTTP response (network error)'] };
  }

  const server = headerValue(headers, 'server');
  const edgeServer = EDGE_SERVER_RE.test(server);
  const hardEdgeServer = HARD_EDGE_SERVER_RE.test(server);
  const edgeHeaderHits: string[] = [];
  for (const name of CHALLENGE_HEADER_NAMES) {
    if (headerValue(headers, name)) edgeHeaderHits.push(`${name} header`);
  }
  // cf-chl-* family (Cloudflare challenge)
  const cfChl = headerEntries(headers, 'cf-chl-');
  if (cfChl.length) edgeHeaderHits.push(...cfChl.map(([k]) => `${k} header`));
  // any x-amzn-waf-* header (AWS WAF)
  const waf = headerEntries(headers, 'x-amzn-waf-');
  for (const [k] of waf) {
    const label = `${k} header`;
    if (!edgeHeaderHits.includes(label)) edgeHeaderHits.push(label);
  }
  const cfMitigated = headerValue(headers, 'cf-mitigated').toLowerCase();
  const cfChallenge = cfMitigated.includes('challenge') || cfMitigated.includes('managed');

  for (const p of CHALLENGE_TEXT_PATTERNS) {
    if (p.re.test(body)) {
      // Challenge text is decisive only for reasonably small documents or when an edge marker is present;
      // a legit page behind Cloudflare can mention e.g. "Access Denied" in content, so require either
      // edge headers, a small body, or non-2xx status.
      const len = contentLengthOf(headers, body);
      const edgeContext = edgeServer || edgeHeaderHits.length > 0 || status === 403 || status === 429 || status === 503 || len < 20_000;
      if (edgeContext) {
        reasons.push(p.label);
      }
    }
  }

  const len = contentLengthOf(headers, body);
  const html = looksLikeHtml(headers, body);
  const expectPage = opts.expectAppPage ?? html;
  const contentType = headerValue(headers, 'content-type').toLowerCase();
  const appShaped2xx = status >= 200 && status < 300 && isAppDataContentType(headers) && len > 0;
  const realPageShape = appShaped2xx && (len > 2048 || contentType.includes('json') || !expectPage);
  const smallAppPage = expectPage && len > 0 && len < 2048;
  const challengeStatus = status === 403 || status === 429 || status === 503;
  const genericNotFound = status === 404;

  if (challengeStatus) {
    if (edgeServer || edgeHeaderHits.length || reasons.length || body.trim().length < 4096) {
      reasons.push(`HTTP ${status} on an edge/WAF-protected endpoint`);
      return { source: 'edge-challenge', reasons };
    }
  }

  if (edgeHeaderHits.length) {
    // Header markers like x-datadome / cf-mitigated / cf-chl-* / x-amzn-waf-* on a normal app
    // response count as edge; on a substantial 2xx app-shaped response they are proxy headers.
    if (!realPageShape) {
      reasons.push(...edgeHeaderHits);
      return { source: 'edge-challenge', reasons };
    }
    reasons.push(...edgeHeaderHits.map((h) => `${h} present, but 2xx app-shaped body`));
  }

  if (reasons.length) {
    return { source: 'edge-challenge', reasons };
  }

  if (hardEdgeServer) {
    if (realPageShape) {
      reasons.push(`server: ${server} on 2xx app-shaped response`);
    } else {
      reasons.push(`server: ${server} with non-app body shape (HTTP ${status}, ${len} bytes)`);
      return { source: 'edge-challenge', reasons };
    }
  }

  if (edgeServer) {
    if (!realPageShape) {
      if (smallAppPage || status >= 300 || !isAppDataContentType(headers)) {
        reasons.push(`server: ${server} with small/non-app response (HTTP ${status}, ${len} bytes)`);
        return { source: 'edge-challenge', reasons };
      }
    }
  }

  if (expectPage && smallAppPage && (edgeServer || edgeHeaderHits.length)) {
    reasons.push(`small HTML body (${len} bytes) behind an edge header while an app page was expected`);
    return { source: 'edge-challenge', reasons };
  }

  if (
    expectPage &&
    html &&
    status >= 200 &&
    status < 300 &&
    len > 0 &&
    len < 512 &&
    !/<form\b|<input\b/i.test(body) &&
    /please enable js|checking your browser|just a moment|attention required|enable javascript/i.test(body)
  ) {
    reasons.push(`tiny HTML body (${len} bytes) with challenge wording`);
    return { source: 'edge-challenge', reasons };
  }

  if (status >= 200 && status < 300 && len === 0) {
    return { source: 'app', reasons: ['2xx empty body (headers still from the application)'] };
  }

  if (genericNotFound) {
    return { source: 'app', reasons: ['404 response from the application'] };
  }

  if (!reasons.length) reasons.push(`HTTP ${status} ${contentType || 'no content-type'}, ${len} bytes — app-shaped response`);
  return { source: 'app', reasons };
}

export function isEdgeChallenge(
  res: { status: number; headers: Record<string, string>; body: string },
  opts: { expectAppPage?: boolean } = {}
): boolean {
  return classifyResponse(res, opts).source === 'edge-challenge';
}

// ---- DOM content marker ----

const GENERIC_MARKERS = new Set([
  'home',
  'homepage',
  'home page',
  'index',
  'welcome',
  'login',
  'log in',
  'sign in',
  'signin',
  'sign up',
  'signup',
  'register',
  'dashboard',
  'loading',
  'error',
  'not found',
  '404',
  '403',
  'just a moment',
  'attention required',
  'access denied',
  'please enable js',
  'checking your browser',
  'just a moment...',
  'untitled',
  'untitled document',
  'document',
  'page',
  'app',
  'web app',
  'bugmantri',
]);

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function normalizeVisibleText(html: string): string {
  return decodeEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMarker(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function acceptableMarker(marker: string, host?: string): boolean {
  if (!marker) return false;
  if (marker.length < 8) return false;
  const lower = marker.toLowerCase();
  if (GENERIC_MARKERS.has(lower)) return false;
  if (lower === 'http' || lower === 'https') return false;
  if (host && (lower === host.toLowerCase() || lower === `www.${host.toLowerCase()}`)) return false;
  if (CHALLENGE_TEXT_PATTERNS.some((p) => p.re.test(marker))) return false;
  // A marker that is only a domain name is forbidden by the re-verification rules.
  if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(lower)) return false;
  if (/^https?:\/\//i.test(lower)) return false;
  return true;
}

/**
 * Extracts one unique DOM content marker (title, main heading, og:title, meta description).
 * Never returns the domain name or generic/challenge text.
 */
export function extractDomMarker(html: string, host?: string): string | null {
  const body = String(html || '');
  if (!body) return null;

  const title = cleanMarker((body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  if (acceptableMarker(title, host)) return title;

  for (const m of body.matchAll(/<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const h = cleanMarker(m[2] || '');
    if (acceptableMarker(h, host)) return h;
  }

  const og = cleanMarker((body.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || [])[1] || '');
  if (acceptableMarker(og, host)) return og;

  const desc = cleanMarker((body.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) || [])[1] || '');
  if (acceptableMarker(desc, host)) return desc.slice(0, 120);

  // Last resort: the first non-trivial visible text sentence (not scripts/styles).
  const visible = normalizeVisibleText(body);
  for (const sentence of visible.split(/[.!?]\s+|\s{2,}/)) {
    const s = sentence.trim();
    if (acceptableMarker(s, host) && s.length >= 16) return s.slice(0, 120);
  }
  return null;
}

// ---- sample construction ----

export interface HttpSampleInput {
  url: string;
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  rawHeaders: string;
  body: string;
  ms: number;
  cmd: string;
  error?: string;
}

export function sampleFromHttpResult(
  res: HttpSampleInput,
  opts: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    mode?: 'navigate' | 'request';
    expectAppPage?: boolean;
  } = {}
): EvidenceSample {
  const body = String(res.body || '');
  const truncated = body.length > 400_000 ? body.slice(0, 400_000) + '\n…(truncated)' : body;
  const headers = res.headers || {};
  const ct = headerValue(headers, 'content-type').toLowerCase();
  const isHtml = ct.includes('html') || (!ct && /^\s*</.test(truncated));
  const classification = classifyResponse({ status: res.status, headers, body: truncated }, { expectAppPage: opts.expectAppPage });
  let host = '';
  try {
    host = new URL(res.url).hostname;
  } catch {
    host = '';
  }
  const method = (opts.method || 'GET').toUpperCase();
  return {
    url: res.url,
    finalUrl: res.url,
    status: res.status,
    headers,
    setCookies: res.setCookies || [],
    rawHeaders: res.rawHeaders || '',
    body: truncated,
    bodyLength: byteLength(truncated),
    bodySha256: sha256Hex(truncated),
    bodyExcerpt: truncated.slice(0, 500),
    domMarker: isHtml ? extractDomMarker(truncated, host) : null,
    collector: 'http-client',
    responseSource: classification.source,
    responseReasons: classification.reasons,
    request: {
      method,
      url: res.url,
      headers: { ...(opts.headers || {}) },
      body: opts.body,
    },
    mode: opts.mode || 'request',
    ms: res.ms,
    cmd: res.cmd,
    error: res.error,
  };
}

export function fingerprintFromSample(sample: EvidenceSample, url?: string): FindingFingerprint {
  return {
    url: url || sample.finalUrl || sample.url,
    status: sample.status,
    bodySha256: sample.bodySha256,
    domMarker: sample.domMarker,
    collector: sample.collector,
    responseSource: sample.responseSource,
    mode: sample.mode,
    bodyLength: sample.bodyLength,
  };
}

export function requestToText(sample: EvidenceSample): string {
  const req = sample.request;
  if (!req) return sample.cmd || `GET ${sample.url}`;
  const lines = [`${req.method} ${req.url}`];
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (v) lines.push(`${k}: ${String(v).slice(0, 300)}`);
  }
  return lines.join('\n');
}

export function sampleMetadataLine(sample: EvidenceSample): string {
  const parts = [
    `collector: ${sample.collector}`,
    `response_source: ${sample.responseSource}`,
    `HTTP ${sample.status}`,
    `${sample.bodyLength} bytes`,
    `body_sha256: ${sample.bodySha256}`,
  ];
  if (sample.domMarker) parts.push(`dom_marker: "${sample.domMarker}"`);
  return parts.join(' · ');
}

/** canonical evidence entries carrying the request, response headers, body excerpt + hashes. */
export function sampleEvidenceEntries(sample: EvidenceSample): Evidence[] {
  const ct = headerValue(sample.headers, 'content-type');
  const reasons = sample.responseReasons?.length ? `\nclassification: ${sample.responseSource} (${sample.responseReasons.slice(0, 2).join('; ')})` : '';
  const entries: Evidence[] = [];
  const reqText = requestToText(sample).slice(0, 1200);
  if (reqText) {
    entries.push({
      label: 'Captured request',
      kind: 'request',
      content: reqText,
      collector: sample.collector,
      responseSource: sample.responseSource,
      url: sample.request?.url || sample.url,
    });
  }
  const headersText = (sample.rawHeaders || '').trim() || Object.entries(sample.headers).map(([k, v]) => `${k}: ${v}`).join('\n');
  entries.push({
    label: 'Captured response headers',
    kind: 'response_headers',
    content: `HTTP ${sample.status}${ct ? ` · ${ct}` : ''}${reasons}\n${headersText.slice(0, 1400)}`,
    collector: sample.collector,
    responseSource: sample.responseSource,
    url: sample.finalUrl || sample.url,
    status: sample.status,
    bodySha256: sample.bodySha256,
    bodyLength: sample.bodyLength,
    domMarker: sample.domMarker,
  });
  entries.push({
    label: `Captured body excerpt (sha256 ${sample.bodySha256.slice(0, 12)}…)`,
    kind: 'body',
    content: `${sampleMetadataLine(sample)}\n\n${(sample.bodyExcerpt || '').slice(0, 500)}`,
    collector: sample.collector,
    responseSource: sample.responseSource,
    url: sample.finalUrl || sample.url,
    status: sample.status,
    bodySha256: sample.bodySha256,
    bodyLength: sample.bodyLength,
    domMarker: sample.domMarker,
  });
  return entries;
}
