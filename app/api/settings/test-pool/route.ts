import { NextRequest } from 'next/server';
import { guard } from '@/lib/api';
import { llmConfigured, testPool } from '@/lib/llm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Tests every configured API key in the pool in parallel and returns per-key results.
export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  if (!(await llmConfigured(g.user.id))) {
    return Response.json({ ok: false, results: [], error: 'No API key configured yet — add at least one key first.' });
  }
  const results = await testPool(g.user.id);
  return Response.json({ ok: results.some((r) => r.ok), results });
}
