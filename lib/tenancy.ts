import * as store from './store';
import type { User } from './types';

/**
 * Legacy records (created before multi-user support) have no userId field.
 * They belong to the original workspace owner: the demo account if present, otherwise the first user.
 */
function pickLegacyOwner(users: User[]): string | null {
  if (!users || users.length === 0) return null;
  const demo = users.find((u) => u.email === 'demo@bugmantri.local');
  return (demo || users[0]).id;
}

// Synchronous variant backed by the users snapshot loaded during session lookup.
export function legacyOwnerId(): string | null {
  return pickLegacyOwner(store.snapshot<User>('users'));
}

// Async variant that always loads the users collection first (safe outside a request, e.g. background runner).
export async function loadLegacyOwnerId(): Promise<string | null> {
  const users = await store.all<User>('users');
  return pickLegacyOwner(users);
}

export function userOwns(userId: string | undefined | null, rec: { userId?: string } | undefined | null): boolean {
  if (!userId || !rec) return false;
  if (rec.userId) return rec.userId === userId;
  return userId === legacyOwnerId();
}

export async function ownedAuditIds(userId: string): Promise<Set<string>> {
  const audits = await store.all<{ id: string; userId?: string }>('audits');
  const ids = new Set<string>();
  for (const a of audits) {
    if (userOwns(userId, a)) ids.add(a.id);
  }
  return ids;
}

export function legacyOwner(): boolean {
  return true;
}
