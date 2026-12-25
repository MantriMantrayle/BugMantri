import { NextRequest } from 'next/server';
import crypto from 'node:crypto';
import * as store from '@/lib/store';
import { readJson } from '@/lib/api';
import { nowIso, uid } from '@/lib/helpers';
import { clientInfo, logActivity } from '@/lib/activity';
import { sendPasswordResetEmail } from '@/lib/notify';
import type { PasswordReset, User } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const RESET_TTL_MS = 30 * 60_000;

declare global {
  // eslint-disable-next-line no-var
  var __bmForgotRate: Map<string, number[]> | undefined;
}

export async function POST(req: NextRequest) {
  const body = await readJson<{ email?: string }>(req);
  const email = (body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ error: 'Enter a valid email address' }, { status: 400 });
  }
  const generic = {
    ok: true,
    message:
      'If an account exists for that email, a password reset has been requested. The administrator can see the reset request in the Admin Dashboard and share the secure reset link with you.',
  };

  // Light rate limit: max 5 reset requests per email per hour (in-memory).
  if (!globalThis.__bmForgotRate) globalThis.__bmForgotRate = new Map();
  const rate = globalThis.__bmForgotRate;
  const cutoff = Date.now() - 60 * 60_000;
  const recent = (rate.get(email) || []).filter((t) => t > cutoff);
  if (recent.length >= 5) return Response.json(generic);
  recent.push(Date.now());
  rate.set(email, recent);
  if (rate.size > 2000) rate.clear();

  const users = await store.all<User>('users');
  const user = users.find((u) => u.email === email);
  if (!user) return Response.json(generic);

  // Cancel any earlier pending tokens for this account and issue a fresh one (30 minutes, single use).
  const existing = await store.all<PasswordReset>('password_resets');
  for (const t of existing) {
    if (t.userId === user.id && !t.usedAt && !t.cancelledAt) {
      await store.update<PasswordReset>('password_resets', t.id, { cancelledAt: nowIso() });
    }
  }
  const token = crypto.randomBytes(24).toString('hex');
  const info = clientInfo(req);
  const record: PasswordReset = {
    id: uid(),
    userId: user.id,
    email: user.email,
    name: user.name,
    token,
    requestedAt: nowIso(),
    expiresAt: new Date(Date.now() + RESET_TTL_MS).toISOString(),
    ip: info.ip,
    device: info.device,
  };
  await store.insert('password_resets', record);
  void logActivity({
    userId: user.id,
    email: user.email,
    name: user.name,
    type: 'password_reset_requested',
    path: '/forgot-password',
    meta: { resetId: record.id },
    req,
  });

  // Try to email the link when a transport that can reach arbitrary recipients is configured (SMTP / Resend).
  let site = process.env.PUBLIC_URL || 'https://bugmantri.onrender.com';
  try {
    const origin = new URL(req.url).origin;
    if (origin.startsWith('http')) site = origin;
  } catch {
    /* keep default */
  }
  const link = `${site.replace(/\/+$/, '')}/reset-password?token=${token}`;
  void sendPasswordResetEmail(user.email, user.name, link)
    .then((r) => {
      if (!r.ok) console.warn(`[forgot] reset email not sent via ${r.via}: ${r.detail || 'unknown'}`);
    })
    .catch(() => undefined);

  return Response.json(generic);
}
