import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextRequest, NextResponse } from 'next/server';
import type { User } from './types';
import * as store from './store';

const COOKIE = 'bm_session';
const MAX_AGE = 60 * 60 * 24 * 30;

// The main administrator account: approves new signups and can remove any account.
export const ADMIN_EMAIL = 'thakurshivam2307@gmail.com';

export function userStatus(u: User): 'pending' | 'active' | 'blocked' {
  return u.status || 'active';
}

export function isAdmin(u: User | null | undefined): boolean {
  return Boolean(u && (u.role === 'admin' || u.email === ADMIN_EMAIL));
}

function secret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  // Without SESSION_SECRET, keep a generated secret on local disk so tokens survive restarts.
  const file = path.join(store.dataDir(), 'session-secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing) return existing;
  } catch {
    /* not created yet */
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(store.dataDir(), { recursive: true });
    fs.writeFileSync(file, fresh, { mode: 0o600 });
  } catch (err) {
    console.error('[auth] could not persist session secret', err);
  }
  return fresh;
}

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, s, 64).toString('hex');
  return { hash, salt: s };
}

export function verifyPassword(password: string, user: User): boolean {
  const { hash } = hashPassword(password, user.salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(user.passwordHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sign(payload: string): string {
  return crypto.createHmac('sha256', secret()).update(payload).digest('hex');
}

export function createSessionToken(userId: string): string {
  const exp = Date.now() + MAX_AGE * 1000;
  const payload = `${userId}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined | null): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (Number(exp) < Date.now()) return null;
  const expected = sign(`${userId}.${exp}`);
  if (expected.length !== sig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
  return userId;
}

export async function sessionUser(req: NextRequest): Promise<User | null> {
  const token = req.cookies.get(COOKIE)?.value;
  const userId = verifySessionToken(token);
  if (!userId) return null;
  const users = await store.all<User>('users');
  const user = users.find((u) => u.id === userId);
  if (!user) return null;
  // The main admin email is always an active admin
  if (user.email === ADMIN_EMAIL && (user.role !== 'admin' || user.status !== 'active')) {
    await store.update<User>('users', user.id, { role: 'admin', status: 'active' });
    user.role = 'admin';
    user.status = 'active';
  }
  const st = userStatus(user);
  if (st === 'pending' || st === 'blocked') return null;
  return user;
}

export function setSessionCookie(res: NextResponse, userId: string) {
  res.cookies.set(COOKIE, createSessionToken(userId), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && !process.env.ALLOW_INSECURE_COOKIE,
    path: '/',
    maxAge: MAX_AGE,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
}

export async function requireUser(req: NextRequest): Promise<User | null> {
  return sessionUser(req);
}

export function unauthorized(): NextResponse {
  return Response.json({ error: 'Not signed in' }, { status: 401 }) as unknown as NextResponse;
}
