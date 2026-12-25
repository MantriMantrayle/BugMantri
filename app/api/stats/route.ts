import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { hostOf } from '@/lib/helpers';
import { ensureScheduler } from '@/lib/scheduler';
import { getWallet } from '@/lib/wallet';
import { userOwns } from '@/lib/tenancy';
import type { Audit, Finding } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  ensureScheduler();

  const audits = (await store.all<Audit>('audits')).filter((a) => userOwns(g.user.id, a));
  const ownedIds = new Set(audits.map((a) => a.id));
  const findings = (await store.all<Finding>('findings')).filter((f) => ownedIds.has(f.auditId));
  const wallet = await getWallet(g.user.id);

  const vulns = findings.filter((f) => f.category !== 'recon');
  const sev = (s: string) => vulns.filter((f) => f.severity === s).length;
  const weekAgo = Date.now() - 7 * 86_400_000;
  const weekFindings = vulns.filter((f) => new Date(f.createdAt).getTime() >= weekAgo);

  const completed = audits.filter((a) => a.status === 'completed');
  const durations = completed.map((a) => a.durationMs || 0).filter((d) => d > 0);
  const avgDurationMs = durations.length ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length) : 0;

  const recent = [...audits]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 6)
    .map((a) => ({
      id: a.id,
      name: a.name,
      targetUrl: a.targetUrl,
      status: a.status,
      findings: findings.filter((f) => f.auditId === a.id && f.category !== 'recon').length,
      durationMs: a.durationMs,
      createdAt: a.createdAt,
      startedAt: a.startedAt,
    }));

  return Response.json({
    stats: {
      totalAudits: audits.length,
      vulnerabilities: sev('critical') + sev('high') + sev('medium') + sev('low'),
      criticalOpen: vulns.filter((f) => f.severity === 'critical' && f.status === 'open').length,
      newThisWeek: weekFindings.length,
      targetsScanned: new Set(audits.map((a) => hostOf(a.targetUrl))).size,
      wallet: wallet.balance,
      severity: {
        critical: sev('critical'),
        high: sev('high'),
        medium: sev('medium'),
        low: sev('low'),
        info: sev('info'),
      },
      status: {
        completed: completed.length,
        running: audits.filter((a) => a.status === 'running').length,
        failed: audits.filter((a) => a.status === 'failed').length,
        stopped: audits.filter((a) => a.status === 'stopped').length,
      },
      avgDurationMs,
      auditCount: audits.length,
    },
    recent,
  });
}
