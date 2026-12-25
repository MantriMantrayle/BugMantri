import type { ScopeConfig } from './types';

const DOMAIN_RE = /(?:\*\.)?(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,24}/g;
const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

export function extractHosts(text: string): string[] {
  const out = new Set<string>();
  const urls = text.match(/https?:\/\/[^\s),;"'<>]+/g) || [];
  for (const u of urls) {
    try {
      const h = new URL(u).hostname.toLowerCase();
      if (h) out.add(h);
    } catch {
      /* ignore */
    }
  }
  for (const m of text.match(DOMAIN_RE) || []) {
    const d = m.toLowerCase().replace(/^www\./, (s) => s); // keep www as written
    if (!/\.(js|css|png|jpg|jpeg|gif|svg|json|txt|html|pdf|md|php|asp|aspx|jsp|py|rb|go|sh)$/.test(d)) out.add(d);
  }
  for (const m of text.match(IP_RE) || []) out.add(m);
  return [...out];
}

const OUT_MARKERS = [
  /out[\s-]?of[\s-]?scope/i,
  /out of scope/i,
  /excluded/i,
  /not in scope/i,
  /do not test/i,
  /don't test/i,
  /无范围|范围外/,
];
const IN_MARKERS = [
  /in[\s-]?scope/i,
  /scope of work/i,
  /scope includes/i,
  /targets?/i,
  /assets?/i,
  /^scope\b/i,
];

/**
 * Heuristic parser for bug-bounty scope pastes: separates in-scope and out-of-scope
 * domains/URLs from free-form program text.
 */
export function parseScopeText(text: string): ScopeConfig {
  const inScope = new Set<string>();
  const outOfScope = new Set<string>();
  const lines = (text || '').split(/\r?\n/);
  let section: 'in' | 'out' | 'none' = 'none';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const isOut = OUT_MARKERS.some((r) => r.test(line));
    const isIn = !isOut && IN_MARKERS.some((r) => r.test(line));

    if (isOut) section = 'out';
    else if (isIn) section = 'in';

    const hosts = extractHosts(line);
    if (hosts.length === 0) continue;

    // A line with an explicit negation marker is out-of-scope even inside the in-scope section
    const negated = /(\bnot\b|\bexclude|\bexcept|\bwithout\b|out of scope|\-)/i.test(line) && !isOut && section === 'in' && /(not|exclude|except|without)/i.test(line);
    const target = isOut || section === 'out' || negated ? outOfScope : inScope;
    for (const h of hosts) target.add(h);
  }

  // Remove overlap: out-of-scope wins
  for (const h of outOfScope) inScope.delete(h);

  const notes = lines
    .filter((l) => /technolog|stack|login|credential|reward|bounty|program|api|endpoint|note|rule/i.test(l))
    .slice(0, 40)
    .join('\n');

  return { inScope: [...inScope], outOfScope: [...outOfScope], notes, source: 'auto' };
}

export function normalizeHost(input: string): string {
  let h = (input || '').trim().toLowerCase();
  h = h.replace(/^https?:\/\//, '');
  h = h.split('/')[0].split('?')[0].split('#')[0];
  h = h.replace(/:\d+$/, '');
  return h;
}

function hostMatchesPattern(host: string, patternRaw: string): boolean {
  const pattern = normalizeHost(patternRaw);
  if (!pattern) return false;
  if (pattern.startsWith('*.')) {
    const base = pattern.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }
  return host === pattern || host.endsWith(`.${pattern}`);
}

export function isHostInScope(host: string, scope: ScopeConfig): boolean {
  const h = normalizeHost(host);
  if (!h) return false;
  const outHit = scope.outOfScope.some((p) => hostMatchesPattern(h, p));
  if (outHit) return false;
  if (!scope.inScope || scope.inScope.length === 0) return true;
  return scope.inScope.some((p) => hostMatchesPattern(h, p));
}

export function filterInScope(urls: string[], scope: ScopeConfig): string[] {
  return urls.filter((u) => {
    try {
      return isHostInScope(new URL(u).hostname, scope);
    } catch {
      return false;
    }
  });
}

export function primaryDomain(host: string): string {
  const parts = normalizeHost(host).split('.');
  if (parts.length <= 2) return parts.join('.');
  return parts.slice(-2).join('.');
}
