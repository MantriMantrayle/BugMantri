import { NextRequest, NextResponse } from 'next/server';
import * as store from '@/lib/store';
import { ADMIN_EMAIL, userStatus, verifyPassword, setSessionCookie } from '@/lib/auth';
import { publicUser, readJson } from '@/lib/api';
import type { User } from '@/lib/types';

export async function POST(req: NextRequest) {
  const body = await readJson<{ email?: string; password?: string }>(req);
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const users = await store.all<User>('users');
  const user = users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user)) {
    return Response.json({ error: 'Invalid email or password' }, { status: 401 });
  }
  // The main admin email is always an active admin
  if (user.email === ADMIN_EMAIL && (user.role !== 'admin' || user.status !== 'active')) {
    await store.update<User>('users', user.id, { role: 'admin', status: 'active' });
    user.role = 'admin';
    user.status = 'active';
  }
  const st = userStatus(user);
  if (st === 'pending') {
    return Response.json({ error: 'Your account is waiting for approval from the administrator.', pending: true }, { status: 403 });
  }
  if (st === 'blocked') {
    return Response.json({ error: 'Your account has been disabled by the administrator.' }, { status: 403 });
  }
  const res = NextResponse.json({ user: publicUser(user) });
  setSessionCookie(res, user.id);
  return res;
}
