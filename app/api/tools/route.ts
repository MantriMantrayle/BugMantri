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
    'nuclei',
    'subfinder',
    'httpx',
    'katana',
    'nmap',
    'dalfox',
    'sqlmap',
    'git',
  ]);
  return Response.json({ tools });
}
