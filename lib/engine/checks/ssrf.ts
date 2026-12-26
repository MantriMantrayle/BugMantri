import type { CheckContext, CheckModule, DiscoveredParam } from '../context';
import { snippetAround } from '../context';
import { truncate } from '../../helpers';

const URL_PARAM_RE =
  /^(url|uri|link|src|source|dest|destination|target|image|img|avatar|feed|webhook|callback|callbackurl|proxy|fetch|load|host|domain|endpoint|site|page|path|file|resource|remote|service)$/i;

const SSRF_PAYLOAD = 'http://169.254.169.254/latest/meta-data/';
const METADATA_SIG = /(ami-id|instance-id|iam\/security-credentials|placement\/availability-zone|meta-data\/|security-credentials\/|reservation-id)/i;

async function probe(ctx: CheckContext, param: DiscoveredParam): Promise<{ url: string; cmd: string; body: string; signature: string } | null> {
  let target: URL;
  try {
    target = new URL(param.url);
    target.searchParams.set(param.name, SSRF_PAYLOAD);
  } catch {
    return null;
  }
  const res = await ctx.capture(target.toString(), {});
  if (res.status === 0 || !res.body) return null;
  const m = res.body.match(METADATA_SIG);
  if (!m) return null;
  return { url: target.toString(), cmd: res.cmd, body: res.body, signature: m[1] };
}

export const ssrfModule: CheckModule = {
  id: 'ssrf',
  name: 'Server-Side Request Forgery (SSRF)',
  description: 'Points URL-like parameters at the cloud metadata address and checks whether the server fetched it.',
  run: async (ctx) => {
    const candidates: DiscoveredParam[] = [];
    for (const p of ctx.discovered.params.values()) {
      if (p.method === 'GET' && URL_PARAM_RE.test(p.name) && candidates.length < 6) candidates.push(p);
    }
    if (candidates.length === 0) {
      // No URL-like parameter discovered: try a small set of common names on the target root
      for (const name of ['url', 'uri', 'link', 'src']) {
        candidates.push({ url: ctx.origin + '/', name, method: 'GET', source: 'query' });
      }
    }

    let tested = 0;
    for (const param of candidates) {
      if (ctx.signal.aborted || tested >= 6) break;
      tested++;
      const hit = await probe(ctx, param);
      if (!hit) continue;
      await ctx.addFinding({
        title: `SSRF — parameter "${param.name}" fetches attacker-supplied URLs (cloud metadata reachable)`,
        severity: 'high',
        cvss: 8.2,
        cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:N/A:N',
        category: 'ssrf',
        technique: 'ssrf',
        asset: ctx.targetUrl,
        url: hit.url,
        description: `Setting "${param.name}" to the AWS instance-metadata URL (${SSRF_PAYLOAD}) made the server perform the request itself and return metadata content ("${hit.signature}"). The application fetches arbitrary attacker-supplied URLs server-side.`,
        impact:
          'Attackers can reach internal services and cloud instance metadata (IAM credentials on AWS, service account tokens on GCP) — often leading to full cloud account takeover. Can also port-scan internal networks.',
        remediation:
          'Validate URL scheme and destination against an allow-list, resolve DNS and block private/link-local ranges (127.0.0.0/8, 10/8, 172.16/12, 192.168/16, 169.254/16), disable redirects, and require IMDSv2 on AWS.',
        confidence: 'confirmed',
        verified: true,
        impactDemonstrated: true,
        evidence: [
          { label: 'Curl command (reproduce)', content: hit.cmd },
          { label: 'Metadata leaked in response', content: snippetAround(hit.body, hit.signature, 260) },
        ],
        tags: ['ssrf', 'cloud-metadata', param.name],
      });
      await ctx.addAsset({ url: hit.url, type: 'url', statusCode: 200, attributes: { ssrf: param.name } });
    }

    if (tested > 0) ctx.log('info', `SSRF: tested ${tested} URL-like parameter(s) against ${truncate(SSRF_PAYLOAD, 50)}`);
  },
};
