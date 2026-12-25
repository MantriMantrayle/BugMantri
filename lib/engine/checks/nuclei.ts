import type { CheckContext, CheckModule } from '../context';
import fs from 'node:fs';
import os from 'node:os';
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

// Keep one nuclei process at a time in this server process: on small instances (Render free = 512 MB)
// two concurrent template scans could exhaust memory.
declare global {
  // eslint-disable-next-line no-var
  var __bmNucleiLock: Promise<void> | undefined;
}

async function withNucleiLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalThis.__bmNucleiLock || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.__bmNucleiLock = prev.then(() => gate);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function findTemplatesRoot(): string | null {
  const candidates = [
    process.env.NUCLEI_TEMPLATES,
    path.join(os.homedir(), 'nuclei-templates'),
    '/root/nuclei-templates',
    '/root/.local/nuclei-templates',
    path.join(process.cwd(), 'nuclei-templates'),
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, 'http')) || fs.existsSync(path.join(c, 'ssl')) || fs.existsSync(path.join(c, 'dns'))) return c;
    } catch {
      /* ignore */
    }
  }
  // Last resort: shallow search under /root and /opt for a nuclei-templates directory.
  for (const base of ['/root', '/opt', os.homedir()]) {
    try {
      for (const name of fs.readdirSync(base)) {
        if (!/nuclei.?templates/i.test(name)) continue;
        const full = path.join(base, name);
        if (fs.existsSync(path.join(full, 'http'))) return full;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

const TEMPLATE_KEYWORDS =
  /(\.env|env-|git|swagger|openapi|actuator|jolokia|graphql|debug|backup|config|exposure|exposed|springboot|tomcat|jenkins|kubernetes|docker|redis|mongodb|elasticsearch|phpinfo|phpunit|laravel|drupal|wordpress|jira|confluence|admin|default-login|default-credential|takeover|cors|csp|security-headers|ssl|tls|phpmyadmin|information|disclosure|directory|source|cve-202[3-6])/i;

// Curate a small template set from the installed nuclei-templates tree. Loading the full community
// template set needs far more memory than a 512 MB instance has, so we copy a bounded high-value subset.
function buildLightTemplates(root: string): { dir: string; count: number } {
  const dest = path.join(os.tmpdir(), 'bm-nuclei-light');
  try {
    const marker = path.join(dest, '.built');
    if (fs.existsSync(marker)) {
      const yamlCount = countYaml(dest);
      if (yamlCount > 0) return { dir: dest, count: yamlCount };
    }
  } catch {
    /* rebuild */
  }
  try {
    fs.rmSync(dest, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  fs.mkdirSync(dest, { recursive: true });

  const found: { from: string; rel: string; score: number }[] = [];
  let visited = 0;
  const walk = (dir: string, relBase: string, depth: number) => {
    if (depth > 8 || visited > 15_000 || found.length > 1200) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      visited++;
      const full = path.join(dir, e.name);
      const rel = relBase ? `${relBase}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (/^(workflows|fuzzing|headless|cloud|code|file|network|helpers|profiles|javascript)$/i.test(e.name)) continue;
        walk(full, rel, depth + 1);
      } else if (/\.ya?ml$/i.test(e.name)) {
        const hay = rel.toLowerCase();
        if (!TEMPLATE_KEYWORDS.test(hay)) continue;
        let score = 1;
        if (/cve-202[4-6]/i.test(hay)) score += 4;
        if (/\.env|git|swagger|openapi|actuator|exposure|takeover|default-login|cors|security-headers|springboot|graphql/i.test(hay)) score += 3;
        if (/\/exposures\/|exposed-panels|misconfiguration/i.test(hay)) score += 1;
        found.push({ from: full, rel, score });
      }
    }
  };
  walk(root, '', 0);
  found.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel));
  const picked = found.slice(0, 110);
  for (const item of picked) {
    try {
      const out = path.join(dest, item.rel);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(item.from, out);
    } catch {
      /* ignore individual copy failure */
    }
  }
  try {
    fs.writeFileSync(path.join(dest, '.built'), String(Date.now()));
  } catch {
    /* ignore */
  }
  return { dir: dest, count: countYaml(dest) };
}

function countYaml(dir: string): number {
  let n = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 8) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
      else if (/\.ya?ml$/i.test(e.name)) n++;
    }
  };
  walk(dir, 0);
  return n;
}

export const nucleiModule: CheckModule = {
  id: 'nuclei',
  name: 'Nuclei Template Scan',
  description: 'Runs a curated, memory-bounded set of ProjectDiscovery Nuclei templates (CVEs, exposures, misconfigurations) when nuclei is installed.',
  run: async (ctx) => {
    if (!(await hasTool('nuclei'))) {
      ctx.log('info', 'Nuclei binary not found on this server — skipping optional template scan. Install with scripts/install-tools.sh on the host to enable it.');
      return;
    }
    const root = findTemplatesRoot();
    if (!root) {
      ctx.log('info', 'Nuclei templates are not installed on this server — skipping template scan (run nuclei -update-templates on the host to enable it).');
      return;
    }
    const light = buildLightTemplates(root);
    if (light.count === 0) {
      ctx.log('info', 'Nuclei: no matching templates found in the local template set — skipping.');
      return;
    }
    ctx.log('info', `Nuclei: using memory-bounded template set (${light.count} templates from ${root})`);

    // Prefer the bundled binary in ./bin when present (install-tools.sh target)
    const bundled = path.join(process.cwd(), 'bin', 'nuclei');
    const nucleiBin = fs.existsSync(bundled) ? bundled : 'nuclei';

    const args = [
      '-u',
      ctx.targetUrl,
      '-jsonl',
      '-silent',
      '-t',
      light.dir,
      '-severity',
      'critical,high',
      '-etags',
      'dos,fuzz,intrusive',
      '-timeout',
      '5',
      '-retries',
      '1',
      '-rl',
      '8',
      '-c',
      '5',
      '-bs',
      '5',
      '-ni',
      '-duc',
      '-no-color',
    ];

    const res = await withNucleiLock(async () => {
      if (ctx.signal.aborted) return null;
      ctx.log('cmd', `nuclei ${args.map((a) => (a.includes(' ') ? `'${a}'` : a)).join(' ')}`);
      const useNice = await hasTool('nice');
      const env: NodeJS.ProcessEnv = { ...process.env, GOMEMLIMIT: '160MiB', GOGC: '50' };
      return useNice
        ? execCmd('nice', ['-n', '10', nucleiBin, ...args], { timeoutMs: 75_000, signal: ctx.signal, env })
        : execCmd(nucleiBin, args, { timeoutMs: 75_000, signal: ctx.signal, env });
    });
    if (!res) return;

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
