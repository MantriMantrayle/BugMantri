import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { nowIso, uid } from '@/lib/helpers';
import { normalizeTargetUrl } from '@/lib/audits';
import { ensureScheduler } from '@/lib/scheduler';
import type { AuditOptions, Schedule } from '@/lib/types';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  ensureScheduler();
  const schedules = (await store.all<Schedule>('schedules')).filter((s) => userOwns(g.user.id, s));
  schedules.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return Response.json({ schedules });
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{
    name?: string;
    targetUrl?: string;
    scopeText?: string;
    outOfScopeText?: string;
    description?: string;
    intervalMinutes?: number;
    continuous?: boolean;
    options?: Partial<AuditOptions>;
  }>(req);
  try {
    const targetUrl = normalizeTargetUrl(body.targetUrl || '');
    const interval = Math.max(1, Math.min(43_200, Math.round(Number(body.intervalMinutes) || 60)));
    const schedule: Schedule = {
      id: uid(),
      userId: g.user.id,
      name: (body.name || '').trim() || `Continuous — ${new URL(targetUrl).hostname}`,
      targetUrl,
      scopeText: body.scopeText || '',
      outOfScopeText: body.outOfScopeText || '',
      description: body.description || '',
      options: {
        modules: body.options?.modules || {},
        concurrency: body.options?.concurrency || 2,
      },
      intervalMinutes: interval,
      enabled: true,
      continuous: body.continuous !== false,
      nextRunAt: new Date(Date.now() + interval * 60_000).toISOString(),
      createdAt: nowIso(),
    };
    await store.insert('schedules', schedule);
    ensureScheduler();
    return Response.json({ schedule }, { status: 201 });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Invalid schedule' }, { status: 400 });
  }
}
