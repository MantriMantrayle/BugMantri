import { execCmd, shellQuote } from './exec';
import { isBlockedResponse, maskProxy, ProxyRotator } from './proxy';
import { isHostInScope } from '../scope';
import type { ScopeConfig } from '../types';

export interface HttpResult {
  url: string;
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  rawHeaders: string;
  body: string;
  ms: number;
  cmd: string;
  error?: string;
  proxyUsed?: string;
}

export interface HttpRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  follow?: boolean;
  timeoutSec?: number;
}

export type CmdLogger = (type: 'cmd' | 'out' | 'info' | 'error', msg: string) => void;

export function parseCurlOutput(output: string): {
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  rawHeaders: string;
  body: string;
} {
  let rest = output.replace(/^\uFEFF/, '');
  let status = 0;
  let rawHeaders = '';
  let headerMap: Record<string, string> = {};
  let setCookies: string[] = [];

  rest = rest.replace(/^[\r\n]+/, '');

  // Parse one or more HTTP header blocks (100-continue, redirects with -L, etc.)
  for (let i = 0; i < 6; i++) {
    if (!/^HTTP\/\d(?:\.\d)?\s+\d{3}/.test(rest)) break;
    let splitIdx = rest.indexOf('\r\n\r\n');
    let sepLen = 4;
    const alt = rest.indexOf('\n\n');
    if (splitIdx === -1 || (alt !== -1 && alt < splitIdx)) {
      splitIdx = alt;
      sepLen = 2;
    }
    if (splitIdx === -1) {
      rawHeaders = rest;
      rest = '';
      break;
    }
    const block = rest.slice(0, splitIdx);
    rest = rest.slice(splitIdx + sepLen);
    const lines = block.split(/\r?\n/);
    const statusMatch = lines[0].match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/);
    if (statusMatch) status = Number(statusMatch[1]);
    rawHeaders = block;
    headerMap = {};
    setCookies = [];
    for (const line of lines.slice(1)) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const k = line.slice(0, idx).trim().toLowerCase();
      const v = line.slice(idx + 1).trim();
      if (k === 'set-cookie') setCookies.push(v);
      headerMap[k] = headerMap[k] ? `${headerMap[k]}, ${v}` : v;
    }
  }

  let body = rest;
  if (body.length > 400_000) body = body.slice(0, 400_000) + '\n…(truncated)';

  return { status, headers: headerMap, setCookies, rawHeaders, body };
}

export class HttpClient {
  requestCount = 0;
  maxRequests: number;
  private log: CmdLogger;
  private proxyUrl?: string;
  private userAgent: string;
  private signal?: AbortSignal;
  private rotator?: ProxyRotator;
  private scope?: ScopeConfig;

  constructor(opts: {
    log: CmdLogger;
    proxyUrl?: string;
    userAgent?: string;
    signal?: AbortSignal;
    maxRequests?: number;
    rotator?: ProxyRotator;
    scope?: ScopeConfig;
  }) {
    this.log = opts.log;
    this.proxyUrl = opts.proxyUrl;
    this.userAgent = opts.userAgent || 'Mozilla/5.0 (compatible; BugMantri/1.0)';
    this.signal = opts.signal;
    this.maxRequests = opts.maxRequests ?? 300;
    this.rotator = opts.rotator;
    this.scope = opts.scope;
  }

  /** Proxy that the next request would use (for helper code such as the IDOR tester). */
  pickProxy(): string | undefined {
    if (this.rotator) return this.rotator.pick() || undefined;
    return this.proxyUrl;
  }

  async request(url: string, opts: HttpRequestOptions = {}): Promise<HttpResult> {
    // Hard scope gate: never send a request to a host that is out of scope.
    if (this.scope) {
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        host = '';
      }
      if (!host || !isHostInScope(host, this.scope)) {
        this.log('info', `Scope guard: skipped out-of-scope request to ${url}`);
        return {
          url,
          status: 0,
          headers: {},
          setCookies: [],
          rawHeaders: '',
          body: '',
          ms: 0,
          cmd: '',
          error: `Out of scope (${host || 'invalid host'}) — request skipped`,
        };
      }
    }
    if (this.requestCount >= this.maxRequests) {
      return {
        url,
        status: 0,
        headers: {},
        setCookies: [],
        rawHeaders: '',
        body: '',
        ms: 0,
        cmd: '',
        error: 'Request budget exhausted for this audit',
      };
    }
    this.requestCount++;

    const method = (opts.method || 'GET').toUpperCase();
    const timeoutSec = opts.timeoutSec ?? 15;
    const headers: Record<string, string> = { ...(opts.headers || {}) };

    const excluded: string[] = [];
    const maxAttempts = this.rotator && this.rotator.size > 1 ? 3 : 1;
    let last: HttpResult | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const proxy = this.rotator ? this.rotator.pick(excluded) || undefined : this.proxyUrl;
      const args: string[] = [
        '-sS',
        '-k',
        '-i',
        '--compressed',
        '--max-time',
        String(timeoutSec),
        '--connect-timeout',
        '8',
        '--max-filesize',
        '600000',
        '-A',
        this.userAgent,
        '-X',
        method,
      ];
      if (!opts.follow) args.push('--max-redirs', '0');
      if (opts.follow) args.push('-L');
      if (proxy) args.push('-x', proxy);

      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined || v === null) continue;
        args.push('-H', `${k}: ${v}`);
      }
      if (opts.body !== undefined) {
        args.push('--data-raw', opts.body);
      }
      args.push(url);

      const cmdDisplay = ['curl', ...args]
        .map((a) => (/^[a-zA-Z0-9_./:=@%+,-]+$/.test(a) ? a : shellQuote(a)))
        .join(' ');
      this.log('cmd', cmdDisplay);

      const res = await execCmd('curl', args, { timeoutMs: (timeoutSec + 4) * 1000, signal: this.signal });
      const parsed = parseCurlOutput(res.stdout);
      const err = res.code !== 0 ? (res.stderr || `curl exited ${res.code}`).trim().slice(0, 500) : undefined;

      const result: HttpResult = {
        url,
        status: parsed.status,
        headers: parsed.headers,
        setCookies: parsed.setCookies,
        rawHeaders: parsed.rawHeaders,
        body: parsed.body,
        ms: res.durationMs,
        cmd: cmdDisplay,
        error: err,
        proxyUsed: proxy,
      };

      // Rotation logic: if this IP got blocked or the proxy failed, mark it and try the next one.
      if (this.rotator && proxy && this.rotator.size > 1 && attempt < maxAttempts) {
        if (err) {
          this.rotator.reportError(proxy);
          excluded.push(proxy);
          last = result;
          continue;
        }
        const blocked = isBlockedResponse(result.status, result.headers, result.body);
        if (blocked) {
          this.rotator.reportBlocked(proxy, blocked);
          excluded.push(proxy);
          last = result;
          continue;
        }
      }
      if (this.rotator && proxy && !err) this.rotator.reportOk(proxy);

      if (err) {
        this.log('error', `${method} ${url} — ${err}`);
      } else {
        const via = proxy && this.rotator ? ` via ${maskProxy(proxy)}` : '';
        this.log('out', `${method} ${url}${via} → HTTP ${parsed.status} (${parsed.body.length} bytes, ${res.durationMs}ms)`);
      }
      return result;
    }

    if (last) {
      this.log('error', `${method} ${url} — ${last.error || `HTTP ${last.status}`} (all proxies tried)`);
      return last;
    }

    return {
      url,
      status: 0,
      headers: {},
      setCookies: [],
      rawHeaders: '',
      body: '',
      ms: 0,
      cmd: '',
      error: 'No proxy available',
    };
  }
}
