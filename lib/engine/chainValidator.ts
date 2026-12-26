// Chain validator (v2 §4): replaces URL/host-coincidence chaining. Every chain declares its links
// (primitive A / primitive B), exact steps and a precondition status for each link. A chain is
// only `verified` when the validator has confirmed every link's preconditions and an end-to-end
// demonstration exists; otherwise unverified links make it a `hypothesis` capped at Medium.
import type {
  Finding,
  FindingChainLink,
  FindingPrecondition,
  Severity,
} from '../types';

export interface ChainSource {
  role: string;
  findingId?: string;
  primitive: string;
  finding?: Finding | null;
  observed?: boolean;
}

export interface ChainContext {
  loginDetected?: boolean;
  authUrlDiscovered?: boolean;
  /** True only when an end-to-end demonstration (browser PoC + recorded result) exists. */
  endToEnd?: boolean;
}

export interface ChainValidation {
  emit: boolean;
  kind: 'verified' | 'hypothesis';
  links: FindingChainLink[];
  preconditions: FindingPrecondition[];
  steps: string[];
  impactDemonstrated: boolean;
  reproductions: number;
  reasons: string[];
}

export interface ChainRuleDef {
  id: string;
  title: string;
  severity: Severity;
  cvss: number;
  cvssVector: string;
  description: string;
  impact: string;
  remediation: string;
  steps: string[];
  required: { role: string; primitive: string }[];
}

export const CHAIN_RULES: Record<string, ChainRuleDef> = {
  'cors-auth-theft': {
    id: 'cors-auth-theft',
    title: 'Chain: reflected CORS with credentials + authenticated session → cross-origin account data read',
    severity: 'medium',
    cvss: 6.5,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N',
    description:
      'The endpoint reflects an arbitrary Origin with Access-Control-Allow-Credentials: true, requires a session, returns sensitive data when authenticated, and the session cookie is delivered cross-site (SameSite=None). The browser PoC proves a different origin can read the authenticated response with fetch(credentials: "include").',
    impact: 'A malicious site visited by a signed-in user can read the authenticated response of the endpoint.',
    remediation: 'Replace Origin reflection with a strict allow-list, and set session cookies SameSite=Lax as defence in depth.',
    steps: [
      'Host the attacker PoC page on the exact reflected origin.',
      'Victim with a signed-in session (SameSite=None cookie) visits the PoC page.',
      "The page runs fetch(endpoint, {credentials:'include'}) and reads the 2xx response body.",
      'Exfiltrate the response to the attacker server.',
    ],
    required: [
      { role: 'A', primitive: 'CORS reflects arbitrary Origin with credentials (browser PoC + session preconditions)' },
      { role: 'B', primitive: 'Authenticated session required and session cookie sent cross-site' },
    ],
  },
  'xss-session-hijack': {
    id: 'xss-session-hijack',
    title: 'Chain: reflected XSS + non-HttpOnly session cookie → session hijack',
    severity: 'medium',
    cvss: 6.1,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N',
    description:
      'A reflected XSS and a confirmed session cookie without HttpOnly were both observed on the same target. If the payload executes in the victim browser, document.cookie can carry the session cookie. The full exploit path has not been demonstrated end-to-end in a browser, so this chain is a hypothesis.',
    impact: 'Potential session takeover when a victim opens the crafted link (not yet demonstrated end-to-end).',
    remediation: 'Fix the output encoding and add HttpOnly (+ SameSite) to the session cookie.',
    steps: [
      'Confirm the XSS payload actually executes in a browser (CSP/encoding context).',
      'Confirm the cookie is a session cookie and is readable from JavaScript (no HttpOnly).',
      'Craft a link whose payload exfiltrates document.cookie to an attacker server.',
      'Open the link as a signed-in victim and verify the stolen cookie restores the session.',
    ],
    required: [
      { role: 'A', primitive: 'Reflected XSS finding at the target parameter' },
      { role: 'B', primitive: 'Confirmed session cookie missing HttpOnly' },
    ],
  },
  'exposed-secrets-compromise': {
    id: 'exposed-secrets-compromise',
    title: 'Chain: exposed secret file + authentication surface → credential reuse',
    severity: 'medium',
    cvss: 5.4,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:L/A:N',
    description:
      'A publicly readable secret file (e.g. .env, AWS credentials, wp-config backup) was found on the host, and the target exposes a login/authentication surface. If the leaked credentials are valid and reused, an attacker can move from internet access to authenticated or back-end access. Valid reuse has not been demonstrated, so this is a hypothesis.',
    impact: 'Potential authenticated/back-end access using leaked secrets (hypothesis — validate the leaked credentials).',
    remediation: 'Remove the file from the web root, rotate every leaked secret, and audit logs for misuse.',
    steps: [
      'Read the exposed file and identify credentials/keys.',
      'Test the credentials against the discovered login or API surface.',
      'Confirm access to the account or backend and document the response.',
    ],
    required: [
      { role: 'A', primitive: 'Exposed sensitive file with secret content' },
      { role: 'B', primitive: 'Login/authentication surface observed on the target' },
    ],
  },
  'sqli-auth-bypass': {
    id: 'sqli-auth-bypass',
    title: 'Chain: SQL error injection + login form → authentication bypass',
    severity: 'medium',
    cvss: 5.4,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N',
    description:
      'A parameter triggers a database error under quote injection and the target has a login form. Logical operators in the injected query might bypass credential checks. Authentication bypass has not been demonstrated, so this is a hypothesis.',
    impact: 'Potential login bypass or data extraction (hypothesis — verify with boolean/login tests).',
    remediation: 'Parameterise queries everywhere and add regression tests for login and search endpoints.',
    steps: [
      'Probe the login username/password parameters with boolean-based payloads.',
      'Confirm authentication is bypassed or data is extracted.',
      'Document the exact request/response pair.',
    ],
    required: [
      { role: 'A', primitive: 'SQL injection signal (database error on quote probe)' },
      { role: 'B', primitive: 'Login form observed on the target' },
    ],
  },
  'redirect-auth-chain': {
    id: 'redirect-auth-chain',
    title: 'Chain: open redirect + authentication flow → token/credential phishing',
    severity: 'medium',
    cvss: 4.3,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N',
    description:
      'An open redirect exists on a site with a login/OAuth flow. The redirect can lend the trusted domain to phishing and, in OAuth setups, intercept redirect-based tokens. Token theft has not been demonstrated, so this is a hypothesis.',
    impact: 'Potential credential phishing on the trusted domain or OAuth token interception (hypothesis).',
    remediation: 'Restrict redirect targets to relative paths or a host allow-list.',
    steps: [
      'Identify the OAuth/SSO redirect_uri handling.',
      'Check whether the open redirect is reachable inside that flow.',
      'Demonstrate a token or credential leak end-to-end.',
    ],
    required: [
      { role: 'A', primitive: 'Open redirect finding' },
      { role: 'B', primitive: 'Login/OAuth flow observed on the target' },
    ],
  },
  'xss-no-csp': {
    id: 'xss-no-csp',
    title: 'Chain: reflected XSS + missing Content-Security-Policy → unmitigated script execution',
    severity: 'medium',
    cvss: 6.1,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
    description:
      'A reflected XSS signal exists and the application response has no Content-Security-Policy (a CSP containing only frame-ancestors counts as a CSP and is not reported). Missing CSP removes browser mitigation but is hygiene, not a separate vulnerability; the combined impact is a hypothesis until browser execution is demonstrated.',
    impact: 'Any XSS executes without CSP restrictions (hypothesis — confirm browser execution).',
    remediation: 'Deploy a strict CSP (script-src with nonces/hashes) in addition to fixing the injection.',
    steps: [
      'Open the crafted URL in a browser and confirm script execution.',
      'Confirm the response has no CSP header.',
      'Document the executed payload and resulting DOM change.',
    ],
    required: [
      { role: 'A', primitive: 'Reflected XSS finding' },
      { role: 'B', primitive: 'No Content-Security-Policy on the APP response' },
    ],
  },
  'listing-plus-exposure': {
    id: 'listing-plus-exposure',
    title: 'Chain: directory listing + sensitive file exposure → broader data leak',
    severity: 'medium',
    cvss: 5.3,
    cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N',
    description:
      'A browsable directory listing and an exposed sensitive file were both observed. The listing makes other files enumerable, widening the leak. Whether files harvested from the listing contain additional secrets has not been demonstrated, so this is a hypothesis.',
    impact: 'Easier discovery of backups, configuration and user data (hypothesis).',
    remediation: 'Disable directory listing and remove sensitive files from web roots.',
    steps: [
      'Enumerate files through the directory listing.',
      'Download and inspect files for secrets or user data.',
      'Document additional exposed content.',
    ],
    required: [
      { role: 'A', primitive: 'Directory listing enabled' },
      { role: 'B', primitive: 'Exposed sensitive file' },
    ],
  },
};

function findingLinkStatus(finding: Finding | null | undefined): 'verified' | 'unverified' | 'failed' {
  if (!finding) return 'failed';
  if (finding.responseSource === 'edge-challenge') return 'failed';
  const pre = finding.preconditions || [];
  if (pre.some((p) => p.status === 'failed')) return 'failed';
  const allVerified = pre.length > 0 && pre.every((p) => p.status === 'verified');
  if (finding.verified && finding.impactDemonstrated && !finding.hypothesis && allVerified) return 'verified';
  return 'unverified';
}

function linkFromSource(src: ChainSource): FindingChainLink {
  if (src.finding) {
    const status = findingLinkStatus(src.finding);
    return {
      role: src.role,
      findingId: src.findingId || src.finding.id,
      primitive: src.primitive,
      preconditionStatus: status,
      evidence: `source finding preconditions: ${(src.finding.preconditions || [])
        .map((p) => `${p.name}=${p.status}`)
        .join(', ') || 'none'}; impactDemonstrated=${Boolean(src.finding.impactDemonstrated)}; hypothesis=${Boolean(src.finding.hypothesis)}`,
    };
  }
  // Observed surface (login form, OAuth URL) — presence is not verified authentication.
  return {
    role: src.role,
    findingId: src.findingId,
    primitive: src.primitive,
    preconditionStatus: 'unverified',
    evidence: src.observed ? 'surface observed on the target, but authentication/exploit path not verified' : 'surface not observed',
  };
}

export function validateChain(ruleId: string, sources: ChainSource[], ctx: ChainContext = {}): ChainValidation {
  const def = CHAIN_RULES[ruleId];
  const empty: ChainValidation = {
    emit: false,
    kind: 'hypothesis',
    links: [],
    preconditions: [],
    steps: def?.steps || [],
    impactDemonstrated: false,
    reproductions: 0,
    reasons: [],
  };
  if (!def) return { ...empty, reasons: [`unknown chain rule ${ruleId}`] };

  const byRole = new Map<string, ChainSource>();
  for (const s of sources) {
    if (!byRole.has(s.role)) byRole.set(s.role, s);
  }
  for (const req of def.required) {
    const src = byRole.get(req.role);
    if (!src) return { ...empty, reasons: [`missing required link ${req.role} (${req.primitive})`] };
    if (src.primitive !== req.primitive) {
      return { ...empty, reasons: [`link ${req.role} primitive does not match rule (${src.primitive})`] };
    }
    // A finding source must actually exist unless this role is an observed surface.
    if (!src.finding && !src.observed) return { ...empty, reasons: [`link ${req.role} has no verified source`] };
  }

  const links: FindingChainLink[] = [];
  for (const req of def.required) {
    const src = byRole.get(req.role)!;
    let link: FindingChainLink;
    if (ruleId === 'cors-auth-theft') {
      if (req.role === 'A') {
        const a = src.finding!;
        const allVerified = (a.preconditions || []).length > 0 && (a.preconditions || []).every((p) => p.status === 'verified');
        const ok = findingLinkStatus(a) === 'verified' && allVerified && a.tags.includes('browser-poc');
        link = {
          role: 'A',
          findingId: a.id,
          primitive: req.primitive,
          preconditionStatus: ok ? 'verified' : findingLinkStatus(a) === 'failed' ? 'failed' : 'unverified',
          evidence: `CORS preconditions: ${(a.preconditions || []).map((p) => `${p.name}=${p.status}`).join(', ')}; browser PoC=${a.tags.includes('browser-poc') ? 'yes' : 'no'}`,
        };
      } else {
        const a = src.finding!;
        const get = (name: string) => (a.preconditions || []).find((p) => p.name === name)?.status;
        const statuses = [
          get('sensitive-data-when-authenticated'),
          get('session-required'),
          get('cookie-sent-cross-site'),
          get('browser-poc-readable'),
        ];
        const status: FindingChainLink['preconditionStatus'] = statuses.some((s) => s === 'failed')
          ? 'failed'
          : statuses.length > 0 && statuses.every((s) => s === 'verified')
            ? 'verified'
            : 'unverified';
        link = {
          role: 'B',
          findingId: a.id,
          primitive: req.primitive,
          preconditionStatus: status,
          evidence: `sensitive-data-when-authenticated=${get('sensitive-data-when-authenticated') || 'missing'}, session-required=${get('session-required') || 'missing'}, cookie-sent-cross-site=${get('cookie-sent-cross-site') || 'missing'}, browser-poc-readable=${get('browser-poc-readable') || 'missing'}`,
        };
      }
    } else {
      // Surface roles (login/OAuth/surface) are always unverified; user can verify them later.
      if (src.finding) link = linkFromSource(src);
      else link = linkFromSource({ ...src, observed: Boolean(src.observed ?? (req.role === 'B' ? ctx.loginDetected || ctx.authUrlDiscovered : false)) });
    }
    links.push(link);
  }

  if (links.some((l) => l.preconditionStatus === 'failed')) {
    return { ...empty, links, reasons: ['a required chain link failed its preconditions'] };
  }

  const anyUnverified = links.some((l) => l.preconditionStatus !== 'verified');
  let kind: 'verified' | 'hypothesis';
  if (ruleId === 'cors-auth-theft') {
    const allVerified = !anyUnverified;
    kind = allVerified ? 'verified' : 'hypothesis';
    if (kind === 'verified' && !ctx.endToEnd) {
      // The CORS finding's browser PoC is the end-to-end demonstration for this chain; if the caller
      // did not confirm it, stay honest and keep the hypothesis label.
      kind = 'hypothesis';
    }
  } else {
    // No end-to-end browser/recorded PoC exists for the deterministic content rules ⇒ hypothesis.
    kind = ctx.endToEnd && !anyUnverified ? 'verified' : 'hypothesis';
  }

  const preconditions: FindingPrecondition[] = links.map((l) => ({
    name: `${l.role}: ${l.primitive}`,
    status: l.preconditionStatus,
    evidence: l.evidence,
  }));

  const corsFinding = ruleId === 'cors-auth-theft' ? sources.find((s) => s.role === 'A')?.finding : null;
  const reproductions = kind === 'verified' && corsFinding ? corsFinding.reproductions || 0 : 0;
  const impactDemonstrated = kind === 'verified';

  return {
    emit: true,
    kind,
    links,
    preconditions,
    steps: def.steps,
    impactDemonstrated,
    reproductions,
    reasons: kind === 'hypothesis' ? ['at least one chain link is unverified — emitted as hypothesis, capped at Medium'] : ['all chain links verified with an end-to-end demonstration'],
  };
}

/** Returns true when a chain could be promoted out of hypothesis (end-to-end demonstrated). */
export function chainIsVerified(v: ChainValidation): boolean {
  return v.emit && v.kind === 'verified' && v.impactDemonstrated;
}
