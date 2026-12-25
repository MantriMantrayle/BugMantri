import { NextResponse } from 'next/server';
import * as store from '@/lib/store';
import { hashPassword, setSessionCookie } from '@/lib/auth';
import { nowIso, uid } from '@/lib/helpers';
import { publicUser } from '@/lib/api';
import type { User } from '@/lib/types';

// One-click demo sign-in: creates/reuses a shared demo account so the deployed
// site is usable immediately without registration.
export async function POST() {
  const email = 'demo@bugmantri.local';
  const users = await store.all<User>('users');
  let user = users.find((u) => u.email === email);
  if (user && user.status === 'blocked') {
    return NextResponse.json({ error: 'The demo account has been disabled by the administrator. Please sign up for an account.' }, { status: 403 });
  }
  if (!user) {
    const { hash, salt } = hashPassword(uid());
    user = {
      id: uid(),
      email,
      name: 'Demo Researcher',
      passwordHash: hash,
      salt,
      createdAt: nowIso(),
      role: 'user',
      status: 'active',
    };
    await store.insert('users', user);
  }
  const res = NextResponse.json({ user: publicUser(user), demo: true });
  setSessionCookie(res, user.id);
  return res;
}
