// CAPTCHA detection + solvers.
//  - image (text) captchas: free local OCR via Tesseract (installed in the Docker image)
//  - reCAPTCHA / hCaptcha / Cloudflare Turnstile: 2captcha-compatible API when the user
//    configured a key (any 2captcha-compatible service works — base URL is configurable).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execCmd } from './exec';
import { resolveUrl } from './context';
import type { Settings } from '../types';

export type CaptchaType = 'image' | 'recaptcha' | 'hcaptcha' | 'turnstile';

export interface DetectedCaptcha {
  type: CaptchaType;
  sitekey?: string;
  imageUrl?: string;
  fieldName?: string;
  responseField?: string;
}

export function detectCaptchas(html: string, pageUrl: string): DetectedCaptcha[] {
  const out: DetectedCaptcha[] = [];
  const seen = new Set<string>();
  const add = (c: DetectedCaptcha) => {
    const key = `${c.type}:${c.sitekey || ''}:${c.imageUrl || ''}:${c.fieldName || ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(c);
    }
  };
  const src = html || '';

  // reCAPTCHA (v2 widget or explicit sitekey + recaptcha script)
  for (const m of src.matchAll(/<[^>]+class=["'][^"']*g-recaptcha[^"']*["'][^>]*>/gi)) {
    const key = (m[0].match(/data-sitekey=["']([^"']+)["']/i) || [])[1];
    if (key) add({ type: 'recaptcha', sitekey: key, responseField: 'g-recaptcha-response' });
  }
  if (!out.some((c) => c.type === 'recaptcha') && /recaptcha/i.test(src)) {
    const key =
      (src.match(/data-sitekey=["']([^"']+)["'][^>]*data-(?:size|callback|theme)=/i) || [])[1] ||
      (src.match(/sitekey["']?\s*[:=]\s*["']([0-9A-Za-z_-]{30,})["']/i) || [])[1];
    if (key) add({ type: 'recaptcha', sitekey: key, responseField: 'g-recaptcha-response' });
  }

  // hCaptcha
  for (const m of src.matchAll(/<[^>]+class=["'][^"']*h-captcha[^"']*["'][^>]*>/gi)) {
    const key = (m[0].match(/data-sitekey=["']([^"']+)["']/i) || [])[1];
    if (key) add({ type: 'hcaptcha', sitekey: key, responseField: 'h-captcha-response' });
  }

  // Cloudflare Turnstile
  for (const m of src.matchAll(/<[^>]+class=["'][^"']*cf-turnstile[^"']*["'][^>]*>/gi)) {
    const key = (m[0].match(/data-sitekey=["']([^"']+)["']/i) || [])[1];
    if (key) add({ type: 'turnstile', sitekey: key, responseField: 'cf-turnstile-response' });
  }

  // Image CAPTCHA: an <img> whose src looks like a captcha endpoint
  for (const m of src.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const imgSrc = (tag.match(/src=["']([^"']+)["']/i) || [])[1];
    if (!imgSrc) continue;
    const captchaish = /(captcha|securimage|kcaptcha|verify[_-]?code|security[_-]?code|vcode|rand\.php)/i.test(imgSrc + ' ' + tag);
    if (!captchaish) continue;
    const abs = resolveUrl(pageUrl, imgSrc);
    if (!abs) continue;
    const fieldName =
      (src.match(/<input\b[^>]*name=["']([^"']*(?:captcha|security[_-]?code|verify[_-]?code|vcode)[^"']*)["']/i) || [])[1] ||
      (src.match(/<input\b[^>]*name=["'](code|captcha_code|security_code|verify_code)["']/i) || [])[1];
    add({ type: 'image', imageUrl: abs, fieldName });
  }

  return out;
}

export async function tesseractVersion(): Promise<{ available: boolean; version?: string }> {
  try {
    const r = await execCmd('tesseract', ['--version'], { timeoutMs: 4000 });
    if (r.code === 0) {
      return { available: true, version: `${r.stdout} ${r.stderr}`.split('\n').map((s) => s.trim()).filter(Boolean)[0]?.slice(0, 90) || 'tesseract' };
    }
  } catch {
    /* missing */
  }
  return { available: false };
}

export async function solveImageCaptchaFile(file: string): Promise<{ ok: boolean; text: string; error?: string }> {
  const tv = await tesseractVersion();
  if (!tv.available) return { ok: false, text: '', error: 'tesseract OCR is not installed on the server' };

  // Build OCR variants: the raw image plus Pillow-preprocessed copies (upscale / autocontrast / threshold / invert)
  const dir = path.dirname(file);
  const base = path.basename(file).replace(/\.[^.]+$/, '');
  const preScript = path.join(process.cwd(), 'scripts', 'captcha-preprocess.py');
  const variants: string[] = [file];
  for (const mode of ['0', '1', '2']) {
    const out = path.join(dir, `${base}-pp${mode}.png`);
    const pr = await execCmd('python3', [preScript, file, out, mode], { timeoutMs: 8000 });
    if (pr.code === 0) {
      try {
        if (fs.statSync(out).size > 100) variants.push(out);
      } catch {
        /* ignore */
      }
    } else if (pr.code === 2 || /python3/i.test(pr.stderr || '')) {
      break; // no python3/Pillow on this host — raw image only
    }
  }

  const candidates: { text: string; conf: number }[] = [];
  const whitelist = 'tessedit_char_whitelist=0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const img of variants.slice(0, 4)) {
    for (const psm of ['7', '8']) {
      const r = await execCmd(
        'tesseract',
        [img, 'stdout', '--psm', psm, '-c', 'load_system_dawg=0', '-c', 'load_freq_dawg=0', '-c', whitelist, 'tsv'],
        { timeoutMs: 12_000 }
      );
      if (r.code !== 0) continue;
      let text = '';
      let confSum = 0;
      let n = 0;
      for (const line of (r.stdout || '').split('\n').slice(1)) {
        const cols = line.split('\t');
        if (cols.length < 12) continue;
        const t = (cols[11] || '').trim();
        const c = Number(cols[10]);
        if (t && Number.isFinite(c) && c >= 0) {
          text += t;
          confSum += c;
          n++;
        }
      }
      const clean = text.replace(/[^A-Za-z0-9]/g, '');
      if (clean.length >= 2 && clean.length <= 10) candidates.push({ text: clean, conf: n ? confSum / n : 0 });
    }
  }
  for (const v of variants.slice(1)) {
    try {
      fs.unlinkSync(v);
    } catch {
      /* ignore */
    }
  }

  if (candidates.length === 0) return { ok: false, text: '', error: 'OCR could not read the captcha' };

  // Voting across attempts: most frequent exact result wins; ties broken by OCR confidence.
  const agg = new Map<string, { count: number; conf: number }>();
  for (const c of candidates) {
    const a = agg.get(c.text) || { count: 0, conf: 0 };
    a.count += 1;
    a.conf = Math.max(a.conf, c.conf);
    agg.set(c.text, a);
  }
  const ranked = [...agg.entries()].sort((a, b) => b[1].count - a[1].count || b[1].conf - a[1].conf);
  const best = ranked[0][0];
  return { ok: true, text: best };
}

export async function downloadCaptchaImage(
  url: string,
  dest: string,
  opts: { proxy?: string; headers?: Record<string, string>; signal?: AbortSignal } = {}
): Promise<boolean> {
  const args = ['-sS', '-k', '-L', '--max-time', '20', '-A', 'Mozilla/5.0 (compatible; BugMantri/1.0)', '-o', dest];
  if (opts.proxy) args.push('-x', opts.proxy);
  for (const [k, v] of Object.entries(opts.headers || {})) args.push('-H', `${k}: ${v}`);
  args.push(url);
  const r = await execCmd('curl', args, { timeoutMs: 25000, signal: opts.signal });
  try {
    return r.code === 0 && fs.statSync(dest).size > 100;
  } catch {
    return false;
  }
}

interface TwoCaptchaCfg {
  apiKey: string;
  baseUrl: string;
}

async function twoCaptchaPoll(base: string, apiKey: string, id: string, log?: (m: string) => void): Promise<{ ok: boolean; text?: string; error?: string }> {
  log?.(`captcha task ${id} submitted — waiting for the solver…`);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    try {
      const res = await fetch(`${base}/res.php?key=${encodeURIComponent(apiKey)}&action=get&id=${encodeURIComponent(id)}&json=1`, { signal: AbortSignal.timeout(20_000) });
      const j = (await res.json().catch(() => null)) as { status?: number; request?: string } | null;
      if (j?.status === 1 && j.request && j.request !== 'CAPCHA_NOT_READY') return { ok: true, text: j.request };
      if (j?.status === 0 && j.request && j.request !== 'CAPCHA_NOT_READY') return { ok: false, error: j.request };
    } catch {
      /* keep polling */
    }
  }
  return { ok: false, error: 'solver timed out after 3 minutes' };
}

export async function solveTokenCaptcha(
  det: DetectedCaptcha,
  pageUrl: string,
  cfg: TwoCaptchaCfg,
  log?: (m: string) => void
): Promise<{ ok: boolean; token?: string; error?: string }> {
  const method = det.type === 'recaptcha' ? 'userrecaptcha' : det.type === 'hcaptcha' ? 'hcaptcha' : det.type === 'turnstile' ? 'turnstile' : null;
  if (!method) return { ok: false, error: 'not a token captcha' };
  if (!det.sitekey) return { ok: false, error: 'sitekey not found in the page' };
  if (!cfg.apiKey) return { ok: false, error: 'no solver API key configured' };
  const base = (cfg.baseUrl || 'https://2captcha.com').replace(/\/+$/, '');
  const form = new URLSearchParams();
  form.set('key', cfg.apiKey);
  form.set('method', method);
  if (det.type === 'recaptcha') form.set('googlekey', det.sitekey);
  else form.set('sitekey', det.sitekey);
  form.set('pageurl', pageUrl);
  form.set('json', '1');
  try {
    const inRes = await fetch(`${base}/in.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(25_000),
    });
    const inJson = (await inRes.json().catch(() => null)) as { status?: number; request?: string; error_text?: string } | null;
    if (!inJson || inJson.status !== 1 || !inJson.request) {
      return { ok: false, error: inJson?.error_text || `solver in.php failed (HTTP ${inRes.status})` };
    }
    const r = await twoCaptchaPoll(base, cfg.apiKey, inJson.request, log);
    return r.ok ? { ok: true, token: r.text } : { ok: false, error: r.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function solveImageViaTwoCaptcha(file: string, cfg: TwoCaptchaCfg, log?: (m: string) => void): Promise<{ ok: boolean; text?: string; error?: string }> {
  const base = (cfg.baseUrl || 'https://2captcha.com').replace(/\/+$/, '');
  try {
    const b64 = fs.readFileSync(file).toString('base64');
    const form = new URLSearchParams();
    form.set('key', cfg.apiKey);
    form.set('method', 'base64');
    form.set('body', b64);
    form.set('json', '1');
    const inRes = await fetch(`${base}/in.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(30_000),
    });
    const inJson = (await inRes.json().catch(() => null)) as { status?: number; request?: string; error_text?: string } | null;
    if (!inJson || inJson.status !== 1 || !inJson.request) return { ok: false, error: inJson?.error_text || 'solver rejected the image' };
    return await twoCaptchaPoll(base, cfg.apiKey, inJson.request, log);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function solveDetectedCaptcha(
  det: DetectedCaptcha,
  pageUrl: string,
  settings: Settings,
  opts: { proxy?: string; signal?: AbortSignal; log?: (m: string) => void } = {}
): Promise<{ ok: boolean; value?: string; token?: string; error?: string; method: string }> {
  const cfg = settings.captcha || { enabled: true, provider: 'local', apiKey: '', baseUrl: 'https://2captcha.com' };
  if (cfg.enabled === false) return { ok: false, method: 'disabled', error: 'CAPTCHA solver is disabled in Settings' };
  const useRemote = cfg.provider === '2captcha' && Boolean(cfg.apiKey);

  if (det.type === 'image') {
    if (!det.imageUrl) return { ok: false, method: 'local-ocr', error: 'captcha image URL not found' };
    const tmp = path.join(os.tmpdir(), `bm-captcha-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`);
    try {
      const dl = await downloadCaptchaImage(det.imageUrl, tmp, { proxy: opts.proxy, signal: opts.signal });
      if (!dl) return { ok: false, method: useRemote ? '2captcha' : 'local-ocr', error: 'could not download the captcha image' };
      if (useRemote) {
        const remote = await solveImageViaTwoCaptcha(tmp, { apiKey: cfg.apiKey, baseUrl: cfg.baseUrl }, opts.log);
        if (remote.ok && remote.text) return { ok: true, value: remote.text.replace(/\s+/g, ''), token: remote.text.replace(/\s+/g, ''), method: '2captcha' };
        const tv = await tesseractVersion();
        if (tv.available) {
          const local = await solveImageCaptchaFile(tmp);
          if (local.ok) return { ok: true, value: local.text, token: local.text, method: 'local-ocr' };
        }
        return { ok: false, method: '2captcha', error: remote.error || 'solver failed' };
      }
      const local = await solveImageCaptchaFile(tmp);
      return local.ok ? { ok: true, value: local.text, token: local.text, method: 'local-ocr' } : { ok: false, method: 'local-ocr', error: local.error || 'OCR failed' };
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
    }
  }

  if (useRemote) {
    const r = await solveTokenCaptcha(det, pageUrl, { apiKey: cfg.apiKey, baseUrl: cfg.baseUrl }, opts.log);
    return r.ok ? { ok: true, token: r.token, value: r.token, method: '2captcha' } : { ok: false, method: '2captcha', error: r.error };
  }
  return {
    ok: false,
    method: 'none',
    error: `${det.type} needs a token solver — add a 2Captcha-compatible API key in Settings → CAPTCHA solver`,
  };
}
