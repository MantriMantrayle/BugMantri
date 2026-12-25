import dns from 'node:dns/promises';
import type { CheckContext, CheckModule } from '../context';
import { extractTitle, resolveUrl } from '../context';
import { isHostInScope, primaryDomain } from '../../scope';

const BINARY_EXT = /\.(png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|mp4|webm|mp3|pdf|zip|gz|tar|exe|dmg|apk|ipa)$/i;

function detectTech(headers: Record<string, string>, html: string, cookies: string[]): string[] {
  const tech = new Set<string>();
  const server = (headers['server'] || '').toLowerCase();
  const powered = (headers['x-powered-by'] || '').toLowerCase();

  if (server.includes('cloudflare')) tech.add('Cloudflare');
  if (server.includes('nginx')) tech.add('Nginx');
  if (server.includes('apache')) tech.add('Apache');
  if (server.includes('microsoft-iis')) tech.add('IIS');
  if (server.includes('caddy')) tech.add('Caddy');
  if (server.includes('vercel')) tech.add('Vercel');
  if (server.includes('gunicorn')) tech.add('Gunicorn');
  if (powered.includes('express')) tech.add('Express');
  if (powered.includes('next.js')) tech.add('Next.js');
  if (powered.includes('php')) tech.add('PHP');
  if (powered.includes('asp.net')) tech.add('ASP.NET');

  const c = cookies.join(';').toLowerCase();
  if (c.includes('phpsessid')) tech.add('PHP');
  if (c.includes('laravel_session')) tech.add('Laravel');
  if (c.includes('jsessionid')) tech.add('Java');
  if (c.includes('csrftoken')) tech.add('Django');
  if (c.includes('wp-settings')) tech.add('WordPress');
  if (c.includes('connect.sid')) tech.add('Express');
  if (c.includes('next-auth')) tech.add('Next.js');
  if (c.includes('_rails_session')) tech.add('Ruby on Rails');

  const h = html.toLowerCase();
  if (h.includes('wp-content') || h.includes('wp-includes')) tech.add('WordPress');
  if (h.includes('__next_data__') || h.includes('/_next/')) tech.add('Next.js');
  if (h.includes('ng-version')) tech.add('Angular');
  if (h.includes('data-reactroot') || h.includes('react')) tech.add('React');
  if (h.includes('data-v-') || h.includes('vue.js')) tech.add('Vue');
  if (h.includes('jquery')) tech.add('jQuery');
  if (h.includes('swagger-ui') || h.includes('swagger')) tech.add('Swagger/OpenAPI');
  if (h.includes('graphql')) tech.add('GraphQL');
  if (h.includes('drupal')) tech.add('Drupal');
  if (h.includes('joomla')) tech.add('Joomla');
  if (h.includes('csrfmiddlewaretoken')) tech.add('Django');
  if (h.includes('aspnet')) tech.add('ASP.NET');

  return [...tech];
}

function extractLinks(baseUrl: string, html: string): string[] {
  const out = new Set<string>();
  const re = /(?:href|src|action)\s*=\s*["']([^"'<>]+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.size < 200) {
    const abs = resolveUrl(baseUrl, m[1]);
    if (abs) out.add(abs);
  }
  return [...out];
}

function extractForms(baseUrl: string, html: string): { action: string; method: 'GET' | 'POST'; inputs: { name: string; type: string }[] }[] {
  const forms: { action: string; method: 'GET' | 'POST'; inputs: { name: string; type: string }[] }[] = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let fm: RegExpExecArray | null;
  while ((fm = formRe.exec(html)) && forms.length < 15) {
    const attrs = fm[1];
    const inner = fm[2];
    const actionRaw = (attrs.match(/action\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
    const method = /method\s*=\s*["']?post/i.test(attrs) ? 'POST' : 'GET';
    const action = resolveUrl(baseUrl, actionRaw || baseUrl) || baseUrl;
    const inputs: { name: string; type: string }[] = [];
    const inputRe = /<(?:input|textarea|select)\b([^>]*)>/gi;
    let im: RegExpExecArray | null;
    while ((im = inputRe.exec(inner)) && inputs.length < 30) {
      const name = (im[1].match(/name\s*=\s*["']([^"']+)["']/i) || [])[1];
      const type = ((im[1].match(/type\s*=\s*["']([^"']+)["']/i) || [])[1] || 'text').toLowerCase();
      if (name) inputs.push({ name, type });
    }
    forms.push({ action, method, inputs });
  }
  return forms;
}

function addQueryParams(ctx: CheckContext, url: string) {
  try {
    const u = new URL(url);
    for (const name of u.searchParams.keys()) {
      ctx.registerParam(url, name, 'GET', 'query');
    }
  } catch {
    /* ignore */
  }
}

async function ctLookup(ctx: CheckContext, domain: string) {
  const url = `https://crt.sh/?q=${encodeURIComponent('%25.' + domain)}&output=json`;
  const res = await ctx.http.request(url, { headers: { Accept: 'application/json' }, timeoutSec: 18 });
  if (res.status !== 200 || !res.body.trim().startsWith('[')) {
    ctx.log('info', `CT lookup (crt.sh) returned HTTP ${res.status} — continuing without certificate transparency data`);
    return;
  }
  let rows: { name_value?: string; common_name?: string }[] = [];
  try {
    rows = JSON.parse(res.body);
  } catch {
    return;
  }
  const hosts = new Set<string>();
  for (const row of rows) {
    const names = String(row.name_value || row.common_name || '').split('\n');
    for (const n of names) {
      const host = n.trim().toLowerCase().replace(/^\*\./, '');
      if (!host || host.includes(' ') || host.length > 200) continue;
      if (!host.endsWith(domain)) continue;
      hosts.add(host);
    }
    if (hosts.size > 60) break;
  }
  const inScope = [...hosts].filter((h) => isHostInScope(h, ctx.scope)).slice(0, 12);
  ctx.log('info', `CT lookup found ${hosts.size} hostnames, ${inScope.length} in scope`);
  for (const host of inScope) {
    ctx.discovered.subdomains.add(host);
    await ctx.addAsset({ url: `https://${host}`, type: 'subdomain', host, attributes: { source: 'crt.sh' } });
  }
}

export const reconModule: CheckModule = {
  id: 'recon',
  name: 'Recon & Surface Discovery',
  description: 'Fetch target, fingerprint the stack, discover links, forms, parameters, robots/sitemap and subdomains (CT logs).',
  run: async (ctx) => {
    ctx.log('phase', `Recon started for ${ctx.targetUrl}`);

    // DNS
    if (!/^[\d.]+$/.test(ctx.targetHost) && ctx.targetHost !== 'localhost') {
      try {
        const records = await dns.resolve4(ctx.targetHost).catch(() => []);
        if (records.length) ctx.log('info', `DNS A records for ${ctx.targetHost}: ${records.join(', ')}`);
      } catch {
        /* ignore */
      }
    }

    const res = await ctx.http.request(ctx.targetUrl, { headers: { Accept: 'text/html,application/xhtml+xml' } });
    if (res.status === 0 && !res.error) return;
    if (res.status === 0) {
      ctx.log('error', `Could not reach ${ctx.targetUrl}: ${res.error || 'no response'}`);
      return;
    }

    const title = extractTitle(res.body);
    const tech = detectTech(res.headers, res.body, res.setCookies);
    ctx.discovered.tech.push(...tech);
    ctx.discovered.titles[ctx.targetUrl] = title;
    ctx.discovered.urls.add(ctx.targetUrl);
    for (const c of res.setCookies) ctx.discovered.cookies.add(c.split('=')[0].trim());

    await ctx.addAsset({
      url: ctx.targetUrl,
      host: ctx.targetHost,
      type: 'url',
      statusCode: res.status,
      title,
      tech,
      attributes: { server: res.headers['server'] || '', poweredBy: res.headers['x-powered-by'] || '' },
    });
    addQueryParams(ctx, ctx.targetUrl);

    if (tech.length) {
      ctx.log('info', `Technology fingerprint: ${tech.join(', ')}`);
      await ctx.addFinding({
        title: `Technology stack identified: ${tech.join(', ')}`,
        severity: 'info',
        cvss: 0,
        category: 'recon',
        technique: 'recon',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `Server-side fingerprinting identified: ${tech.join(', ')}. Knowing the stack lets the engine match CVEs and tailor tests.`,
        impact: 'Informational — attack surface context.',
        remediation: 'Remove or minimise version banners (Server, X-Powered-By) on production.',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'Response headers', content: res.rawHeaders.slice(0, 1500) },
          { label: 'HTML marker sample', content: res.body.slice(0, 600) },
        ],
        tags: ['recon', 'fingerprint'],
      });
    }

    // robots.txt & sitemap.xml
    const robots = await ctx.http.request(`${ctx.origin}/robots.txt`, { headers: { Accept: 'text/plain' } });
    if (robots.status === 200 && /disallow|allow/i.test(robots.body)) {
      const paths: string[] = [];
      for (const line of robots.body.split(/\r?\n/)) {
        const m = line.match(/^\s*(?:Disallow|Allow)\s*:\s*(\S+)/i);
        if (m && m[1] !== '/' && m[1].length > 1) paths.push(m[1]);
      }
      ctx.log('info', `robots.txt lists ${paths.length} paths`);
      for (const p of paths.slice(0, 12)) {
        const u = resolveUrl(ctx.origin + '/', p);
        if (u && isHostInScope(new URL(u).hostname, ctx.scope)) ctx.discovered.urls.add(u);
      }
      await ctx.addAsset({ url: `${ctx.origin}/robots.txt`, type: 'endpoint', statusCode: 200, attributes: { paths } });
    }

    const sitemap = await ctx.http.request(`${ctx.origin}/sitemap.xml`, { headers: { Accept: 'application/xml,text/xml' } });
    if (sitemap.status === 200 && sitemap.body.includes('<loc>')) {
      const locs = [...sitemap.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
      ctx.log('info', `sitemap.xml lists ${locs.length} URLs`);
      for (const l of locs.slice(0, 20)) {
        try {
          if (isHostInScope(new URL(l).hostname, ctx.scope)) ctx.discovered.urls.add(l);
        } catch {
          /* ignore */
        }
      }
    }

    // Links & forms from the landing page
    const processPage = async (pageUrl: string) => {
      const pageRes = await ctx.http.request(pageUrl, { headers: { Accept: 'text/html' } });
      if (pageRes.status === 0) return;
      const pTitle = extractTitle(pageRes.body);
      ctx.discovered.titles[pageUrl] = pTitle;
      addQueryParams(ctx, pageUrl);
      await ctx.addAsset({
        url: pageUrl,
        host: new URL(pageUrl).hostname,
        type: 'url',
        statusCode: pageRes.status,
        title: pTitle,
      });
      for (const link of extractLinks(pageUrl, pageRes.body)) {
        try {
          const host = new URL(link).hostname;
          if (!isHostInScope(host, ctx.scope)) continue;
          if (BINARY_EXT.test(new URL(link).pathname)) continue;
          if (ctx.discovered.urls.size < 60) ctx.discovered.urls.add(link);
          // Parameters inside discovered links belong to THAT path (not the page that linked them)
          if (link.includes('?')) addQueryParams(ctx, link);
        } catch {
          /* ignore */
        }
      }
      for (const form of extractForms(pageUrl, pageRes.body)) {
        if (form.inputs.some((i) => i.type === 'password')) ctx.discovered.loginDetected = true;
        ctx.discovered.forms.push({ pageUrl, ...form });
        await ctx.addAsset({
          url: form.action,
          type: 'form',
          attributes: { method: form.method, inputs: form.inputs.map((i) => i.name) },
        });
        if (form.method === 'GET') {
          for (const i of form.inputs) {
            if (i.type === 'hidden' || i.type === 'submit') continue;
            ctx.registerParam(form.action, i.name, 'GET', 'form');
          }
        }
      }
    };
    await processPage(ctx.targetUrl);

    // Crawl one level of same-origin pages (bounded)
    const maxCrawl = Math.min(ctx.audit.options.maxCrawlUrls ?? 10, 10);
    const toVisit = [...ctx.discovered.urls]
      .filter((u) => {
        try {
          return new URL(u).hostname === ctx.targetHost && u !== ctx.targetUrl && !u.includes('?');
        } catch {
          return false;
        }
      })
      .slice(0, maxCrawl);
    for (const u of toVisit) {
      if (ctx.signal.aborted) break;
      await processPage(u);
    }
    ctx.log('info', `Discovered ${ctx.discovered.urls.size} URLs, ${ctx.discovered.params.size} parameters, ${ctx.discovered.forms.length} forms`);

    // Certificate transparency subdomain lookup (free, no API key)
    const domain = primaryDomain(ctx.targetHost);
    if (domain.includes('.') && !/^[\d.]+$/.test(domain) && ctx.targetHost !== 'localhost') {
      const hasWildcard = ctx.scope.inScope.some((p) => p.startsWith('*.'));
      if (hasWildcard || ctx.scope.inScope.length === 0 || ctx.scope.inScope.some((p) => p === ctx.targetHost || ctx.targetHost.endsWith('.' + p))) {
        await ctLookup(ctx, domain);
      }
      // Probe a few live-looking subdomains
      const subs = [...ctx.discovered.subdomains].slice(0, 5);
      for (const s of subs) {
        const probe = await ctx.http.request(`https://${s}`, { method: 'GET', timeoutSec: 10 });
        if (probe.status > 0) {
          ctx.log('info', `Live subdomain: ${s} (HTTP ${probe.status})`);
        }
      }
    }
  },
};
