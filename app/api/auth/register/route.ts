import { NextRequest, NextResponse } from 'next/server';
import * as store from '@/lib/store';
import { hashPassword, setSessionCookie } from '@/lib/auth';
import { nowIso, uid } from '@/lib/helpers';
import { publicUser, readJson } from '@/lib/api';
import type { User } from '@/lib/types';

export async function POST(req: NextRequest) {
  const body = await readJson<{ email?: string; password?: string; name?: string }>(req);
  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const name = (body.name || '').trim() || email.split('@')[0] || 'Researcher';

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ error: 'Enter a valid email address' }, { status: 400 });
  }
  if (password.length < 6) {
    return Response.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
  }
  const users = await store.all<User>('users');
  if (users.some((u) => u.email === email)) {
    return Response.json({ error: 'An account with that email already exists — sign in instead' }, { status: 409 });
  }
  const { hash, salt } = hashPassword(password);
  const user: User = {
    id: uid(),
    email,
    name,
    passwordHash: hash,
    salt,
    createdAt: nowIso(),
  };
  await store.insert('users', user);
  const res = NextResponse.json({ user: publicUser(user) });
  setSessionCookie(res, user.id);
  return res;
}
