import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { userOwns } from '@/lib/tenancy';
import { nowIso } from '@/lib/helpers';
import { buildAiReport, buildTemplateReport } from '@/lib/engine/report';
import type { Audit, Finding } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function loadOwned(req: NextRequest, id: string) {
  const g = await guard(req);
  if (g.response) return { response: g.response };
  const audit = (await store.all<Audit>('audits')).find((a) => a.id === id);
  if (!audit || !userOwns(g.user.id, audit)) {
    return { response: Response.json({ error: 'Audit not found' }, { status: 404 }) };
  }
  const findings = (await store.all<Finding>('findings')).filter((f) => f.auditId === id);
  return { g, audit, findings };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await loadOwned(req, id);
  if (owned.response) return owned.response;
  const audit = owned.audit!;
  if (!audit.report) {
    const report = buildTemplateReport(audit, owned.findings || []);
    return Response.json({ report, engine: 'template', generatedAt: nowIso(), saved: false });
  }
  return Response.json({ report: audit.report, engine: audit.reportEngine || 'template', generatedAt: audit.reportAt, saved: true });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await loadOwned(req, id);
  if (owned.response) return owned.response;
  const audit = owned.audit!;
  const body = await readJson<{ engine?: string }>(req);
  const wantAi = body.engine !== 'template';
  let report: string;
  let engine: 'ai' | 'template';
  if (wantAi) {
    const built = await buildAiReport(audit, owned.findings || []);
    report = built.report;
    engine = built.engine;
  } else {
    report = buildTemplateReport(audit, owned.findings || []);
    engine = 'template';
  }
  const reportAt = nowIso();
  await store.update<Audit>('audits', audit.id, { report, reportAt, reportEngine: engine });
  return Response.json({ report, engine, generatedAt: reportAt, saved: true });
}
