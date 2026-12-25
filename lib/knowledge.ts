import fs from 'node:fs';
import path from 'node:path';

export interface KnowledgeDoc {
  id: string;
  title: string;
  category: 'skill' | 'playbook' | 'other';
  text: string;
  haystack: string;
}

interface KbState {
  docs: KnowledgeDoc[];
}

declare global {
  // eslint-disable-next-line no-var
  var __bmKb: KbState | undefined;
}

function kbDir(): string {
  return path.join(process.cwd(), 'knowledge');
}

function walk(dir: string, out: string[]) {
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) out.push(full);
  }
}

function titleOf(id: string, text: string): string {
  const m = text.match(/^#\s+(.+)$/m);
  if (m) return m[1].trim().slice(0, 140);
  return id.split('/').pop()!.replace(/\.md$/i, '');
}

function loadKb(): KnowledgeDoc[] {
  if (globalThis.__bmKb) return globalThis.__bmKb.docs;
  const root = kbDir();
  const files: string[] = [];
  walk(root, files);
  const docs: KnowledgeDoc[] = [];
  for (const f of files) {
    try {
      const stat = fs.statSync(f);
      if (stat.size > 300_000) continue;
      const text = fs.readFileSync(f, 'utf8');
      const id = path.relative(root, f).split(path.sep).join('/');
      const top = id.split('/')[0];
      const category: KnowledgeDoc['category'] = top === 'skills' ? 'skill' : top === 'playbooks' ? 'playbook' : 'other';
      const title = titleOf(id, text);
      docs.push({ id, title, category, text, haystack: `${id}\n${title}\n${text.slice(0, 60_000)}`.toLowerCase() });
    } catch {
      /* ignore unreadable files */
    }
  }
  globalThis.__bmKb = { docs };
  return docs;
}

const STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were', 'will', 'any', 'all',
  'how', 'what', 'when', 'which', 'your', 'you', 'use', 'using', 'can', 'not', 'but', 'has', 'have', 'its',
  'their', 'them', 'then', 'than', 'also', 'more', 'most', 'one', 'two', 'out', 'about', 'via', 'per',
]);

function terms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/[^a-z0-9./_-]+/).filter((t) => t.length > 2 && !STOP.has(t)))].slice(0, 12);
}

export interface KnowledgeHit {
  id: string;
  title: string;
  category: KnowledgeDoc['category'];
  score: number;
  snippet: string;
}

export function searchKnowledge(query: string, limit = 4): KnowledgeHit[] {
  const qTerms = terms(query);
  if (qTerms.length === 0) return [];
  const docs = loadKb();
  const scored: { doc: KnowledgeDoc; score: number }[] = [];
  for (const doc of docs) {
    let score = 0;
    const head = `${doc.id} ${doc.title}`.toLowerCase();
    for (const t of qTerms) {
      if (head.includes(t)) score += 10;
      const idx = doc.haystack.indexOf(t);
      if (idx !== -1) {
        score += 2;
        const second = doc.haystack.indexOf(t, idx + 1);
        if (second !== -1) score += 1;
      }
    }
    if (score > 0) scored.push({ doc, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ doc, score }) => {
    const lower = doc.text.toLowerCase();
    let pos = -1;
    for (const t of qTerms) {
      const p = lower.indexOf(t);
      if (p !== -1 && (pos === -1 || p < pos)) pos = p;
    }
    const start = Math.max(0, pos - 500);
    const end = Math.min(doc.text.length, (pos === -1 ? 0 : pos) + 1200);
    const snippet = (start > 0 ? '…' : '') + doc.text.slice(start, end).trim() + (end < doc.text.length ? '…' : '');
    return { id: doc.id, title: doc.title, category: doc.category, score, snippet };
  });
}

export function knowledgeContext(query: string, maxDocs = 2, maxChars = 1500): string {
  const hits = searchKnowledge(query, maxDocs);
  if (hits.length === 0) return '';
  return hits
    .map((h) => `### Knowledge: ${h.title} (${h.id})\n${h.snippet.slice(0, maxChars)}`)
    .join('\n\n');
}

export function knowledgeStats() {
  const docs = loadKb();
  const skills = docs.filter((d) => d.category === 'skill');
  const playbooks = docs.filter((d) => d.category === 'playbook');
  const skillNames = skills
    .map((d) => d.id.replace(/^skills\//, '').replace(/\/SKILL\.md$/i, '').replace(/\/.*$/, ''))
    .sort();
  return {
    total: docs.length,
    skills: skills.length,
    playbooks: playbooks.length,
    skillNames,
    playbookTitles: playbooks.map((p) => ({ id: p.id, title: p.title })),
    bytes: docs.reduce((s, d) => s + d.text.length, 0),
  };
}
