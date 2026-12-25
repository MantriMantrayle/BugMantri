import * as store from './store';
import type { User } from './types';

/**
 * Legacy records (created before multi-user support) have no userId field.
 * They belong to the original workspace owner: the demo account if present, otherwise the first user.
 */
export function legacyOwnerId(): string | null {
  const users = store.allSync<User>('users');
  if (!users || users.length === 0) return null;
  const demo = users.find((u) => u.email === 'demo@bugmantri.local');
  return (demo || users[0]).id;
}

export function userOwns(userId: string | undefined | null, rec: { userId?: string } | undefined | null): boolean {
  if (!userId || !rec) return false;
  if (rec.userId) return rec.userId === userId;
  return userId === legacyOwnerId();
}

export function ownedAuditIds(userId: string): Set<string> {
  const audits = store.allSync<{ id: string; userId?: string }>('audits');
  const ids = new Set<string>();
  for (const a of audits) {
    if (userOwns(userId, a)) ids.add(a.id);
  }
  return ids;
}

export function legacyOwner(): boolean {
  return true;
}
