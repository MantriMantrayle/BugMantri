import type { CheckModule } from '../context';
import { snippetAround } from '../context';

const ID_PARAM_RE = /^(id|uid|user|userid|user_id|account|account_id|acct|order|order_id|invoice|invoice_id|doc|document|document_id|file|file_id|profile|profile_id|item|item_id|post|post_id|member|member_id|customer|customer_id|record|record_id|num|no)$/i;
const RECORD_RE = /"(?:id|user_?id|account_?id|email|name|username|phone|address|token|role|balance|order|invoice|profile)"\s*:/i;
const PII_RE = /"(?:email|phone|address|token|password|secret|ssn|role|balance|api_?key)"\s*:/i;

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname;
  } catch {
    return url;
  }
}

function swapId(value: string): string | null {
  if (/^\d+$/.test(value)) {
    const n = Number(value);
    return String(n + 1);
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    const last = parseInt(value.slice(-1), 16);
    const next = ((last + 1) % 16).toString(16);
    return value.slice(0, -1) + next;
  }
  return null;
}

export const accessModule: CheckModule = {
  id: 'access',
  name: 'Broken Object Access (unauth IDOR enumeration)',
  description: 'Walks object identifiers on discovered endpoints without a session and flags records that change when an ID is incremented.',
  run: async (ctx) => {
    const candidates: { url: string; paramName?: string; original: string; variant: string }[] = [];
    for (const url of ctx.discovered.urls) {
      if (candidates.length >= 6) break;
      try {
        const u = new URL(url);
        // query-parameter identifiers (e.g. /profile?id=12)
        for (const [name, value] of u.searchParams) {
          if (!ID_PARAM_RE.test(name)) continue;
          const next = swapId(value);
          if (!next) continue;
          const v = new URL(u.toString());
          v.searchParams.set(name, next);
          candidates.push({ url: u.toString(), paramName: name, original: value, variant: v.toString() });
          break;
        }
        if (candidates.length >= 6) break;
        // path segment identifiers (e.g. /api/users/12)
        const segs = u.pathname.split('/').filter(Boolean);
        const last = segs[segs.length - 1];
        if (last && /^\d{1,12}$/.test(last)) {
          const next = swapId(last);
          if (next) {
            const v = new URL(u.toString());
            const idx = v.pathname.lastIndexOf(`/${last}`);
            v.pathname = `${v.pathname.slice(0, idx)}/${next}`;
            candidates.push({ url: u.toString(), original: last, variant: v.toString() });
          }
        }
      } catch {
        /* ignore */
      }
    }
    if (candidates.length === 0) {
      ctx.log('info', 'Access control: no object identifiers discovered to test for unauthenticated enumeration');
      return;
    }

    let tested = 0;
    for (const c of candidates) {
      if (ctx.signal.aborted || tested >= 6) break;
      tested++;
      const orig = await ctx.http.request(c.url, { headers: { Accept: 'application/json, text/html;q=0.9, */*;q=0.8' } });
      if (orig.status !== 200 || !orig.body || orig.body.length < 30) continue;
      const resp = await ctx.http.request(c.variant, { headers: { Accept: 'application/json, text/html;q=0.9, */*;q=0.8' } });
      if (resp.status !== 200 || !resp.body || resp.body.length < 30) continue;
      if (orig.body.trim() === resp.body.trim()) continue;
      // Only flag endpoints that look like they return a record/object and are likely unauthenticated.
      const looksRecord = RECORD_RE.test(resp.body) || /application\/json/i.test(resp.headers['content-type'] || '');
      if (!looksRecord) continue;
      const similarStructure = Math.abs(resp.body.length - orig.body.length) / Math.max(resp.body.length, orig.body.length) < 0.85;
      if (!similarStructure) continue;
      const pii = PII_RE.test(resp.body) || PII_RE.test(orig.body);
      const derivedFrom = ctx.scope?.inScope?.length ? 'without cookies' : 'unauthenticated';
      await ctx.addFinding({
        title: `Possible unauthenticated IDOR — enumerable object at ${pathOf(c.url)}${c.paramName ? ` (${c.paramName})` : ''}`,
        severity: pii ? 'high' : 'medium',
        cvss: pii ? 7.5 : 5.3,
        cvssVector: pii ? 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N' : 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N',
        category: 'idor',
        technique: 'access',
        asset: ctx.targetUrl,
        url: c.url,
        description: `Requesting ${c.url} ${derivedFrom} returned a structured object, and incrementing the identifier (${c.original} → ${c.variant}) returned a different object with the same structure. This indicates object records are directly readable by changing the identifier without owning the resource — a classic IDOR / broken object-level authorization issue.`,
        impact: pii
          ? 'An attacker can enumerate identifiers and read other users\' records (including PII or sensitive fields) without authentication. Verify with your own accounts whether the endpoint should require a session.'
          : 'An attacker can enumerate identifiers and read other users\' records without owning them. Verify whether the records should be private and require authentication.',
        remediation:
          'Enforce object-level authorization on the server for every request: verify the authenticated principal owns/has access to the requested object, use unguessable identifiers where appropriate (defence in depth), and require authentication on object endpoints.',
        confidence: 'low',
        verified: false,
        evidence: [
          { label: `Original request (${c.original})`, content: `${orig.cmd}\n\n${snippetAround(orig.body, orig.body.slice(0, 40), 380)}` },
          { label: `Incremented identifier (${c.variant})`, content: `${resp.cmd}\n\n${snippetAround(resp.body, resp.body.slice(0, 40), 380)}` },
        ],
        tags: ['idor', 'broken-object-level-authorization', 'unauthenticated', c.paramName || 'path-id'],
      });
    }
    ctx.log('info', `Access control: tested ${tested} object endpoint(s) for unauthenticated enumeration`);
  },
};
