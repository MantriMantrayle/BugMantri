import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import type { Audit } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = guard(req);
  if (g.response) return g.response;
  const sp = req.nextUrl.searchParams;
  const auditId = sp.get('auditId');
  const limit = Math.max(10, Math.min(1000, Number(sp.get('limit')) || 300));
  const logs = auditId ? store.readLogs(auditId, limit) : store.readAllLogs(limit);
  const audits = await store.all<Audit>('audits');
  const auditNames: Record<string, string> = {};
  for (const a of audits) auditNames[a.id] = a.name;
  return Response.json({ logs, auditNames });
}
