import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface ExecResult {
  cmd: string;
  stdout: string;
  stderr: string;
  code: number | null;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
}

const MAX_OUTPUT = 500_000;

export function shellQuote(v: string): string {
  return `'${String(v).replace(/'/g, `'\\''`)}'`;
}

export function displayCommand(bin: string, args: string[]): string {
  return [bin, ...args].map((a) => (/^[a-zA-Z0-9_./:=@%+,-]+$/.test(a) ? a : shellQuote(a))).join(' ');
}

export function execCmd(
  bin: string,
  args: string[],
  opts: { timeoutMs?: number; cwd?: string; signal?: AbortSignal; env?: NodeJS.ProcessEnv } = {}
): Promise<ExecResult> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const cmd = displayCommand(bin, args);
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;

    let child;
    try {
      child = spawn(bin, args, {
        cwd: opts.cwd,
        env: { ...process.env, ...(opts.env || {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({
        cmd,
        stdout: '',
        stderr: String(err),
        code: -1,
        durationMs: Date.now() - started,
        timedOut: false,
        aborted: false,
      });
      return;
    }

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (opts.signal && onAbort) opts.signal.removeEventListener('abort', onAbort);
      resolve({ cmd, stdout, stderr, code, durationMs: Date.now() - started, timedOut, aborted });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish(null);
    }, timeoutMs);

    const onAbort = () => {
      aborted = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      finish(null);
    };
    if (opts.signal) {
      if (opts.signal.aborted) return onAbort();
      opts.signal.addEventListener('abort', onAbort);
    }

    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < MAX_OUTPUT) stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      stderr += String(err);
      finish(-1);
    });
    child.on('close', (code) => finish(code));
  });
}

// Run a full shell line (used for shell pipelines such as openssl | x509)
export function execShell(command: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ExecResult> {
  return execCmd('bash', ['-lc', command], opts);
}

const toolCache = new Map<string, boolean>();

export async function hasTool(name: string): Promise<boolean> {
  if (toolCache.has(name)) return toolCache.get(name)!;
  // Use a non-login shell so the process PATH (e.g. ./bin added by the start command) is preserved.
  const r = await execCmd('bash', ['-c', `command -v ${shellQuote(name)} >/dev/null 2>&1`], { timeoutMs: 4000 });
  let ok = r.code === 0;
  if (!ok) {
    // Also look in the bundled ./bin directory (install-tools.sh target) even if PATH was not extended.
    try {
      const bundled = path.join(process.cwd(), 'bin', name);
      if (fs.existsSync(bundled)) ok = true;
    } catch {
      /* ignore */
    }
  }
  toolCache.set(name, ok);
  return ok;
}

export async function toolReport(names: string[]): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  const queue = [...new Set(names)];
  const workers = Array.from({ length: Math.min(16, queue.length) }, async () => {
    while (queue.length) {
      const n = queue.shift()!;
      out[n] = await hasTool(n);
    }
  });
  await Promise.all(workers);
  return out;
}
