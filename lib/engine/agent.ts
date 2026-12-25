import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { llmChat } from '../llm';
import { knowledgeContext } from '../knowledge';
import { execShell } from './exec';
import { hostOf, truncate } from '../helpers';
import { isHostInScope } from '../scope';
import type { Finding, Severity } from '../types';
import { CATEGORY_LABELS, SEVERITIES } from '../types';
import type { CheckContext } from './context';

const ALLOWED_BINS = ['curl', 'python3', 'python', 'openssl', 'dig', 'nslookup', 'host', 'echo', 'head', 'wc', 'grep'];

const BLOCKED_WORDS = /\b(rm|rmdir|sudo|kill|pkill|chmod|chown|dd|mkfs|shutdown|reboot|mv|cp|tee|nc|ncat|wget|ssh|scp|rsync|crontab)\b/;

export function validateAgentCommand(raw: string): string | null {
  const cmd = raw.trim();
  if (!cmd) return 'empty command';
  if (cmd.length > 800) return 'command longer than 800 characters';
  if (/`|\$\(/.test(cmd)) return 'command substitution ($(...) or backticks) is not allowed';
  if (BLOCKED_WORDS.test(cmd)) return 'destructive or non-allowlisted utility used';
  const segments = cmd.split(/\s*(?:\|\||&&|[|;])\s*/).filter(Boolean);
  if (segments.length > 5) return 'too many pipeline stages (max 5)';
  for (const seg of segments) {
    const bin = seg.split(/\s+/)[0];
    if (!ALLOWED_BINS.includes(bin)) {
      return `binary "${bin}" is not allowed (allowed: ${ALLOWED_BINS.join(', ')})`;
    }
  }
  return null;
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const SEV_CVSS: Record<Severity, number> = { critical: 9.1, high: 7.5, medium: 5.3, low: 3.1, info: 0 };

const SEVERITY_HINTS: Record<string, Severity> = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  moderate: 'medium',
  low: 'low',
  info: 'info',
  informational: 'info',
};

const ALLOWED_CATEGORIES = new Set([
  'agent', 'cors', 'xss', 'sqli', 'ssrf', 'csrf', 'jwt', 'redirect', 'traversal', 'exposures',
  'headers', 'cookies', 'methods', 'tls', 'graphql', 'api', 'auth', 'idor', 'chain', 'nuclei',
]);

export interface AgentRunResult {
  ran: boolean;
  steps: number;
  findingsCreated: number;
  commandCount: number;
}

/**
 * Autonomous exploitation agent: an LLM loop that composes and executes real curl/python
 * commands against the in-scope target inside the server, reads the output, and reports
 * verified findings — all logged to the audit console.
 */
export async function runExploitAgent(
  ctx: CheckContext,
  findings: Finding[],
  opts: { maxSteps: number; signal: AbortSignal }
): Promise<AgentRunResult> {
  const maxSteps = Math.max(1, Math.min(8, opts.maxSteps));
  const tech = ctx.discovered.tech.join(', ') || 'unknown';
  const categories = [...new Set(findings.filter((f) => f.category !== 'recon').map((f) => f.category))];
  const kbQuery = `${tech} web api pentest ${categories.slice(0, 5).join(' ')} exploitation`;
  const kb = knowledgeContext(kbQuery, 2, 1500);

  const workDir = path.join(os.tmpdir(), `bm-agent-${ctx.audit.id}`);
  try {
    fs.mkdirSync(workDir, { recursive: true });
  } catch {
    /* ignore */
  }

  const topFindings = findings
    .filter((f) => f.severity !== 'info')
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity))
    .slice(0, 8)
    .map((f) => `- [${f.severity}] (${f.category}) ${f.title} — ${f.url || f.asset}`)
    .join('\n');

  const planLines = [
    ctx.audit.plan?.focus?.length ? `Priority focus areas from the intake plan: ${ctx.audit.plan.focus.join('; ')}` : '',
    ctx.audit.plan?.rules?.length ? `Program rules (what to perform): ${ctx.audit.plan.rules.slice(0, 8).join('; ')}` : '',
    ctx.audit.plan?.avoid?.length ? `Program restrictions (what NOT to do): ${ctx.audit.plan.avoid.slice(0, 8).join('; ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const systemPrompt = `You are BugMantri's autonomous exploitation agent — a senior penetration tester working inside a server-side sandbox.
Target: ${ctx.targetUrl}
In-scope hosts (ONLY these may be contacted): ${ctx.scope.inScope.join(', ') || ctx.targetHost}
Detected technologies: ${tech}
${planLines}

You can run commands made of these binaries only: ${ALLOWED_BINS.join(', ')} (pipes allowed; no command substitution; no file writes; max 15 requests total; no brute force, no DoS, no state-changing requests other than harmless POST probes).

${kb ? `Use this retrieved knowledge if relevant:\n${kb}\n` : ''}
Your job: validate or deepen the existing findings, or discover a new issue, using real requests. Confirm from actual response evidence before reporting a finding.

Reply with ONE JSON object per step and nothing else:
{"thought": "short reasoning", "command": "curl -sS ... or python3 -c ... (or null)", "finding": {"title": "...", "severity": "critical|high|medium|low|info", "cvss": 7.5, "category": "cors|xss|sqli|ssrf|csrf|jwt|redirect|traversal|exposures|headers|cookies|auth|idor|api|agent", "url": "...", "description": "...", "impact": "...", "remediation": "...", "evidence": "short response proof"} (or null), "done": false}

After each command you will receive its output as the next message. When finished set "done": true with command null.`;

  const userIntro = [
    `Existing findings:\n${topFindings || '(none)'}`,
    `Discover the parameter names, forms and URLs from the recon: ${[...ctx.discovered.urls].slice(0, 8).join(', ')}`,
    `Parameters discovered: ${[...ctx.discovered.params.values()].slice(0, 12).map((p) => p.name).join(', ') || '(none)'}`,
    `Run up to ${maxSteps} steps. Start now with your first JSON action.`,
  ].join('\n\n');

  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userIntro },
  ];

  let steps = 0;
  let commandCount = 0;
  let findingsCreated = 0;
  let parseFailures = 0;
  let lastCommandResult = '';
  let ran = false;

  for (let step = 1; step <= maxSteps; step++) {
    if (opts.signal.aborted) break;
    const r = await llmChat('agent-step', messages, {
      auditId: ctx.audit.id,
      userId: ctx.audit.userId,
      maxTokens: 1600,
      timeoutMs: 75_000,
    });
    if (!r.ok) {
      ctx.log('ai', `Agent paused: ${r.error || 'model call failed'}`);
      break;
    }
    ran = true;
    steps++;
    messages.push({ role: 'assistant', content: r.content.slice(0, 6000) });

    const action = extractJsonObject(r.content);
    if (!action) {
      parseFailures++;
      if (parseFailures >= 2) {
        ctx.log('ai', 'Agent stopped: model did not return valid JSON twice');
        break;
      }
      messages.push({ role: 'user', content: 'Your reply was not valid JSON. Reply with ONLY the JSON object.' });
      continue;
    }
    parseFailures = 0;

    const thought = typeof action.thought === 'string' ? action.thought.trim() : '';
    if (thought) ctx.log('ai', `Agent: ${truncate(thought, 300)}`);

    // Record a finding if the agent reported one
    const fRaw = action.finding as Record<string, unknown> | null | undefined;
    if (fRaw && typeof fRaw === 'object' && typeof fRaw.title === 'string' && fRaw.title.trim()) {
      const sevRaw = String(fRaw.severity || 'medium').toLowerCase();
      const severity: Severity = SEVERITY_HINTS[sevRaw] || 'medium';
      let category = String(fRaw.category || 'agent').toLowerCase();
      if (!ALLOWED_CATEGORIES.has(category)) category = 'agent';
      let url = String(fRaw.url || ctx.targetUrl);
      try {
        if (!isHostInScope(new URL(url).hostname, ctx.scope)) url = ctx.targetUrl;
      } catch {
        url = ctx.targetUrl;
      }
      const cvssNum = Number(fRaw.cvss);
      const evidenceText = String(fRaw.evidence || '').trim() || lastCommandResult.slice(0, 1200) || 'No command output captured.';
      const created = await ctx.addFinding({
        title: fRaw.title.trim().slice(0, 160),
        severity,
        cvss: Number.isFinite(cvssNum) && cvssNum >= 0 && cvssNum <= 10 ? cvssNum : SEV_CVSS[severity],
        category,
        technique: 'agent',
        asset: ctx.targetUrl,
        url,
        description: String(fRaw.description || 'Reported by the autonomous agent from live request evidence.').slice(0, 2000),
        impact: String(fRaw.impact || 'See description.').slice(0, 1000),
        remediation: String(fRaw.remediation || 'Validate and fix the underlying issue; see the evidence for the reproducing request.').slice(0, 1000),
        confidence: 'medium',
        verified: false,
        evidence: [
          { label: 'Agent evidence', content: String(evidenceText).slice(0, 1800) },
          ...(lastCommandResult
            ? [{ label: 'Last command output (context)', content: lastCommandResult.slice(0, 1500) }]
            : []),
        ],
        tags: ['agent', 'ai-agent', category],
      });
      if (created) findingsCreated++;
    }

    if (action.done === true) break;

    const cmdRaw = typeof action.command === 'string' ? action.command.trim() : '';
    if (!cmdRaw) {
      messages.push({
        role: 'user',
        content: 'No command was executed. Either send a valid "command" to run next, report a "finding", or set "done": true.',
      });
      continue;
    }

    const problem = validateAgentCommand(cmdRaw);
    if (problem) {
      ctx.log('ai', `Agent command rejected: ${problem}`);
      messages.push({
        role: 'user',
        content: `Command rejected by the sandbox: ${problem}. Reply with a corrected JSON action (allowed binaries: ${ALLOWED_BINS.join(', ')}).`,
      });
      continue;
    }

    // Hard scope guard: every URL contacted by the command must be inside the audit's in-scope list.
    const urlsInCmd = (cmdRaw.match(/https?:\/\/[^\s'"`]+/gi) || []).map((u) => u.replace(/[),.;]+$/, ''));
    const outHost = urlsInCmd
      .map((u) => {
        try {
          return new URL(u).hostname;
        } catch {
          return '';
        }
      })
      .find((h) => h && !isHostInScope(h, ctx.scope));
    if (outHost) {
      ctx.log('ai', `Agent command rejected by scope guard: ${outHost} is out of scope`);
      messages.push({
        role: 'user',
        content: `Command rejected by the scope guard: host "${outHost}" is out of scope. Only contact in-scope hosts: ${ctx.scope.inScope.join(', ') || ctx.targetHost}${ctx.scope.outOfScope.length ? ` (out of scope: ${ctx.scope.outOfScope.join(', ')})` : ''}. Reply with a corrected JSON action.`,
      });
      continue;
    }

    ctx.log('cmd', cmdRaw);
    commandCount++;
    const res = await execShell(cmdRaw, { timeoutMs: 30_000, signal: opts.signal });
    const combined = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
    const display = truncate(combined || '(no output)', 3600);
    if (res.code === 0) ctx.log('out', `agent cmd → exit 0 (${res.durationMs}ms, ${combined.length} bytes)`);
    else ctx.log('error', `agent cmd → exit ${res.code ?? 'timeout'}${res.timedOut ? ' (timed out)' : ''}: ${truncate(res.stderr || combined, 400)}`);
    lastCommandResult = `$ ${cmdRaw}\n${display}`;
    messages.push({
      role: 'user',
      content: `Command: ${cmdRaw}\nExit code: ${res.code ?? 'n/a'}${res.timedOut ? ' (timed out)' : ''}\nOutput:\n${display}`,
    });
  }

  return { ran, steps, findingsCreated, commandCount };
}
