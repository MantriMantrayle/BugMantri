// Best-effort email notifications to the main administrator (new signups waiting for approval).
// Transports, tried in order:
//   1. RESEND_API_KEY (+ optional MAIL_FROM) — Resend HTTP API (https://resend.com/api-keys)
//   2. SMTP_USER + SMTP_PASS (+ optional SMTP_HOST, SMTP_PORT, MAIL_FROM) — e.g. Gmail App Password on smtp.gmail.com:465
//   3. ADMIN_NOTIFY_WEBHOOK — any URL that accepts a JSON POST
//   4. FormSubmit AJAX — keyless relay (one-time "Activate Form" click in the admin inbox)
import tls from 'node:tls';
import { ADMIN_EMAIL } from './auth';
import * as store from './store';
import type { User } from './types';

export interface NotifyResult {
  ok: boolean;
  via: string;
  detail?: string;
}

export interface MailConfig {
  resendApiKey: string;
  mailFrom: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  webhook: string;
}

// Mail settings saved from the Admin Dashboard (stored as the 'mail' singleton) take precedence over
// Render environment variables, so the administrator can enable email delivery without redeploying.
export async function getMailConfig(): Promise<MailConfig> {
  let saved: Partial<MailConfig> = {};
  try {
    saved = (await store.getSingleton<Partial<MailConfig>>('mail', {})) || {};
  } catch {
    saved = {};
  }
  const pick = (a?: string, b?: string) => String(a || b || '').trim();
  return {
    resendApiKey: pick(saved.resendApiKey, process.env.RESEND_API_KEY),
    mailFrom: pick(saved.mailFrom, process.env.MAIL_FROM),
    smtpHost: pick(saved.smtpHost, process.env.SMTP_HOST) || 'smtp.gmail.com',
    smtpPort: Number(saved.smtpPort || process.env.SMTP_PORT || 465) || 465,
    smtpUser: pick(saved.smtpUser, process.env.SMTP_USER),
    smtpPass: pick(saved.smtpPass, process.env.SMTP_PASS),
    smtpFrom: pick(saved.smtpFrom, process.env.SMTP_FROM),
    webhook: pick(saved.webhook, process.env.ADMIN_NOTIFY_WEBHOOK),
  };
}

export async function saveMailConfig(input: Partial<MailConfig>): Promise<MailConfig> {
  const clean = {
    resendApiKey: String(input.resendApiKey || '').trim().slice(0, 300),
    mailFrom: String(input.mailFrom || '').trim().slice(0, 300),
    smtpHost: String(input.smtpHost || '').trim().slice(0, 200),
    smtpPort: Math.max(1, Math.min(65535, Number(input.smtpPort) || 465)),
    smtpUser: String(input.smtpUser || '').trim().slice(0, 300),
    smtpPass: String(input.smtpPass || '').trim().slice(0, 300),
    smtpFrom: String(input.smtpFrom || '').trim().slice(0, 300),
    webhook: String(input.webhook || '').trim().slice(0, 500),
  };
  await store.setSingleton('mail', clean);
  return getMailConfig();
}

const SITE = (process.env.PUBLIC_URL || 'https://bugmantri.onrender.com').replace(/\/+$/, '');
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  timeoutMs = 12000
): Promise<{ ok: boolean; status: number; text: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } catch (err) {
    return { ok: false, status: 0, text: err instanceof Error ? err.message : 'network error' };
  }
}

function short(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 240);
}

function isCloudflareChallenge(text: string): boolean {
  return /<title>\s*Just a moment/i.test(text) || /cf-chl|challenge-platform|cf-browser-verification/i.test(text);
}

// ---- Minimal SMTP over implicit TLS (port 465) — no dependency ----

interface SmtpOptions {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  to: string;
  subject: string;
  text: string;
}

function mimeMessage(opts: SmtpOptions): string {
  const subject = `=?UTF-8?B?${Buffer.from(opts.subject, 'utf8').toString('base64')}?=`;
  const b64 = Buffer.from(opts.text, 'utf8').toString('base64');
  const body = b64.match(/.{1,76}/g) || [];
  const lines = [
    `From: BugMantri <${opts.from}>`,
    `To: <${opts.to}>`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...body,
  ];
  return lines.map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n');
}

function smtpSend(opts: SmtpOptions): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let socket: tls.TLSSocket;
    const finish = (ok: boolean, detail: string) => {
      if (settled) return;
      settled = true;
      try {
        socket.end();
      } catch {
        /* ignore */
      }
      resolve({ ok, detail });
    };
    try {
      socket = tls.connect({
        host: opts.host,
        port: opts.port,
        servername: opts.host,
        rejectUnauthorized: true,
        timeout: 15000,
      });
    } catch (err) {
      resolve({ ok: false, detail: err instanceof Error ? err.message : 'TLS connect failed' });
      return;
    }
    socket.setTimeout(15000, () => finish(false, 'SMTP timeout'));
    socket.on('error', (err) => finish(false, err.message));

    let buf = '';
    let stage = 0;
    const write = (line: string) => socket.write(`${line}\r\n`);

    socket.on('data', (chunk) => {
      if (settled) return;
      buf += chunk.toString('utf8');
      let idx = buf.indexOf('\r\n');
      while (idx >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        idx = buf.indexOf('\r\n');
        if (/^\d{3}-/.test(line)) continue; // multi-line reply continuation
        const code = Number(line.slice(0, 3));
        const detail = line.slice(0, 240);
        if (stage === 0) {
          if (code !== 220) return finish(false, detail);
          write('EHLO bugmantri.local');
          stage = 1;
        } else if (stage === 1) {
          if (code !== 250) return finish(false, detail);
          write(`AUTH PLAIN ${Buffer.from(`\u0000${opts.user}\u0000${opts.pass}`, 'utf8').toString('base64')}`);
          stage = 2;
        } else if (stage === 2) {
          if (code !== 235) return finish(false, detail);
          write(`MAIL FROM:<${opts.from}>`);
          stage = 3;
        } else if (stage === 3) {
          if (code !== 250) return finish(false, detail);
          write(`RCPT TO:<${opts.to}>`);
          stage = 4;
        } else if (stage === 4) {
          if (code !== 250 && code !== 251) return finish(false, detail);
          write('DATA');
          stage = 5;
        } else if (stage === 5) {
          if (code !== 354) return finish(false, detail);
          socket.write(`${mimeMessage(opts)}\r\n.\r\n`);
          stage = 6;
        } else if (stage === 6) {
          if (code !== 250) return finish(false, detail);
          write('QUIT');
          stage = 7;
          return finish(true, 'sent');
        }
      }
    });
  });
}

async function formSubmitRelay(
  subject: string,
  fields: Record<string, string>,
  message: string
): Promise<{ ok: boolean; detail: string; challenged: boolean }> {
  const base = {
    name: 'BugMantri',
    email: 'notifications@bugmantri.onrender.com',
    subject,
    message,
    _subject: subject,
    _template: 'box',
    _captcha: 'false',
    ...fields,
  };
  const headers = {
    'User-Agent': BROWSER_UA,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    Origin: SITE,
    Referer: `${SITE}/`,
  };
  const r = await postJson(`https://formsubmit.co/ajax/${encodeURIComponent(ADMIN_EMAIL)}`, base, headers);
  if (!r.ok) return { ok: false, detail: short(r.text) || `HTTP ${r.status}`, challenged: false };
  if (isCloudflareChallenge(r.text)) {
    return { ok: false, detail: 'FormSubmit is behind a Cloudflare check for this server IP', challenged: true };
  }
  try {
    const j = JSON.parse(r.text) as { success?: string | boolean; message?: string };
    const ok = j.success === true || j.success === 'true';
    return { ok, detail: short(j.message || r.text), challenged: false };
  } catch {
    return { ok: /thank|success|submitted/i.test(r.text), detail: short(r.text), challenged: false };
  }
}

export async function notifyAdmin(subject: string, fields: Record<string, string>, message: string): Promise<NotifyResult> {
  const cfg = await getMailConfig();
  const resendKey = cfg.resendApiKey;
  if (resendKey) {
    const from = cfg.mailFrom || 'BugMantri <onboarding@resend.dev>';
    const r = await postJson(
      'https://api.resend.com/emails',
      { from, to: [ADMIN_EMAIL], subject, text: message },
      { Authorization: `Bearer ${resendKey}` }
    );
    if (r.ok) return { ok: true, via: 'resend' };
    console.warn('[notify] resend failed:', short(r.text));
  }

  const smtpUser = cfg.smtpUser;
  const smtpPass = cfg.smtpPass;
  if (smtpUser && smtpPass) {
    const smtp = await smtpSend({
      host: cfg.smtpHost || 'smtp.gmail.com',
      port: cfg.smtpPort || 465,
      user: smtpUser,
      pass: smtpPass,
      from: cfg.smtpFrom || smtpUser,
      to: ADMIN_EMAIL,
      subject,
      text: message,
    });
    if (smtp.ok) return { ok: true, via: 'smtp' };
    console.warn('[notify] smtp failed:', smtp.detail);
  }

  const webhook = cfg.webhook;
  if (webhook) {
    const r = await postJson(webhook, { subject, text: message, fields });
    if (r.ok) return { ok: true, via: 'webhook' };
    console.warn('[notify] webhook failed:', short(r.text));
  }

  // Keyless relay (FormSubmit). The first message sends the admin an "Activate Form" email;
  // after that link is clicked once, every notification is delivered to the admin inbox.
  const relay = await formSubmitRelay(subject, fields, message);
  if (!relay.ok) console.warn('[notify] formsubmit:', relay.detail);
  return { ok: relay.ok, via: 'formsubmit', detail: relay.detail };
}

export function notifyNewSignup(user: Pick<User, 'email' | 'name'>): Promise<NotifyResult> {
  const name = user.name || 'New user';
  const subject = `BugMantri: ${user.email} is waiting for approval`;
  const message = [
    `${name} (${user.email}) just created a BugMantri account and is waiting for your approval.`,
    '',
    `Approve or reject it in Admin · Users: ${SITE}/admin`,
    '',
    'You received this because you are the BugMantri administrator.',
  ].join('\n');
  return notifyAdmin(
    subject,
    { Name: name, Email: user.email, 'Waiting since': new Date().toISOString(), 'Approve here': `${SITE}/admin` },
    message
  );
}

export function notifyTestEmail(): Promise<NotifyResult> {
  const subject = 'BugMantri: admin notification test';
  const message = [
    'This is a test notification from your BugMantri site.',
    `If you can read this, new signup approval emails will arrive here too: ${SITE}/admin`,
  ].join('\n');
  return notifyAdmin(subject, { Type: 'Test notification', Site: SITE }, message);
}

// Password-reset email to an arbitrary user address. Needs a transport that can deliver to any recipient:
// SMTP (e.g. Gmail App Password) or Resend with a verified sending domain. Otherwise the admin shares the link.
export async function sendPasswordResetEmail(to: string, name: string, link: string): Promise<NotifyResult> {
  const subject = 'BugMantri: reset your password';
  const message = [
    `Hello ${name || 'there'},`,
    '',
    'A password reset was requested for your BugMantri account.',
    `Open this link within 30 minutes to choose a new password:`,
    link,
    '',
    'If you did not ask for this, you can ignore this email — your password stays unchanged.',
  ].join('\n');

  const cfg = await getMailConfig();
  const resendKey = cfg.resendApiKey;
  const from = cfg.mailFrom || '';
  if (resendKey && from && !/onboarding@resend\.dev/i.test(from)) {
    const r = await postJson(
      'https://api.resend.com/emails',
      { from, to: [to], subject, text: message },
      { Authorization: `Bearer ${resendKey}` }
    );
    if (r.ok) return { ok: true, via: 'resend' };
    console.warn('[notify] reset email via resend failed:', short(r.text));
  }

  const smtpUser = cfg.smtpUser;
  const smtpPass = cfg.smtpPass;
  if (smtpUser && smtpPass) {
    const smtp = await smtpSend({
      host: cfg.smtpHost || 'smtp.gmail.com',
      port: cfg.smtpPort || 465,
      user: smtpUser,
      pass: smtpPass,
      from: cfg.smtpFrom || smtpUser,
      to,
      subject,
      text: message,
    });
    if (smtp.ok) return { ok: true, via: 'smtp' };
    console.warn('[notify] reset email via smtp failed:', smtp.detail);
    return { ok: false, via: 'smtp', detail: smtp.detail };
  }

  return { ok: false, via: 'none', detail: 'No mail transport configured for arbitrary recipients — share the reset link from the Admin Dashboard.' };
}
