import type { CheckModule } from '../context';
import { snippetAround } from '../context';

const SOURCES: { label: string; re: RegExp }[] = [
  { label: 'location.search', re: /location\.search|location\.href|document\.location|URLSearchParams/ },
  { label: 'location.hash', re: /location\.hash/ },
  { label: 'window.name', re: /window\.name/ },
  { label: 'document.referrer', re: /document\.referrer/ },
];

const SINKS: { label: string; re: RegExp }[] = [
  { label: 'innerHTML', re: /\.innerHTML\s*(?:\+?=)/ },
  { label: 'outerHTML', re: /\.outerHTML\s*(?:\+?=)/ },
  { label: 'document.write', re: /document\.write(?:ln)?\s*\(/ },
  { label: 'insertAdjacentHTML', re: /insertAdjacentHTML\s*\(/ },
  { label: 'eval', re: /\beval\s*\(/ },
  { label: 'jQuery .html() / .append()', re: /\$\([^)]{0,120}\)\.(?:html|append|prepend)\s*\(|\.html\s*\(/ },
  { label: 'postMessage handler', re: /addEventListener\s*\(\s*['"]message['"]|onmessage\s*=/ },
];

export const domxssModule: CheckModule = {
  id: 'domxss',
  name: 'DOM-based XSS (client-side sinks)',
  description: 'Analyses inline and same-origin JavaScript for URL-controlled sources flowing into dangerous DOM sinks.',
  run: async (ctx) => {
    // Analyse the target page plus a few discovered in-scope HTML pages for inline/external DOM sinks.
    const pageUrls: string[] = [ctx.targetUrl];
    const discoveredPages = [...ctx.discovered.urls]
      .filter((u) => !/\.(js|css|png|jpg|jpeg|gif|svg|ico|json|xml|txt|pdf|zip|woff2?)(\?|$)/i.test(u))
      .sort((a, b) => (a.includes('?') ? 1 : 0) - (b.includes('?') ? 1 : 0));
    for (const u of discoveredPages) {
      if (pageUrls.length >= 12) break;
      if (!pageUrls.includes(u)) pageUrls.push(u);
    }
    const scripts: { where: string; code: string }[] = [];
    for (const pageUrl of pageUrls) {
      if (ctx.signal.aborted || scripts.length >= 16) break;
      const page = await ctx.http.request(pageUrl, { headers: { Accept: 'text/html' } });
      if (!page.status || !page.body) continue;
      for (const m of page.body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        if (scripts.length >= 16) break;
        const attrs = m[1] || '';
        const inline = m[2] || '';
        if (inline.trim().length > 8) scripts.push({ where: `inline script at ${new URL(pageUrl).pathname}`, code: inline });
        const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
        if (srcMatch) {
          try {
            const srcUrl = new URL(srcMatch[1], pageUrl);
            if (srcUrl.hostname === ctx.targetHost && scripts.length < 16) {
              const js = await ctx.http.request(srcUrl.toString(), { headers: { Accept: '*/*' } });
              if (js.status === 200 && js.body) scripts.push({ where: `external script ${srcUrl.pathname}`, code: js.body.slice(0, 250_000) });
            }
          } catch {
            /* ignore */
          }
        }
      }
    }
    for (const u of [...ctx.discovered.urls].filter((x) => /\.js(\?|$)/i.test(x)).slice(0, 4)) {
      if (scripts.some((s) => s.where.includes(new URL(u).pathname))) continue;
      const js = await ctx.http.request(u, { headers: { Accept: '*/*' } });
      if (js.status === 200 && js.body) scripts.push({ where: `external script ${new URL(u).pathname}`, code: js.body.slice(0, 250_000) });
    }

    const reported = new Set<string>();
    let suspects = 0;
    for (const script of scripts) {
      if (ctx.signal.aborted) break;
      for (const src of SOURCES) {
        const sm = script.code.match(src.re);
        if (!sm || sm.index === undefined) continue;
        for (const sink of SINKS) {
          const sinkMatch = sink.re.exec(script.code);
          if (!sinkMatch || sinkMatch.index === undefined) continue;
          // Consider it a plausible data flow only when source and sink appear in the same script (within 8000 chars).
          if (Math.abs(sm.index - sinkMatch.index) > 8000) continue;
          const key = `${script.where}:${src.label}:${sink.label}`;
          if (reported.has(key)) continue;
          reported.add(key);
          suspects++;
          const snippet = snippetAround(script.code, script.code.slice(Math.min(sm.index, sinkMatch.index), Math.min(sm.index, sinkMatch.index) + 80), 360);
          await ctx.addFinding({
            title: `Potential DOM XSS — ${src.label} flows into ${sink.label} in ${script.where.replace(/^external script /, '')}`,
            severity: 'medium',
            cvss: 6.1,
            cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
            category: 'domxss',
            technique: 'domxss',
            asset: ctx.targetUrl,
            url: ctx.targetUrl,
            description: `Static analysis of ${script.where} found URL-controlled input (${src.label}) and the DOM sink ${sink.label} in the same script. If the value reaches the sink without sanitisation, an attacker can execute JavaScript in the site origin via a crafted link (DOM XSS) — no server reflection required.`,
            impact:
              'Client-side script execution via a crafted URL; combined with weak cookie flags or an authenticated session this can escalate to account takeover (one-click ATO). Confirm in a browser with a benign payload such as <img src=x onerror=alert(document.domain)>.',
            remediation:
              'Use textContent / safe DOM APIs instead of innerHTML/document.write for URL-controlled data, sanitise with a maintained library (DOMPurify) where HTML is required, avoid eval() on location input, and deploy a strict CSP.',
            confidence: 'low',
            verified: false,
            evidence: [
              { label: `Script analysed (${script.where})`, content: snippet },
              { label: 'Source / sink detected', content: `source: ${src.label}\nsink: ${sink.label}\nurl: ${ctx.targetUrl}` },
            ],
            tags: ['domxss', 'client-side', 'sink', sink.label],
          });
          if (suspects >= 8) break;
        }
        if (suspects >= 8) break;
      }
      if (suspects >= 8) break;
    }
    ctx.log('info', `DOM XSS: analysed ${scripts.length} script block(s), ${suspects} plausible source→sink flow(s)`);
  },
};
