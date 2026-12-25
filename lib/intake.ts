// Intake planner: turns a pasted bug-bounty program brief (and optional attached HAR / OpenAPI /
// Postman / Burp files) into a structured, reviewable test plan.
// The deterministic parser here always works; an LLM pass (lib/llm.ts analyzePlanAI) refines it.

import { extractHosts, normalizeHost, parseScopeText } from './scope';
import type { ScopeConfig } from './types';

export interface PlanFile {
  name: string;
  content: string;
}

export interface ParsedPlan {
  name: string;
  targetUrl: string;
  description: string;
  mode: 'website' | 'program' | 'network';
  inScope: string[];
  outOfScope: string[];
  targets: string[];
  rules: string[];
  avoid: string[];
  focus: string[];
  notes: string;
  source: 'ai' | 'heuristics';
}

const FOCUS_PATTERNS: [RegExp, string][] = [
  [/\bidor\b|insecure direct object/i, 'IDOR / broken object-level authorization'],
  [/\bxss\b|cross[- ]site scripting/i, 'Cross-Site Scripting (reflected, stored, DOM)'],
  [/\bssrf\b|server[- ]side request forgery/i, 'Server-Side Request Forgery (SSRF)'],
  [/\bssti\b|template injection/i, 'SSTI / template injection → RCE'],
  [/\bsql\s*injection|\bsqli\b/i, 'SQL injection'],
  [/\bcsrf\b/i, 'CSRF'],
  [/\bopen redirect/i, 'Open redirect'],
  [/\bjwt\b|json web token/i, 'JWT weaknesses'],
  [/\boauth\b|\bsso\b/i, 'OAuth / SSO flaws'],
  [/\bgraphql\b/i, 'GraphQL (introspection, IDOR, batching)'],
  [/\bapi\b|rest|endpoint/i, 'API authentication & authorization'],
  [/\badmin\b|privilege|role/i, 'Privilege escalation / access control'],
  [/\bfile upload|upload\b/i, 'Unrestricted file upload'],
  [/\brace condition|toctou/i, 'Race conditions'],
  [/\bbusiness logic|payment|checkout|wallet|credit/i, 'Business logic abuse'],
  [/\bsubdomain|takeover/i, 'Subdomain takeover / DNS'],
  [/\bdom\b|postmessage|client[- ]side/i, 'DOM XSS / client-side injection'],
  [/\bmobile\b|android|ios|apk/i, 'Mobile app testing (Android / iOS)'],
  [/\bcloud\b|\baws\b|\bazure\b|\bgcp\b|\bs3\b/i, 'Cloud misconfiguration'],
  [/\bcors\b/i, 'CORS misconfiguration'],
  [/\bcaptcha\b/i, 'CAPTCHA bypass / bot defences'],
  [/\bauth(entication)?\b|login|session/i, 'Authentication & session management'],
  [/\brce\b|remote code execution|command injection/i, 'RCE / command injection'],
];

const AVOID_RE =
  /(do not|don['’]t|avoid|must not|not allowed|prohibited|no destructive|no dos|denial[- ]of[- ]service|no brute[- ]?forc|rate[- ]?limit|req\/s|requests per second|out[\s-]?of[\s-]?scope|exclude|without permission|only test|no automated|no scanners|no social engineering|no physical|no phishing|^no )/i;
const RULE_RE =
  /(please|must|should|required|allowed|report|submit|focus|credential|test account|staging|include|scope|note|rule|guideline|prioriti[sz]e|interesting|reward|bounty|vulnerab)/i;

function cleanLine(line: string, max = 260): string {
  return line.replace(/\s+/g, ' ').replace(/^[-*•\d.)\s]+/, '').trim().slice(0, max);
}

function uniq(list: string[], limit: number): string[] {
  const out: string[] = [];
  for (const item of list) {
    const v = item.trim();
    if (!v) continue;
    if (out.some((x) => x.toLowerCase() === v.toLowerCase())) continue;
    out.push(v);
    if (out.length >= limit) break;
  }
  return out;
}

function hostList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    let v = raw.trim();
    if (!v) continue;
    if (/^https?:\/\//i.test(v)) {
      try {
        v = new URL(v).hostname;
      } catch {
        /* keep raw */
      }
    }
    if (/\s/.test(v)) {
      const hosts = extractHosts(v);
      out.push(...hosts);
      continue;
    }
    const h = normalizeHost(v);
    if (h) out.push(h);
  }
  return uniq(out.map((h) => h.toLowerCase()), 60);
}

export function kindOfFile(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.har')) return 'HAR';
  if (lower.includes('postman')) return 'Postman collection';
  if (lower.endsWith('.xml') || lower.endsWith('.burp')) return 'Burp/XML';
  if (/openapi|swagger/i.test(lower)) return 'OpenAPI';
  if (lower.endsWith('.json')) return 'JSON';
  if (/\.(ya?ml)$/.test(lower)) return 'YAML';
  return 'Text';
}

export interface FileSummary {
  files: { name: string; kind: string; hosts: string[]; note: string }[];
  hosts: string[];
  contextText: string;
}

// Extract hosts and a compact context summary from pasted file contents (HAR / Postman / OpenAPI / Burp / text).
export function summarizeFiles(files: PlanFile[]): FileSummary {
  const list: FileSummary['files'] = [];
  const allHosts = new Set<string>();
  const contextParts: string[] = [];
  for (const f of (files || []).slice(0, 6)) {
    const name = String(f.name || 'attachment').slice(0, 120);
    const content = String(f.content || '').slice(0, 300_000);
    const kind = kindOfFile(name);
    const hosts = new Set<string>();
    let note = '';
    const urls: string[] = [];

    if (kind === 'HAR' || (content.trim().startsWith('{') && /"log"\s*:/.test(content.slice(0, 4000)))) {
      try {
        const j = JSON.parse(content) as { log?: { entries?: { request?: { url?: string; method?: string } }[] } };
        for (const e of j.log?.entries || []) {
          const u = e.request?.url;
          if (u) {
            urls.push(`${e.request?.method || 'GET'} ${u}`);
            try {
              hosts.add(new URL(u).hostname.toLowerCase());
            } catch {
              /* ignore */
            }
          }
        }
        note = `${j.log?.entries?.length || 0} requests`;
      } catch {
        for (const h of extractHosts(content)) hosts.add(h.toLowerCase());
        note = 'HAR (unparsed JSON)';
      }
    } else if (/postman/i.test(kind) || /"_postman_id"|"item"\s*:/.test(content.slice(0, 4000))) {
      try {
        const j = JSON.parse(content) as { item?: unknown };
        const walk = (items: unknown) => {
          if (!Array.isArray(items)) return;
          for (const it of items as Record<string, unknown>[]) {
            const req = (it.request as Record<string, unknown>) || {};
            const urlRaw = (req.url as { raw?: string } | string) || '';
            const raw = typeof urlRaw === 'string' ? urlRaw : urlRaw.raw || '';
            if (raw) {
              urls.push(`${String(req.method || 'GET')} ${raw}`);
              for (const h of extractHosts(raw)) hosts.add(h.toLowerCase());
            }
            if (Array.isArray(it.item)) walk(it.item);
          }
        };
        walk(j.item);
        note = `${urls.length} requests`;
      } catch {
        for (const h of extractHosts(content)) hosts.add(h.toLowerCase());
        note = 'Postman collection (unparsed)';
      }
    } else if (kind === 'OpenAPI' || /"openapi"\s*:|"swagger"\s*:/.test(content.slice(0, 4000))) {
      const serverUrls = [...content.matchAll(/https?:\/\/[^\s"'`,)}\]]+/g)].map((m) => m[0]);
      urls.push(...serverUrls.slice(0, 30));
      for (const h of extractHosts(content)) hosts.add(h.toLowerCase());
      const paths = [...content.matchAll(/^\s{2,6}\/(?![/])([a-zA-Z0-9_\-./{}:]+)\s*:/gm)].map((m) => '/' + m[1]).slice(0, 40);
      note = `${paths.length ? `${paths.length} paths` : 'API description'}${serverUrls.length ? ` · ${serverUrls.length} server URL(s)` : ''}`;
      if (paths.length) contextParts.push(`OpenAPI paths (${name}): ${paths.join(', ')}`);
    } else if (kind === 'Burp/XML') {
      for (const m of content.matchAll(/<url>([^<]+)<\/url>/gi)) urls.push(m[1]);
      for (const h of extractHosts(content)) hosts.add(h.toLowerCase());
      note = `${urls.length} URLs in XML`;
    } else {
      for (const h of extractHosts(content)) hosts.add(h.toLowerCase());
      note = `${content.length} chars of text`;
    }

    for (const h of hosts) allHosts.add(h);
    if (urls.length) contextParts.push(`${kind} ${name} sample requests (${urls.length}):\n${urls.slice(0, 25).join('\n')}`);
    list.push({ name, kind, hosts: [...hosts].slice(0, 30), note });
  }
  return {
    files: list,
    hosts: [...allHosts].slice(0, 80),
    contextText: contextParts.join('\n\n').slice(0, 6000),
  };
}

function pickTargetUrl(text: string, scope: ScopeConfig): string {
  const urls = (text.match(/https?:\/\/[^\s),;"'<>]+/g) || []).map((u) => u.replace(/[.,;]+$/, ''));
  for (const u of urls) {
    try {
      const parsed = new URL(u);
      const host = parsed.hostname.toLowerCase();
      if (scope.inScope.length === 0 || scope.inScope.some((p) => hostMatches(host, p))) {
        if (/(hackerone|bugcrowd|intigriti|yeswehack|federacy|openbugbounty|huntr|immunefi)\./i.test(host)) continue;
        return parsed.toString();
      }
    } catch {
      /* ignore */
    }
  }
  const host =
    scope.inScope.find((h) => !h.startsWith('*.')) ||
    scope.inScope[0]?.replace(/^\*\./, '') ||
    extractHosts(text).find((h) => !/\.(js|css|png|jpg|jpeg|svg|json|txt|pdf)$/i.test(h)) ||
    '';
  if (!host) return '';
  const isPrivate = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  return `${isPrivate ? 'http' : 'https'}://${host}/`;
}

function hostMatches(host: string, patternRaw: string): boolean {
  const pat = normalizeHost(patternRaw);
  const h = normalizeHost(host);
  if (!pat) return false;
  if (pat.startsWith('*.')) return h === pat.slice(2) || h.endsWith('.' + pat.slice(2));
  return h === pat || h.endsWith('.' + pat);
}

export function buildHeuristicPlan(text: string, files: PlanFile[] = [], targetUrlHint = ''): ParsedPlan {
  const content = String(text || '');
  const fileSummary = summarizeFiles(files);
  const scopeText = [content, fileSummary.hosts.join('\n')].filter(Boolean).join('\n');
  const scope = parseScopeText(content);
  const fileHosts = fileSummary.hosts.map((h) => h.toLowerCase());
  for (const h of fileHosts) {
    if (!scope.inScope.includes(h) && !scope.outOfScope.includes(h)) scope.inScope.push(h);
  }
  // If no explicit scope markers were found, treat mentioned hosts as the in-scope surface (excluding explicit "out" lines).
  if (scope.inScope.length === 0) {
    for (const h of extractHosts(content)) {
      if (!scope.outOfScope.includes(h.toLowerCase())) scope.inScope.push(h.toLowerCase());
    }
  }
  scope.inScope = uniq(scope.inScope.map((h) => h.toLowerCase()), 60);
  scope.outOfScope = uniq(scope.outOfScope.map((h) => h.toLowerCase()), 60).filter((h) => !scope.inScope.includes(h));

  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2);

  const headingRe =
    /^(in[\s-]?scope|out[\s-]?of[\s-]?scope|rules?|targets?|assets?|scope|program|title|name|rewards?|bounties|focus(?: areas?)?|features?|hosts?|what to (?:test|skip|perform|avoid)|notes?|description|out of scope:?)\s*:?\s*$/i;
  const titleLineRe = /^(program|title|name)\s*:/i;
  const avoid: string[] = [];
  const rules: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (titleLineRe.test(line)) continue;
    // Scope header lines (e.g. "In scope: api.example.com") are parsed into hosts, not rules.
    if (/^(in|out)[\s-]?scope\s*:/i.test(line) && extractHosts(line).length > 0) continue;
    const stripped = line.replace(/^(rules?|notes?|guidelines?|requirements?|focus(?: on)?|what to (?:perform|avoid|skip|test))\s*:\s*/i, '');
    const clauses = stripped
      .split(/;\s*|(?<=[.!?])\s+/)
      .map((c) => cleanLine(c))
      .filter(Boolean);
    for (const cleaned of clauses) {
      if (!cleaned || headingRe.test(cleaned) || /^https?:\/\//i.test(cleaned)) continue;
      if (AVOID_RE.test(cleaned)) avoid.push(cleaned);
      else if (RULE_RE.test(cleaned)) rules.push(cleaned);
    }
  }

  const lower = `${content}\n${fileSummary.contextText}`.toLowerCase();
  const focus = uniq(
    FOCUS_PATTERNS.filter(([re]) => re.test(lower)).map(([, label]) => label),
    12
  );
  if (focus.length === 0) {
    focus.push('Broken access control (IDOR, privilege escalation)', 'Authentication & session flaws', 'Injection (XSS, SQLi, SSTI)', 'Sensitive data exposure');
  }

  let host = '';
  try {
    host = targetUrlHint ? new URL(targetUrlHint.startsWith('http') ? targetUrlHint : `https://${targetUrlHint}`).hostname.toLowerCase() : '';
  } catch {
    host = '';
  }
  if (host && !scope.inScope.includes(host) && !scope.outOfScope.some((p) => hostMatches(host, p))) scope.inScope.unshift(host);

  const targetUrl = targetUrlHint || pickTargetUrl(content, scope);
  let targetHost = '';
  try {
    targetHost = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    targetHost = '';
  }
  if (targetHost && !scope.inScope.includes(targetHost) && !scope.outOfScope.some((p) => hostMatches(targetHost, p))) {
    scope.inScope.unshift(targetHost);
  }

  const firstSentence = lines
    .map(cleanLine)
    .find(
      (l) =>
        l.length > 24 &&
        extractHosts(l).length === 0 &&
        !headingRe.test(l) &&
        !/^(focus on|rules?|rewards?|in[\s-]?scope|out[\s-]?of[\s-]?scope|please|no |do not|what to|target|program)\b/i.test(l)
    );
  const description =
    (firstSentence ? firstSentence.slice(0, 360) : '') ||
    (targetHost
      ? `Black-box security audit of ${targetHost}${scope.inScope.length > 1 ? ` and ${scope.inScope.length - 1} related in-scope asset(s)` : ''}.`
      : 'Security audit plan generated from the pasted brief.');

  const nameSource =
    (content.match(/^(?:program|title|name|project)\s*[:\-]\s*(.+)$/im) || [])[1] ||
    (content.split(/\r?\n/).find((l) => l.trim().length > 3 && l.trim().length < 70 && !/https?:\/\/|scope/i.test(l)) || '').trim();
  const name = (nameSource || (targetHost ? `Audit — ${targetHost}` : 'New audit')).slice(0, 80);

  const mode: ParsedPlan['mode'] = /\b(cidr|ip range|network|hosts?\s*:|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\/\d+)\b/i.test(content)
    ? 'network'
    : /(bug bounty|vulnerability disclosure|program brief|in scope|out of scope|reward|bounty)/i.test(content)
      ? 'program'
      : 'website';

  return {
    name,
    targetUrl,
    description,
    mode,
    inScope: scope.inScope,
    outOfScope: scope.outOfScope,
    targets: uniq(
      [
        ...targetUrl ? [targetUrl] : [],
        ...(content.match(/https?:\/\/[^\s),;"'<>]+/g) || []).filter((u) => !/hackerone|bugcrowd|intigriti|yeswehack/i.test(u)).slice(0, 8),
        ...scope.inScope.slice(0, 12),
      ],
      20
    ),
    rules: uniq(rules, 14),
    avoid: uniq(avoid, 14),
    focus,
    notes: scope.notes.slice(0, 300) || `Mode: ${mode}. ${scope.inScope.length} in-scope, ${scope.outOfScope.length} out-of-scope host(s).`,
    source: 'heuristics',
  };
}

export interface AiPlanPartial {
  name?: unknown;
  targetUrl?: unknown;
  description?: unknown;
  mode?: unknown;
  inScope?: unknown;
  outOfScope?: unknown;
  targets?: unknown;
  rules?: unknown;
  avoid?: unknown;
  focus?: unknown;
  notes?: unknown;
}

function strArray(v: unknown, limit = 16): string[] {
  if (!Array.isArray(v)) return [];
  return uniq(
    v
      .filter((x): x is string => typeof x === 'string')
      .map((x) => cleanLine(x, 320))
      .filter(Boolean),
    limit
  );
}

export function mergeAiPlan(ai: AiPlanPartial | null, heuristic: ParsedPlan, files: PlanFile[] = []): ParsedPlan {
  if (!ai || typeof ai !== 'object') return heuristic;
  const fileHosts = summarizeFiles(files).hosts.map((h) => h.toLowerCase());
  const aiIn = hostList(ai.inScope);
  const aiOut = hostList(ai.outOfScope);
  const out = uniq([...aiOut, ...heuristic.outOfScope], 60);
  const inScope = uniq(
    [...aiIn, ...heuristic.inScope, ...fileHosts].map((h) => h.toLowerCase()).filter((h) => !out.some((o) => hostMatches(h, o))),
    60
  );

  let targetUrl = typeof ai.targetUrl === 'string' && ai.targetUrl.trim() ? ai.targetUrl.trim() : heuristic.targetUrl;
  if (targetUrl && !/^https?:\/\//i.test(targetUrl)) targetUrl = `https://${targetUrl}`;
  let targetHost = '';
  try {
    targetHost = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    targetUrl = heuristic.targetUrl;
    try {
      targetHost = new URL(targetUrl).hostname.toLowerCase();
    } catch {
      targetHost = '';
    }
  }
  if (targetHost && !inScope.includes(targetHost) && !out.some((o) => hostMatches(targetHost, o))) inScope.unshift(targetHost);

  const targetList = strArray(ai.targets, 20);
  const aiRules = strArray(ai.rules, 16);
  const aiAvoid = strArray(ai.avoid, 16);
  const aiFocus = strArray(ai.focus, 12);

  return {
    name: (typeof ai.name === 'string' && ai.name.trim() ? ai.name.trim() : heuristic.name).slice(0, 100),
    targetUrl: targetUrl || heuristic.targetUrl,
    description: (typeof ai.description === 'string' && ai.description.trim() ? ai.description.trim() : heuristic.description).slice(0, 1200),
    mode: ai.mode === 'program' || ai.mode === 'network' || ai.mode === 'website' ? ai.mode : heuristic.mode,
    inScope: inScope.length ? inScope : heuristic.inScope,
    outOfScope: out,
    targets: uniq([...targetList, ...(targetUrl ? [targetUrl] : []), ...inScope.slice(0, 12)], 20),
    rules: uniq([...aiRules, ...heuristic.rules], 16),
    avoid: uniq([...aiAvoid, ...heuristic.avoid], 16),
    focus: aiFocus.length ? uniq([...aiFocus, ...heuristic.focus], 14) : heuristic.focus,
    notes: (typeof ai.notes === 'string' && ai.notes.trim() ? ai.notes.trim() : heuristic.notes).slice(0, 400),
    source: 'ai',
  };
}

export function planToScope(plan: ParsedPlan): ScopeConfig {
  return {
    inScope: plan.inScope,
    outOfScope: plan.outOfScope,
    notes: plan.notes || plan.description.slice(0, 400),
    source: plan.source === 'ai' ? 'ai' : 'auto',
  };
}
