import * as store from './store';
import { getSettings } from './settings';
import type { Audit, Finding, InferenceLog, Severity } from './types';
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

export async function llmConfigured(userId?: string): Promise<boolean> {
  const s = await getSettings(userId);
  return Boolean(s.llm.apiKey && s.llm.baseUrl && s.llm.model);
}

export async function llmChat(
  purpose: string,
  messages: ChatMessage[],
  opts: { auditId?: string; userId?: string; temperature?: number; maxTokens?: number; timeoutMs?: number } = {}
): Promise<LlmResult> {
  const s = await getSettings(opts.userId);
  const model = s.llm.model || 'deepseek-chat';
  const started = Date.now();

  const log = async (ok: boolean, error?: string, promptTokens?: number, completionTokens?: number) => {
    const entry: InferenceLog = {
      id: uid(),
      at: nowIso(),
      auditId: opts.auditId,
      userId: opts.userId,
      purpose,
      model,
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

  if (!s.llm.apiKey) {
    await log(false, 'No API key configured');
    return { ok: false, content: '', error: 'No LLM API key configured', ms: 0, model };
  }

  const base = s.llm.baseUrl.replace(/\/+$/, '');
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${s.llm.apiKey}`,
    'X-Title': 'BugMantri',
    'HTTP-Referer': 'https://bugmantri.app',
  };
  const timeout = opts.timeoutMs ?? 70_000;
  try {
    // 1) OpenAI-compatible Chat Completions (TokenRouter, OpenRouter, DeepSeek, Groq, Ollama, most routers)
    const chatBody = JSON.stringify({
      model,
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
    // Free tiers rate-limit (HTTP 429 / 503): retry twice with a short backoff
    for (let attempt = 1; attempt <= 2 && (res.status === 429 || res.status === 503); attempt++) {
      await new Promise((r) => setTimeout(r, 4000 * attempt));
      res = await fetchChat();
      text = await res.text();
    }
    let format: 'chat' | 'responses' = 'chat';

    // 2) Fallback: Responses API (e.g. TokenRouter exposes /v1/responses)
    if (res.status === 404) {
      res = await fetch(`${base}/responses`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          input: messages.map((m) => ({ role: m.role, content: m.content })),
          max_output_tokens: opts.maxTokens ?? 900,
        }),
        signal: AbortSignal.timeout(timeout),
      });
      text = await res.text();
      format = 'responses';
    }

    if (!res.ok) {
      const err = `HTTP ${res.status}: ${text.slice(0, 300)}`;
      await log(false, err);
      return { ok: false, content: '', error: err, ms: Date.now() - started, model };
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
          for (const c of item.content || []) {
            if (typeof c.text === 'string') parts.push(c.text);
          }
        }
        content = parts.join('');
      }
      promptTokens = data?.usage?.input_tokens;
      completionTokens = data?.usage?.output_tokens;
    }

    await log(true, undefined, promptTokens, completionTokens);
    return { ok: true, content, ms: Date.now() - started, model };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await log(false, msg);
    return { ok: false, content: '', error: msg, ms: Date.now() - started, model };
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

export async function analyzeScopeAI(
  text: string,
  targetUrl: string,
  userId?: string
): Promise<{ inScope: string[]; outOfScope: string[]; notes: string } | null> {
  const r = await llmChat(
    'scope-analysis',
    [
      {
        role: 'system',
        content:
          'You extract testing scope from bug-bounty program descriptions. Reply with ONLY JSON: {"inScope": string[], "outOfScope": string[], "notes": string}. inScope/outOfScope contain bare hostnames or wildcard domains (*.example.com) only — no URLs, no paths. Never invent domains that are not present in the text. notes is a one-line summary of testing rules (max 200 chars).',
      },
      { role: 'user', content: `Target URL: ${targetUrl}\n\nProgram text:\n${text.slice(0, 12_000)}` },
    ],
    { userId, maxTokens: 1500, timeoutMs: 60_000 }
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
} | null> {
  const evidence = finding.evidence
    .slice(0, 3)
    .map((e) => `--- ${e.label} ---\n${String(e.content).slice(0, 1500)}`)
    .join('\n');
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
        content: `Target: ${audit.targetUrl}\nFinding: ${finding.title}\nCategory: ${finding.category}\nReported severity: ${finding.severity} (CVSS ${finding.cvss})\nDescription: ${finding.description}\n\nEvidence:\n${evidence.slice(0, 6000)}`,
      },
    ],
    { auditId: audit.id, userId: audit.userId, maxTokens: 1500, timeoutMs: 70_000 }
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
    { auditId: audit.id, userId: audit.userId, maxTokens: 1200, timeoutMs: 70_000 }
  );
  return r.ok && r.content.trim() ? r.content.trim() : null;
}
