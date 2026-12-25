import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { isAdmin, ADMIN_EMAIL } from '@/lib/auth';
import { isOnline } from '@/lib/activity';
import type {
  ActivityEvent,
  Audit,
  Finding,
  HermesTask,
  PasswordReset,
  User,
  UserFile,
} from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface Agg {
  lastActiveAt?: string;
  lastPath?: string;
  lastIp?: string;
  geo?: string;
  device?: ActivityEvent['device'];
  totalSeconds: number;
  pageViews: number;
  events: number;
  ips: Record<string, number>;
  paths: Record<string, number>;
  firstSeenAt?: string;
}

function aggFor(map: Map<string, Agg>, userId: string): Agg {
  let a = map.get(userId);
  if (!a) {
    a = { totalSeconds: 0, pageViews: 0, events: 0, ips: {}, paths: {} };
    map.set(userId, a);
  }
  return a;
}

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  if (!isAdmin(g.user)) return Response.json({ error: 'Admin access only' }, { status: 403 });

  const filterUser = req.nextUrl.searchParams.get('userId') || '';
  const [users, events, audits, findings, files, hermes, resets] = await Promise.all([
    store.all<User>('users'),
    store.all<ActivityEvent>('activity'),
    store.all<Audit>('audits'),
    store.all<Finding>('findings'),
    store.all<UserFile>('files'),
    store.all<HermesTask>('hermes'),
    store.all<PasswordReset>('password_resets'),
  ]);

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const dayMs = startOfDay.getTime();

  const aggs = new Map<string, Agg>();
  const activeToday = new Set<string>();
  let onlineNow = 0;
  const onlineIds = new Set<string>();
  const recentEvents: ActivityEvent[] = [];

  // Client beacons (heartbeat/page) are the high-volume source — aggregate them per user.
  for (const e of events) {
    if (e.userId) {
      const a = aggFor(aggs, e.userId);
      a.events += 1;
      if (!a.firstSeenAt) a.firstSeenAt = e.ts;
      if (!a.lastActiveAt || e.ts > a.lastActiveAt) {
        a.lastActiveAt = e.ts;
        if (e.path) a.lastPath = e.path;
        if (e.ip && e.ip !== 'unknown') a.lastIp = e.ip;
        if (e.geo) a.geo = e.geo;
      }
      if (e.geo && !a.geo) a.geo = e.geo;
      if (e.device) a.device = { ...(a.device || {}), ...e.device };
      if (e.type === 'heartbeat') a.totalSeconds += Math.max(0, Number(e.seconds) || 0);
      if (e.type === 'page') {
        a.pageViews += 1;
        if (e.path) a.paths[e.path] = (a.paths[e.path] || 0) + 1;
      }
      if (e.ip && e.ip !== 'unknown') a.ips[e.ip] = (a.ips[e.ip] || 0) + 1;
      if (new Date(e.ts).getTime() >= dayMs) activeToday.add(e.userId);
      if (isOnline(e.ts) && e.type !== 'logout' && e.type !== 'login_failed') onlineIds.add(e.userId);
    }
  }
  onlineNow = onlineIds.size;

  const findingsByAudit = new Map<string, number>();
  for (const f of findings) findingsByAudit.set(f.auditId, (findingsByAudit.get(f.auditId) || 0) + 1);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const auditsByUser = new Map<string, Audit[]>();
  for (const a of audits) {
    if (!a.userId) continue;
    const list = auditsByUser.get(a.userId) || [];
    list.push(a);
    auditsByUser.set(a.userId, list);
  }
  const filesByUser = new Map<string, number>();
  for (const f of files) filesByUser.set(f.userId, (filesByUser.get(f.userId) || 0) + 1);

  const userRows = users
    .map((u) => {
      const a = aggs.get(u.id);
      const ownAudits = (auditsByUser.get(u.id) || [])
        .slice()
        .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
      return {
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.email === ADMIN_EMAIL || u.role === 'admin' ? 'admin' : 'user',
        status: u.status || 'active',
        isMainAdmin: u.email === ADMIN_EMAIL,
        createdAt: u.createdAt,
        lastActiveAt: a?.lastActiveAt,
        firstSeenAt: a?.firstSeenAt,
        online: onlineIds.has(u.id),
        totalSeconds: Math.round(a?.totalSeconds || 0),
        pageViews: a?.pageViews || 0,
        events: a?.events || 0,
        lastPath: a?.lastPath,
        lastIp: a?.lastIp,
        geo: a?.geo,
        device: a?.device,
        ips: Object.entries(a?.ips || {})
          .sort((x, y) => y[1] - x[1])
          .slice(0, 6)
          .map(([ip, count]) => ({ ip, count })),
        topPages: Object.entries(a?.paths || {})
          .sort((x, y) => y[1] - x[1])
          .slice(0, 6)
          .map(([path, count]) => ({ path, count })),
        audits: ownAudits.length,
        targets: ownAudits.slice(0, 8).map((x) => ({
          id: x.id,
          name: x.name,
          targetUrl: x.targetUrl,
          status: x.status,
          findings: findingsByAudit.get(x.id) || 0,
          createdAt: x.createdAt,
          finishedAt: x.finishedAt,
        })),
        files: filesByUser.get(u.id) || 0,
      };
    })
    .sort((a, b) => {
      const rank = (s: string) => (s === 'pending' ? 0 : s === 'active' ? 1 : 2);
      const r = rank(a.status) - rank(b.status);
      if (r !== 0) return r;
      return String(b.lastActiveAt || b.createdAt).localeCompare(String(a.lastActiveAt || a.createdAt));
    });

  // Signup / access requests with everything we know about the requester.
  const eventByUser = new Map<string, ActivityEvent[]>();
  for (const e of events) {
    if (!e.userId) continue;
    const list = eventByUser.get(e.userId) || [];
    list.push(e);
    eventByUser.set(e.userId, list);
  }
  const requests = userRows
    .filter((u) => u.status === 'pending')
    .map((u) => {
      const own = (eventByUser.get(u.id) || []).slice(-40);
      const signupEv = own.find((e) => e.type === 'signup');
      return {
        ...u,
        requestedAt: u.createdAt,
        signupIp: signupEv?.ip || u.lastIp,
        signupGeo: signupEv?.geo || u.geo,
        signupDevice: signupEv?.device || u.device,
        timeline: own.slice(-14).map((e) => ({ ts: e.ts, type: e.type, path: e.path, ip: e.ip, geo: e.geo, meta: e.meta })),
      };
    });

  const feedSource = filterUser ? events.filter((e) => e.userId === filterUser) : events;
  for (const e of feedSource.slice(-220).reverse()) {
    const u = e.userId ? userMap.get(e.userId) : undefined;
    recentEvents.push({
      id: e.id,
      userId: e.userId,
      email: e.email || u?.email,
      name: e.name || u?.name,
      type: e.type,
      path: e.path,
      ip: e.ip,
      geo: e.geo,
      device: e.device,
      seconds: e.seconds,
      meta: e.meta,
      ts: e.ts,
    });
  }

  const auditRows = audits
    .filter((a) => !filterUser || a.userId === filterUser)
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 120)
    .map((a) => {
      const owner = a.userId ? userMap.get(a.userId) : undefined;
      return {
        id: a.id,
        name: a.name,
        targetUrl: a.targetUrl,
        status: a.status,
        userId: a.userId,
        ownerEmail: owner?.email || '—',
        ownerName: owner?.name || '—',
        findings: findingsByAudit.get(a.id) || 0,
        requests: a.requestCount,
        createdAt: a.createdAt,
        startedAt: a.startedAt,
        finishedAt: a.finishedAt,
        durationMs: a.durationMs,
      };
    });

  const fileRows = files
    .filter((f) => !filterUser || f.userId === filterUser)
    .slice()
    .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)))
    .slice(0, 120)
    .map((f) => {
      const owner = userMap.get(f.userId);
      return { ...f, ownerEmail: f.ownerEmail || owner?.email, ownerName: f.ownerName || owner?.name };
    });

  const hermesRows = hermes
    .filter((t) => !filterUser || t.userId === filterUser)
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 60)
    .map((t) => {
      const owner = t.userId ? userMap.get(t.userId) : undefined;
      return {
        id: t.id,
        name: t.name,
        goal: (t.goal || '').slice(0, 200),
        status: t.status,
        ownerEmail: owner?.email || '—',
        ownerName: owner?.name || '—',
        createdAt: t.createdAt,
        finishedAt: t.finishedAt,
        runCount: t.runCount || 0,
        steps: (t.steps || []).length,
        intervalMinutes: t.intervalMinutes,
      };
    });

  const nowMs = Date.now();
  const resetRequests = resets
    .filter((r) => !r.usedAt && !r.cancelledAt && new Date(r.expiresAt).getTime() > nowMs && (!filterUser || r.userId === filterUser))
    .sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)))
    .slice(0, 60)
    .map((r) => {
      const u = userMap.get(r.userId);
      return {
        id: r.id,
        userId: r.userId,
        email: r.email || u?.email,
        name: r.name || u?.name,
        token: r.token,
        requestedAt: r.requestedAt,
        expiresAt: r.expiresAt,
        ip: r.ip,
        device: r.device,
      };
    });

  return Response.json({
    fetchedAt: new Date().toISOString(),
    resetRequests,
    totals: {
      users: users.length,
      activeUsers: users.filter((u) => (u.status || 'active') === 'active').length,
      pending: requests.length,
      blocked: users.filter((u) => u.status === 'blocked').length,
      onlineNow,
      activeToday: activeToday.size,
      audits: audits.length,
      runningAudits: audits.filter((a) => a.status === 'running' || a.status === 'queued').length,
      findings: findings.length,
      files: files.length,
      hermesTasks: hermes.length,
      activityEvents: events.length,
    },
    users: userRows,
    requests,
    events: recentEvents,
    audits: auditRows,
    files: fileRows,
    hermes: hermesRows,
  });
}
