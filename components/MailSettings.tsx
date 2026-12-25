'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, Save, Send, Mail } from 'lucide-react';
import { Notice } from '@/components/ui';

interface MailConfig {
  resendApiKey: string;
  mailFrom: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  webhook: string;
}

export default function MailSettings() {
  const [cfg, setCfg] = useState<MailConfig | null>(null);
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(true);

  useEffect(() => {
    fetch('/api/admin/mail')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.config) {
          setCfg(d.config);
          setConfigured(Boolean(d.configured));
        }
      })
      .catch(() => undefined);
  }, []);

  const save = async () => {
    if (!cfg) return;
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/admin/mail', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save mail settings');
      setCfg(d.config);
      setConfigured(Boolean(d.configured));
      setOk(true);
      setMsg('Mail settings saved. New signup notifications and password reset emails will use them immediately.');
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : 'Could not save mail settings');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setMsg('');
    try {
      const res = await fetch('/api/admin/mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test' }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not send the test email');
      if (d.ok) {
        setOk(true);
        setMsg(`Test email delivered to the administrator inbox via ${d.via}.`);
      } else {
        setOk(false);
        setMsg(`Test email not delivered (${d.via || 'no transport'}): ${d.detail || 'check the mail settings'}`);
      }
    } catch (e) {
      setOk(false);
      setMsg(e instanceof Error ? e.message : 'Could not send the test email');
    } finally {
      setTesting(false);
    }
  };

  if (!cfg) return <div className="faint small">Loading mail settings…</div>;

  return (
    <div className="card">
      <div className="card-head">
        <div className="row" style={{ gap: 8 }}>
          <Mail size={15} color="#9ec1ff" />
          <div>
            <div className="card-title">Email delivery</div>
            <div className="card-sub">
              Configure Resend or SMTP so signup notifications and password-reset emails are sent automatically. Settings saved here take precedence over
              Render environment variables and apply immediately — no redeploy needed.
            </div>
          </div>
        </div>
        <span className={`badge ${configured ? 'badge-ok' : 'badge-warn'}`}>
          {configured ? (
            <>
              <Check size={11} /> configured
            </>
          ) : (
            'not configured'
          )}
        </span>
      </div>
      <div className="card-body col" style={{ gap: 12 }}>
        {msg && <Notice kind={ok ? 'ok' : 'warn'}>{msg}</Notice>}

        <div className="card">
          <div className="card-body col" style={{ gap: 8 }}>
            <strong style={{ fontSize: 12.5 }}>Resend (recommended for arbitrary recipients)</strong>
            <div className="faint small">
              Create a key at https://resend.com/api-keys. To email arbitrary users (password resets) the “from” domain must be verified in Resend. Without a
              verified domain, notifications to the administrator can still use the Resend test sender.
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="label">Resend API key</label>
                <input
                  className="input"
                  type="password"
                  placeholder="re_…"
                  value={cfg.resendApiKey}
                  onChange={(e) => setCfg({ ...cfg, resendApiKey: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="label">From address (MAIL_FROM)</label>
                <input
                  className="input"
                  placeholder="BugMantri <alerts@yourdomain.com>"
                  value={cfg.mailFrom}
                  onChange={(e) => setCfg({ ...cfg, mailFrom: e.target.value })}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-body col" style={{ gap: 8 }}>
            <strong style={{ fontSize: 12.5 }}>SMTP (e.g. Gmail App Password)</strong>
            <div className="faint small">
              For Gmail use host smtp.gmail.com, port 465, your Gmail address and a 16-character App Password (Google Account → Security → 2-Step Verification →
              App passwords). SMTP can deliver password-reset emails to any recipient.
            </div>
            <div className="form-grid">
              <div className="field">
                <label className="label">SMTP host</label>
                <input className="input" value={cfg.smtpHost} onChange={(e) => setCfg({ ...cfg, smtpHost: e.target.value })} />
              </div>
              <div className="field">
                <label className="label">SMTP port</label>
                <input
                  className="input"
                  type="number"
                  value={cfg.smtpPort}
                  onChange={(e) => setCfg({ ...cfg, smtpPort: Number(e.target.value) || 465 })}
                />
              </div>
              <div className="field">
                <label className="label">SMTP username</label>
                <input className="input" placeholder="you@gmail.com" value={cfg.smtpUser} onChange={(e) => setCfg({ ...cfg, smtpUser: e.target.value })} />
              </div>
              <div className="field">
                <label className="label">SMTP password / App Password</label>
                <input
                  className="input"
                  type="password"
                  placeholder="16-character app password"
                  value={cfg.smtpPass}
                  onChange={(e) => setCfg({ ...cfg, smtpPass: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="label">SMTP From (optional)</label>
                <input className="input" placeholder="defaults to SMTP username" value={cfg.smtpFrom} onChange={(e) => setCfg({ ...cfg, smtpFrom: e.target.value })} />
              </div>
              <div className="field">
                <label className="label">Admin webhook (optional)</label>
                <input
                  className="input"
                  placeholder="https://… JSON POST fallback"
                  value={cfg.webhook}
                  onChange={(e) => setCfg({ ...cfg, webhook: e.target.value })}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? <Loader2 size={13} className="spin" /> : <Save size={13} />} Save mail settings
          </button>
          <button type="button" className="btn" onClick={test} disabled={testing}>
            {testing ? <Loader2 size={13} className="spin" /> : <Send size={13} />} Send test email
          </button>
          <span className="faint small">The test is delivered to the administrator inbox.</span>
        </div>
      </div>
    </div>
  );
}
