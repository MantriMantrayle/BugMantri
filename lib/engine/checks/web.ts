import type { CheckContext, CheckModule } from '../context';
import type { Evidence, FindingPrecondition } from '../../types';
import {
  classifyResponse,
  fingerprintFromSample,
  sampleEvidenceEntries,
  sampleMetadataLine,
  type EvidenceSample,
} from '../evidence';
import { evaluateHeaders } from '../validators/headers';
import { evaluateCookies, isThirdPartyCookie, parseSetCookie } from '../validators/cookies';
import {
  evaluateCors,
  type AuthenticatedBodyInfo,
  type CorsCookieInfo,
  type CorsDraft,
  type CorsHttpSample,
  type CorsPocResult,
  type CorsSessionProbe,
} from '../validators/cors';

function basePreconditions(sample: EvidenceSample, extra: FindingPrecondition[] = []): FindingPrecondition[] {
  const is2xx = sample.status >= 200 && sample.status < 300;
  const app = sample.responseSource === 'app';
  return [
    {
      name: 'app-response-2xx',
      status: app && is2xx ? 'verified' : 'failed',
      evidence: `HTTP ${sample.status}${sample.headers['content-type'] ? ` · ${sample.headers['content-type']}` : ''}; ${sample.responseReasons.slice(0, 2).join('; ') || sample.responseSource}`,
    },
    {
      name: 'response-not-edge-challenge',
      status: app ? 'verified' : 'failed',
      evidence: sample.responseReasons.slice(0, 2).join('; ') || sample.responseSource,
    },
    {
      name: 'collector-browser',
      status: sample.collector === 'browser' ? 'verified' : 'unverified',
      evidence:
        sample.collector === 'browser'
          ? 'captured with headless Chromium (JS executed, cookie jar kept)'
          : 'captured with the HTTP client (supporting evidence only)',
    },
    ...extra,
  ];
}

function collectorConfidence(sample: EvidenceSample): 'low' | 'medium' {
  return sample.collector === 'browser' ? 'medium' : 'low';
}

// ---------------------------------------------------------------------------
// Security headers & clickjacking (v2 §3.3: APP 2xx only, CSP frame-ancestors counts,
// missing headers are hygiene capped at Low / P5, never derived from a challenge page)
// ---------------------------------------------------------------------------

export const headersModule: CheckModule = {
  id: 'headers',
  name: 'Security Headers & Clickjacking',
  description:
    'Checks CSP, HSTS, X-Frame-Options/frame-ancestors, X-Content-Type-Options, Referrer-Policy and version banners on the real application response (edge/challenge pages are ignored).',
  run: async (ctx) => {
    const sample = await ctx.primarySample();
    if (!sample || sample.status === 0) return;
    if (sample.responseSource === 'edge-challenge') {
      ctx.log('info', `Headers: primary response is an edge/WAF challenge (${sample.responseReasons.slice(0, 2).join('; ')}) — holding back header findings`);
      return;
    }
    const r = evaluateHeaders(sample, ctx.targetUrl);
    if (!r.eligible) {
      ctx.log('info', `Headers: skipped — ${r.reason}`);
      return;
    }

    if (r.coreMissing.length > 0) {
      const framableText = r.framable
        ? 'The page does not restrict framing: no X-Frame-Options and no restrictive frame-ancestors directive were found in the application response.'
        : r.cspFrameAncestors
          ? `Framing is restricted by CSP frame-ancestors (${r.cspFrameAncestors}); X-Frame-Options is not claimed missing.`
          : 'Framing is restricted by X-Frame-Options.';
      const cspText = r.hasCsp
        ? `A Content-Security-Policy header is present${r.cspFrameAncestors ? ' (it only contains frame-ancestors or a frame-ancestors directive)' : ''}.`
        : r.cspReportOnly
          ? 'No enforced Content-Security-Policy header is present — only Content-Security-Policy-Report-Only is set, which reports violations but does not block anything (a CSP containing only frame-ancestors would count as a CSP).'
          : 'No Content-Security-Policy header is present (a CSP containing only frame-ancestors would count as a CSP).';
      const hygieneText = r.hygieneMissing.length
        ? ` Also absent (hygiene only): ${r.hygieneMissing.join(', ')}.`
        : '';
      await ctx.addFinding({
        title: `Missing security headers (${r.missing.length}): ${r.missing.slice(0, 3).join(', ')}`,
        severity: 'low',
        cvss: 3.1,
        cvssVector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:N/I:L/A:N',
        category: 'headers',
        kind: 'headers',
        technique: 'headers',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `${r.coreMissing.join(', ')} missing on the 2xx application response. ${framableText} ${cspText}${hygieneText} Missing security headers are hygiene, not a vulnerability on their own (max P5 / Low).`,
        impact: r.framable
          ? 'UI redressing / clickjacking is possible when framable; missing CSP removes defence-in-depth against script injection.'
          : 'Weaker defence-in-depth against script injection; framing is not claimed.',
        remediation:
          'Add a Content-Security-Policy (including frame-ancestors), X-Frame-Options: DENY/SAMEORIGIN, X-Content-Type-Options: nosniff, Referrer-Policy, Permissions-Policy, and HSTS on HTTPS responses.',
        confidence: collectorConfidence(sample),
        verified: true,
        impactDemonstrated: false,
        collector: sample.collector,
        responseSource: sample.responseSource,
        fingerprint: fingerprintFromSample(sample, ctx.targetUrl),
        preconditions: basePreconditions(sample, [
          {
            name: 'frame-protection-evaluated',
            status: 'verified',
            evidence: `X-Frame-Options=${sample.headers['x-frame-options'] || '(absent)'}; frame-ancestors=${r.cspFrameAncestors || '(absent)'} → framable=${r.framable}`,
          },
        ]),
        evidence: [
          ...sampleEvidenceEntries(sample),
          {
            label: 'Header evaluation',
            kind: 'note',
            content: `missing core: ${r.coreMissing.join(', ') || 'none'}\nmissing hygiene: ${r.hygieneMissing.join(', ') || 'none'}\nCSP present: ${r.hasCsp}\nCSP report-only present: ${r.cspReportOnly}\nframe-ancestors: ${r.cspFrameAncestors || '(none)'}\nframable: ${r.framable}\n${sampleMetadataLine(sample)}`,
          },
        ],
        tags: ['headers', ...(r.framable ? ['framable', 'clickjacking'] : []), ...(!r.hasCsp ? ['no-csp'] : [])],
      });
    }

    const banner = r.banner;
    const powered = r.poweredBy;
    if (/\d/.test(banner) || powered) {
      await ctx.addFinding({
        title: `Version information disclosed in response headers${banner ? `: ${banner.slice(0, 60)}` : ''}`,
        severity: 'info',
        cvss: 0,
        category: 'headers',
        kind: 'headers',
        technique: 'headers',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `Application response headers disclose stack details (Server: ${banner || 'n/a'}; X-Powered-By: ${powered || 'n/a'}). Attackers use exact versions to pick matching exploits.`,
        impact: 'Information disclosure — helps attackers choose version-specific exploits.',
        remediation: 'Hide or generalise Server and X-Powered-By headers (e.g. nginx server_tokens off; remove X-Powered-By).',
        confidence: collectorConfidence(sample),
        verified: true,
        impactDemonstrated: false,
        collector: sample.collector,
        responseSource: sample.responseSource,
        fingerprint: fingerprintFromSample(sample, ctx.targetUrl),
        preconditions: basePreconditions(sample),
        evidence: sampleEvidenceEntries(sample),
        tags: ['headers', 'info-disclosure'],
      });
    }
  },
};

// ---------------------------------------------------------------------------
// Cookie flags (v2 §3.4: APP 2xx only; anti-bot cookies are readable by design; missing SameSite
// alone is not a finding; missing HttpOnly alone is informational; session cookie must be confirmed)
// ---------------------------------------------------------------------------

export const cookiesModule: CheckModule = {
  id: 'cookies',
  name: 'Cookie Flags',
  description:
    'Checks Secure, HttpOnly and SameSite attributes on cookies set by the real application response; recognises anti-bot cookies as readable by design.',
  run: async (ctx) => {
    const sample = await ctx.primarySample();
    if (!sample || sample.status === 0) return;
    if (sample.responseSource === 'edge-challenge') {
      ctx.log('info', 'Cookies: primary response is an edge/WAF challenge — holding back cookie findings');
      return;
    }
    if (sample.status < 200 || sample.status >= 300) {
      ctx.log('info', `Cookies: HTTP ${sample.status} is not a 2xx application response — skipped`);
      return;
    }
    if (!sample.setCookies.length) {
      ctx.log('info', 'No Set-Cookie headers on the application landing response');
      return;
    }

    let sessionCookieNames: string[] = [];
    let sessionConfirmed = false;
    const browser = ctx.browser;
    if (browser && browser.loggedIn) {
      sessionCookieNames = [...browser.sessionCookieNames];
      try {
        const sr = await browser.checkSessionRequirement(ctx.targetUrl);
        const p = sr.probe;
        sessionConfirmed =
          Boolean(sessionCookieNames.length) &&
          p.withStatus >= 200 &&
          p.withStatus < 300 &&
          p.withResponseSource === 'app' &&
          (p.withoutStatus === 401 || p.withoutStatus === 403 || (p.withoutStatus >= 300 && p.withoutStatus < 400)) &&
          p.withoutResponseSource === 'app';
      } catch {
        sessionConfirmed = false;
      }
    }

    const { drafts, skipped } = evaluateCookies(sample, {
      isHttps: ctx.targetUrl.startsWith('https://'),
      sessionCookieNames,
      sessionConfirmed,
    });
    for (const s of skipped) ctx.log('info', `Cookie: ${s}`);

    for (const draft of drafts) {
      const isConfirmed = draft.tags.includes('confirmed-session');
      await ctx.addFinding({
        title: draft.title,
        severity: draft.severity,
        cvss: draft.cvss,
        cvssVector: draft.cvssVector,
        category: 'cookies',
        kind: 'cookie',
        technique: 'cookies',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: draft.description,
        impact: draft.impact,
        remediation: draft.remediation,
        confidence: collectorConfidence(sample),
        verified: true,
        impactDemonstrated: false,
        collector: sample.collector,
        responseSource: sample.responseSource,
        fingerprint: fingerprintFromSample(sample, ctx.targetUrl),
        preconditions: basePreconditions(sample, [
          {
            name: 'session-cookie-confirmed',
            status: isConfirmed ? 'verified' : 'unverified',
            evidence: isConfirmed
              ? `cookie "${draft.name}" appeared after login and a logged-out vs logged-in comparison confirmed the session requirement`
              : `cookie "${draft.name}" was not confirmed as a session cookie (no logged-out vs logged-in comparison)`,
          },
        ]),
        evidence: [
          ...sampleEvidenceEntries(sample),
          { label: 'Set-Cookie (flags only, values redacted)', kind: 'response_headers', content: draft.raw, url: ctx.targetUrl, collector: sample.collector, responseSource: sample.responseSource },
          {
            label: 'Cookie evaluation',
            kind: 'note',
            content: `name: ${draft.name}\nmissing: ${draft.missing.join(', ')}\nthird-party/anti-bot: ${draft.thirdParty}\nconfirmed session cookie: ${isConfirmed}`,
          },
        ],
        tags: draft.tags,
      });
    }
  },
};

// ---------------------------------------------------------------------------
// HTTP methods & TRACE (browser request context, APP response required)
// ---------------------------------------------------------------------------

export const methodsModule: CheckModule = {
  id: 'methods',
  name: 'HTTP Methods & TRACE',
  description: 'Probes OPTIONS Allow list and whether TRACE is enabled on real application responses.',
  run: async (ctx) => {
    const opt = await ctx.capture(ctx.targetUrl, { method: 'OPTIONS', headers: { Origin: 'https://evil.bugmantri.test' }, mode: 'request' });
    if (opt.status === 0 || opt.responseSource === 'edge-challenge') {
      if (opt.status > 0) ctx.log('info', 'Methods: OPTIONS response is an edge challenge — skipped');
    } else {
      const allow = (opt.headers['allow'] || '').toUpperCase();
      if (allow) {
        ctx.log('info', `OPTIONS Allow: ${allow}`);
        const risky = allow.split(',').map((s) => s.trim()).filter((m) => ['PUT', 'DELETE', 'PATCH', 'TRACE'].includes(m));
        if (risky.length) {
          await ctx.addFinding({
            title: `HTTP methods advertised by OPTIONS include ${risky.join(', ')}`,
            severity: 'info',
            cvss: 0,
            category: 'methods',
            kind: 'methods',
            technique: 'methods',
            asset: ctx.targetUrl,
            url: ctx.targetUrl,
            description: `The application OPTIONS response Allow header lists: ${allow}. Risky methods should be confirmed against authorization in the application.`,
            impact: 'Information disclosure about the API surface.',
            remediation: 'Restrict allowed methods at the reverse proxy where not needed.',
            confidence: collectorConfidence(opt),
            verified: true,
            impactDemonstrated: false,
            collector: opt.collector,
            responseSource: opt.responseSource,
            fingerprint: fingerprintFromSample(opt, ctx.targetUrl),
            preconditions: basePreconditions(opt),
            evidence: sampleEvidenceEntries(opt),
            tags: ['methods'],
          });
        }
      }
    }

    const trace = await ctx.capture(ctx.targetUrl, { method: 'TRACE', mode: 'request' });
    if (trace.status === 200 && trace.responseSource === 'app' && (trace.body.includes('TRACE /') || trace.body.includes('TRACE'))) {
      await ctx.addFinding({
        title: 'TRACE method enabled (Cross-Site Tracing risk)',
        severity: 'low',
        cvss: 3.1,
        cvssVector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N',
        category: 'methods',
        kind: 'methods',
        technique: 'methods',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: 'The server answers TRACE requests and echoes the request line, which historically enables Cross-Site Tracing (XST) to read protected headers and cookies.',
        impact: 'Under some browser/plugin conditions, attackers can read HttpOnly cookies or auth headers.',
        remediation: 'Disable the TRACE method on the web server (Apache: TraceEnable off; nginx: limit methods).',
        confidence: collectorConfidence(trace),
        verified: true,
        impactDemonstrated: false,
        collector: trace.collector,
        responseSource: trace.responseSource,
        fingerprint: fingerprintFromSample(trace, ctx.targetUrl),
        preconditions: basePreconditions(trace, [
          { name: 'trace-echoes-request-line', status: 'verified', evidence: trace.body.slice(0, 160) },
        ]),
        evidence: sampleEvidenceEntries(trace),
        tags: ['methods', 'trace'],
      });
    }
  },
};

// ---------------------------------------------------------------------------
// CORS validator implementation (v2 §3.1–§3.2)
// ---------------------------------------------------------------------------

function toCorsSample(sample: EvidenceSample): CorsHttpSample {
  return {
    url: sample.finalUrl || sample.url,
    status: sample.status,
    headers: sample.headers,
    body: sample.body,
    responseSource: sample.responseSource,
    collector: sample.collector,
  };
}

function corsCandidates(ctx: CheckContext): string[] {
  const out: string[] = [ctx.targetUrl];
  for (const u of ctx.discovered.urls) {
    if (out.length >= 3) break;
    try {
      const url = new URL(u);
      if (url.hostname !== ctx.targetHost) continue;
      if (u === ctx.targetUrl || out.includes(u)) continue;
      if (/(\/api(\/|$)|\/graphql|\/v\d+\/|\/user|\/account|\/profile|\/session|\/auth|\/me(\/|$))/i.test(url.pathname + url.search)) {
        out.push(u);
      }
    } catch {
      /* ignore */
    }
  }
  return out.slice(0, 3);
}

function pickSessionCookie(cookies: CorsCookieInfo[]): CorsCookieInfo | null {
  const app = cookies.filter((c) => !isThirdPartyCookie(c.name));
  if (!app.length) return null;
  return app.find((c) => c.confirmedSession) || app[0];
}

function describeCookies(cookies: CorsCookieInfo[]): string {
  if (!cookies.length) return '(no cookies in the browser jar for this URL)';
  return cookies
    .map((c) => `- ${c.name}: SameSite=${c.sameSite || 'unspecified'} Secure=${c.secure}${c.confirmedSession ? ' (session cookie observed after login)' : ''}`)
    .join('\n');
}

async function httpSessionProbe(
  ctx: CheckContext,
  url: string
): Promise<{ probe: CorsSessionProbe; body: AuthenticatedBodyInfo | null } | null> {
  const cookie = ctx.audit.options?.auth?.cookie;
  if (!cookie) return null;
  const withRes = await ctx.http.request(url, { follow: false, headers: { Cookie: cookie } });
  const withoutRes = await ctx.http.request(url, { follow: false });
  if (!withRes.status && !withoutRes.status) return null;
  const clsWith = classifyResponse({ status: withRes.status, headers: withRes.headers, body: withRes.body }, { expectAppPage: /html/i.test(withRes.headers['content-type'] || '') });
  const clsWithout = classifyResponse({ status: withoutRes.status, headers: withoutRes.headers, body: withoutRes.body }, { expectAppPage: /html/i.test(withoutRes.headers['content-type'] || '') });
  const ct = (withRes.headers['content-type'] || '').toLowerCase();
  const isAppData =
    withRes.status >= 200 && withRes.status < 300 && clsWith.source === 'app' && (ct.includes('json') || ct.includes('html') || ct.includes('xml')) && withRes.body.length > 0;
  return {
    probe: {
      withStatus: withRes.status,
      withoutStatus: withoutRes.status,
      withResponseSource: clsWith.source,
      withoutResponseSource: clsWithout.source,
    },
    body: isAppData ? { contentType: ct || 'unknown', bodyLength: withRes.body.length, isAppData: true, excerpt: withRes.body.slice(0, 500) } : null,
  };
}

export const corsModule: CheckModule = {
  id: 'cors',
  name: 'CORS Misconfiguration',
  description:
    'Validates the 7 credentialed-CORS preconditions against the APP response with a real browser PoC from a throwaway origin; edge/challenge pages never produce a finding.',
  run: async (ctx) => {
    const browser = ctx.browser;
    let attackerOrigin = 'https://evil.bugmantri.test';
    if (browser) {
      try {
        attackerOrigin = await browser.ensurePocOrigin();
      } catch (err) {
        ctx.log('info', `CORS: could not start the PoC origin (${err instanceof Error ? err.message : String(err)}) — header-only checks`);
      }
    }
    const candidates = corsCandidates(ctx);
    let sawChallenge = false;

    for (const candidate of candidates) {
      if (ctx.signal.aborted) break;
      const reflected = await ctx.capture(candidate, {
        method: 'GET',
        headers: { Origin: attackerOrigin, Accept: '*/*' },
        mode: 'request',
      });
      if (!reflected.status) continue;
      if (reflected.responseSource === 'edge-challenge') {
        sawChallenge = true;
        ctx.log('info', `CORS ${candidate}: response is an edge/WAF challenge (${reflected.responseReasons.slice(0, 1).join('')}) — no CORS finding from it`);
        continue;
      }
      if (reflected.status < 200 || reflected.status >= 300) {
        ctx.log('info', `CORS ${candidate}: reflected request returned HTTP ${reflected.status} (not a 2xx APP response) — skipped`);
        continue;
      }

      const acao = (reflected.headers['access-control-allow-origin'] || '').trim();
      const acac = (reflected.headers['access-control-allow-credentials'] || '').trim().toLowerCase() === 'true';
      const wildcard = acao === '*';
      const reflectsExact = acao === attackerOrigin;
      if (!wildcard && !reflectsExact) {
        ctx.log('info', `CORS ${candidate}: no Access-Control-Allow-Origin reflection (ACAO=${acao || 'absent'})`);
        continue;
      }

      // Null-origin probe (only meaningful when credentials/reflection exist).
      let nullSample: EvidenceSample | null = null;
      if (reflectsExact && acac) {
        const n = await ctx.capture(candidate, { method: 'GET', headers: { Origin: 'null', Accept: '*/*' }, mode: 'request' });
        if (n.status > 0 && n.responseSource === 'app') nullSample = n;
      }

      // Session comparison + cookies.
      let sessionProbe: CorsSessionProbe | null = null;
      let authenticatedBody: AuthenticatedBodyInfo | null = null;
      let cookies: CorsCookieInfo[] = [];
      if (browser) {
        cookies = await browser.cookiesFor(candidate);
        if (browser.loggedIn || cookies.length > 0) {
          try {
            const sr = await browser.checkSessionRequirement(candidate);
            sessionProbe = sr.probe;
            authenticatedBody = sr.body;
          } catch {
            /* leave session probe unverified */
          }
        }
      } else {
        const cookieInfo = reflected.setCookies
          .map((raw) => parseSetCookie(raw))
          .filter((c) => c.name && !isThirdPartyCookie(c.name))
          .map((c) => ({ name: c.name, sameSite: c.sameSite, secure: c.secure, confirmedSession: false }));
        cookies = cookieInfo;
        const hp = await httpSessionProbe(ctx, candidate);
        if (hp) {
          sessionProbe = hp.probe;
          authenticatedBody = hp.body;
        }
      }
      const sessionCookie = pickSessionCookie(cookies);

      // Browser PoC from the throwaway origin (two reproductions when possible).
      let poc: CorsPocResult | null = null;
      let nullPoc: CorsPocResult | null = null;
      if (browser && reflectsExact && acac) {
        const expectedStatus = sessionProbe && sessionProbe.withResponseSource === 'app' && sessionProbe.withStatus >= 200 && sessionProbe.withStatus < 300 ? sessionProbe.withStatus : undefined;
        try {
          poc = await browser.runCorsPoc({
            targetUrl: candidate,
            variant: 'origin',
            runs: 2,
            expectedStatus,
            expectedBodyStart: authenticatedBody?.excerpt,
          });
          ctx.log(
            'info',
            `CORS ${candidate}: browser PoC origin=${poc.origin} readable=${poc.readable} reproductions=${poc.reproductions}${poc.error ? ` (${poc.error})` : ''}`
          );
        } catch (err) {
          poc = { ran: false, readable: false, reproductions: 0, error: err instanceof Error ? err.message : String(err) };
        }
      }
      if (browser && nullSample && (nullSample.headers['access-control-allow-origin'] || '').trim().toLowerCase() === 'null' && (nullSample.headers['access-control-allow-credentials'] || '').toLowerCase() === 'true') {
        const expectedStatus = sessionProbe && sessionProbe.withStatus >= 200 && sessionProbe.withStatus < 300 ? sessionProbe.withStatus : undefined;
        try {
          nullPoc = await browser.runCorsPoc({
            targetUrl: candidate,
            variant: 'null',
            runs: 1,
            expectedStatus,
            expectedBodyStart: authenticatedBody?.excerpt,
          });
          ctx.log('info', `CORS ${candidate}: null-origin PoC readable=${nullPoc.readable} reproductions=${nullPoc.reproductions}`);
        } catch (err) {
          nullPoc = { ran: true, readable: false, reproductions: 0, error: err instanceof Error ? err.message : String(err) };
        }
      }

      const drafts: CorsDraft[] = evaluateCors({
        targetUrl: candidate,
        isHttps: candidate.startsWith('https://'),
        attackerOrigin,
        reflected: toCorsSample(reflected),
        nullOrigin: nullSample ? toCorsSample(nullSample) : null,
        sessionProbe,
        sessionCookie,
        authenticatedBody,
        poc,
        nullPoc,
        authConfigured: Boolean(ctx.audit.options?.auth && (ctx.audit.options.auth.loginUrl || ctx.audit.options.auth.cookie || ctx.audit.options.auth.headers)),
      });

      for (const draft of drafts) {
        const evidence: Evidence[] = [...sampleEvidenceEntries(reflected)];
        if (draft.variant === 'null-origin' && nullSample) evidence.push(...sampleEvidenceEntries(nullSample));
        if (poc && (draft.variant === 'credentialed-reflection' || draft.variant === 'wildcard')) {
          evidence.push({
            label: `Browser PoC from ${poc.origin || attackerOrigin} (${poc.reproductions} readable reproduction${poc.reproductions === 1 ? '' : 's'})`,
            kind: 'browser_poc',
            content: [
              `origin: ${poc.origin || attackerOrigin}`,
              `fetch(target, {credentials:'include', mode:'cors'}) → readable=${poc.readable} status=${poc.status ?? 'n/a'} reproductions=${poc.reproductions}`,
              poc.error ? `error: ${poc.error}` : '',
              poc.bodyExcerpt ? `body excerpt: ${poc.bodyExcerpt.slice(0, 240)}` : '',
              poc.console ? `console:\n${poc.console}` : '',
            ]
              .filter(Boolean)
              .join('\n')
              .slice(0, 1600),
            collector: 'browser',
            responseSource: 'app',
            url: candidate,
          });
        }
        if (nullPoc && draft.variant === 'null-origin') {
          evidence.push({
            label: `Sandboxed-iframe null-origin PoC (${nullPoc.reproductions} readable reproduction${nullPoc.reproductions === 1 ? '' : 's'})`,
            kind: 'browser_poc',
            content: [
              `origin: null (iframe sandbox="allow-scripts", no allow-same-origin)`,
              `readable=${nullPoc.readable} status=${nullPoc.status ?? 'n/a'} reproductions=${nullPoc.reproductions}`,
              nullPoc.error ? `error: ${nullPoc.error}` : '',
              nullPoc.bodyExcerpt ? `body excerpt: ${nullPoc.bodyExcerpt.slice(0, 240)}` : '',
            ]
              .filter(Boolean)
              .join('\n')
              .slice(0, 1400),
            collector: 'browser',
            responseSource: 'app',
            url: candidate,
          });
        }
        if (sessionProbe) {
          evidence.push({
            label: 'Session requirement comparison',
            kind: 'note',
            content: `with cookie → HTTP ${sessionProbe.withStatus} (${sessionProbe.withResponseSource || 'unknown'}); without cookie → HTTP ${sessionProbe.withoutStatus} (${sessionProbe.withoutResponseSource || 'unknown'})`,
          });
        }
        if (cookies.length) {
          evidence.push({ label: 'Cookie jar (names & flags only)', kind: 'note', content: describeCookies(cookies) });
        }
        evidence.push({
          label: 'CORS precondition evaluation',
          kind: 'note',
          content: draft.preconditions.map((p) => `${p.name}: ${p.status}${p.evidence ? ` — ${p.evidence}` : ''}`).join('\n') + (draft.notes.length ? `\nnotes: ${draft.notes.join(' ')}` : ''),
        });

        const fpSample = draft.variant === 'null-origin' && nullSample ? nullSample : reflected;
        const created = await ctx.addFinding({
          title: draft.title,
          severity: draft.severity,
          cvss: draft.cvss,
          cvssVector: draft.cvssVector,
          category: 'cors',
          kind: 'cors',
          technique: 'cors',
          asset: candidate,
          url: candidate,
          description: draft.description,
          impact: draft.impact,
          remediation: draft.remediation,
          confidence: draft.confidence,
          verified: !draft.hypothesis,
          impactDemonstrated: draft.impactDemonstrated,
          hypothesis: draft.hypothesis,
          reproductions: draft.reproductions,
          collector: fpSample.collector,
          responseSource: fpSample.responseSource,
          fingerprint: fingerprintFromSample(fpSample, candidate),
          preconditions: draft.preconditions,
          evidence,
          tags: draft.tags,
        });
        if (created) ctx.log('info', `CORS draft emitted: ${draft.variant} (${draft.hypothesis ? 'hypothesis' : 'demonstrated'}) for ${candidate}`);
      }
    }
    if (sawChallenge) ctx.log('info', 'CORS: at least one candidate was served an edge/WAF challenge — those samples produced no CORS findings');
  },
};
