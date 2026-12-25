import type { Audit, Asset, Finding, LogEntry } from '../types';
import type { HttpClient } from './http';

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
}): CheckContext {
  const u = new URL(args.targetUrl);
  const discovered = newDiscovered();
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
