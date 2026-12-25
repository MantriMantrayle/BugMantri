import { NextRequest, NextResponse } from 'next/server';
import * as store from '@/lib/store';
import { clearSessionCookie, verifySessionToken } from '@/lib/auth';
import { logActivity } from '@/lib/activity';
import type { User } from '@/lib/types';

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get('bm_session')?.value;
    const userId = verifySessionToken(token);
    if (userId) {
      const user = (await store.all<User>('users')).find((u) => u.id === userId);
      if (user) {
        void logActivity({ userId: user.id, email: user.email, name: user.name, type: 'logout', path: '/logout', req });
      }
    }
  } catch {
    /* logging must never block logout */
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
