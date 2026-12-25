import * as store from './store';
import type { Wallet } from './types';
import { legacyOwnerId } from './tenancy';

const DEFAULT_WALLET: Wallet = { balance: 25, currency: 'USD', topups: [], spent: 0 };

interface StoredWallet extends Wallet {
  id: string;
}

export function defaultWallet(): Wallet {
  return { balance: 25, currency: 'USD', topups: [], spent: 0 };
}

export function getWalletSync(userId: string): Wallet {
  const all = store.allSync<StoredWallet>('wallets');
  const own = all.find((w) => w.id === userId);
  if (own) {
    const { id: _id, ...w } = own;
    void _id;
    return { ...defaultWallet(), ...w };
  }
  if (userId === legacyOwnerId()) {
    const legacy = store.getSingleton<Wallet>('wallet', DEFAULT_WALLET);
    if (legacy && typeof legacy.balance === 'number') return { ...defaultWallet(), ...legacy };
  }
  return defaultWallet();
}

export async function getWallet(userId: string): Promise<Wallet> {
  const all = await store.all<StoredWallet>('wallets');
  const own = all.find((w) => w.id === userId);
  if (own) {
    const { id: _id, ...w } = own;
    void _id;
    return { ...defaultWallet(), ...w };
  }
  let wallet = defaultWallet();
  if (userId === legacyOwnerId()) {
    const legacy = store.getSingleton<Wallet>('wallet', DEFAULT_WALLET);
    if (legacy && typeof legacy.balance === 'number') wallet = { ...defaultWallet(), ...legacy };
  }
  await store.insert('wallets', { id: userId, ...wallet });
  return wallet;
}

export async function saveWallet(userId: string, w: Wallet): Promise<void> {
  const payload: Wallet = {
    balance: Math.max(0, Number(w.balance) || 0),
    currency: w.currency || 'USD',
    spent: Number(w.spent) || 0,
    topups: Array.isArray(w.topups) ? w.topups : [],
  };
  const all = store.allSync<StoredWallet>('wallets');
  if (all.some((x) => x.id === userId)) {
    await store.update<StoredWallet>('wallets', userId, { ...payload });
  } else {
    await store.insert('wallets', { id: userId, ...payload });
  }
}
