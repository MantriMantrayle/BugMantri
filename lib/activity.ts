// Activity tracking for the admin dashboard: who signed in, from which device/IP, what pages they
// opened, how long they stayed and what actions they performed. Stored in the `activity` collection.
import * as store from './store';
import { nowIso, uid } from './helpers';
import type { ActivityDevice, ActivityEvent, ActivityType } from './types';

declare global {
  // eslint-disable-next-line no-var
  var __bmGeoCache: Map<string, string> | undefined;
}

const MAX_EVENTS = 15000;
const KEEP_EVENTS = 12000;

export function clientIp(req: Request): string {
  const h = req.headers;
  const fwd = h.get('x-forwarded-for') || '';
  const ip = fwd.split(',')[0].trim() || h.get('x-real-ip') || h.get('cf-connecting-ip') || '';
  return ip.replace(/^::ffff:/, '') || 'unknown';
}

export function isPrivateIp(ip: string): boolean {
  if (!ip || ip === 'unknown') return true;
  if (ip === '::1' || ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80')) return true;
  return false;
}

export function parseUa(ua: string): { browser: string; os: string; device: string } {
  const s = ua || '';
  let browser = 'Unknown';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = 'Chrome';
  else if (/Chromium\//i.test(s)) browser = 'Chromium';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s)) browser = 'Safari';
  else if (/curl|wget|python|node|undici|axios/i.test(s)) browser = 'Script/CLI';

  let os = 'Unknown';
  if (/Windows NT 10|Windows NT 11/i.test(s)) os = 'Windows 10/11';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/CrOS/i.test(s)) os = 'ChromeOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let device = 'Desktop';
  if (/iPad|Tablet/i.test(s)) device = 'Tablet';
  else if (/Mobile|iPhone|Android/i.test(s) && !/iPad/i.test(s)) device = 'Mobile';
  else if (/bot|crawler|spider|curl|wget/i.test(s)) device = 'Bot/Script';
  return { browser, os, device };
}

export function clientInfo(req: Request): { ip: string; device: ActivityDevice; geo?: string } {
  const ip = clientIp(req);
  const ua = req.headers.get('user-agent') || '';
  const parsed = parseUa(ua);
  return { ip, device: { ua: ua.slice(0, 300), ...parsed } };
}

function geoCache(): Map<string, string> {
  if (!globalThis.__bmGeoCache) globalThis.__bmGeoCache = new Map();
  return globalThis.__bmGeoCache;
}

// Best-effort IP → city/country lookup (free, keyless, cached). Private IPs are skipped.
export async function resolveGeo(ip: string): Promise<string | undefined> {
  if (isPrivateIp(ip)) return undefined;
  const cache = geoCache();
  if (cache.has(ip)) return cache.get(ip) || undefined;
  try {
    const res = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
      headers: { Accept: 'application/json', 'User-Agent': 'BugMantri/1.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return undefined;
    const j = (await res.json()) as { city?: string; region?: string; country_name?: string; org?: string };
    const parts = [j.city, j.region, j.country_name].filter(Boolean);
    const label = parts.length ? parts.join(', ') + (j.org ? ` · ${j.org}` : '') : '';
    cache.set(ip, label);
    if (cache.size > 2000) cache.clear();
    return label || undefined;
  } catch {
    return undefined;
  }
}

async function trimActivity(): Promise<void> {
  try {
    const all = await store.all<ActivityEvent>('activity');
    if (all.length > MAX_EVENTS) {
      await store.replaceAll('activity', all.slice(-KEEP_EVENTS));
    }
  } catch {
    /* non-fatal */
  }
}

export interface LogActivityInput {
  userId?: string;
  email?: string;
  name?: string;
  type: ActivityType;
  path?: string;
  seconds?: number;
  meta?: Record<string, unknown>;
  device?: ActivityDevice;
  req?: Request;
  /** Resolve IP geolocation (adds up to ~3s; use for low-frequency events like signup/login). */
  withGeo?: boolean;
}

export async function logActivity(input: LogActivityInput): Promise<ActivityEvent | null> {
  try {
    const info = input.req ? clientInfo(input.req) : { ip: 'unknown', device: {} as ActivityDevice };
    const device: ActivityDevice = { ...info.device, ...(input.device || {}) };
    const hasPublicIp = Boolean(input.req && info.ip && info.ip !== 'unknown' && !isPrivateIp(info.ip));
    const geo = hasPublicIp ? geoCache().get(info.ip) || undefined : undefined;
    const event: ActivityEvent = {
      id: uid(),
      userId: input.userId,
      email: input.email,
      name: input.name,
      type: input.type,
      path: input.path,
      ip: info.ip,
      geo,
      device: Object.keys(device).length ? device : undefined,
      seconds: input.seconds,
      meta: input.meta,
      ts: nowIso(),
    };
    await store.insert('activity', event);
    // Fill in the approximate location in the background so the event itself is stored instantly.
    if (input.withGeo && hasPublicIp && !geo) {
      void resolveGeo(info.ip)
        .then((g) => (g ? store.update<ActivityEvent>('activity', event.id, { geo: g }) : null))
        .catch(() => undefined);
    }
    if (Math.random() < 0.02) void trimActivity();
    return event;
  } catch (err) {
    console.error('[activity] failed', err);
    return null;
  }
}

export function track(req: Request, input: Omit<LogActivityInput, 'req'>): void {
  void logActivity({ ...input, req }).catch(() => undefined);
}

export function onlineThresholdMs(): number {
  return 90_000;
}

export function isOnline(lastTs?: string): boolean {
  if (!lastTs) return false;
  return Date.now() - new Date(lastTs).getTime() <= onlineThresholdMs();
}
