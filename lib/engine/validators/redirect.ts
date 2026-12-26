// Open-redirect destination validator: a redirect only counts when the resolved destination host
// is the attacker host — not when "evil.example" merely appears in a query string or parameter.
// Also detects meta-refresh / JavaScript redirects whose parsed URL points at the attacker host.

export interface RedirectDestination {
  external: boolean;
  url?: string;
  host?: string;
}

export function parseExternalRedirect(raw: string | undefined | null, baseUrl: string, evilHost = 'evil.example'): RedirectDestination {
  const value = String(raw || '').trim();
  if (!value) return { external: false };
  try {
    const u = new URL(value, baseUrl);
    const host = u.hostname.toLowerCase();
    const evil = evilHost.toLowerCase();
    const external = host === evil || host.endsWith(`.${evil}`);
    return { external, url: u.toString(), host };
  } catch {
    return { external: false };
  }
}

export interface ClientRedirectHit {
  found: boolean;
  kind?: 'meta-refresh' | 'javascript';
  url?: string;
  host?: string;
  snippet?: string;
}

/** Finds a meta-refresh or JavaScript redirect whose parsed destination host is the attacker host. */
export function findClientRedirect(html: string, baseUrl: string, evilHost = 'evil.example'): ClientRedirectHit {
  const body = String(html || '');

  for (const m of body.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/http-equiv\s*=\s*["']?refresh["']?/i.test(tag)) continue;
    const content = (tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i) || []).slice(1).find((x) => x !== undefined) || '';
    const urlMatch = content.match(/url\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i);
    const rawUrl = urlMatch ? urlMatch[1] || urlMatch[2] || urlMatch[3] || '' : '';
    const dest = parseExternalRedirect(rawUrl, baseUrl, evilHost);
    if (dest.external) {
      return { found: true, kind: 'meta-refresh', url: dest.url, host: dest.host, snippet: tag.slice(0, 300) };
    }
  }

  const jsPatterns: RegExp[] = [
    /(?:window\.|document\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/gi,
    /location\.(?:replace|assign)\s*\(\s*["']([^"']+)["']\s*\)/gi,
  ];
  for (const re of jsPatterns) {
    for (const m of body.matchAll(re)) {
      const rawUrl = String(m[1] || '').trim();
      if (!rawUrl || rawUrl === '#' || /^javascript:/i.test(rawUrl)) continue;
      const dest = parseExternalRedirect(rawUrl, baseUrl, evilHost);
      if (dest.external) {
        const idx = Math.max(0, (m.index || 0) - 80);
        return {
          found: true,
          kind: 'javascript',
          url: dest.url,
          host: dest.host,
          snippet: body.slice(idx, (m.index || 0) + m[0].length + 80).replace(/\s+/g, ' ').slice(0, 300),
        };
      }
    }
  }
  return { found: false };
}

/** True when a redirect Location header resolves to the attacker host. */
export function isExternalLocation(location: string | undefined, baseUrl: string, evilHost = 'evil.example'): boolean {
  return parseExternalRedirect(location, baseUrl, evilHost).external;
}
