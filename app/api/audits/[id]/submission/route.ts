import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { userOwns } from '@/lib/tenancy';
import { buildSubmission, PLATFORMS, platformById, type PlatformId } from '@/lib/reportPlatforms';
import type { Audit, Finding } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Generate a platform-formatted submission (Bugcrowd VRT, HackerOne, Intigriti, YesWeHack)
// for one finding of an audit. The UI builds the same output client-side; this endpoint
// exposes the generator to API clients and automated workflows.
export async function GET() {
  return Response.json({
    platforms: PLATFORMS.map((p) => ({
      id: p.id,
      name: p.name,
      severityLabel: p.severityLabel,
      severityOptions: p.severityOptions,
      docsUrl: p.docsUrl,
      notes: p.notes,
    })),
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guard(req);
  if (g.response) return g.response;
  const audit = (await store.all<Audit>('audits')).find((a) => a.id === id);
  if (!audit || !userOwns(g.user.id, audit)) {
    return Response.json({ error: 'Audit not found' }, { status: 404 });
  }
  const allFindings = (await store.all<Finding>('findings')).filter((f) => f.auditId === id);
  const body = await readJson<{
    platform?: string;
    findingId?: string;
    target?: string;
    vrtPath?: string;
    h1WeaknessId?: string;
    h1WeaknessName?: string;
    cweId?: string;
    severity?: string;
    priority?: number;
    ip?: string;
    technicalEnv?: string;
  }>(req);
  const platform = platformById(String(body.platform || ''));
  if (!platform) {
    return Response.json({ error: 'platform must be one of: bugcrowd, hackerone, intigriti, yeswehack' }, { status: 400 });
  }
  const candidates = allFindings.filter((f) => f.category !== 'recon' && f.category !== 'chain');
  const finding =
    (body.findingId ? allFindings.find((f) => f.id === body.findingId) : undefined) ||
    candidates.sort((a, b) => {
      const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
      return (order[a.severity] ?? 5) - (order[b.severity] ?? 5);
    })[0];
  if (!finding) {
    return Response.json({ error: 'No findings available in this audit' }, { status: 404 });
  }
  const result = buildSubmission({
    platform: platform.id as PlatformId,
    finding,
    audit,
    allFindings,
    target: body.target,
    vrtPath: body.vrtPath,
    h1WeaknessId: body.h1WeaknessId,
    h1WeaknessName: body.h1WeaknessName,
    cweId: body.cweId,
    severity: body.severity,
    priority: body.priority,
    ip: body.ip,
    technicalEnv: body.technicalEnv,
  });
  return Response.json({ submission: result });
}
