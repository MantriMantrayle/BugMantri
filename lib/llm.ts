import * as store from './store';
import { getSettings } from './settings';
import type { Audit, Finding, FindingFeedback, InferenceLog, LlmProviderConfig, Severity, Settings } from './types';
import { nowIso, safeJson, uid } from './helpers';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmResult {
  ok: boolean;
  content: string;
  error?: string;
  ms: number;
  model: string;
}

interface Candidate {
  id: string;
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  tags: string[];
}

interface PoolState {
  inFlight: number;
  cooldownUntil: number;
  lastUsedAt: number;
  uses: number;
  ok: number;
  failures: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __bmPoolState: Map<string, PoolState> | undefined;
}

function poolState(): Map<string, PoolState> {
  if (!globalThis.__bmPoolState) globalThis.__bmPoolState = new Map();
  return globalThis.__bmPoolState;
}

function poolKey(c: Candidate): string {
  return `${c.baseUrl.replace(/\/+$/, '')}|${c.model}|${c.apiKey.slice(-8)}`;
}

function stateFor(c: Candidate): PoolState {
  const map = poolState();
  const key = poolKey(c);
  let st = map.get(key);
  if (!st) {
    st = { inFlight: 0, cooldownUntil: 0, lastUsedAt: 0, uses: 0, ok: 0, failures: 0 };
    map.set(key, st);
    if (map.size > 200) map.clear();
  }
  return st;
}

function maskKey(k: string): string {
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

function cooldownFor(error?: string): number {
  const e = error || '';
  if (/\b429\b/.test(e)) return 45_000;
  if (/\b402\b/.test(e)) return 10 * 60_000;
  if (/\b401\b|invalid api key|invalid_api_key|authentication|unauthorized/i.test(e)) return 5 * 60_000;
  if (/\b403\b|model_access_denied|access denied/i.test(e)) return 5 * 60_000;
  if (/ENOTFOUND|ECONNREFUSED|fetch failed|timed out|timeout|abort/i.test(e)) return 30_000;
  if (/\b5\d\d\b/.test(e)) return 30_000;
  return 15_000;
}

// Ordered model chain: the primary provider (Settings → AI model), then every saved fallback
// provider (Settings → model chain). A per-agent model override can be set in Settings.models[role].
export function buildCandidates(s: Settings, role?: string): Candidate[] {
  const list: Candidate[] = [];
  const override = role && s.models && typeof s.models[role] === 'string' ? s.models[role].trim() : '';
  const primaryModel = override || s.llm.model;
  if (s.llm.apiKey && s.llm.baseUrl && primaryModel) {
    list.push({ id: 'primary', label: 'Primary provider', baseUrl: s.llm.baseUrl, apiKey: s.llm.apiKey, model: primaryModel, tags: ['general'] });
  }
  for (const p of (s.providers || []) as LlmProviderConfig[]) {
    if (p.enabled === false || !p.apiKey || !p.baseUrl || !p.model) continue;
    list.push({
      id: p.id,
      label: p.name || p.baseUrl,
      baseUrl: p.baseUrl,
      apiKey: p.apiKey,
      model: p.model,
      tags: p.tags && p.tags.length ? p.tags : ['general'],
    });
  }
  // Deduplicate identical keys (same base URL + model + key tail) while keeping every tag the user assigned.
  const byKey = new Map<string, Candidate>();
  for (const c of list) {
    const key = `${c.baseUrl.replace(/\/+$/, '')}|${c.model}|${c.apiKey.slice(-8)}`;
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, c);
    else prev.tags = [...new Set([...(prev.tags || []), ...(c.tags || [])])];
  }
  return [...byKey.values()];
}

export async function llmConfigured(userId?: string): Promise<boolean> {
  const s = await getSettings(userId);
  return buildCandidates(s).length > 0;
}

export async function poolSize(userId?: string): Promise<number> {
  const s = await getSettings(userId);
  return buildCandidates(s).length;
}

// Order the key pool for one call: task-tagged keys first for that role, skip cooling keys when healthy ones
// exist, then least-busy (parallel work spreads across different keys) and least-recently-used (rotation).
export function orderedCandidates(s: Settings, role?: string): Candidate[] {
  const list = buildCandidates(s, role);
  const now = Date.now();
  const roleTag = (role || '').toLowerCase();
  const ranked = list.map((c, i) => {
    const st = stateFor(c);
    const tags = c.tags.length ? c.tags : ['general'];
    const roleMatch = Boolean(roleTag && tags.includes(roleTag));
    const cooling = st.cooldownUntil > now ? 1 : 0;
    // Lower score = tried first:
    //  - keys explicitly tagged for this task role get a head start, but a busy tagged key spills over to a free key
    //  - cooling (failed/rate-limited) keys go to the back while healthy keys exist
    //  - fewer in-flight calls preferred (parallel work spreads across keys), then least-recently-used (rotation)
    const score = (roleMatch ? 0 : 1.2) + cooling * 4 + st.inFlight * 1.3;
    return { c, i, score, cooling, inFlight: st.inFlight, lastUsedAt: st.lastUsedAt, roleMatch };
  });
  ranked.sort((a, b) => a.score - b.score || Number(b.roleMatch) - Number(a.roleMatch) || a.lastUsedAt - b.lastUsedAt || a.i - b.i);
  return ranked.map((r) => r.c);
}

export async function poolStatus(userId?: string) {
  const s = await getSettings(userId);
  const now = Date.now();
  return buildCandidates(s).map((c) => {
    const st = stateFor(c);
    return {
      id: c.id,
      label: c.label,
      model: c.model,
      baseUrl: c.baseUrl,
      key: maskKey(c.apiKey),
      tags: c.tags.length ? c.tags : ['general'],
      inFlight: st.inFlight,
      coolingForSec: Math.max(0, Math.ceil((st.cooldownUntil - now) / 1000)),
      uses: st.uses,
      ok: st.ok,
      failures: st.failures,
    };
  });
}

// Test every configured key in parallel (Settings → “Test all keys”).
export async function testPool(userId?: string) {
  const s = await getSettings(userId);
  const list = buildCandidates(s);
  return Promise.all(
    list.map(async (c) => {
      const started = Date.now();
      const r = await testCandidate({ baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model });
      return {
        id: c.id,
        label: c.label,
        model: c.model,
        tags: c.tags.length ? c.tags : ['general'],
        ok: r.ok,
        ms: Date.now() - started,
        error: r.error,
      };
    })
  );
}

// Test one provider configuration directly (Settings → model chain “Test” buttons).
export async function testCandidate(p: { baseUrl: string; apiKey: string; model: string }): Promise<LlmResult> {
  const candidate: Candidate = { id: 'test', label: 'test', baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model, tags: ['general'] };
  const noop = async () => undefined;
  return attemptCandidate(
    candidate,
    'connection-test',
    [{ role: 'user', content: 'Reply with exactly: ok' }],
    { maxTokens: 200, timeoutMs: 45_000 },
    noop,
    2000
  );
}

export async function llmStatus(userId?: string): Promise<{ configured: boolean; models: string[] }> {
  const s = await getSettings(userId);
  const list = buildCandidates(s);
  return { configured: list.length > 0, models: list.map((c) => c.model) };
}

export async function llmChat(
  purpose: string,
  messages: ChatMessage[],
  opts: { auditId?: string; userId?: string; temperature?: number; maxTokens?: number; timeoutMs?: number; role?: string } = {}
): Promise<LlmResult> {
  const started = Date.now();
  const s = await getSettings(opts.userId);
  const candidates = buildCandidates(s, opts.role);

  const log = async (candidate: Candidate | null, ok: boolean, error?: string, promptTokens?: number, completionTokens?: number) => {
    const entry: InferenceLog = {
      id: uid(),
      at: nowIso(),
      auditId: opts.auditId,
      userId: opts.userId,
      purpose,
      model: candidate ? candidate.model : s.llm.model || 'none',
      promptTokens,
      completionTokens,
      ms: Date.now() - started,
      ok,
      error,
    };
    try {
      await store.insert('inference', entry);
    } catch {
      /* logging must never break the call */
    }
  };

  if (candidates.length === 0) {
    await log(null, false, 'No API key configured');
    return { ok: false, content: '', error: 'No LLM API key configured', ms: 0, model: s.llm.model || 'none' };
  }

  const ordered = orderedCandidates(s, opts.role);
  const effectiveOpts =
    ordered.length > 1 && opts.timeoutMs && opts.timeoutMs > 40_000 ? { ...opts, timeoutMs: 40_000 } : opts;
  let last: LlmResult = { ok: false, content: '', error: 'No provider answered', ms: 0, model: ordered[0].model };
  for (let i = 0; i < ordered.length; i++) {
    const c = ordered[i];
    const st = stateFor(c);
    st.inFlight += 1;
    st.uses += 1;
    st.lastUsedAt = Date.now();
    let r: LlmResult;
    try {
      // With several keys in the pool, do not wait to retry a rate-limited key — rotate to the next one immediately.
      r = await attemptCandidate(c, purpose, messages, effectiveOpts, log, ordered.length > 1 ? -1 : 3000);
    } finally {
      st.inFlight = Math.max(0, st.inFlight - 1);
    }
    if (r.ok) {
      st.ok += 1;
      st.cooldownUntil = 0;
      return r;
    }
    st.failures += 1;
    st.cooldownUntil = Date.now() + cooldownFor(r.error);
    last = r;
  }
  return last;
}

async function attemptCandidate(
  c: Candidate,
  purpose: string,
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; timeoutMs?: number },
  log: (candidate: Candidate | null, ok: boolean, error?: string, promptTokens?: number, completionTokens?: number) => Promise<void>,
  retryDelayMs: number
): Promise<LlmResult> {
  void purpose;
  const started = Date.now();
  const base = c.baseUrl.replace(/\/+$/, '');
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${c.apiKey}`,
    'X-Title': 'BugMantri',
    'HTTP-Referer': 'https://bugmantri.app',
  };
  const timeout = opts.timeoutMs ?? 45_000;
  try {
    // 1) OpenAI-compatible Chat Completions (TokenRouter, OpenRouter, DeepSeek, Groq, Ollama, most routers)
    const chatBody = JSON.stringify({
      model: c.model,
      messages,
      temperature: opts.temperature ?? 0.2,
      max_tokens: opts.maxTokens ?? 900,
      stream: false,
    });
    const fetchChat = () =>
      fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: chatBody,
        signal: AbortSignal.timeout(timeout),
      });

    let res = await fetchChat();
    let text = await res.text();
    // Rate limits / transient overload: wait briefly and retry once on the same provider
    if ((res.status === 429 || res.status === 503) && retryDelayMs >= 0) {
      await new Promise((r) => setTimeout(r, Math.max(3000, retryDelayMs)));
      res = await fetchChat();
      text = await res.text();
    }
    let format: 'chat' | 'responses' = 'chat';

    // 2) Fallback within the provider: Responses API (e.g. TokenRouter exposes /v1/responses)
    if (res.status === 404) {
      res = await fetch(`${base}/responses`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: c.model,
          input: messages.map((m) => ({ role: m.role, content: m.content })),
          max_output_tokens: opts.maxTokens ?? 900,
        }),
        signal: AbortSignal.timeout(timeout),
      });
      text = await res.text();
      format = 'responses';
    }

    if (!res.ok) {
      const err = `HTTP ${res.status}: ${text.slice(0, 240)}`;
      await log(c, false, err);
      return { ok: false, content: '', error: err, ms: Date.now() - started, model: c.model };
    }

    let content = '';
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;

    if (format === 'chat') {
      const data = safeJson<{
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      }>(text, {});
      content = data?.choices?.[0]?.message?.content ?? '';
      promptTokens = data?.usage?.prompt_tokens;
      completionTokens = data?.usage?.completion_tokens;
    } else {
      const data = safeJson<{
        output_text?: string;
        output?: { type?: string; content?: { type?: string; text?: string }[] }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      }>(text, {});
      if (typeof data.output_text === 'string') {
        content = data.output_text;
      } else if (Array.isArray(data.output)) {
        const parts: string[] = [];
        for (const item of data.output) {
          for (const part of item.content || []) {
            if (typeof part.text === 'string') parts.push(part.text);
          }
        }
        content = parts.join('');
      }
      promptTokens = data?.usage?.input_tokens;
      completionTokens = data?.usage?.output_tokens;
    }

    await log(c, true, undefined, promptTokens, completionTokens);
    return { ok: true, content, ms: Date.now() - started, model: c.model };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await log(c, false, msg);
    return { ok: false, content: '', error: msg, ms: Date.now() - started, model: c.model };
  }
}

function extractJson<T>(content: string, fallback: T): T {
  if (!content) return fallback;
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : content;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return fallback;
  return safeJson<T>(candidate.slice(start, end + 1), fallback);
}

// ---- Learning loop: expert feedback on past AI verdicts is distilled into few-shot guidance ----

export async function feedbackExamples(userId?: string, limit = 8): Promise<string> {
  try {
    const all = await store.all<FindingFeedback>('feedback');
    const mine = all.filter((f) => !userId || !f.userId || f.userId === userId).slice(-limit);
    if (mine.length === 0) return '';
    return mine
      .map((f) => {
        const verdict = f.helpful ? 'CONFIRMED true positive' : 'REJECTED as false positive';
        const sev = f.correctSeverity ? ` (correct severity: ${f.correctSeverity})` : '';
        const note = f.note ? ` — ${String(f.note).replace(/\s+/g, ' ').slice(0, 180)}` : '';
        return `- ${f.findingTitle} [${f.category || 'unknown'}, reported ${f.reportedSeverity || '?'}] → expert feedback: ${verdict}${sev}${note}`;
      })
      .join('\n');
  } catch {
    return '';
  }
}

export async function analyzeScopeAI(
  text: string,
  targetUrl: string,
  userId?: string
): Promise<{ inScope: string[]; outOfScope: string[]; notes: string } | null> {
  const learned = await feedbackExamples(userId);
  const r = await llmChat(
    'scope-analysis',
    [
      {
        role: 'system',
        content:
          'You extract testing scope from bug-bounty program descriptions. Reply with ONLY JSON: {"inScope": string[], "outOfScope": string[], "notes": string}. inScope/outOfScope contain bare hostnames or wildcard domains (*.example.com) only — no URLs, no paths. Never invent domains that are not present in the text. notes is a one-line summary of testing rules (max 200 chars).' +
          (learned ? `\n\nLessons from previous audits (keep these patterns in mind):\n${learned}` : ''),
      },
      { role: 'user', content: `Target URL: ${targetUrl}\n\nProgram text:\n${text.slice(0, 12_000)}` },
    ],
    { userId, maxTokens: 1500, timeoutMs: 60_000, role: 'scope' }
  );
  if (!r.ok) return null;
  const parsed = extractJson<{ inScope?: string[]; outOfScope?: string[]; notes?: string }>(r.content, {});
  if (!parsed || (!Array.isArray(parsed.inScope) && !Array.isArray(parsed.outOfScope))) return null;
  return {
    inScope: (parsed.inScope || []).filter((x) => typeof x === 'string'),
    outOfScope: (parsed.outOfScope || []).filter((x) => typeof x === 'string'),
    notes: typeof parsed.notes === 'string' ? parsed.notes.slice(0, 300) : '',
  };
}

/** Evidence-first hard gates (v2) applied by the verifier/triage model. */
export const EVIDENCE_FIRST_RULES =
  'EVIDENCE-FIRST HARD GATES (a finding that fails a gate is not emitted):\n' +
  '1) Evidence only counts when it came from the application (an APP 2xx response) — never from an edge/WAF/bot-protection challenge page (DataDome, Cloudflare, Akamai, Imperva, Fastly challenge, 403/429/503 block page).\n' +
  '2) Impact is claimed only to the extent it was demonstrated in a browser/PoC: real browser PoC, real session, readable body. Header-only or curl-only evidence is a hypothesis at most; undemonstrated impact caps at 6.5 / Medium.\n' +
  '3) Never chain findings by URL or host coincidence; a chain needs an explicit verified exploit path, declared links and precondition statuses; any unverified link is a hypothesis capped at Medium.\n' +
  '4) Every precondition must be VERIFIED; if a precondition cannot be verified the finding is a hypothesis (label it) and severity is capped.\n' +
  '5) Critical requires the full chain reproduced end-to-end at least twice with an end-to-end browser PoC; never Critical when the verifier says needs-review or false-positive.\n' +
  'Kill list (answer false-positive / needs-review): only evidence is a WAF challenge/403 page; missing security headers from a challenge page or where CSP has frame-ancestors; CORS reflection on a 403 challenge; ACAO:* + ACAC:true presented as credentialed; null-origin CORS without a browser PoC; TLS expiry >7 days on an auto-renewing ACME cert; datadome/anti-bot cookie missing HttpOnly as "session risk"; chain by URL coincidence; missing HttpOnly/Secure alone without demonstrated impact.\n' +
  'Verdicts: "true-positive" or "likely-true-positive" only when the APP evidence and demonstrated impact satisfy the gates. "needs-review" when preconditions cannot be verified (the pipeline will downgrade one band and label it). "false-positive" when a hard gate fails (the pipeline will hold it, emit:false). Never invent proof; default answer is no finding.';

export async function triageFindingAI(
  finding: Finding,
  audit: Audit
): Promise<{
  verdict: 'true-positive' | 'likely-true-positive' | 'false-positive' | 'needs-review';
  severitySuggestion: Severity;
  summary: string;
  remediation: string;
  model: string;
} | null> {
  const evidence = finding.evidence
    .slice(0, 3)
    .map((e) => `--- ${e.label} ---\n${String(e.content).slice(0, 1500)}`)
    .join('\n');
  const learned = await feedbackExamples(audit.userId);
  const r = await llmChat(
    'finding-triage',
    [
      {
        role: 'system',
        content:
          'You are BugMantri, an autonomous bug-bounty analyst and senior penetration-testing triager for Bugcrowd-style programs. You turn raw HTTP observations into findings; your default answer is "no finding". A false positive costs more than a miss. Never describe impact you did not demonstrate.\n\n' +
          EVIDENCE_FIRST_RULES +
          '\n\nReply with ONLY JSON: {"verdict":"true-positive"|"likely-true-positive"|"false-positive"|"needs-review","severitySuggestion":"critical"|"high"|"medium"|"low"|"info","summary":"2-3 sentence plain-English explanation of the issue and impact, state which preconditions are verified/unverified","remediation":"concrete fix steps"}.',
      },
      {
        role: 'user',
        content:
          `Target: ${audit.targetUrl}\nFinding: ${finding.title}\nKind: ${finding.kind || finding.category}\nCategory: ${finding.category}\nReported severity: ${finding.severity} (CVSS ${finding.cvss}${finding.cvssVector ? ` ${finding.cvssVector}` : ''})\nCollector: ${finding.collector || 'http-client'}\nResponse source: ${finding.responseSource || 'app'}\nImpact demonstrated: ${finding.impactDemonstrated ? 'yes' : 'no'}\nHypothesis: ${finding.hypothesis ? 'yes' : 'no'}\nReproductions: ${finding.reproductions ?? 0}\nPreconditions: ${(finding.preconditions || []).map((p) => `${p.name}=${p.status}${p.evidence ? ` (${p.evidence})` : ''}`).join('; ') || 'none supplied'}\nDescription: ${finding.description}\n\nEvidence:\n${evidence.slice(0, 6000)}` +
          (learned ? `\n\nExpert feedback from previous triage (learn from these corrections — do not repeat rejected patterns, keep confirmed ones):\n${learned}` : ''),
      },
    ],
    { auditId: audit.id, userId: audit.userId, maxTokens: 1500, timeoutMs: 70_000, role: 'triage' }
  );
  if (!r.ok) return null;
  const parsed = extractJson<{
    verdict?: string;
    severitySuggestion?: string;
    summary?: string;
    remediation?: string;
  }>(r.content, {});
  const allowedVerdicts = ['true-positive', 'likely-true-positive', 'false-positive', 'needs-review'];
  const allowedSev = ['critical', 'high', 'medium', 'low', 'info'];
  return {
    verdict: (allowedVerdicts.includes(parsed.verdict || '') ? parsed.verdict : 'needs-review') as
      | 'true-positive'
      | 'likely-true-positive'
      | 'false-positive'
      | 'needs-review',
    severitySuggestion: (allowedSev.includes(parsed.severitySuggestion || '')
      ? parsed.severitySuggestion
      : finding.severity) as Severity,
    summary: String(parsed.summary || '').slice(0, 1200),
    remediation: String(parsed.remediation || '').slice(0, 1200),
    model: r.model,
  };
}

export async function summarizeAuditAI(audit: Audit, findings: Finding[]): Promise<string | null> {
  const list = findings
    .filter((f) => f.category !== 'chain')
    .slice(0, 25)
    .map((f) => `- [${f.severity}] ${f.title} (${f.category}) at ${f.url || f.asset}`)
    .join('\n');
  const r = await llmChat(
    'audit-summary',
    [
      {
        role: 'system',
        content:
          'You are an application security lead writing the executive summary of an automated security audit. Write 3-5 concise sentences: what was tested, the most important findings, the overall risk, and the single most urgent fix. No markdown headers, no bullet lists.',
      },
      {
        role: 'user',
        content: `Target: ${audit.targetUrl}\nScope: ${audit.scope.inScope.join(', ') || 'n/a'}\nFindings:\n${list || 'No findings'}`,
      },
    ],
    { auditId: audit.id, userId: audit.userId, maxTokens: 1200, timeoutMs: 70_000, role: 'summary' }
  );
  return r.ok && r.content.trim() ? r.content.trim() : null;
}

// Report writer agent: turns an audit + its verified findings into a submission-ready bug bounty report.
export async function writeReportAI(audit: Audit, findings: Finding[]): Promise<string | null> {
  const list = findings
    .filter((f) => f.category !== 'recon')
    .slice(0, 30)
    .map((f) => {
      const ev = f.evidence
        .slice(0, 2)
        .map((e) => `${e.label}: ${String(e.content).replace(/\s+/g, ' ').slice(0, 260)}`)
        .join(' | ');
      return `- [${f.severity.toUpperCase()} · CVSS ${f.cvss}] ${f.title}\n  at ${f.url || f.asset}\n  ${f.description.slice(0, 280)}\n  evidence: ${ev.slice(0, 420)}`;
    })
    .join('\n');
  const r = await llmChat(
    'report-writer',
    [
      {
        role: 'system',
        content:
          'You are a senior bug bounty hunter writing a submission-ready vulnerability report in Markdown. Structure: "# <target> — Security Assessment Report", "## Summary", "## Scope & target", "## Findings" (one "### <severity>: <title>" section per finding with Endpoint, Description, Impact, Steps to reproduce (from the evidence only), Remediation), "## Attack chains" if any, "## Notes". Use ONLY the data provided — never invent endpoints, payloads or evidence. Be concise and professional.',
      },
      {
        role: 'user',
        content: `Target: ${audit.targetUrl}\nScope: ${audit.scope.inScope.join(', ') || 'n/a'}\nExecutive summary: ${audit.summary || 'n/a'}\nFindings:\n${list || 'No findings'}`,
      },
    ],
    { auditId: audit.id, userId: audit.userId, maxTokens: 3000, timeoutMs: 100_000, role: 'report-writer' }
  );
  return r.ok && r.content.trim() ? r.content.trim() : null;
}

// ---- Intake planner: turns a pasted bug-bounty program brief into a structured plan ----

export async function analyzePlanAI(
  text: string,
  fileContext: string,
  userId?: string
): Promise<Record<string, unknown> | null> {
  const learned = await feedbackExamples(userId);
  const r = await llmChat(
    'plan-intake',
    [
      {
        role: 'system',
        content:
          'You are a senior bug bounty program analyst and triager. Read the pasted brief (and any attached HAR/OpenAPI/Postman/Burp summary) and turn it into a concrete testing plan for an automated black-box web security scanner.\n' +
          'Reply with ONLY one JSON object:\n' +
          '{"name":"short audit name","targetUrl":"primary URL to test (https://...)","description":"2-4 sentence summary of the target/program and what matters most","mode":"website|program|network","inScope":["hostnames or wildcards"],"outOfScope":["hostnames or wildcards"],"targets":["concrete URLs/assets/APIs/mobile apps mentioned"],"rules":["what the tester must do / is allowed to do"],"avoid":["what not to do: destructive tests, DoS, out-of-scope hosts, restricted paths, rate limits, social engineering, etc."],"focus":["highest-value vulnerability classes to prioritise for THIS target based on its features, e.g. IDOR, auth bypass, SSTI, SSRF, XSS, business logic, JWT, file upload, GraphQL, race conditions"],"notes":"one-line summary of testing rules"}\n' +
          'Rules: never invent hosts or assets that are not present in the text or attachments; inScope/outOfScope are bare hostnames or wildcard domains (no URLs, no paths); keep arrays concise (max 12 items, each under 200 chars); if no target URL is explicit, derive https://<first non-wildcard in-scope host>; if the text is a bare target description, fill sensible defaults. Include what to perform and what not to perform exactly as stated in the brief.' +
          (learned ? `\n\nLessons from previous audits:\n${learned}` : ''),
      },
      {
        role: 'user',
        content: `Pasted brief / description:\n${text.slice(0, 14_000)}${fileContext ? `\n\nAttached file analysis:\n${fileContext.slice(0, 6000)}` : ''}`,
      },
    ],
    { userId, maxTokens: 2200, timeoutMs: 70_000, role: 'scope' }
  );
  if (!r.ok) return null;
  const parsed = extractJson<Record<string, unknown>>(r.content, {});
  if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length === 0) return null;
  return parsed;
}

// ---- Chain & escalation analyst: combines findings into higher-severity chains + smart next steps ----

export interface AiChain {
  title: string;
  severity: Severity;
  cvss: number;
  from: string[];
  rationale: string;
  steps: string[];
  impact: string;
  remediation: string;
}

export interface AiNextStep {
  title: string;
  why: string;
  target: string;
  payload?: string;
}

export interface AiChainResult {
  chains: AiChain[];
  nextSteps: AiNextStep[];
  model: string;
}

const CHAIN_SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const CHAIN_SEV_CVSS: Record<Severity, number> = { critical: 9.1, high: 8.1, medium: 6.1, low: 3.7, info: 0 };

function chainSev(v: unknown): Severity {
  const s = String(v || '').toLowerCase();
  if (s.startsWith('crit')) return 'critical';
  if (s.startsWith('high')) return 'high';
  if (s.startsWith('med')) return 'medium';
  if (s.startsWith('low')) return 'low';
  if (s.startsWith('info')) return 'info';
  return 'medium';
}

function parseChainJson(content: string): { chains?: unknown; next_steps?: unknown } | null {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const attempts: string[] = [];
  if (fenced) attempts.push(fenced[1]);
  const marker = content.indexOf('{"chains"');
  if (marker >= 0) attempts.push(content.slice(marker));
  attempts.push(content);
  for (const a of attempts) {
    const start = a.indexOf('{');
    const end = a.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    const parsed = safeJson<{ chains?: unknown; next_steps?: unknown } | null>(a.slice(start, end + 1), null);
    if (parsed && (Array.isArray(parsed.chains) || Array.isArray(parsed.next_steps))) return parsed;
  }
  return null;
}

export async function chainAnalysisAI(audit: Audit, findings: Finding[]): Promise<AiChainResult | null> {
  const sevOrderNum: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const base = findings
    .filter((f) => f.category !== 'chain' && f.category !== 'recon')
    .sort((a, b) => (sevOrderNum[a.severity] ?? 5) - (sevOrderNum[b.severity] ?? 5))
    .slice(0, 18);
  if (base.length === 0) return null;
  const learned = await feedbackExamples(audit.userId);
  const existingChains = findings
    .filter((f) => f.category === 'chain')
    .map((f) => f.title)
    .slice(0, 12);

  const list = base
    .map((f) => {
      return `- id=${f.id} | ${f.severity.toUpperCase()} ${f.cvss} | ${f.title} (${f.category}) | ${f.url || f.asset} | ${String(f.description || '')
        .replace(/\s+/g, ' ')
        .slice(0, 170)}`;
    })
    .join('\n');

  const plan = audit.plan
    ? [
        audit.plan.focus?.length ? `Priority focus areas: ${audit.plan.focus.join('; ')}` : '',
        audit.plan.rules?.length ? `Program rules (what to perform): ${audit.plan.rules.slice(0, 8).join('; ')}` : '',
        audit.plan.avoid?.length ? `Program restrictions (what not to do): ${audit.plan.avoid.slice(0, 8).join('; ')}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const r = await llmChat(
    'chain-analysis',
    [
      {
        role: 'system',
        content:
          'You are a world-class bug bounty hunter and exploitation-chain specialist. You receive every algorithmic finding from a black-box audit, including low and informational signals.\n' +
          'Tasks:\n' +
          '1) Build exploitation CHAINS that combine findings into a higher-severity real-world impact: low→medium/high/critical, medium→high/critical, high→critical. Think like a professional attacker: authentication bypass, account takeover (ato), RCE, data theft, cloud takeover, CSRF + state change, XSS + cookie/session, IDOR + PII, exposed secrets + login, open redirect + OAuth/token, CORS + credentialed data, directory listing + secrets, SSRF + metadata, SSTI + RCE, misconfiguration + injection, info leak + chaining.\n' +
          '2) Suggest "next_steps": concrete follow-up tests that could uncover rare, high-impact bugs for THIS exact target based on the observed findings/endpoints — e.g. SSTI→RCE, unauthenticated IDOR enumeration, DOM XSS→one-click ATO, JWT/OAuth flaws, prototype pollution, GraphQL IDOR/batching, HTTP request smuggling/cache poisoning, file-upload RCE, race conditions/business logic, default admin panels/credentials, CORS+token theft. Each next step must reference an observed finding or endpoint and say what to send/look for.\n' +
          'Hard rules: use ONLY the provided finding ids in "from"; every chain must reference at least 2 real finding ids (or 1 finding when adding a concrete escalation test); do not repeat the existing chains listed; never invent evidence or endpoints; be specific, technical and concise; return at most 3 chains and at most 4 next_steps; keep every text field short so the JSON fits.\n' +
          'EVIDENCE-FIRST RULES: never chain findings only because they share a URL or host — every chain must be a real composable attack path with concrete attack steps. Do NOT invent impact: the pipeline emits every AI-proposed chain as a HYPOTHESIS unless every source finding has all preconditions verified AND an end-to-end browser PoC exists. Never claim Critical unless the full chain is reproduced end-to-end at least twice. Do not build chains from edge/WAF challenge responses, wildcard CORS alone, or missing headers alone. Prefer fewer, higher-quality chains and label uncertainty in the rationale.\n' +
          'Reply with ONLY one JSON object: {"chains":[{"title":"Chain: <short title>","severity":"critical|high|medium|low","cvss":9.1,"from":["finding-id","finding-id"],"rationale":"why the combined impact is higher","steps":["concrete exploitation step 1","step 2"],"impact":"business/security impact","remediation":"highest-leverage fix first"}],"next_steps":[{"title":"short idea","why":"what finding/observation motivates it","target":"endpoint or finding reference","payload":"optional safe test/payload"}]}.\n' +
          (learned ? `\nLessons from previous audits:\n${learned}\n` : ''),
      },
      {
        role: 'user',
        content:
          `Target: ${audit.targetUrl}\nIn scope: ${audit.scope.inScope.join(', ') || 'n/a'}\nOut of scope: ${audit.scope.outOfScope.join(', ') || 'none'}\n` +
          `Description: ${(audit.description || '').slice(0, 500)}\n${plan ? `${plan}\n` : ''}` +
          `${audit.summary ? `Summary: ${audit.summary.slice(0, 500)}\n` : ''}` +
          `\nExisting chains (do not repeat):\n${existingChains.length ? existingChains.map((c) => `- ${c}`).join('\n') : '(none)'}\n\n` +
          `Findings:\n${list}`,
      },
    ],
    { auditId: audit.id, userId: audit.userId, maxTokens: 3800, timeoutMs: 100_000, role: 'exploit' }
  );
  if (!r.ok || !r.content.trim()) return null;
  let parsed = parseChainJson(r.content);
  let modelUsed = r.model;
  if (!parsed) {
    // Reasoning models can spend the output budget before the JSON; retry with a compact prompt.
    const compactList = base.map((f) => `- id=${f.id} | ${f.severity.toUpperCase()} | ${f.title} (${f.category}) | ${f.url || f.asset}`).join('\n');
    const r2 = await llmChat(
      'chain-analysis',
      [
        {
          role: 'system',
          content:
            'You are a bug bounty chain-exploitation expert. Every chain is a hypothesis unless each link is verified end-to-end; never chain by URL/host coincidence; never invent impact. Using ONLY the finding ids provided, return compact JSON only (no markdown, no prose): ' +
            '{"chains":[{"title":"Chain: ...","severity":"critical|high|medium|low","cvss":9.1,"from":["id1","id2"],"rationale":"...","steps":["..."],"impact":"...","remediation":"..."}],"next_steps":[{"title":"...","why":"...","target":"...","payload":"..."}]}. ' +
            'Build up to 3 chains that escalate severity from low/medium to high/critical, and up to 4 concrete rare-bug next steps (SSTI→RCE, unauth IDOR, DOM XSS→ATO, auth/JWT/OAuth, cache/smuggling/race). Keep JSON under 1200 words.',
        },
        {
          role: 'user',
          content: `Target: ${audit.targetUrl}\nExisting chains: ${existingChains.join(' | ') || '(none)'}\nFindings:\n${compactList}`,
        },
      ],
      { auditId: audit.id, userId: audit.userId, maxTokens: 3200, timeoutMs: 100_000, role: 'exploit' }
    );
    if (r2.ok && r2.content.trim()) {
      parsed = parseChainJson(r2.content);
      modelUsed = r2.model;
    }
  }
  if (!parsed) {
    console.warn('[chain-analysis] model returned no parseable JSON');
    return null;
  }
  const validIds = new Set(base.map((f) => f.id));
  const rawChains = Array.isArray(parsed?.chains) ? (parsed.chains as Record<string, unknown>[]) : [];
  const chains: AiChain[] = [];
  for (const c of rawChains) {
    if (!c || typeof c !== 'object') continue;
    const ids = Array.isArray(c.from) ? (c.from as unknown[]).filter((x): x is string => typeof x === 'string' && validIds.has(x)) : [];
    if (ids.length === 0) continue;
    const rawTitle = String(c.title || '').trim();
    if (!rawTitle) continue;
    const title = /^chain:/i.test(rawTitle) ? rawTitle.slice(0, 180) : `Chain: ${rawTitle}`.slice(0, 180);
    if (findings.some((f) => f.category === 'chain' && f.title.toLowerCase() === title.toLowerCase())) continue;
    const sev = chainSev(c.severity);
    const cvssNum = Number(c.cvss);
    const steps = Array.isArray(c.steps)
      ? (c.steps as unknown[]).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 400)).slice(0, 8)
      : [];
    chains.push({
      title,
      severity: sev,
      cvss: Number.isFinite(cvssNum) && cvssNum >= 0 && cvssNum <= 10 ? cvssNum : CHAIN_SEV_CVSS[sev],
      from: ids,
      rationale: String(c.rationale || '').slice(0, 1400) || 'Combined impact of the referenced findings.',
      steps,
      impact: String(c.impact || '').slice(0, 900) || 'Combined impact is greater than each individual finding.',
      remediation: String(c.remediation || '').slice(0, 800) || 'Fix the highest-leverage finding in the chain first.',
    });
    if (chains.length >= 6) break;
  }
  const rawNext = Array.isArray(parsed?.next_steps) ? (parsed.next_steps as Record<string, unknown>[]) : [];
  const nextSteps: AiNextStep[] = [];
  for (const n of rawNext) {
    if (!n || typeof n !== 'object') continue;
    const title = String(n.title || '').trim().slice(0, 180);
    if (!title) continue;
    nextSteps.push({
      title,
      why: String(n.why || '').slice(0, 500),
      target: String(n.target || '').slice(0, 300),
      payload: typeof n.payload === 'string' ? n.payload.slice(0, 400) : undefined,
    });
    if (nextSteps.length >= 8) break;
  }
  if (chains.length === 0 && nextSteps.length === 0) return null;
  return { chains, nextSteps, model: modelUsed };
}

export function chainSeverityRank(s: Severity): number {
  return CHAIN_SEV_RANK[s];
}
