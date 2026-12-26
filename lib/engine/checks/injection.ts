import type { CheckContext, CheckModule, DiscoveredParam } from '../context';
import { snippetAround } from '../context';
import { findClientRedirect, parseExternalRedirect } from '../validators/redirect';
import { fingerprintFromSample, sampleEvidenceEntries } from '../evidence';
import { isHostInScope } from '../../scope';

function withParam(param: DiscoveredParam, value: string): string | null {
  try {
    const u = new URL(param.url);
    u.searchParams.set(param.name, value);
    return u.toString();
  } catch {
    return null;
  }
}

function paramList(ctx: CheckContext, limit = 8): DiscoveredParam[] {
  return [...ctx.discovered.params.values()].slice(0, limit);
}

const XSS_PAYLOADS = ['bmq"><svg/onload=alert(1)>', "bmq'><svg/onload=alert(1)>", 'bmq<svg/onload=alert(1)>'];

export const xssModule: CheckModule = {
  id: 'xss',
  name: 'Cross-Site Scripting (Reflected)',
  description: 'Injects harmless HTML/JS markers into every discovered parameter and checks for unencoded reflection.',
  run: async (ctx) => {
    const params = paramList(ctx, 10);
    if (params.length === 0) {
      ctx.log('info', 'XSS: no parameters discovered — skipping reflection probes');
      return;
    }
    let tested = 0;
    for (const param of params) {
      if (ctx.signal.aborted) break;
      for (const payload of XSS_PAYLOADS) {
        if (tested >= 24) break;
        const url = withParam(param, payload);
        if (!url) continue;
        tested++;
        const res = await ctx.capture(url, { headers: { Accept: 'text/html' } });
        if (res.status === 0) continue;
        // Only HTML/XML responses execute reflected markup; JSON or plain-text reflection is not XSS
        const ct = (res.headers['content-type'] || '').toLowerCase();
        const isMarkup = ct.includes('html') || ct.includes('xml') || (ct === '' && /^\s*</.test(res.body));
        if (!isMarkup) continue;
        const reflectedRaw = res.body.includes(payload);
        const reflectedLoose = !reflectedRaw && res.body.includes('bmq') && /bmq[^<]{0,4}<svg\/onload=alert\(1\)>/i.test(res.body);
        if (reflectedRaw || reflectedLoose) {
          await ctx.addFinding({
            title: `Reflected XSS via parameter "${param.name}"`,
            severity: 'medium',
            cvss: 6.1,
            cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
            category: 'xss',
            technique: 'xss',
            asset: ctx.targetUrl,
            url,
            description: `The ${param.name} parameter reflects attacker-controlled input into the HTML response without encoding. The payload "${payload}" breaks out of its context and executes script in the victim's browser when the crafted URL is opened.`,
            impact: 'Attacker JavaScript runs in the victim\'s session — account actions, phishing, or session theft when cookies lack HttpOnly.',
            remediation:
              'Context-aware output encoding (HTML entity encode quotes and angle brackets), validate input, and deploy a strict Content-Security-Policy.',
            confidence: 'high',
            verified: true,
            evidence: [
              { label: 'Curl command (reproduce)', content: res.cmd },
              { label: 'Reflected payload in response', content: snippetAround(res.body, 'bmq', 260) },
            ],
            tags: ['xss', 'reflected', param.name],
          });
          break;
        }
      }
      if (tested >= 24) break;
    }
    ctx.log('info', `XSS: tested ${tested} parameter/payload combinations`);
  },
};

const SQL_ERROR_RE =
  /(you have an error in your sql syntax|warning:\s*mysqli|mysql_fetch|unclosed quotation mark|quoted string not properly terminated|sqlstate\[|pg_query\(\)|syntax error at or near|sqlite3?\.?operationalerror|sqlite_error|ora-\d{5}|microsoft ole db|odbc sql server driver|sql command not properly ended|sqliteexception|sequelize|jdbc)/i;

export const sqliModule: CheckModule = {
  id: 'sqli',
  name: 'SQL Injection (error-based)',
  description: 'Sends quote probes to each parameter and looks for database error signatures.',
  run: async (ctx) => {
    const params = paramList(ctx, 6);
    if (params.length === 0) {
      ctx.log('info', 'SQLi: no parameters discovered — skipping');
      return;
    }
    const baselineCache = new Map<string, string>();
    for (const param of params) {
      if (ctx.signal.aborted) break;
      const original = new URL(param.url).searchParams.get(param.name) ?? '1';
      let baselineBody = baselineCache.get(param.url);
      if (baselineBody === undefined) {
        const base = await ctx.capture(param.url, {});
        baselineBody = base.body || '';
        baselineCache.set(param.url, baselineBody);
      }

      for (const suffix of ["'", '"']) {
        const url = withParam(param, `${original}${suffix}`);
        if (!url) continue;
        const res = await ctx.capture(url, {});
        if (res.status === 0) continue;
        const m = res.body.match(SQL_ERROR_RE);
        if (m && !SQL_ERROR_RE.test(baselineBody)) {
          const sev = 'high';
          await ctx.addFinding({
            title: `SQL injection in parameter "${param.name}" (${m[1].slice(0, 40)})`,
            severity: sev,
            cvss: 8.6,
            cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:L/A:L',
            category: 'sqli',
            technique: 'sqli',
            asset: ctx.targetUrl,
            url,
            description: `Appending a ${suffix === "'" ? 'single' : 'double'} quote to "${param.name}" triggers a database error ("${m[1]}") that does not occur normally, showing user input is concatenated into a SQL query. This is a strong error-based SQL injection signal.`,
            impact: 'Attackers can read, modify or delete database contents, and potentially bypass authentication.',
            remediation:
              'Use parameterised queries / prepared statements everywhere. Never concatenate user input into SQL. Suppress detailed database errors in production.',
            confidence: 'high',
            verified: true,
            evidence: [
              { label: 'Curl command (reproduce)', content: res.cmd },
              { label: 'Database error snippet', content: snippetAround(res.body, m[0], 260) },
              { label: 'HTTP status', content: `HTTP ${res.status}` },
            ],
            tags: ['sqli', 'error-based', param.name],
          });
          break;
        }
      }
    }
  },
};

const REDIRECT_PARAM_RE = /^(next|url|uri|redirect|redirect_uri|redirect_url|redirecturl|return|returnurl|return_url|dest|destination|go|to|continue|target|r|u|link|callback|callbackurl|callback_url)$/i;
const REDIRECT_EVIL_URL = 'https://evil.example/bm-redirect';
const REDIRECT_EVIL_HOST = 'evil.example';

export const redirectModule: CheckModule = {
  id: 'redirect',
  name: 'Open Redirect',
  description: 'Tests redirect-style parameters by resolving the actual redirect destination host (following same-scope hops) and parsing meta/JS redirects — a query string that merely contains the attacker domain is not a finding.',
  run: async (ctx) => {
    const candidates: { url: string; name: string; source: string }[] = [];
    for (const p of ctx.discovered.params.values()) {
      if (REDIRECT_PARAM_RE.test(p.name) && candidates.length < 6) {
        candidates.push({ url: p.url, name: p.name, source: 'discovered' });
      }
    }
    if (candidates.length === 0) {
      for (const name of ['next', 'url', 'redirect', 'redirect_uri', 'return', 'dest']) {
        candidates.push({ url: ctx.targetUrl, name, source: 'probe' });
      }
    }
    for (const c of candidates) {
      if (ctx.signal.aborted) break;
      try {
        const u = new URL(c.url.split('?')[0]);
        u.searchParams.set(c.name, REDIRECT_EVIL_URL);
        const probeUrl = u.toString();
        const hops: { url: string; status: number; location: string }[] = [];
        let current = probeUrl;
        let firstSample: Awaited<ReturnType<typeof ctx.capture>> | null = null;
        let lastSample: Awaited<ReturnType<typeof ctx.capture>> | null = null;
        let externalUrl = '';
        let externalAtHop = 0;
        for (let hop = 1; hop <= 4; hop++) {
          if (ctx.signal.aborted) break;
          const res = await ctx.capture(current, { follow: false, headers: { Accept: 'text/html' }, mode: 'request' });
          if (!firstSample) firstSample = res;
          lastSample = res;
          if (res.status === 0) break;
          const location = res.headers['location'] || '';
          hops.push({ url: current, status: res.status, location });
          if (location) {
            const dest = parseExternalRedirect(location, current, REDIRECT_EVIL_HOST);
            if (dest.external && dest.url) {
              externalUrl = dest.url;
              externalAtHop = hop;
              break;
            }
            let nextUrl = '';
            try {
              nextUrl = new URL(location, current).toString();
            } catch {
              break;
            }
            // Only follow same-scope hops; never send a request to the attacker host itself.
            let nextHost = '';
            try {
              nextHost = new URL(nextUrl).hostname;
            } catch {
              break;
            }
            let inScope = false;
            try {
              inScope = Boolean(nextHost && isHostInScope(nextHost, ctx.scope));
            } catch {
              inScope = false;
            }
            // Follow only while the hop stays inside the audit scope.
            if (!inScope) break;
            current = nextUrl;
            continue;
          }
          break;
        }

        let clientHit: ReturnType<typeof findClientRedirect> = { found: false };
        if (!externalUrl && lastSample && lastSample.status >= 200 && lastSample.status < 300) {
          clientHit = findClientRedirect(lastSample.body, lastSample.finalUrl || lastSample.url, REDIRECT_EVIL_HOST);
        }
        const confirmed = Boolean(externalUrl) || clientHit.found;
        const baseSample = (clientHit.found ? lastSample : firstSample) || firstSample;
        if (!confirmed || !baseSample) continue;
        const chainText = hops
          .map((h, i) => `${i + 1}. ${h.url} → HTTP ${h.status}${h.location ? ` · Location: ${h.location}` : ''}`)
          .join('\n');
        const proofText = externalUrl
          ? `Resolved redirect destination host is ${REDIRECT_EVIL_HOST} at hop ${externalAtHop}: ${externalUrl}`
          : `Client-side ${clientHit.kind} redirect resolves to ${clientHit.url}`;
        await ctx.addFinding({
          title: `Open redirect via parameter "${c.name}"`,
          severity: ctx.discovered.loginDetected ? 'medium' : 'low',
          cvss: ctx.discovered.loginDetected ? 6.1 : 4.3,
          category: 'redirect',
          kind: 'redirect',
          technique: 'redirect',
          asset: ctx.targetUrl,
          url: probeUrl,
          description: `Setting "${c.name}" to an external URL makes the application redirect the victim to ${REDIRECT_EVIL_HOST}. ${proofText}. Open redirects are used for convincing phishing links and can chain with OAuth / SSO flows to steal tokens.`,
          impact: 'Phishing on the trusted domain; can chain with auth flows to leak tokens.',
          remediation: 'Only redirect to relative paths or validate the target against an allow-list of hosts.',
          confidence: baseSample.collector === 'browser' ? 'medium' : 'low',
          verified: true,
          impactDemonstrated: true,
          collector: baseSample.collector,
          responseSource: baseSample.responseSource,
          fingerprint: fingerprintFromSample(baseSample, probeUrl),
          preconditions: [
            {
              name: 'app-response-captured',
              status: baseSample.responseSource === 'app' && baseSample.status > 0 ? 'verified' : 'failed',
              evidence: `HTTP ${baseSample.status}; ${baseSample.responseReasons.slice(0, 2).join('; ') || baseSample.responseSource}`,
            },
            {
              name: 'redirect-destination-external',
              status: 'verified',
              evidence: proofText,
            },
            {
              name: 'collector-browser',
              status: baseSample.collector === 'browser' ? 'verified' : 'unverified',
              evidence: baseSample.collector === 'browser' ? 'captured with headless Chromium (redirect chain followed manually)' : 'captured with the HTTP client (supporting evidence only)',
            },
          ],
          evidence: [
            ...sampleEvidenceEntries(baseSample),
            {
              label: 'Redirect chain (followed hop by hop, never requesting the attacker host)',
              kind: 'note',
              content: `${chainText}\n${proofText}`,
            },
          ],
          tags: ['redirect', 'open-redirect', 'destination-validated'],
        });
        break;
      } catch {
        /* ignore */
      }
    }
  },
};

const TRAVERSAL_PAYLOADS = ['../../../../../../etc/passwd', '..%2F..%2F..%2F..%2F..%2F..%2Fetc%2Fpasswd', '....//....//....//....//etc/passwd'];

export const traversalModule: CheckModule = {
  id: 'traversal',
  name: 'Path Traversal / File Read',
  description: 'Probes file-like parameters for local file disclosure (passwd signatures).',
  run: async (ctx) => {
    const params = paramList(ctx, 10).filter(
      (p) => /(file|path|page|doc|template|dir|folder|download|image|img|name|view|load)/i.test(p.name) || ctx.discovered.params.size <= 4
    );
    if (params.length === 0) {
      ctx.log('info', 'Traversal: no file-like parameters discovered — skipping');
      return;
    }
    for (const param of params.slice(0, 4)) {
      if (ctx.signal.aborted) break;
      for (const payload of TRAVERSAL_PAYLOADS.slice(0, 2)) {
        const url = withParam(param, payload);
        if (!url) continue;
        const res = await ctx.capture(url, {});
        if (res.status === 0) continue;
        if (/root:[x*]:0:0|daemon:[x*]:1:1|nobody:[x*]:65534|\[extensions\]\s*\n\s*\[mci extensions\]/i.test(res.body)) {
          await ctx.addFinding({
            title: `Path traversal / local file read via parameter "${param.name}"`,
            severity: 'high',
            cvss: 7.5,
            category: 'traversal',
            technique: 'traversal',
            asset: ctx.targetUrl,
            url,
            description: `The "${param.name}" parameter accepts relative paths and returns server files. Supplying "${payload}" returned the contents of /etc/passwd.`,
            impact: 'Read arbitrary files on the server — credentials, config, source code — which often escalates further.',
            remediation: 'Resolve and canonicalise the path, then confirm it stays inside the allowed directory; never pass user input directly to file APIs.',
            confidence: 'confirmed',
            verified: true,
            impactDemonstrated: true,
            evidence: [
              { label: 'Curl command (reproduce)', content: res.cmd },
              { label: 'Leaked file snippet', content: res.body.slice(0, 500) },
            ],
            tags: ['traversal', 'lfi', param.name],
          });
          break;
        }
      }
    }
  },
};
