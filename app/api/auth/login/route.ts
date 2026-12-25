import { NextRequest, NextResponse } from 'next/server';
import * as store from '@/lib/store';
import { ADMIN_EMAIL, userStatus, verifyPassword, setSessionCookie } from '@/lib/auth';
import { publicUser, readJson } from '@/lib/api';
import { logActivity } from '@/lib/activity';
import type { User } from '@/lib/types';

// Simple brute-force guard: too many wrong passwords for the same IP + email locks it briefly.
const WINDOW_MS = 10 * 60_000;
const MAX_FAILS = 10;

declare global {
  // eslint-disable-next-line no-var
  var __bmLoginFails: Map<string, { count: number; first: number }> | undefined;
}

function loginFails(): Map<string, { count: number; first: number }> {
  if (!globalThis.__bmLoginFails) globalThis.__bmLoginFails = new Map();
  return globalThis.__bmLoginFails;
}

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for') || '';
  return fwd.split(',')[0].trim() || req.headers.get('x-real-ip') || 'local';
}

export async function POST(req: NextRequest) {
  const body = await readJson<{ email?: string; password?: string }>(req);
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';

  const fails = loginFails();
  if (fails.size > 5000) fails.clear();
  const key = `${clientIp(req)}|${email}`;
  const now = Date.now();
  const record = fails.get(key);
  if (record && now - record.first > WINDOW_MS) fails.delete(key);
  const current = fails.get(key);
  if (current && current.count >= MAX_FAILS) {
    const minutes = Math.max(1, Math.ceil((WINDOW_MS - (now - current.first)) / 60_000));
    return Response.json(
      { error: `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` },
      { status: 429 }
    );
  }

  const users = await store.all<User>('users');
  const user = users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user)) {
    const prev = fails.get(key) || { count: 0, first: now };
    fails.set(key, { count: prev.count + 1, first: prev.first });
    void logActivity({
      userId: user?.id,
      email,
      name: user?.name,
      type: 'login_failed',
      path: '/login',
      meta: { reason: user ? 'wrong-password' : 'unknown-email' },
      req,
    });
    return Response.json({ error: 'Invalid email or password' }, { status: 401 });
  }
  fails.delete(key);

  // The main admin email is always an active admin
  if (user.email === ADMIN_EMAIL && (user.role !== 'admin' || user.status !== 'active')) {
    await store.update<User>('users', user.id, { role: 'admin', status: 'active' });
    user.role = 'admin';
    user.status = 'active';
  }
  const st = userStatus(user);
  if (st === 'pending') {
    void logActivity({
      userId: user.id,
      email: user.email,
      name: user.name,
      type: 'login_failed',
      path: '/login',
      meta: { reason: 'pending-approval' },
      req,
    });
    return Response.json({ error: 'Your account is waiting for approval from the administrator.', pending: true }, { status: 403 });
  }
  if (st === 'blocked') {
    void logActivity({
      userId: user.id,
      email: user.email,
      name: user.name,
      type: 'login_failed',
      path: '/login',
      meta: { reason: 'blocked' },
      req,
    });
    return Response.json({ error: 'Your account has been disabled by the administrator.' }, { status: 403 });
  }
  const res = NextResponse.json({ user: publicUser(user) });
  setSessionCookie(res, user.id);
  void logActivity({
    userId: user.id,
    email: user.email,
    name: user.name,
    type: 'login',
    path: '/login',
    meta: { role: user.role || 'user' },
    req,
    withGeo: true,
  });
  return res;
}
