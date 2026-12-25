import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { ADMIN_EMAIL, isAdmin } from '@/lib/auth';
import { notifyTestEmail } from '@/lib/notify';
import { logActivity } from '@/lib/activity';
import { nowIso } from '@/lib/helpers';
import type { Audit, Asset, Finding, InferenceLog, PasswordReset, Schedule, User } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function overview() {
  const users = await store.all<User>('users');
  const audits = await store.all<Audit>('audits');
  const list = users
    .map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      createdAt: u.createdAt,
      role: u.role === 'admin' || u.email === ADMIN_EMAIL ? 'admin' : 'user',
      status: u.status || 'active',
      isMainAdmin: u.email === ADMIN_EMAIL,
      audits: audits.filter((a) => a.userId === u.id).length,
    }))
    .sort((a, b) => {
      const rank = (s: string) => (s === 'pending' ? 0 : s === 'active' ? 1 : 2);
      const r = rank(a.status) - rank(b.status);
      return r !== 0 ? r : String(b.createdAt).localeCompare(String(a.createdAt));
    });
  const totals = {
    total: list.length,
    pending: list.filter((u) => u.status === 'pending').length,
    active: list.filter((u) => u.status === 'active').length,
    blocked: list.filter((u) => u.status === 'blocked').length,
  };
  return { users: list, totals, adminEmail: ADMIN_EMAIL };
}

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  if (!isAdmin(g.user)) return Response.json({ error: 'Admin access only' }, { status: 403 });
  return Response.json(await overview());
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  if (!isAdmin(g.user)) return Response.json({ error: 'Admin access only' }, { status: 403 });
  const body = await readJson<{ action?: string; userId?: string; resetId?: string }>(req);
  const action = body.action || '';
  if (action === 'test-email') {
    const r = await notifyTestEmail();
    return Response.json({ ok: r.ok, via: r.via, detail: r.detail || '' });
  }
  if (action === 'cancel-reset') {
    const resetId = body.resetId || '';
    const updated = await store.update<PasswordReset>('password_resets', resetId, { cancelledAt: nowIso() });
    if (!updated) return Response.json({ error: 'Reset request not found' }, { status: 404 });
    return Response.json(await overview());
  }
  const users = await store.all<User>('users');
  const target = users.find((u) => u.id === body.userId);
  if (!target) return Response.json({ error: 'User not found' }, { status: 404 });

  if (target.email === ADMIN_EMAIL && (action === 'remove' || action === 'block')) {
    return Response.json({ error: 'The main admin account cannot be blocked or removed.' }, { status: 400 });
  }

  if (action === 'approve' || action === 'unblock') {
    await store.update<User>('users', target.id, { status: 'active' });
  } else if (action === 'block') {
    await store.update<User>('users', target.id, { status: 'blocked' });
  } else if (action === 'remove') {
    await store.remove('users', target.id);
    // purge the removed user's workspace data (only records with explicit userId; legacy data stays with its owner)
    const audits = await store.all<Audit>('audits');
    const mineIds = new Set(audits.filter((a) => a.userId === target.id).map((a) => a.id));
    await store.replaceAll('audits', audits.filter((a) => a.userId !== target.id));
    await store.replaceAll('findings', (await store.all<Finding>('findings')).filter((f) => !mineIds.has(f.auditId)));
    await store.replaceAll('assets', (await store.all<Asset>('assets')).filter((a) => !mineIds.has(a.auditId)));
    await store.replaceAll('schedules', (await store.all<Schedule>('schedules')).filter((s) => s.userId !== target.id));
    await store.replaceAll('settings', (await store.all<{ id: string }>('settings')).filter((s) => s.id !== target.id));
    await store.replaceAll('wallets', (await store.all<{ id: string }>('wallets')).filter((w) => w.id !== target.id));
    await store.replaceAll('inference', (await store.all<InferenceLog>('inference')).filter((l) => l.userId !== target.id));
    await store.replaceAll('codereviews', (await store.all<{ userId?: string }>('codereviews')).filter((r) => r.userId !== target.id));
  } else {
    return Response.json({ error: 'Unknown action' }, { status: 400 });
  }
  void logActivity({
    userId: g.user.id,
    email: g.user.email,
    name: g.user.name,
    type: 'admin_action',
    path: '/admin',
    meta: { action, targetEmail: target.email, targetName: target.name, targetId: target.id },
    req,
  });
  return Response.json(await overview());
}
