import type { CheckContext, CheckModule } from '../context';

async function getPage(ctx: CheckContext) {
  return ctx.http.request(ctx.targetUrl, { headers: { Accept: 'text/html' } });
}

export const headersModule: CheckModule = {
  id: 'headers',
  name: 'Security Headers & Clickjacking',
  description: 'Checks CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy and version banners.',
  run: async (ctx) => {
    const res = await getPage(ctx);
    if (res.status === 0) return;
    const h = res.headers;
    const missing: string[] = [];
    const isHttps = ctx.targetUrl.startsWith('https://');
    if (!h['content-security-policy']) missing.push('Content-Security-Policy');
    if (!h['strict-transport-security'] && isHttps) missing.push('Strict-Transport-Security');
    if (!h['x-frame-options'] && !(h['content-security-policy'] || '').includes('frame-ancestors')) {
      missing.push('X-Frame-Options / frame-ancestors');
    }
    if (!h['x-content-type-options']) missing.push('X-Content-Type-Options');
    if (!h['referrer-policy']) missing.push('Referrer-Policy');
    if (!h['permissions-policy']) missing.push('Permissions-Policy');

    if (missing.length > 0) {
      const clickjackable = missing.includes('X-Frame-Options / frame-ancestors');
      const noCsp = missing.includes('Content-Security-Policy');
      const severity = clickjackable && noCsp ? 'medium' : missing.length >= 3 ? 'low' : 'low';
      await ctx.addFinding({
        title: clickjackable && noCsp
          ? `Missing security headers — site is framable and has no CSP (${missing.length} missing)`
          : `Missing security headers (${missing.length}): ${missing.slice(0, 3).join(', ')}`,
        severity,
        cvss: severity === 'medium' ? 5.3 : 3.1,
        cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N',
        category: 'headers',
        technique: 'headers',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `The response is missing: ${missing.join(', ')}. Without frame protection the page can be embedded in an attacker's iframe (clickjacking); without a Content-Security-Policy, any XSS has no mitigation layer.`,
        impact: 'UI redressing / clickjacking and weaker defence-in-depth against script injection.',
        remediation: 'Add Content-Security-Policy, X-Frame-Options: DENY (or frame-ancestors), X-Content-Type-Options: nosniff, Referrer-Policy and HSTS on HTTPS responses.',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'Response headers', content: res.rawHeaders.slice(0, 2000) },
          { label: 'Curl command', content: `curl -sS -k -i ${ctx.targetUrl}` },
        ],
        tags: ['headers', 'clickjacking'],
      });
    }

    const banner = h['server'] || '';
    const powered = h['x-powered-by'] || '';
    if (/\d/.test(banner) || powered) {
      await ctx.addFinding({
        title: `Version information disclosed in response headers${banner ? `: ${banner.slice(0, 60)}` : ''}`,
        severity: 'low',
        cvss: 3.7,
        category: 'headers',
        technique: 'headers',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `Server/X-Powered-By headers disclose stack details (Server: ${banner || 'n/a'}; X-Powered-By: ${powered || 'n/a'}). Attackers use exact versions to pick matching exploits.`,
        impact: 'Information disclosure — helps attackers choose version-specific exploits.',
        remediation: 'Hide or generalise Server and X-Powered-By headers (e.g. nginx server_tokens off; remove X-Powered-By).',
        confidence: 'confirmed',
        verified: true,
        evidence: [{ label: 'Response headers', content: res.rawHeaders.slice(0, 1200) }],
        tags: ['headers', 'info-disclosure'],
      });
    }

    if (missing.includes('Content-Security-Policy') && missing.includes('X-Frame-Options / frame-ancestors')) {
      // Record a dedicated low finding so the correlation engine can link XSS ↔ headers
      await ctx.addFinding({
        title: 'No Content-Security-Policy or frame protections',
        severity: 'low',
        cvss: 3.1,
        category: 'headers',
        technique: 'headers',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: 'Neither Content-Security-Policy nor X-Frame-Options/frame-ancestors is present. This enables clickjacking and removes the main browser-level mitigation against XSS.',
        impact: 'Clickjacking; XSS payloads execute without CSP restrictions.',
        remediation: 'Deploy a restrictive CSP and frame-ancestors.',
        confidence: 'confirmed',
        verified: true,
        evidence: [{ label: 'Response headers', content: res.rawHeaders.slice(0, 1200) }],
        tags: ['headers', 'csp', 'clickjacking'],
      });
    }
  },
};

export const cookiesModule: CheckModule = {
  id: 'cookies',
  name: 'Cookie Flags',
  description: 'Checks Secure, HttpOnly and SameSite attributes on cookies set by the application.',
  run: async (ctx) => {
    const res = await getPage(ctx);
    if (res.status === 0 || res.setCookies.length === 0) {
      if (res.setCookies.length === 0) {
        // Also check a redirect target / any discovered page for cookies
        ctx.log('info', 'No Set-Cookie headers on the landing response');
      }
      return;
    }
    const seenNames = new Set<string>();
    for (const raw of res.setCookies.slice(0, 6)) {
      const name = raw.split('=')[0].trim();
      if (seenNames.has(name)) continue;
      seenNames.add(name);
      const lower = raw.toLowerCase();
      const issues: string[] = [];
      if (!lower.includes('httponly')) issues.push('HttpOnly');
      if (!lower.includes('secure') && ctx.targetUrl.startsWith('https')) issues.push('Secure');
      if (!/samesite/i.test(raw)) issues.push('SameSite');
      if (issues.length === 0) continue;
      await ctx.addFinding({
        title: `Cookie "${name}" missing ${issues.join(', ')}`,
        severity: !lower.includes('httponly') ? 'low' : 'info',
        cvss: 3.0,
        category: 'cookies',
        technique: 'cookies',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `Set-Cookie for "${name}" is missing: ${issues.join(', ')}. Cookies without HttpOnly are readable by JavaScript (chainable with XSS); cookies without Secure can leak over plaintext connections; cookies without SameSite are more exposed to CSRF-style cross-site sending.`,
        impact: 'Session theft if combined with XSS; weaker CSRF protection.',
        remediation: `Set the cookie with ${issues.map((i) => (i === 'SameSite' ? 'SameSite=Lax' : i)).join(', ')}.`,
        confidence: 'confirmed',
        verified: true,
        evidence: [{ label: 'Set-Cookie', content: raw }],
        tags: ['cookies', 'httponly'].concat(issues.map((i) => i.toLowerCase())),
      });
    }
  },
};

export const methodsModule: CheckModule = {
  id: 'methods',
  name: 'HTTP Methods & TRACE',
  description: 'Probes OPTIONS Allow list and whether TRACE is enabled.',
  run: async (ctx) => {
    const opt = await ctx.http.request(ctx.targetUrl, { method: 'OPTIONS', headers: { Origin: 'https://evil.bugmantri.test' } });
    const allow = (opt.headers['allow'] || '').toUpperCase();
    if (allow) {
      ctx.log('info', `OPTIONS Allow: ${allow}`);
      const risky = allow.split(',').map((s) => s.trim()).filter((m) => ['PUT', 'DELETE', 'PATCH', 'TRACE'].includes(m));
      if (risky.length) {
        await ctx.addFinding({
          title: `HTTP methods advertised by OPTIONS include ${risky.join(', ')}`,
          severity: 'info',
          cvss: 0,
          category: 'methods',
          technique: 'methods',
          asset: ctx.targetUrl,
          url: ctx.targetUrl,
          description: `The OPTIONS response Allow header lists: ${allow}. Risky methods should be confirmed against authorization in the application.`,
          impact: 'Information disclosure about the API surface.',
          remediation: 'Restrict allowed methods at the reverse proxy where not needed.',
          confidence: 'confirmed',
          verified: true,
          evidence: [
            { label: 'Response', content: opt.rawHeaders.slice(0, 1200) },
            { label: 'Curl command', content: opt.cmd },
          ],
          tags: ['methods'],
        });
      }
    }
    const trace = await ctx.http.request(ctx.targetUrl, { method: 'TRACE' });
    if (trace.status === 200 && (trace.body.includes('TRACE /') || trace.body.includes('TRACE'))) {
      await ctx.addFinding({
        title: 'TRACE method enabled (Cross-Site Tracing risk)',
        severity: 'low',
        cvss: 3.1,
        category: 'methods',
        technique: 'methods',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: 'The server answers TRACE requests and echoes the request line, which historically enables Cross-Site Tracing (XST) to read protected headers and cookies.',
        impact: 'Under some browser/plugin conditions, attackers can read HttpOnly cookies or auth headers.',
        remediation: 'Disable the TRACE method on the web server (Apache: TraceEnable off; nginx: limit methods).',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'TRACE response', content: trace.rawHeaders.slice(0, 800) + '\n\n' + trace.body.slice(0, 600) },
          { label: 'Curl command', content: trace.cmd },
        ],
        tags: ['methods', 'trace'],
      });
    }
  },
};

export const corsModule: CheckModule = {
  id: 'cors',
  name: 'CORS Misconfiguration',
  description: 'Tests arbitrary Origin reflection, null-Origin trust and credentialed CORS.',
  run: async (ctx) => {
    const evil = 'https://evil.bugmantri.test';
    const reflected = await ctx.http.request(ctx.targetUrl, { headers: { Origin: evil, Accept: '*/*' } });
    const nullOrigin = await ctx.http.request(ctx.targetUrl, { headers: { Origin: 'null', Accept: '*/*' } });
    if (reflected.status === 0) return;

    const acao = (reflected.headers['access-control-allow-origin'] || '').trim();
    const acac = (reflected.headers['access-control-allow-credentials'] || '').trim().toLowerCase();
    const credentials = acac === 'true';

    const isReflected = acao === evil || acao === '*';
    const reflectsArbitrary = acao === evil;
    const trustsNull = (nullOrigin.headers['access-control-allow-origin'] || '').trim().toLowerCase() === 'null';
    const nullCreds = (nullOrigin.headers['access-control-allow-credentials'] || '').trim().toLowerCase() === 'true';

    if (reflectsArbitrary && credentials) {
      await ctx.addFinding({
        title: 'CORS reflects any Origin with credentials (arbitrary-origin data theft)',
        severity: 'high',
        cvss: 8.1,
        cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:N/A:N',
        category: 'cors',
        technique: 'cors',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description:
          'The server echoes the request Origin into Access-Control-Allow-Origin and sets Access-Control-Allow-Credentials: true. Any website can make credentialed cross-origin requests and read the authenticated response — all user data reachable by the victim\'s browser can be stolen.',
        impact: 'Any malicious site the victim visits can read authenticated API responses (account data, tokens, PII).',
        remediation:
          'Use a strict allow-list of trusted origins instead of reflecting Origin. Never combine a reflected/wildcard origin with Access-Control-Allow-Credentials: true.',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'Request (Origin: evil)', content: reflected.cmd },
          { label: 'Response headers', content: reflected.rawHeaders.slice(0, 1500) },
        ],
        tags: ['cors', 'high-impact', 'credentials'],
      });
    } else if (reflectsArbitrary) {
      await ctx.addFinding({
        title: 'CORS reflects arbitrary Origin (Access-Control-Allow-Origin echoed)',
        severity: 'medium',
        cvss: 5.3,
        category: 'cors',
        technique: 'cors',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: 'The server reflects any Origin into Access-Control-Allow-Origin. Without credentials the impact is limited, but any public data is readable cross-origin and it becomes critical if credentials are enabled later.',
        impact: 'Cross-origin read access from any attacker website.',
        remediation: 'Use an allow-list of trusted origins for Access-Control-Allow-Origin.',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'Request (Origin: evil)', content: reflected.cmd },
          { label: 'Response headers', content: reflected.rawHeaders.slice(0, 1200) },
        ],
        tags: ['cors'],
      });
    } else if (isReflected && acao === '*') {
      await ctx.addFinding({
        title: 'Wildcard CORS policy (Access-Control-Allow-Origin: *)',
        severity: credentials ? 'low' : 'info',
        cvss: 2.0,
        category: 'cors',
        technique: 'cors',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: 'The server returns Access-Control-Allow-Origin: * which allows any website to read unauthenticated responses.',
        impact: 'Low — public data is readable from any origin.',
        remediation: 'Restrict Access-Control-Allow-Origin to trusted origins.',
        confidence: 'confirmed',
        verified: true,
        evidence: [{ label: 'Response headers', content: reflected.rawHeaders.slice(0, 1000) }],
        tags: ['cors', 'wildcard'],
      });
    }

    if (trustsNull) {
      await ctx.addFinding({
        title: `CORS trusts the "null" Origin${nullCreds ? ' with credentials' : ''}`,
        severity: nullCreds ? 'high' : 'medium',
        cvss: nullCreds ? 7.5 : 5.3,
        category: 'cors',
        technique: 'cors',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: 'Access-Control-Allow-Origin echoes "null". Sandboxed iframes and data: URLs send Origin: null, so an attacker can host a sandboxed page that reads responses — with credentials if enabled.',
        impact: 'Cross-origin read of authenticated responses via sandboxed attacker pages.',
        remediation: 'Do not allowlist "null" as an origin; use explicit https origins.',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'Request (Origin: null)', content: nullOrigin.cmd },
          { label: 'Response headers', content: nullOrigin.rawHeaders.slice(0, 1200) },
        ],
        tags: ['cors', 'null-origin'],
      });
    }
  },
};
