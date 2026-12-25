import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { nowIso } from '@/lib/helpers';
import { buildScope, defaultAuditOptions } from '@/lib/audits';
import { getRunner } from '@/lib/engine/runner';
import type { Audit, Schedule } from '@/lib/types';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const body = await readJson<{ action?: string; intervalMinutes?: number }>(req);
  const schedule = (await store.all<Schedule>('schedules')).find((s) => s.id === id);
  if (!schedule || !userOwns(g.user.id, schedule)) return Response.json({ error: 'Schedule not found' }, { status: 404 });

  if (body.action === 'toggle') {
    const enabled = !schedule.enabled;
    const updated = await store.update<Schedule>('schedules', id, {
      enabled,
      nextRunAt: enabled ? new Date(Date.now() + schedule.intervalMinutes * 60_000).toISOString() : schedule.nextRunAt,
    });
    return Response.json({ schedule: updated });
  }

  if (body.action === 'delete') {
    await store.remove('schedules', id);
    return Response.json({ ok: true });
  }

  if (body.action === 'run-now') {
    const scope = buildScope({
      targetUrl: schedule.targetUrl,
      scopeText: schedule.scopeText,
      outOfScopeText: schedule.outOfScopeText,
    });
    const audit: Audit = {
      id: globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}`,
      userId: schedule.userId || g.user.id,
      name: `${schedule.name} (manual run)`,
      targetUrl: schedule.targetUrl,
      scopeText: schedule.scopeText || '',
      outOfScopeText: schedule.outOfScopeText || '',
      description: schedule.description || '',
      scope,
      options: defaultAuditOptions(schedule.options),
      status: 'queued',
      progress: 0,
      phase: 'Queued',
      continuous: schedule.continuous,
      scheduleMinutes: schedule.intervalMinutes,
      authorizationConfirmed: true,
      createdAt: nowIso(),
      trigger: 'continuous',
    };
    await store.insert('audits', audit);
    await store.update<Schedule>('schedules', id, {
      lastRunAt: nowIso(),
      nextRunAt: new Date(Date.now() + schedule.intervalMinutes * 60_000).toISOString(),
    });
    await getRunner().start(audit.id);
    return Response.json({ ok: true, auditId: audit.id });
  }

  return Response.json({ error: 'Unknown action' }, { status: 400 });
}
