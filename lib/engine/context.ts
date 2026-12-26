import type { Audit, Asset, Evidence, Finding, LogEntry } from '../types';
import type { HttpClient } from './http';
import type { BrowserCaptureOptions, BrowserCollector } from './browser';
import { sampleFromHttpResult, sha256Hex, type EvidenceSample } from './evidence';
import { isHostInScope } from '../scope';

export interface DiscoveredParam {
  url: string;
  name: string;
  method: 'GET' | 'POST';
  source: 'query' | 'form';
}

export interface DiscoveredForm {
  pageUrl: string;
  action: string;
  method: 'GET' | 'POST';
  inputs: { name: string; type: string }[];
}

export interface Discovered {
  urls: Set<string>;
  params: Map<string, DiscoveredParam>;
  forms: DiscoveredForm[];
  tech: string[];
  cookies: Set<string>;
  loginDetected: boolean;
  subdomains: Set<string>;
  titles: Record<string, string>;
}

export type NewFinding = Omit<Finding, 'id' | 'auditId' | 'createdAt' | 'status'> & {
  status?: Finding['status'];
};

export interface CheckModule {
  id: string;
  name: string;
  description: string;
  run: (ctx: CheckContext) => Promise<void>;
}

export type CaptureOptions = BrowserCaptureOptions & { browser?: boolean };

export interface CheckContext {
  audit: Audit;
  targetUrl: string;
  targetHost: string;
  origin: string;
  http: HttpClient;
  signal: AbortSignal;
  log: (type: LogEntry['type'], msg: string) => void;
  addFinding: (f: NewFinding) => Promise<Finding | null>;
  addAsset: (a: {
    url: string;
    host?: string;
    type: Asset['type'];
    statusCode?: number;
    title?: string;
    tech?: string[];
    attributes?: Record<string, unknown>;
  }) => Promise<void>;
  discovered: Discovered;
  scope: Audit['scope'];
  registerParam: (url: string, name: string, method: 'GET' | 'POST', source: 'query' | 'form') => void;
  /** Headless Chromium collector (undefined when unavailable/disabled). */
  browser?: BrowserCollector;
  /** True when probes should go through the browser engine (false when rotation forces the HTTP client). */
  browserCaptureEnabled?: boolean;
  /** Evidence-first capture: browser by default, HTTP client fallback/supporting. Records samples for metadata lookup. */
  capture: (url: string, opts?: CaptureOptions) => Promise<EvidenceSample>;
  /** Memoised application-page sample (browser navigation, JS executed, DOM marker recorded). */
  primarySample: (force?: boolean) => Promise<EvidenceSample | null>;
  /** Captured samples indexed by reproduction command for automatic evidence metadata attachment. */
  sampleIndex: Map<string, EvidenceSample>;
  /** Finds the captured sample referenced by a finding's evidence (usually the reproduce command). */
  lookupSample: (evidence: Evidence[]) => EvidenceSample | null;
}

export function newDiscovered(): Discovered {
  return {
    urls: new Set<string>(),
    params: new Map<string, DiscoveredParam>(),
    forms: [],
    tech: [],
    cookies: new Set<string>(),
    loginDetected: false,
    subdomains: new Set<string>(),
    titles: {},
  };
}

export function createContext(args: {
  audit: Audit;
  targetUrl: string;
  http: HttpClient;
  signal: AbortSignal;
  log: (type: LogEntry['type'], msg: string) => void;
  addFinding: (f: NewFinding) => Promise<Finding | null>;
  addAsset: CheckContext['addAsset'];
  browser?: BrowserCollector;
  browserCaptureEnabled?: boolean;
}): CheckContext {
  const u = new URL(args.targetUrl);
  const discovered = newDiscovered();
  const sampleIndex = new Map<string, EvidenceSample>();
  let primaryPromise: Promise<EvidenceSample | null> | null = null;

  const recordSample = (sample: EvidenceSample) => {
    const keys = [sample.cmd, sample.url, sample.finalUrl].filter((k): k is string => Boolean(k));
    for (const key of keys) {
      if (sampleIndex.has(key)) sampleIndex.delete(key);
      sampleIndex.set(key, sample);
    }
    while (sampleIndex.size > 600) {
      const first = sampleIndex.keys().next().value as string | undefined;
      if (first === undefined) break;
      sampleIndex.delete(first);
    }
  };

  const lookupSample = (evidence: Evidence[]): EvidenceSample | null => {
    for (const ev of evidence || []) {
      const content = String(ev.content || '').trim();
      if (!content) continue;
      const exact = sampleIndex.get(content);
      if (exact) return exact;
      const firstLine = content.split('\n')[0].trim();
      if (firstLine && firstLine !== content) {
        const byFirst = sampleIndex.get(firstLine);
        if (byFirst) return byFirst;
      }
    }
    return null;
  };

  const scopeAllows = (url: string): boolean => {
    try {
      const host = new URL(url).hostname;
      return isHostInScope(host, args.audit.scope);
    } catch {
      return false;
    }
  };

  const errorSample = (url: string, opts: CaptureOptions, error: string): EvidenceSample => {
    const method = (opts.method || 'GET').toUpperCase();
    const cmd = `curl -sS -k -i -X ${method} ${url}`;
    return {
      url,
      finalUrl: url,
      status: 0,
      headers: {},
      setCookies: [],
      rawHeaders: '',
      body: '',
      bodyLength: 0,
      bodySha256: sha256Hex(''),
      bodyExcerpt: '',
      domMarker: null,
      collector: args.browser && args.browserCaptureEnabled !== false ? 'browser' : 'http-client',
      responseSource: 'edge-challenge',
      responseReasons: [error],
      request: { method, url, headers: { ...(opts.headers || {}) }, body: opts.body },
      mode: opts.mode || 'request',
      ms: 0,
      cmd,
      error,
    };
  };

  const capture = async (url: string, opts: CaptureOptions = {}): Promise<EvidenceSample> => {
    if (!scopeAllows(url)) {
      args.log('info', `Scope guard: skipped out-of-scope request to ${url}`);
      return errorSample(url, opts, `Out of scope (${(() => { try { return new URL(url).hostname; } catch { return 'invalid host'; } })()}) — request skipped`);
    }
    if (args.http.requestCount >= args.http.maxRequests) {
      return errorSample(url, opts, 'Request budget exhausted for this audit');
    }
    const useBrowser = Boolean(args.browser && args.browserCaptureEnabled !== false && opts.browser !== false);
    let sample: EvidenceSample | null = null;
    if (useBrowser && args.browser) {
      args.http.requestCount++;
      try {
        sample = await args.browser.capture(url, opts);
        if (sample.status === 0 && sample.error && !/closed/i.test(sample.error)) {
          // Browser failed (network/browser hiccup) — try the HTTP client before giving up, unless aborted.
          if (args.signal.aborted) return sample;
          args.log('info', `Browser capture failed for ${url} — retrying with the HTTP client (supporting evidence)`);
          args.http.requestCount = Math.max(0, args.http.requestCount - 1);
          sample = null;
        }
      } catch (err) {
        args.log('info', `Browser capture error: ${err instanceof Error ? err.message : String(err)} — falling back to the HTTP client`);
        args.http.requestCount = Math.max(0, args.http.requestCount - 1);
        sample = null;
      }
    }
    if (!sample) {
      const res = await args.http.request(url, {
        method: opts.method,
        headers: opts.headers,
        body: opts.body,
        follow: opts.follow,
        timeoutSec: opts.timeoutSec,
      });
      sample = sampleFromHttpResult(res, {
        method: opts.method,
        headers: opts.headers,
        body: opts.body,
        mode: opts.mode,
        expectAppPage: opts.expectedAppPage,
      });
    }
    recordSample(sample);
    return sample;
  };

  const primarySample = async (force = false): Promise<EvidenceSample | null> => {
    if (primaryPromise && !force) return primaryPromise;
    const run = async (): Promise<EvidenceSample | null> => {
      let sample = await capture(args.targetUrl, { mode: 'navigate', follow: true, expectedAppPage: true });
      if (sample && sample.responseSource === 'edge-challenge' && sample.collector !== 'browser' && args.browser && args.browserCaptureEnabled !== false) {
        args.log('info', 'Primary sample looked like an edge/challenge response — re-collecting with the browser collector');
        const retry = await args.browser.capture(args.targetUrl, { mode: 'navigate', expectedAppPage: true });
        if (retry.status > 0) {
          sample = retry;
          recordSample(sample);
        }
      }
      if (sample.responseSource === 'edge-challenge') {
        args.log('info', `Response classification: edge-challenge (${sample.responseReasons.slice(0, 2).join('; ')}) — header/cookie/CORS findings will be held back`);
      } else if (sample.status > 0) {
        args.log('info', `Response classification: app (HTTP ${sample.status}, ${sample.bodyLength} bytes, collector ${sample.collector})`);
      }
      return sample.status > 0 ? sample : null;
    };
    primaryPromise = run().catch(() => null);
    return primaryPromise;
  };

  const ctx: CheckContext = {
    audit: args.audit,
    targetUrl: args.targetUrl,
    targetHost: u.hostname,
    origin: u.origin,
    http: args.http,
    signal: args.signal,
    log: args.log,
    addFinding: args.addFinding,
    addAsset: args.addAsset,
    discovered,
    scope: args.audit.scope,
    registerParam(url, name, method, source) {
      const key = `${method} ${url} :: ${name}`;
      if (!discovered.params.has(key)) {
        discovered.params.set(key, { url, name, method, source });
      }
    },
    browser: args.browser,
    browserCaptureEnabled: args.browserCaptureEnabled,
    capture,
    primarySample,
    sampleIndex,
    lookupSample,
  };
  return ctx;
}

export function resolveUrl(base: string, ref: string): string | null {
  try {
    const trimmed = (ref || '').trim();
    if (!trimmed || trimmed.startsWith('javascript:') || trimmed.startsWith('mailto:') || trimmed.startsWith('data:') || trimmed.startsWith('#')) {
      return null;
    }
    const url = new URL(trimmed, base);
    url.hash = '';
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function extractTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 160) : '';
}

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function snippetAround(body: string, needle: string, radius = 220): string {
  const idx = body.indexOf(needle);
  if (idx === -1) return body.slice(0, 400);
  const start = Math.max(0, idx - radius);
  const end = Math.min(body.length, idx + needle.length + radius);
  return (start > 0 ? '…' : '') + body.slice(start, end) + (end < body.length ? '…' : '');
}

export function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).hostname === new URL(b).hostname;
  } catch {
    return false;
  }
}
