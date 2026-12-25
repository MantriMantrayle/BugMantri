import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { analyzePlanAI, llmConfigured } from '@/lib/llm';
import { buildHeuristicPlan, mergeAiPlan, planToScope, summarizeFiles, type PlanFile } from '@/lib/intake';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ text?: string; targetUrl?: string; useAi?: boolean; files?: PlanFile[] }>(req);
  const text = String(body.text || '');
  const files: PlanFile[] = Array.isArray(body.files)
    ? body.files
        .slice(0, 6)
        .map((f) => ({ name: String(f?.name || 'attachment').slice(0, 120), content: String(f?.content || '').slice(0, 300_000) }))
    : [];
  const fileSummary = summarizeFiles(files);
  const heuristic = buildHeuristicPlan(text, files, body.targetUrl ? String(body.targetUrl) : '');
  let plan = heuristic;
  let aiUsed = false;

  if (body.useAi && (text.trim() || files.length || body.targetUrl) && (await llmConfigured(g.user.id))) {
    const promptText =
      text.trim() ||
      `Target URL: ${body.targetUrl || ''}\nAttached files: ${files.map((f) => f.name).join(', ')}\nDetected hosts: ${fileSummary.hosts.join(', ')}`;
    const ai = await analyzePlanAI(promptText, fileSummary.contextText, g.user.id);
    if (ai) {
      plan = mergeAiPlan(ai as Parameters<typeof mergeAiPlan>[0], heuristic, files);
      aiUsed = plan.source === 'ai';
    }
  }
  if (plan.targetUrl && !plan.inScope.includes(hostOfSafe(plan.targetUrl)) && plan.inScope.length === 0) {
    plan.inScope = [hostOfSafe(plan.targetUrl)];
  }
  const scope = planToScope(plan);
  return Response.json({ scope, plan, aiUsed, files: fileSummary.files });
}

function hostOfSafe(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}
