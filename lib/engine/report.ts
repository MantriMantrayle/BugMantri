// Report writer agent: builds a submission-ready bug bounty report for an audit.
// The deterministic template always works (no LLM key needed); the AI writer upgrades it when a model is configured.
// Evidence-first (v2): findings held by the verifier (emit:false) are listed separately and never mixed
// into the emitted findings; every finding carries its collector, response source, preconditions and
// hypothesis/impact status so the reader can see what was actually demonstrated.
import type { Audit, Finding } from '../types';
import { writeReportAI } from '../llm';
import { formatDate } from '../helpers';

const SEV_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

function preconditionLines(f: Finding): string[] {
  return (f.preconditions || []).map((p) => `  - ${p.name}: ${p.status}${p.evidence ? ` — ${p.evidence.slice(0, 200)}` : ''}`);
}

export function buildTemplateReport(audit: Audit, findings: Finding[]): string {
  const all = findings.filter((f) => f.category !== 'recon');
  const emitted = all.filter((f) => f.emit !== false);
  const held = all.filter((f) => f.emit === false);
  const vulns = emitted.sort((a, b) => (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9));
  const chains = vulns.filter((f) => f.category === 'chain');
  const normal = vulns.filter((f) => f.category !== 'chain');
  const counts = ['critical', 'high', 'medium', 'low', 'info'].map(
    (s) => `${vulns.filter((f) => f.severity === s).length} ${s}`
  );
  const verifiedChains = chains.filter((c) => c.chain?.kind === 'verified');
  const hypothesisChains = chains.filter((c) => c.chain?.kind !== 'verified');
  const lines: string[] = [];
  lines.push(`# ${audit.name} — Security Assessment Report`);
  lines.push('');
  lines.push(`- **Target:** ${audit.targetUrl}`);
  lines.push(`- **Date:** ${formatDate(audit.finishedAt || audit.startedAt || audit.createdAt)}`);
  lines.push(`- **Scope:** ${audit.scope?.inScope?.join(', ') || 'n/a'}`);
  if (audit.scope?.outOfScope?.length) lines.push(`- **Out of scope:** ${audit.scope.outOfScope.join(', ')}`);
  lines.push(`- **Findings (emitted):** ${vulns.length} (${counts.join(' · ')})${held.length ? ` · ${held.length} held by verifier` : ''}`);
  lines.push(`- **Chains:** ${verifiedChains.length} verified · ${hypothesisChains.length} hypothesis`);
  lines.push(`- **Requests made:** ${audit.requestCount ?? 'n/a'}`);
  lines.push('- **Method:** evidence-first — only application (APP) responses count; edge/WAF challenge pages are excluded; plain HTTP evidence is supporting only. Impact is claimed only to the extent demonstrated; unverified preconditions make a finding a hypothesis capped at Medium.');
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(
    audit.summary ||
      `BugMantri ran an automated black-box assessment of ${audit.targetUrl} covering ${audit.scope?.inScope?.join(', ') || 'the target host'} and recorded ${vulns.length} finding(s)${held.length ? ` (${held.length} held by the verifier)` : ''}.`
  );
  lines.push('');
  lines.push('## Findings');
  if (normal.length === 0) {
    lines.push('');
    lines.push('_No emitted findings were recorded in this run._');
  }
  for (const f of normal) {
    lines.push('');
    lines.push(`### ${f.severity.toUpperCase()}: ${f.title}`);
    lines.push('');
    lines.push(`- **Endpoint / asset:** ${f.url || f.asset}`);
    lines.push(`- **Kind:** ${f.kind || f.category} · **Category:** ${f.category} · **Technique:** ${f.technique}`);
    lines.push(`- **CVSS:** ${f.cvss}${f.cvssVector ? ` (${f.cvssVector})` : ''} · **Confidence:** ${f.confidence}`);
    lines.push(`- **Collector:** ${f.collector || 'http-client'} · **Response source:** ${f.responseSource || 'app'}`);
    lines.push(`- **Verified observation:** ${f.verified ? 'yes' : 'no'} · **Impact demonstrated:** ${f.impactDemonstrated ? 'yes' : 'no'} · **Hypothesis:** ${f.hypothesis ? 'yes' : 'no'}`);
    lines.push(`- **Duplicate check:** ${f.duplicateCheck || 'no-match'}`);
    if (f.preconditions?.length) {
      lines.push('- **Preconditions:**');
      lines.push(...preconditionLines(f));
    }
    if (f.ai) {
      lines.push(`- **AI triage:** ${f.ai.verdict} · suggested severity ${f.ai.severitySuggestion}`);
    }
    if (f.verifier && f.verifier.verdict !== 'not-run') {
      lines.push(`- **Verifier gate:** ${f.verifier.verdict}${f.verifier.applied ? ` (${f.verifier.applied})` : ''}`);
    }
    if (f.hypothesisCheck) {
      lines.push(`- **Hypothesis verification:** ${f.hypothesisCheck.status} — ${f.hypothesisCheck.note}`);
    }
    lines.push('');
    lines.push('**Description**');
    lines.push('');
    lines.push(f.description || '—');
    lines.push('');
    lines.push('**Impact**');
    lines.push('');
    lines.push(f.impact || '—');
    if (f.evidence?.length) {
      lines.push('');
      lines.push('**Evidence**');
      lines.push('');
      for (const ev of f.evidence.slice(0, 6)) {
        const content = String(ev.content || '').trim();
        const meta = [
          ev.kind ? `kind: ${ev.kind}` : '',
          ev.collector ? `collector: ${ev.collector}` : '',
          ev.responseSource ? `response_source: ${ev.responseSource}` : '',
          ev.bodySha256 ? `body_sha256: ${ev.bodySha256}` : '',
          ev.status ? `HTTP ${ev.status}` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        lines.push(`- *${ev.label}:*${meta ? ` (${meta})` : ''}`);
        lines.push('');
        lines.push('```');
        lines.push(content.slice(0, 1200));
        lines.push('```');
      }
    }
    lines.push('');
    lines.push('**Remediation**');
    lines.push('');
    lines.push(f.remediation || '—');
  }
  if (chains.length) {
    lines.push('');
    lines.push('## Attack chains');
    lines.push('');
    for (const c of chains) {
      const kind = c.chain?.kind === 'verified' ? 'VERIFIED' : 'HYPOTHESIS — capped at Medium until every link is verified';
      lines.push(`- **[${c.severity.toUpperCase()}] ${c.title}** (${kind}) — ${c.description || c.impact || ''}`);
      if (c.chain?.steps?.length) {
        lines.push('  - Steps: ' + c.chain.steps.map((s, i) => `${i + 1}) ${s}`).join(' '));
      }
      if (c.chain?.links?.length) {
        lines.push('  - Links: ' + c.chain.links.map((l) => `${l.role} ${l.primitive} → ${l.preconditionStatus}`).join(' · '));
      }
    }
  }
  if (held.length) {
    lines.push('');
    lines.push('## Held findings (verifier: false-positive — emit: false)');
    lines.push('');
    lines.push('_These findings are kept for review but are NOT part of the emitted count above._');
    lines.push('');
    for (const f of held) {
      const reason =
        f.verifier && f.verifier.verdict !== 'not-run'
          ? `${f.verifier.verdict}${f.verifier.notes ? `: ${f.verifier.notes.slice(0, 240)}` : ''}`
          : f.hypothesisCheck?.status === 'refuted'
            ? `hypothesis refuted: ${f.hypothesisCheck.note.slice(0, 260)}`
            : 'held by evidence gate';
      lines.push(`- **[${f.severity.toUpperCase()}] ${f.title}** — ${reason} (${f.url || f.asset})`);
    }
  }
  if (audit.smartIntel && audit.smartIntel.length) {
    lines.push('');
    lines.push('## Next exploitation steps (smart intelligence)');
    lines.push('');
    audit.smartIntel.slice(0, 10).forEach((idea, i) => lines.push(`${i + 1}. ${idea}`));
  }
  if (audit.plan && (audit.plan.rules?.length || audit.plan.avoid?.length)) {
    lines.push('');
    lines.push('## Intake plan — coverage & constraints');
    lines.push('');
    if (audit.plan.focus?.length) lines.push(`- **Priority focus:** ${audit.plan.focus.join('; ')}`);
    if (audit.plan.rules?.length) lines.push(`- **Rules (what to perform):** ${audit.plan.rules.join('; ')}`);
    if (audit.plan.avoid?.length) lines.push(`- **Restrictions (what not to do):** ${audit.plan.avoid.join('; ')}`);
  }
  lines.push('');
  lines.push('## Notes');
  lines.push('');
  lines.push('- Generated by BugMantri from the stored execution log; each finding stores the captured request, response headers, body excerpt and body SHA-256 that produced it.');
  lines.push('- Hypotheses are run through a deterministic prover (redirect destination trace, auth-flow redirect probe, browser document.cookie check, source-precondition review): refuted hypotheses are held (emit:false), unverified ones stay labelled with the checks attempted. Evidence-first gates applied: edge/WAF challenge responses are excluded from header/cookie/CORS/TLS findings; missing security headers are hygiene (max Low/P5); wildcard CORS and anti-bot cookie flags are informational; Critical requires an end-to-end PoC reproduced at least twice; AI verifier false-positive holds a finding, needs-review downgrades one band.');
  if (audit.description) lines.push(`- Tester notes: ${audit.description}`);
  lines.push('- Testing was performed within the authorised scope above; only non-destructive probes were used.');
  lines.push('');
  return lines.join('\n');
}

export async function buildAiReport(audit: Audit, findings: Finding[]): Promise<{ report: string; engine: 'ai' | 'template' }> {
  try {
    const ai = await writeReportAI(audit, findings.filter((f) => f.emit !== false));
    if (ai) return { report: ai, engine: 'ai' };
  } catch {
    /* fall back to the template */
  }
  return { report: buildTemplateReport(audit, findings), engine: 'template' };
}
