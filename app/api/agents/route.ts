import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { isAdmin } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { buildCandidates, poolStatus } from '@/lib/llm';
import { AGENT_ROSTER } from '@/lib/agents';
import { PROVIDERS } from '@/lib/providers';
import type { FindingFeedback, InferenceLog } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function maskKey(k: string): string {
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const settings = await getSettings(g.user.id);
  const candidates = buildCandidates(settings);
  const models = [
    ...(settings.llm.apiKey && settings.llm.baseUrl && settings.llm.model
      ? [
          {
            id: 'primary',
            kind: 'primary' as const,
            label: 'Primary provider',
            baseUrl: settings.llm.baseUrl,
            model: settings.llm.model,
            key: maskKey(settings.llm.apiKey),
            tags: ['general'],
          },
        ]
      : []),
    ...(settings.providers || [])
      .filter((p) => p.enabled !== false && p.apiKey && p.baseUrl && p.model)
      .map((p) => ({
        id: p.id,
        kind: 'fallback' as const,
        label: p.name || p.baseUrl,
        baseUrl: p.baseUrl,
        model: p.model,
        key: maskKey(p.apiKey),
        tags: p.tags && p.tags.length ? p.tags : ['general'],
      })),
  ];

  const admin = isAdmin(g.user);
  const pool = await poolStatus(g.user.id);
  const [allFeedback, allInference] = await Promise.all([
    store.all<FindingFeedback>('feedback'),
    store.all<InferenceLog>('inference'),
  ]);
  const feedback = allFeedback.filter((f) => admin || !f.userId || f.userId === g.user.id);
  const inference = allInference.filter((l) => admin || !l.userId || l.userId === g.user.id);

  const byModel = new Map<string, { model: string; calls: number; ok: number; totalMs: number; purposes: Set<string> }>();
  for (const l of inference) {
    const key = l.model || 'unknown';
    const row = byModel.get(key) || { model: key, calls: 0, ok: 0, totalMs: 0, purposes: new Set<string>() };
    row.calls += 1;
    if (l.ok) row.ok += 1;
    row.totalMs += l.ms || 0;
    row.purposes.add(l.purpose);
    byModel.set(key, row);
  }
  const inferenceRows = [...byModel.values()]
    .map((r) => ({
      model: r.model,
      calls: r.calls,
      ok: r.ok,
      okRate: r.calls ? Math.round((r.ok / r.calls) * 100) : 0,
      avgMs: r.calls ? Math.round(r.totalMs / r.calls) : 0,
      purposes: [...r.purposes].slice(0, 6),
    }))
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 30);

  return Response.json({
    configured: candidates.length > 0,
    chain: models,
    pool,
    models: settings.models || {},
    providers: PROVIDERS,
    agents: AGENT_ROSTER,
    learning: {
      total: feedback.length,
      confirmed: feedback.filter((f) => f.helpful).length,
      rejected: feedback.filter((f) => !f.helpful).length,
      accuracy: feedback.length ? Math.round((feedback.filter((f) => f.helpful).length / feedback.length) * 100) : null,
      recent: feedback.slice(-12).reverse(),
    },
    inference: inferenceRows,
    inferenceTotal: inference.length,
  });
}
