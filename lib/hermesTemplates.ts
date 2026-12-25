// Hermes Agent workflow templates (client-safe).
export interface HermesTemplate {
  id: string;
  name: string;
  description: string;
  goal: string;
  tools: string[];
  maxSteps: number;
  intervalMinutes: number | null;
}

export const HERMES_TEMPLATES: HermesTemplate[] = [
  {
    id: 'find-targets',
    name: 'New target finder',
    description: 'Search the Program Monitor catalog for fresh programs and shortlist new authorized targets.',
    goal: 'Use find_targets to search the bug-bounty program catalog for programs matching fintech or payments. Pick the 5 most promising programs, explain why each fits (platform, bounty range, in-scope target count), save the shortlist with remember, and finish with the shortlist including program URLs.',
    tools: ['find_targets', 'remember', 'finish'],
    maxSteps: 4,
    intervalMinutes: null,
  },
  {
    id: 'target-watch',
    name: 'Target change watcher',
    description: 'Periodically fetch a target, fingerprint headers/status and report changes.',
    goal: 'Fetch https://example.com with the http tool, record its HTTP status, server header and page title. Remember a short fingerprint note. If a previous fingerprint exists in memory, compare and report what changed. Finish with a brief status report.',
    tools: ['http', 'run', 'remember', 'finish'],
    maxSteps: 4,
    intervalMinutes: 60,
  },
  {
    id: 'server-hygiene',
    name: 'Server hygiene check',
    description: 'Check security headers, TLS and exposed files of an authorised host.',
    goal: 'Check the security posture of https://example.com: fetch the root page, inspect security headers (HSTS, CSP, X-Frame-Options, X-Content-Type-Options), use curl -sSI to confirm what the server sends, try GET https://example.com/.env and https://example.com/robots.txt, and finish with a prioritized list of missing protections.',
    tools: ['run', 'http', 'finish'],
    maxSteps: 6,
    intervalMinutes: null,
  },
  {
    id: 'dns-recon',
    name: 'DNS & TLS recon',
    description: 'Resolve DNS records and inspect the TLS certificate of an authorised domain.',
    goal: 'Run DNS lookups (dig) for example.com (A, MX, TXT, NS) and inspect the TLS certificate with openssl s_client for example.com:443 (issuer, subject, validity). Finish with a short recon summary.',
    tools: ['run', 'finish'],
    maxSteps: 6,
    intervalMinutes: null,
  },
  {
    id: 'report-drafter',
    name: 'Findings digest',
    description: 'Use a model + HTTP to draft a status digest for a target you manage.',
    goal: 'Fetch https://example.com/robots.txt and https://example.com with the http tool, summarize what the application exposes, and finish with a concise markdown status digest suitable for a bug bounty report appendix.',
    tools: ['http', 'remember', 'finish'],
    maxSteps: 5,
    intervalMinutes: null,
  },
];
