// Best-effort email notifications to the main administrator (new signups waiting for approval).
// Transports, tried in order:
//   1. RESEND_API_KEY (+ optional MAIL_FROM) — Resend HTTP API
//   2. ADMIN_NOTIFY_WEBHOOK — any URL that accepts a JSON POST
//   3. FormSubmit AJAX — no key required; the recipient clicks FormSubmit's one-time "Activate Form" link once
import { ADMIN_EMAIL } from './auth';
import type { User } from './types';

export interface NotifyResult {
  ok: boolean;
  via: string;
  detail?: string;
}

const SITE = (process.env.PUBLIC_URL || 'https://bugmantri.onrender.com').replace(/\/+$/, '');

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

export async function notifyAdmin(subject: string, fields: Record<string, string>, message: string): Promise<NotifyResult> {
  const resendKey = process.env.RESEND_API_KEY;
  if (resendKey) {
    const from = process.env.MAIL_FROM || 'BugMantri <onboarding@resend.dev>';
    const r = await postJson(
      'https://api.resend.com/emails',
      { from, to: [ADMIN_EMAIL], subject, text: message },
      { Authorization: `Bearer ${resendKey}` }
    );
    if (r.ok) return { ok: true, via: 'resend' };
    console.warn('[notify] resend failed:', short(r.text));
  }

  const webhook = process.env.ADMIN_NOTIFY_WEBHOOK;
  if (webhook) {
    const r = await postJson(webhook, { subject, text: message, fields });
    if (r.ok) return { ok: true, via: 'webhook' };
    console.warn('[notify] webhook failed:', short(r.text));
  }

  // Keyless relay (FormSubmit). The first message sends the admin an "Activate Form" email;
  // after that link is clicked once, every notification is delivered to the admin inbox.
  const r = await postJson(
    `https://formsubmit.co/ajax/${encodeURIComponent(ADMIN_EMAIL)}`,
    {
      name: 'BugMantri',
      email: 'notifications@bugmantri.onrender.com',
      subject,
      message,
      _subject: subject,
      _template: 'box',
      _captcha: 'false',
      ...fields,
    },
    { Origin: SITE, Referer: `${SITE}/` }
  );
  let detail = short(r.text);
  let ok = r.ok;
  try {
    const j = JSON.parse(r.text) as { success?: string | boolean; message?: string };
    if (j.message) detail = short(j.message);
    ok = r.ok && (j.success === true || j.success === 'true');
  } catch {
    /* keep raw text */
  }
  if (!ok) console.warn('[notify] formsubmit:', detail);
  return { ok, via: 'formsubmit', detail };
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
