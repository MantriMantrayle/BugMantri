import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { logActivity } from '@/lib/activity';
import type { ActivityDevice } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Client telemetry beacon: page views (on navigation) and heartbeats (active screen time + device info).
export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ type?: string; path?: string; seconds?: number; device?: ActivityDevice }>(req);
  const type = body.type === 'heartbeat' ? 'heartbeat' : 'page';
  const seconds = type === 'heartbeat' ? Math.max(0, Math.min(90, Number(body.seconds) || 0)) : undefined;
  const d = body.device || {};
  const device: ActivityDevice = {};
  if (typeof d.screen === 'string') device.screen = d.screen.slice(0, 30);
  if (typeof d.viewport === 'string') device.viewport = d.viewport.slice(0, 30);
  if (typeof d.tz === 'string') device.tz = d.tz.slice(0, 60);
  if (typeof d.lang === 'string') device.lang = d.lang.slice(0, 40);
  if (typeof d.platform === 'string') device.platform = d.platform.slice(0, 60);
  if (typeof d.cores === 'number') device.cores = Math.max(0, Math.min(256, Math.round(d.cores)));
  if (typeof d.memory === 'number') device.memory = Math.max(0, Math.min(1024, d.memory));
  if (typeof d.ua === 'string') device.ua = d.ua.slice(0, 300);
  await logActivity({
    userId: g.user.id,
    email: g.user.email,
    name: g.user.name,
    type,
    path: typeof body.path === 'string' ? body.path.slice(0, 200) : undefined,
    seconds,
    device,
    req,
  });
  return Response.json({ ok: true });
}
