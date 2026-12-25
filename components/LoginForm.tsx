'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Bug, Eye, EyeOff, Loader2 } from 'lucide-react';

export default function LoginForm() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingMsg, setPendingMsg] = useState('');

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError('');
    setPendingMsg('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPendingMsg('');
    setBusy(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'register' ? { email, password, name } : { email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Something went wrong');
      if (data.pending) {
        setPendingMsg(
          'Account created. Your access is waiting for approval from the administrator — you can sign in as soon as it is approved.'
        );
        setMode('login');
        setPassword('');
        setBusy(false);
        return;
      }
      router.push('/overview');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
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
            <div style={{ fontSize: 18, fontWeight: 700 }}>
              {mode === 'login' ? 'Welcome back' : 'Create your account'}
            </div>
            <div className="faint small" style={{ marginTop: 4 }}>
              {mode === 'login' ? 'Sign in to run and review audits.' : 'One account for your BugMantri workspace.'}
            </div>
          </div>

          {pendingMsg && (
            <div
              role="status"
              style={{
                border: '1px solid rgba(226,181,62,0.35)',
                background: 'rgba(226,181,62,0.08)',
                color: '#ecc35a',
                borderRadius: 9,
                padding: '9px 12px',
                fontSize: 12,
                lineHeight: 1.5,
              }}
            >
              {pendingMsg}
            </div>
          )}

          <form onSubmit={submit} className="col" style={{ gap: 12 }}>
            {mode === 'register' && (
              <div className="field">
                <label className="label" htmlFor="auth-name">
                  Name
                </label>
                <input
                  id="auth-name"
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                />
              </div>
            )}
            <div className="field">
              <label className="label" htmlFor="auth-email">
                Email
              </label>
              <input
                id="auth-email"
                className="input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="auth-password">
                Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="auth-password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 8 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters, letters + numbers' : 'Your password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  style={{ paddingRight: 38, width: '100%' }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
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
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              {mode === 'register' && (
                <span className="hint">At least 8 characters, including a letter and a number.</span>
              )}
              {mode === 'login' && (
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <Link href="/forgot-password" className="link small">
                    Forgot password?
                  </Link>
                </div>
              )}
            </div>

            {error && (
              <div style={{ color: '#ff8c90', fontSize: 12 }} role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              style={{ justifyContent: 'center', padding: '10px 14px' }}
              disabled={busy}
            >
              {busy && <Loader2 size={14} className="spin" />}
              {mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
            {mode === 'register' && (
              <span className="hint" style={{ textAlign: 'center' }}>
                New accounts need approval from the administrator before they can sign in.
              </span>
            )}
          </form>

          <div className="center small muted" style={{ gap: 6 }}>
            {mode === 'login' ? (
              <>
                New here?{' '}
                <button
                  type="button"
                  className="link"
                  style={{ background: 'none', border: 'none', padding: 0 }}
                  onClick={() => switchMode('register')}
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  className="link"
                  style={{ background: 'none', border: 'none', padding: 0 }}
                  onClick={() => switchMode('login')}
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>

        <div className="center small faint" style={{ marginTop: 14 }}>
          <Link href="/" className="link">
            ← Back to site
          </Link>
        </div>
      </div>
    </div>
  );
}
