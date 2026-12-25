// IDOR tester: creates two real accounts on the target using temporary email inboxes,
// signs both in with separate cookie jars, and checks whether account B can read
// account A's objects (by swapping A's identifiers into B's requests).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execCmd, displayCommand } from './exec';
import { parseCurlOutput } from './http';
import { createTempInbox, waitForMail, type TempInbox } from './mail';
import { detectCaptchas, solveDetectedCaptcha, solveImageCaptchaFile } from './captcha';
import { getSettings } from '../settings';
import type { CheckContext } from './context';
import { snippetAround, resolveUrl } from './context';

interface FormField {
  name: string;
  type: string;
  value: string;
}

interface HtmlForm {
  action: string;
  method: 'GET' | 'POST';
  pageUrl: string;
  fields: FormField[];
  text: string;
  score: number;
}

function rand(n = 6): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function parseHtmlForms(html: string, pageUrl: string): HtmlForm[] {
  const forms: HtmlForm[] = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let fm: RegExpExecArray | null;
  while ((fm = formRe.exec(html)) && forms.length < 20) {
    const attrs = fm[1];
    const inner = fm[2];
    const actionRaw = (attrs.match(/action\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
    const method: 'GET' | 'POST' = /method\s*=\s*["']?post/i.test(attrs) ? 'POST' : 'GET';
    const action = resolveUrl(pageUrl, actionRaw || pageUrl) || pageUrl;
    const fields: FormField[] = [];
    const inputRe = /<(?:input|textarea|select)\b([^>]*)>/gi;
    let im: RegExpExecArray | null;
    while ((im = inputRe.exec(inner)) && fields.length < 40) {
      const a = im[1];
      const name = (a.match(/name\s*=\s*["']([^"']+)["']/i) || [])[1];
      if (!name) continue;
      const type = ((a.match(/type\s*=\s*["']([^"']+)["']/i) || [])[1] || 'text').toLowerCase();
      const value = (a.match(/value\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
      fields.push({ name, type, value });
    }
    const submitText = (inner.match(/<button[^>]*>([\s\S]*?)<\/button>/i) || [])[1] || '';
    const text = `${action} ${attrs} ${fields.map((f) => f.name).join(' ')} ${submitText}`.toLowerCase();
    const hasPassword = fields.some((f) => f.type === 'password' || /pass/.test(f.name.toLowerCase()));
    const hasEmail = fields.some((f) => f.type === 'email' || /e-?mail/.test(f.name.toLowerCase()));
    let score = 0;
    if (/signup|sign-up|register|join|create[-_]?account|registration/.test(text)) score += 5;
    if (fields.some((f) => /user|nick|handle/.test(f.name.toLowerCase()))) score += 2;
    if (fields.some((f) => /confirm|repeat|password2|password_confirmation/.test(f.name.toLowerCase()))) score += 2;
    if (/login|signin|sign-in/.test(text) && score === 0) score -= 2;
    if (fields.length >= 3) score += 1;
    forms.push({ action, method, pageUrl, fields, text, score });
  }
  return forms;
}

interface CurlResp {
  status: number;
  headers: Record<string, string>;
  body: string;
  cmd: string;
}

async function curlJar(
  jar: string,
  url: string,
  opts: {
    method?: string;
    data?: Record<string, string>;
    json?: Record<string, unknown>;
    follow?: boolean;
    headers?: Record<string, string>;
    timeoutSec?: number;
    proxy?: string;
    signal?: AbortSignal;
  } = {}
): Promise<CurlResp> {
  const method = (opts.method || (opts.data || opts.json ? 'POST' : 'GET')).toUpperCase();
  const args: string[] = [
    '-sS', '-k', '-i', '--compressed',
    '--max-time', String(opts.timeoutSec ?? 15),
    '-A', 'Mozilla/5.0 (compatible; BugMantri/1.0)',
    '-X', method,
    '-c', jar, '-b', jar,
  ];
  if (opts.follow !== false) args.push('-L', '--max-redirs', '5');
  if (opts.proxy) args.push('-x', opts.proxy);
  for (const [k, v] of Object.entries(opts.headers || {})) args.push('-H', `${k}: ${v}`);
  if (opts.json) {
    args.push('-H', 'Content-Type: application/json', '--data-raw', JSON.stringify(opts.json));
  } else if (opts.data) {
    for (const [k, v] of Object.entries(opts.data)) args.push('--data-urlencode', `${k}=${v}`);
  }
  args.push(url);
  const res = await execCmd('curl', args, { timeoutMs: ((opts.timeoutSec ?? 15) + 5) * 1000, signal: opts.signal });
  const parsed = parseCurlOutput(res.stdout);
  return { status: parsed.status, headers: parsed.headers, body: parsed.body, cmd: displayCommand('curl', args) };
}

function jarHasSession(jar: string): boolean {
  try {
    const raw = fs.readFileSync(jar, 'utf8');
    return raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('# ') && !l.startsWith('# Netscape')).length > 0;
  } catch {
    return false;
  }
}

function errorWording(body: string): boolean {
  return /(already\s+(registered|exists|in use|taken)|email.*(already|taken|exists)|invalid email|password.*(short|required|invalid)|signup failed|registration failed|error occurred|"error"\s*:)/i.test(
    body.slice(0, 4000)
  );
}

function wantsVerification(body: string): boolean {
  return /(verify|verification|confirm your|confirmation (link|email)|activate|activation|check your (in)?box|check your email|we('ve| have) sent (you )?(a|an) )/i.test(
    body.slice(0, 4000)
  );
}

interface TestAccount {
  label: 'A' | 'B';
  inbox: TempInbox | null;
  email: string;
  username: string;
  password: string;
  jar: string;
  hasSession: boolean;
}

function fillSignupData(fields: FormField[], email: string, username: string, password: string): Record<string, string> {
  const data: Record<string, string> = {};
  for (const f of fields) {
    const n = f.name.toLowerCase();
    if (f.type === 'hidden' || f.type === 'submit' || f.type === 'button') {
      data[f.name] = f.value || '';
      continue;
    }
    if (f.type === 'checkbox') {
      data[f.name] = f.value || 'on';
      continue;
    }
    if (f.type === 'email' || /e-?mail/.test(n)) data[f.name] = email;
    else if (f.type === 'password' || /pass/.test(n)) data[f.name] = password;
    else if (/user|nick|handle|login/.test(n)) data[f.name] = username;
    else if (/phone|tel|mobile/.test(n)) data[f.name] = '5550100123';
    else if (/company|org/.test(n)) data[f.name] = 'BugMantri';
    else if (/name/.test(n)) data[f.name] = 'Bug Mantri';
    else data[f.name] = f.value || 'test';
  }
  return data;
}

function extractLinks(body: string): string[] {
  const out = new Set<string>();
  const re = /href\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out.add(m[1].replace(/&amp;/g, '&'));
  return [...out];
}

export interface IdorResult {
  ran: boolean;
  accountsCreated: number;
  findings: number;
}

export async function runIdorTest(ctx: CheckContext): Promise<IdorResult> {
  if (ctx.audit.options?.useIdor === false) {
    ctx.log('info', 'IDOR: disabled for this audit');
    return { ran: false, accountsCreated: 0, findings: 0 };
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-idor-'));
  const proxy = ctx.http.pickProxy();

  const cleanup = () => {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  };

  try {
    // 1. Locate a registration form (POST form with a password field; prefer signup-looking ones)
    let candidates = ctx.discovered.forms
      .filter((f) => f.method === 'POST' && f.inputs.some((i) => i.type === 'password'))
      .map((f) => ({ pageUrl: f.pageUrl, action: f.action }));

    // Also scan the landing page HTML directly for richer form data (hidden inputs, values)
    const landing = await ctx.http.request(ctx.targetUrl, { headers: { Accept: 'text/html' } });
    if (landing.status > 0 && landing.body) {
      for (const f of parseHtmlForms(landing.body, ctx.targetUrl)) {
        if (!candidates.some((c) => c.action === f.action)) candidates.push({ pageUrl: f.pageUrl, action: f.action });
      }
    }
    const uniquePages = [...new Set(candidates.map((c) => c.pageUrl))].slice(0, 4);

    let bestForm: HtmlForm | null = null;
    let bestFormHtml = landing.body || '';
    for (const page of uniquePages) {
      const res = page === ctx.targetUrl ? landing : await ctx.http.request(page, { headers: { Accept: 'text/html' } });
      if (res.status === 0 || !res.body) continue;
      for (const f of parseHtmlForms(res.body, page)) {
        const hasPw = f.fields.some((x) => x.type === 'password' || /pass/.test(x.name.toLowerCase()));
        const hasEmail = f.fields.some((x) => x.type === 'email' || /e-?mail/.test(x.name.toLowerCase()));
        if (f.method === 'POST' && hasPw && hasEmail) {
          if (!bestForm || f.score > bestForm.score) {
            bestForm = f;
            bestFormHtml = res.body;
          }
        }
      }
    }

    if (!bestForm) {
      ctx.log('info', 'IDOR: no registration form (POST with email + password) discovered — skipping two-account test');
      return { ran: false, accountsCreated: 0, findings: 0 };
    }
    ctx.log('info', `IDOR: using registration form ${bestForm.action} (score ${bestForm.score})`);

    // Login form (fallback if registration doesn't create a session directly)
    let loginForm: HtmlForm | null = null;
    for (const page of uniquePages) {
      const res = page === ctx.targetUrl ? landing : await ctx.http.request(page, { headers: { Accept: 'text/html' } });
      if (res.status === 0 || !res.body) continue;
      for (const f of parseHtmlForms(res.body, page)) {
        const hasPw = f.fields.some((x) => x.type === 'password' || /pass/.test(x.name.toLowerCase()));
        const hasEmail = f.fields.some((x) => x.type === 'email' || /e-?mail/.test(x.name.toLowerCase()));
        if (f.method === 'POST' && hasPw && hasEmail && f.action !== bestForm.action && f.score <= 0) {
          loginForm = f;
          break;
        }
      }
      if (loginForm) break;
    }

    // 2. Create two accounts
    const accounts: TestAccount[] = [];
    const idsFromSignup: string[] = [];
    for (const label of ['A', 'B'] as const) {
      const inbox = await createTempInbox(`bm${label.toLowerCase()}`);
      const fallbackEmail = `bm${label.toLowerCase()}${rand(6)}@guerrillamailblock.com`;
      const email = inbox?.address || fallbackEmail;
      if (inbox) {
        ctx.log('info', `IDOR: temp mailbox for account ${label} → ${email} (${inbox.provider})`);
      } else {
        ctx.log('info', `IDOR: temp-mail providers unavailable — using generated address ${email}`);
      }
      const username = `bmuser${label.toLowerCase()}${rand(5)}`;
      const password = `Bm!${rand(8)}${rand(4)}Aa1`;
      const jar = path.join(workDir, `jar-${label}.txt`);
      const data = fillSignupData(bestForm.fields, email, username, password);

      // If the registration form is CAPTCHA-protected, solve the challenge for this account
      const captchaSettings = await getSettings(ctx.audit.userId);
      const caps = detectCaptchas(bestFormHtml, bestForm.pageUrl);
      for (const cap of caps) {
        if (cap.type === 'image' && cap.imageUrl) {
          const tmpImg = path.join(workDir, `captcha-${label}.png`);
          const dlArgs = ['-sS', '-k', '-L', '--max-time', '20', '-A', 'Mozilla/5.0 (compatible; BugMantri/1.0)', '-b', jar, '-c', jar, '-o', tmpImg];
          if (proxy) dlArgs.push('-x', proxy);
          dlArgs.push(cap.imageUrl);
          const dl = await execCmd('curl', dlArgs, { timeoutMs: 25_000, signal: ctx.signal });
          if (dl.code === 0) {
            const solved = await solveImageCaptchaFile(tmpImg);
            if (solved.ok) {
              data[cap.fieldName || 'captcha'] = solved.text;
              ctx.log('info', `CAPTCHA: image captcha on the signup form solved for account ${label} → "${solved.text}"`);
            } else {
              ctx.log('info', `CAPTCHA: image captcha present but OCR failed (${solved.error || 'no text'}) — submitting without it`);
            }
          }
          continue;
        }
        const solved = await solveDetectedCaptcha(cap, bestForm.pageUrl, captchaSettings, {
          proxy,
          signal: ctx.signal,
          log: (m) => ctx.log('info', `CAPTCHA: ${m}`),
        });
        if (solved.ok) {
          const field =
            cap.responseField ||
            (cap.type === 'recaptcha' ? 'g-recaptcha-response' : cap.type === 'hcaptcha' ? 'h-captcha-response' : 'cf-turnstile-response');
          data[field] = solved.token || solved.value || '';
          ctx.log('info', `CAPTCHA: ${cap.type} token obtained for account ${label} (${solved.method})`);
        } else {
          ctx.log('info', `CAPTCHA: ${cap.type} present on the signup form — not solved (${solved.error || 'no solver configured'})`);
        }
      }
      ctx.log('cmd', `curl -sS -k -i -L -c jar-${label} -b jar-${label} -X POST ${Object.entries(data)
        .map(([k, v]) => `--data-urlencode ${k}=${/pass/i.test(k) ? '***' : v}`)
        .join(' ')} ${bestForm.action}`);
      const resp = await curlJar(jar, bestForm.action, { data, proxy, signal: ctx.signal });
      ctx.log('out', `signup ${label} → HTTP ${resp.status} (${resp.body.length} bytes, session cookie: ${jarHasSession(jar) ? 'yes' : 'no'})`);

      let joined = jarHasSession(jar) && !errorWording(resp.body);
      let finalBody = resp.body;

      if (!joined && !errorWording(resp.body) && ctx.signal && !ctx.signal.aborted) {
        // Registration may need email verification — read the temporary inbox
        if (inbox) {
          ctx.log('info', `IDOR: waiting for the verification email of account ${label}…`);
          const msg = await waitForMail(inbox, 45000, 3500);
          if (msg) {
            ctx.log('info', `IDOR: email received for ${label} — "${msg.subject.slice(0, 70)}"`);
            const links = extractLinks(msg.body)
              .map((l) => resolveUrl(ctx.targetUrl, l))
              .filter((l): l is string => Boolean(l))
              .filter((l) => {
                try {
                  return new URL(l).hostname === ctx.targetHost || /verify|confirm|activ|token|validate/i.test(l);
                } catch {
                  return false;
                }
              });
            if (links[0]) {
              const v = await curlJar(jar, links[0], { proxy, signal: ctx.signal });
              ctx.log('out', `verification link ${label} → HTTP ${v.status}`);
              finalBody = v.body;
              joined = jarHasSession(jar);
            }
          } else {
            ctx.log('info', `IDOR: no verification email arrived for ${label} within 45s — checking session anyway`);
            joined = jarHasSession(jar);
          }
        }
      }

      // If there is still no session, try the login form with the new credentials
      if (!jarHasSession(jar) && loginForm) {
        const ldata = fillSignupData(loginForm.fields, email, username, password);
        for (const f of loginForm.fields) {
          if (/user|login|email|e-?mail/.test(f.name.toLowerCase())) ldata[f.name] = /e-?mail/.test(f.name.toLowerCase()) ? email : username;
        }
        ctx.log('cmd', `curl -sS -k -i -L -c jar-${label} -b jar-${label} -X POST --data-urlencode email=${email} --data-urlencode 'password=***' ${loginForm.action}`);
        const lr = await curlJar(jar, loginForm.action, { data: ldata, proxy, signal: ctx.signal });
        ctx.log('out', `login ${label} → HTTP ${lr.status} (session cookie: ${jarHasSession(jar) ? 'yes' : 'no'})`);
        if (lr.status > 0 && lr.status < 400) finalBody = lr.body;
      }

      if (errorWording(resp.body) && !jarHasSession(jar)) {
        ctx.log('info', `IDOR: account ${label} registration was rejected by the app — aborting two-account test`);
        return { ran: false, accountsCreated: accounts.length, findings: 0 };
      }

      accounts.push({ label, inbox, email, username, password, jar, hasSession: jarHasSession(jar) });

      // Capture identifier hints from the signup/login response (own profile id etc.)
      if (label === 'A') {
        for (const m of finalBody.matchAll(/[?&](?:id|uid|user_id|account_id|profile_id)=(\d+)/gi)) idsFromSignup.push(m[1]);
        for (const m of finalBody.matchAll(/\/(?:users?|accounts?|profiles?)\/(\d+)/gi)) idsFromSignup.push(m[1]);
        if (finalBody.toLowerCase().includes(email.toLowerCase())) {
          ctx.log('info', "IDOR: signup response already contains account A's own profile data");
        }
      }
    }

    const accA = accounts.find((a) => a.label === 'A');
    const accB = accounts.find((a) => a.label === 'B');
    if (!accA || !accB || !accA.hasSession || !accB.hasSession) {
      ctx.log('info', `IDOR: could not obtain two logged-in accounts (A session: ${accA?.hasSession ? 'yes' : 'no'}, B session: ${accB?.hasSession ? 'yes' : 'no'}) — stopping`);
      return { ran: true, accountsCreated: accounts.filter((a) => a.hasSession).length, findings: 0 };
    }
    ctx.log('info', `IDOR: two accounts are signed in — A: ${accA.email} · B: ${accB.email}`);

    // 3. Learn account A's identifiers: look at A's own pages for links like /profile?id=123
    const idsA = new Set<string>(idsFromSignup);
    const selfCandidates = [...ctx.discovered.urls]
      .filter((u) => /\/(profile|account|me|dashboard|settings|user|users|my)\b/i.test(u) && !/[?&](?:q|search)=/i.test(u))
      .slice(0, 4);
    for (const u of selfCandidates) {
      if (ctx.signal.aborted) break;
      const r = await curlJar(accA.jar, u, { proxy, signal: ctx.signal });
      if (r.status !== 200 || !r.body) continue;
      if (r.body.toLowerCase().includes(accA.email.toLowerCase())) {
        ctx.log('info', `IDOR: account A's own data is visible at ${u} — looking for object identifiers`);
      }
      for (const m of r.body.matchAll(/[?&](?:id|uid|user_id|account_id|profile_id|member_id|customer_id)=(\d+)/gi)) idsA.add(m[1]);
      for (const m of r.body.matchAll(/\/(?:users?|accounts?|profiles?|members?)\/(\d+)/gi)) idsA.add(m[1]);
    }
    // Also look at the signup response body directly (A's own profile id might be linked there)
    const idList = [...idsA].slice(0, 4);
    ctx.log('info', `IDOR: identifiers learned for account A → ${idList.length ? idList.join(', ') : '(none found)'}`);

    // 4. Build candidate URLs that take an object id parameter, taken from discovered surface
    const ID_PARAM_RE = /^(id|uid|user_id|account_id|profile_id|member_id|customer_id|invoice_id|order_id|record_id|file_id|document_id)$/i;
    const templates: { url: string; param: string }[] = [];
    for (const p of ctx.discovered.params.values()) {
      if (p.method === 'GET' && ID_PARAM_RE.test(p.name)) templates.push({ url: p.url, param: p.name });
      if (templates.length >= 6) break;
    }
    // Common fallbacks if recon found none
    if (templates.length === 0) {
      for (const [pathname, param] of [
        ['/profile', 'id'],
        ['/api/profile', 'id'],
        ['/user', 'id'],
        ['/api/user', 'id'],
      ]) {
        templates.push({ url: `${ctx.origin}${pathname}?${param}=1`, param });
      }
    }

    // 5. Swap A's identifiers into B's requests
    let requests = 0;
    let created = 0;
    const seen = new Set<string>();
    outer: for (const tpl of templates) {
      for (const id of idList) {
        if (ctx.signal.aborted || requests >= 8) break outer;
        let target: URL;
        try {
          target = new URL(tpl.url);
          target.searchParams.set(tpl.param, id);
        } catch {
          continue;
        }
        const targetUrl = target.toString();
        if (seen.has(targetUrl)) continue;
        seen.add(targetUrl);
        requests++;
        const displayCmd = `curl -sS -k -i -b <account-B-session> '${targetUrl}'`;
        ctx.log('cmd', displayCmd);
        const asB = await curlJar(accB.jar, targetUrl, { proxy, signal: ctx.signal });
        if (asB.status === 0) continue;
        ctx.log('out', `as account B → HTTP ${asB.status} (${asB.body.length} bytes)`);
        if (asB.status !== 200 || !asB.body) continue;
        const bodyLower = asB.body.toLowerCase();
        const leaksA = bodyLower.includes(accA.email.toLowerCase());
        if (!leaksA) continue;

        ctx.log('finding', `IDOR confirmed: account B can read account A's data at ${targetUrl}`);
        const respSnippet = snippetAround(asB.body, accA.email, 280);
        await ctx.addFinding({
          title: `IDOR — account B can read account A's data at ${target.pathname}?${tpl.param}=${id}`,
          severity: 'high',
          cvss: 7.5,
          cvssVector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',
          category: 'idor',
          technique: 'idor',
          asset: ctx.targetUrl,
          url: targetUrl,
          description: `BugMantri created two real accounts automatically (temporary inboxes: ${accA.email} and ${accB.email}) and signed both in with separate sessions. Requesting ${target.pathname}?${tpl.param}=${id} while authenticated as account B returns account A's profile data (including A's email ${accA.email}), so the endpoint trusts the client-supplied identifier without checking ownership.`,
          impact: 'Any signed-in user can read (and often modify) other users\' private data by changing the object id — mass account data disclosure.',
          remediation: 'Authorise every object access against the authenticated user (compare resource owner id with the session user id) instead of trusting the id from the request; prefer non-enumerable identifiers and add regression tests.',
          confidence: 'confirmed',
          verified: true,
          evidence: [
            { label: 'Request as account B (second test account)', content: `${displayCmd}\nHTTP ${asB.status}` },
            { label: "Response contains account A's email", content: respSnippet },
            {
              label: 'Test accounts created automatically (temp mail)',
              content: `Account A: ${accA.email} (username ${accA.username})\nAccount B: ${accB.email} (username ${accB.username})\nPasswords are randomly generated per audit and discarded.`,
            },
          ],
          tags: ['idor', 'two-account', 'temp-mail', 'access-control'],
        });
        created++;
        break outer;
      }
    }

    if (created === 0) {
      ctx.log('info', `IDOR: tested ${requests} identifier swap(s) across two accounts — no cross-account leak detected`);
    }
    return { ran: true, accountsCreated: 2, findings: created };
  } finally {
    cleanup();
  }
}

