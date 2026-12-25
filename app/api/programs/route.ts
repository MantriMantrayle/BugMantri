import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { addWatchDomain, getProgramsOverview, removeWatchDomain, syncAllPrograms } from '@/lib/programs';
import { ensureScheduler } from '@/lib/scheduler';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  ensureScheduler();
  const sp = req.nextUrl.searchParams;
  const data = await getProgramsOverview({
    q: sp.get('q') || '',
    platform: sp.get('platform') || '',
    limit: Number(sp.get('limit')) || 200,
  });
  return Response.json(data);
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ action?: string; domain?: string }>(req);

  if (body.action === 'sync') {
    const r = await syncAllPrograms();
    return Response.json({ ok: true, ...r });
  }
  if (body.action === 'watch-add') {
    const r = await addWatchDomain(body.domain || '', g.user.id);
    if (!r.watch) return Response.json({ error: r.error || 'Could not add domain' }, { status: 400 });
    return Response.json({ ok: true, watch: r.watch, event: r.event || null });
  }
  if (body.action === 'watch-remove') {
    if (!body.domain) return Response.json({ error: 'domain required' }, { status: 400 });
    await removeWatchDomain(body.domain);
    return Response.json({ ok: true });
  }
  return Response.json({ error: 'Unknown action' }, { status: 400 });
}
