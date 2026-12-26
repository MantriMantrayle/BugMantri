import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Audit, Finding, FindingPrecondition } from '../lib/types';
import {
  byteLength,
  classifyResponse,
  extractDomMarker,
  isEdgeChallenge,
  sha256Hex,
  type EvidenceSample,
} from '../lib/engine/evidence';
import {
  applyTriageAndPolicy,
  cvssBaseScore,
  finalizeFinding,
  type TriageResult,
} from '../lib/engine/policy';
import { evaluateHeaders, headersFindingRequired } from '../lib/engine/validators/headers';
import { findClientRedirect, parseExternalRedirect } from '../lib/engine/validators/redirect';
import { applyProofToFinding } from '../lib/engine/prover';
import type { HypothesisProof } from '../lib/types';
import { evaluateCookies, parseSetCookie } from '../lib/engine/validators/cookies';
import { evaluateTls } from '../lib/engine/validators/tls';
import { evaluateCors, type CorsValidationInput } from '../lib/engine/validators/cors';
import { CHAIN_RULES, validateChain } from '../lib/engine/chainValidator';
import { correlateFindings } from '../lib/engine/correlate';
import { reverifyFinding } from '../lib/engine/reverify';
import type { CheckContext, NewFinding } from '../lib/engine/context';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const ATTACKER = 'https://attacker.example';

function makeAudit(over: Partial<Audit> = {}): Audit {
  return {
    id: 'audit-1',
    name: 'Regression audit',
    targetUrl: 'https://www.example.com/',
    scopeText: '',
    outOfScopeText: '',
    description: '',
    scope: { inScope: ['www.example.com', 'example.com'], outOfScope: [], notes: '', source: 'auto' },
    options: { modules: {}, concurrency: 1 },
    status: 'running',
    progress: 0,
    phase: '',
    continuous: false,
    scheduleMinutes: null,
    authorizationConfirmed: true,
    createdAt: new Date().toISOString(),
    ...over,
  };
}

let seq = 0;
function finding(over: Partial<Finding> = {}): Finding {
  seq++;
  return {
    id: `f-${seq}`,
    auditId: 'audit-1',
    title: 'Test finding',
    severity: 'medium',
    cvss: 5.3,
    category: 'headers',
    kind: 'headers',
    technique: 'headers',
    asset: 'https://www.example.com/',
    url: 'https://www.example.com/',
    description: 'Test description',
    impact: 'Test impact',
    remediation: 'Fix it',
    confidence: 'low',
    verified: true,
    evidence: [{ label: 'note', content: 'evidence' }],
    tags: [],
    status: 'open',
    createdAt: new Date().toISOString(),
    ...over,
  };
}

function makeSample(over: Partial<EvidenceSample> = {}): EvidenceSample {
  const body = over.body ?? '<!doctype html><html><head><title>Example Application Portal</title></head><body><h1>Example Application Portal</h1></body></html>';
  return {
    url: 'https://www.example.com/',
    finalUrl: 'https://www.example.com/',
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    setCookies: [],
    rawHeaders: 'HTTP/1.1 200 OK\r\ncontent-type: text/html; charset=utf-8',
    body,
    bodyLength: byteLength(body),
    bodySha256: sha256Hex(body),
    bodyExcerpt: body.slice(0, 500),
    domMarker: 'Example Application Portal',
    collector: 'browser',
    responseSource: 'app',
    responseReasons: ['2xx app-shaped response'],
    request: { method: 'GET', url: 'https://www.example.com/', headers: {} },
    mode: 'request',
    ms: 10,
    cmd: 'curl -sS -k -i https://www.example.com/',
    ...over,
  };
}

function verifiedPrecondition(name = 'app-response-2xx'): FindingPrecondition {
  return { name, status: 'verified', evidence: 'verified in test' };
}

const homepageBody =
  '<!doctype html><html><head><title>Acme Store</title></head><body>' +
  '<h1>Acme Store</h1>'.repeat(1) +
  '<p>' +
  'real application content '.repeat(900) +
  '</p></body></html>';

const viatorChallengeBody =
  '<!doctype html><html><head><title>Please enable JS</title></head><body><p>Please enable JS and cookies to continue. Checking your browser before accessing the site. ' +
  'x'.repeat(620) +
  '</p></body></html>';

const viatorChallenge = {
  status: 403,
  headers: {
    server: 'DataDome',
    'content-type': 'text/html; charset=utf-8',
    'access-control-allow-origin': ATTACKER,
    'access-control-allow-credentials': 'true',
  },
  body: viatorChallengeBody,
};

// ---------------------------------------------------------------------------
// 1. Response classification + Viator CORS regression
// ---------------------------------------------------------------------------

test('classifier: DataDome 403 778-byte "Please enable JS" is an edge challenge', () => {
  assert.ok(byteLength(viatorChallengeBody) > 700 && byteLength(viatorChallengeBody) < 1400, 'fixture should be ~778 bytes');
  const cls = classifyResponse(viatorChallenge, { expectAppPage: true });
  assert.equal(cls.source, 'edge-challenge');
  assert.ok(cls.reasons.some((r) => /DataDome|Please enable JS|HTTP 403/i.test(r)));
  assert.equal(isEdgeChallenge(viatorChallenge, { expectAppPage: true }), true);
});

test('classifier: a 2xx app-shaped page is APP even behind an edge proxy header', () => {
  const appRes = {
    status: 200,
    headers: { server: 'cloudflare', 'content-type': 'text/html; charset=utf-8' },
    body: homepageBody,
  };
  assert.equal(classifyResponse(appRes, { expectAppPage: true }).source, 'app');
});

test('classifier: Cloudflare challenge body with 503 is EDGE', () => {
  const cf = {
    status: 503,
    headers: { server: 'cloudflare', 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
    body: '<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>',
  };
  assert.equal(classifyResponse(cf, { expectAppPage: true }).source, 'edge-challenge');
});

test('Viator regression: 403 DataDome response with ACAO+ACAC produces NO CORS finding', () => {
  // APP 200 has no Access-Control-* headers. Even if the challenge page reflected ACAO+ACAC,
  // it must never be used because its sample is edge-challenge (and a 2xx APP without headers has none).
  const appNoCors = {
    url: 'https://www.example.com/',
    status: 200,
    headers: { 'content-type': 'text/html' },
    body: homepageBody,
    responseSource: 'app' as const,
    collector: 'browser' as const,
  };
  const challengeWithCors = {
    url: 'https://www.example.com/',
    status: 403,
    headers: viatorChallenge.headers,
    body: viatorChallengeBody,
    responseSource: 'edge-challenge' as const,
    collector: 'browser' as const,
  };
  const baseInput: Omit<CorsValidationInput, 'reflected'> = {
    targetUrl: 'https://www.example.com/',
    isHttps: true,
    attackerOrigin: ATTACKER,
    sessionProbe: { withStatus: 200, withoutStatus: 401, withResponseSource: 'app', withoutResponseSource: 'app' },
    sessionCookie: { name: 'sid', sameSite: 'None', secure: true, confirmedSession: true },
    authenticatedBody: { contentType: 'application/json', bodyLength: 120, isAppData: true },
    poc: { ran: true, origin: ATTACKER, readable: true, status: 200, reproductions: 2 },
  };
  assert.equal(evaluateCors({ ...baseInput, reflected: appNoCors }).length, 0);
  assert.equal(evaluateCors({ ...baseInput, reflected: challengeWithCors }).length, 0);
});

// ---------------------------------------------------------------------------
// 2. Security headers regression
// ---------------------------------------------------------------------------

test('headers regression: CSP frame-ancestors + XFO SAMEORIGIN + HSTS page produces NO missing/framable finding', () => {
  const sample = {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "frame-ancestors 'self' *.x.com:*",
      'x-frame-options': 'SAMEORIGIN',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'geolocation=()',
    },
    body: homepageBody,
    responseSource: 'app' as const,
  };
  const r = evaluateHeaders(sample, 'https://www.example.com/');
  assert.equal(r.eligible, true);
  assert.equal(r.hasCsp, true, 'a CSP containing only frame-ancestors is still a CSP');
  assert.equal(r.framable, false);
  assert.deepEqual(r.coreMissing, []);
  assert.equal(headersFindingRequired(sample, 'https://www.example.com/'), false);
});

test('headers regression: CSP with only frame-ancestors counts as CSP even without XFO', () => {
  const sample = {
    status: 200,
    headers: {
      'content-type': 'text/html',
      'content-security-policy': "frame-ancestors 'self' *.x.com:*",
      'strict-transport-security': 'max-age=31536000',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'permissions-policy': 'camera=()',
    },
    body: homepageBody,
    responseSource: 'app' as const,
  };
  const r = evaluateHeaders(sample, 'https://www.example.com/');
  assert.equal(r.hasCsp, true);
  assert.equal(r.framable, false);
  assert.deepEqual(r.coreMissing, []);
});

test('headers regression: a challenge-page sample never produces a headers finding', () => {
  const sample = { ...viatorChallenge, responseSource: 'edge-challenge' as const };
  const r = evaluateHeaders(sample, 'https://www.example.com/');
  assert.equal(r.eligible, false);
  assert.equal(headersFindingRequired(sample, 'https://www.example.com/'), false);
});

test('headers: frame-ancestors * with XFO SAMEORIGIN is framable (CSP wins) and stays low via policy', () => {
  const sample = {
    status: 200,
    headers: {
      'content-type': 'text/html',
      'content-security-policy': "frame-ancestors *",
      'x-frame-options': 'SAMEORIGIN',
      'strict-transport-security': 'max-age=31536000',
    },
    body: homepageBody,
    responseSource: 'app' as const,
  };
  const r = evaluateHeaders(sample, 'https://www.example.com/');
  assert.equal(r.framable, true);
  assert.ok(r.coreMissing.includes('X-Frame-Options / frame-ancestors'));
});

// ---------------------------------------------------------------------------
// 3. Wildcard CORS regression: ACAO:* + ACAC:true => informational at most
// ---------------------------------------------------------------------------

test('CORS regression: ACAO: * + ACAC: true is informational at most, never credentialed', () => {
  const drafts = evaluateCors({
    targetUrl: 'https://www.example.com/',
    isHttps: true,
    attackerOrigin: ATTACKER,
    reflected: {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'access-control-allow-credentials': 'true',
      },
      body: '{"ok":true}',
      responseSource: 'app',
      collector: 'browser',
    },
  });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].variant, 'wildcard');
  assert.equal(drafts[0].severity, 'info');
  assert.equal(drafts[0].impactDemonstrated, false);
  assert.ok(drafts[0].tags.includes('wildcard'));
  assert.ok(drafts[0].tags.includes('acao-star-with-credentials'));
  assert.equal(drafts[0].preconditions.every((p) => p.status === 'verified'), true);
});

// ---------------------------------------------------------------------------
// 4. Cookie regression: datadome missing HttpOnly => informational / by design
// ---------------------------------------------------------------------------

test('cookie regression: datadome cookie without HttpOnly is informational / by design', () => {
  const raw = 'datadome=abc123; Path=/; Max-Age=31536000; SameSite=None; Secure';
  const parsed = parseSetCookie(raw);
  assert.equal(parsed.name, 'datadome');
  assert.equal(parsed.httpOnly, false);
  assert.equal(parsed.secure, true);
  assert.equal(parsed.sameSite, 'None');
  const { drafts } = evaluateCookies(
    { status: 200, responseSource: 'app', setCookies: [raw] },
    { isHttps: true }
  );
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].severity, 'info');
  assert.equal(drafts[0].thirdParty, true);
  assert.ok(drafts[0].tags.includes('by-design'));
  assert.ok(!/session/i.test(drafts[0].title), 'must not call the datadome cookie a session cookie');
  assert.ok(/by design|not a session secret/i.test(`${drafts[0].description} ${drafts[0].impact}`));
});

test('cookie regression: missing SameSite alone is not a finding; missing HttpOnly alone is informational', () => {
  const sameSiteOnly = evaluateCookies(
    { status: 200, responseSource: 'app', setCookies: ['prefs=1; Path=/; HttpOnly; Secure'] },
    { isHttps: true }
  );
  assert.equal(sameSiteOnly.drafts.length, 0);
  assert.equal(sameSiteOnly.skipped.length, 1);

  const httpOnlyOnly = evaluateCookies(
    { status: 200, responseSource: 'app', setCookies: ['prefs=1; Path=/; Secure; SameSite=Lax'] },
    { isHttps: true }
  );
  assert.equal(httpOnlyOnly.drafts.length, 1);
  assert.equal(httpOnlyOnly.drafts[0].severity, 'info');
  assert.ok(httpOnlyOnly.drafts[0].tags.includes('httponly-only'));
});

test('cookies: edge-challenge sample produces no cookie drafts', () => {
  const { drafts } = evaluateCookies(
    { status: 403, responseSource: 'edge-challenge', setCookies: ['datadome=1; Path=/'] },
    { isHttps: true }
  );
  assert.equal(drafts.length, 0);
});

// ---------------------------------------------------------------------------
// 5. TLS regression: 30-day ACME cert with >7 days left => no finding
// ---------------------------------------------------------------------------

test('TLS regression: 30-day ACME certificate with >7 days left produces no finding', () => {
  const now = Date.now();
  const drafts = evaluateTls({
    subject: 'CN=www.example.com',
    issuer: "CN=R10,O=Let's Encrypt,C=US",
    notBefore: new Date(now - 10 * 86_400_000),
    notAfter: new Date(now + 20 * 86_400_000),
    daysLeft: 20,
    validityDays: 30,
  });
  assert.equal(drafts.length, 0);
});

test('TLS: expiry within 7 days or already expired is Low; self-signed is Low', () => {
  const soon = evaluateTls({ subject: 'CN=example.com', issuer: 'CN=Trusted CA', daysLeft: 3 });
  assert.equal(soon.length, 1);
  assert.equal(soon[0].severity, 'low');
  const expired = evaluateTls({ subject: 'CN=example.com', issuer: 'CN=Trusted CA', daysLeft: -2 });
  assert.equal(expired.length, 1);
  assert.equal(expired[0].severity, 'low');
  const selfSigned = evaluateTls({ subject: 'CN=example.com', issuer: 'CN=example.com', daysLeft: 30 });
  assert.equal(selfSigned.some((d) => /self-signed/i.test(d.title)), true);
  assert.equal(selfSigned.every((d) => d.severity === 'low'), true);
});

// ---------------------------------------------------------------------------
// 6. CORS validator preconditions
// ---------------------------------------------------------------------------

function baseCorsInput(over: Partial<CorsValidationInput> = {}): CorsValidationInput {
  return {
    targetUrl: 'https://www.example.com/api/me',
    isHttps: true,
    attackerOrigin: ATTACKER,
    reflected: {
      url: 'https://www.example.com/api/me',
      status: 200,
      headers: {
        'content-type': 'application/json',
        'access-control-allow-origin': ATTACKER,
        'access-control-allow-credentials': 'true',
      },
      body: '{"email":"user@example.com"}',
      responseSource: 'app',
      collector: 'browser',
    },
    sessionProbe: { withStatus: 200, withoutStatus: 401, withResponseSource: 'app', withoutResponseSource: 'app' },
    sessionCookie: { name: 'sid', sameSite: 'None', secure: true, confirmedSession: true },
    authenticatedBody: { contentType: 'application/json', bodyLength: 28, isAppData: true },
    poc: { ran: true, origin: ATTACKER, readable: true, status: 200, reproductions: 2 },
    ...over,
  };
}

test('CORS: all 7 preconditions verified + 2 reproduction PoC → demonstrated finding', () => {
  const drafts = evaluateCors(baseCorsInput());
  assert.equal(drafts.length, 1);
  const d = drafts[0];
  assert.equal(d.variant, 'credentialed-reflection');
  assert.equal(d.hypothesis, false);
  assert.equal(d.impactDemonstrated, true);
  assert.equal(d.confidence, 'high');
  assert.equal(d.reproductions, 2);
  assert.equal(d.severity, 'medium');
  assert.equal(d.cvss, 6.5);
  assert.equal(d.preconditions.length, 7);
  assert.equal(d.preconditions.every((p) => p.status === 'verified'), true);
});

test('CORS: header-only evidence with reflection+credentials (no browser PoC) → hypothesis capped Low', () => {
  const drafts = evaluateCors(baseCorsInput({ poc: null, sessionProbe: null, sessionCookie: null, authenticatedBody: null }));
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].hypothesis, true);
  assert.equal(drafts[0].severity, 'low');
  assert.equal(drafts[0].impactDemonstrated, false);
  assert.equal(drafts[0].confidence, 'low');
  assert.ok(drafts[0].preconditions.some((p) => p.name === 'browser-poc-readable' && p.status === 'unverified'));
});

test('CORS: SameSite=Lax session cookie means a cross-site fetch does not carry it → no finding', () => {
  const drafts = evaluateCors(
    baseCorsInput({ sessionCookie: { name: 'sid', sameSite: 'Lax', secure: true, confirmedSession: true } })
  );
  assert.equal(drafts.length, 0);
});

test('CORS: endpoint that answers without a session fails "session-required" → no finding', () => {
  const drafts = evaluateCors(
    baseCorsInput({ sessionProbe: { withStatus: 200, withoutStatus: 200, withResponseSource: 'app', withoutResponseSource: 'app' } })
  );
  assert.equal(drafts.length, 0);
});

test('CORS: browser PoC cannot read the body → no finding', () => {
  const drafts = evaluateCors(
    baseCorsInput({ poc: { ran: true, origin: ATTACKER, readable: false, reproductions: 0, error: 'blocked by CORS' } })
  );
  assert.equal(drafts.length, 0);
});

test('CORS: reflection without Access-Control-Allow-Credentials: true → no credentialed finding', () => {
  const input = baseCorsInput();
  input.reflected = {
    ...input.reflected,
    headers: { ...input.reflected.headers, 'access-control-allow-credentials': 'false' },
  };
  assert.equal(evaluateCors(input).length, 0);
});

test('CORS null-origin without a browser PoC is informational at most', () => {
  const drafts = evaluateCors(
    baseCorsInput({
      nullOrigin: {
        status: 200,
        headers: { 'access-control-allow-origin': 'null', 'access-control-allow-credentials': 'true', 'content-type': 'application/json' },
        body: '{"ok":true}',
        responseSource: 'app',
        collector: 'browser',
      },
      nullPoc: null,
    })
  );
  const nullDraft = drafts.find((d) => d.variant === 'null-origin');
  assert.ok(nullDraft);
  assert.equal(nullDraft!.severity, 'info');
  assert.equal(nullDraft!.hypothesis, true);
  assert.ok(nullDraft!.tags.includes('null-origin'));
});

// ---------------------------------------------------------------------------
// 7. Chain validator regression
// ---------------------------------------------------------------------------

function fakeCtx(created: Finding[], loginDetected = false): CheckContext {
  return {
    discovered: {
      urls: new Set<string>(),
      params: new Map(),
      forms: [],
      tech: [],
      cookies: new Set<string>(),
      loginDetected,
      subdomains: new Set<string>(),
      titles: {},
    },
    targetUrl: 'https://www.example.com/',
    addFinding: async (nf: NewFinding) => {
      const f = { ...(nf as Finding), id: `chain-${created.length + 1}`, auditId: 'audit-1', createdAt: new Date().toISOString(), status: 'open' } as Finding;
      created.push(f);
      return f;
    },
  } as unknown as CheckContext;
}

test('chain regression: two unrelated findings on the same URL produce NO chain', async () => {
  const xss = finding({ category: 'xss', kind: 'xss', url: 'https://www.example.com/search?q=1' });
  const tls = finding({ category: 'tls', kind: 'tls', title: 'TLS certificate expires in 3 days', verified: true });
  const created: Finding[] = [];
  const chains = await correlateFindings(fakeCtx(created), [xss, tls]);
  assert.equal(chains.length, 0);
  assert.equal(created.length, 0);
});

test('chain: related XSS + confirmed non-HttpOnly session cookie → hypothesis with declared links, capped Medium', async () => {
  const xss = finding({
    category: 'xss',
    kind: 'xss',
    title: 'Reflected XSS via parameter "q"',
    severity: 'medium',
    cvss: 6.1,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
    impactDemonstrated: false,
    hypothesis: true,
    collector: 'browser',
    responseSource: 'app',
    preconditions: [
      verifiedPrecondition('app-response-2xx'),
      { name: 'browser-execution-poc', status: 'unverified', evidence: 'reflection only; no browser execution demonstrated' },
    ],
  });
  const cookie = finding({
    category: 'cookies',
    kind: 'cookie',
    title: 'Session cookie "sid" missing HttpOnly, Secure',
    severity: 'low',
    cvss: 3.7,
    tags: ['cookies', 'confirmed-session', 'httponly', 'secure'],
    collector: 'browser',
    responseSource: 'app',
    preconditions: [verifiedPrecondition('app-response-2xx')],
  });
  const created: Finding[] = [];
  const chains = await correlateFindings(fakeCtx(created), [xss, cookie]);
  assert.equal(chains.length, 1);
  const chain = chains[0];
  assert.equal(chain.category, 'chain');
  assert.equal(chain.chain?.kind, 'hypothesis');
  assert.equal(chain.chain?.links?.length, 2);
  assert.ok(chain.chain?.links?.every((l) => ['verified', 'unverified', 'failed'].includes(l.preconditionStatus)));
  assert.ok((chain.chain?.steps?.length || 0) >= 3);
  assert.ok(chain.preconditions?.some((p) => p.status === 'unverified'));

  const finalized = finalizeFinding(chain, { audit: makeAudit(), matchedSample: null, nowIso: () => new Date().toISOString(), newId: () => 'x' });
  assert.equal(finalized.drop, false);
  assert.equal(finalized.finding.hypothesis, true);
  assert.equal(finalized.finding.severity, 'medium');
  assert.ok(finalized.finding.cvss <= 6.9);
});

test('chain: validator rejects a rule when a required primitive/role is missing (no URL coincidence)', () => {
  const v = validateChain('xss-session-hijack', [
    { role: 'A', primitive: CHAIN_RULES['xss-session-hijack'].required[0].primitive, finding: finding({ category: 'tls' }) },
  ]);
  assert.equal(v.emit, false);
  const wrongPrimitive = validateChain('xss-session-hijack', [
    { role: 'A', primitive: 'something unrelated', finding: finding({ category: 'xss' }) },
    { role: 'B', primitive: CHAIN_RULES['xss-session-hijack'].required[1].primitive, finding: finding({ category: 'cookies' }) },
  ]);
  assert.equal(wrongPrimitive.emit, false);
});

test('chain: CORS + session chain is verified only when the CORS finding has the browser PoC and all 7 preconditions verified', async () => {
  const preconditions: FindingPrecondition[] = [
    verifiedPrecondition('app-response-2xx'),
    verifiedPrecondition('acao-exact-origin-match'),
    verifiedPrecondition('acac-true'),
    verifiedPrecondition('sensitive-data-when-authenticated'),
    verifiedPrecondition('session-required'),
    verifiedPrecondition('cookie-sent-cross-site'),
    verifiedPrecondition('browser-poc-readable'),
  ];
  const cors = finding({
    category: 'cors',
    kind: 'cors',
    title: 'CORS reflects arbitrary Origin with credentials — browser PoC reads authenticated data',
    severity: 'medium',
    cvss: 6.5,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N',
    verified: true,
    impactDemonstrated: true,
    hypothesis: false,
    confidence: 'high',
    reproductions: 2,
    collector: 'browser',
    responseSource: 'app',
    tags: ['cors', 'credentialed-reflection', 'browser-poc', 'high-impact'],
    preconditions,
    url: 'https://www.example.com/api/me',
  });
  const created: Finding[] = [];
  const chains = await correlateFindings(fakeCtx(created), [cors]);
  assert.equal(chains.length, 1);
  assert.equal(chains[0].chain?.kind, 'verified');
  assert.equal(chains[0].hypothesis, false);
  assert.equal(chains[0].preconditions?.every((p) => p.status === 'verified'), true);
});

// ---------------------------------------------------------------------------
// 8. Severity caps, CVSS, UI:R and the verifier gate
// ---------------------------------------------------------------------------

test('CVSS 3.1 base score: known vectors', () => {
  assert.equal(cvssBaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 9.8);
  assert.equal(cvssBaseScore('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N'), 6.5);
  assert.equal(cvssBaseScore('not-a-vector'), null);
});

test('policy: undemonstrated impact caps at 6.5 / Medium even with a high vector', () => {
  const sample = makeSample();
  const f = finding({
    category: 'ssrf',
    kind: 'ssrf',
    title: 'SSRF in url parameter',
    severity: 'high',
    cvss: 8.2,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:N/A:N',
    impactDemonstrated: false,
    hypothesis: false,
    collector: 'browser',
    responseSource: 'app',
    preconditions: [verifiedPrecondition('app-response-2xx'), verifiedPrecondition('response-not-edge-challenge')],
    evidence: [{ label: 'Curl command (reproduce)', content: sample.cmd }],
  });
  const res = finalizeFinding(f, { audit: makeAudit(), matchedSample: sample, nowIso: () => new Date().toISOString(), newId: () => 'x' });
  assert.equal(res.drop, false);
  assert.ok(['medium', 'low', 'info'].includes(res.finding.severity));
  assert.ok(res.finding.cvss <= 6.5, `cvss was ${res.finding.cvss}`);
});

test('policy: missing security headers are hygiene capped at Low (P5)', () => {
  const f = finding({
    category: 'headers',
    kind: 'headers',
    title: 'Missing security headers (4)',
    severity: 'high',
    cvss: 8.0,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:N',
    impactDemonstrated: false,
    preconditions: [verifiedPrecondition('app-response-2xx')],
  });
  const res = finalizeFinding(f, { audit: makeAudit(), matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' });
  assert.equal(res.finding.severity, 'low');
  assert.ok(res.finding.cvss <= 3.9);
});

test('policy: UI:R is enforced on visit-based categories and the vector is rescored', () => {
  const f = finding({
    category: 'xss',
    kind: 'xss',
    title: 'Reflected XSS',
    severity: 'medium',
    cvss: 6.4,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:L/I:L/A:N',
    impactDemonstrated: true,
    hypothesis: false,
    collector: 'browser',
    responseSource: 'app',
    preconditions: [verifiedPrecondition('app-response-2xx')],
  });
  const res = finalizeFinding(f, { audit: makeAudit(), matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' });
  assert.ok(res.finding.cvssVector?.includes('UI:R'));
  assert.ok(!res.finding.cvssVector?.includes('UI:N'));
  assert.equal(res.finding.cvss, cvssBaseScore(res.finding.cvssVector));
});

test('policy: unverified precondition makes it a hypothesis capped at Medium with low confidence', () => {
  const f = finding({
    category: 'ssrf',
    kind: 'ssrf',
    title: 'SSRF candidate',
    severity: 'high',
    cvss: 8.2,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:N/A:N',
    impactDemonstrated: true,
    hypothesis: false,
    collector: 'browser',
    responseSource: 'app',
    preconditions: [
      verifiedPrecondition('app-response-2xx'),
      { name: 'metadata-content-confirmed', status: 'unverified', evidence: 'not seen' },
    ],
  });
  const res = finalizeFinding(f, { audit: makeAudit(), matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' });
  assert.equal(res.finding.hypothesis, true);
  assert.ok(['medium', 'low', 'info'].includes(res.finding.severity));
  assert.equal(res.finding.confidence, 'low');
  assert.ok(res.finding.tags.includes('hypothesis'));
});

test('policy: Critical requires an end-to-end demonstration reproduced at least twice', () => {
  const base = finding({
    category: 'ssrf',
    kind: 'ssrf',
    title: 'High-impact issue',
    severity: 'critical',
    cvss: 9.8,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    impactDemonstrated: true,
    hypothesis: false,
    verified: true,
    collector: 'browser',
    responseSource: 'app',
    preconditions: [verifiedPrecondition('app-response-2xx')],
    reproductions: 0,
  });
  const once = finalizeFinding(base, { audit: makeAudit(), matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' }).finding;
  assert.equal(once.severity, 'high');
  assert.ok(once.cvss <= 8.9);

  const twice = finalizeFinding(
    { ...base, reproductions: 2, tags: ['browser-poc'] },
    { audit: makeAudit(), matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' }
  ).finding;
  assert.equal(twice.confidence, 'high');
  assert.equal(twice.severity, 'critical');
});

test('policy: edge-challenge sample / failed precondition / TLS far-from-expiry are dropped (kill list)', () => {
  const edge = makeSample({
    responseSource: 'edge-challenge',
    responseReasons: ['server: DataDome with non-app body shape'],
    status: 403,
    headers: { 'content-type': 'text/html', server: 'DataDome' },
  });
  const headersFinding = finding({
    category: 'headers',
    kind: 'headers',
    title: 'Missing security headers (3)',
    preconditions: [verifiedPrecondition('app-response-2xx')],
  });
  assert.equal(
    finalizeFinding(headersFinding, { audit: makeAudit(), matchedSample: edge, nowIso: () => new Date().toISOString(), newId: () => 'x' }).drop,
    true
  );

  const failed = finalizeFinding(
    finding({ preconditions: [{ name: 'session-required', status: 'failed', evidence: 'public endpoint' }], category: 'cors', kind: 'cors' }),
    { audit: makeAudit(), matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' }
  );
  assert.equal(failed.drop, true);

  const tls = finalizeFinding(
    finding({ category: 'tls', kind: 'tls', title: 'TLS certificate expires in 14 days', preconditions: [verifiedPrecondition('cert')] }),
    { audit: makeAudit(), matchedSample: null, nowIso: () => new Date().toISOString(), newId: () => 'x' }
  );
  assert.equal(tls.drop, true);
});

test('policy: program exclusion list marks excluded categories informational', () => {
  const audit = makeAudit({ plan: { avoid: ['No missing security headers or clickjacking reports'] } });
  const f = finding({
    category: 'headers',
    kind: 'headers',
    title: 'Missing security headers (3)',
    severity: 'low',
    cvss: 3.1,
    preconditions: [verifiedPrecondition('app-response-2xx')],
  });
  const res = finalizeFinding(f, { audit, matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' });
  assert.equal(res.drop, false);
  assert.equal(res.finding.severity, 'info');
  assert.equal(res.finding.cvss, 0);
  assert.ok(res.finding.tags.includes('excluded-by-program'));
});

test('verifier gate: false-positive → emit:false held; needs-review → downgraded one band, once', () => {
  const audit = makeAudit();
  const f = finalizeFinding(
    finding({
      category: 'xss',
      kind: 'xss',
      title: 'Reflected XSS via parameter q',
      severity: 'medium',
      cvss: 6.1,
      cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
      impactDemonstrated: true,
      hypothesis: false,
      collector: 'browser',
      responseSource: 'app',
      preconditions: [verifiedPrecondition('app-response-2xx')],
    }),
    { audit, matchedSample: makeSample(), nowIso: () => new Date().toISOString(), newId: () => 'x' }
  ).finding;
  assert.equal(f.severity, 'medium');

  const triageNeedsReview: TriageResult = {
    verdict: 'needs-review',
    severitySuggestion: 'medium',
    summary: 'Precondition unverified',
    remediation: 'Verify',
    model: 'test-model',
  };
  const gated1 = applyTriageAndPolicy(f, audit, triageNeedsReview, () => new Date().toISOString());
  assert.equal(gated1.patch.severity, 'low');
  assert.ok((gated1.patch.cvss || 0) <= 3.9);
  assert.equal(gated1.patch.verifier?.applied, 'downgraded-one-band');
  assert.ok(gated1.patch.tags?.includes('needs-review'));

  const again = applyTriageAndPolicy({ ...f, ...gated1.patch } as Finding, audit, triageNeedsReview, () => new Date().toISOString());
  assert.equal(again.patch.severity, 'low', 're-triaging with the same verdict must not downgrade twice');

  const triageFalsePositive: TriageResult = {
    verdict: 'false-positive',
    severitySuggestion: 'info',
    summary: 'Evidence came from a challenge page',
    remediation: 'Re-collect',
    model: 'test-model',
  };
  const held = applyTriageAndPolicy(f, audit, triageFalsePositive, () => new Date().toISOString());
  assert.equal(held.patch.emit, false);
  assert.equal(held.patch.status, 'false-positive');
  assert.equal(held.patch.verifier?.applied, 'held');
  assert.ok(held.patch.tags?.includes('held-false-positive'));
});

// ---------------------------------------------------------------------------
// 9. Re-verification marker rules
// ---------------------------------------------------------------------------

test('DOM marker: unique app content, never the domain name or challenge text', () => {
  const m1 = extractDomMarker('<html><head><title>Acme Portal Dashboard</title></head><body><h1>Welcome back, operator</h1></body></html>', 'example.com');
  assert.equal(m1, 'Acme Portal Dashboard');
  const m2 = extractDomMarker('<html><head><title>example.com</title></head><body><h1>Customer Records Console</h1></body></html>', 'example.com');
  assert.notEqual(m2, 'example.com');
  assert.equal(m2, 'Customer Records Console');
  const m3 = extractDomMarker('<html><head><title>Just a moment...</title></head><body></body></html>', 'example.com');
  assert.notEqual((m3 || '').toLowerCase(), 'just a moment...');
});

test('re-verify: 2xx APP with matching stored hash/marker = confirmed; challenge page = inconclusive (not confirmed)', async () => {
  const stableBody = `<!doctype html><html><head><title>Acme Records Console</title></head><body><h1>Acme Records Console</h1><p>${'member records '.repeat(40)}</p></body></html>`;
  const server = http.createServer((req, res) => {
    if (req.url === '/edge') {
      res.writeHead(403, { 'Content-Type': 'text/html', Server: 'DataDome' });
      res.end(viatorChallengeBody);
      return;
    }
    if (req.url === '/contains-host') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body><p>127.0.0.1 is just the host</p></body></html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(stableBody);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const audit = makeAudit({
    targetUrl: `${baseUrl}/stable`,
    scope: { inScope: ['127.0.0.1'], outOfScope: [], notes: '', source: 'manual' },
  });
  const marker = extractDomMarker(stableBody, '127.0.0.1');
  assert.ok(marker && marker.length > 8);

  try {
    const stableFinding = finding({
      url: `${baseUrl}/stable`,
      collector: 'http-client',
      responseSource: 'app',
      fingerprint: {
        url: `${baseUrl}/stable`,
        status: 200,
        bodySha256: sha256Hex(stableBody),
        domMarker: marker,
        collector: 'http-client',
        responseSource: 'app',
        mode: 'request',
        bodyLength: byteLength(stableBody),
      },
    });
    const ok = await reverifyFinding(stableFinding, audit);
    assert.equal(ok.ok, true);
    assert.equal(ok.outcome, 'confirmed');
    assert.ok(/still present|matches/i.test(ok.note));
    assert.ok(ok.markerChecked);

    const edgeFinding = finding({
      url: `${baseUrl}/edge`,
      collector: 'http-client',
      responseSource: 'app',
      fingerprint: {
        url: `${baseUrl}/edge`,
        status: 200,
        bodySha256: sha256Hex(stableBody),
        domMarker: marker,
        collector: 'http-client',
        responseSource: 'app',
        mode: 'request',
      },
    });
    const edge = await reverifyFinding(edgeFinding, audit);
    assert.equal(edge.ok, false);
    assert.equal(edge.outcome, 'inconclusive');
    assert.equal(edge.responseSource, 'edge-challenge');
    assert.ok(/challenge/i.test(edge.note));

    // A domain name in the fingerprint is never accepted as a marker (§7).
    const hostMarkerFinding = finding({
      url: `${baseUrl}/contains-host`,
      collector: 'http-client',
      responseSource: 'app',
      fingerprint: {
        url: `${baseUrl}/contains-host`,
        status: 200,
        bodySha256: sha256Hex('<html>different stored body</html>'),
        domMarker: '127.0.0.1',
        collector: 'http-client',
        responseSource: 'app',
        mode: 'request',
      },
    });
    const hostMarker = await reverifyFinding(hostMarkerFinding, audit);
    assert.equal(hostMarker.ok, false, 'the host name alone must not confirm the finding');
    assert.equal(hostMarker.outcome, 'inconclusive');

    const noMarkerFinding = finding({
      url: `${baseUrl}/stable`,
      collector: 'http-client',
      responseSource: 'app',
    });
    const none = await reverifyFinding(noMarkerFinding, audit);
    assert.equal(none.ok, false);
    assert.equal(none.outcome, 'inconclusive');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


// ---------------------------------------------------------------------------
// 10. Open-redirect destination validation + hypothesis prover application
// ---------------------------------------------------------------------------

test('redirect validator: evil.example in the query string is NOT an external redirect destination', () => {
  const klaviyoLocation = 'https://www.klaviyo.com/?next=https%3A%2F%2Fevil.example%2Fbm-redirect';
  const dest = parseExternalRedirect(klaviyoLocation, 'https://klaviyo.com/?next=x', 'evil.example');
  assert.equal(dest.external, false, 'same-host Location with evil.example in the query is not an open redirect');
  assert.equal(dest.host, 'www.klaviyo.com');

  const realDest = parseExternalRedirect('https://evil.example/bm-redirect', 'https://www.example.com/', 'evil.example');
  assert.equal(realDest.external, true);
  assert.equal(realDest.host, 'evil.example');

  const schemeRelative = parseExternalRedirect('//evil.example/path', 'https://www.example.com/', 'evil.example');
  assert.equal(schemeRelative.external, true);

  const sameHostRelative = parseExternalRedirect('/account?next=https://evil.example', 'https://www.example.com/', 'evil.example');
  assert.equal(sameHostRelative.external, false);
});

test('redirect validator: meta-refresh and JS redirects are parsed by destination host, not substring', () => {
  const base = 'https://www.example.com/page';
  const meta = findClientRedirect('<html><head><meta http-equiv="refresh" content="0; url=https://evil.example/bm"></head></html>', base, 'evil.example');
  assert.equal(meta.found, true);
  assert.equal(meta.kind, 'meta-refresh');
  const js = findClientRedirect('<script>window.location.href = "https://evil.example/bm";</script>', base, 'evil.example');
  assert.equal(js.found, true);
  assert.equal(js.kind, 'javascript');
  const notRedirect = findClientRedirect('<a href="https://evil.example/bm">next</a>', base, 'evil.example');
  assert.equal(notRedirect.found, false);
});

test('policy: Klaviyo-style exclusion lines mark headers, cookies and open redirect findings informational', () => {
  const audit = makeAudit({
    plan: {
      avoid: [
        'Missing CSP/HttpOnly/Secure/SPF, DKIM, or DMARC best-practice reports',
        'Open redirects without additional security impact',
        'Version/banner disclosure',
      ],
    },
  });
  const headersFinding = finding({ category: 'headers', kind: 'headers', title: 'Missing security headers (2)', severity: 'low', cvss: 3.1, preconditions: [verifiedPrecondition('app-response-2xx')] });
  const cookieFinding = finding({ category: 'cookies', kind: 'cookie', title: 'Cookie "hasLoggedInBefore" missing HttpOnly', severity: 'info', cvss: 0, preconditions: [verifiedPrecondition('app-response-2xx')] });
  const redirectFinding = finding({ category: 'redirect', kind: 'redirect', title: 'Open redirect via parameter "next"', severity: 'low', cvss: 4.3, preconditions: [verifiedPrecondition('app-response-captured')] });
  for (const f of [headersFinding, cookieFinding, redirectFinding]) {
    const res = finalizeFinding(f, { audit, matchedSample: null, nowIso: () => new Date().toISOString(), newId: () => 'x' });
    assert.equal(res.drop, false, `${f.category} should not be dropped`);
    assert.equal(res.finding.severity, 'info', `${f.category} should be informational when excluded by the brief`);
    assert.ok(res.finding.tags.includes('excluded-by-program'), `${f.category} should be tagged excluded-by-program`);
  }
});

test('hypothesis prover application: refuted chain is held (emit:false) and proven chain becomes verified', () => {
  const refutedChain = finding({
    category: 'chain',
    kind: 'chain',
    title: 'Chain: Open redirect to OAuth/token theft (hypothesis)',
    hypothesis: true,
    emit: true,
    chain: { from: ['r1'], rule: 'ai-chain-analyst', kind: 'hypothesis', links: [{ role: 'A', primitive: 'Open redirect', preconditionStatus: 'unverified' }] },
  });
  const refuteProof: HypothesisProof = {
    at: new Date().toISOString(),
    status: 'refuted',
    method: 'source-precondition-review',
    note: 'Source open redirect was refuted because the redirect stayed on the same host.',
    checks: [{ name: 'source-findings-not-refuted', status: 'failed', evidence: 'same-host redirect' }],
  };
  applyProofToFinding(refutedChain, refuteProof);
  assert.equal(refutedChain.emit, false);
  assert.equal(refutedChain.status, 'false-positive');
  assert.equal(refutedChain.hypothesis, false);
  assert.ok(refutedChain.tags.includes('hypothesis-refuted'));
  assert.equal(refutedChain.hypothesisCheck?.status, 'refuted');

  const provenChain = finding({
    category: 'chain',
    kind: 'chain',
    title: 'Chain: Open redirect in auth flow',
    hypothesis: true,
    emit: true,
    verified: false,
    impactDemonstrated: false,
    chain: { from: ['r1'], rule: 'redirect-auth-chain', kind: 'hypothesis', links: [{ role: 'A', primitive: 'Open redirect', preconditionStatus: 'unverified' }] },
    preconditions: [{ name: 'A: Open redirect', status: 'unverified' }],
  });
  const proveProof: HypothesisProof = {
    at: new Date().toISOString(),
    status: 'proven',
    method: 'redirect-auth-flow-proof',
    note: 'Auth URL redirected to evil.example.',
    checks: [
      { name: 'source-open-redirect-proven', status: 'passed', evidence: 'Location: https://evil.example/bm-proof' },
      { name: 'auth-url-redirects-externally', status: 'passed', evidence: 'GET /login?next=... → https://evil.example/bm-proof' },
    ],
  };
  applyProofToFinding(provenChain, proveProof);
  assert.equal(provenChain.emit, true);
  assert.equal(provenChain.hypothesis, false);
  assert.equal(provenChain.verified, true);
  assert.equal(provenChain.impactDemonstrated, true);
  assert.equal(provenChain.chain?.kind, 'verified');
  assert.ok(provenChain.chain?.links?.every((l) => l.preconditionStatus === 'verified'));
  assert.ok(provenChain.tags.includes('hypothesis-proven'));
});
