import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import type { Audit, Finding } from '@/lib/types';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';

const SEV_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const sp = req.nextUrl.searchParams;
  const auditId = sp.get('auditId');
  const severity = sp.get('severity');
  const category = sp.get('category');
  const q = (sp.get('q') || '').toLowerCase();

  const audits = (await store.all<Audit>('audits')).filter((a) => userOwns(g.user.id, a));
  const auditById = new Map(audits.map((a) => [a.id, a]));
  let findings = (await store.all<Finding>('findings')).filter((f) => auditById.has(f.auditId));
  if (auditId) findings = findings.filter((f) => f.auditId === auditId);
  if (severity && severity !== 'all') findings = findings.filter((f) => f.severity === severity);
  if (category && category !== 'all') findings = findings.filter((f) => f.category === category);
  if (q) {
    findings = findings.filter(
      (f) =>
        f.title.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q) ||
        (f.url || '').toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q)
    );
  }
  findings = findings
    .map((f) => ({
      ...f,
      auditName: auditById.get(f.auditId)?.name || 'Unknown audit',
      targetUrl: auditById.get(f.auditId)?.targetUrl || f.asset,
    }))
    .sort((a, b) => {
      const s = (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9);
      return s !== 0 ? s : String(b.createdAt).localeCompare(String(a.createdAt));
    });

  return Response.json({ findings });
}
