import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { isAdmin } from '@/lib/auth';
import { getHermesRunner } from '@/lib/engine/hermes';
import { nowIso } from '@/lib/helpers';
import type { HermesTask } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const task = (await store.all<HermesTask>('hermes')).find((t) => t.id === id);
  if (!task || (!isAdmin(g.user) && task.userId !== g.user.id)) {
    return Response.json({ error: 'Task not found' }, { status: 404 });
  }
  return Response.json({ task: { ...task, isRunning: getHermesRunner().isRunning(id) } });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const body = await readJson<{ action?: string }>(req);
  const task = (await store.all<HermesTask>('hermes')).find((t) => t.id === id);
  if (!task || (!isAdmin(g.user) && task.userId !== g.user.id)) {
    return Response.json({ error: 'Task not found' }, { status: 404 });
  }
  const runner = getHermesRunner();
  const action = body.action || '';
  if (action === 'start') {
    const r = await runner.start(id);
    if (!r.ok) return Response.json({ error: r.error || 'Could not start' }, { status: 400 });
    return Response.json({ ok: true, status: 'running' });
  }
  if (action === 'stop') {
    await runner.stop(id);
    return Response.json({ ok: true, status: 'stopped' });
  }
  if (action === 'toggle') {
    const next = !task.enabled;
    await store.update<HermesTask>('hermes', id, {
      enabled: next,
      nextRunAt: next && task.intervalMinutes ? new Date(Date.now() + task.intervalMinutes * 60_000).toISOString() : undefined,
    });
    return Response.json({ ok: true, enabled: next });
  }
  if (action === 'delete') {
    if (runner.isRunning(id)) await runner.stop(id);
    await store.remove('hermes', id);
    return Response.json({ ok: true });
  }
  return Response.json({ error: 'Unknown action' }, { status: 400 });
}
