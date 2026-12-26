// Pure CORS validator (v2 §3.1, §3.2, §10). Implements the seven required preconditions as code
// checks against the APP response and a browser PoC result. Any hard failure ⇒ no credentialed
// finding; any unverified precondition ⇒ hypothesis capped Low; header-only evidence never becomes
// a demonstrated Critical.
import type { CollectorKind, FindingPrecondition, ResponseSource, Severity } from '../../types';

export interface CorsHttpSample {
  url?: string;
  status: number;
  headers: Record<string, string>;
  body?: string;
  responseSource: ResponseSource;
  collector?: CollectorKind;
}

export interface CorsCookieInfo {
  name: string;
  sameSite: string | null;
  secure: boolean;
  confirmedSession?: boolean;
}

export interface CorsPocResult {
  ran: boolean;
  origin?: string;
  readable: boolean;
  status?: number;
  bodyExcerpt?: string;
  reproductions: number;
  console?: string;
  error?: string;
  matchedAuthenticatedBody?: boolean;
}

export interface CorsSessionProbe {
  withStatus: number;
  withoutStatus: number;
  withResponseSource?: ResponseSource;
  withoutResponseSource?: ResponseSource;
}

export interface AuthenticatedBodyInfo {
  contentType: string;
  bodyLength: number;
  isAppData: boolean;
  excerpt?: string;
}

export interface CorsValidationInput {
  targetUrl: string;
  isHttps: boolean;
  /** The exact origin used in the reflection probe and the browser PoC page origin. */
  attackerOrigin: string;
  /** APP response to a request with Origin: attackerOrigin. */
  reflected: CorsHttpSample;
  /** APP response to a request with Origin: null (optional). */
  nullOrigin?: CorsHttpSample | null;
  sessionProbe?: CorsSessionProbe | null;
  sessionCookie?: CorsCookieInfo | null;
  authenticatedBody?: AuthenticatedBodyInfo | null;
  poc?: CorsPocResult | null;
  nullPoc?: CorsPocResult | null;
  authConfigured?: boolean;
}

export interface CorsDraft {
  variant: 'credentialed-reflection' | 'null-origin' | 'wildcard';
  title: string;
  severity: Severity;
  cvss: number;
  cvssVector?: string;
  description: string;
  impact: string;
  remediation: string;
  hypothesis: boolean;
  impactDemonstrated: boolean;
  confidence: 'low' | 'medium' | 'high';
  preconditions: FindingPrecondition[];
  tags: string[];
  reproductions: number;
  notes: string[];
}

const CREDENTIALED_VECTOR = 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N'; // 6.5 Medium — victim visits attacker page
const HYPOTHESIS_VECTOR = 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N'; // 3.1 Low

function getHeader(headers: Record<string, string>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower) return String(v ?? '').trim();
  }
  return '';
}

function isApp2xx(sample: CorsHttpSample | null | undefined): boolean {
  return Boolean(sample && sample.responseSource === 'app' && sample.status >= 200 && sample.status < 300);
}

function pre(name: string, status: FindingPrecondition['status'], evidence?: string): FindingPrecondition {
  return { name, status, evidence };
}

function evaluateSessionPreconditions(input: CorsValidationInput): {
  p4: FindingPrecondition;
  p5: FindingPrecondition;
  p6: FindingPrecondition;
} {
  const probe = input.sessionProbe;
  const authBody = input.authenticatedBody;
  let p4: FindingPrecondition;
  if (!probe && !input.authConfigured && !input.sessionCookie?.confirmedSession) {
    p4 = pre('sensitive-data-when-authenticated', 'unverified', 'no authenticated session was available');
  } else if (probe && probe.withStatus >= 200 && probe.withStatus < 300 && authBody?.isAppData && authBody.bodyLength > 0) {
    p4 = pre(
      'sensitive-data-when-authenticated',
      'verified',
      `authenticated response: HTTP ${probe.withStatus} ${authBody.contentType || 'app data'} ${authBody.bodyLength} bytes`
    );
  } else if (authBody && authBody.isAppData && authBody.bodyLength > 0 && (input.authConfigured || input.sessionCookie?.confirmedSession)) {
    p4 = pre(
      'sensitive-data-when-authenticated',
      'verified',
      `authenticated response carried ${authBody.contentType || 'app data'} (${authBody.bodyLength} bytes)`
    );
  } else {
    p4 = pre('sensitive-data-when-authenticated', 'unverified', 'could not confirm the endpoint returns sensitive data when authenticated');
  }

  let p5: FindingPrecondition;
  if (!probe) {
    p5 = pre('session-required', 'unverified', 'no with-cookie vs without-cookie comparison was made');
  } else if (probe.withResponseSource && probe.withResponseSource !== 'app') {
    p5 = pre('session-required', 'unverified', 'with-cookie response came from an edge/WAF challenge, not the application');
  } else if (probe.withoutResponseSource === 'edge-challenge' && (probe.withoutStatus === 401 || probe.withoutStatus === 403 || (probe.withoutStatus >= 300 && probe.withoutStatus < 400))) {
    p5 = pre('session-required', 'unverified', `without-cookie response looked like an edge challenge (HTTP ${probe.withoutStatus})`);
  } else if (
    probe.withStatus >= 200 &&
    probe.withStatus < 300 &&
    ((probe.withoutStatus >= 300 && probe.withoutStatus < 400) || probe.withoutStatus === 401 || probe.withoutStatus === 403)
  ) {
    p5 = pre(
      'session-required',
      'verified',
      `without cookie → HTTP ${probe.withoutStatus}; with cookie → HTTP ${probe.withStatus}`
    );
  } else if (probe.withoutStatus >= 200 && probe.withoutStatus < 300 && probe.withStatus >= 200 && probe.withStatus < 300) {
    p5 = pre(
      'session-required',
      'failed',
      `endpoint answers HTTP ${probe.withoutStatus} without a session — it does not return session-bound data`
    );
  } else {
    p5 = pre('session-required', 'unverified', `without cookie HTTP ${probe.withoutStatus}, with cookie HTTP ${probe.withStatus}`);
  }

  let p6: FindingPrecondition;
  const ck = input.sessionCookie;
  if (!ck) {
    p6 = pre('cookie-sent-cross-site', 'unverified', 'no session cookie identified for the target');
  } else if ((ck.sameSite || '').toLowerCase() === 'none' && (!input.isHttps || ck.secure)) {
    p6 = pre('cookie-sent-cross-site', 'verified', `session cookie "${ck.name}", SameSite=None${ck.secure ? ', Secure' : ''}`);
  } else {
    p6 = pre(
      'cookie-sent-cross-site',
      'failed',
      `session cookie "${ck.name}" has SameSite=${ck.sameSite || 'unspecified (defaults to Lax)'}${input.isHttps && !ck.secure ? ', not Secure' : ''} — a credentialed cross-site fetch does not carry it`
    );
  }
  return { p4, p5, p6 };
}

function pocPrecondition(poc: CorsPocResult | null | undefined, variant: 'origin' | 'null'): FindingPrecondition {
  const name = variant === 'origin' ? 'browser-poc-readable' : 'browser-poc-readable-null-origin';
  if (!poc || !poc.ran) return pre(name, 'unverified', 'no browser PoC was run (header-only evidence)');
  if (poc.readable && poc.reproductions >= 1) {
    return pre(
      name,
      'verified',
      `browser PoC on ${poc.origin || 'attacker origin'}: fetch(url, {credentials:'include'}) read HTTP ${poc.status ?? '?'} (${poc.reproductions} reproduction${poc.reproductions === 1 ? '' : 's'})`
    );
  }
  return pre(name, 'failed', `browser PoC fetch could not read the response${poc.error ? `: ${poc.error}` : ''}`);
}

export function evaluateCors(input: CorsValidationInput): CorsDraft[] {
  const drafts: CorsDraft[] = [];
  const reflected = input.reflected;
  if (!isApp2xx(reflected)) {
    // Only APP 2xx responses may support CORS findings (§3.1): a 403/challenge page never counts.
    return drafts;
  }
  const acao = getHeader(reflected.headers, 'access-control-allow-origin');
  const acac = getHeader(reflected.headers, 'access-control-allow-credentials').toLowerCase() === 'true';

  if (acao === '*') {
    drafts.push({
      variant: 'wildcard',
      title: 'Wildcard CORS policy (Access-Control-Allow-Origin: *)',
      severity: 'info',
      cvss: 0,
      description:
        'The 2xx application response returns Access-Control-Allow-Origin: * — any website can read unauthenticated responses.' +
        (acac
          ? ' Although Access-Control-Allow-Credentials: true is also sent, browsers ignore wildcard ACAO in credentialed mode, so this is NOT credential-exploitable.'
          : ' No credentials are allowed.'),
      impact: 'Informational — public data is readable from any origin; no credentialed data theft is demonstrated.',
      remediation: 'Restrict Access-Control-Allow-Origin to trusted origins; never rely on * together with credentials.',
      hypothesis: false,
      impactDemonstrated: false,
      confidence: reflected.collector === 'browser' ? 'medium' : 'low',
      preconditions: [
        pre('app-response-2xx', 'verified', `HTTP ${reflected.status} from the application`),
        pre('acao-wildcard', 'verified', 'Access-Control-Allow-Origin: *'),
      ],
      tags: acac ? ['cors', 'wildcard', 'acao-star-with-credentials', 'info-only'] : ['cors', 'wildcard', 'info-only'],
      reproductions: 0,
      notes: acac ? ['ACAO: * with ACAC: true is not credential-exploitable (browsers ignore wildcard).'] : [],
    });
    return drafts;
  }

  const reflectsExact = acao === input.attackerOrigin;

  if (reflectsExact) {
    const credentials = acac;
    if (!credentials) {
      // §3.1 requires Access-Control-Allow-Credentials: true — "all of these, or no finding".
      return drafts;
    }
    const p1 = pre('app-response-2xx', 'verified', `HTTP ${reflected.status} application response (not an edge challenge)`);
    const p2 = pre('acao-exact-origin-match', 'verified', `Access-Control-Allow-Origin equals attacker origin ${input.attackerOrigin}`);
    const p3 = pre('acac-true', 'verified', 'Access-Control-Allow-Credentials: true');
    const { p4, p5, p6 } = evaluateSessionPreconditions(input);
    const p7 = pocPrecondition(input.poc, 'origin');
    const preconditions = [p1, p2, p3, p4, p5, p6, p7];

    const hardFailure = [p4, p5, p6, p7].some((p) => p.status === 'failed');
    if (!hardFailure) {
      const unverified = preconditions.some((p) => p.status === 'unverified');
      const reps = input.poc?.readable ? input.poc.reproductions : 0;
      const notes: string[] = [];
      if (p4.status !== 'verified') notes.push('Sensitive authenticated data was not verified.');
      if (p5.status !== 'verified') notes.push('Session requirement was not verified (anonymous endpoint or no session).');
      if (p6.status !== 'verified') notes.push('Session cookie SameSite/secure state was not verified.');
      if (p7.status !== 'verified') notes.push('No browser PoC confirmed a cross-origin read; header-only evidence is a hypothesis capped at Low.');

      if (unverified) {
        drafts.push({
          variant: 'credentialed-reflection',
          title: 'CORS reflects arbitrary Origin with credentials (unverified — hypothesis)',
          severity: 'low',
          cvss: 3.1,
          cvssVector: HYPOTHESIS_VECTOR,
          description:
            'The application response echoes the request Origin into Access-Control-Allow-Origin and sends Access-Control-Allow-Credentials: true. Because at least one precondition could not be verified (authenticated sensitive data, session requirement, cookie cross-site delivery, or a browser PoC), this is emitted as a hypothesis — not a proven data-theft finding.' +
            ' Preconditions: ' +
            preconditions.map((p) => `${p.name}=${p.status}`).join(', ') + '.',
          impact: 'Potential cross-origin read of authenticated responses — unverified; confirm the missing preconditions before submitting.',
          remediation: 'Use a strict allow-list of trusted origins instead of reflecting Origin, and never reflect arbitrary origins with credentials enabled.',
          hypothesis: true,
          impactDemonstrated: false,
          confidence: 'low',
          preconditions,
          tags: ['cors', 'credentialed-reflection', 'hypothesis'],
          reproductions: reps,
          notes,
        });
      } else {
        const reps2 = Math.max(1, input.poc?.reproductions || 1);
        drafts.push({
          variant: 'credentialed-reflection',
          title: 'CORS reflects arbitrary Origin with credentials — browser PoC reads authenticated data',
          severity: 'medium',
          cvss: 6.5,
          cvssVector: CREDENTIALED_VECTOR,
          description:
            `The endpoint (${input.targetUrl}) returns a 2xx application response that reflects the attacker Origin (${input.attackerOrigin}) in Access-Control-Allow-Origin with Access-Control-Allow-Credentials: true. ` +
            'The browser PoC page on that origin fetched the endpoint with credentials: "include" and read the response; the endpoint requires a session (no-cookie → redirect/401, with-cookie → 200) and the session cookie is sent cross-site (SameSite=None). ' +
            `Reproductions: ${reps2}.`,
          impact: 'Any website can make credentialed cross-origin requests and read the authenticated response of a signed-in visitor whose browser sends the session cookie cross-site.',
          remediation: 'Use a strict allow-list of trusted origins instead of reflecting Origin; never combine reflected origins with Access-Control-Allow-Credentials: true.',
          hypothesis: false,
          impactDemonstrated: true,
          confidence: reps2 >= 2 ? 'high' : 'medium',
          preconditions,
          tags: ['cors', 'credentialed-reflection', 'browser-poc', 'high-impact'],
          reproductions: reps2,
          notes,
        });
      }
    }
  }

  // ---- Null-origin variant (§3.2) ----
  const nullSample = input.nullOrigin;
  if (isApp2xx(nullSample)) {
    const nAcao = getHeader(nullSample!.headers, 'access-control-allow-origin');
    const nAcac = getHeader(nullSample!.headers, 'access-control-allow-credentials').toLowerCase() === 'true';
    if (nAcao === 'null' && nAcac) {
      const p1 = pre('app-response-2xx', 'verified', `HTTP ${nullSample!.status} application response (not an edge challenge)`);
      const p2 = pre('acao-null', 'verified', 'Access-Control-Allow-Origin: null');
      const p3 = pre('acac-true', 'verified', 'Access-Control-Allow-Credentials: true');
      const { p4, p5, p6 } = evaluateSessionPreconditions(input);
      const p7 = pocPrecondition(input.nullPoc, 'null');
      const preconditions = [p1, p2, p3, p4, p5, p6, p7];
      const hardFailure = [p5, p6].some((p) => p.status === 'failed');
      if (!hardFailure) {
        const pocOk = Boolean(input.nullPoc && input.nullPoc.ran && input.nullPoc.readable && input.nullPoc.reproductions >= 1);
        const allVerified = preconditions.every((p) => p.status === 'verified');
        const informational = !pocOk || !allVerified;
        const reps = pocOk ? input.nullPoc!.reproductions : 0;
        drafts.push({
          variant: 'null-origin',
          title: informational
            ? 'CORS trusts the "null" Origin with credentials (hypothesis — informational)'
            : 'CORS trusts the "null" Origin with credentials — sandboxed iframe PoC reads data',
          severity: informational ? 'info' : 'medium',
          cvss: informational ? 0 : 6.5,
          cvssVector: informational ? HYPOTHESIS_VECTOR : CREDENTIALED_VECTOR,
          description:
            'The application echoes Origin: null into Access-Control-Allow-Origin with Access-Control-Allow-Credentials: true. Sandboxed iframes (allow-scripts, WITHOUT allow-same-origin) send Origin: null. ' +
            (informational
              ? 'Without a verified sandboxed-iframe browser PoC and all preconditions verified, this is informational at most.'
              : `A sandboxed iframe PoC without allow-same-origin read the response with credentials: "include" (${reps} reproduction${reps === 1 ? '' : 's'}).`),
          impact: informational
            ? 'Potential cross-origin read via sandboxed attacker pages — informational until demonstrated with a sandboxed iframe PoC.'
            : 'A sandboxed attacker page can read authenticated responses of a signed-in visitor.',
          remediation: 'Do not allowlist "null" as an origin; use explicit https origins.',
          hypothesis: informational,
          impactDemonstrated: !informational,
          confidence: informational ? 'low' : reps >= 2 ? 'high' : 'medium',
          preconditions,
          tags: informational
            ? ['cors', 'null-origin', 'hypothesis']
            : ['cors', 'null-origin', 'browser-poc-null', 'high-impact'],
          reproductions: reps,
          notes: informational
            ? ['Null-origin CORS without a verified browser PoC is informational at most.']
            : [],
        });
      }
    }
  }

  return drafts;
}

/** Quick rule for the Viator regression: an edge/challenge response can never produce a CORS finding. */
export function corsFindingFromChallenge(reflected: CorsHttpSample): boolean {
  return evaluateCors({
    targetUrl: 'https://www.example.com/',
    isHttps: true,
    attackerOrigin: 'https://evil.example',
    reflected,
  }).length > 0;
}
