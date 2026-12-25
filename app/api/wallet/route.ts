import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { nowIso } from '@/lib/helpers';
import type { Audit, Wallet } from '@/lib/types';

export const dynamic = 'force-dynamic';

const DEFAULT_WALLET: Wallet = { balance: 25, currency: 'USD', topups: [], spent: 0 };

export async function GET(req: NextRequest) {
  const g = guard(req);
  if (g.response) return g.response;
  const wallet = store.getSingleton<Wallet>('wallet', DEFAULT_WALLET);
  const audits = await store.all<Audit>('audits');
  const usage = audits
    .filter((a) => typeof a.creditUsed === 'number')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 25)
    .map((a) => ({ id: a.id, name: a.name, at: a.finishedAt || a.createdAt, amount: a.creditUsed || 0, requests: a.requestCount || 0 }));
  return Response.json({ wallet, usage });
}

export async function POST(req: NextRequest) {
  const g = guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ action?: string; amount?: number }>(req);
  const wallet = store.getSingleton<Wallet>('wallet', DEFAULT_WALLET);
  if (body.action === 'topup') {
    const amount = Math.max(1, Math.min(500, Number(body.amount) || 10));
    wallet.balance = Number((wallet.balance + amount).toFixed(2));
    wallet.topups = [{ at: nowIso(), amount, note: 'Demo top-up (no payment)' }, ...(wallet.topups || [])].slice(0, 50);
    await store.setSingleton('wallet', wallet);
    return Response.json({ wallet });
  }
  if (body.action === 'reset') {
    const fresh: Wallet = { balance: 25, currency: 'USD', topups: [], spent: 0 };
    await store.setSingleton('wallet', fresh);
    return Response.json({ wallet: fresh });
  }
  return Response.json({ error: 'Unknown action' }, { status: 400 });
}
