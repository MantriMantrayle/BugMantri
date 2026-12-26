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
      'Evidence-first checks: response classification (app vs edge/WAF challenge), security headers (hygiene, max Low) and cookie flags from real APP responses, the 7-precondition CORS validator with a browser PoC from a throwaway origin, TLS expiry rules (only ≤7 days/expired) and sensitive file exposures — all via the headless Chromium collector.',
    skills: ['APP vs challenge gate', 'headers', 'cookies', 'CORS 7 preconditions + browser PoC', 'TLS', 'exposures', 'GraphQL introspection'],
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
      'Validated chain composition (no URL/host-coincidence chaining): every chain declares primitive A/B links, attack steps and precondition statuses. Unverified links become hypotheses capped at Medium; only the browser-PoC CORS + session chain can be verified.',
    skills: ['7 validated chain rules', 'link preconditions', 'hypothesis cap', 'graph'],
  },
  {
    id: 'chain-ai',
    name: 'Chain & Escalation Analyst',
    stage: 'Smart intelligence',
    description:
      'Reads every finding — including low and informational signals — and proposes multi-step chains and rare next tests. AI-composed chains always enter as hypotheses (no end-to-end PoC) capped at Medium until verified; never chains by URL/host coincidence and never claims Critical without two end-to-end reproductions.',
    skills: ['hypothesis chains', 'severity escalation', 'ATO paths', 'RCE chains', 'next-step intel'],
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
      'Evidence-first verifier gate: requires APP 2xx evidence and verified preconditions. false-positive → held (emit:false); needs-review → downgraded one band and labelled; true-positive only with demonstrated impact. CVSS 3.1 is scored from the vector (UI:R enforced), undemonstrated impact caps at 6.5/Medium, headers cap at Low, and Critical needs two end-to-end reproductions.',
    skills: ['evidence gates', 'verifier verdict gate', 'CVSS 3.1 caps', 'remediation', 'learning loop'],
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
