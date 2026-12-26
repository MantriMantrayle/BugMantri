// Headless Chromium evidence collector (v2 §1–§2): executes JS, keeps a persistent cookie jar for
// the whole audit, classifies every response (app vs edge/WAF challenge), records body hashes and
// DOM markers, and runs the cross-origin CORS PoC from a throwaway localhost origin.
// Falls back cleanly (null) when Chromium/playwright-core is unavailable; callers then use the
// HTTP client as supporting evidence.
import fs from 'node:fs';
import http from 'node:http';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright-core';
import type { AuthConfig, ScopeConfig } from '../types';
import { isHostInScope } from '../scope';
import {
  classifyResponse,
  extractDomMarker,
  sha256Hex,
  byteLength,
  type CapturedRequest,
  type EvidenceSample,
} from './evidence';
import type { AuthenticatedBodyInfo, CorsCookieInfo, CorsPocResult, CorsSessionProbe } from './validators/cors';

export interface BrowserCaptureOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  follow?: boolean;
  timeoutSec?: number;
  mode?: 'navigate' | 'request';
  expectedAppPage?: boolean;
  /** Navigate even with custom headers by falling back to request mode (default true). */
}

export interface BrowserCollectorOptions {
  scope?: ScopeConfig;
  userAgent?: string;
  proxyUrl?: string;
  log?: (type: 'info' | 'error', msg: string) => void;
}

export interface AuthSeedResult {
  attempted: boolean;
  loggedIn: boolean;
  sessionCookieNames: string[];
  note: string;
}

export interface SessionRequirementResult {
  probe: CorsSessionProbe;
  body: AuthenticatedBodyInfo | null;
}

const DEFAULT_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CHROMIUM_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-sync',
  '--disable-default-apps',
  '--disable-component-update',
  '--metrics-recording-only',
  '--mute-audio',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate,BackForwardCache,AcceptCHFrame,MediaRouter,OptimizationHints',
  '--renderer-process-limit=1',
  '--js-flags=--max-old-space-size=96',
];

function findChromium(): string | null {
  const flag = (process.env.BROWSER_COLLECTOR || 'auto').toLowerCase();
  if (flag === 'off' || flag === '0' || flag === 'false' || flag === 'none') return null;
  const explicit = process.env.CHROMIUM_PATH;
  const candidates: string[] = explicit
    ? [explicit]
    : [
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/snap/bin/chromium',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      ];
  for (const p of candidates) {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

function quoteArg(s: string): string {
  return /^[a-zA-Z0-9_./:=@%+,-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function synthCurl(url: string, opts: BrowserCaptureOptions, follow: boolean): string {
  const method = (opts.method || 'GET').toUpperCase();
  const parts = ['curl', '-sS', '-k', '-i', '--compressed', '-X', method];
  if (follow) parts.push('-L');
  for (const [k, v] of Object.entries(opts.headers || {})) {
    if (v === undefined || v === null) continue;
    parts.push('-H', quoteArg(`${k}: ${v}`));
  }
  if (opts.body !== undefined) parts.push('--data-raw', quoteArg(opts.body));
  parts.push(quoteArg(url));
  return parts.join(' ');
}

function redactCookieHeaderValue(value: string): string {
  return value
    .split(';')
    .map((part) => {
      const t = part.trim();
      const eq = t.indexOf('=');
      if (eq === -1) return t;
      return `${t.slice(0, eq)}=***`;
    })
    .filter(Boolean)
    .join('; ');
}

function redactSetCookie(line: string): string {
  const parts = line.split(';');
  const first = parts[0] || '';
  const eq = first.indexOf('=');
  const name = (eq >= 0 ? first.slice(0, eq) : first).trim();
  const rest = parts.slice(1).map((p) => p.trim()).filter(Boolean);
  return [`${name}=***`, ...rest].join('; ');
}

function redactHeaderMap(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lower = k.toLowerCase();
    if (lower === 'set-cookie') out[k] = redactSetCookie(String(v));
    else if (lower === 'cookie') out[k] = redactCookieHeaderValue(String(v));
    else if (lower === 'authorization' || lower === 'x-api-key' || lower === 'proxy-authorization') out[k] = '***';
    else out[k] = String(v);
  }
  return out;
}

function redactRawHeaders(lines: { name: string; value: string }[]): string {
  return lines
    .map(({ name, value }) => {
      const lower = name.toLowerCase();
      if (lower === 'set-cookie') return `${name}: ${redactSetCookie(value)}`;
      if (lower === 'cookie') return `${name}: ${redactCookieHeaderValue(value)}`;
      if (lower === 'authorization' || lower === 'x-api-key' || lower === 'proxy-authorization') return `${name}: ***`;
      return `${name}: ${value}`;
    })
    .join('\r\n');
}

function jsStr(s: string): string {
  return JSON.stringify(String(s)).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export class BrowserCollector {
  private browser: Browser;
  private context: BrowserContext;
  private scope?: ScopeConfig;
  private userAgent: string;
  private log: (type: 'info' | 'error', msg: string) => void;
  private executablePath: string;
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;
  private pocServer?: http.Server;
  private pocPort = 0;
  private pocWaiters = new Map<string, (result: PocResultPayload | null) => void>();
  private sessionCache = new Map<string, SessionRequirementResult>();
  loggedIn = false;
  loginAttempted = false;
  authNote = '';
  sessionCookieNames: string[] = [];
  seededCookieNames: string[] = [];

  private constructor(browser: Browser, context: BrowserContext, executablePath: string, opts: BrowserCollectorOptions) {
    this.browser = browser;
    this.context = context;
    this.executablePath = executablePath;
    this.scope = opts.scope;
    this.userAgent = opts.userAgent || DEFAULT_UA;
    this.log = opts.log || (() => {});
  }

  static async create(opts: BrowserCollectorOptions = {}): Promise<BrowserCollector | null> {
    const executablePath = findChromium();
    if (!executablePath) return null;
    try {
      const pw = await import('playwright-core');
      const mod = pw as unknown as {
        chromium?: typeof import('playwright-core').chromium;
        default?: { chromium?: typeof import('playwright-core').chromium };
      };
      const chromium = mod.chromium || mod.default?.chromium;
      if (!chromium) return null;
      const browser = await chromium.launch({
        executablePath,
        headless: true,
        args: CHROMIUM_ARGS,
        timeout: 25_000,
      });
      const ctxOpts: BrowserContextOptions = {
        ignoreHTTPSErrors: true,
        userAgent: opts.userAgent || DEFAULT_UA,
        viewport: { width: 1280, height: 800 },
        locale: 'en-US',
      };
      if (opts.proxyUrl) {
        try {
          const u = new URL(opts.proxyUrl);
          ctxOpts.proxy = {
            server: `${u.protocol}//${u.host}`,
            username: u.username ? decodeURIComponent(u.username) : undefined,
            password: u.password ? decodeURIComponent(u.password) : undefined,
          };
        } catch {
          /* ignore bad proxy URL */
        }
      }
      const context = await browser.newContext(ctxOpts);
      const collector = new BrowserCollector(browser, context, executablePath, opts);
      collector.log('info', `Browser collector ready — headless Chromium (${executablePath.split('/').slice(-1)[0]}), persistent cookie jar per audit`);
      return collector;
    } catch (err) {
      opts.log?.('info', `Browser collector unavailable (${err instanceof Error ? err.message : String(err)}) — falling back to the HTTP client (supporting evidence only)`);
      return null;
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private inScope(url: string): boolean {
    if (!this.scope) return true;
    const host = hostOf(url);
    return Boolean(host && isHostInScope(host, this.scope));
  }

  private errorSample(url: string, opts: BrowserCaptureOptions, error: string, started: number): EvidenceSample {
    const follow = Boolean(opts.follow);
    const mode = opts.mode || 'request';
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
      collector: 'browser',
      responseSource: 'edge-challenge',
      responseReasons: [error],
      request: {
        method: (opts.method || 'GET').toUpperCase(),
        url,
        headers: redactHeaderMap(opts.headers || {}),
        body: opts.body,
      },
      mode,
      ms: Date.now() - started,
      cmd: synthCurl(url, opts, follow),
      error,
    };
  }

  async capture(url: string, opts: BrowserCaptureOptions = {}): Promise<EvidenceSample> {
    const started = Date.now();
    if (this.closed) return this.errorSample(url, opts, 'Browser collector is closed', started);
    if (!this.inScope(url)) return this.errorSample(url, opts, 'Out of scope — request skipped', started);
    const method = (opts.method || 'GET').toUpperCase();
    const timeoutSec = Math.max(3, Math.min(60, opts.timeoutSec ?? 15));
    const mode = opts.mode || 'request';
    if (mode === 'navigate' && method === 'GET' && opts.body === undefined && !opts.headers) {
      return this.enqueue(() => this.captureNavigate(url, opts, timeoutSec, started));
    }
    return this.enqueue(() => this.captureRequest(url, opts, method, timeoutSec, started));
  }

  private async captureNavigate(url: string, opts: BrowserCaptureOptions, timeoutSec: number, started: number): Promise<EvidenceSample> {
    let page: Page | null = null;
    try {
      page = await this.context.newPage();
      let resp;
      try {
        resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutSec * 1000 });
      } catch (err) {
        return this.errorSample(url, { ...opts, mode: 'navigate' }, `Navigation failed: ${err instanceof Error ? err.message : String(err)}`, started);
      }
      if (!resp) return this.errorSample(url, { ...opts, mode: 'navigate' }, 'Navigation returned no HTTP response', started);
      await page.waitForLoadState('load', { timeout: 3000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});

      const status = resp.status();
      let headersArr: { name: string; value: string }[] = [];
      try {
        headersArr = await resp.headersArray();
      } catch {
        headersArr = [];
      }
      const headers: Record<string, string> = {};
      const setCookies: string[] = [];
      for (const { name, value } of headersArr) {
        const k = name.toLowerCase();
        if (k === 'set-cookie') {
          const redacted = redactSetCookie(value);
          setCookies.push(redacted);
          headers[k] = headers[k] ? `${headers[k]}, ${redacted}` : redacted;
        } else {
          headers[k] = headers[k] ? `${headers[k]}, ${value}` : value;
        }
      }
      const rawHeaders = redactRawHeaders(headersArr);
      const body = await page.content();
      const finalUrl = page.url() || url;
      let reqHeaders: Record<string, string> = {};
      try {
        reqHeaders = redactHeaderMap(await resp.request().allHeaders());
      } catch {
        reqHeaders = {};
      }
      const request: CapturedRequest = {
        method: 'GET',
        url,
        headers: reqHeaders,
      };
      const classification = classifyResponse({ status, headers, body }, { expectAppPage: opts.expectedAppPage ?? true });
      return {
        url,
        finalUrl,
        status,
        headers,
        setCookies,
        rawHeaders,
        body,
        bodyLength: byteLength(body),
        bodySha256: sha256Hex(body),
        bodyExcerpt: body.slice(0, 500),
        domMarker: extractDomMarker(body, hostOf(finalUrl)),
        collector: 'browser',
        responseSource: classification.source,
        responseReasons: classification.reasons,
        request,
        mode: 'navigate',
        ms: Date.now() - started,
        cmd: synthCurl(url, { ...opts, mode: 'navigate' }, true),
      };
    } catch (err) {
      return this.errorSample(url, { ...opts, mode: 'navigate' }, `Browser capture failed: ${err instanceof Error ? err.message : String(err)}`, started);
    } finally {
      if (page) await page.close().catch(() => {});
    }
  }

  private async captureRequest(
    url: string,
    opts: BrowserCaptureOptions,
    method: string,
    timeoutSec: number,
    started: number
  ): Promise<EvidenceSample> {
    try {
      const headers: Record<string, string> = { ...(opts.headers || {}) };
      const fetchOpts: Parameters<BrowserContext['request']['fetch']>[1] = {
        method,
        headers,
        timeout: timeoutSec * 1000,
        failOnStatusCode: false,
        maxRedirects: opts.follow ? 10 : 0,
      };
      if (opts.body !== undefined) fetchOpts.data = opts.body;
      const resp = await this.context.request.fetch(url, fetchOpts);
      const status = resp.status();
      let headersArr: { name: string; value: string }[] = [];
      try {
        headersArr = await resp.headersArray();
      } catch {
        headersArr = [];
      }
      const resHeaders: Record<string, string> = {};
      const setCookies: string[] = [];
      for (const { name, value } of headersArr) {
        const k = name.toLowerCase();
        if (k === 'set-cookie') {
          const redacted = redactSetCookie(value);
          setCookies.push(redacted);
          resHeaders[k] = resHeaders[k] ? `${resHeaders[k]}, ${redacted}` : redacted;
        } else {
          resHeaders[k] = resHeaders[k] ? `${resHeaders[k]}, ${value}` : value;
        }
      }
      let body = '';
      try {
        const buf = await resp.body();
        body = buf.toString('utf8');
        if (body.length > 400_000) body = body.slice(0, 400_000) + '\n…(truncated)';
      } catch {
        body = '';
      }
      const finalUrl = resp.url() || url;
      const sentHeaders: Record<string, string> = { ...headers };
      if (!Object.keys(sentHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
        sentHeaders['User-Agent'] = this.userAgent;
      }
      const cookieNames = await this.context
        .cookies(url)
        .then((cs) => cs.map((c) => c.name).join('; '))
        .catch(() => '');
      const ct = (resHeaders['content-type'] || '').toLowerCase();
      const isHtml = ct.includes('html') || (!ct && /^\s*</.test(body));
      const classification = classifyResponse(
        { status, headers: resHeaders, body },
        { expectAppPage: opts.expectedAppPage ?? isHtml }
      );
      return {
        url,
        finalUrl,
        status,
        headers: resHeaders,
        setCookies,
        rawHeaders: redactRawHeaders(headersArr),
        body,
        bodyLength: byteLength(body),
        bodySha256: sha256Hex(body),
        bodyExcerpt: body.slice(0, 500),
        domMarker: isHtml ? extractDomMarker(body, hostOf(finalUrl)) : null,
        collector: 'browser',
        responseSource: classification.source,
        responseReasons: classification.reasons,
        request: {
          method,
          url,
          headers: redactHeaderMap(sentHeaders),
          cookies: cookieNames ? cookieNames.split('; ').map((n) => `${n}=***`).join('; ') : undefined,
          body: opts.body,
        },
        mode: 'request',
        ms: Date.now() - started,
        cmd: synthCurl(url, { ...opts, method, headers }, Boolean(opts.follow)),
      };
    } catch (err) {
      return this.errorSample(url, { ...opts, method }, `Browser request failed: ${err instanceof Error ? err.message : String(err)}`, started);
    }
  }

  // ---- cookies / auth / session probe ----

  async cookiesFor(url: string): Promise<CorsCookieInfo[]> {
    try {
      const cookies = await this.context.cookies(url);
      return cookies.map((c) => ({
        name: c.name,
        sameSite: c.sameSite ? String(c.sameSite) : null,
        secure: Boolean(c.secure),
        confirmedSession: this.sessionCookieNames.includes(c.name),
      }));
    } catch {
      return [];
    }
  }

  /**
   * Navigates to the page in the real browser and returns only the NAMES of cookies visible to
   * JavaScript via document.cookie (proves whether a non-HttpOnly cookie is actually readable).
   */
  async getJsVisibleCookieNames(url: string): Promise<{ ok: boolean; names: string[]; note: string }> {
    if (this.closed) return { ok: false, names: [], note: 'Browser collector is closed' };
    if (!this.inScope(url)) return { ok: false, names: [], note: 'URL is outside the audit scope' };
    return this.enqueue(async () => {
      let page: Page | null = null;
      try {
        page = await this.context.newPage();
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
        await page.waitForLoadState('load', { timeout: 2500 }).catch(() => {});
        const raw = (await page.evaluate('document.cookie')) as string;
        const names = String(raw || '')
          .split(';')
          .map((s) => s.trim().split('=')[0])
          .filter(Boolean);
        return {
          ok: true,
          names,
          note: names.length ? `document.cookie exposes: ${names.slice(0, 12).join(', ')}` : 'document.cookie is empty — no JS-readable cookies',
        };
      } catch (err) {
        return { ok: false, names: [], note: `Could not evaluate document.cookie: ${err instanceof Error ? err.message : String(err)}` };
      } finally {
        if (page) await page.close().catch(() => {});
      }
    });
  }

  async seedAuth(auth: AuthConfig | undefined, targetUrl: string): Promise<AuthSeedResult> {
    const result: AuthSeedResult = { attempted: false, loggedIn: false, sessionCookieNames: [], note: '' };
    if (!auth) return result;
    try {
      if (auth.headers && Object.keys(auth.headers).length) {
        await this.enqueue(() => this.context.setExtraHTTPHeaders(auth.headers || {}));
        result.note = 'auth headers applied to the browser context';
      }
      if (auth.cookie) {
        const pairs = auth.cookie
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((part) => {
            const eq = part.indexOf('=');
            if (eq <= 0) return null;
            return { name: part.slice(0, eq).trim(), value: part.slice(eq + 1).trim() };
          })
          .filter((x): x is { name: string; value: string } => Boolean(x));
        if (pairs.length) {
          await this.enqueue(() =>
            this.context.addCookies(
              pairs.map((p) => ({
                name: p.name,
                value: p.value,
                url: targetUrl,
              }))
            )
          );
          this.seededCookieNames = pairs.map((p) => p.name);
          result.sessionCookieNames = [...this.seededCookieNames];
          result.note = `${result.note ? `${result.note}; ` : ''}auth cookie seeded (${this.seededCookieNames.join(', ')})`;
        }
      }
      if (auth.loginUrl && auth.username && auth.password) {
        result.attempted = true;
        this.loginAttempted = true;
        const login = await this.enqueue(() => this.loginWithBrowser(auth.loginUrl!, auth.username!, auth.password!));
        result.loggedIn = login.loggedIn;
        result.sessionCookieNames = login.sessionCookieNames;
        result.note = [result.note, login.note].filter(Boolean).join('; ');
        this.loggedIn = login.loggedIn;
        this.sessionCookieNames = login.sessionCookieNames;
      }
    } catch (err) {
      result.note = `auth seed failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    this.authNote = result.note;
    if (result.sessionCookieNames.length && !this.sessionCookieNames.length) {
      this.sessionCookieNames = result.sessionCookieNames;
    }
    return result;
  }

  private async loginWithBrowser(loginUrl: string, username: string, password: string): Promise<{ loggedIn: boolean; sessionCookieNames: string[]; note: string }> {
    const snapshot = async () => {
      const cookies = await this.context.cookies().catch(() => []);
      const map = new Map<string, string>();
      for (const c of cookies) map.set(c.name, c.value);
      return map;
    };
    const before = await snapshot();
    let page: Page | null = null;
    try {
      page = await this.context.newPage();
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
      const pass = page.locator('input[type="password"]').first();
      await pass.waitFor({ state: 'visible', timeout: 5000 });
      await pass.fill(password, { timeout: 5000 }).catch(() => {});
      const userSelectors = [
        'input[type="email"]',
        'input[name*="user" i]',
        'input[name*="email" i]',
        'input[name*="login" i]',
        'input[id*="user" i]',
        'input[id*="email" i]',
        'input[autocomplete="username"]',
        'input[type="text"]',
      ];
      let filled = false;
      for (const sel of userSelectors) {
        const loc = page.locator(sel).first();
        if ((await loc.count().catch(() => 0)) > 0 && (await loc.isVisible().catch(() => false))) {
          await loc.fill(username, { timeout: 4000 }).catch(() => {});
          filled = true;
          break;
        }
      }
      if (!filled) {
        await page.locator('input:not([type="hidden"])').first().fill(username, { timeout: 4000 }).catch(() => {});
      }
      const submit = page.locator('button[type="submit"], input[type="submit"], button:has-text("Sign in"), button:has-text("Log in"), button:has-text("Login")').first();
      if ((await submit.count().catch(() => 0)) > 0) {
        await submit.click({ timeout: 5000 }).catch(() => {});
      } else {
        await pass.press('Enter').catch(() => {});
      }
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 800));
      const after = await snapshot();
      const newOrChanged: string[] = [];
      for (const [name, value] of after) {
        if (!before.has(name) || before.get(name) !== value) newOrChanged.push(name);
      }
      const finalUrl = page.url();
      const pwVisible = await page.locator('input[type="password"]').first().isVisible().catch(() => false);
      const urlChanged = finalUrl.split('?')[0] !== loginUrl.split('?')[0];
      const loggedIn = newOrChanged.length > 0 || (urlChanged && !pwVisible);
      return {
        loggedIn,
        sessionCookieNames: newOrChanged,
        note: loggedIn
          ? `browser login succeeded (${newOrChanged.length ? `new/changed cookies: ${newOrChanged.join(', ')}` : 'left the login page'})`
          : 'browser login did not produce a session (still on the login form)',
      };
    } catch (err) {
      return { loggedIn: false, sessionCookieNames: [], note: `browser login failed: ${err instanceof Error ? err.message : String(err)}` };
    } finally {
      if (page) await page.close().catch(() => {});
    }
  }

  async checkSessionRequirement(url: string): Promise<SessionRequirementResult> {
    const cached = this.sessionCache.get(url);
    if (cached) return cached;
    const result = await this.enqueue(async () => {
      const fetchOne = async (ctx: BrowserContext): Promise<{ status: number; headers: Record<string, string>; body: string; source: 'app' | 'edge-challenge' }> => {
        try {
          const r = await ctx.request.get(url, { maxRedirects: 0, timeout: 15_000, failOnStatusCode: false });
          let headersArr: { name: string; value: string }[] = [];
          try {
            headersArr = await r.headersArray();
          } catch {
            headersArr = [];
          }
          const headers: Record<string, string> = {};
          for (const { name, value } of headersArr) {
            const k = name.toLowerCase();
            headers[k] = headers[k] ? `${headers[k]}, ${value}` : value;
          }
          const body = await r.body().then((b) => b.toString('utf8')).catch(() => '');
          const classification = classifyResponse({ status: r.status(), headers, body }, { expectAppPage: (headers['content-type'] || '').includes('html') });
          return { status: r.status(), headers, body, source: classification.source };
        } catch {
          return { status: 0, headers: {}, body: '', source: 'edge-challenge' as const };
        }
      };
      const withRes = await fetchOne(this.context);
      let fresh: BrowserContext | null = null;
      try {
        fresh = await this.browser.newContext({ ignoreHTTPSErrors: true, userAgent: this.userAgent });
        const withoutRes = await fetchOne(fresh);
        const ct = (withRes.headers['content-type'] || '').toLowerCase();
        const isJson = ct.includes('json') && withRes.body.trim().length > 1;
        const isHtml = (ct.includes('html') || ct.includes('xhtml')) && withRes.body.length > 200;
        const body: AuthenticatedBodyInfo | null =
          withRes.status >= 200 && withRes.status < 300 && withRes.source === 'app' && (isJson || isHtml)
            ? { contentType: ct || 'unknown', bodyLength: byteLength(withRes.body), isAppData: true, excerpt: withRes.body.slice(0, 500) }
            : null;
        return {
          probe: {
            withStatus: withRes.status,
            withoutStatus: withoutRes.status,
            withResponseSource: withRes.source,
            withoutResponseSource: withoutRes.source,
          },
          body,
        };
      } finally {
        if (fresh) await fresh.close().catch(() => {});
      }
    });
    this.sessionCache.set(url, result);
    return result;
  }

  // ---- CORS PoC from a throwaway localhost origin ----

  private handlePocRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    try {
      const u = new URL(req.url || '/', `http://127.0.0.1:${this.pocPort}`);
      if (req.method === 'POST' && u.pathname === '/poc-result') {
        const id = u.searchParams.get('id') || '';
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
          if (body.length > 64_000) req.destroy();
        });
        req.on('end', () => {
          res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
          res.end();
          let parsed: PocResultPayload | null = null;
          try {
            parsed = JSON.parse(body || 'null') as PocResultPayload;
          } catch {
            parsed = null;
          }
          const waiter = this.pocWaiters.get(id);
          if (waiter) {
            this.pocWaiters.delete(id);
            waiter(parsed);
          }
        });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/cors') {
        const target = u.searchParams.get('target') || '';
        const variant = u.searchParams.get('variant') === 'null' ? 'null' : 'origin';
        const id = u.searchParams.get('id') || '';
        const html = buildCorsPocHtml(target, id, variant);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('error');
    }
  }

  async ensurePocOrigin(): Promise<string> {
    if (!this.pocServer) {
      await new Promise<void>((resolve, reject) => {
        const server = http.createServer((req, res) => this.handlePocRequest(req, res));
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          this.pocServer = server;
          const addr = server.address();
          this.pocPort = typeof addr === 'object' && addr ? addr.port : 0;
          resolve();
        });
      });
    }
    return `http://127.0.0.1:${this.pocPort}`;
  }

  private waitPocResult(id: string, timeoutMs: number): Promise<PocResultPayload | null> {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        this.pocWaiters.delete(id);
        resolve(null);
      }, timeoutMs);
      this.pocWaiters.set(id, (payload) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  /**
   * Runs the CORS PoC from a real different origin (local throwaway server) with
   * fetch(url, {credentials:'include'}) and records whether the response body was readable.
   */
  async runCorsPoc(opts: {
    targetUrl: string;
    variant: 'origin' | 'null';
    runs?: number;
    expectedStatus?: number;
    expectedBodyStart?: string;
  }): Promise<CorsPocResult> {
    const runs = Math.max(1, Math.min(3, opts.runs ?? 2));
    const origin = await this.ensurePocOrigin();
    const results: { readable: boolean; status: number; text: string; error: string }[] = [];
    const consoleLines: string[] = [];
    let pageLoadErrors = 0;
    for (let i = 0; i < runs; i++) {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const url = `${origin}/cors?target=${encodeURIComponent(opts.targetUrl)}&variant=${opts.variant}&id=${encodeURIComponent(id)}`;
      const waiter = this.waitPocResult(id, 9000);
      const run = await this.enqueue(async () => {
        let page: Page | null = null;
        try {
          page = await this.context.newPage();
          page.on('console', (msg) => {
            if (consoleLines.length < 20) consoleLines.push(`[console] ${msg.text().slice(0, 240)}`);
          });
          page.on('pageerror', (err) => {
            if (consoleLines.length < 20) consoleLines.push(`[pageerror] ${String(err).slice(0, 240)}`);
          });
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
          const payload = await waiter;
          return payload;
        } catch (err) {
          pageLoadErrors++;
          if (consoleLines.length < 20) consoleLines.push(`[poc] ${err instanceof Error ? err.message : String(err)}`);
          return null;
        } finally {
          if (page) await page.close().catch(() => {});
        }
      });
      if (run) {
        const payload = run as PocResultPayload;
        results.push({
          readable: Boolean(payload.readable),
          status: Number(payload.status || 0),
          text: String(payload.text || ''),
          error: String(payload.error || ''),
        });
      } else {
        results.push({ readable: false, status: 0, text: '', error: 'PoC page did not return a result' });
      }
    }
    const expectedNorm = normalizeForCompare(opts.expectedBodyStart || '');
    const matching = results.filter((r) => {
      if (!r.readable) return false;
      if (opts.expectedStatus && r.status !== opts.expectedStatus) return false;
      if (expectedNorm) {
        const t = normalizeForCompare(r.text);
        if (t && expectedNorm.slice(0, 80).includes(t.slice(0, 80))) return true;
        if (t && t.includes(expectedNorm.slice(0, 60))) return true;
        return false;
      }
      return true;
    });
    const first = results[0] || { readable: false, status: 0, text: '', error: '' };
    const reproductions = matching.length;
    let error = '';
    if (reproductions === 0) {
      if (pageLoadErrors >= runs) error = 'PoC page failed to load';
      else if (first.error) error = first.error;
      else if (first.readable && opts.expectedStatus && first.status !== opts.expectedStatus) {
        error = `PoC read HTTP ${first.status}, expected authenticated HTTP ${opts.expectedStatus}`;
      } else if (first.readable && expectedNorm) {
        error = 'PoC read a response but it did not match the authenticated body (session cookie likely not sent)';
      } else error = 'PoC fetch was blocked or returned no readable body';
    }
    return {
      ran: true,
      origin,
      readable: reproductions >= 1,
      status: first.status || undefined,
      bodyExcerpt: (matching[0]?.text || first.text || '').slice(0, 400),
      reproductions,
      console: consoleLines.join('\n').slice(0, 1500),
      error: error || undefined,
      matchedAuthenticatedBody: reproductions >= 1,
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const [, resolve] of this.pocWaiters) resolve(null);
    this.pocWaiters.clear();
    if (this.pocServer) {
      await new Promise<void>((resolve) => this.pocServer!.close(() => resolve()));
      this.pocServer = undefined;
    }
    await this.context.close().catch(() => {});
    await this.browser.close().catch(() => {});
  }
}

interface PocResultPayload {
  readable?: boolean;
  status?: number;
  text?: string;
  error?: string;
}

function normalizeForCompare(s: string): string {
  return String(s || '').replace(/\s+/g, '').replace(/"/g, '').slice(0, 500);
}

function buildCorsPocHtml(target: string, id: string, variant: 'origin' | 'null'): string {
  if (variant === 'null') {
    return `<!doctype html><html><head><meta charset="utf-8"><title>BugMantri CORS PoC (null origin)</title></head><body>
<script>
(async function () {
  var id = ${jsStr(id)};
  var target = ${jsStr(target)};
  window.addEventListener('message', async function (ev) {
    if (!ev.data || ev.data.__bmPoc !== id) return;
    try {
      await fetch('/poc-result?id=' + encodeURIComponent(id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ev.data.out)
      });
    } catch (e) {}
  });
  var iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts'); // no allow-same-origin => opaque origin sends Origin: null
  var inner = '<!doctype html><html><body><scr' + 'ipt>(async function(){' +
    'var out={readable:false,status:0,text:"",error:""};' +
    'try{var r=await fetch(' + ${jsStr(JSON.stringify(target))} + ',{credentials:"include",mode:"cors"});' +
    'out.status=r.status;var t=await r.text();out.text=t.slice(0,500);out.readable=true;}' +
    'catch(e){out.error=String(e&&e.message?e.message:e);}' +
    'parent.postMessage({__bmPoc:' + ${jsStr(JSON.stringify(id))} + ',out:out},"*");})();<' + '/scr' + 'ipt></body></html>';
  iframe.srcdoc = inner;
  document.body.appendChild(iframe);
})();
</script></body></html>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>BugMantri CORS PoC</title></head><body>
<script>
(async function () {
  var id = ${jsStr(id)};
  var target = ${jsStr(target)};
  var out = { readable: false, status: 0, text: '', error: '' };
  try {
    var res = await fetch(target, { credentials: 'include', mode: 'cors' });
    out.status = res.status;
    var text = await res.text();
    out.text = text.slice(0, 500);
    out.readable = true;
  } catch (e) {
    out.error = String(e && e.message ? e.message : e);
  }
  try {
    await fetch('/poc-result?id=' + encodeURIComponent(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(out)
    });
  } catch (e) {}
})();
</script></body></html>`;
}
