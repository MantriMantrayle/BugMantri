import { NextRequest } from 'next/server';
import { guard } from '@/lib/api';
import { toolReport } from '@/lib/engine/exec';
import { TOOL_BINS, TOOL_CATALOG, TOOL_CATEGORIES } from '@/lib/toolCatalog';

export const dynamic = 'force-dynamic';

// Compact server toolchain list kept for the Settings page badges.
const LEGACY_TOOLS = [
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
];

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const report = await toolReport([...TOOL_BINS, ...LEGACY_TOOLS]);
  const catalog = TOOL_CATALOG.map((t) => ({
    ...t,
    installed: t.bin ? Boolean(report[t.bin]) : false,
  }));
  const serverTools = catalog.filter((t) => t.bin);
  const installed = serverTools.filter((t) => t.installed);
  return Response.json({
    tools: report,
    catalog,
    categories: TOOL_CATEGORIES,
    totals: {
      catalog: catalog.length,
      serverTools: serverTools.length,
      installed: installed.length,
      missing: serverTools.length - installed.length,
    },
  });
}
