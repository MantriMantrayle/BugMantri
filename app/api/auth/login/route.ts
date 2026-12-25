import { NextRequest, NextResponse } from 'next/server';
import * as store from '@/lib/store';
import { verifyPassword, setSessionCookie } from '@/lib/auth';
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
  const res = NextResponse.json({ user: publicUser(user) });
  setSessionCookie(res, user.id);
  return res;
}
