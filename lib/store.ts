// Tiny JSON-file backed store. No native deps, survives restarts, works on any host with a disk.
import fs from 'node:fs';
import path from 'node:path';

export function dataDir(): string {
  return process.env.DATA_DIR || path.join(process.cwd(), 'data');
}

function ensureDir(dir: string) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
}

type Collections = Record<string, unknown[]>;

interface StoreState {
  cache: Collections;
  writeQueue: Promise<void>;
}

declare global {
  // eslint-disable-next-line no-var
  var __bmStore: StoreState | undefined;
}

function state(): StoreState {
  if (!globalThis.__bmStore) {
    globalThis.__bmStore = { cache: {}, writeQueue: Promise.resolve() };
  }
  return globalThis.__bmStore;
}

function fileFor(name: string): string {
  ensureDir(dataDir());
  return path.join(dataDir(), `${name}.json`);
}

function load<T>(name: string): T[] {
  const s = state();
  if (!s.cache[name]) {
    try {
      const raw = fs.readFileSync(fileFor(name), 'utf8');
      const parsed = JSON.parse(raw);
      s.cache[name] = Array.isArray(parsed) ? parsed : [];
    } catch {
      s.cache[name] = [];
    }
  }
  return s.cache[name] as T[];
}

function persist(name: string) {
  const s = state();
  const items = s.cache[name] ?? [];
  s.writeQueue = s.writeQueue.then(() => {
    try {
      const file = fileFor(name);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(items));
      fs.renameSync(tmp, file);
    } catch (err) {
      console.error('[store] persist failed', name, err);
    }
  });
  return s.writeQueue;
}

export async function all<T>(name: string): Promise<T[]> {
  return [...load<T>(name)];
}

export function allSync<T>(name: string): T[] {
  return [...load<T>(name)];
}

export async function insert<T extends { id: string }>(name: string, item: T): Promise<T> {
  const items = load<T>(name);
  items.push(item);
  await persist(name);
  return item;
}

export async function update<T extends { id: string }>(
  name: string,
  id: string,
  patch: Partial<T> | ((item: T) => Partial<T>)
): Promise<T | null> {
  const items = load<T>(name);
  const idx = items.findIndex((i) => i.id === id);
  if (idx === -1) return null;
  const p = typeof patch === 'function' ? patch(items[idx]) : patch;
  items[idx] = { ...items[idx], ...p };
  await persist(name);
  return items[idx];
}

export async function remove<T extends { id: string }>(name: string, id: string): Promise<boolean> {
  const items = load<T>(name);
  const idx = items.findIndex((i) => i.id === id);
  if (idx === -1) return false;
  items.splice(idx, 1);
  await persist(name);
  return true;
}

export async function replaceAll<T>(name: string, items: T[]): Promise<void> {
  state().cache[name] = items;
  await persist(name);
}

export function getSingleton<T>(name: string, fallback: T): T {
  const items = load<T & { id: string }>(name);
  if (items.length > 0) return items[0] as unknown as T;
  return fallback;
}

export async function setSingleton<T extends object>(name: string, value: T): Promise<T> {
  const items = load<T & { id: string }>(name);
  items.splice(0, items.length, { id: 'singleton', ...value } as unknown as T & { id: string });
  await persist(name);
  return value;
}

// JSONL logs (append-only)
export function logDir(): string {
  const dir = path.join(dataDir(), 'logs');
  ensureDir(dir);
  return dir;
}

export function appendLog(auditId: string, entry: unknown) {
  try {
    fs.appendFileSync(path.join(logDir(), `${auditId}.jsonl`), JSON.stringify(entry) + '\n');
  } catch (err) {
    console.error('[store] appendLog failed', err);
  }
}

export function readLogs(auditId: string, limit = 500): unknown[] {
  try {
    const raw = fs.readFileSync(path.join(logDir(), `${auditId}.jsonl`), 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    return lines.slice(-limit).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return { ts: new Date().toISOString(), type: 'info', msg: l };
      }
    });
  } catch {
    return [];
  }
}

export function readAllLogs(limit = 200): unknown[] {
  try {
    const dir = logDir();
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m)
      .slice(0, 10);
    const all: unknown[] = [];
    for (const { f } of files) {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const l of raw.split('\n').filter(Boolean)) {
        try {
          all.push(JSON.parse(l));
        } catch {
          /* skip */
        }
      }
    }
    all.sort((a, b) => String((a as { ts?: string }).ts).localeCompare(String((b as { ts?: string }).ts)));
    return all.slice(-limit);
  } catch {
    return [];
  }
}
