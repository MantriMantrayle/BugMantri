import type { LlmProviderConfig, ProxyConfig, Settings } from './types';
import * as store from './store';
import { loadLegacyOwnerId } from './tenancy';

// TokenRouter (tokenrouter.com) is OpenAI-compatible: https://api.tokenrouter.com/v1
// The free DeepSeek model listed on tokenrouter.com/models is used as the default.
export const TOKENROUTER_BASE_URL = 'https://api.tokenrouter.com/v1';
export const TOKENROUTER_FREE_MODEL = 'deepseek/deepseek-v4.1-flash-1214-free';

function envBaseUrl(): string {
  return process.env.LLM_BASE_URL || process.env.LLM_API_BASE || '';
}
function envApiKey(): string {
  return process.env.LLM_API_KEY || process.env.TOKENROUTER_API_KEY || '';
}
function envModel(): string {
  return process.env.LLM_MODEL || process.env.LLM_MODEL_NAME || '';
}

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; BugMantri/1.0; +https://bugmantri.app)';

function defaultsFor(isOwner: boolean): Settings {
  return {
    llm: {
      baseUrl: envBaseUrl() || TOKENROUTER_BASE_URL,
      apiKey: isOwner ? envApiKey() : '',
      model: envModel() || TOKENROUTER_FREE_MODEL,
    },
    proxy: { mode: 'direct', url: '', proxies: [], cooldownSec: 120 },
    userAgent: DEFAULT_USER_AGENT,
    agent: { enabled: true, maxSteps: 3 },
    captcha: { enabled: true, provider: 'local', apiKey: '', baseUrl: 'https://2captcha.com' },
    providers: [],
    models: {},
  };
}

export const MAX_PROVIDERS = 20;
export const PROVIDER_TAGS = ['general', 'scope', 'recon', 'exploit', 'triage', 'report', 'hermes'] as const;

export function normalizeProviderTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['general'];
  const tags = raw
    .map((t) => String(t || '').trim().toLowerCase())
    .filter((t) => (PROVIDER_TAGS as readonly string[]).includes(t));
  const unique = [...new Set(tags)];
  return unique.length ? unique : ['general'];
}

export function normalizeProviders(raw: unknown): LlmProviderConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: LlmProviderConfig[] = [];
  for (const item of raw.slice(0, MAX_PROVIDERS)) {
    const p = (item && typeof item === 'object' ? item : {}) as Partial<LlmProviderConfig>;
    const baseUrl = typeof p.baseUrl === 'string' ? p.baseUrl.trim() : '';
    const apiKey = typeof p.apiKey === 'string' ? p.apiKey.trim() : '';
    const model = typeof p.model === 'string' ? p.model.trim() : '';
    if (!baseUrl || !apiKey || !model) continue;
    out.push({
      id: typeof p.id === 'string' && p.id ? p.id : `prov-${out.length + 1}`,
      name: typeof p.name === 'string' ? p.name.trim().slice(0, 60) : undefined,
      baseUrl,
      apiKey,
      model,
      enabled: p.enabled !== false,
      tags: normalizeProviderTags(p.tags),
    });
  }
  return out;
}

export function normalizeModels(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[k.slice(0, 40)] = v.trim().slice(0, 120);
  }
  return out;
}

export const DEFAULT_SETTINGS: Settings = defaultsFor(true);

export function normalizeProxyConfig(p: unknown): ProxyConfig {
  const raw = (p && typeof p === 'object' ? p : {}) as { mode?: unknown; url?: unknown; proxies?: unknown; cooldownSec?: unknown };
  const rawMode = typeof raw.mode === 'string' ? raw.mode : '';
  const mode: ProxyConfig['mode'] = rawMode === 'rotate' ? 'rotate' : rawMode === 'proxy' || rawMode === 'single' ? 'single' : 'direct';
  const proxies = Array.isArray(raw.proxies)
    ? raw.proxies.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    : [];
  return {
    mode,
    url: typeof raw.url === 'string' ? raw.url : '',
    proxies,
    cooldownSec: Math.max(10, Math.min(3600, Number(raw.cooldownSec) || 120)),
  };
}

interface StoredSettings extends Settings {
  id: string;
}

function merge(stored: Partial<Settings> | undefined, isOwner: boolean): Settings {
  const base = defaultsFor(isOwner);
  if (!stored) return base;
  return {
    llm: {
      baseUrl: stored.llm?.baseUrl || base.llm.baseUrl,
      apiKey: isOwner
        ? stored.llm?.apiKey || envApiKey() || ''
        : stored.llm?.apiKey || '',
      model: stored.llm?.model || base.llm.model,
    },
    proxy: normalizeProxyConfig(stored.proxy as Partial<ProxyConfig>),
    userAgent: stored.userAgent || DEFAULT_USER_AGENT,
    agent: {
      enabled: stored.agent?.enabled !== false,
      maxSteps: Math.max(1, Math.min(8, Number(stored.agent?.maxSteps) || 3)),
    },
    captcha: {
      enabled: stored.captcha?.enabled !== false,
      provider: stored.captcha?.provider === '2captcha' ? '2captcha' : 'local',
      apiKey: typeof stored.captcha?.apiKey === 'string' ? stored.captcha.apiKey : '',
      baseUrl: typeof stored.captcha?.baseUrl === 'string' && stored.captcha.baseUrl ? stored.captcha.baseUrl : 'https://2captcha.com',
    },
    providers: normalizeProviders(stored.providers),
    models: normalizeModels(stored.models),
  };
}

async function upsertSettings(userId: string, s: Settings): Promise<void> {
  const all = await store.all<StoredSettings>('settings');
  if (all.some((x) => x.id === userId)) {
    await store.update<StoredSettings>('settings', userId, { ...s });
  } else {
    await store.insert('settings', { id: userId, ...s });
  }
}

export async function getSettings(userId?: string): Promise<Settings> {
  const owner = await loadLegacyOwnerId();
  const uid = userId || owner || 'default';
  const isOwner = uid === owner;
  const all = await store.all<StoredSettings>('settings');
  const own = all.find((x) => x.id === uid);
  if (own) return merge(own, isOwner);

  // Legacy single-workspace settings lived under id "singleton" → migrate to the workspace owner once.
  if (isOwner) {
    const legacy = all.find((x) => x.id === 'singleton');
    if (legacy) {
      const merged = merge(legacy, true);
      await upsertSettings(uid, merged);
      return merged;
    }
  }
  return defaultsFor(isOwner);
}

export async function saveSettings(userId: string, next: Settings): Promise<Settings> {
  const owner = await loadLegacyOwnerId();
  const normalized: Settings = {
    llm: {
      baseUrl: (next.llm?.baseUrl || '').trim() || TOKENROUTER_BASE_URL,
      apiKey: (next.llm?.apiKey || '').trim(),
      model: (next.llm?.model || '').trim() || TOKENROUTER_FREE_MODEL,
    },
    proxy: normalizeProxyConfig(next.proxy),
    userAgent: (next.userAgent || '').trim() || DEFAULT_USER_AGENT,
    agent: {
      enabled: next.agent?.enabled !== false,
      maxSteps: Math.max(1, Math.min(8, Number(next.agent?.maxSteps) || 3)),
    },
    captcha: {
      enabled: next.captcha?.enabled !== false,
      provider: next.captcha?.provider === '2captcha' ? '2captcha' : 'local',
      apiKey: (next.captcha?.apiKey || '').trim(),
      baseUrl: (next.captcha?.baseUrl || '').trim() || 'https://2captcha.com',
    },
    providers: normalizeProviders(next.providers),
    models: normalizeModels(next.models),
  };
  await upsertSettings(userId || owner || 'default', normalized);
  return normalized;
}

export function shq(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}
