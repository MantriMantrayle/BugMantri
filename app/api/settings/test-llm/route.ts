import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { llmChat, llmConfigured, testCandidate, type LlmResult } from '@/lib/llm';

export const dynamic = 'force-dynamic';

function explain(r: LlmResult): { error?: string; hint?: string } {
  let error = r.error;
  let hint: string | undefined;
  if (!r.ok && r.error && /model_access_denied/i.test(r.error)) {
    hint =
      'The key is valid, but this model is not enabled for it. In your provider console enable the model or pick one the key can access, then update the Model field.';
    error = 'The provider rejected the model for this key (403 model_access_denied).';
  } else if (!r.ok && /\b429\b/.test(r.error || '')) {
    hint = 'The model is rate-limited right now (HTTP 429). Wait a few seconds and press Test connection again.';
  } else if (!r.ok && /\b402\b/.test(r.error || '')) {
    hint = 'The provider says the account is out of credits/quota (HTTP 402). Check your provider quota or switch to another provider in the model chain.';
  } else if (!r.ok && /invalid api key|invalid_api_key|authentication|401/i.test(r.error || '')) {
    hint = 'The API key was rejected. Check that you pasted the full key for this provider / base URL.';
  } else if (!r.ok && /ENOTFOUND|ECONNREFUSED|fetch failed|timed out/i.test(r.error || '')) {
    hint = 'Could not reach the base URL. Check the URL (it must be reachable from BugMantri’s server, not just from your computer — localhost only works when the server runs on the same machine).';
  }
  return { error, hint };
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ baseUrl?: string; apiKey?: string; model?: string }>(req);
  const started = Date.now();

  const direct = Boolean(body.baseUrl && body.apiKey && body.model);
  if (direct) {
    const baseUrl = String(body.baseUrl).trim();
    if (!/^https?:\/\//i.test(baseUrl)) {
      return Response.json({ ok: false, error: 'Base URL must start with http:// or https://' });
    }
    const r = await testCandidate({ baseUrl, apiKey: String(body.apiKey).trim(), model: String(body.model).trim() });
    const { error, hint } = explain(r);
    return Response.json({
      ok: r.ok,
      content: r.content.trim().slice(0, 80) || (r.ok ? '(model answered)' : ''),
      error,
      hint,
      model: r.model,
      ms: Date.now() - started,
    });
  }

  if (!(await llmConfigured(g.user.id))) {
    return Response.json({ ok: false, error: 'Fill in Base URL, API key and model first.' });
  }
  const r = await llmChat('connection-test', [{ role: 'user', content: 'Reply with exactly: ok' }], {
    userId: g.user.id,
    maxTokens: 200,
    timeoutMs: 60_000,
  });
  const { error, hint } = explain(r);
  return Response.json({
    ok: r.ok,
    content: r.content.trim().slice(0, 80) || (r.ok ? '(model answered)' : ''),
    error,
    hint,
    model: r.model,
    ms: Date.now() - started,
  });
}
