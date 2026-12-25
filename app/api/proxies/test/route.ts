import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { execCmd } from '@/lib/engine/exec';
import { maskProxy, parseProxyList } from '@/lib/engine/proxy';

export const dynamic = 'force-dynamic';

async function testOne(proxy?: string): Promise<{ ok: boolean; ip?: string; ms: number; error?: string }> {
  const started = Date.now();
  const args = ['-sS', '-m', '10', '--max-time', '10'];
  if (proxy) args.push('-x', proxy);
  args.push('https://api.ipify.org?format=json');
  const r = await execCmd('curl', args, { timeoutMs: 14_000 });
  const ip = (r.stdout.match(/"ip"\s*:\s*"([^"]+)"/) || [])[1];
  if (r.code === 0 && ip) return { ok: true, ip, ms: Date.now() - started };
  return { ok: false, ms: Date.now() - started, error: (r.stderr || `curl exited ${r.code}`).trim().slice(0, 160) };
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ proxies?: string[] | string }>(req);
  const list = body.proxies ? parseProxyList(body.proxies).slice(0, 12) : [];

  if (list.length === 0) {
    // No proxies supplied → report the server's own egress IP
    const direct = await testOne();
    return Response.json({ direct, results: [] });
  }

  const results: { proxy: string; ok: boolean; ip?: string; ms: number; error?: string }[] = [];
  // small batches so a dead proxy doesn't stall the UI for long
  for (let i = 0; i < list.length; i += 4) {
    const batch = list.slice(i, i + 4);
    const settled = await Promise.all(batch.map((p) => testOne(p)));
    batch.forEach((p, idx) => {
      const r = settled[idx];
      results.push({ proxy: maskProxy(p), ok: r.ok, ip: r.ip, ms: r.ms, error: r.error });
    });
  }
  return Response.json({ results });
}
