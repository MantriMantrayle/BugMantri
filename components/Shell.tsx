'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  LayoutGrid,
  ListChecks,
  ShieldAlert,
  Globe,
  Terminal,
  Brain,
  FileSearch,
  FileText,
  CalendarClock,
  RefreshCw,
  Network,
  Settings as SettingsIcon,
  ChevronsLeft,
  ChevronsRight,
  LogOut,
  Bug,
  Plus,
  BookOpen,
  Radar,
  Users,
  Bot,
  Cpu,
  Library,
} from 'lucide-react';

const SECTIONS = [
  {
    label: 'Workspace',
    items: [
      { href: '/overview', label: 'Overview', icon: LayoutGrid },
      { href: '/audits', label: 'Audits', icon: ListChecks },
      { href: '/findings', label: 'Findings', icon: ShieldAlert },
      { href: '/assets', label: 'Assets', icon: Globe },
      { href: '/documents', label: 'Documents', icon: FileText },
      { href: '/console', label: 'Console', icon: Terminal },
      { href: '/inference', label: 'Inference', icon: Brain },
    ],
  },
  {
    label: 'Automation',
    items: [
      { href: '/hermes', label: 'Hermes Agent', icon: Bot },
      { href: '/code-reviews', label: 'Code Reviews', icon: FileSearch },
      { href: '/scheduled', label: 'Scheduled Audits', icon: CalendarClock },
      { href: '/continuous', label: 'Continuous testing', icon: RefreshCw },
      { href: '/graph', label: 'Attack Graph', icon: Network },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { href: '/programs', label: 'Program Monitor', icon: Radar },
      { href: '/arsenal', label: 'Arsenal & Knowledge', icon: BookOpen },
      { href: '/agents', label: 'AI & Agents', icon: Cpu },
      { href: '/resources', label: 'Resources & Labs', icon: Library },
    ],
  },
  {
    label: 'Account',
    items: [{ href: '/settings', label: 'Settings', icon: SettingsIcon }],
  },
];

function deviceInfo() {
  try {
    return {
      screen: `${window.screen.width}x${window.screen.height}`,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      lang: navigator.language || '',
      platform: (navigator as Navigator & { platform?: string }).platform || '',
      cores: navigator.hardwareConcurrency || 0,
      memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0,
      ua: navigator.userAgent || '',
    };
  } catch {
    return {};
  }
}

export default function Shell({
  user,
  children,
}: {
  user: { name: string; email: string; role?: string };
  children: React.ReactNode;
}) {
  const isAdmin = user.role === 'admin';
  const sections = SECTIONS.map((sec) =>
    sec.label === 'Account' && isAdmin
      ? { ...sec, items: [{ href: '/admin', label: 'Admin Dashboard', icon: Users }, ...sec.items] }
      : sec
  );
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [wallet, setWallet] = useState<number | null>(null);
  const [running, setRunning] = useState(0);
  const visibleSince = useRef<number>(Date.now());

  useEffect(() => {
    fetch('/api/stats')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.stats) {
          setWallet(d.stats.wallet);
          setRunning(d.stats.status?.running || 0);
        }
      })
      .catch(() => undefined);
  }, [pathname]);

  // Activity tracking for the admin dashboard: page views + active screen time + device info.
  useEffect(() => {
    const send = (payload: Record<string, unknown>) => {
      try {
        void fetch('/api/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, device: deviceInfo() }),
          keepalive: true,
        }).catch(() => undefined);
      } catch {
        /* ignore */
      }
    };
    visibleSince.current = Date.now();
    send({ type: 'page', path: pathname });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') visibleSince.current = Date.now();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      const seconds = Math.min(85, Math.max(0, Math.round((now - visibleSince.current) / 1000)));
      if (seconds <= 0) return;
      visibleSince.current = now;
      send({ type: 'heartbeat', path: pathname, seconds });
    }, 30_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(timer);
    };
  }, [pathname]);

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  const initials = (user.name || user.email || 'U')
    .split(/[\s@.]+/)
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/');

  return (
    <div className="shell">
      <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
        <Link href="/overview" className="brand">
          <span className="brand-mark">
            <Bug size={18} strokeWidth={2.4} />
          </span>
          <span className="brand-name">BugMantri</span>
        </Link>

        {sections.map((sec) => (
          <div key={sec.label}>
            <div className="side-section">{sec.label}</div>
            <nav className="nav">
              {sec.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <Link key={item.href} href={item.href} className={`nav-item ${active ? 'active' : ''}`} title={item.label}>
                    <Icon />
                    <span className="nav-label">{item.label}</span>
                    {item.href === '/audits' && running > 0 && !collapsed && <span className="nav-badge">{running} LIVE</span>}
                  </Link>
                );
              })}
            </nav>
          </div>
        ))}

        <div className="sidebar-bottom">
          <button type="button" className="collapse-btn" onClick={() => setCollapsed((c) => !c)}>
            {collapsed ? <ChevronsRight size={14} /> : <ChevronsLeft size={14} />}
            <span className="collapse-text">Collapse</span>
          </button>

          <div className="wallet-card">
            <div className="wallet-card-head">
              <span>Wallet</span>
              <Link href="/wallet" className="link" style={{ fontSize: 10 }}>
                Manage
              </Link>
            </div>
            <div className="wallet-amount">{wallet === null ? '—' : `$${wallet.toFixed(2)}`}</div>
            <div className="wallet-note">Simulated credit. Real scans cost $0 — bring your own free LLM key.</div>
            <Link href="/wallet" className="wallet-topup">
              <Plus size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
              Top up
            </Link>
          </div>

          <div className="user-chip">
            <div className="user-avatar">{initials}</div>
            <div className="user-chip-text">
              <div className="user-chip-name">{user.name}</div>
              <div className="user-chip-sub">{isAdmin ? 'Administrator' : 'Free plan · BYO LLM'}</div>
            </div>
            <button type="button" className="logout-btn" title="Sign out" onClick={logout}>
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      <main className={`main ${collapsed ? 'collapsed' : ''}`}>{children}</main>
    </div>
  );
}
