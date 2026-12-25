import type { CheckModule } from '../context';
import { getSettings } from '../../settings';
import { detectCaptchas, solveDetectedCaptcha, tesseractVersion } from '../captcha';

const PAGE_HINT_RE = /(contact|feedback|captcha|comment|report|login|signin|signup|register|verify|submit|checkout)/i;

export const captchaModule: CheckModule = {
  id: 'captcha',
  name: 'CAPTCHA Detection & Solver',
  description: 'Finds CAPTCHA-protected forms (image captchas, reCAPTCHA, hCaptcha, Turnstile) and solves them — locally with OCR (free) for image captchas, or via a 2captcha-compatible key for token captchas.',
  run: async (ctx) => {
    const pages: string[] = [ctx.targetUrl];
    for (const u of ctx.discovered.urls) {
      try {
        const path = new URL(u).pathname + new URL(u).search;
        if (PAGE_HINT_RE.test(path) && !pages.includes(u) && pages.length < 4) pages.push(u);
      } catch {
        /* ignore */
      }
    }

    const settings = await getSettings(ctx.audit.userId);
    let found = 0;

    for (const pageUrl of pages) {
      if (ctx.signal.aborted) break;
      const res = await ctx.http.request(pageUrl, { headers: { Accept: 'text/html' } });
      if (res.status === 0 || !res.body) continue;
      const captchas = detectCaptchas(res.body, pageUrl);
      if (captchas.length === 0) continue;

      for (const det of captchas) {
        found++;
        const solved = await solveDetectedCaptcha(det, pageUrl, settings, {
          proxy: ctx.http.pickProxy(),
          signal: ctx.signal,
          log: (m) => ctx.log('info', `CAPTCHA: ${m}`),
        });
        const label =
          det.type === 'recaptcha' ? 'reCAPTCHA' : det.type === 'hcaptcha' ? 'hCaptcha' : det.type === 'turnstile' ? 'Cloudflare Turnstile' : 'image CAPTCHA';

        if (solved.ok && det.type === 'image') {
          ctx.log('info', `CAPTCHA: image captcha at ${pageUrl} solved locally → "${solved.value}"`);
          await ctx.addFinding({
            title: `CAPTCHA detected and solved — ${label} on ${new URL(pageUrl).pathname}`,
            severity: 'info',
            cvss: 0,
            category: 'captcha',
            technique: 'captcha',
            asset: pageUrl,
            url: pageUrl,
            description: `${label} protects this page. BugMantri downloaded the challenge image, read it with OCR (${solved.method}) and obtained "${solved.value}". Automated signup/login flows (e.g. the IDOR two-account test) use this solver to get past the check.`,
            impact: 'Informational — CAPTCHA protection identified; automation can bypass weak image captchas.',
            remediation: 'Prefer modern token-based challenges (Turnstile/hCaptcha) or rate-limiting over simple image captchas; keep server-side validation.',
            confidence: 'confirmed',
            verified: true,
            evidence: [
              { label: 'Captcha image URL', content: det.imageUrl || '' },
              { label: 'Solver result (local OCR)', content: `field: ${det.fieldName || 'n/a'}\nsolved text: ${solved.value}\nmethod: ${solved.method}` },
              { label: 'Page fetch', content: res.cmd.slice(0, 500) },
            ],
            tags: ['captcha', 'image', 'ocr', det.fieldName || 'unknown-field'],
          });
        } else {
          const statusLine = solved.ok
            ? `solved with ${solved.method} — token obtained`
            : `not solved: ${solved.error || 'no solver available'}`;
          ctx.log('info', `CAPTCHA: ${label} found at ${pageUrl} — ${statusLine}`);
          await ctx.addFinding({
            title: `CAPTCHA detected — ${label} protects ${new URL(pageUrl).pathname}${solved.ok ? ' (solved)' : ''}`,
            severity: 'info',
            cvss: 0,
            category: 'captcha',
            technique: 'captcha',
            asset: pageUrl,
            url: pageUrl,
            description: `${label}${det.sitekey ? ` (sitekey ${det.sitekey})` : ''} is used on this page. ${solved.ok ? 'BugMantri obtained a solution token with the configured solver.' : 'Token captchas are solved through a 2captcha-compatible solver key configured in Settings → CAPTCHA solver.'}`,
            impact: 'Informational — CAPTCHA / bot protection identified.',
            remediation: 'Keep the site key bound to allowed domains; validate the token server-side with the provider API.',
            confidence: 'confirmed',
            verified: true,
            evidence: [
              { label: 'Captcha type', content: `${det.type}${det.sitekey ? `\nsitekey: ${det.sitekey}` : ''}\nresponse field: ${det.responseField || 'n/a'}` },
              { label: 'Solver', content: statusLine },
            ],
            tags: ['captcha', det.type],
          });
        }
      }
    }

    if (found === 0) {
      const tv = await tesseractVersion();
      ctx.log('info', `CAPTCHA: no CAPTCHA found on the checked pages (${pages.length} page(s) scanned). Local OCR engine: ${tv.available ? tv.version : 'tesseract not installed'}.`);
    }
  },
};
