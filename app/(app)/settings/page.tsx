'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Brain, CheckCircle2, XCircle, KeyRound, Terminal, Save, Loader2, PlugZap, Bot } from 'lucide-react';
import { Notice } from '@/components/ui';

interface SettingsShape {
  llm: { baseUrl: string; apiKey: string; model: string };
  proxy: { mode: 'direct' | 'proxy'; url: string };
  userAgent: string;
  agent: { enabled: boolean; maxSteps: number };
}

export default function SettingsPage() {
  const [s, setS] = useState<SettingsShape | null>(null);
  const [tools, setTools] = useState<Record<string, boolean> | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [toast, setToast] = useState('');
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setS(d.settings))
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

  const save = async () => {
    if (!s) return;
    setSaving(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(s),
      });
      if (res.ok) {
        flash('Settings saved');
      } else {
        flash('Could not save settings');
      }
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

  const preset = (baseUrl: string, model: string) => {
    if (!s) return;
    setS({ ...s, llm: { ...s.llm, baseUrl, model } });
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
          <div className="page-sub">LLM provider, egress proxy, user-agent and server toolchain.</div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? <Loader2 size={13} className="spin" /> : <Save size={13} />} Save
          </button>
        </div>
      </div>

      <div className="page-content" style={{ maxWidth: 900 }}>
        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <Brain size={16} color="#c4b5fd" />
              <div>
                <div className="card-title">AI model (OpenAI-compatible)</div>
                <div className="card-sub">
                  Works with TokenRouter, OpenRouter, DeepSeek, Groq or local Ollama. Without a key, all deterministic checks still run.
                </div>
              </div>
            </div>
          </div>
          <div className="card-body col" style={{ gap: 12 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => preset('https://api.tokenrouter.com/v1', 'deepseek/deepseek-v4.1-flash-1214-free')}
              >
                TokenRouter · DeepSeek (free)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => preset('https://api.tokenrouter.com/v1', 'deepseek/deepseek-v4.1-flash-1214')}
              >
                TokenRouter · DeepSeek
              </button>
              <button type="button" className="btn btn-sm" onClick={() => preset('https://api.tokenrouter.com/v1', 'z-ai/glm-5.3-flash')}>
                TokenRouter · GLM 5.3 Flash
              </button>
              <button type="button" className="btn btn-sm" onClick={() => preset('https://openrouter.ai/api/v1', 'deepseek/deepseek-chat')}>
                OpenRouter · DeepSeek
              </button>
              <button type="button" className="btn btn-sm" onClick={() => preset('https://api.deepseek.com/v1', 'deepseek-chat')}>
                DeepSeek official
              </button>
              <button type="button" className="btn btn-sm" onClick={() => preset('http://localhost:11434/v1', 'deepseek-r1:7b')}>
                Ollama (local)
              </button>
              <span className="faint small">
                TokenRouter base URL: <span className="mono">https://api.tokenrouter.com/v1</span> (model names as listed on tokenrouter.com/models, e.g.{' '}
                <span className="mono">deepseek/deepseek-v4.1-flash-1214-free</span>). If the key is valid but not allowed to use that model, TokenRouter
                answers <span className="mono">403 model_access_denied</span> — enable the model for the key in TokenRouter Console → API Keys, or pick
                another model. Use “Test connection” to verify.
              </span>
            </div>

            <div className="form-grid">
              <div className="field">
                <label className="label">Base URL</label>
                <input
                  className="input"
                  placeholder="https://api.tokenrouter.com/v1"
                  value={s.llm.baseUrl}
                  onChange={(e) => setS({ ...s, llm: { ...s.llm, baseUrl: e.target.value } })}
                />
              </div>
              <div className="field">
                <label className="label">Model</label>
                <input
                  className="input"
                  placeholder="deepseek/deepseek-v4.1-flash-1214-free"
                  value={s.llm.model}
                  onChange={(e) => setS({ ...s, llm: { ...s.llm, model: e.target.value } })}
                />
              </div>
            </div>
            <div className="field">
              <label className="label">API key</label>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input"
                  type={showKey ? 'text' : 'password'}
                  placeholder="sk-…"
                  value={s.llm.apiKey}
                  onChange={(e) => setS({ ...s, llm: { ...s.llm, apiKey: e.target.value } })}
                />
                <button type="button" className="btn btn-sm" onClick={() => setShowKey((v) => !v)}>
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
              <span className="hint">
                Stored server-side in the app data folder. A key saved here overrides the host's LLM_API_KEY / LLM_API_BASE env vars — so you can rotate keys without touching the server.
              </span>
            </div>

            <div className="row wrap" style={{ gap: 10 }}>
              <button type="button" className="btn" onClick={test} disabled={testing || !s.llm.apiKey}>
                {testing ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />} Test connection
              </button>
              {testResult && (
                <span className="row small" style={{ gap: 6, color: testResult.ok ? '#8fdd9f' : '#ff8c90' }}>
                  {testResult.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  {testResult.message}
                </span>
              )}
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
              <KeyRound size={16} color="#ff8a3d" />
              <div>
                <div className="card-title">Egress & requests</div>
                <div className="card-sub">Where probes come from. Use an HTTP/SOCKS proxy to change the scan IP.</div>
              </div>
            </div>
          </div>
          <div className="card-body">
            <div className="form-grid">
              <div className="field">
                <label className="label">Proxy mode</label>
                <select
                  className="select"
                  value={s.proxy.mode}
                  onChange={(e) => setS({ ...s, proxy: { ...s.proxy, mode: e.target.value as 'direct' | 'proxy' } })}
                >
                  <option value="direct">Direct (server IP)</option>
                  <option value="proxy">Proxy</option>
                </select>
              </div>
              <div className="field">
                <label className="label">Proxy URL</label>
                <input
                  className="input"
                  placeholder="http://user:pass@host:port · socks5://host:port"
                  value={s.proxy.url}
                  onChange={(e) => setS({ ...s, proxy: { ...s.proxy, url: e.target.value } })}
                />
              </div>
            </div>
            <div className="field" style={{ marginTop: 12 }}>
              <label className="label">User-Agent</label>
              <input className="input" value={s.userAgent} onChange={(e) => setS({ ...s, userAgent: e.target.value })} />
            </div>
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
          Looking for usage logs? See <Link href="/inference" className="link">Inference</Link>.
        </div>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
