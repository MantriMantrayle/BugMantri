import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { userOwns } from '@/lib/tenancy';
import { nowIso, uid } from '@/lib/helpers';
import { logActivity } from '@/lib/activity';
import type { Audit, Finding, FindingFeedback } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const all = await store.all<FindingFeedback>('feedback');
  const mine = all.filter((f) => f.userId === g.user.id);
  return Response.json({
    feedback: mine.slice(-100).reverse(),
    stats: {
      total: mine.length,
      confirmed: mine.filter((f) => f.helpful).length,
      rejected: mine.filter((f) => !f.helpful).length,
    },
  });
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{
    findingId?: string;
    helpful?: boolean;
    correctSeverity?: string;
    note?: string;
  }>(req);
  if (!body.findingId || typeof body.helpful !== 'boolean') {
    return Response.json({ error: 'findingId and helpful (true/false) are required' }, { status: 400 });
  }
  const finding = (await store.all<Finding>('findings')).find((f) => f.id === body.findingId);
  if (!finding) return Response.json({ error: 'Finding not found' }, { status: 404 });
  const audit = (await store.all<Audit>('audits')).find((a) => a.id === finding.auditId);
  if (!audit || !userOwns(g.user.id, audit)) return Response.json({ error: 'Finding not found' }, { status: 404 });

  const allowedSev = ['critical', 'high', 'medium', 'low', 'info'];
  const feedback: FindingFeedback = {
    id: uid(),
    findingId: finding.id,
    findingTitle: finding.title,
    auditId: finding.auditId,
    userId: g.user.id,
    category: finding.category,
    reportedSeverity: finding.severity,
    aiVerdict: finding.ai?.verdict,
    helpful: body.helpful,
    correctSeverity: body.correctSeverity && allowedSev.includes(body.correctSeverity) ? body.correctSeverity : undefined,
    note: typeof body.note === 'string' ? body.note.trim().slice(0, 400) || undefined : undefined,
    createdAt: nowIso(),
  };
  await store.insert('feedback', feedback);
  void logActivity({
    userId: g.user.id,
    email: g.user.email,
    name: g.user.name,
    type: 'feedback',
    path: '/findings',
    meta: { findingId: finding.id, helpful: feedback.helpful, category: finding.category },
    req,
  });
  return Response.json({ ok: true, feedback }, { status: 201 });
}
