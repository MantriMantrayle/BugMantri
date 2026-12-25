// Postgres (Neon / Supabase / any Postgres) backed store.
// Documents live in a single `docs(collection, id, data jsonb)` table so every collection works
// without migrations, and audit logs live in `audit_logs`. Used when DATABASE_URL is set.
import { Pool, type PoolConfig, type QueryResultRow } from 'pg';

declare global {
  // eslint-disable-next-line no-var
  var __bmPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __bmSchema: Promise<void> | undefined;
  // eslint-disable-next-line no-var
  var __bmLogQueue: { auditId: string; entry: unknown }[] | undefined;
  // eslint-disable-next-line no-var
  var __bmLogChain: Promise<void> | undefined;
  // eslint-disable-next-line no-var
  var __bmLogTimer: ReturnType<typeof setTimeout> | undefined;
}

function poolConfig(): PoolConfig {
  const raw = process.env.DATABASE_URL || '';
  let hostname = '';
  let sslmode = '';
  let connectionString = raw;
  try {
    const u = new URL(raw);
    hostname = u.hostname;
    sslmode = (u.searchParams.get('sslmode') || '').toLowerCase();
    // Neon appends these libpq-only params; pg's driver can choke on them, SSL is set explicitly below.
    u.searchParams.delete('sslmode');
    u.searchParams.delete('channel_binding');
    connectionString = u.toString();
  } catch {
    /* keep raw */
  }
  const isLocal = !hostname || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  const useSsl =
    sslmode === 'disable'
      ? false
      : sslmode === 'require' || sslmode === 'verify-ca' || sslmode === 'verify-full'
        ? true
        : !isLocal;
  return {
    connectionString,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
  };
}

function pool(): Pool {
  if (!globalThis.__bmPool) {
    globalThis.__bmPool = new Pool(poolConfig());
    globalThis.__bmPool.on('error', (err) => console.error('[store-pg] pool error', err.message));
  }
  return globalThis.__bmPool;
}

async function ensureSchema(): Promise<void> {
  if (!globalThis.__bmSchema) {
    const p = pool();
    globalThis.__bmSchema = (async () => {
      await p.query(`CREATE TABLE IF NOT EXISTS docs (
        collection text NOT NULL,
        id text NOT NULL,
        seq bigserial NOT NULL,
        data jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (collection, id)
      )`);
      await p.query(`CREATE INDEX IF NOT EXISTS docs_collection_seq_idx ON docs (collection, seq)`);
      await p.query(`CREATE TABLE IF NOT EXISTS audit_logs (
        seq bigserial PRIMARY KEY,
        audit_id text NOT NULL,
        ts timestamptz NOT NULL DEFAULT now(),
        entry jsonb NOT NULL
      )`);
      await p.query(`CREATE INDEX IF NOT EXISTS audit_logs_audit_seq_idx ON audit_logs (audit_id, seq DESC)`);
    })().catch((err) => {
      globalThis.__bmSchema = undefined;
      throw err;
    });
  }
  return globalThis.__bmSchema;
}

async function q<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  await ensureSchema();
  return pool().query<T>(text, params);
}

export async function all<T>(name: string): Promise<T[]> {
  const r = await q<{ data: T }>('SELECT data FROM docs WHERE collection = $1 ORDER BY seq ASC', [name]);
  return r.rows.map((row) => row.data);
}

export async function insert<T extends { id: string }>(name: string, item: T): Promise<T> {
  await q(
    `INSERT INTO docs (collection, id, data) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [name, item.id, JSON.stringify(item)]
  );
  return item;
}

export async function update<T extends { id: string }>(
  name: string,
  id: string,
  patch: Partial<T> | ((item: T) => Partial<T>)
): Promise<T | null> {
  await ensureSchema();
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<{ data: T }>('SELECT data FROM docs WHERE collection = $1 AND id = $2 FOR UPDATE', [name, id]);
    if ((cur.rowCount || 0) === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const existing = cur.rows[0].data;
    const p = typeof patch === 'function' ? patch(existing) : patch;
    const next = { ...existing, ...p } as T;
    await client.query('UPDATE docs SET data = $3::jsonb, updated_at = now() WHERE collection = $1 AND id = $2', [
      name,
      id,
      JSON.stringify(next),
    ]);
    await client.query('COMMIT');
    return next;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function remove<T extends { id: string }>(name: string, id: string): Promise<boolean> {
  void (0 as unknown as T);
  const r = await q('DELETE FROM docs WHERE collection = $1 AND id = $2', [name, id]);
  return (r.rowCount || 0) > 0;
}

export async function replaceAll<T>(name: string, items: T[]): Promise<void> {
  await ensureSchema();
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM docs WHERE collection = $1', [name]);
    // Deduplicate by id — a single INSERT .. ON CONFLICT cannot touch the same row twice.
    const byId = new Map<string, string>();
    items.forEach((it, i) => {
      const rawId = it && typeof it === 'object' ? (it as { id?: unknown }).id : undefined;
      const id = typeof rawId === 'string' && rawId ? rawId : `idx:${i}`;
      byId.set(id, JSON.stringify(it === undefined ? null : it));
    });
    const ids = [...byId.keys()];
    const datas = [...byId.values()];
    const CHUNK = 500;
    for (let i = 0; i < ids.length; i += CHUNK) {
      await client.query(
        `INSERT INTO docs (collection, id, data)
         SELECT $1, x.id, x.data::jsonb FROM unnest($2::text[], $3::text[]) AS x(id, data)
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [name, ids.slice(i, i + CHUNK), datas.slice(i, i + CHUNK)]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function getSingleton<T>(name: string, fallback: T): Promise<T> {
  const r = await q<{ data: T }>(
    `SELECT data FROM docs WHERE collection = $1 ORDER BY (id = 'singleton') DESC, seq ASC LIMIT 1`,
    [name]
  );
  if (r.rows.length === 0) return fallback;
  return r.rows[0].data;
}

export async function setSingleton<T extends object>(name: string, value: T): Promise<T> {
  const doc = { id: 'singleton', ...value };
  await q(
    `INSERT INTO docs (collection, id, data) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [name, 'singleton', JSON.stringify(doc)]
  );
  return value;
}

// ---- Append-only audit logs (buffered batches) ----

function logQueue(): { auditId: string; entry: unknown }[] {
  if (!globalThis.__bmLogQueue) globalThis.__bmLogQueue = [];
  return globalThis.__bmLogQueue;
}

export function appendLog(auditId: string, entry: unknown) {
  logQueue().push({ auditId, entry });
  scheduleFlush();
}

function scheduleFlush() {
  if (globalThis.__bmLogTimer) return;
  globalThis.__bmLogTimer = setTimeout(() => {
    globalThis.__bmLogTimer = undefined;
    void flushLogs().finally(() => {
      if (logQueue().length > 0) scheduleFlush();
    });
  }, 150);
}

export async function flushLogs(): Promise<void> {
  const queue = logQueue();
  if (queue.length === 0) {
    if (globalThis.__bmLogChain) await globalThis.__bmLogChain;
    return;
  }
  const batch = queue.splice(0, queue.length);
  const run = async () => {
    try {
      await q(
        `INSERT INTO audit_logs (audit_id, entry)
         SELECT x.audit_id, x.entry::jsonb FROM unnest($1::text[], $2::text[]) AS x(audit_id, entry)`,
        [batch.map((b) => b.auditId), batch.map((b) => JSON.stringify(b.entry))]
      );
    } catch (err) {
      console.error('[store-pg] appendLog failed', err);
    }
  };
  const prev = globalThis.__bmLogChain || Promise.resolve();
  globalThis.__bmLogChain = prev.then(run, run);
  await globalThis.__bmLogChain;
}

export async function readLogs(auditId: string, limit = 500): Promise<unknown[]> {
  await flushLogs();
  const r = await q<{ entry: unknown }>('SELECT entry FROM audit_logs WHERE audit_id = $1 ORDER BY seq DESC LIMIT $2', [
    auditId,
    limit,
  ]);
  return r.rows.map((row) => row.entry).reverse();
}

export async function readAllLogs(limit = 200): Promise<unknown[]> {
  await flushLogs();
  const r = await q<{ entry: unknown }>('SELECT entry FROM audit_logs ORDER BY seq DESC LIMIT $1', [limit]);
  return r.rows.map((row) => row.entry).reverse();
}

export async function ping(): Promise<boolean> {
  try {
    await q('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
