import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { hashPassword } from '@/lib/auth';
import { readJson } from '@/lib/api';
import { nowIso } from '@/lib/helpers';
import { logActivity } from '@/lib/activity';
import type { PasswordReset, User } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function findValid(token: string): Promise<PasswordReset | null> {
  if (!token) return null;
  const tokens = await store.all<PasswordReset>('password_resets');
  const rec = tokens.find((t) => t.token === token);
  if (!rec) return null;
  if (rec.usedAt || rec.cancelledAt) return null;
  if (new Date(rec.expiresAt).getTime() < Date.now()) return null;
  return rec;
}

export async function GET(req: NextRequest) {
  const token = (req.nextUrl.searchParams.get('token') || '').trim();
  const rec = await findValid(token);
  if (!rec) return Response.json({ valid: false });
  return Response.json({ valid: true, email: rec.email, expiresAt: rec.expiresAt });
}

export async function POST(req: NextRequest) {
  const body = await readJson<{ token?: string; password?: string }>(req);
  const token = (body.token || '').trim();
  const password = body.password || '';
  if (password.length < 8) return Response.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
  if (password.length > 200) return Response.json({ error: 'Password must be at most 200 characters' }, { status: 400 });
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return Response.json({ error: 'Password must include at least one letter and one number' }, { status: 400 });
  }
  const rec = await findValid(token);
  if (!rec) {
    return Response.json({ error: 'This reset link is invalid or has expired — request a new one.' }, { status: 400 });
  }
  const user = (await store.all<User>('users')).find((u) => u.id === rec.userId);
  if (!user) return Response.json({ error: 'Account not found' }, { status: 404 });

  const { hash, salt } = hashPassword(password);
  await store.update<User>('users', user.id, { passwordHash: hash, salt });
  await store.update<PasswordReset>('password_resets', rec.id, { usedAt: nowIso() });
  // Invalidate any other pending tokens for this account
  const all = await store.all<PasswordReset>('password_resets');
  for (const t of all) {
    if (t.userId === user.id && t.id !== rec.id && !t.usedAt && !t.cancelledAt) {
      await store.update<PasswordReset>('password_resets', t.id, { cancelledAt: nowIso() });
    }
  }
  void logActivity({
    userId: user.id,
    email: user.email,
    name: user.name,
    type: 'password_reset',
    path: '/reset-password',
    meta: { resetId: rec.id },
    req,
  });
  return Response.json({ ok: true, email: user.email });
}
