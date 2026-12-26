import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import * as store from '../store';
import { logDir } from '../store';
import { getSettings } from '../settings';
import { nowIso, uid } from '../helpers';
import type { Audit, Asset, Finding, LogEntry, Severity } from '../types';
import type { CheckContext, CheckModule, NewFinding } from './context';
import { createContext } from './context';
import { HttpClient } from './http';
import { MODULES } from './checks';
import { correlateFindings } from './correlate';
import { runExploitAgent } from './agent';
import { checkDuplicate } from './duplicate';
import { chainAnalysisAI, llmConfigured, poolSize, summarizeAuditAI, triageFindingAI } from '../llm';
import { isHostInScope, parseScopeText } from '../scope';
import { ProxyRotator } from './proxy';
import { buildTemplateReport } from './report';
import { logActivity } from '../activity';
import { BrowserCollector } from './browser';
import { finalizeFinding, applyTriageAndPolicy } from './policy';
import { proveFindingsBatch, proofPatch } from './prover';

declare global {
  // eslint-disable-next-line no-var
  var __bmBus: EventEmitter | undefined;
  // eslint-disable-next-line no-var
  var __bmRunner: Runner | undefined;
}

export function bus(): EventEmitter {
  if (!globalThis.__bmBus) {
    const em = new EventEmitter();
    em.setMaxListeners(200);
    globalThis.__bmBus = em;
  }
  return globalThis.__bmBus;
}

export function getRunner(): Runner {
  if (!globalThis.__bmRunner) globalThis.__bmRunner = new Runner();
  return globalThis.__bmRunner;
}

const SEV_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

type TechStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error';
interface TechState {
  id: string;
  name: string;
  status: TechStatus;
  findings: number;
}

export class Runner {
  private jobs = new Map<string, AbortController>();

  isRunning(id: string): boolean {
    return this.jobs.has(id);
  }

  async start(auditId: string): Promise<{ ok: boolean; error?: string }> {
    if (this.jobs.has(auditId)) return { ok: true };
    const audit = (await store.all<Audit>('audits')).find((a) => a.id === auditId);
    if (!audit) return { ok: false, error: 'Audit not found' };
    const controller = new AbortController();
    this.jobs.set(auditId, controller);
    void this.execute(audit, controller)
      .catch((err) => console.error('[runner] fatal', err))
      .finally(() => this.jobs.delete(auditId));
    return { ok: true };
  }

  async stop(auditId: string): Promise<void> {
    const ctrl = this.jobs.get(auditId);
    if (ctrl) {
      ctrl.abort();
    } else {
      await store.update<Audit>('audits', auditId, { status: 'stopped', phase: 'Stopped', finishedAt: nowIso() });
    }
  }

  private async execute(auditInput: Audit, controller: AbortController): Promise<void> {
    const auditId = auditInput.id;
    const startMs = Date.now();
    const aborted = () => controller.signal.aborted;
    const log = (type: LogEntry['type'], msg: string) => {
      const entry: LogEntry = { ts: nowIso(), auditId, type, msg };
      store.appendLog(auditId, entry);
      bus().emit(`audit:${auditId}`, { type: 'log', entry });
    };
    const emitAudit = (audit: Audit) => bus().emit(`audit:${auditId}`, { type: 'audit', audit });
    const patchAudit = async (patch: Partial<Audit>): Promise<Audit | null> => {
      const updated = await store.update<Audit>('audits', auditId, patch);
      if (updated) emitAudit(updated);
      return updated;
    };

    let summaryText: string | undefined;
    let smartIntel: string[] | undefined;
    let browserCollector: BrowserCollector | null = null;

    try {
      // Fresh state for (re)runs
      await store.replaceAll(
        'findings',
        (await store.all<Finding>('findings')).filter((f) => f.auditId !== auditId)
      );
      await store.replaceAll(
        'assets',
        (await store.all<Asset>('assets')).filter((a) => a.auditId !== auditId)
      );
      try {
        fs.writeFileSync(path.join(logDir(), `${auditId}.jsonl`), '');
      } catch {
        /* ignore */
      }

      // Scope
      let scope = auditInput.scope;
      if ((!scope || !scope.inScope || scope.inScope.length === 0) && auditInput.scopeText?.trim()) {
        scope = parseScopeText(auditInput.scopeText);
      }
      if (!scope || !scope.inScope) scope = { inScope: [], outOfScope: [], notes: '', source: 'auto' };
      if (!scope.inScope.length) scope.inScope = [new URL(auditInput.targetUrl).hostname];

      const targetHost = new URL(auditInput.targetUrl).hostname;
      if (!isHostInScope(targetHost, scope)) {
        throw new Error(
          `Target ${targetHost} is outside the in-scope list (${scope.inScope.join(', ')}). Add it to in-scope before scanning.`
        );
      }

      // Every technique always runs — nothing is opt-in or hidden behind a checkbox.
      const selected = MODULES;
      const techniques: TechState[] = MODULES.map((m) => ({
        id: m.id,
        name: m.name,
        status: selected.some((s) => s.id === m.id) ? 'pending' : 'skipped',
        findings: 0,
      }));
      // The autonomous LLM agent is a technique entry too (skipped unless it runs)
      techniques.push({ id: 'agent', name: 'Autonomous Agent (AI)', status: 'skipped', findings: 0 });
      const setTech = (id: string, status: TechStatus) => {
        const t = techniques.find((x) => x.id === id);
        if (t) t.status = status;
      };
      const completed = () => techniques.filter((t) => ['done', 'error', 'skipped'].includes(t.status)).length;
      const progress = () => Math.min(95, 5 + Math.round((completed() / techniques.length) * 85));

      await patchAudit({
        status: 'running',
        phase: 'Initializing',
        progress: 3,
        startedAt: nowIso(),
        finishedAt: undefined,
        durationMs: undefined,
        error: undefined,
        summary: undefined,
        requestCount: undefined,
        scope,
        techniques,
      });

      log('phase', `Audit "${auditInput.name}" started — target ${auditInput.targetUrl}`);
      log('info', `In-scope: ${scope.inScope.join(', ')}${scope.outOfScope.length ? ` | Out-of-scope: ${scope.outOfScope.join(', ')}` : ''}`);
      void logActivity({
        userId: auditInput.userId,
        type: 'audit_started',
        path: `/audits/${auditId}`,
        meta: { auditId, name: auditInput.name, targetUrl: auditInput.targetUrl, trigger: auditInput.trigger || 'manual' },
      });

      const settings = await getSettings(auditInput.userId);
      const proxyCfg = settings.proxy || { mode: 'direct', url: '', proxies: [], cooldownSec: 120 };
      let proxyUrl: string | undefined;
      let rotator: ProxyRotator | undefined;
      if (auditInput.options?.proxyUrl) {
        proxyUrl = auditInput.options.proxyUrl;
        log('info', `Egress proxy (audit override): ${proxyUrl}`);
      } else if (proxyCfg.mode === 'rotate' && proxyCfg.proxies.length > 0) {
        rotator = new ProxyRotator(proxyCfg.proxies, proxyCfg.cooldownSec, (type, msg) => log(type, msg));
        log('info', `IP rotation enabled — ${rotator.size} proxies in the pool, cooldown ${proxyCfg.cooldownSec}s. Blocked IPs are skipped automatically.`);
      } else if (proxyCfg.mode === 'single' && proxyCfg.url) {
        proxyUrl = proxyCfg.url;
        log('info', `Egress proxy: ${proxyUrl}`);
      }

      const http = new HttpClient({
        log: (type, msg) => log(type, msg),
        proxyUrl,
        rotator,
        userAgent: auditInput.options?.userAgent || settings.userAgent,
        signal: controller.signal,
        maxRequests: 320,
        scope,
      });

      // Evidence-first browser collector: headless Chromium with a persistent cookie jar for the
      // whole audit. When per-request IP rotation is active, probes stay on the rotating HTTP
      // client (supporting evidence) and the browser is not used for capture.
      const userAgent = auditInput.options?.userAgent || settings.userAgent;
      try {
        browserCollector = await BrowserCollector.create({
          scope,
          userAgent,
          proxyUrl: proxyUrl && !rotator ? proxyUrl : undefined,
          log: (type, msg) => log(type === 'error' ? 'error' : 'info', msg),
        });
      } catch (err) {
        log('info', `Browser collector could not start (${err instanceof Error ? err.message : String(err)}) — HTTP client fallback`);
        browserCollector = null;
      }
      if (browserCollector && auditInput.options?.auth) {
        const seed = await browserCollector.seedAuth(auditInput.options.auth, auditInput.targetUrl);
        if (seed.note) log('info', `Browser session: ${seed.note}`);
      }
      const browserCaptureEnabled = Boolean(browserCollector) && !rotator;
      if (browserCollector && rotator) {
        log('info', 'IP rotation is active — probe requests use the rotating HTTP client (supporting evidence only); browser PoCs still use headless Chromium');
      }

      const findings: Finding[] = [];
      const assetsSeen = new Set<string>();
      const auditForPolicy: Audit = { ...auditInput, scope };

      const addFinding = async (f: NewFinding): Promise<Finding | null> => {
        if (findings.some((x) => x.title === f.title && x.url === f.url)) return null;
        const baseFinding: Finding = {
          id: uid(),
          auditId,
          createdAt: nowIso(),
          status: f.status || 'open',
          ...f,
        } as Finding;
        // Attach the captured response sample referenced by the finding evidence (or none).
        // Chains combine multiple findings and have no single response sample of their own.
        const matchedSample = f.category === 'chain' ? null : ctxRef?.lookupSample(f.evidence || []) || null;
        const finalized = finalizeFinding(baseFinding, {
          audit: auditForPolicy,
          matchedSample,
          nowIso,
          newId: uid,
        });
        if (finalized.drop) {
          log('info', `Evidence gate held back "${f.title}" — ${finalized.reasons.join('; ')}`);
          return null;
        }
        const finding = finalized.finding;
        findings.push(finding);
        await store.insert('findings', finding);
        if (finalized.reasons.length) {
          log('info', `Evidence gate [${finding.severity.toUpperCase()}] ${finding.title}: ${finalized.reasons.slice(0, 3).join('; ')}`);
        }
        log('finding', `[${finding.severity.toUpperCase()}] ${finding.title}${finding.url ? ` — ${finding.url}` : ''}`);
        bus().emit(`audit:${auditId}`, { type: 'finding', finding });
        return finding;
      };
      // ctxRef is assigned right after createContext; addFinding is only called after that.
      let ctxRef: CheckContext | null = null;

      const addAsset: CheckContext['addAsset'] = async (a) => {
        const key = `${a.type}:${a.url}`;
        if (assetsSeen.has(key)) return;
        assetsSeen.add(key);
        const asset: Asset = {
          id: uid(),
          auditId,
          url: a.url,
          host: a.host || (() => { try { return new URL(a.url).hostname; } catch { return targetHost; } })(),
          type: a.type,
          statusCode: a.statusCode,
          title: a.title,
          tech: a.tech,
          attributes: a.attributes,
          firstSeen: nowIso(),
        };
        await store.insert('assets', asset);
      };

      const ctx: CheckContext = createContext({
        audit: { ...auditInput, scope },
        targetUrl: auditInput.targetUrl,
        http,
        signal: controller.signal,
        log,
        addFinding,
        addAsset,
        browser: browserCollector || undefined,
        browserCaptureEnabled,
      });
      ctxRef = ctx;

      const runModule = async (m: CheckModule) => {
        if (aborted()) return;
        setTech(m.id, 'running');
        await patchAudit({ phase: m.name, progress: progress(), techniques: techniques.map((t) => ({ ...t })) });
        log('phase', `▶ ${m.name}`);
        try {
          await m.run(ctx);
          setTech(m.id, 'done');
          log('info', `✔ ${m.name} finished (${findings.filter((f) => f.technique === m.id).length} finding(s))`);
        } catch (err) {
          setTech(m.id, 'error');
          log('error', `${m.name} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        for (const t of techniques) t.findings = findings.filter((f) => f.technique === t.id).length;
        await patchAudit({ techniques: techniques.map((t) => ({ ...t })), progress: progress() });
      };

      // 1. Recon first (populates URLs, parameters, forms, tech)
      const recon = selected.find((m) => m.id === 'recon');
      if (recon) await runModule(recon);

      // 2. Remaining modules with bounded concurrency
      const rest = selected.filter((m) => m.id !== 'recon');
      const concurrency = Math.max(1, Math.min(4, auditInput.options?.concurrency || 2));
      const queue = [...rest];
      const workers = Array.from({ length: concurrency }, async () => {
        while (queue.length) {
          if (aborted()) return;
          const m = queue.shift()!;
          await runModule(m);
        }
      });
      await Promise.all(workers);

      // 3. Correlation engine: link techniques into chains
      if (!aborted()) {
        await patchAudit({ phase: 'Correlating findings', progress: 88 });
        log('phase', '▶ Correlation engine — linking findings across techniques');
        const chains = await correlateFindings(ctx, findings);
        for (const c of chains) {
          // addFinding already pushed into findings through ctx.addFinding → runner addFinding
          void c;
        }
        for (const t of techniques) t.findings = findings.filter((f) => f.technique === t.id).length;
        await patchAudit({ techniques: techniques.map((t) => ({ ...t })), progress: 90 });
        log('info', `Correlation complete — ${chains.length} chain finding(s) created`);
      }

      // 3b. Autonomous LLM exploitation agent (optional)
      if (!aborted()) {
        const agentSettings = await getSettings();
        const agentCfg = agentSettings.agent || { enabled: true, maxSteps: 3 };
        const agentModelReady = await llmConfigured(auditInput.userId);
        if (agentModelReady && auditInput.options?.useAgent !== false && agentCfg.enabled) {
          const maxSteps = Math.max(
            1,
            Math.min(8, Number(auditInput.options?.agentSteps ?? agentCfg.maxSteps ?? 3) || 3)
          );
          setTech('agent', 'running');
          await patchAudit({
            phase: 'Autonomous agent',
            progress: 89,
            techniques: techniques.map((t) => ({ ...t })),
          });
          log('phase', `▶ Autonomous exploitation agent — up to ${maxSteps} command step(s) with ${agentSettings.llm.model}`);
          try {
            const result = await runExploitAgent(ctx, findings, { maxSteps, signal: controller.signal });
            setTech('agent', result.ran ? 'done' : 'skipped');
            log('ai', `Agent finished: ${result.steps} step(s), ${result.commandCount} command(s), ${result.findingsCreated} finding(s)`);
          } catch (err) {
            setTech('agent', 'error');
            log('error', `Agent failed: ${err instanceof Error ? err.message : String(err)}`);
          }
          for (const t of techniques) t.findings = findings.filter((f) => f.technique === t.id).length;
          await patchAudit({ techniques: techniques.map((t) => ({ ...t })), progress: 90 });
        } else if (!agentModelReady) {
          log('info', 'Autonomous agent skipped — no LLM key configured');
        }
      }

      // 3c. Post-agent correlation pass + AI chain & escalation analyst (small findings → higher-severity chains + smart next steps)
      if (!aborted()) {
        await patchAudit({ phase: 'Chain & escalation analysis', progress: 90 });
        try {
          const moreChains = await correlateFindings(ctx, findings);
          if (moreChains.length > 0) log('info', `Correlation (post-agent) — ${moreChains.length} additional chain finding(s)`);
        } catch (err) {
          log('error', `Correlation pass failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        const chainModelReady = await llmConfigured(auditInput.userId);
        if (chainModelReady) {
          log('ai', '▶ Chain & escalation analyst — combining findings into higher-severity chains and planning next tests');
          try {
            const res = await chainAnalysisAI({ ...auditInput, scope }, findings);
            if (res) {
              let added = 0;
              const linkStatusOf = (m: Finding): 'verified' | 'unverified' | 'failed' => {
                const pre = m.preconditions || [];
                if (m.responseSource === 'edge-challenge' || pre.some((p) => p.status === 'failed')) return 'failed';
                return m.verified && m.impactDemonstrated && !m.hypothesis && pre.length > 0 && pre.every((p) => p.status === 'verified')
                  ? 'verified'
                  : 'unverified';
              };
              for (const c of res.chains) {
                const srcs = c.from
                  .map((fid) => findings.find((f) => f.id === fid))
                  .filter((x): x is Finding => Boolean(x));
                if (srcs.length === 0) continue;
                const links = srcs.map((m) => ({
                  role: m.id.slice(0, 8),
                  findingId: m.id,
                  primitive: `[${m.severity}] ${m.title}`.slice(0, 160),
                  preconditionStatus: linkStatusOf(m),
                  evidence: `preconditions: ${(m.preconditions || []).map((p) => `${p.name}=${p.status}`).join(', ') || 'none'}; impactDemonstrated=${Boolean(m.impactDemonstrated)}; hypothesis=${Boolean(m.hypothesis)}`,
                }));
                if (links.some((l) => l.preconditionStatus === 'failed')) continue;
                const preconditions = links.map((l) => ({
                  name: `link ${l.role}: ${l.primitive}`,
                  status: l.preconditionStatus as 'verified' | 'unverified' | 'failed',
                  evidence: l.evidence,
                }));
                // AI-composed chains have no end-to-end demonstration ⇒ always a hypothesis capped at Medium
                // until a human/validator verifies every link with a recorded PoC.
                const created = await addFinding({
                  title: c.title.slice(0, 180),
                  severity: c.severity,
                  cvss: c.cvss,
                  category: 'chain',
                  kind: 'chain',
                  technique: 'chain-ai',
                  asset: auditInput.targetUrl,
                  url: srcs.find((x) => x.url)?.url || auditInput.targetUrl,
                  description:
                    c.rationale +
                    (c.steps.length > 0 ? `\n\nExploitation path:\n${c.steps.map((st, i) => `${i + 1}. ${st}`).join('\n')}` : '') +
                    '\n\nStatus: HYPOTHESIS — AI-composed chain without an end-to-end PoC; severity capped at Medium until every link is verified.',
                  impact: c.impact,
                  remediation: c.remediation,
                  confidence: 'low',
                  verified: false,
                  impactDemonstrated: false,
                  hypothesis: true,
                  collector: 'http-client',
                  responseSource: 'app',
                  preconditions,
                  evidence: [
                    ...srcs.map((m) => ({
                      label: `Combined finding: [${m.severity}] ${m.title}`,
                      kind: 'note' as const,
                      content: `${m.url || m.asset}\nFinding id: ${m.id}\nKind: ${m.kind || m.category} · preconditions: ${(m.preconditions || []).map((p) => `${p.name}=${p.status}`).join(', ') || 'none'}\n${m.description.slice(0, 400)}`,
                      url: m.url || m.asset,
                      status: m.fingerprint?.status,
                      collector: m.collector,
                      responseSource: m.responseSource,
                    })),
                    {
                      label: 'AI chain validation (hypothesis)',
                      kind: 'note' as const,
                      content:
                        `rule: ai-chain-analyst\nkind: hypothesis\nlinks:\n` +
                        links.map((l) => `- ${l.role}: ${l.primitive} → ${l.preconditionStatus}`).join('\n') +
                        '\nNo end-to-end browser PoC for the combined path — capped at Medium.',
                    },
                  ],
                  tags: ['chain', 'ai-chain', 'hypothesis'],
                  chain: { from: c.from, rule: 'ai-chain-analyst', kind: 'hypothesis', links, steps: c.steps },
                });
                if (created) added++;
              }
              if (res.nextSteps.length > 0) {
                const intel = res.nextSteps.map(
                  (n) =>
                    `${n.title} — ${n.why}${n.target ? ` · target: ${n.target}` : ''}${n.payload ? ` · test: ${n.payload}` : ''}`
                );
                smartIntel = intel;
                await patchAudit({ smartIntel: intel });
                log('ai', `Smart intelligence — ${res.nextSteps.length} next-step exploitation idea(s) saved`);
                for (const line of intel) log('ai', `Next: ${line.slice(0, 240)}`);
              }
              log('ai', `Chain analyst finished: ${added} new AI chain(s) from ${findings.length} finding(s), ${res.nextSteps.length} next step(s) (${res.model})`);
            } else {
              log('ai', 'Chain analyst returned nothing usable');
            }
          } catch (err) {
            log('error', `Chain analyst failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        } else {
          log('info', 'Chain analyst skipped — no LLM key configured');
        }
      }

      // 3d. Hypothesis prover: try to prove, refute or mark unverified each hypothesis and AI chain.
      if (!aborted()) {
        await patchAudit({ phase: 'Hypothesis verification', progress: 91 });
        log('phase', '▶ Hypothesis prover — proving or disproving hypotheses and AI chains');
        try {
          const proofs = await proveFindingsBatch(ctx, findings);
          const counts: Record<string, number> = { proven: 0, refuted: 0, unverified: 0 };
          for (const { finding: f, proof } of proofs) {
            await store.update<Finding>('findings', f.id, proofPatch(f));
            bus().emit(`audit:${auditId}`, { type: 'finding', finding: f });
            counts[proof.status] = (counts[proof.status] || 0) + 1;
            log('info', `Hypothesis [${proof.status.toUpperCase()}] "${f.title.slice(0, 100)}" — ${proof.note.slice(0, 260)}`);
          }
          if (proofs.length) {
            log('info', `Hypothesis prover finished: ${counts.proven} proven, ${counts.refuted} refuted, ${counts.unverified} unverified`);
          } else {
            log('info', 'Hypothesis prover: no redirect findings, cookie hypotheses or hypothesis chains to verify');
          }
        } catch (err) {
          log('error', `Hypothesis prover failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // 4. Duplicate check (local + public search)
      if (!aborted()) {
        await patchAudit({ phase: 'Duplicate check', progress: 92 });
        log('phase', '▶ Duplicate check — looking for prior reports');
        const dupTargets = findings
          .filter((f) => !['chain', 'recon'].includes(f.category) && f.emit !== false)
          .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity])
          .slice(0, 5);
        for (const f of dupTargets) {
          if (aborted()) break;
          try {
            const dup = await checkDuplicate(f, auditInput);
            const duplicateCheck: Finding['duplicateCheck'] = dup.status || (dup.local || dup.matches.length ? 'match' : dup.searched ? 'no-match' : 'searched');
            const tags = [...new Set([...(f.tags || []), ...(duplicateCheck === 'match' ? ['possible-duplicate'] : [])])];
            f.duplicate = dup;
            f.duplicateCheck = duplicateCheck;
            f.tags = tags;
            await store.update<Finding>('findings', f.id, { duplicate: dup, duplicateCheck, tags });
            bus().emit(`audit:${auditId}`, { type: 'finding', finding: f });
            log(
              'info',
              dup.local
                ? `Possible duplicate (previous audit): ${f.title} ↔ ${dup.local.title}`
                : dup.matches.length
                  ? `Public references for "${f.title}": ${dup.matches.length} match(es)`
                  : `No public duplicate found for "${f.title}"`
            );
          } catch (err) {
            log('error', `Duplicate check failed: ${err instanceof Error ? err.message : String(err)}`);
          }
          // Be gentle with the public search endpoint between queries
          await new Promise((r) => setTimeout(r, 1500));
        }
      }

      // 5. AI validation and triage (optional). With a key pool, findings are triaged in parallel and
      //    each concurrent call is spread across a different key (task tags respected, failures rotated).
      if (!aborted()) {
        const configured = await llmConfigured(auditInput.userId);
        if (configured) {
          await patchAudit({ phase: 'AI validation', progress: 95 });
          const poolCount = await poolSize(auditInput.userId);
          log('ai', `▶ AI triage — verifying findings with ${poolCount > 1 ? `${poolCount}-key pool (parallel)` : 'the configured model'}`);
          const aiTargets = findings
            .filter((f) => !['chain', 'recon'].includes(f.category) && f.severity !== 'info' && f.emit !== false)
            .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity])
            .slice(0, 8);
          const parallel = Math.max(1, Math.min(4, poolCount, aiTargets.length || 1));
          if (poolCount > 1) log('info', `Key pool active: ${poolCount} keys — up to ${parallel} finding(s) triaged in parallel`);
          let aiFailures = 0;
          let triaged = 0;
          for (let i = 0; i < aiTargets.length && !aborted(); i += parallel) {
            const batch = aiTargets.slice(i, i + parallel);
            const results = await Promise.all(batch.map((f) => triageFindingAI(f, auditInput).catch(() => null)));
            for (let j = 0; j < batch.length; j++) {
              const f = batch[j];
              const r = results[j];
              if (r) {
                const gated = applyTriageAndPolicy(f, auditForPolicy, r, nowIso);
                Object.assign(f, gated.patch);
                await store.update<Finding>('findings', f.id, gated.patch);
                bus().emit(`audit:${auditId}`, { type: 'finding', finding: f });
                log(
                  'ai',
                  `AI verdict for "${f.title}" (${r.model}): ${r.verdict} → suggested ${r.severitySuggestion}; emitted ${f.severity.toUpperCase()}/${f.cvss}${f.emit === false ? ' · HELD (emit:false)' : ''}${f.verifier?.applied === 'downgraded-one-band' ? ' · downgraded one band (needs-review)' : ''}`
                );
                if (gated.reasons.length) log('info', `Verifier gate: ${gated.reasons.slice(0, 2).join('; ')}`);
                aiFailures = 0;
                triaged++;
              } else {
                aiFailures++;
              }
            }
            if (aiFailures >= 2) {
              log('error', 'AI calls are failing on every configured key — check keys, base URLs and models in Settings (see Inference for the exact errors).');
              break;
            }
          }
          if (triaged > 0) log('ai', `AI triage finished: ${triaged}/${aiTargets.length} finding(s) verified`);
          if (aiFailures < 2) {
            const sum = await summarizeAuditAI(auditInput, findings.filter((f) => f.emit !== false));
            if (sum) {
              summaryText = sum;
              await patchAudit({ summary: sum });
              log('ai', `Summary written: ${sum.slice(0, 160)}…`);
            }
          }
        } else {
          log('info', 'LLM not configured — skipping AI triage. Add a provider key in Settings.');
        }
      }

      // 5b. Report writer agent — submission-ready draft saved with the audit (AI rewrite is on demand)
      if (!aborted()) {
        await patchAudit({ phase: 'Report writer', progress: 97 });
        log('phase', '▶ Report writer — drafting the bug bounty report');
        try {
          const report = buildTemplateReport({ ...auditInput, scope, summary: summaryText, smartIntel }, findings);
          await patchAudit({ report, reportAt: nowIso(), reportEngine: 'template' });
          log('info', `Report drafted (${report.length} chars) — open the audit to upgrade it with AI or download it`);
        } catch (err) {
          log('error', `Report writer failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const finalStatus = aborted() ? 'stopped' : 'completed';
      await patchAudit({
        status: finalStatus,
        phase: finalStatus === 'completed' ? 'Completed' : 'Stopped',
        progress: 100,
        finishedAt: nowIso(),
        durationMs: Date.now() - startMs,
        techniques: techniques.map((t) => ({ ...t })),
        requestCount: http.requestCount,
        summary: summaryText,
      });
      if (rotator) log('info', `Proxy rotation summary: ${rotator.summary()}`);
      void logActivity({
        userId: auditInput.userId,
        type: 'audit_finished',
        path: `/audits/${auditId}`,
        meta: {
          auditId,
          name: auditInput.name,
          targetUrl: auditInput.targetUrl,
          status: finalStatus,
          findings: findings.length,
          requests: http.requestCount,
        },
      });
      log(
        finalStatus === 'completed' ? 'done' : 'info',
        finalStatus === 'completed'
          ? `Audit completed in ${Math.round((Date.now() - startMs) / 1000)}s — ${findings.length} finding(s), ${http.requestCount} HTTP request(s)`
          : `Audit stopped after ${Math.round((Date.now() - startMs) / 1000)}s — ${findings.length} finding(s)`
      );
      bus().emit(`audit:${auditId}`, { type: 'done', status: finalStatus });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log('error', `Audit failed: ${msg}`);
      await patchAudit({
        status: 'failed',
        phase: 'Failed',
        error: msg,
        finishedAt: nowIso(),
        durationMs: Date.now() - startMs,
      });
      bus().emit(`audit:${auditId}`, { type: 'done', status: 'failed' });
    } finally {
      if (browserCollector) {
        await browserCollector.close().catch(() => {});
        browserCollector = null;
      }
    }
  }
}
