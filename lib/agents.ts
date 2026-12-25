// The multi-agent roster that powers a BugMantri audit (client-safe metadata).
export interface AgentSpec {
  id: string;
  name: string;
  stage: string;
  description: string;
  skills: string[];
  /** Key in Settings.models that can pin a specific model for this agent. */
  modelRole?: string;
}

export const AGENT_ROSTER: AgentSpec[] = [
  {
    id: 'planner',
    name: 'Planner',
    stage: 'Scope & plan',
    description:
      'Parses the bug-bounty scope text (heuristics + LLM), extracts in/out-of-scope hosts, enforces the scope gate and plans the module pipeline.',
    skills: ['scope parsing', 'wildcard matching', 'knowledge retrieval'],
    modelRole: 'scope',
  },
  {
    id: 'recon',
    name: 'Recon Agent',
    stage: 'Surface discovery',
    description:
      'Fingerprints the stack, crawls links/forms/parameters, reads robots.txt and sitemap.xml, and finds subdomains via certificate transparency.',
    skills: ['fingerprinting', 'crawling', 'OSINT', 'crt.sh'],
  },
  {
    id: 'web',
    name: 'Web Auditor',
    stage: 'Configuration checks',
    description:
      'Tests security headers, cookie flags, HTTP methods, CORS origin reflection with credentials, TLS/certificate issues and sensitive file exposures.',
    skills: ['headers', 'cookies', 'CORS', 'TLS', 'exposures', 'GraphQL introspection'],
  },
  {
    id: 'injection',
    name: 'Injection Specialist',
    stage: 'Input testing',
    description:
      'Reflected XSS, quote-based SQL errors, SSTI template arithmetic (→ RCE), DOM XSS sink analysis, open redirects, path traversal and SSRF probes with real curl evidence.',
    skills: ['XSS', 'SQLi', 'SSTI', 'DOM XSS', 'SSRF', 'traversal', 'open redirect'],
  },
  {
    id: 'access',
    name: 'Access-Control Agent',
    stage: 'IDOR & auth',
    description:
      'Registers two real accounts with temporary mail (or signs in with accounts you provide), solves signup CAPTCHAs and proves IDOR when account B reads account A\'s data.',
    skills: ['IDOR', 'temp-mail chain', 'CAPTCHA solving', 'CSRF'],
    modelRole: 'agent',
  },
  {
    id: 'captcha',
    name: 'CAPTCHA Agent',
    stage: 'Bot defences',
    description:
      'Detects image CAPTCHAs, reCAPTCHA, hCaptcha and Cloudflare Turnstile; solves images locally (Pillow + Tesseract voting) or with your 2Captcha-compatible key.',
    skills: ['OCR', 'Turnstile', 'reCAPTCHA', 'hCaptcha'],
  },
  {
    id: 'exploit',
    name: 'Exploit Agent',
    stage: 'Autonomous exploitation',
    description:
      'An LLM tool-loop that plans its own curl/python/openssl commands inside the sandbox, reads the output and reports verified findings.',
    skills: ['curl', 'python3', 'openssl', 'knowledge base', 'finding verification'],
    modelRole: 'agent',
  },
  {
    id: 'chain',
    name: 'Correlation Agent',
    stage: 'Attack chains',
    description:
      'Links findings across techniques into chain findings with raised severity (e.g. CORS + session → account data theft) and builds the attack graph.',
    skills: ['8 chain rules', 'graph', 'severity escalation'],
  },
  {
    id: 'chain-ai',
    name: 'Chain & Escalation Analyst',
    stage: 'Smart intelligence',
    description:
      'Reads every finding — including low and informational signals — and builds multi-step exploitation chains that raise severity (low→medium/high/critical), then proposes rare, high-value next tests (SSTI→RCE, unauth IDOR, DOM XSS→one-click ATO, auth bypass, exposed-secret escalation, GraphQL/JWT/cache chains) tailored to the target.',
    skills: ['exploitation chains', 'severity escalation', 'ATO paths', 'RCE chains', 'next-step intel'],
    modelRole: 'exploit',
  },
  {
    id: 'duplicate',
    name: 'Duplicate Hunter',
    stage: 'Prior-art check',
    description:
      'Compares each finding with earlier audits and searches public sources for previously reported issues.',
    skills: ['local dedupe', 'public search'],
  },
  {
    id: 'triage',
    name: 'Verifier & Triage',
    stage: 'AI validation',
    description:
      'Strictly verifies findings from evidence, suggests severity, writes remediation and the executive summary — using your learned feedback as few-shot guidance.',
    skills: ['evidence verification', 'CVSS', 'remediation', 'learning loop'],
    modelRole: 'triage',
  },
  {
    id: 'report',
    name: 'Report Writer',
    stage: 'Submission-ready report',
    description:
      'Drafts a structured bug-bounty report (summary, findings, evidence, reproduction steps, remediation) — deterministic template by default, AI-authored on demand.',
    skills: ['markdown report', 'evidence blocks', 'impact statements'],
    modelRole: 'report-writer',
  },
  {
    id: 'hermes',
    name: 'Hermes Automation Agent',
    stage: 'Background workflows',
    description:
      'A Hermes-style background agent that runs goal-driven tasks with a sandboxed tool loop (shell / HTTP / durable memory), on demand or on a schedule.',
    skills: ['shell', 'HTTP', 'memory', 'scheduling'],
    modelRole: 'hermes',
  },
];
