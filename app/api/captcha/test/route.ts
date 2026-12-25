import { NextRequest } from 'next/server';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { guard } from '@/lib/api';
import { getSettings } from '@/lib/settings';
import { execCmd } from '@/lib/engine/exec';
import { solveImageCaptchaFile, tesseractVersion } from '@/lib/engine/captcha';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const settings = await getSettings(g.user.id);
  const tv = await tesseractVersion();

  const pyScript = path.join(process.cwd(), 'scripts', 'captcha-gen.py');
  const nodeScript = path.join(process.cwd(), 'scripts', 'captcha-png.mjs');
  const out = path.join(os.tmpdir(), `bm-captcha-selftest-${Date.now()}.png`);
  const started = Date.now();
  const local = { available: tv.available, version: tv.version || null, ok: false, expected: '', solved: '', match: false, ms: 0 };

  let gen = await execCmd('python3', [pyScript, out], { timeoutMs: 10_000 });
  if (gen.code !== 0) gen = await execCmd('node', [nodeScript, out], { timeoutMs: 10_000 });
  try {
    const info = JSON.parse((gen.stdout || '').trim().split('\n').pop() || '{}') as { code?: string };
    local.expected = info.code || '';
  } catch {
    /* ignore */
  }
  if (tv.available && local.expected) {
    const r = await solveImageCaptchaFile(out);
    local.solved = r.text;
    local.ok = r.ok;
    const solvedLower = r.text.toLowerCase();
    const expectedLower = local.expected.toLowerCase();
    local.match = solvedLower === expectedLower || solvedLower.includes(expectedLower);
  }
  local.ms = Date.now() - started;
  try {
    fs.unlinkSync(out);
  } catch {
    /* ignore */
  }

  let remote: { ok: boolean; balance?: string | null; error?: string } | null = null;
  if (settings.captcha.provider === '2captcha' && settings.captcha.apiKey) {
    try {
      const base = (settings.captcha.baseUrl || 'https://2captcha.com').replace(/\/+$/, '');
      const res = await fetch(`${base}/res.php?key=${encodeURIComponent(settings.captcha.apiKey)}&action=getbalance&json=1`, {
        signal: AbortSignal.timeout(15_000),
      });
      const j = (await res.json().catch(() => null)) as { status?: number; request?: string } | null;
      remote = j?.status === 1 ? { ok: true, balance: j.request || null } : { ok: false, error: j?.request || `HTTP ${res.status}` };
    } catch (err) {
      remote = { ok: false, error: err instanceof Error ? err.message.slice(0, 140) : String(err) };
    }
  }

  return Response.json({
    local,
    remote,
    config: { enabled: settings.captcha.enabled, provider: settings.captcha.provider },
  });
}
