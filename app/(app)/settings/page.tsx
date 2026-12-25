'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Brain, CheckCircle2, XCircle, KeyRound, Terminal, Save, Loader2, PlugZap, Bot, Network, ShieldCheck,
} from 'lucide-react';
import { Notice } from '@/components/ui';
import { PROVIDERS, findProviderByBaseUrl } from '@/lib/providers';

interface ProviderRow {
  id: string;
  name?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled?: boolean;
}

interface SettingsShape {
  llm: { baseUrl: string; apiKey: string; model: string };
  providers?: ProviderRow[];
  models?: Record<string, string>;
  proxy: { mode: 'direct' | 'single' | 'rotate'; url: string; proxies: string[]; cooldownSec: number };
  userAgent: string;
  agent: { enabled: boolean; maxSteps: number };
  captcha: { enabled: boolean; provider: 'local' | '2captcha'; apiKey: string; baseUrl: string };
}

interface CaptchaTestResult {
  local?: { available: boolean; version?: string | null; ok: boolean; expected: string; solved: string; match: boolean; ms: number };
  remote?: { ok: boolean; balance?: string | null; error?: string } | null;
}

interface ProxyTestRow {
  proxy: string;
  ok: boolean;
  ip?: string;
  ms: number;
  error?: string;
}

export default function SettingsPage() {
  const [s, setS] = useState<SettingsShape | null>(null);
  const [tools, setTools] = useState<Record<string, boolean> | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [toast, setToast] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [proxyTesting, setProxyTesting] = useState(false);
  const [proxyResults, setProxyResults] = useState<ProxyTestRow[] | null>(null);
  const [directIp, setDirectIp] = useState<{ ok: boolean; ip?: string; ms: number } | null>(null);
  const [loadingFree, setLoadingFree] = useState(false);
  const [proxyMsg, setProxyMsg] = useState('');
  const [captchaTesting, setCaptchaTesting] = useState(false);
  const [captchaResult, setCaptchaResult] = useState<CaptchaTestResult | null>(null);
  const [provTests, setProvTests] = useState<Record<string, { state: 'busy' | 'ok' | 'fail'; msg: string }>>({});

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setS({ ...d.settings, providers: d.settings.providers || [], models: d.settings.models || {} }))
      .catch(() => undefined);
    fetch('/api/tools')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setTools(d.tools))
      .catch(() => undefined);
  }, []);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  };

  const save = async (): Promise<boolean> => {
    if (!s) return false;
    setSaving(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(s),
      });
      if (res.ok) {
        flash('Settings saved');
        return true;
      }
      flash('Could not save settings');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      await save();
      const res = await fetch('/api/settings/test-llm', { method: 'POST' });
      const d = await res.json();
      if (d.ok) setTestResult({ ok: true, message: `Model replied: “${d.content}” in ${d.ms}ms` });
      else setTestResult({ ok: false, message: [d.error || 'No response from the model', d.hint].filter(Boolean).join(' — ') });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setTesting(false);
    }
  };

  const providerId = s ? findProviderByBaseUrl(s.llm.baseUrl)?.id || 'custom' : 'tokenrouter';
  const provider = PROVIDERS.find((p) => p.id === providerId) || PROVIDERS[PROVIDERS.length - 1];

  const applyProvider = (id: string) => {
    if (!s) return;
    const p = PROVIDERS.find((x) => x.id === id);
    if (!p) return;
    setS({
      ...s,
      llm: {
        ...s.llm,
        baseUrl: p.id === 'custom' ? s.llm.baseUrl : p.baseUrl,
        model: p.defaultModel || s.llm.model,
      },
    });
    setTestResult(null);
  };

  const addProvider = () => {
    if (!s) return;
    const list = s.providers || [];
    if (list.length >= 8) {
      flash('Up to 8 fallback providers');
      return;
    }
    setS({
      ...s,
      providers: [
        ...list,
        { id: `prov-${Date.now()}`, name: '', baseUrl: '', apiKey: '', model: '', enabled: true },
      ],
    });
  };

  const updateProvider = (idx: number, patch: Partial<ProviderRow>) => {
    if (!s) return;
    const list = [...(s.providers || [])];
    list[idx] = { ...list[idx], ...patch };
    setS({ ...s, providers: list });
  };

  const removeProvider = (idx: number) => {
    if (!s) return;
    setS({ ...s, providers: (s.providers || []).filter((_, i) => i !== idx) });
  };

  const testProvider = async (idx: number) => {
    if (!s) return;
    const p = (s.providers || [])[idx];
    if (!p) return;
    const key = p.id || String(idx);
    if (!p.baseUrl || !p.apiKey || !p.model) {
      setProvTests((t) => ({ ...t, [key]: { state: 'fail', msg: 'Fill in Base URL, model and API key first.' } }));
      return;
    }
    setProvTests((t) => ({ ...t, [key]: { state: 'busy', msg: 'Testing…' } }));
    try {
      const res = await fetch('/api/settings/test-llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model }),
      });
      const d = await res.json();
      if (d.ok) setProvTests((t) => ({ ...t, [key]: { state: 'ok', msg: `Connected in ${d.ms}ms — “${d.content}”` } }));
      else
        setProvTests((t) => ({
          ...t,
          [key]: { state: 'fail', msg: [d.error || 'Connection failed', d.hint].filter(Boolean).join(' — ') },
        }));
    } catch (e) {
      setProvTests((t) => ({ ...t, [key]: { state: 'fail', msg: e instanceof Error ? e.message : 'Test failed' } }));
    }
  };

  const setModelOverride = (role: string, value: string) => {
    if (!s) return;
    const next = { ...(s.models || {}) };
    if (value.trim()) next[role] = value.trim();
    else delete next[role];
    setS({ ...s, models: next });
  };

  const testProxies = async (useDirect = false) => {
    if (!s) return;
    setProxyMsg('');
    setProxyResults(null);
    if (useDirect) {
      setProxyTesting(true);
      try {
        const res = await fetch('/api/proxies/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
        const d = await res.json();
        setDirectIp(d.direct || { ok: false, ms: 0 });
      } finally {
        setProxyTesting(false);
      }
      return;
    }
    const proxies = s.proxy.proxies.map((p) => p.trim()).filter(Boolean).slice(0, 12);
    if (proxies.length === 0) {
      setProxyMsg('Add proxy lines first (one per line), then press Test proxies.');
      return;
    }
    setProxyTesting(true);
    try {
      const res = await fetch('/api/proxies/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proxies }) });
      const d = await res.json();
      setProxyResults(d.results || []);
    } catch {
      setProxyMsg('Proxy test failed.');
    } finally {
      setProxyTesting(false);
    }
  };

  const loadFreeProxies = async () => {
    if (!s) return;
    setLoadingFree(true);
    setProxyMsg('');
    try {
      const res = await fetch('/api/proxies/free');
      const d = await res.json();
      if (d.proxies?.length) {
        const existing = new Set(s.proxy.proxies.map((p) => p.trim()).filter(Boolean));
        const merged = [...existing, ...d.proxies.filter((p: string) => !existing.has(p))];
        setS({ ...s, proxy: { ...s.proxy, mode: 'rotate', proxies: merged } });
        setProxyMsg(`Added ${d.proxies.length} free proxies from ${d.source} (${d.total} in list). ${d.note || ''} Press “Test proxies” to keep the working ones.`);
      } else {
        setProxyMsg(d.note || 'No free proxies available right now.');
      }
    } catch {
      setProxyMsg('Could not fetch the free proxy list.');
    } finally {
      setLoadingFree(false);
    }
  };

  const setProxy = (patch: Partial<SettingsShape['proxy']>) => {
    if (!s) return;
    setS({ ...s, proxy: { ...s.proxy, ...patch } });
  };

  const setCaptcha = (patch: Partial<SettingsShape['captcha']>) => {
    if (!s) return;
    setS({ ...s, captcha: { ...s.captcha, ...patch } });
  };

  const testCaptcha = async () => {
    setCaptchaTesting(true);
    setCaptchaResult(null);
    try {
      await save();
      const res = await fetch('/api/captcha/test', { method: 'POST' });
      const d = await res.json();
      setCaptchaResult(d);
    } catch {
      setCaptchaResult({});
    } finally {
      setCaptchaTesting(false);
    }
  };

  if (!s) {
    return (
      <>
        <div className="page-head">
          <div className="page-title">Settings</div>
        </div>
        <div className="page-content faint">Loading settings…</div>
      </>
    );
  }

  const requiredTools = ['curl', 'openssl', 'python3'];
  const optionalTools = ['nuclei', 'subfinder', 'httpx', 'katana', 'nmap', 'dalfox', 'sqlmap', 'git'];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Settings</div>
          <div className="page-sub">Your account&apos;s LLM provider, IP rotation pool, agent, egress and server toolchain.</div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? <Loader2 size={13} className="spin" /> : <Save size={13} />} Save
          </button>
        </div>
      </div>

      <div className="page-content" style={{ maxWidth: 920 }}>
        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Brain size={16} color="#c4b5fd" />
              <div>
                <div className="card-title">AI provider &amp; API key (your own key)</div>
                <div className="card-sub">
                  Every user brings their own LLM key. Pick a provider — all are OpenAI-compatible. Without a key, deterministic checks still run.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="form-grid">
              <div className="field">
                <label className="label">Provider</label>
                <select className="select" value={providerId} onChange={(e) => applyProvider(e.target.value)}>
                  {PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {provider.note && <span className="hint">{provider.note}</span>}
              </div>
              <div className="field">
                <label className="label">Model</label>
                <input
                  className="input"
                  placeholder="model id from your provider (e.g. deepseek/deepseek-v4.1-flash-1214-free)"
                  value={s.llm.model}
                  onChange={(e) => setS({ ...s, llm: { ...s.llm, model: e.target.value } })}
                />
              </div>
            </div>
            <div className="field">
              <label className="label">Base URL</label>
              <input
                className="input"
                placeholder="https://api.tokenrouter.com/v1"
                value={s.llm.baseUrl}
                onChange={(e) => setS({ ...s, llm: { ...s.llm, baseUrl: e.target.value } })}
              />
              <span className="hint">Any OpenAI-compatible endpoint works. The engine also falls back to /responses automatically.</span>
            </div>
            <div className="field">
              <label className="label">API key</label>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input"
                  type={showKey ? 'text' : 'password'}
                  placeholder={provider.keyHint}
                  value={s.llm.apiKey}
                  onChange={(e) => setS({ ...s, llm: { ...s.llm, apiKey: e.target.value } })}
                />
                <button type="button" className="btn btn-sm" onClick={() => setShowKey((v) => !v)}>
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
              <span className="hint">Stored on the server for your account only — never shared with other users, never logged.</span>
            </div>

            <div className="row wrap" style={{ gap: 10 }}>
              <button type="button" className="btn" onClick={test} disabled={testing || !s.llm.apiKey}>
                {testing ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />} Test connection
              </button>
              {testResult && (
                <span className="row small" style={{ gap: 6, color: testResult.ok ? '#8fdd9f' : '#ff8c90', alignItems: 'flex-start' }}>
                  {testResult.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  <span>{testResult.message}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Brain size={16} color="#9ec1ff" />
              <div>
                <div className="card-title">Model chain — fallback providers (multi-model, no single-vendor lock-in)</div>
                <div className="card-sub">
                  Every agent tries the primary provider first, then these fallbacks in order. Rate limits, auth errors, timeouts or model-access failures roll
                  over automatically to the next provider — so one free DeepSeek key is never a single point of failure.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            {(s.providers || []).length === 0 && (
              <div className="faint small">
                No fallback providers yet. Add a second provider (e.g. Groq, Gemini, OpenRouter free, Cerebras or your own Ollama) so agents keep working when
                the primary is rate-limited.
              </div>
            )}
            {(s.providers || []).map((p, idx) => {
              const presetId = findProviderByBaseUrl(p.baseUrl)?.id || 'custom';
              return (
                <div key={p.id} style={{ border: '1px solid var(--border, rgba(255,255,255,0.1))', borderRadius: 10, padding: 12 }} className="col">
                  <div className="row-between" style={{ gap: 8, marginBottom: 8 }}>
                    <span className="badge badge-purple">fallback {idx + 1}</span>
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-sm" onClick={() => testProvider(idx)} disabled={provTests[p.id]?.state === 'busy'}>
                        {provTests[p.id]?.state === 'busy' ? <Loader2 size={12} className="spin" /> : <PlugZap size={12} />} Test
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => removeProvider(idx)}>
                        Remove
                      </button>
                    </div>
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label className="label">Provider preset</label>
                      <select
                        className="select"
                        value={presetId}
                        onChange={(e) => {
                          const preset = PROVIDERS.find((x) => x.id === e.target.value);
                          if (!preset) return;
                          updateProvider(idx, {
                            name: preset.name,
                            baseUrl: preset.id === 'custom' ? p.baseUrl : preset.baseUrl,
                            model: preset.defaultModel || p.model,
                          });
                        }}
                      >
                        {PROVIDERS.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label className="label">Model</label>
                      <input className="input" value={p.model} onChange={(e) => updateProvider(idx, { model: e.target.value })} placeholder="model id" />
                    </div>
                    <div className="field">
                      <label className="label">Base URL</label>
                      <input className="input" value={p.baseUrl} onChange={(e) => updateProvider(idx, { baseUrl: e.target.value })} placeholder="https://api.groq.com/openai/v1" />
                    </div>
                    <div className="field">
                      <label className="label">API key</label>
                      <input
                        className="input"
                        type="password"
                        value={p.apiKey}
                        onChange={(e) => updateProvider(idx, { apiKey: e.target.value })}
                        placeholder="provider API key"
                        autoComplete="off"
                      />
                    </div>
                  </div>
                  {provTests[p.id] && (
                    <div
                      className="small"
                      style={{
                        marginTop: 8,
                        color: provTests[p.id].state === 'ok' ? '#8fdd9f' : provTests[p.id].state === 'fail' ? '#ff8c90' : 'var(--text-3)',
                      }}
                    >
                      {provTests[p.id].msg}
                    </div>
                  )}
                </div>
              );
            })}
            <div>
              <button type="button" className="btn" onClick={addProvider}>
                + Add fallback provider
              </button>
            </div>

            <div>
              <div className="label" style={{ marginBottom: 6 }}>Per-agent model overrides (optional)</div>
              <div className="form-grid">
                {[
                  { role: 'triage', label: 'Verifier & triage' },
                  { role: 'report-writer', label: 'Report writer' },
                  { role: 'hermes', label: 'Hermes agent' },
                  { role: 'agent', label: 'Exploit / access-control agent' },
                ].map((r) => (
                  <div key={r.role} className="field">
                    <label className="label">{r.label}</label>
                    <input
                      className="input"
                      value={(s.models || {})[r.role] || ''}
                      onChange={(e) => setModelOverride(r.role, e.target.value)}
                      placeholder="uses primary model"
                    />
                  </div>
                ))}
              </div>
              <span className="hint">
                Pin a specific model id per agent (applied to the primary provider). Leave empty to use the chain above. Saved with Settings.
              </span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Bot size={16} color="#ff8a3d" />
              <div>
                <div className="card-title">Autonomous exploitation agent</div>
                <div className="card-sub">
                  After the deterministic modules finish, an AI agent retrieves matching knowledge and runs its own sandboxed curl / python3 / openssl / dig commands against the in-scope target to validate and deepen findings. Every command appears in the audit console.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body row wrap" style={{ gap: 18 }}>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={s.agent?.enabled !== false}
                onChange={(e) => setS({ ...s, agent: { enabled: e.target.checked, maxSteps: s.agent?.maxSteps ?? 3 } })}
              />
              Run the agent during audits
            </label>
            <div className="row" style={{ gap: 8 }}>
              <span className="label">Max steps</span>
              <select
                className="select"
                style={{ width: 80 }}
                value={s.agent?.maxSteps ?? 3}
                onChange={(e) => setS({ ...s, agent: { enabled: s.agent?.enabled !== false, maxSteps: Number(e.target.value) } })}
              >
                {[1, 2, 3, 4, 5, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <span className="faint small">
              Each step = one LLM call + one command. On the free DeepSeek model each step can take 15–60 s (plus 429 retries) — use 1–2 steps for faster audits.
            </span>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <ShieldCheck size={16} color="#46a758" />
              <div>
                <div className="card-title">CAPTCHA solver</div>
                <div className="card-sub">
                  Used by the CAPTCHA module and the IDOR two-account signup. Image captchas are solved locally with free OCR (Tesseract on the server); reCAPTCHA / hCaptcha / Turnstile need a 2Captcha-compatible API key.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="row wrap" style={{ gap: 18 }}>
              <label className="checkbox-row">
                <input type="checkbox" checked={s.captcha?.enabled !== false} onChange={(e) => setCaptcha({ enabled: e.target.checked })} />
                Enable CAPTCHA solving
              </label>
              <div className="row" style={{ gap: 8 }}>
                <span className="label">Provider</span>
                <select className="select" style={{ width: 290 }} value={s.captcha?.provider || 'local'} onChange={(e) => setCaptcha({ provider: e.target.value as 'local' | '2captcha' })}>
                  <option value="local">Local OCR — free (Tesseract, image captchas)</option>
                  <option value="2captcha">2Captcha-compatible API (all captcha types)</option>
                </select>
              </div>
            </div>
            {s.captcha?.provider === '2captcha' && (
              <div className="form-grid">
                <div className="field">
                  <label className="label">Solver API base URL</label>
                  <input className="input" placeholder="https://2captcha.com" value={s.captcha.baseUrl} onChange={(e) => setCaptcha({ baseUrl: e.target.value })} />
                </div>
                <div className="field">
                  <label className="label">Solver API key</label>
                  <input className="input" type="password" placeholder="2captcha-compatible API key" value={s.captcha.apiKey} onChange={(e) => setCaptcha({ apiKey: e.target.value })} />
                </div>
              </div>
            )}
            <div className="row wrap" style={{ gap: 10 }}>
              <button type="button" className="btn" onClick={testCaptcha} disabled={captchaTesting}>
                {captchaTesting ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />} Test captcha solver
              </button>
              {captchaResult?.local && (
                <span className="row small" style={{ gap: 6, color: captchaResult.local.match ? '#8fdd9f' : captchaResult.local.available ? '#ecc35a' : '#ff8c90' }}>
                  {captchaResult.local.available
                    ? captchaResult.local.match
                      ? <CheckCircle2 size={13} />
                      : <XCircle size={13} />
                    : <XCircle size={13} />}
                  <span>
                    {captchaResult.local.available
                      ? `Local OCR (${captchaResult.local.version || 'tesseract'}): generated "${captchaResult.local.expected}" → read "${captchaResult.local.solved}" ${captchaResult.local.match ? '✓ match' : '(no match)'} in ${captchaResult.local.ms}ms`
                      : 'Tesseract OCR is not installed on the server (the Docker image includes it; on a Mac: brew install tesseract).'}
                  </span>
                </span>
              )}
              {captchaResult?.remote && (
                <span className="row small" style={{ gap: 6, color: captchaResult.remote.ok ? '#8fdd9f' : '#ff8c90' }}>
                  {captchaResult.remote.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  <span>{captchaResult.remote.ok ? `Solver API connected — balance ${captchaResult.remote.balance ?? 'n/a'}` : `Solver API: ${captchaResult.remote.error || 'failed'}`}</span>
                </span>
              )}
            </div>
            <Notice>
              Image captchas (classic text captchas, e.g. on signup/contact forms) are read locally with OCR at no cost. reCAPTCHA, hCaptcha and Cloudflare Turnstile are token challenges — they are solved through your own 2Captcha-compatible key when configured (base URL and key above).
            </Notice>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Network size={16} color="#4c8dff" />
              <div>
                <div className="card-title">IP rotation &amp; proxy pool (Cloudflare / WAF evasion)</div>
                <div className="card-sub">
                  Spread requests across different IPs. When an IP gets blocked (Cloudflare challenge, 403, 429, 503) BugMantri marks it as cooling down and instantly retries with another proxy from the pool.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="form-grid">
              <div className="field">
                <label className="label">Egress mode</label>
                <select className="select" value={s.proxy.mode} onChange={(e) => setProxy({ mode: e.target.value as SettingsShape['proxy']['mode'] })}>
                  <option value="direct">Direct — server IP only</option>
                  <option value="single">Single proxy</option>
                  <option value="rotate">Rotate through a proxy pool</option>
                </select>
              </div>
              <div className="field">
                <label className="label">Blocked-IP cooldown (seconds)</label>
                <input
                  className="input"
                  type="number"
                  min={10}
                  max={3600}
                  value={s.proxy.cooldownSec}
                  onChange={(e) => setProxy({ cooldownSec: Number(e.target.value) || 120 })}
                />
                <span className="hint">How long a blocked IP is skipped before it is tried again.</span>
              </div>
            </div>

            {s.proxy.mode === 'single' && (
              <div className="field">
                <label className="label">Proxy URL</label>
                <input
                  className="input"
                  placeholder="http://user:pass@host:port or socks5://host:port"
                  value={s.proxy.url}
                  onChange={(e) => setProxy({ url: e.target.value })}
                />
              </div>
            )}

            {s.proxy.mode === 'rotate' && (
              <>
                <div className="field">
                  <label className="label">Proxy pool — one per line ({s.proxy.proxies.length} loaded)</label>
                  <textarea
                    className="textarea mono"
                    style={{ minHeight: 150, fontSize: 12 }}
                    placeholder={'http://user:pass@host:port\nsocks5://host:port\n# Tor example: socks5://127.0.0.1:9050'}
                    value={s.proxy.proxies.join('\n')}
                    onChange={(e) => setProxy({ proxies: e.target.value.split('\n') })}
                  />
                  <span className="hint">
                    Supports http, https, socks4, socks5 (and socks5h). Lines starting with # are ignored. Each request picks the next healthy
                    proxy in round-robin; blocked ones cool down and are skipped.
                  </span>
                </div>
                <div className="row wrap" style={{ gap: 10 }}>
                  <button type="button" className="btn" onClick={loadFreeProxies} disabled={loadingFree}>
                    {loadingFree ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />} Load free proxy list
                  </button>
                  <button type="button" className="btn" onClick={() => testProxies(false)} disabled={proxyTesting}>
                    {proxyTesting ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />} Test proxies
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => testProxies(true)} disabled={proxyTesting}>
                    Check server IP
                  </button>
                </div>
                {proxyMsg && <span className="small faint">{proxyMsg}</span>}
                {directIp && (
                  <span className="row small" style={{ gap: 6 }}>
                    {directIp.ok ? <CheckCircle2 size={13} color="#46a758" /> : <XCircle size={13} color="#e5484d" />}
                    Server direct IP: {directIp.ok ? directIp.ip : 'unknown'} ({directIp.ms}ms)
                  </span>
                )}
                {proxyResults && (
                  <div className="evidence-block">
                    <div className="evidence-label" style={{ textTransform: 'none', letterSpacing: 0 }}>
                      Proxy test results ({proxyResults.filter((r) => r.ok).length}/{proxyResults.length} working)
                    </div>
                    <div className="evidence-pre">
                      {proxyResults
                        .map((r) => `${r.ok ? '✔' : '✘'} ${r.proxy}${r.ok ? ` → IP ${r.ip} (${r.ms}ms)` : ` — ${r.error || 'failed'}`}`)
                        .join('\n')}
                    </div>
                  </div>
                )}
              </>
            )}

            {s.proxy.mode !== 'rotate' && (
              <div className="row wrap" style={{ gap: 10 }}>
                <button type="button" className="btn btn-sm" onClick={() => testProxies(true)} disabled={proxyTesting}>
                  {proxyTesting ? <Loader2 size={12} className="spin" /> : null} Check server IP
                </button>
                {directIp && (
                  <span className="row small" style={{ gap: 6 }}>
                    {directIp.ok ? <CheckCircle2 size={13} color="#46a758" /> : <XCircle size={13} color="#e5484d" />}
                    Server egress IP: {directIp.ok ? directIp.ip : 'unknown'} ({directIp.ms}ms)
                  </span>
                )}
              </div>
            )}

            <div className="field" style={{ marginTop: 4 }}>
              <label className="label">User-Agent</label>
              <input className="input" value={s.userAgent} onChange={(e) => setS({ ...s, userAgent: e.target.value })} />
            </div>
            <Notice>
              No proxy pool? You can paste free proxies from public lists (“Load free proxy list”), or point a line at Tor
              (<span className="mono">socks5://127.0.0.1:9050</span>) — but note Tor exit nodes are often challenged by Cloudflare.
              Every audit logs which proxy served each request and reports each block → switch event in the console.
            </Notice>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <KeyRound size={16} color="#ff8a3d" />
              <div>
                <div className="card-title">Request identity</div>
                <div className="card-sub">Default egress details used when an audit doesn&apos;t override them.</div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 8 }}>
            <span className="small muted">
              Proxy mode: <strong>{s.proxy.mode === 'direct' ? 'Direct (server IP)' : s.proxy.mode === 'single' ? 'Single proxy' : `Rotation pool (${s.proxy.proxies.length} proxies)`}</strong>
              {s.proxy.mode === 'single' && s.proxy.url ? ` — ${s.proxy.url}` : ''}
            </span>
            <span className="faint small">Per-audit proxy override is available in the New Audit wizard under “Engine options”.</span>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Terminal size={16} color="#4c8dff" />
              <div>
                <div className="card-title">Server toolchain</div>
                <div className="card-sub">
                  Commands the engine executes itself — you never paste a terminal command. Nuclei and other optional tools unlock extra checks.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 10 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              {tools === null ? (
                <span className="faint small">Checking server tools…</span>
              ) : (
                <>
                  {requiredTools.map((t) => (
                    <span key={t} className={`badge ${tools[t] ? 'badge-ok' : 'badge-critical'}`}>
                      {t} · {tools[t] ? 'installed' : 'missing'}
                    </span>
                  ))}
                  {optionalTools.map((t) => (
                    <span key={t} className={`badge ${tools[t] ? 'badge-ok' : ''}`}>
                      {t} · {tools[t] ? 'installed' : 'not installed'}
                    </span>
                  ))}
                </>
              )}
            </div>
            <Notice>
              Optional tools are skipped gracefully when missing. On a Linux host (Render / VM) run{' '}
              <span className="mono">scripts/install-tools.sh</span> to download nuclei + subfinder automatically.
            </Notice>
          </div>
        </div>

        <div className="small faint">
          Looking for usage logs? See <Link href="/inference" className="link">Inference</Link>. Want a quick reference of everything? See{' '}
          <Link href="/arsenal" className="link">Arsenal &amp; Knowledge</Link>.
        </div>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
