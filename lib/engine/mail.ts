// Temporary email inboxes for automated account creation (IDOR testing).
// Free providers, no API key: mail.tm / mail.gw (REST, hydra format) with Guerrilla Mail as fallback.

export interface TempInbox {
  address: string;
  provider: 'mail.tm' | 'mail.gw' | 'guerrilla';
  password?: string;
  token?: string;
  sid?: string;
  createdAt: number;
}

export interface MailMessage {
  subject: string;
  from: string;
  body: string;
}

const UA = 'Mozilla/5.0 (compatible; BugMantri/1.0; +https://bugmantri.app)';

function rand(n = 8): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

async function jfetch(url: string, opts: RequestInit = {}, timeoutMs = 15000): Promise<{ status: number; text: string; json: unknown }> {
  try {
    const res = await fetch(url, {
      ...opts,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, text, json };
  } catch {
    return { status: 0, text: '', json: null };
  }
}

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
  const set = await jfetch(`${base}?f=set_email_user&email_user=${encodeURIComponent(uname)}&lang=en&site=guerrillamail.com&sid_token=${encodeURIComponent(sid)}`);
  const address = (set.json as { email_addr?: string } | null)?.email_addr || (first.json as { email_addr?: string } | null)?.email_addr;
  if (!address) return null;
  return { address, provider: 'guerrilla', sid, createdAt: Date.now() };
}

export async function createTempInbox(prefix = 'bm'): Promise<TempInbox | null> {
  const p = `${prefix}${rand(4)}`;
  const tm = await tryMailTmApi('https://api.mail.tm', p);
  if (tm) return tm;
  const gw = await tryMailTmApi('https://api.mail.gw', p);
  if (gw) return gw;
  return tryGuerrilla(p);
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

async function pollOnce(inbox: TempInbox): Promise<MailMessage | null> {
  if (inbox.provider === 'mail.tm' || inbox.provider === 'mail.gw') {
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
  // Guerrilla Mail
  const base = 'https://api.guerrillamail.com/ajax.php';
  const check = await jfetch(`${base}?f=check_email&seq=0&sid_token=${encodeURIComponent(inbox.sid || '')}`);
  const list = (check.json as { list?: { mail_id?: string; mail_from?: string; mail_subject?: string }[] } | null)?.list || [];
  for (const item of list.slice(0, 5)) {
    if (!item.mail_id) continue;
    const from = item.mail_from || '';
    const subject = item.mail_subject || '';
    if (/guerrillamail/i.test(from) && /welcome to guerrilla mail/i.test(subject)) continue;
    const full = await jfetch(`${base}?f=fetch_email&email_id=${encodeURIComponent(item.mail_id)}&sid_token=${encodeURIComponent(inbox.sid || '')}`);
    const j = full.json as { mail_subject?: string; mail_from?: string; mail_body?: string } | null;
    const body = maybeDecodeBody(String(j?.mail_body || ''));
    if (body) return { subject: j?.mail_subject || subject, from: j?.mail_from || from, body };
  }
  return null;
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
