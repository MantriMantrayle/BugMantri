'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Bug, Eye, EyeOff, Loader2, KeyRound } from 'lucide-react';

function ResetPasswordInner() {
  const params = useSearchParams();
  const token = params.get('token') || '';
  const [checking, setChecking] = useState(true);
  const [valid, setValid] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) {
      setChecking(false);
      return;
    }
    fetch(`/api/auth/reset?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((d) => {
        setValid(Boolean(d.valid));
        if (d.email) setEmail(d.email);
      })
      .catch(() => setValid(false))
      .finally(() => setChecking(false));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirmPw) {
      setError('The two passwords do not match');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not reset the password');
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the password');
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
            <div style={{ fontSize: 18, fontWeight: 700 }}>Choose a new password</div>
            {email && (
              <div className="faint small" style={{ marginTop: 4 }}>
                Resetting the password for {email}
              </div>
            )}
          </div>

          {checking ? (
            <div className="row small faint" style={{ gap: 8 }}>
              <Loader2 size={14} className="spin" /> Checking your reset link…
            </div>
          ) : done ? (
            <>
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
                Password updated. You can sign in with your new password now.
              </div>
              <Link href="/login" className="btn btn-primary" style={{ justifyContent: 'center', padding: '10px 14px' }}>
                Go to sign in
              </Link>
            </>
          ) : !valid ? (
            <>
              <div className="small" style={{ color: '#ff8c90' }}>
                This reset link is invalid, already used, or has expired.
              </div>
              <Link href="/forgot-password" className="btn" style={{ justifyContent: 'center', padding: '10px 14px' }}>
                Request a new link
              </Link>
              <div className="center small muted">
                <Link href="/login" className="link">
                  Back to sign in
                </Link>
              </div>
            </>
          ) : (
            <form onSubmit={submit} className="col" style={{ gap: 12 }}>
              <div className="field">
                <label className="label" htmlFor="new-password">
                  New password
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="new-password"
                    className="input"
                    type={show ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters, letters + numbers"
                    autoComplete="new-password"
                    style={{ paddingRight: 38, width: '100%' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShow((v) => !v)}
                    aria-label={show ? 'Hide password' : 'Show password'}
                    style={{
                      position: 'absolute',
                      right: 6,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      padding: 6,
                      color: 'var(--text-3)',
                      cursor: 'pointer',
                      display: 'flex',
                    }}
                  >
                    {show ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <span className="hint">At least 8 characters, including a letter and a number.</span>
              </div>
              <div className="field">
                <label className="label" htmlFor="confirm-password">
                  Confirm password
                </label>
                <input
                  id="confirm-password"
                  className="input"
                  type={show ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  placeholder="Repeat the new password"
                  autoComplete="new-password"
                />
              </div>
              {error && (
                <div style={{ color: '#ff8c90', fontSize: 12 }} role="alert">
                  {error}
                </div>
              )}
              <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center', padding: '10px 14px' }} disabled={busy}>
                {busy ? <Loader2 size={14} className="spin" /> : <KeyRound size={14} />} Update password
              </button>
            </form>
          )}
        </div>

        <div className="center small faint" style={{ marginTop: 14 }}>
          <Link href="/login" className="link">
            ← Back to sign in
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="auth-wrap">Loading…</div>}>
      <ResetPasswordInner />
    </Suspense>
  );
}
