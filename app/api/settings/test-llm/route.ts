import { NextRequest } from 'next/server';
import { guard } from '@/lib/api';
import { llmChat, llmConfigured } from '@/lib/llm';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const g = guard(req);
  if (g.response) return g.response;
  if (!(await llmConfigured())) {
    return Response.json({ ok: false, error: 'Fill in Base URL, API key and model first.' });
  }
  const started = Date.now();
  const r = await llmChat('connection-test', [{ role: 'user', content: 'Reply with exactly: ok' }], {
    maxTokens: 200,
    timeoutMs: 60_000,
  });
  let error = r.error;
  let hint: string | undefined;
  if (!r.ok && r.error && /model_access_denied/i.test(r.error)) {
    hint =
      'The TokenRouter key is valid, but this model is not enabled for it. Open the TokenRouter console (tokenrouter.com/console/token), edit the API key or pick a model your key can access, then update the Model field (e.g. deepseek/deepseek-v4.1-flash-1214-free).';
    error = 'TokenRouter rejected the model for this key (403 model_access_denied).';
  } else if (!r.ok && /\b429\b/.test(r.error || '')) {
    hint =
      'The free model is rate-limited right now (HTTP 429) — the engine retried once. Wait a few seconds and press Test connection again; during audits the AI stage simply yields fewer verdicts when the limit hits.';
  } else if (!r.ok && /invalid api key|invalid_api_key|authentication/i.test(r.error || '')) {
    hint = 'The API key was rejected. Check that you pasted the full key for this base URL.';
  }
  return Response.json({
    ok: r.ok,
    content: r.content.trim().slice(0, 80) || (r.ok ? '(model answered)' : ''),
    error,
    hint,
    model: r.model,
    ms: Date.now() - started,
  });
}
