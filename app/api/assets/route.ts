import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import type { Asset, Audit } from '@/lib/types';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const auditId = req.nextUrl.searchParams.get('auditId');
  const audits = (await store.all<Audit>('audits')).filter((a) => userOwns(g.user.id, a));
  const auditById = new Map(audits.map((a) => [a.id, a]));
  let assets = (await store.all<Asset>('assets')).filter((a) => auditById.has(a.auditId));
  if (auditId) assets = assets.filter((a) => a.auditId === auditId);
  assets = assets
    .sort((a, b) => String(b.firstSeen).localeCompare(String(a.firstSeen)))
    .map((a) => ({ ...a, auditName: auditById.get(a.auditId)?.name || 'Unknown audit' }));
  return Response.json({ assets });
}
