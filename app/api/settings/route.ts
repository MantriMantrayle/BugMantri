import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { getSettings, normalizeModels, normalizeProxyConfig, normalizeProviders, saveSettings } from '@/lib/settings';
import type { Settings } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  return Response.json({ settings: await getSettings(g.user.id) });
}

export async function PUT(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<Partial<Settings>>(req);
  const current = await getSettings(g.user.id);
  const next: Settings = {
    llm: {
      baseUrl: (body.llm?.baseUrl ?? current.llm.baseUrl).trim(),
      apiKey: (body.llm?.apiKey ?? current.llm.apiKey).trim(),
      model: (body.llm?.model ?? current.llm.model).trim(),
    },
    proxy: body.proxy ? normalizeProxyConfig(body.proxy) : current.proxy,
    userAgent: (body.userAgent ?? current.userAgent).trim() || current.userAgent,
    agent: {
      enabled: body.agent?.enabled ?? current.agent.enabled,
      maxSteps: Math.max(1, Math.min(8, Number(body.agent?.maxSteps ?? current.agent.maxSteps) || 3)),
    },
    captcha: {
      enabled: body.captcha?.enabled ?? current.captcha.enabled,
      provider: body.captcha?.provider === '2captcha' ? '2captcha' : body.captcha?.provider === 'local' ? 'local' : current.captcha.provider,
      apiKey: body.captcha?.apiKey ?? current.captcha.apiKey,
      baseUrl: body.captcha?.baseUrl ?? current.captcha.baseUrl,
    },
    providers: body.providers !== undefined ? normalizeProviders(body.providers) : current.providers || [],
    models: body.models !== undefined ? normalizeModels(body.models) : current.models || {},
  };
  await saveSettings(g.user.id, next);
  return Response.json({ settings: await getSettings(g.user.id) });
}
