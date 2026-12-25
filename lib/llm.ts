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
}

// Ordered model chain: the primary provider (Settings → AI model), then every saved fallback
// provider (Settings → model chain). A per-agent model override can be set in Settings.models[role].
export function buildCandidates(s: Settings, role?: string): Candidate[] {
  const list: Candidate[] = [];
  const override = role && s.models && typeof s.models[role] === 'string' ? s.models[role].trim() : '';
  const primaryModel = override || s.llm.model;
  if (s.llm.apiKey && s.llm.baseUrl && primaryModel) {
    list.push({ id: 'primary', label: 'primary', baseUrl: s.llm.baseUrl, apiKey: s.llm.apiKey, model: primaryModel });
  }
  for (const p of (s.providers || []) as LlmProviderConfig[]) {
    if (p.enabled === false || !p.apiKey || !p.baseUrl || !p.model) continue;
    list.push({ id: p.id, label: p.name || p.baseUrl, baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model });
  }
  const seen = new Set<string>();
  return list.filter((c) => {
    const key = `${c.baseUrl.replace(/\/+$/, '')}|${c.model}|${c.apiKey.slice(-8)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function llmConfigured(userId?: string): Promise<boolean> {
  const s = await getSettings(userId);
  return buildCandidates(s).length > 0;
}

// Test one provider configuration directly (Settings → model chain “Test” buttons).
export async function testCandidate(p: { baseUrl: string; apiKey: string; model: string }): Promise<LlmResult> {
  const candidate: Candidate = { id: 'test', label: 'test', baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model };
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

  let last: LlmResult = { ok: false, content: '', error: 'No provider answered', ms: 0, model: candidates[0].model };
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const r = await attemptCandidate(c, purpose, messages, opts, log, i === 0 ? 0 : 2500);
    if (r.ok) return r;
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
    if (res.status === 429 || res.status === 503) {
      await new Promise((r) => setTimeout(r, retryDelayMs || 3000));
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
          'You are a senior penetration-testing triager. Verify the finding strictly from the evidence provided. Do not invent proof. Reply with ONLY JSON: {"verdict":"true-positive"|"likely-true-positive"|"false-positive"|"needs-review","severitySuggestion":"critical"|"high"|"medium"|"low"|"info","summary":"2-3 sentence plain-English explanation of the issue and impact","remediation":"concrete fix steps"}.',
      },
      {
        role: 'user',
        content:
          `Target: ${audit.targetUrl}\nFinding: ${finding.title}\nCategory: ${finding.category}\nReported severity: ${finding.severity} (CVSS ${finding.cvss})\nDescription: ${finding.description}\n\nEvidence:\n${evidence.slice(0, 6000)}` +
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
