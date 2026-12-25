// Hermes Agent — built-in background automation agent (inspired by the open-source Hermes Agent):
// run goal-driven workflows, manage checks on servers/targets and execute background tasks with a
// sandboxed tool loop (shell / HTTP / durable memory), on demand or on a schedule.
import * as store from '../store';
import { llmChat } from '../llm';
import { execShell } from './exec';
import { validateAgentCommand } from './agent';
import { nowIso, truncate } from '../helpers';
import { logActivity } from '../activity';
import type { HermesStep, HermesTask } from '../types';

export const HERMES_TOOLS = ['run', 'http', 'find_targets', 'remember', 'finish'] as const;

const ALLOWED_HINT = 'curl, python3, python, openssl, dig, nslookup, host, echo, head, wc, grep (pipes allowed; no command substitution; no file writes)';

declare global {
  // eslint-disable-next-line no-var
  var __bmHermesRunner: HermesRunner | undefined;
  // eslint-disable-next-line no-var
  var __bmHermesBusy: boolean | undefined;
}

const SYSTEM_PROMPT = `You are Hermes, the autonomous background automation agent inside BugMantri (a security testing platform).
You work step by step toward the user's goal by choosing exactly ONE tool per turn and replying with ONLY a JSON object:
{"thought": "short reasoning", "tool": "run" | "http" | "remember" | "finish", "input": "..."}

Tools:
- "run": execute one shell command. Allowed binaries: ${ALLOWED_HINT}. Never use destructive commands, never touch files outside /tmp, never brute-force or DoS.
- "http": fetch an http(s) URL with GET and read the status + first characters of the response. "input" is the URL.
- "find_targets": search BugMantri's bug-bounty program catalog (Program Monitor: HackerOne, Bugcrowd, Intigriti, YesWeHack, Immunefi, VDPs…) by keywords or platform and get matching programs with URL, platform, bounty range and in-scope target count. "input" is the search query (e.g. "fintech payments api" or "hackerone"). Use it to discover new authorized targets to test.
- "remember": save a durable note that future Hermes runs can read. "input" is the note.
- "finish": end the task. "input" is the final concise result/answer for the user.

Rules:
- Only test targets you are authorised to test; stay non-destructive (GET/HEAD/OPTIONS and harmless probes).
- Be concise. Each step should produce a useful observation.
- If a command is rejected by the sandbox, adapt and continue.
- When the goal is achieved (or cannot progress), call "finish" with a clear summary of what you did and found.`;

interface LlmAction {
  thought?: string;
  tool?: string;
  input?: string;
  done?: boolean;
}

function parseAction(text: string): LlmAction | null {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as LlmAction;
  } catch {
    return null;
  }
}

async function memoryNotes(userId?: string): Promise<string> {
  try {
    const all = await store.all<{ id: string; userId?: string; note: string; at: string }>('hermes_memory');
    const mine = all.filter((m) => !userId || m.userId === userId).slice(-12);
    return mine.map((m) => `- ${m.note}`).join('\n');
  } catch {
    return '';
  }
}

async function httpGet(url: string, signal: AbortSignal): Promise<string> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'Invalid URL — "input" must be a full http(s) URL.';
  }
  if (!/^https?:$/.test(u.protocol)) return 'Only http and https URLs are allowed.';
  try {
    const res = await fetch(u.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BugMantri-Hermes/1.0)' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      redirect: 'follow',
    });
    const text = await res.text();
    const headers = ['content-type', 'server', 'location', 'x-powered-by', 'strict-transport-security', 'content-security-policy', 'access-control-allow-origin']
      .map((h) => (res.headers.get(h) ? `${h}: ${res.headers.get(h)}` : ''))
      .filter(Boolean)
      .join('\n');
    return `HTTP ${res.status}\n${headers}\n\n${truncate(text, 2500)}`;
  } catch (err) {
    return `Request failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

interface ProgramRow {
  name?: string;
  platform?: string;
  slug?: string;
  url?: string;
  kind?: string;
  bounty?: boolean;
  minBounty?: number | null;
  maxBounty?: number | null;
  currency?: string;
  status?: string;
  targetsInScope?: number;
  removed?: boolean;
  lastSeenAt?: string;
}

// Search the Program Monitor catalog for new targets. Returns a compact table the model can reason about.
async function searchPrograms(query: string): Promise<string> {
  let programs: ProgramRow[] = [];
  try {
    programs = await store.all<ProgramRow>('programs');
  } catch {
    programs = [];
  }
  if (!programs.length) {
    return 'The program catalog is empty. Open Program Monitor in the app and press Sync first, then try find_targets again.';
  }
  const terms = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const scored = programs
    .filter((p) => !p.removed)
    .map((p) => {
      const hay = `${p.name || ''} ${p.slug || ''} ${p.platform || ''} ${p.url || ''} ${p.kind || ''}`.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (hay.includes(t)) score += t.length >= 5 ? 3 : 2;
        else if (terms.length === 1 && t.length >= 4 && hay.includes(t.slice(0, 4))) score += 1;
      }
      if (p.bounty) score += 0.5;
      return { p, score };
    })
    .filter((x) => (terms.length ? x.score > 0 : true))
    .sort((a, b) => b.score - a.score || String(b.p.lastSeenAt || '').localeCompare(String(a.p.lastSeenAt || '')))
    .slice(0, 10)
    .map((x) => x.p);
  if (!scored.length) {
    return `No programs matched "${query}". The catalog has ${programs.length} programs — try a broader or different keyword (e.g. a sector, platform or product name).`;
  }
  const lines = scored.map((p, i) => {
    const range =
      p.bounty && (p.minBounty || p.maxBounty)
        ? `bounty ${p.currency || 'USD'} ${p.minBounty ?? '?'}–${p.maxBounty ?? '?'}`
        : p.bounty
          ? 'bounty program'
          : 'VDP / no bounty listed';
    const scope = typeof p.targetsInScope === 'number' ? `${p.targetsInScope} in-scope target(s)` : 'scope: see program page';
    return `${i + 1}. ${p.name || p.slug || 'program'} [${p.platform || 'unknown'}] — ${range} — ${scope} — ${p.url || 'no url'}${p.status ? ` — status: ${p.status}` : ''}`;
  });
  return `Program catalog matches for "${query}" (${scored.length} shown of ${programs.length} programs). Always confirm the live program scope page before testing:\n${lines.join('\n')}`;
}

export class HermesRunner {
  private jobs = new Map<string, AbortController>();

  isRunning(id: string): boolean {
    return this.jobs.has(id);
  }

  async start(id: string): Promise<{ ok: boolean; error?: string }> {
    if (this.jobs.has(id)) return { ok: true };
    const task = (await store.all<HermesTask>('hermes')).find((t) => t.id === id);
    if (!task) return { ok: false, error: 'Task not found' };
    const ctrl = new AbortController();
    this.jobs.set(id, ctrl);
    void this.execute(task, ctrl)
      .catch((err) => console.error('[hermes] fatal', err))
      .finally(() => this.jobs.delete(id));
    return { ok: true };
  }

  async stop(id: string): Promise<void> {
    const ctrl = this.jobs.get(id);
    if (ctrl) ctrl.abort();
    else await store.update<HermesTask>('hermes', id, { status: 'stopped', finishedAt: nowIso() });
  }

  private async execute(taskInput: HermesTask, ctrl: AbortController): Promise<void> {
    const id = taskInput.id;
    const startedAt = nowIso();
    const nextRunAt =
      taskInput.enabled && taskInput.intervalMinutes
        ? new Date(Date.now() + Math.max(1, taskInput.intervalMinutes) * 60_000).toISOString()
        : taskInput.nextRunAt;
    const steps: HermesStep[] = [];
    const pushStep = async (step: HermesStep, patch?: Partial<HermesTask>) => {
      steps.push(step);
      await store.update<HermesTask>('hermes', id, { steps: steps.slice(-200), ...(patch || {}) });
    };
    await store.update<HermesTask>('hermes', id, {
      status: 'running',
      steps: [],
      result: undefined,
      error: undefined,
      finishedAt: undefined,
      lastRunAt: startedAt,
      nextRunAt,
      runCount: (taskInput.runCount || 0) + 1,
    });
    void logActivity({
      userId: taskInput.userId,
      type: 'hermes',
      path: `/hermes/${id}`,
      meta: { taskId: id, name: taskInput.name, goal: taskInput.goal.slice(0, 200) },
    });

    const maxSteps = Math.max(1, Math.min(12, Number(taskInput.maxSteps) || 6));
    const tools = (taskInput.tools && taskInput.tools.length ? taskInput.tools : [...HERMES_TOOLS]).filter((t) =>
      (HERMES_TOOLS as readonly string[]).includes(t)
    );
    const history: { role: 'user' | 'assistant'; content: string }[] = [];
    let finalResult: string | undefined;
    let failure: string | undefined;

    try {
      await pushStep({ at: nowIso(), type: 'info', text: `Hermes task started with up to ${maxSteps} step(s); tools: ${tools.join(', ')}` });
      for (let i = 0; i < maxSteps && !ctrl.signal.aborted; i++) {
        const memory = await memoryNotes(taskInput.userId);
        const transcript = history
          .slice(-10)
          .map((m) => `${m.role === 'user' ? 'USER' : 'YOU'}: ${m.content}`)
          .join('\n\n');
        const userMsg = [
          `GOAL: ${taskInput.goal}`,
          memory ? `DURABLE MEMORY (notes from previous runs):\n${memory}` : '',
          `TOOLS AVAILABLE: ${tools.join(', ')}`,
          transcript ? `TRANSCRIPT SO FAR:\n${transcript}` : 'This is the first step.',
          `Step ${i + 1} of ${maxSteps}. Reply with ONLY the next JSON action.`,
        ]
          .filter(Boolean)
          .join('\n\n');

        const r = await llmChat(
          'hermes',
          [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userMsg },
          ],
          { userId: taskInput.userId, maxTokens: 1200, timeoutMs: 60_000, role: 'hermes' }
        );
        if (!r.ok) {
          failure = `Model call failed: ${r.error || 'unknown error'}`;
          await pushStep({ at: nowIso(), type: 'error', text: failure });
          break;
        }
        const action = parseAction(r.content);
        if (!action) {
          await pushStep({ at: nowIso(), type: 'error', text: `Model did not return JSON — raw reply: ${truncate(r.content, 400)}` });
          history.push({ role: 'assistant', content: truncate(r.content, 800) });
          history.push({ role: 'user', content: 'Reply with ONLY the JSON action object, nothing else.' });
          continue;
        }
        const tool = (action.tool || '').toLowerCase();
        const input = String(action.input ?? '').trim();
        if (action.thought) {
          await pushStep({ at: nowIso(), type: 'thought', text: String(action.thought).slice(0, 600), tool });
        }
        history.push({ role: 'assistant', content: truncate(r.content, 900) });

        if (tool === 'finish' || action.done) {
          finalResult = input || String(action.thought || 'Done.');
          await pushStep({ at: nowIso(), type: 'final', text: truncate(finalResult, 3000) });
          break;
        }

        let observation = '';
        if (!tools.includes(tool)) {
          observation = `Tool "${tool || '(missing)'}" is not available. Available tools: ${tools.join(', ')}.`;
        } else if (tool === 'run') {
          if (!input) {
            observation = 'Empty command.';
          } else {
            const problem = validateAgentCommand(input);
            if (problem) {
              observation = `Command rejected by the sandbox: ${problem}. Allowed binaries: ${ALLOWED_HINT}.`;
            } else {
              await pushStep({ at: nowIso(), type: 'tool', tool: 'run', input: truncate(input, 400), text: `$ ${truncate(input, 400)}` });
              const res = await execShell(input, { timeoutMs: 30_000, signal: ctrl.signal });
              const out = truncate(`${res.stdout || ''}${res.stderr ? `${res.stdout ? '\n' : ''}[stderr] ${res.stderr}` : ''}`.trim() || `(exit code ${res.code}, no output)`, 3000);
              observation = `exit=${res.code}\n${out}`;
            }
          }
        } else if (tool === 'http') {
          await pushStep({ at: nowIso(), type: 'tool', tool: 'http', input: input.slice(0, 400), text: `GET ${input.slice(0, 400)}` });
          observation = await httpGet(input, ctrl.signal);
        } else if (tool === 'find_targets') {
          await pushStep({ at: nowIso(), type: 'tool', tool: 'find_targets', input: input.slice(0, 200), text: `Search programs: ${input.slice(0, 200)}` });
          observation = await searchPrograms(input);
        } else if (tool === 'remember') {
          if (input) {
            await store.insert('hermes_memory', {
              id: `${id}-${Date.now()}`,
              userId: taskInput.userId,
              taskId: id,
              note: truncate(input, 500),
              at: nowIso(),
            });
            await pushStep({ at: nowIso(), type: 'tool', tool: 'remember', input: truncate(input, 400), text: `Remembered: ${truncate(input, 400)}` });
            observation = 'Note saved to durable memory.';
          } else {
            observation = 'Nothing to remember — provide the note in "input".';
          }
        } else {
          observation = `Unknown tool "${tool}".`;
        }

        const obs = truncate(observation, 3000);
        await pushStep({ at: nowIso(), type: 'output', text: obs });
        history.push({ role: 'user', content: `OBSERVATION from ${tool}:\n${obs}` });
      }

      const status: HermesTask['status'] = ctrl.signal.aborted ? 'stopped' : failure ? 'failed' : 'done';
      const result =
        finalResult ||
        (status === 'done'
          ? 'Reached the step limit before an explicit finish. Review the steps log for the observations collected.'
          : failure || 'Stopped.');
      await store.update<HermesTask>('hermes', id, {
        status,
        result: truncate(result, 4000),
        error: failure,
        finishedAt: nowIso(),
        steps: steps.slice(-200),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await store.update<HermesTask>('hermes', id, {
        status: 'failed',
        error: msg,
        result: `Task failed: ${msg}`,
        finishedAt: nowIso(),
        steps: steps.slice(-200),
      });
    }
  }
}

export function getHermesRunner(): HermesRunner {
  if (!globalThis.__bmHermesRunner) globalThis.__bmHermesRunner = new HermesRunner();
  return globalThis.__bmHermesRunner;
}

// Called from the shared scheduler tick: start due scheduled Hermes tasks.
export async function hermesTick(): Promise<void> {
  if (globalThis.__bmHermesBusy) return;
  globalThis.__bmHermesBusy = true;
  try {
    const tasks = await store.all<HermesTask>('hermes');
    const now = Date.now();
    const runner = getHermesRunner();
    for (const t of tasks) {
      if (!t.enabled || !t.intervalMinutes || runner.isRunning(t.id) || t.status === 'running') continue;
      const next = t.nextRunAt ? new Date(t.nextRunAt).getTime() : 0;
      if (!next) {
        await store.update<HermesTask>('hermes', t.id, {
          nextRunAt: new Date(now + Math.max(1, t.intervalMinutes) * 60_000).toISOString(),
        });
        continue;
      }
      if (next > now) continue;
      await runner.start(t.id);
    }
  } finally {
    globalThis.__bmHermesBusy = false;
  }
}
