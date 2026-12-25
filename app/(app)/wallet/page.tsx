'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Wallet, Plus, RotateCcw } from 'lucide-react';
import { formatDate } from '@/lib/helpers';
import { Empty } from '@/components/ui';

interface WalletData {
  balance: number;
  currency: string;
  spent: number;
  topups: { at: string; amount: number; note: string }[];
}
interface UsageRow {
  id: string;
  name: string;
  at: string;
  amount: number;
  requests: number;
}

export default function WalletPage() {
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [usage, setUsage] = useState<UsageRow[]>([]);

  const load = useCallback(() => {
    fetch('/api/wallet')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setWallet(d.wallet);
          setUsage(d.usage || []);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const post = async (body: Record<string, unknown>) => {
    await fetch('/api/wallet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    load();
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Wallet</div>
          <div className="page-sub">Simulated credit — BugMantri charges $0.002 per request in demo credits. No real payment is taken.</div>
        </div>
      </div>

      <div className="page-content" style={{ maxWidth: 900 }}>
        <div className="card">
          <div className="card-body row wrap" style={{ gap: 20, alignItems: 'center' }}>
            <span
              style={{
                width: 46,
                height: 46,
                borderRadius: 12,
                background: 'rgba(247,107,21,0.12)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Wallet size={22} color="#ff8a3d" />
            </span>
            <div className="grow">
              <div className="stat-label">Available balance</div>
              <div style={{ fontSize: 32, fontWeight: 700, letterSpacing: '-0.02em' }}>
                {wallet ? `$${wallet.balance.toFixed(2)}` : '—'}
                <span className="faint small" style={{ fontWeight: 500, marginLeft: 8 }}>
                  {wallet?.currency || 'USD'}
                </span>
              </div>
              <div className="faint small">Spent so far: ${wallet ? wallet.spent.toFixed(2) : '0.00'}</div>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {[10, 25, 50].map((amt) => (
                <button key={amt} type="button" className="btn" onClick={() => post({ action: 'topup', amount: amt })}>
                  <Plus size={13} /> ${amt}
                </button>
              ))}
              <button type="button" className="btn btn-ghost" onClick={() => post({ action: 'reset' })}>
                <RotateCcw size={13} /> Reset demo
              </button>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Usage</div>
              <div className="card-sub">Credit consumed by each audit run.</div>
            </div>
          </div>
          <div className="card-body" style={{ padding: '8px 0 0' }}>
            {usage.length === 0 ? (
              <Empty title="No usage yet" sub="Credit is charged when an audit completes." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Audit</th>
                      <th>Date</th>
                      <th>Requests</th>
                      <th>Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <Link href={`/audits/${u.id}`} className="link" style={{ fontWeight: 600 }}>
                            {u.name}
                          </Link>
                        </td>
                        <td className="faint small">{formatDate(u.at)}</td>
                        <td>{u.requests}</td>
                        <td>${u.amount.toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {wallet && wallet.topups.length > 0 && (
          <div className="card">
            <div className="card-head">
              <div className="card-title">Top-ups</div>
            </div>
            <div className="card-body col" style={{ gap: 6 }}>
              {wallet.topups.map((t, i) => (
                <div key={i} className="row-between small">
                  <span className="muted">
                    +${t.amount.toFixed(2)} · {t.note}
                  </span>
                  <span className="faint">{formatDate(t.at)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
