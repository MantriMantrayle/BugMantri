// Temporary email inboxes for automated account creation (IDOR testing).
// Free providers, no API key. Provider chain in priority order:
//   smailpro → tempmail.ai → emailnator → internxt → openinbox → mail.tm → mail.gw → guerrilla
// If a target rejects an inbox as "temporary / disposable email", the IDOR tester calls
// createTempInbox again with the rejected provider excluded, so the next site in the chain is used.

export type MailProvider =
  | 'smailpro'
  | 'tempmail.ai'
  | 'emailnator'
  | 'internxt'
  | 'openinbox'
  | 'mail.tm'
  | 'mail.gw'
  | 'guerrilla';

export const MAIL_PROVIDERS: MailProvider[] = [
  'smailpro',
  'tempmail.ai',
  'emailnator',
  'internxt',
  'openinbox',
  'mail.tm',
  'mail.gw',
  'guerrilla',
];

export interface TempInbox {
  address: string;
  provider: MailProvider;
  password?: string;
  token?: string;
  id?: string;
  sid?: string;
  cookies?: string;
  xsrf?: string;
  createdAt: number;
}

export interface MailMessage {
  subject: string;
  from: string;
  body: string;
}

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TMA_BASE = 'https://www.tempmail.ai/api/v1';

declare global {
  // eslint-disable-next-line no-var
  var __bmMailCooldown: Record<string, number> | undefined;
  // eslint-disable-next-line no-var
  var __bmTmaAccounts: { id: string; address: string; password: string; token?: string }[] | undefined;
}

// Providers that just failed are skipped for a while so the chain stays fast.
const COOLDOWN_MS: Record<MailProvider, number> = {
  smailpro: 10 * 60_000,
  'tempmail.ai': 90_000,
  emailnator: 5 * 60_000,
  internxt: 5 * 60_000,
  openinbox: 30 * 60_000,
  'mail.tm': 10 * 60_000,
  'mail.gw': 10 * 60_000,
  guerrilla: 5 * 60_000,
};

function cooldowns(): Record<string, number> {
  if (!globalThis.__bmMailCooldown) globalThis.__bmMailCooldown = {};
  return globalThis.__bmMailCooldown;
}

function inCooldown(provider: MailProvider): boolean {
  return (cooldowns()[provider] || 0) > Date.now();
}

function markFailed(provider: MailProvider) {
  cooldowns()[provider] = Date.now() + COOLDOWN_MS[provider];
}

function markOk(provider: MailProvider) {
  delete cooldowns()[provider];
}

function tmaAccounts(): { id: string; address: string; password: string; token?: string }[] {
  if (!globalThis.__bmTmaAccounts) globalThis.__bmTmaAccounts = [];
  return globalThis.__bmTmaAccounts;
}

function rand(n = 8): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function str(v: unknown): string | undefined {
  if (typeof v === 'string' && v) return v;
  if (typeof v === 'number') return String(v);
  return undefined;
}

function stripHtml(html: string): string {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>[\s\S]*?<\/a>/gi, ' $1 ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

interface FetchResult {
  status: number;
  text: string;
  json: unknown;
  setCookies: string[];
}

async function jfetch(url: string, opts: RequestInit = {}, timeoutMs = 15000): Promise<FetchResult> {
  try {
    const res = await fetch(url, {
      ...opts,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...((opts.headers as Record<string, string>) || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    return { status: res.status, text, json, setCookies };
  } catch {
    return { status: 0, text: '', json: null, setCookies: [] };
  }
}

// ---- 1. SmailPro (priority site; the web endpoint wants a Turnstile header for logged-out users,
//         so without one it answers 403 and the chain moves on to the next provider) ----

async function trySmailpro(prefix: string): Promise<TempInbox | null> {
  const username = `${prefix}${rand(6)}`.toLowerCase().replace(/[^a-z0-9]/g, '');
  const urls = [
    `https://smailpro.com/app/create?username=${username}&type=alias&domain=gmail.com&server=1`,
    `https://smailpro.com/app/create?username=${username}&type=temp&server=1`,
  ];
  for (const url of urls) {
    const res = await jfetch(
      url,
      {
        headers: {
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://smailpro.com/temporary-email',
          Origin: 'https://smailpro.com',
        },
      },
      8000
    );
    const j = res.json as { code?: number; msg?: string; items?: Record<string, unknown>[]; email?: string } | null;
    if (res.status >= 400 || !j) continue;
    if (typeof j.code === 'number' && j.code >= 400) continue;
    const item = Array.isArray(j.items) ? j.items[0] : undefined;
    const address = str(item?.email) || str(item?.address) || str(item?.mail) || str(j.email);
    if (!address || !address.includes('@')) continue;
    const sid = str(item?.sid);
    return { address, provider: 'smailpro', id: sid, sid, token: str(item?.token), createdAt: Date.now() };
  }
  return null;
}

// ---- 2. TempMail.ai (accounts + bearer token; official JSON API) ----

async function tmaDeleteRemote(acc: { id: string; address: string; password: string; token?: string }, token?: string) {
  let bearer = token || acc.token;
  if (!bearer) {
    const tk = await jfetch(
      `${TMA_BASE}/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://www.tempmail.ai', Referer: 'https://www.tempmail.ai/' },
        body: JSON.stringify({ address: acc.address, password: acc.password }),
      },
      10000
    );
    bearer = (tk.json as { token?: string } | null)?.token;
  }
  if (!bearer) return;
  await jfetch(`${TMA_BASE}/accounts/${encodeURIComponent(acc.id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${bearer}`, Origin: 'https://www.tempmail.ai', Referer: 'https://www.tempmail.ai/' },
  }, 10000);
}

async function tryTempMailAi(prefix: string): Promise<TempInbox | null> {
  void prefix;
  const list = tmaAccounts();
  const headers = { 'Content-Type': 'application/json', Origin: 'https://www.tempmail.ai', Referer: 'https://www.tempmail.ai/' };
  const create = () => jfetch(`${TMA_BASE}/accounts`, { method: 'POST', headers, body: '{}' }, 12000);
  let res = await create();
  if (res.status === 409 && list.length > 0) {
    // Free plan allows a small number of active mailboxes per IP: free the ones this server created, then retry.
    while (list.length > 0) {
      const oldest = list.shift()!;
      await tmaDeleteRemote(oldest).catch(() => undefined);
    }
    res = await create();
  }
  if (res.status >= 400) return null;
  const j = res.json as { id?: string; address?: string; password?: string } | null;
  if (!j?.address || !j.password) return null;
  const tk = await jfetch(
    `${TMA_BASE}/token`,
    { method: 'POST', headers, body: JSON.stringify({ address: j.address, password: j.password }) },
    12000
  );
  const token = (tk.json as { token?: string } | null)?.token;
  if (!token) return null;
  const acc = { id: str(j.id) || j.address, address: j.address, password: j.password, token };
  list.push(acc);
  while (list.length > 12) list.shift();
  return { address: j.address, provider: 'tempmail.ai', password: j.password, token, id: acc.id, createdAt: Date.now() };
}

// ---- 3. Emailnator (Gmail / GoogleMail addresses) ----

async function tryEmailnator(prefix: string): Promise<TempInbox | null> {
  void prefix;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Origin: 'https://www.emailnator.com',
    Referer: 'https://www.emailnator.com/',
  };
  const bodies = [JSON.stringify({ ids: [1, 2, 3, 8] }), JSON.stringify({ email: ['gmail.com', 'googlemail.com'], plusGmail: false, dotGmail: false })];
  for (const body of bodies) {
    const res = await jfetch('https://www.emailnator.com/api/generate-email', { method: 'POST', headers, body }, 9000);
    const j = res.json as { email?: string | string[]; status?: string; message?: string } | null;
    if (res.status >= 400 || !j) continue;
    const raw = Array.isArray(j.email) ? j.email[0] : j.email;
    if (typeof raw === 'string' && raw.includes('@')) {
      return { address: raw, provider: 'emailnator', createdAt: Date.now() };
    }
  }
  return null;
}

// ---- 4. Internxt Temp Mail (cookie + XSRF token) ----

async function tryInternxt(prefix: string): Promise<TempInbox | null> {
  void prefix;
  const page = await jfetch(
    'https://internxt.com/temporary-email',
    { headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } },
    12000
  );
  if (page.status >= 400) return null;
  const cookies = page.setCookies.map((c) => c.split(';')[0]).join('; ');
  const xsrfRaw = (cookies.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '';
  const xsrf = xsrfRaw ? decodeURIComponent(xsrfRaw) : '';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Referer: 'https://internxt.com/temporary-email',
    Origin: 'https://internxt.com',
    ...(cookies ? { Cookie: cookies } : {}),
    ...(xsrf ? { 'X-XSRF-TOKEN': xsrf } : {}),
  };
  const res = await jfetch('https://internxt.com/api/temp-mail/create-email', { headers }, 12000);
  const j = res.json as { address?: string; token?: string; message?: string } | null;
  if (res.status >= 400 || !j?.address || !j.token) return null;
  return { address: j.address, provider: 'internxt', token: j.token, cookies, xsrf, createdAt: Date.now() };
}

// ---- 5. OpenInbox (browser-verified web endpoint; API-key-only from scripts, kept as best effort) ----

async function tryOpenInbox(prefix: string): Promise<TempInbox | null> {
  const fingerprint = `${prefix}-${rand(20)}-${Date.now().toString(36)}`;
  const res = await jfetch(
    'https://api.openinbox.io/api/inbox',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://openinbox.io', Referer: 'https://openinbox.io/' },
      body: JSON.stringify({ fingerprint }),
    },
    8000
  );
  if (res.status >= 400) return null;
  const j = res.json as { data?: Record<string, unknown>; id?: string; address?: string; token?: string } | null;
  const d = (j?.data && typeof j.data === 'object' ? j.data : j) as Record<string, unknown> | null;
  const address = str(d?.address);
  if (!address || !address.includes('@')) return null;
  return { address, provider: 'openinbox', id: str(d?.id), token: str(d?.token), createdAt: Date.now() };
}

// ---- 6-8. mail.tm / mail.gw / Guerrilla Mail ----

async function tryMailTmApi(host: 'https://api.mail.tm' | 'https://api.mail.gw', prefix: string): Promise<TempInbox | null> {
  const dom = await jfetch(`${host}/domains`);
  const members = ((dom.json as { 'hydra:member'?: { domain?: string; isActive?: boolean }[] } | null)?.['hydra:member'] || []).filter((d) => d && d.domain);
  const active = members.find((d) => d.isActive) || members[0];
  if (!active?.domain) return null;
  const address = `${prefix}${rand(6)}@${active.domain}`.toLowerCase();
  const password = `Bm!${rand(10)}${rand(6)}`;
  const created = await jfetch(`${host}/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address, password }),
  });
  if (created.status >= 400) return null;
  const tok = await jfetch(`${host}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address, password }),
  });
  const token = (tok.json as { token?: string } | null)?.token;
  if (!token) return null;
  return { address, provider: host.includes('mail.gw') ? 'mail.gw' : 'mail.tm', password, token, createdAt: Date.now() };
}

async function tryGuerrilla(prefix: string): Promise<TempInbox | null> {
  const base = 'https://api.guerrillamail.com/ajax.php';
  const first = await jfetch(`${base}?f=get_email_address&lang=en&site=guerrillamail.com`);
  const sid = (first.json as { sid_token?: string } | null)?.sid_token;
  if (!sid) return null;
  const uname = `${prefix}${rand(6)}`.toLowerCase().slice(0, 22);
  const set = await jfetch(
    `${base}?f=set_email_user&email_user=${encodeURIComponent(uname)}&lang=en&site=guerrillamail.com&sid_token=${encodeURIComponent(sid)}`
  );
  const address =
    (set.json as { email_addr?: string } | null)?.email_addr || (first.json as { email_addr?: string } | null)?.email_addr;
  if (!address) return null;
  return { address, provider: 'guerrilla', sid, createdAt: Date.now() };
}

const CHAIN: { id: MailProvider; create: (prefix: string) => Promise<TempInbox | null> }[] = [
  { id: 'smailpro', create: trySmailpro },
  { id: 'tempmail.ai', create: tryTempMailAi },
  { id: 'emailnator', create: tryEmailnator },
  { id: 'internxt', create: tryInternxt },
  { id: 'openinbox', create: tryOpenInbox },
  { id: 'mail.tm', create: (p) => tryMailTmApi('https://api.mail.tm', p) },
  { id: 'mail.gw', create: (p) => tryMailTmApi('https://api.mail.gw', p) },
  { id: 'guerrilla', create: tryGuerrilla },
];

export async function createTempInbox(prefix = 'bm', opts: { exclude?: Iterable<string> } = {}): Promise<TempInbox | null> {
  const exclude = new Set(opts.exclude || []);
  const p = `${prefix}${rand(4)}`;
  for (const provider of CHAIN) {
    if (exclude.has(provider.id)) continue;
    if (inCooldown(provider.id)) continue;
    let inbox: TempInbox | null = null;
    try {
      inbox = await provider.create(p);
    } catch {
      inbox = null;
    }
    if (inbox) {
      markOk(provider.id);
      return inbox;
    }
    markFailed(provider.id);
  }
  return null;
}

export async function deleteTempInbox(inbox: TempInbox | null | undefined): Promise<void> {
  if (!inbox) return;
  if (inbox.provider !== 'tempmail.ai' || !inbox.id) return;
  const list = tmaAccounts();
  const idx = list.findIndex((a) => a.id === inbox.id);
  const acc = idx >= 0 ? list.splice(idx, 1)[0] : { id: inbox.id, address: inbox.address, password: inbox.password || '', token: inbox.token };
  await tmaDeleteRemote(acc, inbox.token).catch(() => undefined);
}

function maybeDecodeBody(body: string): string {
  const b = (body || '').trim();
  if (!b) return '';
  if (!b.includes('<') && !b.includes('\n') && b.length > 40 && /^[A-Za-z0-9+/=\s]+$/.test(b)) {
    try {
      const decoded = Buffer.from(b, 'base64').toString('utf8');
      if (decoded && /[\x20-\x7e\s]{20,}/.test(decoded)) return decoded;
    } catch {
      /* not base64 */
    }
  }
  return body;
}

async function pollTempMailAi(inbox: TempInbox): Promise<MailMessage | null> {
  if (!inbox.token) return null;
  const list = await jfetch(`${TMA_BASE}/messages?limit=100`, { headers: { Authorization: `Bearer ${inbox.token}` } });
  const items = (list.json as { items?: { id?: string }[] } | null)?.items || [];
  for (const item of items.slice(0, 3)) {
    if (!item.id) continue;
    const full = await jfetch(`${TMA_BASE}/messages/${encodeURIComponent(item.id)}`, {
      headers: { Authorization: `Bearer ${inbox.token}` },
    });
    const j = full.json as
      | { id?: string; from?: string; subject?: string; text?: string; html?: string; verification_code?: string }
      | null;
    if (!j) continue;
    const body =
      j.text || (j.html ? stripHtml(j.html) : '') || (j.verification_code ? `Verification code: ${j.verification_code}` : '');
    if (body) return { subject: j.subject || '', from: j.from || '', body };
  }
  return null;
}

async function pollInternxt(inbox: TempInbox): Promise<MailMessage | null> {
  if (!inbox.token) return null;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Referer: 'https://internxt.com/temporary-email',
    ...(inbox.cookies ? { Cookie: inbox.cookies } : {}),
    ...(inbox.xsrf ? { 'X-XSRF-TOKEN': inbox.xsrf } : {}),
  };
  const qs = `email=${encodeURIComponent(inbox.address)}&token=${encodeURIComponent(inbox.token)}`;
  const list = await jfetch(`https://internxt.com/api/temp-mail/get-inbox?${qs}`, { headers });
  const arr = Array.isArray(list.json)
    ? (list.json as { id?: string; from?: string; subject?: string; body?: string }[])
    : [];
  const first = arr[0];
  if (!first) return null;
  if (first.body) return { subject: first.subject || '', from: first.from || '', body: String(first.body) };
  if (!first.id) return null;
  const full = await jfetch(
    `https://internxt.com/api/temp-mail/get-message?${qs}&messageId=${encodeURIComponent(first.id)}`,
    { headers }
  );
  const j = full.json as { body?: string; html?: string; subject?: string; from?: string } | null;
  if (!j) return null;
  const body = j.body || (j.html ? stripHtml(j.html) : '');
  return body ? { subject: j.subject || first.subject || '', from: j.from || first.from || '', body } : null;
}

async function pollEmailnator(inbox: TempInbox): Promise<MailMessage | null> {
  const headers = {
    'Content-Type': 'application/json',
    Origin: 'https://www.emailnator.com',
    Referer: 'https://www.emailnator.com/',
  };
  const list = await jfetch('https://www.emailnator.com/api/message-list', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: inbox.address, limit: 20 }),
  });
  type EnItem = { messageID?: string; id?: string; from?: string; subject?: string; content?: string; body?: string };
  const j = list.json as { messageData?: EnItem[]; messages?: EnItem[] } | EnItem[] | null;
  const arr: EnItem[] = Array.isArray(j) ? j : j?.messageData || j?.messages || [];
  for (const item of arr.slice(0, 3)) {
    if (item.body || item.content) {
      return { subject: item.subject || '', from: item.from || '', body: item.body || item.content || '' };
    }
    const id = item.messageID || item.id;
    if (!id) continue;
    const full = await jfetch(`https://www.emailnator.com/api/message/${encodeURIComponent(id)}`);
    const m = full.json as { content?: string; body?: string; html?: string; subject?: string; from?: string } | null;
    if (!m) continue;
    const raw = m.content || m.body || m.html || '';
    const body = /<[a-z][\s\S]*>/i.test(raw) ? stripHtml(raw) : raw;
    if (body) return { subject: m.subject || item.subject || '', from: m.from || item.from || '', body };
  }
  return null;
}

async function pollOpenInbox(inbox: TempInbox): Promise<MailMessage | null> {
  if (!inbox.id) return null;
  const auth: Record<string, string> = inbox.token ? { Authorization: `Bearer ${inbox.token}` } : {};
  const list = await jfetch(
    `https://api.openinbox.io/api/emails/inbox/${encodeURIComponent(inbox.id)}?page=1&limit=30`,
    { headers: auth }
  );
  const j = list.json as
    | { emails?: { id?: string; from?: string; subject?: string }[]; items?: { id?: string; from?: string; subject?: string }[]; data?: { id?: string; from?: string; subject?: string }[] }
    | null;
  const first = (j?.emails || j?.items || j?.data || [])[0];
  if (!first?.id) return null;
  const full = await jfetch(`https://api.openinbox.io/api/emails/${encodeURIComponent(first.id)}`, { headers: auth });
  const m = full.json as { text?: string; html?: string; subject?: string; from?: string } | null;
  if (!m) return null;
  const body = m.text || (m.html ? stripHtml(m.html) : '');
  return body ? { subject: m.subject || first.subject || '', from: m.from || first.from || '', body } : null;
}

async function pollSmailpro(inbox: TempInbox): Promise<MailMessage | null> {
  const res = await jfetch(
    `https://smailpro.com/app/message?email=${encodeURIComponent(inbox.address)}${inbox.sid ? `&sid=${encodeURIComponent(inbox.sid)}` : ''}`,
    { headers: { Accept: 'application/json, text/plain, */*', Referer: 'https://smailpro.com/temporary-email' } }
  );
  const j = res.json as { items?: { subject?: string; from?: string; body?: string; html?: string }[] } | null;
  const first = j?.items?.[0];
  if (!first) return null;
  const body = first.body || (first.html ? stripHtml(first.html) : '');
  return body ? { subject: first.subject || '', from: first.from || '', body } : null;
}

async function pollOnce(inbox: TempInbox): Promise<MailMessage | null> {
  switch (inbox.provider) {
    case 'tempmail.ai':
      return pollTempMailAi(inbox);
    case 'internxt':
      return pollInternxt(inbox);
    case 'emailnator':
      return pollEmailnator(inbox);
    case 'openinbox':
      return pollOpenInbox(inbox);
    case 'smailpro':
      return pollSmailpro(inbox);
    case 'mail.tm':
    case 'mail.gw': {
      const host = inbox.provider === 'mail.tm' ? 'https://api.mail.tm' : 'https://api.mail.gw';
      const list = await jfetch(`${host}/messages`, { headers: { Authorization: `Bearer ${inbox.token}` } });
      const members = (list.json as { 'hydra:member'?: { id?: string }[] } | null)?.['hydra:member'] || [];
      for (const m of members.slice(0, 3)) {
        if (!m.id) continue;
        const full = await jfetch(`${host}/messages/${m.id}`, { headers: { Authorization: `Bearer ${inbox.token}` } });
        const j = full.json as { subject?: string; from?: { address?: string }; text?: string; html?: string[] | string } | null;
        if (!j) continue;
        const body = j.text || (Array.isArray(j.html) ? j.html.join('\n') : j.html) || '';
        if (body) return { subject: j.subject || '', from: j.from?.address || '', body };
      }
      return null;
    }
    case 'guerrilla': {
      const base = 'https://api.guerrillamail.com/ajax.php';
      const check = await jfetch(`${base}?f=check_email&seq=0&sid_token=${encodeURIComponent(inbox.sid || '')}`);
      const list = (check.json as { list?: { mail_id?: string; mail_from?: string; mail_subject?: string }[] } | null)?.list || [];
      for (const item of list.slice(0, 5)) {
        if (!item.mail_id) continue;
        const from = item.mail_from || '';
        const subject = item.mail_subject || '';
        if (/guerrillamail/i.test(from) && /welcome to guerrilla mail/i.test(subject)) continue;
        const full = await jfetch(
          `${base}?f=fetch_email&email_id=${encodeURIComponent(item.mail_id)}&sid_token=${encodeURIComponent(inbox.sid || '')}`
        );
        const j = full.json as { mail_subject?: string; mail_from?: string; mail_body?: string } | null;
        const body = maybeDecodeBody(String(j?.mail_body || ''));
        if (body) return { subject: j?.mail_subject || subject, from: j?.mail_from || from, body };
      }
      return null;
    }
    default:
      return null;
  }
}

export async function waitForMail(inbox: TempInbox, timeoutMs = 45000, pollMs = 3500): Promise<MailMessage | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const msg = await pollOnce(inbox);
      if (msg) return msg;
    } catch {
      /* keep polling */
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return null;
}
