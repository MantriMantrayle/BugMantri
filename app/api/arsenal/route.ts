import { NextRequest } from 'next/server';
import { guard } from '@/lib/api';
import { toolReport } from '@/lib/engine/exec';
import { knowledgeStats, searchKnowledge } from '@/lib/knowledge';
import { getSettings } from '@/lib/settings';
import { MODULE_LIST } from '@/lib/moduleList';

export const dynamic = 'force-dynamic';

const TOOLS = [
  'curl', 'python3', 'openssl', 'git', 'node',
  'nuclei', 'subfinder', 'httpx', 'katana', 'nmap', 'dalfox', 'sqlmap', 'ffuf', 'amass',
  'jadx', 'apktool', 'frida', 'mobsf',
  'semgrep', 'gitleaks', 'trivy',
  'slither', 'aderyn', 'forge',
  'docker', 'prowler', 'tesseract',
];

const AGENTS = [
  {
    id: 'modules',
    name: 'Deterministic technique modules',
    role: 'Scanner fleet',
    description:
      '14 independent check modules (recon, headers, cookies, methods, CORS, TLS, exposures, XSS, SQLi, redirect, traversal, SSRF, CSRF, nuclei) — each runs its own curl/openssl probes and reports findings separately.',
  },
  {
    id: 'agent',
    name: 'Autonomous exploitation agent',
    role: 'LLM + shell sandbox',
    description:
      'After the modules finish, an AI agent retrieves relevant knowledge, plans next steps, executes its own curl/python3/openssl/dig commands inside a sandboxed allow-list, reads the output and reports verified findings. Every command is in the console.',
  },
  {
    id: 'triage',
    name: 'Triage agent',
    role: 'LLM verifier',
    description:
      'Reviews each high-signal finding against its evidence, returns true-positive / false-positive with a suggested severity, plain-English impact and remediation.',
  },
  {
    id: 'chains',
    name: 'Correlation engine',
    role: 'Graph / chain builder',
    description:
      'Links findings across techniques into chain findings with raised severity (CORS + session, XSS + weak cookie, SQLi + login, secrets + surface, redirect + auth, …) and renders the attack graph.',
  },
  {
    id: 'duplicate',
    name: 'Duplicate hunter',
    role: 'Prior-report search',
    description: 'Checks each finding against earlier audits and public sources to avoid reporting already-known issues.',
  },
  {
    id: 'reporter',
    name: 'Report writer',
    role: 'LLM summariser',
    description: 'Writes the executive summary of the audit, with the most serious findings, overall risk and the most urgent fix.',
  },
  {
    id: 'codereview',
    name: 'White-box code reviewer',
    role: 'Source analyser',
    description: 'Downloads a public GitHub repository server-side, scans for hardcoded secrets and risky sinks (eval, innerHTML, SQL concatenation, TLS verify off, debug mode) with file:line evidence.',
  },
];

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const q = (req.nextUrl.searchParams.get('q') || '').trim();
  const tools = await toolReport(TOOLS);
  const knowledge = knowledgeStats();
  const settings = await getSettings(g.user.id);
  const hits = q ? searchKnowledge(q, 6) : [];

  return Response.json({
    tools,
    knowledge,
    hits,
    query: q,
    agents: AGENTS,
    modules: MODULE_LIST,
    llm: {
      configured: Boolean(settings.llm.apiKey),
      model: settings.llm.model,
      baseUrl: settings.llm.baseUrl,
      agent: settings.agent,
    },
  });
}
