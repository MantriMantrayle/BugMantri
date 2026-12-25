import * as store from './store';
import type { Audit, AuditOptions, AuditPlan, ScopeConfig } from './types';
import { nowIso, uid } from './helpers';
import { parseScopeText } from './scope';
import { DEFAULT_MODULE_FLAGS } from './engine/checks';

export interface CreateAuditInput {
  name?: string;
  targetUrl: string;
  scopeText?: string;
  outOfScopeText?: string;
  description?: string;
  plan?: AuditPlan;
  scope?: ScopeConfig;
  options?: Partial<AuditOptions>;
  continuous?: boolean;
  scheduleMinutes?: number | null;
  authorizationConfirmed?: boolean;
  trigger?: Audit['trigger'];
  userId?: string;
  scopeSource?: ScopeConfig['source'];
}

export function normalizeTargetUrl(raw: string): string {
  let s = (raw || '').trim();
  if (!s) throw new Error('Target URL is required');
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`Invalid target URL: ${raw}`);
  }
  if (!u.hostname) throw new Error(`Invalid target URL: ${raw}`);
  u.hash = '';
  return u.toString();
}

export function defaultAuditOptions(partial?: Partial<AuditOptions>): AuditOptions {
  return {
    modules: { ...DEFAULT_MODULE_FLAGS, ...(partial?.modules || {}) },
    concurrency: clampInt(partial?.concurrency, 1, 4, 2),
    proxyUrl: partial?.proxyUrl || undefined,
    userAgent: partial?.userAgent || undefined,
    auth: partial?.auth || undefined,
    followRedirects: partial?.followRedirects ?? false,
    maxCrawlUrls: clampInt(partial?.maxCrawlUrls, 0, 10, 10),
    useAgent: partial?.useAgent !== false,
    agentSteps: partial?.agentSteps ? clampInt(partial.agentSteps, 1, 8, 3) : undefined,
    useIdor: partial?.useIdor !== false,
    idorAccounts: normalizeIdorAccounts(partial?.idorAccounts),
  };
}

function normalizeIdorAccounts(raw: unknown): AuditOptions['idorAccounts'] {
  if (!Array.isArray(raw)) return undefined;
  const accounts = raw
    .map((a) => (a && typeof a === 'object' ? (a as { email?: unknown; password?: unknown }) : null))
    .filter((a): a is { email: string; password: string } => Boolean(a && typeof a.email === 'string' && typeof a.password === 'string'))
    .map((a) => ({ email: a.email.trim(), password: a.password }))
    .filter((a) => a.email.includes('@') && a.password.length > 0)
    .slice(0, 2);
  return accounts.length === 2 ? accounts : undefined;
}


function normalizePlan(raw: unknown): AuditPlan | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, unknown>;
  const list = (v: unknown, max = 16) =>
    Array.isArray(v)
      ? [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 360)).filter(Boolean))].slice(0, max)
      : [];
  const plan: AuditPlan = {
    mode: typeof p.mode === 'string' ? p.mode.slice(0, 20) : undefined,
    targets: list(p.targets, 20),
    rules: list(p.rules, 16),
    avoid: list(p.avoid, 16),
    focus: list(p.focus, 14),
  };
  return plan.rules?.length || plan.avoid?.length || plan.focus?.length || plan.targets?.length || plan.mode ? plan : undefined;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function buildScope(input: {
  targetUrl: string;
  scopeText?: string;
  outOfScopeText?: string;
  scope?: ScopeConfig;
}): ScopeConfig {
  const host = new URL(input.targetUrl).hostname;
  let scope: ScopeConfig;
  if (input.scope && (Array.isArray(input.scope.inScope) || Array.isArray(input.scope.outOfScope))) {
    scope = {
      inScope: (input.scope.inScope || []).filter(Boolean),
      outOfScope: (input.scope.outOfScope || []).filter(Boolean),
      notes: input.scope.notes || '',
      source: input.scope.source || 'manual',
    };
  } else {
    scope = parseScopeText(
      [input.scopeText || '', input.outOfScopeText ? `Out of scope:\n${input.outOfScopeText}` : ''].join('\n')
    );
  }
  if (input.outOfScopeText?.trim()) {
    const extra = parseScopeText(`Out of scope:\n${input.outOfScopeText}`).outOfScope;
    scope.outOfScope = [...new Set([...scope.outOfScope, ...extra])];
  }
  scope.outOfScope = scope.outOfScope.filter((h) => h !== host);
  if (scope.inScope.length === 0) scope.inScope = [host];
  if (scope.notes === '') scope.notes = input.scopeText ? input.scopeText.slice(0, 400) : '';
  return scope;
}

export async function createAudit(input: CreateAuditInput): Promise<Audit> {
  const targetUrl = normalizeTargetUrl(input.targetUrl);
  const scope = buildScope({
    targetUrl,
    scopeText: input.scopeText,
    outOfScopeText: input.outOfScopeText,
    scope: input.scope,
  });
  if (input.scopeSource) scope.source = input.scopeSource;
  const host = new URL(targetUrl).hostname;
  const audit: Audit = {
    id: uid(),
    userId: input.userId,
    name: (input.name || '').trim() || `Audit — ${host}`,
    targetUrl,
    scopeText: input.scopeText || '',
    outOfScopeText: input.outOfScopeText || '',
    description: input.description || '',
    plan: normalizePlan(input.plan),
    scope,
    options: defaultAuditOptions(input.options),
    status: 'queued',
    progress: 0,
    phase: 'Queued',
    continuous: Boolean(input.continuous),
    scheduleMinutes: input.scheduleMinutes ?? null,
    authorizationConfirmed: input.authorizationConfirmed !== false,
    createdAt: nowIso(),
    trigger: input.trigger || 'manual',
  };
  await store.insert('audits', audit);
  return audit;
}
