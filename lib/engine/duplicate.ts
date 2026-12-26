import * as store from '../store';
import type { Audit, DuplicateMatch, DuplicateResult, Finding } from '../types';
import { CATEGORY_LABELS } from '../types';
import { hostOf } from '../helpers';

function decodeDdgLink(href: string): string {
  try {
    let h = href;
    if (h.startsWith('//')) h = 'https:' + h;
    const u = new URL(h);
    const target = u.searchParams.get('uddg');
    if (target) return decodeURIComponent(target);
    return h;
  } catch {
    return href;
  }
}

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').trim();
}

async function webSearch(query: string): Promise<{ ok: boolean; matches: DuplicateMatch[] }> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return { ok: false, matches: [] };
    const html = await res.text();
    const matches: DuplicateMatch[] = [];
    const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    const seen = new Set<string>();
    while ((m = re.exec(html)) && matches.length < 5) {
      const link = decodeDdgLink(m[1].replace(/&amp;/g, '&'));
      const title = stripTags(m[2]);
      if (!title || seen.has(link)) continue;
      seen.add(link);
      matches.push({ title: title.slice(0, 140), url: link });
    }
    return { ok: true, matches };
  } catch {
    return { ok: false, matches: [] };
  }
}

/**
 * Checks whether this finding was likely reported before:
 *  - locally, against findings from previous audits in this workspace
 *  - publicly, via a DuckDuckGo query (disclosed HackerOne reports, blog posts, advisories)
 */
export async function checkDuplicate(finding: Finding, audit: Audit): Promise<DuplicateResult> {
  const checkedAt = new Date().toISOString();
  const label = CATEGORY_LABELS[finding.category] || finding.category;
  const host = hostOf(finding.url || finding.asset || audit.targetUrl);
  let path = '';
  try {
    path = new URL(finding.url || finding.asset || audit.targetUrl).pathname;
  } catch {
    path = '';
  }

  const allFindings = await store.all<Finding>('findings');
  const localMatch = allFindings.find(
    (f) =>
      f.id !== finding.id &&
      f.auditId !== finding.auditId &&
      f.category === finding.category &&
      hostOf(f.url || f.asset) === host &&
      (path === '' || path === '/' || (f.url || '').includes(path))
  );

  const query =
    finding.category === 'chain' || finding.category === 'recon'
      ? ''
      : `"${label}" "${host}"${path && path !== '/' ? ` "${path}"` : ''} bug report`;

  let matches: DuplicateMatch[] = [];
  let searched = false;
  let note = '';
  let searchOk = false;

  if (query) {
    const result = await webSearch(query);
    searchOk = result.ok;
    matches = result.matches;
    searched = result.ok;
    if (!result.ok) note = 'Public search failed or was rate-limited (searched, but could not check) — verify manually.';
    else if (matches.length === 0) note = 'Public search returned no matches.';
    // Prefer known disclosure sources at the top
    matches.sort((a, b) => {
      const score = (u: string) => (/hackerone|bugcrowd|intigriti|github\.com\/advisories|nvd\.nist|cve\.org/i.test(u) ? 0 : 1);
      return score(a.url) - score(b.url);
    });
  } else {
    note = 'Duplicate search is only run for vulnerability findings.';
  }

  const status: 'searched' | 'match' | 'no-match' = localMatch || matches.length > 0 ? 'match' : query && searchOk ? 'no-match' : 'searched';

  return {
    checkedAt,
    query,
    searched,
    status,
    matches,
    local: localMatch
      ? { findingId: localMatch.id, auditId: localMatch.auditId, title: localMatch.title }
      : undefined,
    note,
  };
}
