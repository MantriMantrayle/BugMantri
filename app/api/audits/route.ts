import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { createAudit, type CreateAuditInput } from '@/lib/audits';
import { getRunner } from '@/lib/engine/runner';
import { ensureScheduler } from '@/lib/scheduler';
import { userOwns } from '@/lib/tenancy';
import { logActivity } from '@/lib/activity';
import type { Audit, Finding } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  ensureScheduler();
  const allAudits = await store.all<Audit>('audits');
  const audits = allAudits.filter((a) => userOwns(g.user.id, a));
  const ownedIds = new Set(audits.map((a) => a.id));
  const findings = (await store.all<Finding>('findings')).filter((f) => ownedIds.has(f.auditId));
  const runner = getRunner();
  const list = audits
    .map((a) => {
      const fs = findings.filter((f) => f.auditId === a.id);
      return {
        ...a,
        isRunning: runner.isRunning(a.id),
        findingCount: fs.length,
        counts: {
          critical: fs.filter((f) => f.severity === 'critical').length,
          high: fs.filter((f) => f.severity === 'high').length,
          medium: fs.filter((f) => f.severity === 'medium').length,
          low: fs.filter((f) => f.severity === 'low').length,
          info: fs.filter((f) => f.severity === 'info').length,
        },
      };
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return Response.json({ audits: list });
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<CreateAuditInput & { start?: boolean }>(req);
  try {
    const audit = await createAudit({ ...body, userId: g.user.id });
    void logActivity({
      userId: g.user.id,
      email: g.user.email,
      name: g.user.name,
      type: 'audit_created',
      path: `/audits/${audit.id}`,
      meta: { auditId: audit.id, name: audit.name, targetUrl: audit.targetUrl },
      req,
    });
    if (body.start !== false) {
      await getRunner().start(audit.id);
    }
    return Response.json({ audit }, { status: 201 });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Could not create audit' }, { status: 400 });
  }
}
