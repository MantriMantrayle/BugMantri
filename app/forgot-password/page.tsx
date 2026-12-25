'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bug, Loader2, Mail } from 'lucide-react';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSent('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not request a reset');
      setSent(
        d.message ||
          'If an account exists for that email, a password reset has been requested. The administrator will share your reset link with you.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request a reset');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div style={{ width: '100%', maxWidth: 400 }}>
        <Link href="/" className="row" style={{ justifyContent: 'center', marginBottom: 18, gap: 10 }}>
          <span className="brand-mark">
            <Bug size={18} strokeWidth={2.4} />
          </span>
          <span style={{ fontWeight: 700, fontSize: 16 }}>BugMantri</span>
        </Link>

        <div className="auth-card">
          <div>
            <div style={{ fontSize: 18, fontWeight: 700 }}>Forgot password</div>
            <div className="faint small" style={{ marginTop: 4 }}>
              Enter the email you signed up with. A single-use reset link (valid 30 minutes) is created for your account.
            </div>
          </div>

          {sent && (
            <div
              role="status"
              style={{
                border: '1px solid rgba(143,221,159,0.35)',
                background: 'rgba(143,221,159,0.08)',
                color: '#8fdd9f',
                borderRadius: 9,
                padding: '9px 12px',
                fontSize: 12,
                lineHeight: 1.5,
              }}
            >
              {sent}
            </div>
          )}

          <form onSubmit={submit} className="col" style={{ gap: 12 }}>
            <div className="field">
              <label className="label" htmlFor="forgot-email">
                Email
              </label>
              <input
                id="forgot-email"
                className="input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
              />
            </div>
            {error && (
              <div style={{ color: '#ff8c90', fontSize: 12 }} role="alert">
                {error}
              </div>
            )}
            <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '10px 14px' }} disabled={busy}>
              {busy ? <Loader2 size={14} className="spin" /> : <Mail size={14} />} Request password reset
            </button>
          </form>

          <div className="center small muted" style={{ gap: 6 }}>
            Remembered it?{' '}
            <Link href="/login" className="link">
              Back to sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
