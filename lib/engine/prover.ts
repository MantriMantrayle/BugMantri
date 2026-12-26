// Hypothesis prover: tries to PROVE, REFUTE or mark UNVERIFIED every hypothesis finding and chain
// using deterministic, scope-safe checks (redirect destination trace, auth-flow redirect probe,
// browser document.cookie readability, source-finding precondition review).
//
// - refuted  → held (emit:false, status false-positive), tagged hypothesis-refuted
// - proven   → hypothesis:false, verified:true, impactDemonstrated:true, chain.kind verified
// - unverified → stays a hypothesis with the exact checks that were attempted and what is missing
import type { Audit, Finding, HypothesisCheckItem, HypothesisProof } from '../types';
import type { CheckContext, NewFinding } from './context';
import { createContext } from './context';
import { BrowserCollector } from './browser';
import { HttpClient } from './http';
import { isHostInScope } from '../scope';
import { findClientRedirect, parseExternalRedirect } from './validators/redirect';
import type { EvidenceSample } from './evidence';

export const EVIL_PROOF_URL = 'https://evil.example/bm-proof';
export const EVIL_PROOF_HOST = 'evil.example';

interface RedirectHop {
  url: string;
  status: number;
  location?: string;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function check(name: string, status: HypothesisCheckItem['status'], evidence?: string): HypothesisCheckItem {
  return { name, status, evidence };
}

function hopsText(hops: RedirectHop[]): string {
  if (!hops.length) return '(no HTTP response)';
  return hops
    .map((h, i) => `${i + 1}. ${h.url} → HTTP ${h.status}${h.location ? ` · Location: ${h.location}` : ' (no Location header)'}`)
    .join('\n');
}

/** Follows redirects hop by hop while staying in scope; stops when a Location resolves to the attacker host. */
async function traceRedirects(
  ctx: CheckContext,
  startUrl: string,
  maxHops = 4
): Promise<{ hops: RedirectHop[]; externalUrl?: string; final?: EvidenceSample }> {
  let current = startUrl;
  const hops: RedirectHop[] = [];
  let last: EvidenceSample | undefined;
  for (let i = 0; i < maxHops; i++) {
    if (ctx.signal.aborted) break;
    const res = await ctx.capture(current, { follow: false, headers: { Accept: 'text/html' }, mode: 'request' });
    last = res;
    if (!res.status) break;
    const location = res.headers['location'] || '';
    hops.push({ url: current, status: res.status, location: location || undefined });
    if (!location) break;
    const dest = parseExternalRedirect(location, current, EVIL_PROOF_HOST);
    if (dest.external && dest.url) return { hops, externalUrl: dest.url, final: res };
    let nextUrl = '';
    try {
      nextUrl = new URL(location, current).toString();
    } catch {
      break;
    }
    const nextHost = hostOf(nextUrl);
    if (!nextHost || !isHostInScope(nextHost, ctx.scope)) break;
    current = nextUrl;
  }
  return { hops, final: last };
}

function preconditionStatus(finding: Finding, name: string): 'verified' | 'unverified' | 'failed' | null {
  const p = (finding.preconditions || []).find((x) => x.name === name);
  return p ? p.status : null;
}

// ---------------------------------------------------------------------------
// redirect finding proof
// ---------------------------------------------------------------------------

export async function proveRedirectFinding(ctx: CheckContext, finding: Finding): Promise<HypothesisProof> {
  const at = nowIso();
  const url = finding.url || '';
  if (!/^https?:\/\//i.test(url)) {
    return {
      at,
      status: 'unverified',
      method: 'redirect-destination-trace',
      note: 'No probe URL stored on the finding — cannot re-test redirect destination.',
      checks: [check('probe-url-present', 'unverified')],
    };
  }
  let host = hostOf(url);
  if (host && !isHostInScope(host, ctx.scope)) {
    return {
      at,
      status: 'unverified',
      method: 'redirect-destination-trace',
      note: `${host} is outside the audit scope — redirect probe skipped.`,
      checks: [check('asset-in-scope', 'unverified', host)],
    };
  }
  const trace = await traceRedirects(ctx, url);
  if (trace.externalUrl) {
    return {
      at,
      status: 'proven',
      method: 'redirect-destination-trace',
      note: `Proved: the redirect chain resolves to ${trace.externalUrl} (attacker host ${EVIL_PROOF_HOST}).`,
      checks: [
        check('redirect-destination-external', 'passed', `Resolved destination: ${trace.externalUrl}\n${hopsText(trace.hops)}`),
        check('collector-browser', trace.final?.collector === 'browser' ? 'passed' : 'unverified', trace.final?.collector || 'http-client'),
      ],
    };
  }
  const last = trace.final;
  if (last && last.status >= 200 && last.status < 300) {
    const client = findClientRedirect(last.body, last.finalUrl || last.url, EVIL_PROOF_HOST);
    if (client.found) {
      return {
        at,
        status: 'proven',
        method: 'redirect-destination-trace',
        note: `Proved: client-side ${client.kind} redirect resolves to ${client.url}.`,
        checks: [
          check(`${client.kind}-redirect-external`, 'passed', client.url || ''),
          check('evidence-snippet', 'passed', (client.snippet || '').slice(0, 240)),
        ],
      };
    }
    const finalHost = hostOf(last.finalUrl || last.url) || host;
    return {
      at,
      status: 'refuted',
      method: 'redirect-destination-trace',
      note: `Refuted: the probe stayed on ${finalHost} (HTTP ${last.status}); ${EVIL_PROOF_HOST} only appeared in the query string, not as the redirect destination. Redirect trace: ${hopsText(trace.hops)}`,
      checks: [
        check('redirect-destination-external', 'failed', `Final URL: ${last.finalUrl || last.url} (host ${finalHost})\n${hopsText(trace.hops)}`),
        check('client-side-redirect-to-attacker', 'failed', 'No meta-refresh or JavaScript redirect to the attacker host found in the final response.'),
      ],
    };
  }
  return {
    at,
    status: 'unverified',
    method: 'redirect-destination-trace',
    note: `Could not confirm or refute the redirect destination (last HTTP status ${last?.status ?? 0}).`,
    checks: [check('redirect-destination-external', 'unverified', hopsText(trace.hops))],
  };
}

// ---------------------------------------------------------------------------
// cookie finding proof (browser document.cookie readability)
// ---------------------------------------------------------------------------

function cookieNameFromFinding(finding: Finding): string {
  const titleMatch = finding.title.match(/Cookie\s+"([^"]+)"/i);
  if (titleMatch) return titleMatch[1];
  const rawSetCookie = finding.evidence.find((e) => /set-cookie/i.test(e.label));
  const name = (rawSetCookie?.content || '').split('=')[0]?.trim();
  return name || '';
}

export async function proveCookieFinding(ctx: CheckContext, finding: Finding): Promise<HypothesisProof> {
  const at = nowIso();
  const name = cookieNameFromFinding(finding);
  if (!name) {
    return {
      at,
      status: 'unverified',
      method: 'browser-document-cookie-check',
      note: 'Cookie name could not be determined from the finding.',
      checks: [check('cookie-name-present', 'failed')],
    };
  }
  let docCheck: HypothesisCheckItem;
  if (!ctx.browser) {
    docCheck = check('document-cookie-readable', 'unverified', 'Browser collector unavailable — JS readability was not tested.');
  } else {
    const url = finding.url || ctx.targetUrl;
    const res = await ctx.browser.getJsVisibleCookieNames(url);
    if (!res.ok) {
      docCheck = check('document-cookie-readable', 'unverified', res.note);
    } else if (res.names.includes(name)) {
      docCheck = check('document-cookie-readable', 'passed', `document.cookie on ${url} exposes "${name}". ${res.note}`);
    } else {
      docCheck = check('document-cookie-readable', 'failed', `document.cookie on ${url} does not include "${name}" (${res.note}).`);
    }
  }
  const sessionPre = preconditionStatus(finding, 'session-cookie-confirmed');
  const sessionCheck = check(
    'session-cookie-confirmed',
    sessionPre === 'verified' ? 'passed' : 'unverified',
    sessionPre === 'verified'
      ? 'Logged-out vs logged-in comparison confirmed this cookie is a session cookie.'
      : 'No logged-out vs logged-in session comparison — the cookie is not confirmed as a session cookie.'
  );
  if (docCheck.status === 'failed') {
    return {
      at,
      status: 'refuted',
      method: 'browser-document-cookie-check',
      note: `Refuted: the finding says cookie "${name}" is missing HttpOnly, but document.cookie in the real browser did not expose it. ${docCheck.evidence || ''}`,
      checks: [docCheck, sessionCheck],
    };
  }
  if (docCheck.status === 'passed' && sessionCheck.status === 'passed') {
    return {
      at,
      status: 'proven',
      method: 'browser-document-cookie-check',
      note: `Proved: cookie "${name}" is readable from JavaScript (document.cookie) and confirmed as a session cookie.`,
      checks: [docCheck, sessionCheck],
    };
  }
  return {
    at,
    status: 'unverified',
    method: 'browser-document-cookie-check',
    note: `${docCheck.status === 'passed' ? `Cookie "${name}" is readable from JavaScript in the real browser` : 'JavaScript readability could not be verified'}, but it is not confirmed as a session cookie — missing HttpOnly alone is an informational flag-hygiene observation, not a demonstrated session risk.`,
    checks: [docCheck, sessionCheck],
  };
}

// ---------------------------------------------------------------------------
// chain proof
// ---------------------------------------------------------------------------

function redirectParamName(redirectFinding: Finding | undefined): string {
  if (!redirectFinding) return 'next';
  try {
    const u = new URL(redirectFinding.url || '');
    for (const [k, v] of u.searchParams) {
      if (/evil\.example/i.test(v)) return k;
    }
  } catch {
    /* ignore */
  }
  const m = (redirectFinding.description || '').match(/parameter\s+"([^"]+)"/i);
  return m ? m[1] : 'next';
}

function authCandidates(ctx: CheckContext): string[] {
  const urls: string[] = [];
  const add = (raw: string | undefined) => {
    if (!raw) return;
    try {
      const u = new URL(raw);
      if (!isHostInScope(u.hostname, ctx.scope)) return;
      const clean = `${u.origin}${u.pathname}`;
      if (!urls.includes(clean)) urls.push(clean);
    } catch {
      /* ignore */
    }
  };
  for (const u of ctx.discovered.urls) {
    if (/\/(login|signin|sign-in|auth|sso|oauth|account\/login|session)\b/i.test(u)) add(u);
  }
  for (const f of ctx.discovered.forms) {
    if (f.inputs.some((i) => i.type === 'password')) {
      add(f.pageUrl);
      add(f.action);
    }
  }
  try {
    const o = new URL(ctx.targetUrl);
    add(`${o.origin}/login`);
    add(`${o.origin}/signin`);
  } catch {
    /* ignore */
  }
  return urls.slice(0, 3);
}

async function proveRedirectChain(ctx: CheckContext, chain: Finding, findings: Finding[]): Promise<HypothesisProof> {
  const at = nowIso();
  const sources = (chain.chain?.from || [])
    .map((id) => findings.find((f) => f.id === id))
    .filter((f): f is Finding => Boolean(f));
  const redirectSource = sources.find((f) => f.category === 'redirect');
  if (!redirectSource) {
    return {
      at,
      status: 'unverified',
      method: 'redirect-auth-flow-proof',
      note: 'No redirect source finding is attached — the auth-flow redirect path cannot be traced.',
      checks: [check('redirect-source-present', 'failed')],
    };
  }
  let redirectProof = redirectSource.hypothesisCheck;
  if (!redirectProof) {
    redirectProof = await proveRedirectFinding(ctx, redirectSource);
    redirectSource.hypothesisCheck = redirectProof;
  }
  const sourceCheck = check(
    'source-open-redirect-proven',
    redirectProof.status === 'proven' ? 'passed' : redirectProof.status === 'refuted' ? 'failed' : 'unverified',
    redirectProof.note
  );
  if (redirectProof.status === 'refuted') {
    return {
      at,
      status: 'refuted',
      method: 'redirect-auth-flow-proof',
      note: `Refuted: the source open redirect was refuted, so this chain has no redirect primitive. ${redirectProof.note}`,
      checks: [sourceCheck],
    };
  }
  const param = redirectParamName(redirectSource);
  const attempts: string[] = [];
  let externalAt = '';
  for (const cand of authCandidates(ctx)) {
    const probe = new URL(cand);
    probe.searchParams.set(param, EVIL_PROOF_URL);
    const probeUrl = probe.toString();
    const trace = await traceRedirects(ctx, probeUrl);
    attempts.push(`${probeUrl} → ${trace.externalUrl ? `EXTERNAL ${trace.externalUrl}` : `${trace.hops.map((h) => `HTTP ${h.status}${h.location ? ` → ${h.location}` : ''}`).join(' | ') || 'no response'}`}`);
    if (trace.externalUrl) {
      externalAt = trace.externalUrl;
      break;
    }
  }
  const authCheck = check(
    `auth-url-redirects-externally (${param})`,
    externalAt ? 'passed' : 'unverified',
    attempts.length
      ? `Probed auth URLs:\n${attempts.join('\n')}${externalAt ? '' : '\nNo unauthenticated redirect to evil.example observed — post-login redirect handling could not be tested without an account.'}`
      : 'No login/signin/auth URL discovered to test.'
  );
  const checks = [sourceCheck, authCheck];
  if (sourceCheck.status === 'passed' && authCheck.status === 'passed') {
    return {
      at,
      status: 'proven',
      method: 'redirect-auth-flow-proof',
      note: `Proved: the redirect parameter sends an authentication URL to the external destination (${externalAt}). Note: token/authorization-code interception after login was not separately demonstrated.`,
      checks,
    };
  }
  return {
    at,
    status: 'unverified',
    method: 'redirect-auth-flow-proof',
    note: `Open redirect source is ${redirectProof.status}, but the auth-flow external redirect was not observed unauthenticated. ${authCheck.evidence || ''}`,
    checks,
  };
}

async function proveXssCookieChain(ctx: CheckContext, chain: Finding, findings: Finding[]): Promise<HypothesisProof> {
  const at = nowIso();
  const sources = (chain.chain?.from || [])
    .map((id) => findings.find((f) => f.id === id))
    .filter((f): f is Finding => Boolean(f));
  const xssFindings = findings.filter((f) => ['xss', 'domxss'].includes(f.category) && f.emit !== false);
  const executedXss = xssFindings.find((f) => f.impactDemonstrated && f.verified && !f.hypothesis);
  const xssCheck = check(
    'xss-execution-demonstrated',
    executedXss ? 'passed' : 'unverified',
    executedXss
      ? `XSS execution finding: [${executedXss.severity}] ${executedXss.title}`
      : xssFindings.length
        ? `${xssFindings.length} XSS signal(s) found but impact/execution was not demonstrated (${xssFindings.map((f) => f.title).slice(0, 2).join('; ')}).`
        : 'No reflected or DOM XSS finding in this audit — the chain depends on an XSS that was not demonstrated.'
  );
  let cookieCheck: HypothesisCheckItem = check('non-httponly-cookie-js-readable', 'unverified', 'No cookie source finding to test.');
  let sessionCheck: HypothesisCheckItem = check('cookie-is-session-cookie', 'unverified', 'No cookie source finding.');
  const cookieSource = sources.find((f) => f.category === 'cookies');
  if (cookieSource) {
    let cp = cookieSource.hypothesisCheck;
    if (!cp) {
      cp = await proveCookieFinding(ctx, cookieSource);
      cookieSource.hypothesisCheck = cp;
    }
    const doc = cp.checks.find((c) => c.name === 'document-cookie-readable');
    cookieCheck = check(
      'non-httponly-cookie-js-readable',
      doc?.status === 'passed' ? 'passed' : doc?.status === 'failed' ? 'failed' : 'unverified',
      doc?.evidence || cp.note
    );
    const sess = cp.checks.find((c) => c.name === 'session-cookie-confirmed');
    sessionCheck = check(
      'cookie-is-session-cookie',
      sess?.status === 'passed' ? 'passed' : 'unverified',
      sess?.evidence || 'Session cookie was not confirmed by a logged-in vs logged-out comparison.'
    );
  }
  const checks = [xssCheck, cookieCheck, sessionCheck];
  if (xssCheck.status === 'passed' && cookieCheck.status === 'passed' && sessionCheck.status === 'passed') {
    return {
      at,
      status: 'proven',
      method: 'xss-session-chain-proof',
      note: 'Proved: XSS execution was demonstrated, the cookie is readable from JavaScript in the real browser, and the cookie is a confirmed session cookie.',
      checks,
    };
  }
  return {
    at,
    status: 'unverified',
    method: 'xss-session-chain-proof',
    note: `Unverified: ${xssCheck.status === 'passed' ? 'XSS execution is demonstrated' : 'no XSS execution was demonstrated'}; ${cookieCheck.status === 'passed' ? 'the cookie is JS-readable' : 'cookie JS readability is unverified'}; ${sessionCheck.status === 'passed' ? 'session cookie confirmed' : 'cookie is not confirmed as a session cookie'}.`,
    checks,
  };
}

export async function proveChainFinding(ctx: CheckContext, chain: Finding, findings: Finding[]): Promise<HypothesisProof> {
  const at = nowIso();
  const sources = (chain.chain?.from || [])
    .map((id) => findings.find((f) => f.id === id))
    .filter((f): f is Finding => Boolean(f));
  if (sources.length === 0) {
    return {
      at,
      status: 'unverified',
      method: 'source-precondition-review',
      note: 'No source findings are attached to this chain.',
      checks: [check('source-findings-present', 'failed')],
    };
  }
  const refutedSources = sources.filter(
    (f) => f.hypothesisCheck?.status === 'refuted' || (f.emit === false && f.status === 'false-positive' && f.tags.includes('hypothesis-refuted'))
  );
  if (refutedSources.length) {
    return {
      at,
      status: 'refuted',
      method: 'source-precondition-review',
      note: `Refuted: source finding(s) were refuted: ${refutedSources.map((f) => `"${f.title}"`).join(', ')}. The chain no longer has its required primitive.`,
      checks: [
        check(
          'source-findings-not-refuted',
          'failed',
          refutedSources.map((f) => `${f.title}: ${f.hypothesisCheck?.note || 'refuted'}`).join('\n')
        ),
      ],
    };
  }
  const text = `${chain.title} ${chain.description || ''} ${(chain.chain?.steps || []).join(' ')} ${sources.map((f) => `${f.category} ${f.title}`).join(' ')}`.toLowerCase();
  const mentionsRedirectAuth =
    /redirect|oauth|sso|token/.test(text) &&
    (sources.some((f) => f.category === 'redirect') || /oauth|sso|login|auth/.test(text));
  if (mentionsRedirectAuth) return proveRedirectChain(ctx, chain, findings);
  if (/xss|session hijack|non-httponly|missing csp|cookie/.test(text)) return proveXssCookieChain(ctx, chain, findings);

  const checks: HypothesisCheckItem[] = sources.map((f) => {
    const pre = f.preconditions || [];
    const allVerified = pre.length > 0 && pre.every((p) => p.status === 'verified');
    const passed = Boolean(f.verified && f.impactDemonstrated && !f.hypothesis && allVerified && f.emit !== false);
    return check(
      `source: [${f.severity}] ${f.title.slice(0, 90)}`,
      passed ? 'passed' : 'unverified',
      `preconditions: ${pre.map((p) => `${p.name}=${p.status}`).join(', ') || 'none'}; impactDemonstrated=${Boolean(f.impactDemonstrated)}; hypothesis=${Boolean(f.hypothesis)}`
    );
  });
  const allPassed = checks.every((c) => c.status === 'passed');
  return {
    at,
    status: 'unverified',
    method: 'source-precondition-review',
    note: allPassed
      ? 'All source findings are verified, but the combined attack path was not executed end-to-end — remains a hypothesis.'
      : 'At least one source finding is still a hypothesis or has unverified preconditions; the combined attack path was not demonstrated end-to-end.',
    checks,
  };
}

// ---------------------------------------------------------------------------
// apply & batch
// ---------------------------------------------------------------------------

export function applyProofToFinding(finding: Finding, proof: HypothesisProof): void {
  const previousStatus = finding.hypothesisCheck?.status;
  finding.hypothesisCheck = proof;
  const addTag = (t: string) => {
    if (!finding.tags.includes(t)) finding.tags.push(t);
  };
  const removeTag = (t: string) => {
    finding.tags = finding.tags.filter((x) => x !== t);
  };
  if (proof.status === 'refuted') {
    finding.hypothesis = false;
    finding.emit = false;
    if (finding.verifier?.verdict !== 'false-positive') finding.status = 'false-positive';
    removeTag('hypothesis');
    removeTag('hypothesis-proven');
    addTag('hypothesis-refuted');
    return;
  }
  if (proof.status === 'proven') {
    finding.hypothesis = false;
    finding.verified = true;
    finding.impactDemonstrated = true;
    removeTag('hypothesis');
    removeTag('hypothesis-refuted');
    addTag('hypothesis-proven');
    if (finding.chain) {
      finding.chain.kind = 'verified';
      finding.chain.links = (finding.chain.links || []).map((l) => ({
        ...l,
        preconditionStatus: 'verified',
        evidence: `${l.evidence || ''}${l.evidence ? '; ' : ''}prover: ${proof.method} (${proof.status})`,
      }));
    }
    finding.preconditions = (finding.preconditions || []).map((p) => ({
      ...p,
      status: 'verified',
      evidence: `${p.evidence || ''}${p.evidence ? '; ' : ''}prover: ${proof.method} (${proof.status})`,
    }));
    if (finding.verifier?.verdict !== 'false-positive') {
      finding.emit = true;
      if (finding.status === 'false-positive' && previousStatus === 'refuted') finding.status = 'open';
    }
    if (finding.confidence === 'low' || finding.confidence === 'confirmed') finding.confidence = 'medium';
    return;
  }
  // unverified
  finding.hypothesis = true;
  addTag('hypothesis');
  addTag('hypothesis-unverified');
  removeTag('hypothesis-refuted');
  removeTag('hypothesis-proven');
}

export function proofPatch(finding: Finding): Partial<Finding> {
  return {
    emit: finding.emit,
    status: finding.status,
    hypothesis: finding.hypothesis,
    verified: finding.verified,
    impactDemonstrated: finding.impactDemonstrated,
    confidence: finding.confidence,
    tags: finding.tags,
    preconditions: finding.preconditions,
    chain: finding.chain,
    hypothesisCheck: finding.hypothesisCheck,
  };
}

export interface ProverResult {
  finding: Finding;
  proof: HypothesisProof;
}

function defaultProverTargets(findings: Finding[]): Finding[] {
  return findings.filter(
    (f) =>
      f.category === 'redirect' ||
      (f.category === 'cookies' && (f.hypothesis || Boolean(f.hypothesisCheck))) ||
      (f.category === 'chain' && (f.hypothesis || Boolean(f.hypothesisCheck) || f.chain?.kind !== 'verified'))
  );
}

/**
 * Runs the prover over the selected findings (default: redirect findings, cookie hypotheses and
 * hypothesis chains). Dependencies of selected chains are always included first.
 */
export async function proveFindingsBatch(
  ctx: CheckContext,
  findings: Finding[],
  opts: { ids?: string[] } = {}
): Promise<ProverResult[]> {
  let targets: Finding[];
  if (opts.ids && opts.ids.length) {
    const ids = new Set<string>();
    for (const id of opts.ids) {
      const f = findings.find((x) => x.id === id);
      if (!f) continue;
      ids.add(f.id);
      for (const dep of f.chain?.from || []) ids.add(dep);
    }
    targets = findings.filter(
      (f) => ids.has(f.id) && (f.category === 'chain' || f.category === 'redirect' || f.category === 'cookies')
    );
  } else {
    targets = defaultProverTargets(findings);
  }
  // Process non-chain findings first so chain proofs can read their updated hypothesisCheck.
  targets = [...targets].sort((a, b) => (a.category === 'chain' ? 1 : 0) - (b.category === 'chain' ? 1 : 0));
  const results: ProverResult[] = [];
  for (const f of targets) {
    if (ctx.signal.aborted) break;
    let proof: HypothesisProof;
    try {
      if (f.category === 'redirect') proof = await proveRedirectFinding(ctx, f);
      else if (f.category === 'cookies') proof = await proveCookieFinding(ctx, f);
      else proof = await proveChainFinding(ctx, f, findings);
    } catch (err) {
      proof = {
        at: nowIso(),
        status: 'unverified',
        method: 'prover-error',
        note: `Prover error: ${err instanceof Error ? err.message : String(err)}`,
        checks: [],
      };
    }
    applyProofToFinding(f, proof);
    results.push({ finding: f, proof });
  }
  return results;
}

// ---------------------------------------------------------------------------
// standalone context for the on-demand "Prove hypothesis" API action
// ---------------------------------------------------------------------------

export async function buildStandaloneProverContext(audit: Audit): Promise<{ ctx: CheckContext; close: () => Promise<void> }> {
  const controller = new AbortController();
  const http = new HttpClient({
    log: () => {},
    userAgent: audit.options?.userAgent,
    proxyUrl: audit.options?.proxyUrl,
    signal: controller.signal,
    maxRequests: 60,
    scope: audit.scope,
  });
  let browser: BrowserCollector | null = null;
  try {
    browser = await BrowserCollector.create({
      scope: audit.scope,
      userAgent: audit.options?.userAgent,
      proxyUrl: audit.options?.proxyUrl,
      log: () => {},
    });
    if (browser && audit.options?.auth) {
      await browser.seedAuth(audit.options.auth, audit.targetUrl);
    }
  } catch {
    browser = null;
  }
  const ctx = createContext({
    audit,
    targetUrl: audit.targetUrl,
    http,
    signal: controller.signal,
    log: () => {},
    addFinding: async (_f: NewFinding) => null,
    addAsset: async () => {},
    browser: browser || undefined,
    browserCaptureEnabled: Boolean(browser),
  });
  return {
    ctx,
    close: async () => {
      if (browser) await browser.close().catch(() => {});
    },
  };
}
