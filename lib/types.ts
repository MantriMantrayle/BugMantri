// Core domain types for BugMantri

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
  role?: 'admin' | 'user';
  status?: 'pending' | 'active' | 'blocked';
}

export interface ScopeConfig {
  inScope: string[];
  outOfScope: string[];
  notes: string;
  source: 'auto' | 'ai' | 'manual';
}

export interface AuthConfig {
  loginUrl?: string;
  username?: string;
  password?: string;
  headers?: Record<string, string>;
  cookie?: string;
}

export interface IdorAccount {
  email: string;
  password: string;
}

export interface AuditOptions {
  modules: Record<string, boolean>;
  concurrency: number;
  proxyUrl?: string;
  userAgent?: string;
  auth?: AuthConfig;
  followRedirects?: boolean;
  maxCrawlUrls?: number;
  useAgent?: boolean;
  agentSteps?: number | null;
  useIdor?: boolean;
  /** Optional existing test accounts for the IDOR two-account test (A and B). Empty = create accounts automatically with temp mail. */
  idorAccounts?: IdorAccount[];
}

export type AuditStatus = 'queued' | 'running' | 'completed' | 'failed' | 'stopped';

export interface Audit {
  id: string;
  userId?: string;
  name: string;
  targetUrl: string;
  scopeText: string;
  outOfScopeText: string;
  description: string;
  scope: ScopeConfig;
  options: AuditOptions;
  status: AuditStatus;
  progress: number;
  phase: string;
  continuous: boolean;
  scheduleMinutes: number | null;
  authorizationConfirmed: boolean;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  summary?: string;
  error?: string;
  creditUsed?: number;
  requestCount?: number;
  trigger?: 'manual' | 'schedule' | 'continuous';
  techniques?: {
    id: string;
    name: string;
    status: 'pending' | 'running' | 'done' | 'skipped' | 'error';
    findings: number;
  }[];
}

export interface Evidence {
  label: string;
  content: string;
}

export type Confidence = 'low' | 'medium' | 'high' | 'confirmed';

export interface Finding {
  id: string;
  auditId: string;
  title: string;
  severity: Severity;
  cvss: number;
  cvssVector?: string;
  category: string;
  technique: string;
  asset: string;
  url?: string;
  description: string;
  impact: string;
  remediation: string;
  confidence: Confidence;
  verified: boolean;
  evidence: Evidence[];
  tags: string[];
  status: 'open' | 'triaged' | 'false-positive' | 'accepted' | 'fixed';
  createdAt: string;
  duplicate?: DuplicateResult;
  ai?: {
    verdict: 'true-positive' | 'likely-true-positive' | 'false-positive' | 'needs-review';
    summary?: string;
    severitySuggestion?: Severity;
    remediation?: string;
    triagedAt: string;
    model: string;
  };
  chain?: {
    from: string[];
    rule: string;
  };
}

export interface DuplicateMatch {
  title: string;
  url: string;
  snippet?: string;
}

export interface DuplicateResult {
  checkedAt: string;
  query: string;
  searched: boolean;
  matches: DuplicateMatch[];
  local?: { findingId: string; auditId: string; title: string };
  note?: string;
}

export interface Asset {
  id: string;
  auditId: string;
  url: string;
  host: string;
  type: 'domain' | 'subdomain' | 'url' | 'endpoint' | 'param' | 'form';
  statusCode?: number;
  title?: string;
  tech?: string[];
  attributes?: Record<string, unknown>;
  firstSeen: string;
}

export interface LogEntry {
  ts: string;
  auditId?: string;
  type: 'info' | 'phase' | 'cmd' | 'out' | 'finding' | 'error' | 'ai' | 'done';
  msg: string;
}

export interface LlmSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ProxyConfig {
  mode: 'direct' | 'single' | 'rotate';
  url: string;
  proxies: string[];
  cooldownSec: number;
}

export interface CaptchaSettings {
  enabled: boolean;
  provider: 'local' | '2captcha';
  apiKey: string;
  baseUrl: string;
}

export interface Settings {
  llm: LlmSettings;
  proxy: ProxyConfig;
  userAgent: string;
  agent: { enabled: boolean; maxSteps: number };
  captcha: CaptchaSettings;
}

export interface Wallet {
  balance: number;
  currency: string;
  topups: { at: string; amount: number; note: string }[];
  spent: number;
}

export interface InferenceLog {
  id: string;
  at: string;
  auditId?: string;
  userId?: string;
  purpose: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  ms: number;
  ok: boolean;
  error?: string;
}

export interface Schedule {
  id: string;
  userId?: string;
  name: string;
  targetUrl: string;
  scopeText: string;
  outOfScopeText: string;
  description: string;
  options: AuditOptions;
  intervalMinutes: number;
  enabled: boolean;
  continuous: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
  createdAt: string;
}

export interface GraphNode {
  id: string;
  label: string;
  kind: 'asset' | 'technique' | 'finding' | 'chain';
  severity?: Severity;
  status?: string;
  meta?: string;
  layer: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  label?: string;
  kind?: 'normal' | 'chain';
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  techniques: { id: string; name: string; status: 'pending' | 'running' | 'done' | 'skipped' | 'error'; findings: number }[];
}

export const CATEGORY_LABELS: Record<string, string> = {
  recon: 'Recon',
  headers: 'Security Headers',
  cookies: 'Cookies',
  tls: 'TLS',
  methods: 'HTTP Methods',
  cors: 'CORS',
  xss: 'XSS',
  sqli: 'SQL Injection',
  redirect: 'Open Redirect',
  traversal: 'Path Traversal',
  ssrf: 'SSRF',
  csrf: 'CSRF',
  idor: 'IDOR',
  captcha: 'CAPTCHA',
  agent: 'AI Agent',
  exposures: 'Exposure',
  graphql: 'GraphQL',
  nuclei: 'Nuclei',
  chain: 'Chain',
};

// ---------- Program monitor (HuntDeck-style target change tracking) ----------
export interface Program {
  id: string;
  source: string;
  platform: string;
  slug: string;
  name: string;
  url?: string;
  kind?: string;
  bounty: boolean;
  minBounty?: number | null;
  maxBounty?: number | null;
  currency?: string;
  status?: string;
  targetsInScope?: number;
  hash: string;
  firstSeenAt: string;
  lastSeenAt: string;
  removed?: boolean;
  removedAt?: string;
}

export interface ProgramEvent {
  id: string;
  at: string;
  source: string;
  platform?: string;
  programId?: string;
  name: string;
  url?: string;
  type: 'added' | 'removed' | 'updated' | 'scope_added' | 'scope_removed' | 'info';
  detail: string;
  quote?: string;
}

export interface WatchDomain {
  id: string;
  domain: string;
  addedBy?: string;
  lastHash?: string;
  lastCheckedAt?: string;
  status?: 'ok' | 'no-securitytxt' | 'error';
  contact?: string;
  policy?: string;
  error?: string;
}
