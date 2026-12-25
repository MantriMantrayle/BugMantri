import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { getSettings, saveSettings } from '@/lib/settings';
import type { Settings } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = guard(req);
  if (g.response) return g.response;
  return Response.json({ settings: await getSettings() });
}

export async function PUT(req: NextRequest) {
  const g = guard(req);
  if (g.response) return g.response;
  const body = await readJson<Partial<Settings>>(req);
  const current = await getSettings();
  const next: Settings = {
    llm: {
      baseUrl: (body.llm?.baseUrl ?? current.llm.baseUrl).trim(),
      apiKey: (body.llm?.apiKey ?? current.llm.apiKey).trim(),
      model: (body.llm?.model ?? current.llm.model).trim(),
    },
    proxy: {
      mode: body.proxy?.mode === 'proxy' ? 'proxy' : 'direct',
      url: (body.proxy?.url ?? current.proxy.url).trim(),
    },
    userAgent: (body.userAgent ?? current.userAgent).trim() || current.userAgent,
    agent: {
      enabled: body.agent?.enabled ?? current.agent.enabled,
      maxSteps: Math.max(1, Math.min(8, Number(body.agent?.maxSteps ?? current.agent.maxSteps) || 3)),
    },
  };
  await saveSettings(next);
  return Response.json({ settings: await getSettings() });
}
