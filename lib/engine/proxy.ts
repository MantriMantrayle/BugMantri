// Proxy pool with rotation and automatic failover when an IP gets blocked
// (Cloudflare challenge / 403 / 429 / 503) or a proxy stops responding.

export interface ProxyStat {
  proxy: string;
  requests: number;
  blocks: number;
  blockedUntil: number;
  lastUsedAt: number;
}

export function maskProxy(proxy: string): string {
  try {
    const u = new URL(proxy);
    if (u.username || u.password) {
      u.username = u.username ? '***' : '';
      u.password = '';
    }
    return u.toString().replace(/\/$/, '');
  } catch {
    return proxy;
  }
}

export function parseProxyList(input: string | string[]): string[] {
  const arr = Array.isArray(input) ? input : String(input || '').split(/[\n,;]+/);
  const out = new Set<string>();
  for (const raw of arr) {
    let p = String(raw || '').trim();
    if (!p || p.startsWith('#')) continue;
    p = p.split(/\s+/)[0]; // allow "url notes…" lines
    if (!/^[a-z0-9]+:\/\//i.test(p)) p = `http://${p}`;
    if (!/^(https?|socks[45]h?):\/\//i.test(p)) continue;
    out.add(p);
  }
  return [...out];
}

/** Detects responses that typically mean "this IP was blocked / challenged" so another IP can be tried. */
export function isBlockedResponse(status: number, headers: Record<string, string>, body: string): string | null {
  if (!status) return null;
  const server = (headers['server'] || '').toLowerCase();
  const cfMitigated = (headers['cf-mitigated'] || '').toLowerCase();
  const b = (body || '').slice(0, 30000).toLowerCase();
  const cfBody =
    b.includes('just a moment') ||
    b.includes('cf-chl') ||
    b.includes('attention required! | cloudflare') ||
    b.includes('enable javascript and cookies to continue') ||
    b.includes('checking your browser before accessing') ||
    b.includes('ray id:</span>');

  if (status === 403 || status === 429 || status === 503) {
    if (cfMitigated.includes('challenge') || (server.includes('cloudflare') && (cfBody || headers['cf-ray'] || status !== 403))) {
      if (status === 429) return 'rate limited (429, Cloudflare)';
      return 'Cloudflare block';
    }
    if (cfBody) return 'Cloudflare challenge';
    if (status === 429) return 'rate limited (429)';
    if (status === 403 && (b.includes('access denied') || b.includes('request blocked') || b.includes('forbidden by'))) {
      return 'access denied (403)';
    }
  }
  return null;
}

export class ProxyRotator {
  private stats: ProxyStat[];
  private cursor = 0;
  private cooldownMs: number;
  private log?: (type: 'info' | 'error', msg: string) => void;

  constructor(proxies: string[], cooldownSec: number, log?: (type: 'info' | 'error', msg: string) => void) {
    this.cooldownMs = Math.max(10, cooldownSec || 120) * 1000;
    this.log = log;
    this.stats = parseProxyList(proxies).map((p) => ({
      proxy: p,
      requests: 0,
      blocks: 0,
      blockedUntil: 0,
      lastUsedAt: 0,
    }));
  }

  get size(): number {
    return this.stats.length;
  }

  snapshot(): ProxyStat[] {
    return this.stats.map((s) => ({ ...s }));
  }

  pick(exclude?: string[]): string | null {
    if (this.stats.length === 0) return null;
    const now = Date.now();
    const n = this.stats.length;
    // round-robin over healthy (non-blocked) proxies
    for (let i = 0; i < n; i++) {
      const s = this.stats[(this.cursor + i) % n];
      if (exclude && exclude.includes(s.proxy)) continue;
      if (s.blockedUntil <= now) {
        this.cursor = (this.cursor + i + 1) % n;
        return s.proxy;
      }
    }
    // everything is cooling down: pick the one whose cooldown expires soonest
    const candidates = this.stats.filter((s) => !exclude || !exclude.includes(s.proxy));
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.blockedUntil - b.blockedUntil);
    return candidates[0].proxy;
  }

  reportOk(proxy: string) {
    const s = this.stats.find((x) => x.proxy === proxy);
    if (s) {
      s.requests++;
      s.lastUsedAt = Date.now();
    }
  }

  reportBlocked(proxy: string, reason: string) {
    const s = this.stats.find((x) => x.proxy === proxy);
    if (!s) return;
    s.blocks++;
    s.blockedUntil = Date.now() + this.cooldownMs;
    s.lastUsedAt = Date.now();
    const next = this.stats
      .filter((x) => x.proxy !== proxy)
      .sort((a, b) => a.blockedUntil - b.blockedUntil)[0];
    this.log?.('info', `IP blocked via ${maskProxy(proxy)} (${reason}) — switching to ${next ? maskProxy(next.proxy) : 'the next proxy'}`);
  }

  reportError(proxy: string) {
    const s = this.stats.find((x) => x.proxy === proxy);
    if (!s) return;
    s.blocks++;
    s.blockedUntil = Date.now() + Math.min(this.cooldownMs, 45_000);
    s.lastUsedAt = Date.now();
    this.log?.('info', `Proxy ${maskProxy(proxy)} failed — rotating to another proxy`);
  }

  summary(): string {
    const now = Date.now();
    const blocked = this.stats.filter((s) => s.blockedUntil > now).length;
    const used = this.stats.filter((s) => s.requests > 0).length;
    const blocks = this.stats.reduce((n, s) => n + s.blocks, 0);
    return `${this.stats.length} proxies · ${used} used · ${blocks} block/failure event${blocks === 1 ? '' : 's'} · ${blocked} cooling down`;
  }
}
