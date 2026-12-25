import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { buildGraph } from '@/lib/engine/correlate';
import type { Asset, Audit, Finding } from '@/lib/types';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const auditId = req.nextUrl.searchParams.get('auditId');
  const audits = (await store.all<Audit>('audits')).filter((a) => userOwns(g.user.id, a));
  const audit = auditId
    ? audits.find((a) => a.id === auditId)
    : [...audits].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (!audit) return Response.json({ error: 'No audit found' }, { status: 404 });
  const findings = (await store.all<Finding>('findings')).filter((f) => f.auditId === audit.id);
  const assets = (await store.all<Asset>('assets')).filter((a) => a.auditId === audit.id);
  const graph = buildGraph(audit, findings, assets);
  return Response.json({
    audit: { id: audit.id, name: audit.name, targetUrl: audit.targetUrl, status: audit.status },
    graph,
  });
}
