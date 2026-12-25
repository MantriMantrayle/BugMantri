import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { userOwns } from '@/lib/tenancy';
import type { Audit } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const sp = req.nextUrl.searchParams;
  const auditId = sp.get('auditId');
  const limit = Math.max(10, Math.min(1000, Number(sp.get('limit')) || 300));

  const audits = (await store.all<Audit>('audits')).filter((a) => userOwns(g.user.id, a));
  const auditNames: Record<string, string> = {};
  for (const a of audits) auditNames[a.id] = a.name;

  let logs: unknown[];
  if (auditId) {
    if (!auditNames[auditId]) return Response.json({ logs: [], auditNames: {} });
    logs = await store.readLogs(auditId, limit);
  } else {
    logs = (await store.readAllLogs(1000)).filter((l) => auditNames[(l as { auditId?: string }).auditId || '']);
    logs = logs.slice(-limit);
  }
  return Response.json({ logs, auditNames });
}
