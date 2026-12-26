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

export interface AuditPlan {
  mode?: string;
  targets?: string[];
  rules?: string[];
  avoid?: string[];
  focus?: string[];
}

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
  requestCount?: number;
  trigger?: 'manual' | 'schedule' | 'continuous';
  report?: string;
  reportAt?: string;
  reportEngine?: 'template' | 'ai';
  plan?: AuditPlan;
  smartIntel?: string[];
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
  /** Evidence-first metadata (v2): what kind of artifact this is and where it came from. */
  kind?: 'request' | 'response_headers' | 'body' | 'browser_poc' | 'command' | 'poc' | 'note';
  collector?: 'browser' | 'http-client';
  responseSource?: ResponseSource;
  url?: string;
  status?: number;
  bodySha256?: string;
  bodyLength?: number;
  domMarker?: string | null;
}

export type ResponseSource = 'app' | 'edge-challenge';
export type CollectorKind = 'browser' | 'http-client';

export interface FindingPrecondition {
  name: string;
  status: 'verified' | 'unverified' | 'failed';
  evidence?: string;
}

export interface FindingChainLink {
  role: string;
  findingId?: string;
  primitive: string;
  preconditionStatus: 'verified' | 'unverified' | 'failed';
  evidence?: string;
}

export interface FindingChain {
  from: string[];
  rule: string;
  kind?: 'verified' | 'hypothesis';
  links?: FindingChainLink[];
  steps?: string[];
}

export interface FindingFingerprint {
  url: string;
  status: number;
  bodySha256: string;
  domMarker?: string | null;
  collector: CollectorKind;
  responseSource: ResponseSource;
  mode?: 'navigate' | 'request';
  bodyLength?: number;
}

export interface HypothesisCheckItem {
  name: string;
  status: 'passed' | 'failed' | 'unverified';
  evidence?: string;
}

/** Outcome of the hypothesis prover: tries to prove, refute or mark unverified each hypothesis. */
export interface HypothesisProof {
  at: string;
  status: 'proven' | 'refuted' | 'unverified';
  method: string;
  note: string;
  checks: HypothesisCheckItem[];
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
  /** Bug class for the evidence-first output schema (cors, headers, cookie, tls, chain, …). */
  kind?: string;
  technique: string;
  asset: string;
  url?: string;
  description: string;
  impact: string;
  remediation: string;
  confidence: Confidence;
  verified: boolean;
  /** Collector that produced the primary evidence (browser is the default; HTTP client is supporting). */
  collector?: CollectorKind;
  /** Whether the primary response was a real application response or an edge/WAF challenge page. */
  responseSource?: ResponseSource;
  /** Required preconditions for the finding class with their verification status. */
  preconditions?: FindingPrecondition[];
  /** True only when the impact was demonstrated (browser PoC or equivalent recorded PoC). */
  impactDemonstrated?: boolean;
  /** True when at least one precondition/chain link is unverified — the finding is a hypothesis, not proof. */
  hypothesis?: boolean;
  /** Number of end-to-end reproductions (browser PoC runs) supporting the finding. */
  reproductions?: number;
  /** Verifier gate output: false-positive holds the finding, needs-review downgrades one band. */
  emit?: boolean;
  verifier?: {
    verdict: 'true-positive' | 'likely-true-positive' | 'false-positive' | 'needs-review' | 'not-run';
    notes?: string;
    model?: string;
    at?: string;
    applied?: 'held' | 'downgraded-one-band';
  };
  /** Duplicate-check outcome required by the evidence-first schema. */
  duplicateCheck?: 'searched' | 'match' | 'no-match';
  /** Stored primary sample fingerprint used by re-verification (unique content marker + body hash). */
  fingerprint?: FindingFingerprint;
  /** Hypothesis prover outcome (proven / refuted / unverified) with the checks that were attempted. */
  hypothesisCheck?: HypothesisProof;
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
  chain?: FindingChain;
  /** Latest automatic re-verification attempt (re-fetched the finding URL and compared the stored marker/hash). */
  reverify?: {
    at: string;
    ok: boolean;
    status: number;
    note: string;
    outcome?: 'confirmed' | 'inconclusive' | 'failed';
    markerChecked?: string;
    collector?: CollectorKind;
    responseSource?: ResponseSource;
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
  status?: 'searched' | 'match' | 'no-match';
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

export interface LlmProviderConfig {
  id: string;
  name?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled?: boolean;
  /** Task skills this key should be preferred for: general, scope, recon, exploit, triage, report, hermes. */
  tags?: string[];
}

export interface Settings {
  llm: LlmSettings;
  /** Optional extra providers tried in order when the primary fails (rate limit, 401, timeout, model access). */
  providers?: LlmProviderConfig[];
  /** Optional per-agent model override, e.g. { "report-writer": "gpt-4o-mini" }. */
  models?: Record<string, string>;
  proxy: ProxyConfig;
  userAgent: string;
  agent: { enabled: boolean; maxSteps: number };
  captcha: CaptchaSettings;
}

// ---------- Activity tracking (admin dashboard) ----------
export interface ActivityDevice {
  ua?: string;
  browser?: string;
  os?: string;
  device?: string;
  screen?: string;
  viewport?: string;
  tz?: string;
  lang?: string;
  platform?: string;
  cores?: number;
  memory?: number;
}

export type ActivityType =
  | 'signup'
  | 'login'
  | 'login_failed'
  | 'logout'
  | 'page'
  | 'heartbeat'
  | 'audit_created'
  | 'audit_started'
  | 'audit_finished'
  | 'upload'
  | 'hermes'
  | 'admin_action'
  | 'feedback'
  | 'password_reset_requested'
  | 'password_reset';

export interface PasswordReset {
  id: string;
  userId: string;
  email: string;
  name?: string;
  token: string;
  requestedAt: string;
  expiresAt: string;
  usedAt?: string;
  cancelledAt?: string;
  ip?: string;
  geo?: string;
  device?: ActivityDevice;
}

export interface ActivityEvent {
  id: string;
  userId?: string;
  email?: string;
  name?: string;
  type: ActivityType;
  path?: string;
  ip?: string;
  geo?: string;
  device?: ActivityDevice;
  seconds?: number;
  meta?: Record<string, unknown>;
  ts: string;
}

// ---------- Uploaded documents ----------
export interface UserFile {
  id: string;
  userId: string;
  ownerEmail?: string;
  ownerName?: string;
  auditId?: string;
  category: string;
  label?: string;
  note?: string;
  name: string;
  mime: string;
  size: number;
  uploadedAt: string;
}

// ---------- Hermes Agent (background automation) ----------
export interface HermesStep {
  at: string;
  type: 'thought' | 'tool' | 'output' | 'final' | 'error' | 'info';
  text: string;
  tool?: string;
  input?: string;
}

export interface HermesTask {
  id: string;
  userId?: string;
  name: string;
  goal: string;
  tools: string[];
  maxSteps: number;
  status: 'queued' | 'running' | 'done' | 'failed' | 'stopped';
  steps: HermesStep[];
  result?: string;
  intervalMinutes?: number | null;
  enabled?: boolean;
  nextRunAt?: string;
  lastRunAt?: string;
  runCount?: number;
  model?: string;
  createdAt: string;
  finishedAt?: string;
  error?: string;
}

// ---------- Learning loop (human feedback on AI verdicts) ----------
export interface FindingFeedback {
  id: string;
  findingId?: string;
  findingTitle: string;
  auditId?: string;
  userId?: string;
  category?: string;
  reportedSeverity?: string;
  aiVerdict?: string;
  helpful: boolean;
  correctSeverity?: string;
  note?: string;
  createdAt: string;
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
  ssti: 'SSTI',
  domxss: 'DOM XSS',
  captcha: 'CAPTCHA',
  agent: 'AI Agent',
  exposures: 'Exposure',
  graphql: 'GraphQL',
  nuclei: 'Nuclei',
  chain: 'Chain',
  hermes: 'Hermes Agent',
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
