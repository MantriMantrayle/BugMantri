import { NextRequest } from 'next/server';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { execCmd } from '@/lib/engine/exec';
import { nowIso, uid } from '@/lib/helpers';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface Rule {
  id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  regex: RegExp;
  description: string;
  remediation: string;
}

const RULES: Rule[] = [
  {
    id: 'aws-key',
    title: 'AWS access key ID in source',
    severity: 'high',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
    description: 'A hardcoded AWS access key ID was found in the repository.',
    remediation: 'Move credentials to environment variables / a secrets manager and rotate the key.',
  },
  {
    id: 'private-key',
    title: 'Private key committed to repository',
    severity: 'high',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
    description: 'A private key block is present in source control.',
    remediation: 'Remove the key from the repo, rotate it, and load it from a secret store at runtime.',
  },
  {
    id: 'openai-key',
    title: 'API secret token (sk-…) in source',
    severity: 'high',
    regex: /\bsk-[A-Za-z0-9_-]{20,}\b/,
    description: 'An API secret key (sk-…) is hardcoded in the codebase.',
    remediation: 'Load the key from an environment variable and rotate the exposed one.',
  },
  {
    id: 'github-token',
    title: 'Hardcoded GitHub token',
    severity: 'high',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/,
    description: 'A GitHub personal access token is committed in source.',
    remediation: 'Revoke the token and inject it from CI secrets.',
  },
  {
    id: 'slack-token',
    title: 'Hardcoded Slack token',
    severity: 'high',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    description: 'A Slack token is present in source.',
    remediation: 'Revoke and store in a secret manager.',
  },
  {
    id: 'hardcoded-secret',
    title: 'Possible hardcoded secret/password',
    severity: 'medium',
    regex: /(?:secret|api[_-]?key|password|passwd|access[_-]?token)\s*[:=]\s*['"`][^'"`\s]{8,}['"`]/i,
    description: 'A password/secret/token-like variable is assigned a literal string in code.',
    remediation: 'Read secrets from environment variables and rotate the exposed value. Ignore if it is a placeholder.',
  },
  {
    id: 'innerhtml',
    title: 'Potential DOM XSS sink (innerHTML / dangerouslySetInnerHTML)',
    severity: 'medium',
    regex: /(?:dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\()/,
    description: 'HTML is written from JavaScript. If any of the data is user-controlled, it enables DOM XSS.',
    remediation: 'Sanitise with DOMPurify, or render text content instead of raw HTML.',
  },
  {
    id: 'eval',
    title: 'Use of eval()',
    severity: 'medium',
    regex: /\beval\s*\(/,
    description: 'eval() executes dynamic code and is a classic injection sink.',
    remediation: 'Replace eval with JSON.parse or explicit logic.',
  },
  {
    id: 'sql-concat',
    title: 'Possible SQL query built by concatenation',
    severity: 'medium',
    regex: /(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)[^;\n]*(?:\+\s*\w|\$\{|\{[a-z_]+\})/i,
    description: 'A SQL statement appears to be assembled with string concatenation or template interpolation — a SQL injection risk if input is user-controlled.',
    remediation: 'Use parameterised queries / prepared statements.',
  },
  {
    id: 'tls-verify-off',
    title: 'TLS certificate verification disabled',
    severity: 'medium',
    regex: /(?:rejectUnauthorized\s*:\s*false|verify\s*=\s*False|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0))/i,
    description: 'Certificate verification is turned off, allowing man-in-the-middle attacks.',
    remediation: 'Enable certificate verification and configure a proper CA bundle.',
  },
  {
    id: 'debug-true',
    title: 'Debug mode enabled in code',
    severity: 'low',
    regex: /\b(?:DEBUG|debug)\s*=\s*(?:True|true)\b/,
    description: 'Debug mode is enabled; in web frameworks this often exposes stack traces and configuration.',
    remediation: 'Gate debug mode behind an environment variable disabled in production.',
  },
];

const CODE_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|py|php|rb|go|java|kt|rs|c|h|cpp|cs|sh|bash|yml|yaml|tf|env|ini|conf|toml|sql|html|vue|svelte)$/i;
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|vendor|coverage|\.next|__pycache__|venv|\.venv)(\/|$)/;
const SKIP_FILE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.min\.(js|css)$|\.map$)/i;

function parseRepoUrl(input: string): { owner: string; repo: string; branch?: string } | null {
  const m = input
    .trim()
    .match(/^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w./-]+))?\/?$/);
  if (!m) return null;
  return { owner: m[1], repo: m[2], branch: m[3] };
}

function walk(dir: string, base: string, out: string[]) {
  if (out.length >= 450) return;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= 450) return;
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (e.isDirectory()) {
      if (SKIP_DIR.test(rel)) continue;
      walk(full, base, out);
    } else if (e.isFile()) {
      if (SKIP_DIR.test(rel) || SKIP_FILE.test(e.name)) continue;
      if (!CODE_EXT.test(e.name) && e.name !== '.env') continue;
      out.push(full);
    }
  }
}

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const reviews = (await store.all<{ id: string; createdAt: string; userId?: string }>('codereviews')).filter((r) => userOwns(g.user.id, r));
  reviews.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return Response.json({ reviews: reviews.slice(0, 30) });
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const body = await readJson<{ repoUrl?: string; branch?: string }>(req);
  const parsed = parseRepoUrl(body.repoUrl || '');
  if (!parsed) {
    return Response.json({ error: 'Enter a public GitHub repository URL, e.g. https://github.com/owner/repo' }, { status: 400 });
  }
  const branch = (body.branch || parsed.branch || '').trim();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-review-'));
  const tgz = path.join(tmp, 'repo.tar.gz');

  try {
    let downloaded = false;
    const branches = branch ? [branch] : ['main', 'master'];
    let usedBranch = branches[0];
    for (const b of branches) {
      const url = `https://codeload.github.com/${parsed.owner}/${parsed.repo}/tar.gz/refs/heads/${encodeURIComponent(b)}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 30 * 1024 * 1024) throw new Error('Repository archive is larger than 30 MB');
        fs.writeFileSync(tgz, buf);
        usedBranch = b;
        downloaded = true;
        break;
      } catch (err) {
        if (err instanceof Error && /larger than/.test(err.message)) throw err;
      }
    }
    if (!downloaded) {
      return Response.json(
        { error: `Could not download ${parsed.owner}/${parsed.repo}. It must be a public repository (tried branch: ${branches.join(', ')}).` },
        { status: 400 }
      );
    }

    const extractDir = path.join(tmp, 'src');
    fs.mkdirSync(extractDir, { recursive: true });
    const tar = await execCmd('tar', ['-xzf', tgz, '-C', extractDir], { timeoutMs: 30_000 });
    if (tar.code !== 0) {
      return Response.json({ error: 'Could not unpack the repository archive' }, { status: 500 });
    }

    const files: string[] = [];
    walk(extractDir, extractDir, files);

    let bytes = 0;
    const findings: {
      id: string;
      rule: string;
      title: string;
      severity: string;
      file: string;
      line: number;
      snippet: string;
      description: string;
      remediation: string;
    }[] = [];
    const seen = new Set<string>();

    for (const f of files) {
      if (findings.length >= 60) break;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(f);
      } catch {
        continue;
      }
      if (stat.size > 220_000) continue;
      let content: string;
      try {
        content = fs.readFileSync(f, 'utf8');
        bytes += content.length;
      } catch {
        continue;
      }
      const rel = path.relative(extractDir, f).replace(/^[^/]+\//, ''); // strip top-level archive folder
      const lines = content.split(/\r?\n/);
      const maxLines = Math.min(lines.length, 5000);
      for (let i = 0; i < maxLines; i++) {
        const line = lines[i];
        if (line.length > 600) continue;
        for (const rule of RULES) {
          rule.regex.lastIndex = 0;
          if (!rule.regex.test(line)) continue;
          if (rule.id === 'hardcoded-secret' && /(process\.env|os\.environ|import\.meta\.env|YOUR_|placeholder|example|changeme|xxxx|your[_-])/i.test(line)) {
            continue;
          }
          if (rule.id === 'eval' && /(\.test\(|\.exec\()/.test(line) && !/\beval\s*\(/.test(line)) continue;
          const key = `${rule.id}:${rel}:${i + 1}`;
          if (seen.has(key)) continue;
          seen.add(key);
          findings.push({
            id: uid(),
            rule: rule.id,
            title: rule.title,
            severity: rule.severity,
            file: rel,
            line: i + 1,
            snippet: line.trim().slice(0, 240),
            description: rule.description,
            remediation: rule.remediation,
          });
          break;
        }
        if (findings.length >= 60) break;
      }
    }

    const review = {
      id: uid(),
      userId: g.user.id,
      repoUrl: `https://github.com/${parsed.owner}/${parsed.repo}`,
      branch: usedBranch,
      createdAt: nowIso(),
      filesScanned: files.length,
      bytes,
      findings,
      status: 'completed',
    };
    await store.insert('codereviews', review);
    return Response.json({ review }, { status: 201 });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Code review failed' }, { status: 500 });
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
