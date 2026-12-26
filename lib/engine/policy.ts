// Evidence-first severity & verifier gate (v2 §6–§8, §10) as a deterministic post-processor.
// Every finding passes through applyFindingPolicy before it is emitted (stored):
//  - failed preconditions / edge-challenge samples / kill-list items are dropped
//  - unverified preconditions or verified:false become hypotheses capped at Medium
//  - CVSS 3.1 vectors are scored, UI:R is enforced for visit-based bugs
//  - missing headers are hygiene at most (Low), wildcard CORS is Info at most
//  - Critical requires an end-to-end demonstration reproduced at least twice
//  - AI verifier verdict gates output: false-positive holds it, needs-review downgrades one band
import type {
  Audit,
  Confidence,
  Finding,
  FindingPrecondition,
  Severity,
} from '../types';
import { isHostInScope } from '../scope';
import {
  fingerprintFromSample,
  sampleEvidenceEntries,
  type EvidenceSample,
} from './evidence';

const SEV_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
const RANK_SEV: Severity[] = ['info', 'low', 'medium', 'high', 'critical'];
const SEV_MAX_CVSS: Record<Severity, number> = { info: 0, low: 3.9, medium: 6.9, high: 8.9, critical: 10 };

export interface TriageResult {
  verdict: 'true-positive' | 'likely-true-positive' | 'false-positive' | 'needs-review';
  severitySuggestion: Severity;
  summary: string;
  remediation: string;
  model: string;
}

export interface PolicyResult {
  finding: Finding;
  drop: boolean;
  reasons: string[];
  applied: string[];
}

// ---- CVSS 3.1 ----

const AV: Record<string, number> = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const AC: Record<string, number> = { L: 0.77, H: 0.44 };
const UI: Record<string, number> = { N: 0.85, R: 0.62 };
const CIA: Record<string, number> = { H: 0.56, L: 0.22, N: 0 };
const PR_UNCHANGED: Record<string, number> = { N: 0.85, L: 0.62, H: 0.27 };
const PR_CHANGED: Record<string, number> = { N: 0.85, L: 0.68, H: 0.5 };

function roundUp1(x: number): number {
  return Math.ceil(Math.round(x * 100000) / 10000) / 10;
}

/** Computes the CVSS 3.1 base score from a vector string, or null if the vector is incomplete. */
export function cvssBaseScore(vector: string | undefined | null): number | null {
  if (!vector || !/^CVSS:3\.[01]\//i.test(vector.trim())) return null;
  const metrics: Record<string, string> = {};
  for (const part of vector.trim().split('/').slice(1)) {
    const [k, v] = part.split(':');
    if (k && v) metrics[k.toUpperCase()] = v.toUpperCase();
  }
  const av = AV[metrics.AV];
  const ac = AC[metrics.AC];
  const ui = UI[metrics.UI];
  const scopeChanged = metrics.S === 'C';
  const pr = (scopeChanged ? PR_CHANGED : PR_UNCHANGED)[metrics.PR];
  const c = CIA[metrics.C];
  const i = CIA[metrics.I];
  const a = CIA[metrics.A];
  if ([av, ac, ui, pr, c, i, a].some((v) => v === undefined)) return null;

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = scopeChanged
    ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15)
    : 6.42 * iss;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av * ac * pr * ui;
  const raw = scopeChanged ? 1.08 * (impact + exploitability) : impact + exploitability;
  return roundUp1(Math.min(raw, 10));
}

export function severityFromCvss(score: number): Severity {
  if (score >= 9.0) return 'critical';
  if (score >= 7.0) return 'high';
  if (score >= 4.0) return 'medium';
  if (score > 0) return 'low';
  return 'info';
}

export function downgradeSeverity(sev: Severity): Severity {
  const idx = SEV_RANK[sev];
  if (idx <= 0) return 'info';
  return RANK_SEV[idx - 1];
}

/** Enforces UI:R on vectors for bug classes that require the victim to visit an attacker page. */
export function enforceUiR(vector: string | undefined): string | undefined {
  if (!vector || !/^CVSS:3\.[01]\//i.test(vector.trim())) return vector;
  const parts = vector.trim().split('/');
  let found = false;
  for (let idx = 1; idx < parts.length; idx++) {
    if (/^UI:/i.test(parts[idx])) {
      parts[idx] = 'UI:R';
      found = true;
    }
  }
  if (!found) parts.push('UI:R');
  return parts.join('/');
}

const VISIT_CATEGORIES = new Set(['cors', 'xss', 'domxss', 'csrf', 'redirect', 'headers', 'clickjacking']);

/** Confidence is derived from the collector/reproduction evidence, not declared by modules. */
export function deriveConfidence(input: {
  collector?: string;
  poC?: boolean;
  reproductions?: number;
  browserObserved?: boolean;
}): Confidence {
  const reps = input.reproductions || 0;
  const poc = Boolean(input.poC);
  if (poc && reps >= 2) return 'high';
  if (poc && reps === 1) return 'medium';
  if (input.browserObserved || input.collector === 'browser') return 'medium';
  return 'low';
}

function clampToBand(f: Finding, maxSev: Severity, reasons: string[], why: string, maxCvssOverride?: number): void {
  const maxRank = SEV_RANK[maxSev];
  const limit = maxCvssOverride ?? SEV_MAX_CVSS[maxSev];
  let changed = false;
  if (SEV_RANK[f.severity] > maxRank) {
    f.severity = maxSev;
    changed = true;
  }
  const bandLimit = Math.min(limit, SEV_MAX_CVSS[f.severity]);
  if (f.cvss > bandLimit + 1e-9) {
    f.cvss = bandLimit;
    changed = true;
  }
  if (f.severity === 'info') f.cvss = 0;
  if (changed) addReason(reasons, why);
}

function addReason(reasons: string[], msg: string) {
  if (!reasons.includes(msg)) reasons.push(msg);
}

const PLAN_AVOID_PATTERNS: Record<string, RegExp> = {
  headers: /(missing|security)\s+headers?|clickjacking|x-frame-options|frame-ancestors|missing\s+csp|content-security-policy|csp\s+best|version\s+disclosure|banner/i,
  cors: /\bcors\b|access-control/i,
  cookies: /cookie\s+(flags?|attributes?|httponly|samesite|secure)|missing\s+(httponly|secure|samesite|http-only)|missing\s+cookie|httponly/i,
  tls: /\btls\b|\bssl\b|certificate\s+(expiry|expiration|transparency)/i,
  xss: /\bxss\b|self[- ]xss|cross-site scripting/i,
  sqli: /sql\s*injection|\bsqli\b/i,
  redirect: /open\s+redirect/i,
  csrf: /\bcsrf\b/i,
  ssrf: /\bssrf\b|server-side request/i,
  ssti: /\bssti\b|template injection/i,
  domxss: /dom[- ]based?\s*xss|dom\s*xss/i,
  idor: /\bidor\b|broken object/i,
  traversal: /path traversal|lfi/i,
  exposures: /sensitive (file|files)|\.env|directory listing/i,
  methods: /\bhttp methods?\b|\btrace\b/i,
  captcha: /\bcaptcha\b/i,
  nuclei: /nuclei/i,
};

/** Checks the intake plan's restrictions ("avoid" lines) for an excluded submission type. */
export function isExcludedByPlan(audit: Pick<Audit, 'plan'>, finding: Pick<Finding, 'category' | 'kind' | 'tags'>): string | null {
  const lines = audit.plan?.avoid || [];
  if (!lines.length) return null;
  const cats = [finding.category, finding.kind || '', ...(finding.tags || [])].filter(Boolean);
  for (const line of lines) {
    const text = String(line || '');
    if (!text.trim()) continue;
    for (const cat of cats) {
      const re = PLAN_AVOID_PATTERNS[cat];
      if (re && re.test(text)) {
        return `excluded by program rule: "${text.slice(0, 140)}" (${cat})`;
      }
    }
    if (/out of scope/i.test(text) && cats.includes(finding.category)) return `excluded by program rule: "${text.slice(0, 140)}"`;
  }
  return null;
}

export function applyVerifierGate(
  finding: Finding,
  r: TriageResult,
  nowIso: () => string = () => new Date().toISOString()
): { finding: Finding; ai: NonNullable<Finding['ai']>; verifier: NonNullable<Finding['verifier']> } {
  const ai: NonNullable<Finding['ai']> = {
    verdict: r.verdict,
    severitySuggestion: r.severitySuggestion,
    summary: r.summary,
    remediation: r.remediation,
    triagedAt: nowIso(),
    model: r.model,
  };
  const verifier: NonNullable<Finding['verifier']> = {
    verdict: r.verdict,
    notes: r.summary ? r.summary.slice(0, 500) : undefined,
    model: r.model,
    at: nowIso(),
  };
  const out: Finding = { ...finding, ai, verifier };
  return { finding: out, ai, verifier };
}

export interface FinalizeOptions {
  audit: Audit;
  matchedSample?: EvidenceSample | null;
  nowIso: () => string;
  newId: () => string;
}

/**
 * Normalises a newly created finding (evidence metadata, preconditions, fingerprint) and applies
 * every evidence-first gate. Returns a finding ready to be stored, or drop=true when a hard gate
 * (kill list, failed precondition, out-of-scope asset, edge-challenge sample) rejects it.
 */
export function finalizeFinding(base: Finding, opts: FinalizeOptions): PolicyResult {
  const f: Finding = {
    ...base,
    evidence: [...(base.evidence || [])],
    tags: [...(base.tags || [])],
    preconditions: base.preconditions ? base.preconditions.map((p) => ({ ...p })) : undefined,
    chain: base.chain ? { ...base.chain, from: [...(base.chain.from || [])] } : undefined,
  };
  const matched = opts.matchedSample || null;
  const reasons: string[] = [];
  const applied: string[] = [];

  f.kind = f.kind || f.category;

  // Attach the captured sample metadata (default browser collector; HTTP client is supporting evidence).
  if (matched) {
    f.collector = f.collector || matched.collector;
    f.responseSource = f.responseSource || matched.responseSource;
    if (!f.fingerprint) {
      f.fingerprint = fingerprintFromSample(matched, f.url || matched.finalUrl || matched.url);
    }
    const hasSampleEvidence = f.evidence.some((e) => e.bodySha256 === matched.bodySha256);
    if (!hasSampleEvidence) {
      f.evidence.push(...sampleEvidenceEntries(matched));
    }
  } else {
    f.collector = f.collector || 'http-client';
    f.responseSource = f.responseSource || 'app';
  }

  // Preconditions: modules may supply their own; otherwise derive conservative defaults.
  if (!f.preconditions) {
    const host = hostOfUrl(f.url || f.asset || opts.audit.targetUrl);
    const inScope = host ? isHostInScope(host, opts.audit.scope) : true;
    const pre: FindingPrecondition[] = [
      { name: 'asset-in-scope', status: inScope ? 'verified' : 'failed', evidence: host ? `host ${host} checked against in-scope list` : undefined },
    ];
    if (matched) {
      pre.push({
        name: 'app-response-not-edge-challenge',
        status: matched.responseSource === 'app' ? 'verified' : 'failed',
        evidence: `HTTP ${matched.status}; ${matched.responseReasons.slice(0, 2).join('; ') || matched.responseSource}`,
      });
      pre.push({
        name: 'collector-browser',
        status: matched.collector === 'browser' ? 'verified' : 'unverified',
        evidence: matched.collector === 'browser' ? 'captured with the headless browser collector' : 'captured with the HTTP client (supporting evidence only)',
      });
    } else {
      pre.push({ name: 'response-captured', status: 'unverified', evidence: 'no captured response sample attached to this finding' });
    }
    f.preconditions = pre;
  }

  f.impactDemonstrated = Boolean(f.impactDemonstrated);
  f.hypothesis = f.hypothesis ?? f.verified === false;
  f.emit = f.emit !== false;
  f.reproductions = f.reproductions ?? 0;

  // ---- hard gates (§5, §8, §10) ----
  const host = hostOfUrl(f.url || f.asset || opts.audit.targetUrl);
  if (host && !isHostInScope(host, opts.audit.scope)) {
    addReason(reasons, `asset ${host} is outside the audit scope`);
    return { finding: f, drop: true, reasons, applied };
  }

  if (f.responseSource === 'edge-challenge') {
    addReason(reasons, 'only evidence is an edge/WAF challenge response (kill list)');
    return { finding: f, drop: true, reasons, applied };
  }

  if (f.preconditions.some((p) => p.status === 'failed')) {
    const failed = f.preconditions.filter((p) => p.status === 'failed').map((p) => p.name);
    addReason(reasons, `failed precondition(s): ${failed.join(', ')}`);
    return { finding: f, drop: true, reasons, applied };
  }

  // §7 / §10: TLS expiry far from expiry for auto-renewing certificates is not a finding.
  if (f.category === 'tls') {
    const m = f.title.match(/expires in (\d+) days?/i);
    if (m && Number(m[1]) > 7) {
      addReason(reasons, 'certificate is valid for more than 7 days (auto-renewing certificates are normal)');
      return { finding: f, drop: true, reasons, applied };
    }
  }

  // ---- vector & score normalisation ----
  if (f.cvssVector && VISIT_CATEGORIES.has(f.category)) {
    const enforced = enforceUiR(f.cvssVector);
    if (enforced && enforced !== f.cvssVector) {
      f.cvssVector = enforced;
      addReason(reasons, 'CVSS vector UI:R enforced (victim visits attacker page)');
    }
  }
  const skipDerive = f.category === 'recon' || f.category === 'captcha';
  if (!skipDerive && f.cvssVector) {
    const score = cvssBaseScore(f.cvssVector);
    if (score !== null) {
      f.cvss = score;
      if (f.severity !== 'info' || score > 0) f.severity = severityFromCvss(score);
    }
  }

  if (!skipDerive) {
    // Unverified preconditions ⇒ hypothesis, capped at Medium, confidence low.
    const hasUnverified = f.preconditions.some((p) => p.status === 'unverified');
    if (hasUnverified) f.hypothesis = true;
    if (f.hypothesis) {
      if (!f.tags.includes('hypothesis')) f.tags.push('hypothesis');
      clampToBand(f, 'medium', reasons, 'hypothesis (unverified precondition/chain link) capped at Medium');
      f.confidence = 'low';
    }

    // Confidence is derived from evidence (never declared by modules).
    const browserPoc = f.tags.includes('browser-poc') || f.tags.includes('browser-poc-null');
    f.confidence = deriveConfidence({
      collector: f.collector,
      poC: browserPoc,
      reproductions: f.reproductions,
      browserObserved: f.collector === 'browser' && Boolean(matched),
    });
    if (f.collector === 'http-client' && !browserPoc) {
      f.confidence = 'low';
    }
    if (f.hypothesis) f.confidence = 'low';

    // Undemonstrated impact ⇒ cap at 6.5 / Medium.
    if (!f.impactDemonstrated) {
      clampToBand(f, 'medium', reasons, 'impact not demonstrated in a browser/PoC — capped at 6.5 / Medium', 6.5);
    }

    // Hygiene: missing security headers are at most Low / P5.
    if (f.category === 'headers') {
      clampToBand(f, 'low', reasons, 'security headers are hygiene — capped at Low (P5)');
    }

    // Wildcard CORS without credentials is informational at most.
    if (f.category === 'cors' && f.tags.includes('wildcard')) {
      f.severity = 'info';
      f.cvss = 0;
      f.impactDemonstrated = false;
      if (!f.tags.includes('info-only')) f.tags.push('info-only');
      addReason(reasons, 'wildcard CORS (ACAO: *) is informational at most');
    }

    // Anti-bot / by-design cookies and missing-HttpOnly-alone are informational.
    if (f.category === 'cookies' && (f.tags.includes('by-design') || f.tags.includes('httponly-only') || !f.tags.includes('confirmed-session'))) {
      clampToBand(f, 'info', reasons, 'cookie flag finding without a confirmed session cookie is informational');
    }

    // Null-origin CORS without a browser PoC is informational at most.
    if (f.category === 'cors' && f.tags.includes('null-origin') && !f.tags.includes('browser-poc-null')) {
      clampToBand(f, 'info', reasons, 'null-origin CORS without a browser PoC is informational');
    }

    // Verifier gate (§6): false-positive holds; needs-review downgrades one band.
    const verdict = f.verifier?.verdict;
    if (verdict === 'false-positive') {
      f.emit = false;
      f.status = 'false-positive';
      if (!f.tags.includes('held-false-positive')) f.tags.push('held-false-positive');
      if (f.verifier) f.verifier.applied = 'held';
      addReason(reasons, 'AI verifier said false-positive — finding held (emit: false)');
    } else if (verdict === 'needs-review') {
      const hasVector = Boolean(f.cvssVector && cvssBaseScore(f.cvssVector) !== null);
      const alreadyApplied = f.verifier?.applied === 'downgraded-one-band';
      if (hasVector || !alreadyApplied) {
        const before = f.severity;
        f.severity = downgradeSeverity(f.severity);
        f.cvss = Math.min(f.cvss, SEV_MAX_CVSS[f.severity]);
        if (f.severity === 'info') f.cvss = 0;
        addReason(reasons, `AI verifier said needs-review — downgraded ${before} → ${f.severity}`);
      }
      if (f.verifier) f.verifier.applied = 'downgraded-one-band';
      if (!f.tags.includes('needs-review')) f.tags.push('needs-review');
      if (!f.tags.includes('hypothesis')) f.tags.push('hypothesis');
    }

    // Critical needs an end-to-end demonstration reproduced at least twice (§6).
    if (f.severity === 'critical') {
      const allVerified = f.preconditions.every((p) => p.status === 'verified');
      const eligible =
        f.verified && f.impactDemonstrated && f.confidence === 'high' && (f.reproductions || 0) >= 2 && allVerified && !f.hypothesis;
      if (!eligible) {
        clampToBand(f, 'high', reasons, 'Critical requires an end-to-end demonstrated chain reproduced at least twice — capped at High');
        if (f.cvss > 8.9) f.cvss = 8.9;
      }
    }

    // Program exclusion list (avoid lines) ⇒ mark informational instead of dropping.
    const excluded = isExcludedByPlan(opts.audit, f);
    if (excluded) {
      f.severity = 'info';
      f.cvss = 0;
      if (!f.tags.includes('excluded-by-program')) f.tags.push('excluded-by-program');
      addReason(reasons, excluded);
    }

    // Final invariant: score never exceeds its band and info findings carry 0.
    const bandLimit = SEV_MAX_CVSS[f.severity];
    if (f.cvss > bandLimit) f.cvss = bandLimit;
    if (f.severity === 'info') f.cvss = 0;
    f.cvss = Math.round(f.cvss * 10) / 10;
  }

  // Duplicate-check status placeholder until the duplicate engine runs.
  if (!f.duplicateCheck) f.duplicateCheck = 'no-match';

  return { finding: f, drop: false, reasons, applied };
}

/** Re-runs the gate after AI triage (verifier verdict) and returns the fields to persist. */
export function applyTriageAndPolicy(finding: Finding, audit: Audit, r: TriageResult, nowIso: () => string): { finding: Finding; patch: Partial<Finding>; reasons: string[] } {
  const previousApplied = finding.verifier?.verdict === r.verdict ? finding.verifier?.applied : undefined;
  const gated = applyVerifierGate(finding, r, nowIso);
  if (previousApplied && gated.finding.verifier) {
    // Re-triage with the same verdict must not downgrade/hold twice.
    gated.finding.verifier.applied = previousApplied;
    gated.verifier.applied = previousApplied;
  }
  const policy = finalizeFinding(gated.finding, { audit, matchedSample: null, nowIso, newId: () => finding.id });
  const f = policy.finding;
  // finalizeFinding with no matchedSample must not overwrite the fingerprint/evidence/preconditions.
  const patch: Partial<Finding> = {
    ai: gated.ai,
    verifier: f.verifier,
    severity: f.severity,
    cvss: f.cvss,
    cvssVector: f.cvssVector,
    confidence: f.confidence,
    emit: f.emit,
    status: f.status,
    hypothesis: f.hypothesis,
    tags: f.tags,
    impactDemonstrated: f.impactDemonstrated,
  };
  return { finding: f, patch, reasons: policy.reasons };
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** Summarises the self-check gate answers for the UI / report. */
export function selfCheckSummary(f: Pick<Finding, 'responseSource' | 'collector' | 'preconditions' | 'impactDemonstrated' | 'hypothesis' | 'emit' | 'duplicateCheck'>): string[] {
  const unverified = (f.preconditions || []).filter((p) => p.status === 'unverified').map((p) => p.name);
  const lines: string[] = [];
  lines.push(`Response source: ${f.responseSource || 'app'} (evidence from the app, not an edge challenge)`);
  lines.push(`Collector: ${f.collector || 'http-client'}${f.collector === 'browser' ? '' : ' (supporting evidence only)'}`);
  lines.push(`Impact demonstrated: ${f.impactDemonstrated ? 'yes' : 'no — severity capped at 6.5 / Medium'}`);
  if (unverified.length) lines.push(`Unverified preconditions: ${unverified.join(', ')} — emitted as hypothesis`);
  if (f.hypothesis) lines.push('Marked as hypothesis (capped at Medium, confidence low)');
  if (f.emit === false) lines.push('Held by verifier (emit: false)');
  lines.push(`Duplicate check: ${f.duplicateCheck || 'no-match'}`);
  return lines;
}

export { SEV_RANK, SEV_MAX_CVSS };
