import { NextRequest } from 'next/server';
import { guard } from '@/lib/api';
import { toolReport } from '@/lib/engine/exec';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const tools = await toolReport([
    'curl',
    'python3',
    'openssl',
    'git',
    'node',
    'nuclei',
    'subfinder',
    'httpx',
    'katana',
    'dnsx',
    'naabu',
    'nmap',
    'dalfox',
    'sqlmap',
    'ffuf',
    'amass',
    'jadx',
    'apktool',
    'frida',
    'mobsf',
    'semgrep',
    'gitleaks',
    'trivy',
    'slither',
    'forge',
    'docker',
    'prowler',
    'burpsuite',
    'aderyn',
  ]);
  return Response.json({ tools });
}
