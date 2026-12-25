import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { userOwns } from '@/lib/tenancy';
import { buildTemplateReport } from '@/lib/engine/report';
import { markdownToPdf } from '@/lib/engine/pdf';
import type { Audit, Finding } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const audit = (await store.all<Audit>('audits')).find((a) => a.id === id);
  if (!audit || !userOwns(g.user.id, audit)) {
    return Response.json({ error: 'Audit not found' }, { status: 404 });
  }
  const findings = (await store.all<Finding>('findings')).filter((f) => f.auditId === id);
  const markdown = audit.report && audit.report.trim() ? audit.report : buildTemplateReport(audit, findings);
  const pdf = markdownToPdf(`${audit.name} — BugMantri report`, markdown);
  const slug = (audit.name || 'bugmantri-report').replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'bugmantri-report';
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdf.length),
      'Content-Disposition': `attachment; filename="${slug}-report.pdf"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
