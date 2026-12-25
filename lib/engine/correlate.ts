import type { Finding, GraphData, GraphEdge, GraphNode, Severity, Audit, Asset } from '../types';
import type { CheckContext, NewFinding } from './context';

const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

function severityAtLeast(f: Finding, min: Severity): boolean {
  return SEV_RANK[f.severity] <= SEV_RANK[min];
}

interface ChainSpec {
  rule: string;
  title: string;
  severity: Severity;
  cvss: number;
  description: string;
  impact: string;
  remediation: string;
  from: Finding[];
}

/**
 * Combines findings from different techniques into higher-severity chains.
 * Returns the chain findings that were created; they are persisted via ctx.addFinding.
 */
export async function correlateFindings(ctx: CheckContext, findings: Finding[]): Promise<Finding[]> {
  const created: Finding[] = [];
  const base = findings.filter((f) => f.category !== 'chain' && f.category !== 'recon');
  const existing = new Set(findings.map((f) => f.title));

  const check = (rule: string, matches: Finding[], build: () => Omit<ChainSpec, 'rule' | 'from'>): Promise<void> => {
    if (matches.length === 0) return Promise.resolve();
    const spec = build();
    if (existing.has(spec.title)) return Promise.resolve();
    const nf: NewFinding = {
      title: spec.title,
      severity: spec.severity,
      cvss: spec.cvss,
      category: 'chain',
      technique: 'chain',
      asset: ctx.targetUrl,
      url: ctx.targetUrl,
      description: spec.description,
      impact: spec.impact,
      remediation: spec.remediation,
      confidence: 'high',
      verified: true,
      evidence: matches.map((m) => ({
        label: `Combined finding: [${m.severity}] ${m.title}`,
        content: `${m.url || m.asset}\nFinding id: ${m.id}\n${m.description.slice(0, 400)}`,
      })),
      tags: ['chain', rule],
      chain: { from: matches.map((m) => m.id), rule },
    };
    return ctx.addFinding(nf).then((f) => {
      if (f) created.push(f);
    });
  };

  const pending: Promise<void>[] = [];

  // Rule 1: credentialed CORS reflection + authenticated surface → cross-origin data theft
  const corsHigh = base.filter((f) => f.category === 'cors' && /credentials|reflect/i.test(f.title) && severityAtLeast(f, 'high'));
  const authSurface = base.filter((f) => f.category === 'cookies' || ctx.discovered.loginDetected);
  if (corsHigh.length && (authSurface.length || ctx.discovered.loginDetected)) {
    pending.push(
      check('cors-auth-theft', [corsHigh[0], ...authSurface.slice(0, 1)], () => ({
        title: 'Chain: reflective CORS + authenticated session → cross-origin account data theft',
        severity: 'critical',
        cvss: 9.1,
        description:
          'The API reflects arbitrary Origins with credentials, and the application uses sessions/cookies. Chain: an attacker page makes credentialed fetch() calls on behalf of a signed-in victim and reads the full authenticated response — no user interaction beyond visiting the page.',
        impact: 'Complete theft of authenticated data (profile, tokens, PII) for any user who visits the attacker page.',
        remediation: 'Fix the CORS allow-list first (highest leverage), then add SameSite=Lax cookies as defence in depth.',
      }))
    );
  }

  // Rule 2: XSS + cookie without HttpOnly → session hijack
  const xss = base.filter((f) => f.category === 'xss');
  const cookieNoHttpOnly = base.filter((f) => f.category === 'cookies' && /httponly/i.test(f.title));
  if (xss.length && cookieNoHttpOnly.length) {
    pending.push(
      check('xss-session-hijack', [xss[0], cookieNoHttpOnly[0]], () => ({
        title: 'Chain: reflected XSS + non-HttpOnly cookie → session hijack',
        severity: 'high',
        cvss: 8.1,
        description:
          'Reflected XSS lets attacker JavaScript run in the site origin, and at least one cookie is readable from JavaScript (no HttpOnly). Chain: the payload can exfiltrate document.cookie to an attacker server, hijacking the victim session.',
        impact: 'Session takeover of any user who opens the crafted link.',
        remediation: 'Encode output for the XSS and add HttpOnly (plus SameSite) to session cookies.',
      }))
    );
  }

  // Rule 3: exposed secrets + any finding → service compromise
  const secretExposure = base.filter(
    (f) => f.category === 'exposures' && /(\.env|aws|private key|wp-config|db\.sql|actuator)/i.test(f.title)
  );
  if (secretExposure.length) {
    const others = base.filter((f) => f.id !== secretExposure[0].id && f.category !== 'exposures' && f.severity !== 'info');
    pending.push(
      check('exposed-secrets-compromise', [secretExposure[0], ...others.slice(0, 1)], () => ({
        title: 'Chain: exposed secret file → credential theft and service compromise',
        severity: 'critical',
        cvss: 9.3,
        description: `Sensitive file disclosure (${secretExposure[0].title}) leaks credentials or secrets. Combined with the rest of the attack surface, an attacker can move from public internet access to authenticated/back-end access.`,
        impact: 'Database, cloud or third-party service takeover using leaked secrets.',
        remediation: 'Remove the file from the web root, rotate every secret it contained, then audit logs for misuse.',
      }))
    );
  }

  // Rule 4: SQLi + login form → auth bypass
  const sqli = base.filter((f) => f.category === 'sqli');
  if (sqli.length && ctx.discovered.loginDetected) {
    pending.push(
      check('sqli-auth-bypass', [sqli[0]], () => ({
        title: 'Chain: SQL injection + login form → authentication bypass',
        severity: 'critical',
        cvss: 9.1,
        description:
          'The target has a login form and an injectable parameter. Logical operators in the injected query (e.g. \' OR 1=1 --) commonly bypass credential checks and can dump the users table.',
        impact: 'Sign in as any user, or dump credentials and session data.',
        remediation: 'Parameterise all queries, and verify the login query separately with boolean-based probes.',
      }))
    );
  }

  // Rule 5: open redirect + auth flow → token/credential theft
  const redirect = base.filter((f) => f.category === 'redirect');
  if (redirect.length && (ctx.discovered.loginDetected || [...ctx.discovered.urls].some((u) => /oauth|authorize|login|sso|auth/i.test(u)))) {
    pending.push(
      check('redirect-auth-chain', [redirect[0]], () => ({
        title: 'Chain: open redirect inside an auth flow → token/credential phishing',
        severity: 'medium',
        cvss: 6.5,
        description:
          'An open redirect exists on a site that also runs login/auth flows. Attackers use the trusted domain as the first hop in phishing and, in OAuth setups, to intercept redirect-based tokens.',
        impact: 'Credential phishing on the trusted domain; potential OAuth token theft.',
        remediation: 'Restrict redirect targets to relative paths or a host allow-list.',
      }))
    );
  }

  // Rule 6: XSS with no CSP mitigation
  const noCsp = base.filter((f) => f.category === 'headers' && /content-security-policy/i.test(f.title));
  if (xss.length && noCsp.length) {
    pending.push(
      check('xss-no-csp', [xss[0], noCsp[0]], () => ({
        title: 'Chain: XSS with no Content-Security-Policy → unmitigated script execution',
        severity: 'medium',
        cvss: 6.1,
        description:
          'Reflected XSS exists and the response has no Content-Security-Policy (nor frame protection). There is no browser-level mitigation limiting script sources, so any injection executes freely.',
        impact: 'Any XSS becomes trivially exploitable with zero CSP constraints.',
        remediation: 'Deploy a strict CSP (script-src with nonces or hashes) in addition to fixing the injection.',
      }))
    );
  }

  // Rule 7: source code exposure + any other finding
  const git = base.filter((f) => f.category === 'exposures' && /\.git/i.test(f.title));
  if (git.length) {
    const others = base.filter((f) => f.id !== git[0].id && f.category !== 'exposures' && f.severity !== 'info');
    pending.push(
      check('git-source-disclosure', [git[0], ...others.slice(0, 1)], () => ({
        title: 'Chain: exposed .git repository → white-box style source review',
        severity: 'medium',
        cvss: 5.9,
        description:
          'The .git directory is downloadable. An attacker can reconstruct the full source tree and history, locate secrets in old commits, and use exact file/line knowledge to exploit the other findings on this host.',
        impact: 'Full source disclosure, leaked historical secrets, targeted exploitation.',
        remediation: 'Block /.git at the proxy and purge secrets from history.',
      }))
    );
  }

  // Rule 8: directory listing + exposed files
  const dirList = base.filter((f) => f.category === 'exposures' && /directory listing/i.test(f.title));
  if (dirList.length && secretExposure.length) {
    pending.push(
      check('listing-plus-exposure', [dirList[0], secretExposure[0]], () => ({
        title: 'Chain: directory listing + sensitive file exposure → broader data leak',
        severity: 'high',
        cvss: 7.3,
        description: 'A browsable directory and exposed sensitive files together let an attacker enumerate all downloadable assets instead of guessing paths.',
        impact: 'Easier discovery of backups, configuration and user data.',
        remediation: 'Disable directory listing and remove sensitive files from web roots.',
      }))
    );
  }

  await Promise.all(pending);
  return created;
}

export function buildGraph(audit: Audit, findings: Finding[], assets: Asset[]): GraphData {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  const assetKey = (url: string) => `a:${url}`;
  const primaryAssets = new Map<string, string>();
  primaryAssets.set(audit.targetUrl, audit.targetUrl);
  for (const a of assets) {
    if (a.type === 'subdomain' || (a.type === 'url' && primaryAssets.size < 5)) {
      primaryAssets.set(a.url, a.url);
    }
  }
  for (const url of [...primaryAssets.keys()].slice(0, 5)) {
    nodes.push({ id: assetKey(url), label: url.replace(/^https?:\/\//, '').slice(0, 44), kind: 'asset', layer: 0, meta: 'asset' });
  }

  const techniques = audit.techniques || [];
  for (const t of techniques) {
    if (t.status === 'skipped') continue;
    const id = `t:${t.id}`;
    nodes.push({
      id,
      label: t.name,
      kind: 'technique',
      layer: 1,
      status: t.status,
      meta: `${t.findings} finding${t.findings === 1 ? '' : 's'}`,
    });
    edges.push({ from: assetKey(audit.targetUrl), to: id, label: 'tests' });
  }

  const baseFindings = findings.filter((f) => f.category !== 'chain');
  for (const f of baseFindings) {
    const id = `f:${f.id}`;
    nodes.push({
      id,
      label: f.title.slice(0, 54),
      kind: 'finding',
      layer: 2,
      severity: f.severity,
      meta: f.category,
    });
    edges.push({ from: `t:${f.technique}`, to: id, label: 'found' });
  }

  const chainFindings = findings.filter((f) => f.category === 'chain');
  for (const f of chainFindings) {
    const id = `c:${f.id}`;
    nodes.push({
      id,
      label: f.title.slice(0, 60),
      kind: 'chain',
      layer: 3,
      severity: f.severity,
      meta: 'correlated chain',
    });
    const from = f.chain?.from || [];
    for (const src of from) {
      edges.push({ from: `f:${src}`, to: id, label: 'combines', kind: 'chain' });
    }
  }

  return { nodes, edges, techniques };
}
