import type { CheckContext, CheckModule } from '../context';
import fs from 'node:fs';
import path from 'node:path';
import { execCmd, hasTool } from '../exec';
import type { Severity } from '../../types';

interface NucleiLine {
  'template-id'?: string;
  'template-path'?: string;
  info?: {
    name?: string;
    severity?: string;
    description?: string;
    remediation?: string;
    tags?: string[] | string;
    reference?: string[] | string;
  };
  'matched-at'?: string;
  host?: string;
  'matched-line'?: string;
  'extracted-results'?: string[];
}

export const nucleiModule: CheckModule = {
  id: 'nuclei',
  name: 'Nuclei Template Scan',
  description: 'Runs the ProjectDiscovery Nuclei community template set (CVEs, misconfigs, exposures) when the binary is installed on the server.',
  run: async (ctx) => {
    if (!(await hasTool('nuclei'))) {
      ctx.log('info', 'Nuclei binary not found on this server — skipping optional template scan. Install with scripts/install-tools.sh on the host to enable it.');
      return;
    }
    // Keep the scan bounded: high-value templates only, capped runtime and lowered CPU priority so the
    // app server stays responsive on small instances (Render free has a fraction of a CPU).
    const args = [
      '-u',
      ctx.targetUrl,
      '-jsonl',
      '-silent',
      '-severity',
      'critical,high',
      '-tags',
      'cve,exposure,exposures,misconfig,misconfiguration,panel,default-login,ssl,tls,takeover,headers',
      '-etags',
      'dos,fuzz,intrusive',
      '-timeout',
      '5',
      '-retries',
      '1',
      '-rl',
      '10',
      '-c',
      '10',
      '-duc',
      '-no-color',
    ];
    ctx.log('cmd', `nuclei ${args.map((a) => (a.includes(' ') ? `'${a}'` : a)).join(' ')}`);
    // Prefer the bundled binary in ./bin when present (install-tools.sh target)
    const bundled = path.join(process.cwd(), 'bin', 'nuclei');
    const nucleiBin = fs.existsSync(bundled) ? bundled : 'nuclei';
    const useNice = await hasTool('nice');
    const res = useNice
      ? await execCmd('nice', ['-n', '10', nucleiBin, ...args], { timeoutMs: 75_000, signal: ctx.signal })
      : await execCmd(nucleiBin, args, { timeoutMs: 75_000, signal: ctx.signal });
    if (res.stderr) ctx.log('out', res.stderr.slice(0, 600));
    const lines = res.stdout.split('\n').filter(Boolean);
    ctx.log(
      'info',
      res.timedOut
        ? `Nuclei stopped at the 75s cap — keeping ${lines.length} partial result line(s)`
        : `Nuclei finished with ${lines.length} result line(s)`
    );
    let count = 0;
    for (const line of lines.slice(0, 40)) {
      let item: NucleiLine;
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }
      const sev = (['critical', 'high', 'medium', 'low', 'info'].includes(String(item.info?.severity))
        ? item.info?.severity
        : 'info') as Severity;
      const name = item.info?.name || item['template-id'] || 'Nuclei finding';
      const matchedAt = item['matched-at'] || item.host || ctx.targetUrl;
      const tags = Array.isArray(item.info?.tags)
        ? item.info!.tags
        : String(item.info?.tags || '')
            .split(',')
            .filter(Boolean);
      await ctx.addFinding({
        title: `[nuclei] ${name}`,
        severity: sev,
        cvss: sev === 'critical' ? 9.0 : sev === 'high' ? 7.5 : sev === 'medium' ? 5.3 : sev === 'low' ? 2.6 : 0,
        category: 'nuclei',
        technique: 'nuclei',
        asset: ctx.targetUrl,
        url: matchedAt,
        description: item.info?.description || `Nuclei template ${item['template-id']} matched at ${matchedAt}.`,
        impact: 'See template description.',
        remediation: item.info?.remediation || 'Follow the template remediation guidance.',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'Nuclei result', content: JSON.stringify(item, null, 2).slice(0, 1500) },
          { label: 'Reproduce', content: `nuclei -u ${matchedAt} -id ${item['template-id'] || 'unknown'}` },
        ],
        tags: ['nuclei', ...tags.map(String)].slice(0, 10),
      });
      count++;
      if (count >= 25) break;
    }
  },
};
