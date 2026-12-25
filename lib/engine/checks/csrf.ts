import type { CheckModule } from '../context';

const TOKEN_RE = /(csrf|xsrf|token|authenticity|nonce|__requestverificationtoken|anticsrf|_token)/i;

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}

export const csrfModule: CheckModule = {
  id: 'csrf',
  name: 'CSRF (anti-CSRF token & SameSite)',
  description: 'Checks state-changing POST forms for anti-CSRF tokens and cookie SameSite protection.',
  run: async (ctx) => {
    const posts = ctx.discovered.forms.filter((f) => f.method === 'POST').slice(0, 5);
    if (posts.length === 0) {
      ctx.log('info', 'CSRF: no POST forms discovered — skipping');
      return;
    }

    const landing = await ctx.http.request(ctx.targetUrl, { headers: { Accept: 'text/html' } });
    const cookies = landing.setCookies || [];
    const hasSessionCookie = cookies.length > 0;
    const weakCookie = cookies.some((raw) => {
      const l = raw.toLowerCase();
      if (!/samesite/i.test(raw)) return true;
      return l.includes('samesite=none') && !l.includes('secure');
    });

    const seen = new Set<string>();
    for (const form of posts) {
      if (ctx.signal.aborted) break;
      if (seen.has(form.action)) continue;
      seen.add(form.action);

      const hasToken = form.inputs.some((i) => TOKEN_RE.test(i.name));
      if (hasToken) continue;

      const severity = hasSessionCookie && weakCookie ? 'medium' : 'low';
      await ctx.addFinding({
        title: `Possible CSRF — POST form at ${pathOf(form.action)} has no anti-CSRF token`,
        severity,
        cvss: severity === 'medium' ? 5.4 : 3.7,
        cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N',
        category: 'csrf',
        technique: 'csrf',
        asset: ctx.targetUrl,
        url: form.action,
        description:
          `The POST form${form.inputs.length ? ` (fields: ${form.inputs.map((i) => i.name).join(', ')})` : ''} submits without any hidden anti-CSRF token` +
          (hasSessionCookie && weakCookie
            ? ', and the site sets cookies without SameSite protection. A malicious page can auto-submit this form in a signed-in visitor\'s browser and perform the action as them.'
            : '. Without a token, a cross-site auto-submitting form can trigger this action in a signed-in visitor\'s browser.'),
        impact: 'State-changing actions (profile/email/password changes, posts, transfers) can be triggered cross-site as the victim.',
        remediation:
          'Add per-session synchroniser CSRF tokens (or signed double-submit cookie), set session cookies SameSite=Lax/Strict, and verify Origin/Referer on state-changing requests.',
        confidence: 'medium',
        verified: false,
        evidence: [
          { label: 'Form', content: `action=${form.action}\nmethod=POST\ninputs=${JSON.stringify(form.inputs)}` },
          { label: 'Set-Cookie on landing page', content: cookies.length ? cookies.join('\n').slice(0, 700) : '(no cookies set on the landing response)' },
        ],
        tags: ['csrf', 'form'],
      });
    }
  },
};
