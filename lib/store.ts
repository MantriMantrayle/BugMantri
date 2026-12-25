// Storage facade.
// - Postgres (Neon / Supabase / any Postgres) when DATABASE_URL is set: persistent across restarts and deploys.
// - Local JSON-file store otherwise (`./data`), for zero-setup development.
import * as file from './store-file';
import * as pg from './store-pg';

declare global {
  // eslint-disable-next-line no-var
  var __bmSnapshots: Record<string, unknown[]> | undefined;
}

export function dataDir(): string {
  return file.dataDir();
}

export function pgEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function storageMode(): 'postgres' | 'file' {
  return pgEnabled() ? 'postgres' : 'file';
}

function snapshots(): Record<string, unknown[]> {
  if (!globalThis.__bmSnapshots) globalThis.__bmSnapshots = {};
  return globalThis.__bmSnapshots;
}

function remember<T>(name: string, items: T[]) {
  if (name === 'users') snapshots()[name] = [...items];
}

// Synchronous read of an already-loaded collection (used by ownership checks).
export function snapshot<T>(name: string): T[] {
  if (pgEnabled()) return [...((snapshots()[name] as T[] | undefined) || [])];
  return file.allSync<T>(name);
}

// Kept for compatibility: sync view of the store.
export function allSync<T>(name: string): T[] {
  return snapshot<T>(name);
}

export async function all<T>(name: string): Promise<T[]> {
  if (pgEnabled()) {
    const items = await pg.all<T>(name);
    remember(name, items);
    return items;
  }
  return file.all<T>(name);
}

export async function insert<T extends { id: string }>(name: string, item: T): Promise<T> {
  if (pgEnabled()) {
    await pg.insert(name, item);
    if (name === 'users') remember(name, await pg.all<T>(name));
    return item;
  }
  return file.insert(name, item);
}

export async function update<T extends { id: string }>(
  name: string,
  id: string,
  patch: Partial<T> | ((item: T) => Partial<T>)
): Promise<T | null> {
  if (pgEnabled()) {
    const updated = await pg.update<T>(name, id, patch);
    if (name === 'users') remember(name, await pg.all<T>(name));
    return updated;
  }
  return file.update<T>(name, id, patch);
}

export async function remove<T extends { id: string }>(name: string, id: string): Promise<boolean> {
  if (pgEnabled()) {
    const ok = await pg.remove<T>(name, id);
    if (name === 'users') remember(name, await pg.all<T>(name));
    return ok;
  }
  return file.remove<T>(name, id);
}

export async function replaceAll<T>(name: string, items: T[]): Promise<void> {
  if (pgEnabled()) {
    await pg.replaceAll(name, items);
    if (name === 'users') remember(name, items);
    return;
  }
  return file.replaceAll(name, items);
}

export async function getSingleton<T>(name: string, fallback: T): Promise<T> {
  if (pgEnabled()) return pg.getSingleton<T>(name, fallback);
  return file.getSingleton<T>(name, fallback);
}

export async function setSingleton<T extends object>(name: string, value: T): Promise<T> {
  if (pgEnabled()) return pg.setSingleton<T>(name, value);
  return file.setSingleton<T>(name, value);
}

// ---- Append-only audit logs ----

export function logDir(): string {
  return file.logDir();
}

export function appendLog(auditId: string, entry: unknown) {
  if (pgEnabled()) {
    pg.appendLog(auditId, entry);
    return;
  }
  file.appendLog(auditId, entry);
}

export async function readLogs(auditId: string, limit = 500): Promise<unknown[]> {
  if (pgEnabled()) return pg.readLogs(auditId, limit);
  return file.readLogs(auditId, limit);
}

export async function readAllLogs(limit = 200): Promise<unknown[]> {
  if (pgEnabled()) return pg.readAllLogs(limit);
  return file.readAllLogs(limit);
}

export async function dbPing(): Promise<boolean> {
  if (!pgEnabled()) return true;
  return pg.ping();
}
