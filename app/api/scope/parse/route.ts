import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { parseScopeText } from '@/lib/scope';
import { analyzeScopeAI, llmConfigured } from '@/lib/llm';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ text?: string; targetUrl?: string; useAi?: boolean }>(req);
  const text = body.text || '';
  const heuristic = parseScopeText(text);
  let scope = heuristic;
  let aiUsed = false;

  if (body.useAi && text.trim() && (await llmConfigured(g.user.id))) {
    const ai = await analyzeScopeAI(text, body.targetUrl || '', g.user.id);
    if (ai && (ai.inScope.length > 0 || ai.outOfScope.length > 0)) {
      const merged = {
        inScope: [...new Set([...heuristic.inScope, ...ai.inScope])],
        outOfScope: [...new Set([...heuristic.outOfScope, ...ai.outOfScope])],
        notes: ai.notes || heuristic.notes,
        source: 'ai' as const,
      };
      merged.inScope = merged.inScope.filter((h) => !merged.outOfScope.includes(h));
      scope = merged;
      aiUsed = true;
    }
  }

  // If target host is missing from in-scope and no list exists at all, add the target host.
  if (body.targetUrl && scope.inScope.length === 0) {
    try {
      scope = { ...scope, inScope: [new URL(body.targetUrl.startsWith('http') ? body.targetUrl : `https://${body.targetUrl}`).hostname] };
    } catch {
      /* ignore */
    }
  }

  return Response.json({ scope, aiUsed });
}
