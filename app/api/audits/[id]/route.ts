import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { getRunner } from '@/lib/engine/runner';
import type { Audit, Asset, Finding } from '@/lib/types';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const audit = (await store.all<Audit>('audits')).find((a) => a.id === id);
  if (!audit || !userOwns(g.user.id, audit)) return Response.json({ error: 'Audit not found' }, { status: 404 });

  // Reconcile audits that were running when the server restarted
  const runner = getRunner();
  if (
    (audit.status === 'running' || audit.status === 'queued') &&
    !runner.isRunning(audit.id) &&
    Date.now() - new Date(audit.startedAt || audit.createdAt).getTime() > 120_000
  ) {
    const updated = await store.update<Audit>('audits', audit.id, {
      status: 'failed',
      phase: 'Failed',
      error: 'Server restarted while the audit was running',
      finishedAt: new Date().toISOString(),
    });
    if (updated) Object.assign(audit, updated);
  }

  const findings = (await store.all<Finding>('findings'))
    .filter((f) => f.auditId === id)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const assets = (await store.all<Asset>('assets')).filter((a) => a.auditId === id);
  const logs = await store.readLogs(id, 600);
  return Response.json({ audit: { ...audit, isRunning: runner.isRunning(id) }, findings, assets, logs });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const body = await readJson<{ action?: string }>(req);
  const audits = await store.all<Audit>('audits');
  const audit = audits.find((a) => a.id === id);
  if (!audit || !userOwns(g.user.id, audit)) return Response.json({ error: 'Audit not found' }, { status: 404 });
  const runner = getRunner();

  switch (body.action) {
    case 'start':
    case 'rerun': {
      const r = await runner.start(id);
      if (!r.ok) return Response.json({ error: r.error || 'Could not start' }, { status: 400 });
      return Response.json({ ok: true, status: 'running' });
    }
    case 'stop': {
      await runner.stop(id);
      return Response.json({ ok: true, status: 'stopped' });
    }
    case 'delete': {
      if (runner.isRunning(id)) await runner.stop(id);
      await store.remove('audits', id);
      await store.replaceAll('findings', (await store.all<Finding>('findings')).filter((f) => f.auditId !== id));
      await store.replaceAll('assets', (await store.all<Asset>('assets')).filter((a) => a.auditId !== id));
      return Response.json({ ok: true });
    }
    default:
      return Response.json({ error: 'Unknown action' }, { status: 400 });
  }
}
