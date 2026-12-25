import type { Settings } from './types';
import * as store from './store';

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

export const DEFAULT_SETTINGS: Settings = {
  llm: {
    baseUrl: envBaseUrl() || TOKENROUTER_BASE_URL,
    apiKey: envApiKey(),
    model: envModel() || TOKENROUTER_FREE_MODEL,
  },
  proxy: { mode: 'direct', url: '' },
  userAgent: 'Mozilla/5.0 (compatible; BugMantri/1.0; +https://bugmantri.app)',
  agent: { enabled: true, maxSteps: 3 },
};

export async function getSettings(): Promise<Settings> {
  const stored = store.getSingleton<Settings>('settings', DEFAULT_SETTINGS);
  // Values saved in the Settings UI take precedence; env vars seed the defaults.
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    llm: {
      baseUrl: stored?.llm?.baseUrl || envBaseUrl() || DEFAULT_SETTINGS.llm.baseUrl,
      apiKey: stored?.llm?.apiKey || envApiKey() || '',
      model: stored?.llm?.model || envModel() || DEFAULT_SETTINGS.llm.model,
    },
    proxy: {
      mode: stored?.proxy?.mode || 'direct',
      url: stored?.proxy?.url || process.env.PROXY_URL || '',
    },
    agent: {
      enabled: stored?.agent?.enabled !== false,
      maxSteps: Math.max(1, Math.min(8, Number(stored?.agent?.maxSteps) || DEFAULT_SETTINGS.agent.maxSteps)),
    },
  };
}

export async function saveSettings(next: Settings): Promise<Settings> {
  await store.setSingleton('settings', next);
  return next;
}

export function shq(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function uid(): string {
  return globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.replace(/^https?:\/\//, '').split('/')[0];
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function truncate(s: string, max = 4000): string {
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + `\n… (${s.length - max} more chars)` : s;
}

export function safeJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
