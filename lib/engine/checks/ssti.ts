import type { CheckContext, CheckModule, DiscoveredParam } from '../context';
import { snippetAround } from '../context';

// Safe arithmetic probes: a server-side template engine evaluates the expression and returns the product.
const EXPR = '77331*7';
const RESULT = String(77331 * 7);

const PAYLOADS: { engine: string; payload: string }[] = [
  { engine: 'Jinja2 / Twig ({{ }})', payload: `{{${EXPR}}}` },
  { engine: 'Mako / FreeMarker / Spring EL (${ })', payload: `\${${EXPR}}` },
  { engine: 'ERB / EJS (<%= %>)', payload: `<%= ${EXPR} %>` },
  { engine: 'Smarty ({ })', payload: `{${EXPR}}` },
  { engine: 'Thymeleaf / OGNL (*{ })', payload: `*{${EXPR}}` },
];

function withParam(param: DiscoveredParam, value: string): string | null {
  try {
    const u = new URL(param.url);
    u.searchParams.set(param.name, value);
    return u.toString();
  } catch {
    return null;
  }
}

export const sstiModule: CheckModule = {
  id: 'ssti',
  name: 'Server-Side Template Injection (SSTI)',
  description: 'Sends harmless template arithmetic to parameters and detects server-side evaluation ({{7*7}} → 49).',
  run: async (ctx) => {
    const params: DiscoveredParam[] = [];
    for (const p of ctx.discovered.params.values()) {
      if (params.length >= 6) break;
      if (p.source === 'query' || p.method === 'GET' || p.method === 'POST') params.push(p);
    }
    if (params.length === 0) {
      for (const name of ['q', 'search', 'name', 'page', 'template', 'view']) {
        params.push({ url: ctx.origin + '/', name, method: 'GET', source: 'query' });
      }
    }

    let tested = 0;
    const baselines = new Map<string, string | null>();
    for (const param of params) {
      if (ctx.signal.aborted || tested >= 60) break;
      const key = param.url;
      if (!baselines.has(key)) {
        const base = await ctx.http.request(param.url, {});
        baselines.set(key, base.status ? base.body : null);
      }
      const baseline = baselines.get(key) || '';
      for (const probe of PAYLOADS.slice(0, 4)) {
        if (ctx.signal.aborted || tested >= 60) break;
        const url = withParam(param, probe.payload);
        if (!url) continue;
        tested++;
        let res;
        if (param.method === 'POST' && param.source === 'form') {
          const body = `${encodeURIComponent(param.name)}=${encodeURIComponent(probe.payload)}`;
          res = await ctx.http.request(param.url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        } else {
          res = await ctx.http.request(url, {});
        }
        if (!res.status || res.status >= 500) continue;
        if (baseline.includes(RESULT)) continue;
        const evaluated = res.body.includes(RESULT) && !res.body.includes(probe.payload);
        if (!evaluated) continue;
        const finalUrl = param.method === 'POST' ? param.url : url;
        await ctx.addFinding({
          title: `Server-Side Template Injection (SSTI) in parameter "${param.name}" — template expression evaluated`,
          severity: 'high',
          cvss: 8.8,
          cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H',
          category: 'ssti',
          technique: 'ssti',
          asset: ctx.targetUrl,
          url: finalUrl,
          description: `Injecting the arithmetic template expression "${probe.payload}" into "${param.name}" returned the server-evaluated product ${RESULT} (${EXPR}) in the response. The input is processed by a server-side template engine (${probe.engine}) instead of being rendered literally — the classic entry point to SSTI → remote code execution.`,
          impact:
            'Attackers control template expressions evaluated on the server. Depending on the engine this commonly escalates to arbitrary file read, secrets/SSTI context disclosure and full remote code execution (e.g. Jinja2/Twig gadget chains, FreeMarker Execute, Spring SpEL Runtime.exec).',
          remediation:
            'Do not concatenate user input into templates — pass it as template data/context. Use logic-less templates where possible, sandbox the template engine, disable dangerous built-ins/filters, and never expose raw template rendering to unauthenticated input.',
          confidence: 'high',
          verified: true,
          evidence: [
            { label: 'Curl command (reproduce)', content: res.cmd },
            { label: 'Evaluated expression in response', content: snippetAround(res.body, RESULT, 280) },
          ],
          tags: ['ssti', 'template-injection', 'rce', param.name],
        });
        await ctx.addAsset({ url: finalUrl, type: 'url', statusCode: res.status, attributes: { ssti: param.name, engine: probe.engine } });
        break;
      }
    }
    if (tested > 0) ctx.log('info', `SSTI: tested ${tested} template payload(s) across ${params.length} parameter(s)`);
  },
};
