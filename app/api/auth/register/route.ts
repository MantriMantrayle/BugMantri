import { NextRequest, NextResponse } from 'next/server';
import * as store from '@/lib/store';
import { ADMIN_EMAIL, hashPassword, setSessionCookie } from '@/lib/auth';
import { nowIso, uid } from '@/lib/helpers';
import { publicUser, readJson } from '@/lib/api';
import { notifyNewSignup } from '@/lib/notify';
import { logActivity } from '@/lib/activity';
import type { User } from '@/lib/types';

export async function POST(req: NextRequest) {
  const body = await readJson<{ email?: string; password?: string; name?: string }>(req);
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const name = (body.name || '').trim() || email.split('@')[0] || 'Researcher';

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ error: 'Enter a valid email address' }, { status: 400 });
  }
  if (password.length < 8) {
    return Response.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
  }
  if (password.length > 200) {
    return Response.json({ error: 'Password must be at most 200 characters' }, { status: 400 });
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return Response.json({ error: 'Password must include at least one letter and one number' }, { status: 400 });
  }
  const users = await store.all<User>('users');
  if (users.some((u) => u.email === email)) {
    return Response.json({ error: 'An account with that email already exists — sign in instead' }, { status: 409 });
  }
  const isMainAdmin = email === ADMIN_EMAIL;
  const { hash, salt } = hashPassword(password);
  const user: User = {
    id: uid(),
    email,
    name,
    passwordHash: hash,
    salt,
    createdAt: nowIso(),
    role: isMainAdmin ? 'admin' : 'user',
    status: isMainAdmin ? 'active' : 'pending',
  };
  await store.insert('users', user);
  void logActivity({
    userId: user.id,
    email: user.email,
    name: user.name,
    type: 'signup',
    path: '/login',
    meta: { pending: !isMainAdmin },
    req,
    withGeo: true,
  });

  if (!isMainAdmin) {
    // Email the administrator that a signup is waiting (best effort — never blocks or fails signup).
    void notifyNewSignup(user)
      .then((r) => {
        if (!r.ok) console.warn(`[register] admin notification not delivered via ${r.via}: ${r.detail || 'unknown'}`);
      })
      .catch(() => undefined);
    // New accounts need approval from the main admin before they can sign in.
    return NextResponse.json({ user: publicUser(user), pending: true }, { status: 201 });
  }
  const res = NextResponse.json({ user: publicUser(user), pending: false });
  setSessionCookie(res, user.id);
  return res;
}
