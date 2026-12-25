// Program Monitor — HuntDeck-style tracking of bug bounty / disclosure programs
// across platforms (added / updated / removed targets), aggregated from free
// public sources plus self-hosted security.txt watches.
import crypto from 'node:crypto';
import * as store from './store';
import type { Program, ProgramEvent, WatchDomain } from './types';
import { nowIso } from './helpers';

const UA = 'Mozilla/5.0 (compatible; BugMantri/1.0; +https://bugmantri.app)';

export const PROGRAM_SOURCES = [
  { id: 'bountyindex', name: 'bountyindex.in', note: 'Aggregated index of HackerOne, Bugcrowd, Intigriti, YesWeHack, Federacy, Immunefi, HackenProof…' },
  { id: 'bugbounty.fyi', name: 'bugbounty.fyi', note: 'Live change feed: scope added/removed across 21k+ programs incl. self-hosted.' },
  { id: 'disclose.io', name: 'disclose.io (diodb)', note: 'Vulnerability disclosure policies (VDP) database.' },
  { id: 'bugbountydirectory', name: 'bugbountydirectory.com', note: 'Directory of public programs and responsible disclosures.' },
  { id: 'bounty-targets', name: 'bounty-targets-data', note: 'Fallback source (arkadiyt/bounty-targets-data) for HackerOne, Bugcrowd, Intigriti, YesWeHack when bountyindex.in rejects the server IP.' },
  { id: 'securitytxt', name: 'Self-hosted security.txt', note: 'Your watched domains — RFC 9116 security.txt / policy pages.' },
];

async function fetchText(url: string, timeoutMs = 30000): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,application/xml,*/*' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function hashOf(parts: unknown[]): string {
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

function slugify(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function prettifySlug(slug: string): string {
  return slug
    .split('-')
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

interface SourceState {
  at: string;
  count: number;
  baseline: boolean;
  ok?: boolean;
  error?: string;
  lastAttemptAt?: string;
}

interface SyncState {
  id: string;
  lastSyncAt?: string;
  sources: Record<string, SourceState>;
}

interface SyncResult {
  source: string;
  ok: boolean;
  count: number;
  added: number;
  removed: number;
  updated: number;
  baseline?: boolean;
  error?: string;
  ms: number;
}

let running: Promise<SyncResult[]> | null = null;

async function getState(): Promise<SyncState> {
  const all = await store.all<SyncState>('program_sync');
  return all.find((s) => s.id === 'state') || { id: 'state', sources: {} };
}

async function saveState(state: SyncState): Promise<void> {
  const all = await store.all<SyncState>('program_sync');
  if (all.some((s) => s.id === 'state')) await store.update<SyncState>('program_sync', 'state', { ...state });
  else await store.insert('program_sync', state);
}

function diffProgram(a: Program, b: Program): string {
  const fields: [keyof Program, string][] = [
    ['name', 'name'],
    ['url', 'URL'],
    ['bounty', 'bounty'],
    ['minBounty', 'min reward'],
    ['maxBounty', 'max reward'],
    ['status', 'status'],
    ['targetsInScope', 'in-scope targets'],
    ['kind', 'type'],
  ];
  const changes: string[] = [];
  for (const [k, label] of fields) {
    const av = a[k];
    const bv = b[k];
    if (String(av ?? '') !== String(bv ?? '')) {
      changes.push(`${label}: ${av ?? '—'} → ${bv ?? '—'}`);
    }
  }
  return changes.join('; ').slice(0, 300);
}

/** Upserts a source's programs and computes added/updated/removed events against the stored snapshot. */
async function mergePrograms(
  source: string,
  incoming: Program[],
  state: SyncState,
  opts: { emitEvents?: boolean; kindOverride?: ProgramEvent['type'] } = {}
): Promise<{ result: Omit<SyncResult, 'ms'>; newEvents: ProgramEvent[] }> {
  const allPrograms = await store.all<Program>('programs');
  const others = allPrograms.filter((p) => p.source !== source);
  const mine = new Map(allPrograms.filter((p) => p.source === source).map((p) => [p.id, p]));
  // Deduplicate by id (sources sometimes list the same handle twice) — later entry wins.
  const uniqueIncoming = new Map<string, Program>();
  for (const p of incoming) uniqueIncoming.set(p.id, p);
  incoming = [...uniqueIncoming.values()];
  const isBaseline = !state.sources[source]?.baseline;
  const now = nowIso();
  const newEvents: ProgramEvent[] = [];
  let added = 0;
  let updated = 0;
  let removed = 0;

  const next: Program[] = [];
  for (const p of incoming) {
    const prev = mine.get(p.id);
    if (!prev) {
      next.push({ ...p, firstSeenAt: now, lastSeenAt: now });
      if (!isBaseline) {
        added++;
        newEvents.push({
          id: `ev:${p.id}:added:${now}`,
          at: now,
          source,
          platform: p.platform,
          programId: p.id,
          name: p.name,
          url: p.url,
          type: opts.kindOverride || 'added',
          detail: `New program on ${p.platform}${p.maxBounty ? ` — max bounty ${p.maxBounty} ${p.currency || ''}` : ''}`.slice(0, 280),
        });
      }
    } else if (prev.hash !== p.hash) {
      const detail = diffProgram(prev, p) || 'program details changed';
      next.push({ ...prev, ...p, firstSeenAt: prev.firstSeenAt, lastSeenAt: now, removed: false, removedAt: undefined });
      updated++;
      if (!isBaseline) {
        newEvents.push({
          id: `ev:${p.id}:updated:${now}:${Math.random().toString(36).slice(2, 7)}`,
          at: now,
          source,
          platform: p.platform,
          programId: p.id,
          name: p.name,
          url: p.url,
          type: 'updated',
          detail,
        });
      }
    } else {
      next.push({ ...prev, lastSeenAt: now });
    }
  }
  // programs that vanished from the source
  const incomingIds = new Set(incoming.map((p) => p.id));
  for (const prev of mine.values()) {
    if (incomingIds.has(prev.id)) continue;
    if (prev.removed) {
      next.push(prev);
      continue;
    }
    next.push({ ...prev, removed: true, removedAt: now });
    if (!isBaseline) {
      removed++;
      newEvents.push({
        id: `ev:${prev.id}:removed:${now}`,
        at: now,
        source,
        platform: prev.platform,
        programId: prev.id,
        name: prev.name,
        url: prev.url,
        type: 'removed',
        detail: `Program no longer listed on ${prev.platform}`,
      });
    }
  }

  await store.replaceAll('programs', [...others, ...next]);
  state.sources[source] = { at: now, count: incoming.length, baseline: true, ok: true, lastAttemptAt: now, error: undefined };
  return {
    result: { source, ok: true, count: incoming.length, added, removed, updated, baseline: isBaseline },
    newEvents,
  };
}

async function appendEvents(newEvents: ProgramEvent[]): Promise<void> {
  if (newEvents.length === 0) return;
  const existing = await store.all<ProgramEvent>('program_events');
  const seen = new Set(existing.map((e) => e.id));
  const merged = [...newEvents.filter((e) => !seen.has(e.id)), ...existing]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 3000);
  await store.replaceAll('program_events', merged);
}

// ---------- source adapters ----------

async function syncBountyIndex(state: SyncState): Promise<{ result: SyncResult; events: ProgramEvent[] }> {
  const started = Date.now();
  const raw = JSON.parse(await fetchText('https://bountyindex.in/api/export/programs?format=json', 35000)) as Record<string, unknown>[];
  const incoming: Program[] = [];
  for (const r of raw) {
    const platform = String(r.platform || 'unknown');
    const slug = String(r.slug || r.handle || r.id || '');
    if (!slug) continue;
    const name = String(r.name || slug);
    const url = typeof r.url === 'string' ? r.url : undefined;
    const maxBounty = typeof r.maxBounty === 'number' ? r.maxBounty : null;
    const minBounty = typeof r.minBounty === 'number' ? r.minBounty : null;
    const bounty = Boolean(r.offersBounty);
    const status = typeof r.submissionState === 'string' ? r.submissionState : 'open';
    const kind = typeof r.programType === 'string' ? r.programType : undefined;
    incoming.push({
      id: `bindex:${platform}:${slug}`,
      source: 'bountyindex',
      platform,
      slug,
      name,
      url,
      kind,
      bounty,
      minBounty,
      maxBounty,
      currency: typeof r.currency === 'string' ? r.currency : 'USD',
      status,
      hash: hashOf([name, url, bounty, minBounty, maxBounty, status, kind]),
      firstSeenAt: '',
      lastSeenAt: '',
    });
  }
  const { result, newEvents } = await mergePrograms('bountyindex', incoming, state);
  return { result: { ...result, ms: Date.now() - started }, events: newEvents };
}

async function syncDisclose(state: SyncState): Promise<{ result: SyncResult; events: ProgramEvent[] }> {
  const started = Date.now();
  const raw = JSON.parse(await fetchText('https://raw.githubusercontent.com/disclose/diodb/master/program-list.json', 35000)) as Record<string, unknown>[];
  const incoming: Program[] = [];
  for (const r of raw) {
    const name = String(r.program_name || '').trim();
    if (!name) continue;
    const slug = slugify(name);
    const url = typeof r.policy_url === 'string' && r.policy_url ? r.policy_url : undefined;
    const sec = typeof r.securitytxt_url === 'string' && r.securitytxt_url ? r.securitytxt_url : undefined;
    const offers = String(r.offers_bounty || '').toLowerCase();
    const bounty = offers === 'yes' || offers === 'true';
    incoming.push({
      id: `disclose:${slug}`,
      source: 'disclose.io',
      platform: 'disclose.io',
      slug,
      name,
      url: sec || url,
      kind: 'VDP',
      bounty,
      status: 'open',
      hash: hashOf([name, url, sec, offers, r.safe_harbor]),
      firstSeenAt: '',
      lastSeenAt: '',
    });
  }
  const { result, newEvents } = await mergePrograms('disclose.io', incoming, state);
  return { result: { ...result, ms: Date.now() - started }, events: newEvents };
}

function mapFyiType(kind: string): ProgramEvent['type'] {
  const k = String(kind || '').toLowerCase();
  if (k.includes('add')) return k.includes('scope') || k.includes('target') || k.includes('asset') ? 'scope_added' : 'added';
  if (k.includes('remov') || k.includes('delist')) return k.includes('scope') || k.includes('target') || k.includes('asset') ? 'scope_removed' : 'removed';
  if (k.includes('scope') || k.includes('target')) return k.includes('add') ? 'scope_added' : k.includes('remov') ? 'scope_removed' : 'updated';
  return 'updated';
}

async function syncBugbountyFyi(state: SyncState): Promise<{ result: SyncResult; events: ProgramEvent[] }> {
  const started = Date.now();
  const text = await fetchText('https://bugbounty.fyi/api/v1/changes', 35000);
  const parsed = JSON.parse(text) as {
    changes?: {
      id?: string;
      date?: string;
      kind?: string;
      headline?: string;
      untrusted_quote?: string;
      count?: number;
      program?: { slug?: string; name?: string; kind?: string; status?: string; platform?: string; official_url?: string; page?: string };
    }[];
  };
  const changes = parsed.changes || [];
  const events: ProgramEvent[] = [];
  const programs: Program[] = [];
  const now = nowIso();
  for (const c of changes.slice(0, 600)) {
    const p = c.program || {};
    const platform = p.platform || 'unknown';
    const slug = p.slug || '';
    const name = p.name || slug || 'program';
    const url = p.official_url || p.page;
    const at = c.date ? `${c.date}T12:00:00.000Z` : now;
    const type = mapFyiType(c.kind || '');
    const eventId = `fyi:${c.id || hashOf([c.date, c.kind, slug, c.untrusted_quote])}`;
    events.push({
      id: eventId,
      at,
      source: 'bugbounty.fyi',
      platform,
      programId: slug ? `fyi:${platform}:${slug}` : undefined,
      name,
      url,
      type,
      detail: `${c.headline || c.kind || 'Change'}${c.count && c.count > 1 ? ` ×${c.count}` : ''}${p.kind ? ` · ${p.kind}` : ''}${p.status ? ` · ${p.status}` : ''}`.slice(0, 260),
      quote: c.untrusted_quote ? String(c.untrusted_quote).slice(0, 160) : undefined,
    });
    if (slug) {
      const kind = p.kind || 'program';
      const status = p.status || '';
      programs.push({
        id: `fyi:${platform}:${slug}`,
        source: 'bugbounty.fyi',
        platform,
        slug,
        name,
        url,
        kind,
        bounty: kind === 'bounty',
        status,
        hash: hashOf([name, url, kind, status]),
        firstSeenAt: now,
        lastSeenAt: now,
      });
    }
  }

  // Store the change events (dedupe by id)
  await appendEvents(events);

  // Also upsert the lightweight program entries without generating extra "added" noise
  const existing = await store.all<Program>('programs');
  const byId = new Map(existing.map((p) => [p.id, p]));
  let created = 0;
  let touched = 0;
  for (const p of programs) {
    const prev = byId.get(p.id);
    if (!prev) {
      byId.set(p.id, p);
      created++;
    } else {
      touched++;
    }
  }
  if (created > 0) await store.replaceAll('programs', [...byId.values()]);
  state.sources['bugbounty.fyi'] = { at: now, count: changes.length, baseline: true, ok: true, lastAttemptAt: now };

  const eventsWithNew = events.filter((e) => e.type === 'added' || e.type === 'scope_added').length;
  const eventsRemoved = events.filter((e) => e.type === 'removed' || e.type === 'scope_removed').length;
  return {
    result: {
      source: 'bugbounty.fyi',
      ok: true,
      count: changes.length,
      added: eventsWithNew,
      removed: eventsRemoved,
      updated: events.length - eventsWithNew - eventsRemoved,
      ms: Date.now() - started,
    },
    events: [],
  };
}

async function syncBugbountyDirectory(state: SyncState): Promise<{ result: SyncResult; events: ProgramEvent[] }> {
  const started = Date.now();
  const xml = await fetchText('https://www.bugbountydirectory.com/sitemap.xml', 25000);
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
  const incoming: Program[] = [];
  const seen = new Set<string>();
  for (const loc of locs) {
    const m = loc.match(/\/programs\/([^/?#]+)/i);
    if (!m) continue;
    const slug = m[1].toLowerCase();
    if (seen.has(slug)) continue;
    seen.add(slug);
    incoming.push({
      id: `bbd:${slug}`,
      source: 'bugbountydirectory',
      platform: 'bugbountydirectory',
      slug,
      name: prettifySlug(slug),
      url: loc,
      kind: 'directory',
      bounty: false,
      status: 'listed',
      hash: hashOf([loc]),
      firstSeenAt: '',
      lastSeenAt: '',
    });
  }
  const { result, newEvents } = await mergePrograms('bugbountydirectory', incoming, state);
  return { result: { ...result, ms: Date.now() - started }, events: newEvents };
}

async function syncBountyTargets(state: SyncState): Promise<{ result: SyncResult; events: ProgramEvent[] }> {
  const started = Date.now();
  const incoming: Program[] = [];
  const specs: [string, string][] = [
    ['https://raw.githubusercontent.com/arkadiyt/bounty-targets-data/main/data/bugcrowd_data.json', 'bugcrowd'],
    ['https://raw.githubusercontent.com/arkadiyt/bounty-targets-data/main/data/intigriti_data.json', 'intigriti'],
    ['https://raw.githubusercontent.com/arkadiyt/bounty-targets-data/main/data/yeswehack_data.json', 'yeswehack'],
    ['https://raw.githubusercontent.com/arkadiyt/bounty-targets-data/main/data/federacy_data.json', 'federacy'],
    ['https://raw.githubusercontent.com/arkadiyt/bounty-targets-data/main/data/hackerone_data.json', 'hackerone'],
  ];
  let platformsOk = 0;
  for (const [url, platform] of specs) {
    try {
      const txt = await fetchText(url, 60000);
      const arr = JSON.parse(txt) as Record<string, unknown>[];
      if (!Array.isArray(arr)) continue;
      platformsOk++;
      for (const r of arr) {
        const name = String(r.name || r.handle || '').trim();
        const slug = String(r.handle || r.id || slugify(name));
        if (!name || !slug) continue;
        const u = typeof r.url === 'string' && r.url ? r.url : platform === 'hackerone' && r.handle ? `https://hackerone.com/${r.handle}` : undefined;
        const bounty = Boolean(r.offers_bounties ?? r.offersBounty ?? r.offers_bounty ?? r.max_payout ?? r.maxBounty);
        const status = String(r.submission_state || r.status || (r.disabled ? 'disabled' : 'open'));
        incoming.push({
          id: `btd:${platform}:${slug}`,
          source: 'bounty-targets',
          platform,
          slug,
          name,
          url: u,
          kind: 'program',
          bounty,
          status,
          hash: hashOf([name, u, bounty, status]),
          firstSeenAt: '',
          lastSeenAt: '',
        });
      }
    } catch {
      /* skip this platform, keep the others */
    }
  }
  if (incoming.length === 0) throw new Error('no platform data reachable');
  const { result, newEvents } = await mergePrograms('bounty-targets', incoming, state);
  return { result: { ...result, ms: Date.now() - started }, events: newEvents };
}

// ---------- self-hosted security.txt watches ----------

function parseSecurityTxt(text: string): { contact?: string; policy?: string } {
  const contact = (text.match(/^\s*Contact\s*:\s*(.+)$/im) || [])[1];
  const policy = (text.match(/^\s*Policy\s*:\s*(.+)$/im) || [])[1];
  return { contact: contact?.trim(), policy: policy?.trim() };
}

export async function syncWatchDomain(domainRaw: string): Promise<{ watch: WatchDomain | null; event?: ProgramEvent }> {
  const domain = domainRaw.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  if (!domain) return { watch: null };
  const id = `watch:${domain}`;
  const all = await store.all<WatchDomain>('watch_domains');
  const existing = all.find((w) => w.id === id) || { id, domain };
  const now = nowIso();
  const urls = [`https://${domain}/.well-known/security.txt`, `https://${domain}/security.txt`, `http://${domain}/.well-known/security.txt`];

  let content = '';
  let fetchedUrl = '';
  for (const url of urls) {
    try {
      const text = await fetchText(url, 10000);
      if (/contact\s*:|policy\s*:/i.test(text) && text.length < 200_000) {
        content = text;
        fetchedUrl = url;
        break;
      }
    } catch {
      /* try next */
    }
  }

  let event: ProgramEvent | undefined;
  let updated: WatchDomain;

  if (!content) {
    updated = { ...existing, lastCheckedAt: now, status: existing.lastHash ? 'error' : 'no-securitytxt', error: 'security.txt not reachable' };
  } else {
    const hash = hashOf([content.trim()]);
    const parsed = parseSecurityTxt(content);
    updated = {
      ...existing,
      lastCheckedAt: now,
      status: 'ok',
      lastHash: hash,
      contact: parsed.contact,
      policy: parsed.policy,
      error: undefined,
    };
    if (!existing.lastHash) {
      event = {
        id: `watched:${domain}:added:${now}`,
        at: now,
        source: 'securitytxt',
        platform: 'self-hosted',
        programId: `self:${domain}`,
        name: domain,
        url: parsed.policy || fetchedUrl,
        type: 'added',
        detail: `security.txt detected for ${domain}${parsed.contact ? ` — contact: ${parsed.contact}` : ''}`.slice(0, 260),
      };
    } else if (existing.lastHash !== hash) {
      event = {
        id: `watched:${domain}:updated:${now}`,
        at: now,
        source: 'securitytxt',
        platform: 'self-hosted',
        programId: `self:${domain}`,
        name: domain,
        url: parsed.policy || fetchedUrl,
        type: 'updated',
        detail: `security.txt changed for ${domain} (content hash ${existing.lastHash} → ${hash})`.slice(0, 260),
        quote: content.slice(0, 160).replace(/\s+/g, ' '),
      };
    }
    // upsert as a self-hosted program entry
    const programs = await store.all<Program>('programs');
    const pid = `self:${domain}`;
    const entry: Program = {
      id: pid,
      source: 'securitytxt',
      platform: 'self-hosted',
      slug: domain,
      name: domain,
      url: parsed.policy || fetchedUrl,
      kind: 'security.txt',
      bounty: false,
      status: 'ok',
      hash,
      firstSeenAt: programs.find((p) => p.id === pid)?.firstSeenAt || now,
      lastSeenAt: now,
    };
    const others = programs.filter((p) => p.id !== pid);
    await store.replaceAll('programs', [...others, entry]);
  }

  const nextAll = all.filter((w) => w.id !== id).concat(updated);
  await store.replaceAll('watch_domains', nextAll);
  if (event) await appendEvents([event]);
  return { watch: updated, event };
}

export async function addWatchDomain(domainRaw: string, addedBy?: string): Promise<{ watch: WatchDomain | null; event?: ProgramEvent; error?: string }> {
  const domain = domainRaw.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/^:+\d+$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return { watch: null, error: 'Enter a valid domain, e.g. example.com' };
  const existing = await store.all<WatchDomain>('watch_domains');
  if (!existing.some((w) => w.id === `watch:${domain}`)) {
    await store.insert('watch_domains', { id: `watch:${domain}`, domain, addedBy: addedBy || '', status: 'no-securitytxt' });
  }
  return syncWatchDomain(domain);
}

export async function removeWatchDomain(domainRaw: string): Promise<void> {
  const domain = domainRaw.trim().toLowerCase();
  await store.remove('watch_domains', `watch:${domain}`);
  const programs = await store.all<Program>('programs');
  await store.replaceAll('programs', programs.filter((p) => p.id !== `self:${domain}`));
  const watch = await store.all<WatchDomain>('watch_domains');
  await store.replaceAll('watch_domains', watch.filter((w) => w.domain !== domain));
}

async function syncAllWatches(): Promise<{ count: number; events: ProgramEvent[] }> {
  const watches = await store.all<WatchDomain>('watch_domains');
  const events: ProgramEvent[] = [];
  for (const w of watches.slice(0, 40)) {
    try {
      const r = await syncWatchDomain(w.domain);
      if (r.event) events.push(r.event);
    } catch {
      /* keep going */
    }
  }
  const fresh = await store.all<WatchDomain>('watch_domains');
  return { count: fresh.length, events };
}

// ---------- orchestrator ----------

export async function syncAllPrograms(): Promise<{ results: SyncResult[]; lastSyncAt: string }> {
  if (running) return { results: await running, lastSyncAt: nowIso() };
  running = (async () => {
    const state = await getState();
    const results: SyncResult[] = [];
    const adapters: { id: string; run: (s: SyncState) => Promise<{ result: SyncResult; events: ProgramEvent[] }> }[] = [
      { id: 'bountyindex', run: syncBountyIndex },
      { id: 'disclose.io', run: syncDisclose },
      { id: 'bugbountydirectory', run: syncBugbountyDirectory },
      { id: 'bugbounty.fyi', run: syncBugbountyFyi },
    ];
    let bountyIndexOk = false;
    for (const a of adapters) {
      const started = Date.now();
      try {
        const { result, events } = await a.run(state);
        await appendEvents(events);
        results.push(result);
        if (a.id === 'bountyindex' && result.ok) bountyIndexOk = true;
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 200) : String(err);
        const prev = state.sources[a.id];
        state.sources[a.id] = {
          at: prev?.at || nowIso(),
          count: prev?.count || 0,
          baseline: prev?.baseline || false,
          ok: false,
          error: message,
          lastAttemptAt: nowIso(),
        };
        results.push({ source: a.id, ok: false, count: 0, added: 0, removed: 0, updated: 0, error: message, ms: Date.now() - started });
      }
    }
    // bountyindex.in rejects some datacenter IPs (403) — fall back to the raw bounty-targets-data repo
    if (!bountyIndexOk) {
      const started = Date.now();
      try {
        const { result, events } = await syncBountyTargets(state);
        await appendEvents(events);
        results.push(result);
      } catch (err) {
        const message = err instanceof Error ? err.message.slice(0, 200) : String(err);
        const prev = state.sources['bounty-targets'];
        state.sources['bounty-targets'] = {
          at: prev?.at || nowIso(),
          count: prev?.count || 0,
          baseline: prev?.baseline || false,
          ok: false,
          error: message,
          lastAttemptAt: nowIso(),
        };
        results.push({ source: 'bounty-targets', ok: false, count: 0, added: 0, removed: 0, updated: 0, error: message, ms: Date.now() - started });
      }
    }
    // watched self-hosted domains
    const watchesStarted = Date.now();
    try {
      const w = await syncAllWatches();
      state.sources['securitytxt'] = { at: nowIso(), count: w.count, baseline: true, ok: true, lastAttemptAt: nowIso(), error: undefined };
      results.push({ source: 'securitytxt', ok: true, count: w.count, added: w.events.filter((e) => e.type === 'added').length, removed: 0, updated: w.events.filter((e) => e.type === 'updated').length, ms: Date.now() - watchesStarted });
    } catch (err) {
      state.sources['securitytxt'] = { at: nowIso(), count: 0, baseline: true, ok: false, error: String(err).slice(0, 200), lastAttemptAt: nowIso() };
      results.push({ source: 'securitytxt', ok: false, count: 0, added: 0, removed: 0, updated: 0, error: String(err).slice(0, 200), ms: Date.now() - watchesStarted });
    }
    state.lastSyncAt = nowIso();
    await saveState(state);
    return results;
  })();
  try {
    const results = await running;
    return { results, lastSyncAt: nowIso() };
  } finally {
    running = null;
  }
}

export async function getProgramsOverview(opts: { q?: string; platform?: string; limit?: number } = {}) {
  const [programs, events, watches, state] = await Promise.all([
    store.all<Program>('programs'),
    store.all<ProgramEvent>('program_events'),
    store.all<WatchDomain>('watch_domains'),
    getState(),
  ]);
  const q = (opts.q || '').toLowerCase().trim();
  const platform = (opts.platform || '').trim();

  const active = programs.filter((p) => !p.removed);
  const platformCounts: Record<string, number> = {};
  for (const p of active) platformCounts[p.platform] = (platformCounts[p.platform] || 0) + 1;

  let list = active;
  if (platform) list = list.filter((p) => p.platform === platform);
  if (q) list = list.filter((p) => `${p.name} ${p.platform} ${p.slug} ${p.url || ''}`.toLowerCase().includes(q));
  list = list.sort((a, b) => {
    const d = String(b.lastSeenAt).localeCompare(String(a.lastSeenAt));
    return d !== 0 ? d : a.name.localeCompare(b.name);
  });

  let ev = [...events].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (platform) ev = ev.filter((e) => e.platform === platform);
  if (q) ev = ev.filter((e) => `${e.name} ${e.platform || ''} ${e.detail} ${e.quote || ''}`.toLowerCase().includes(q));

  const dayAgo = Date.now() - 86_400_000;
  const changes24h = events.filter((e) => new Date(e.at).getTime() >= dayAgo && e.type !== 'info').length;

  return {
    totals: {
      programs: active.length,
      removed: programs.filter((p) => p.removed).length,
      events: events.length,
      changes24h,
      watched: watches.length,
      platforms: Object.keys(platformCounts).length,
    },
    platformCounts,
    lastSyncAt: state.lastSyncAt || null,
    sources: PROGRAM_SOURCES,
    syncState: state.sources,
    programs: list.slice(0, Math.min(500, opts.limit || 200)),
    programsTotal: list.length,
    events: ev.slice(0, 300),
    watch: watches,
  };
}

export async function listAllPrograms(): Promise<Program[]> {
  return store.all<Program>('programs');
}
