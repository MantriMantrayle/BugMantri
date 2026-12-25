import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { isAdmin } from '@/lib/auth';
import { getHermesRunner, HERMES_TOOLS } from '@/lib/engine/hermes';
import { ensureScheduler } from '@/lib/scheduler';
import { nowIso, uid } from '@/lib/helpers';
import { logActivity } from '@/lib/activity';
import type { HermesTask } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  ensureScheduler();
  const admin = isAdmin(g.user);
  const showAll = admin && req.nextUrl.searchParams.get('all') === '1';
  const runner = getHermesRunner();
  const tasks = (await store.all<HermesTask>('hermes'))
    .filter((t) => showAll || t.userId === g.user.id)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((t) => ({
      ...t,
      steps: undefined,
      stepCount: (t.steps || []).length,
      isRunning: runner.isRunning(t.id),
    }));
  return Response.json({ tasks, tools: HERMES_TOOLS });
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{
    name?: string;
    goal?: string;
    tools?: string[];
    maxSteps?: number;
    intervalMinutes?: number | null;
    enabled?: boolean;
    start?: boolean;
  }>(req);
  const goal = (body.goal || '').trim();
  if (goal.length < 8) return Response.json({ error: 'Describe the goal for Hermes (at least 8 characters)' }, { status: 400 });
  const name = (body.name || '').trim().slice(0, 120) || `Hermes task — ${goal.slice(0, 48)}`;
  const tools = (Array.isArray(body.tools) ? body.tools : [...HERMES_TOOLS]).filter((t) => (HERMES_TOOLS as readonly string[]).includes(t));
  const maxSteps = Math.max(1, Math.min(12, Number(body.maxSteps) || 6));
  const intervalMinutes =
    body.intervalMinutes === null || body.intervalMinutes === undefined || Number(body.intervalMinutes) <= 0
      ? null
      : Math.max(1, Math.min(7 * 24 * 60, Math.round(Number(body.intervalMinutes))));
  const enabled = Boolean(body.enabled ?? intervalMinutes);
  const task: HermesTask = {
    id: uid(),
    userId: g.user.id,
    name,
    goal,
    tools: tools.length ? tools : [...HERMES_TOOLS],
    maxSteps,
    status: 'queued',
    steps: [],
    intervalMinutes,
    enabled,
    nextRunAt: enabled && intervalMinutes ? new Date(Date.now() + intervalMinutes * 60_000).toISOString() : undefined,
    runCount: 0,
    createdAt: nowIso(),
  };
  await store.insert('hermes', task);
  void logActivity({
    userId: g.user.id,
    email: g.user.email,
    name: g.user.name,
    type: 'hermes',
    path: '/hermes',
    meta: { action: 'create', taskId: task.id, name: task.name },
    req,
  });
  ensureScheduler();
  if (body.start !== false) {
    await getHermesRunner().start(task.id);
  }
  return Response.json({ task }, { status: 201 });
}
