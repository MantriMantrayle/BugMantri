import * as store from './store';
import type { Audit, Schedule } from './types';
import { nowIso } from './helpers';
import { getRunner } from './engine/runner';
import { buildScope, defaultAuditOptions, normalizeTargetUrl } from './audits';
import { syncAllPrograms } from './programs';
import { hermesTick } from './engine/hermes';

const PROGRAM_SYNC_EVERY_MS = 6 * 60 * 60 * 1000;

declare global {
  // eslint-disable-next-line no-var
  var __bmSchedulerTimer: ReturnType<typeof setInterval> | undefined;
  // eslint-disable-next-line no-var
  var __bmProgramSyncAt: number | undefined;
  // eslint-disable-next-line no-var
  var __bmSchedulerBusy: boolean | undefined;
}

export function ensureScheduler(): void {
  if (globalThis.__bmSchedulerTimer) return;
  globalThis.__bmSchedulerTimer = setInterval(() => {
    void tick().catch((err) => console.error('[scheduler] tick failed', err));
  }, 20_000);
  // Run one pass shortly after boot
  setTimeout(() => {
    void tick().catch(() => undefined);
  }, 3000);
}

export async function tick(): Promise<void> {
  if (globalThis.__bmSchedulerBusy) return;
  globalThis.__bmSchedulerBusy = true;
  try {
    // Background Program Monitor sync (every 6h) — keeps the target-change feed fresh
    if (!globalThis.__bmProgramSyncAt || Date.now() - globalThis.__bmProgramSyncAt > PROGRAM_SYNC_EVERY_MS) {
      globalThis.__bmProgramSyncAt = Date.now();
      void syncAllPrograms().catch((err) => console.error('[scheduler] program sync failed', err));
    }

    const schedules = await store.all<Schedule>('schedules');
    // Scheduled Hermes Agent background tasks
    void hermesTick().catch((err) => console.error('[scheduler] hermes tick failed', err));
    const now = Date.now();
    for (const s of schedules) {
      if (!s.enabled) continue;
      const next = s.nextRunAt ? new Date(s.nextRunAt).getTime() : 0;
      if (!next) {
        await store.update<Schedule>('schedules', s.id, {
          nextRunAt: new Date(now + Math.max(1, s.intervalMinutes) * 60_000).toISOString(),
        });
        continue;
      }
      if (next > now) continue;

      // Due → create and start a fresh audit from the schedule template
      try {
        const targetUrl = normalizeTargetUrl(s.targetUrl);
        const scope = buildScope({
          targetUrl,
          scopeText: s.scopeText,
          outOfScopeText: s.outOfScopeText,
        });
        const audit: Audit = {
          id: globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}`,
          userId: s.userId,
          name: `${s.name} (scheduled)`,
          targetUrl,
          scopeText: s.scopeText || '',
          outOfScopeText: s.outOfScopeText || '',
          description: s.description || '',
          scope,
          options: defaultAuditOptions(s.options),
          status: 'queued',
          progress: 0,
          phase: 'Queued',
          continuous: s.continuous,
          scheduleMinutes: s.intervalMinutes,
          authorizationConfirmed: true,
          createdAt: nowIso(),
          trigger: s.continuous ? 'continuous' : 'schedule',
        };
        await store.insert('audits', audit);
        await store.update<Schedule>('schedules', s.id, {
          lastRunAt: nowIso(),
          nextRunAt: new Date(Date.now() + Math.max(1, s.intervalMinutes) * 60_000).toISOString(),
        });
        await getRunner().start(audit.id);
      } catch (err) {
        console.error('[scheduler] failed to start schedule', s.id, err);
        await store.update<Schedule>('schedules', s.id, {
          nextRunAt: new Date(Date.now() + Math.max(1, s.intervalMinutes) * 60_000).toISOString(),
        });
      }
    }
  } finally {
    globalThis.__bmSchedulerBusy = false;
  }
}
