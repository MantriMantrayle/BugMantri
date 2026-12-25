import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { getSettings } from '@/lib/settings';
import type { InferenceLog } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = guard(req);
  if (g.response) return g.response;
  const logs = await store.all<InferenceLog>('inference');
  logs.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const settings = await getSettings();
  const totals = logs.reduce(
    (acc, l) => {
      acc.calls += 1;
      acc.ok += l.ok ? 1 : 0;
      acc.promptTokens += l.promptTokens || 0;
      acc.completionTokens += l.completionTokens || 0;
      return acc;
    },
    { calls: 0, ok: 0, promptTokens: 0, completionTokens: 0 }
  );
  return Response.json({
    logs: logs.slice(0, 200),
    totals,
    config: { model: settings.llm.model, baseUrl: settings.llm.baseUrl, configured: Boolean(settings.llm.apiKey) },
  });
}
