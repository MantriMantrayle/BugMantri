import type { Finding, GraphData, GraphEdge, GraphNode, Severity, Audit, Asset } from '../types';
import type { CheckContext, NewFinding } from './context';
import { CHAIN_RULES, validateChain, type ChainSource } from './chainValidator';

/**
 * Correlation engine (v2 §4): chains are validated compositions, never URL/host coincidences.
 * Every chain declares its links (primitive A / primitive B), attack steps and precondition
 * statuses; any unverified link makes it a hypothesis capped at Medium. Only the CORS + session
 * chain can be `verified`, and only when its browser PoC + session preconditions are all verified.
 */
export async function correlateFindings(ctx: CheckContext, findings: Finding[]): Promise<Finding[]> {
  const created: Finding[] = [];
  const base = findings.filter((f) => f.category !== 'chain' && f.category !== 'recon' && f.emit !== false);
  const existing = new Set(findings.map((f) => f.title));

  const emitChain = async (ruleId: string, sources: ChainSource[], ctxExtra: { endToEnd?: boolean } = {}): Promise<void> => {
    const def = CHAIN_RULES[ruleId];
    if (!def) return;
    if (existing.has(def.title)) return;
    const validation = validateChain(ruleId, sources, {
      loginDetected: ctx.discovered.loginDetected,
      authUrlDiscovered: [...ctx.discovered.urls].some((u) => /oauth|authorize|login|sso|auth/i.test(u)),
      endToEnd: ctxExtra.endToEnd,
    });
    if (!validation.emit) return;
    const hypothesis = validation.kind === 'hypothesis';
    const srcFindings = sources.map((s) => s.finding).filter((f): f is Finding => Boolean(f));
    const fallbackUrl = srcFindings.find((f) => f.url)?.url || ctx.targetUrl;
    const evidence: NewFinding['evidence'] = [
      ...srcFindings.map((m) => ({
        label: `Chain link source: [${m.severity}] ${m.title}`,
        kind: 'note' as const,
        content: `${m.url || m.asset}\nFinding id: ${m.id}\nKind: ${m.kind || m.category} · collector: ${m.collector || 'http-client'} · response_source: ${m.responseSource || 'app'}\nPreconditions: ${(m.preconditions || []).map((p) => `${p.name}=${p.status}`).join(', ') || 'none'}\n${m.description.slice(0, 400)}`,
        url: m.url || m.asset,
        status: m.fingerprint?.status,
        collector: m.collector,
        responseSource: m.responseSource,
      })),
      {
        label: 'Chain validation',
        kind: 'note',
        content:
          `rule: ${ruleId}\nkind: ${validation.kind}\nlinks:\n` +
          validation.links.map((l) => `- ${l.role}: ${l.primitive} → ${l.preconditionStatus}${l.evidence ? ` (${l.evidence})` : ''}`).join('\n') +
          `\nreasons: ${validation.reasons.join('; ')}`,
      },
    ];
    if (validation.kind === 'verified') {
      const pocSource = srcFindings.find((f) => f.tags.includes('browser-poc') || f.tags.includes('browser-poc-null'));
      const pocEvidence = pocSource?.evidence.find((e) => e.kind === 'browser_poc');
      if (pocEvidence) {
        evidence.push({
          label: 'End-to-end demonstration (browser PoC + recorded result)',
          kind: 'browser_poc',
          content: pocEvidence.content,
          collector: 'browser',
          responseSource: 'app',
          url: pocSource?.url || fallbackUrl,
        });
      }
    }
    const nf: NewFinding = {
      title: def.title,
      severity: def.severity,
      cvss: def.cvss,
      cvssVector: def.cvssVector,
      category: 'chain',
      kind: 'chain',
      technique: 'chain',
      asset: ctx.targetUrl,
      url: fallbackUrl,
      description:
        def.description +
        '\n\nAttack steps:\n' +
        validation.steps.map((s, i) => `${i + 1}. ${s}`).join('\n') +
        '\n\n' +
        (hypothesis
          ? 'Status: HYPOTHESIS — at least one link precondition or the end-to-end demonstration is unverified; severity is capped at Medium until validated.'
          : 'Status: VERIFIED — every link precondition is verified and an end-to-end PoC is recorded.'),
      impact: def.impact,
      remediation: def.remediation,
      confidence: validation.kind === 'verified' ? (validation.reproductions >= 2 ? 'high' : 'medium') : 'low',
      verified: validation.kind === 'verified',
      impactDemonstrated: validation.impactDemonstrated,
      hypothesis,
      reproductions: validation.reproductions,
      collector: validation.kind === 'verified' ? 'browser' : 'http-client',
      responseSource: 'app',
      preconditions: validation.preconditions,
      evidence,
      tags: ['chain', ruleId, ...(hypothesis ? ['hypothesis'] : [])],
      chain: {
        from: sources
          .map((s) => s.findingId || s.finding?.id)
          .filter((id): id is string => Boolean(id)),
        rule: ruleId,
        kind: validation.kind,
        links: validation.links,
        steps: validation.steps,
      },
    };
    const f = await ctx.addFinding(nf);
    if (f) {
      existing.add(f.title);
      created.push(f);
    }
  };

  const cspNoHeaders = base.filter((f) => f.category === 'headers' && f.tags.includes('no-csp'));

  // Rule 1: credentialed CORS reflection + authenticated session → cross-origin data read.
  const corsFindings = base.filter((f) => f.category === 'cors' && f.tags.includes('credentialed-reflection'));
  for (const cors of corsFindings.slice(0, 1)) {
    const verifiedPoc = cors.tags.includes('browser-poc') && cors.impactDemonstrated && !cors.hypothesis;
    await emitChain(
      'cors-auth-theft',
      [
        { role: 'A', primitive: CHAIN_RULES['cors-auth-theft'].required[0].primitive, finding: cors, findingId: cors.id },
        { role: 'B', primitive: CHAIN_RULES['cors-auth-theft'].required[1].primitive, finding: cors, findingId: cors.id },
      ],
      { endToEnd: verifiedPoc }
    );
  }

  // Rule 2: reflected XSS + confirmed non-HttpOnly session cookie → session hijack (hypothesis).
  const xss = base.filter((f) => f.category === 'xss');
  const sessionCookieNoHttpOnly = base.filter(
    (f) => f.category === 'cookies' && f.tags.includes('confirmed-session') && f.tags.includes('httponly')
  );
  if (xss.length && sessionCookieNoHttpOnly.length) {
    await emitChain('xss-session-hijack', [
      { role: 'A', primitive: CHAIN_RULES['xss-session-hijack'].required[0].primitive, finding: xss[0], findingId: xss[0].id },
      { role: 'B', primitive: CHAIN_RULES['xss-session-hijack'].required[1].primitive, finding: sessionCookieNoHttpOnly[0], findingId: sessionCookieNoHttpOnly[0].id },
    ]);
  }

  // Rule 3: exposed secret file + authentication surface → credential reuse (hypothesis).
  const secretExposure = base.filter(
    (f) =>
      f.category === 'exposures' &&
      (f.tags.includes('secrets') || /(\.env|aws|private key|wp-config|db\.sql|actuator|config)/i.test(f.title))
  );
  if (secretExposure.length && ctx.discovered.loginDetected) {
    await emitChain('exposed-secrets-compromise', [
      { role: 'A', primitive: CHAIN_RULES['exposed-secrets-compromise'].required[0].primitive, finding: secretExposure[0], findingId: secretExposure[0].id },
      { role: 'B', primitive: CHAIN_RULES['exposed-secrets-compromise'].required[1].primitive, observed: true, finding: null },
    ]);
  }

  // Rule 4: SQL injection signal + login form → authentication bypass (hypothesis).
  const sqli = base.filter((f) => f.category === 'sqli');
  if (sqli.length && ctx.discovered.loginDetected) {
    await emitChain('sqli-auth-bypass', [
      { role: 'A', primitive: CHAIN_RULES['sqli-auth-bypass'].required[0].primitive, finding: sqli[0], findingId: sqli[0].id },
      { role: 'B', primitive: CHAIN_RULES['sqli-auth-bypass'].required[1].primitive, observed: true, finding: null },
    ]);
  }

  // Rule 5: open redirect inside an auth flow → phishing/token interception (hypothesis).
  const redirect = base.filter((f) => f.category === 'redirect');
  const authUrl = [...ctx.discovered.urls].some((u) => /oauth|authorize|login|sso|auth/i.test(u));
  if (redirect.length && (ctx.discovered.loginDetected || authUrl)) {
    await emitChain('redirect-auth-chain', [
      { role: 'A', primitive: CHAIN_RULES['redirect-auth-chain'].required[0].primitive, finding: redirect[0], findingId: redirect[0].id },
      { role: 'B', primitive: CHAIN_RULES['redirect-auth-chain'].required[1].primitive, observed: true, finding: null },
    ]);
  }

  // Rule 6: reflected XSS + missing CSP (a CSP containing frame-ancestors counts as present) (hypothesis).
  if (xss.length && cspNoHeaders.length) {
    await emitChain('xss-no-csp', [
      { role: 'A', primitive: CHAIN_RULES['xss-no-csp'].required[0].primitive, finding: xss[0], findingId: xss[0].id },
      { role: 'B', primitive: CHAIN_RULES['xss-no-csp'].required[1].primitive, finding: cspNoHeaders[0], findingId: cspNoHeaders[0].id },
    ]);
  }

  // Rule 7: directory listing + sensitive file exposure → broader data leak (hypothesis).
  const dirList = base.filter((f) => f.category === 'exposures' && f.tags.includes('directory-listing'));
  const secretExposure2 = secretExposure.filter((f) => !dirList.some((d) => d.id === f.id));
  if (dirList.length && secretExposure2.length) {
    await emitChain('listing-plus-exposure', [
      { role: 'A', primitive: CHAIN_RULES['listing-plus-exposure'].required[0].primitive, finding: dirList[0], findingId: dirList[0].id },
      { role: 'B', primitive: CHAIN_RULES['listing-plus-exposure'].required[1].primitive, finding: secretExposure2[0], findingId: secretExposure2[0].id },
    ]);
  }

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
      meta: f.hypothesis ? `${f.category} · hypothesis` : f.category,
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
      meta: f.chain?.kind === 'verified' ? 'validated chain' : 'hypothesis chain',
    });
    const from = f.chain?.from || [];
    for (const src of from) {
      edges.push({ from: `f:${src}`, to: id, label: 'combines', kind: 'chain' });
    }
  }

  return { nodes, edges, techniques };
}

export type { Severity };
