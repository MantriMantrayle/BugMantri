// Deliberately vulnerable lab server used to verify the BugMantri engine end-to-end.
// Run: node scripts/vulnlab.mjs [port]
// It contains intentional bugs — never expose it to the public internet.
import http from 'node:http';
import { URL } from 'node:url';
import crypto from 'node:crypto';
import { generateCaptchaPng } from './captcha-png.mjs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.argv[2] || 4519);

// --- tiny in-memory account store (for the IDOR two-account flow) ---
const users = new Map(); // id -> { id, email, username, password }
const sessions = new Map(); // sid -> userId
let nextUserId = 1;
// Seed a few users so unauthenticated object endpoints and IDOR checks have data to enumerate.
for (const [email, username] of [
  ['alice@vulnlab.test', 'alice'],
  ['bob@vulnlab.test', 'bob'],
  ['carol@vulnlab.test', 'carol'],
]) {
  const id = nextUserId++;
  users.set(id, { id, email, username, password: 'password123' });
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => resolve(body));
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function currentUser(req) {
  const sid = parseCookies(req).sid;
  if (sid && sessions.has(sid)) return users.get(sessions.get(sid)) || null;
  return null;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const captchaCodes = new Map();

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const path = u.pathname;
  const q = u.searchParams;

  // CORS: reflects any Origin with credentials
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE, TRACE');
  res.setHeader('Server', 'VulnLab/1.2.3');
  res.setHeader('X-Powered-By', 'Express');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method === 'TRACE') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end(`TRACE ${req.url} HTTP/1.1\nHost: ${req.headers.host}\n`);
  }

  if (path === '/') {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Set-Cookie': 'session=abc123; Path=/', // no HttpOnly / SameSite
    });
    return res.end(`<!doctype html><html><head><title>VulnLab Store</title></head><body>
      <h1>VulnLab Store</h1>
      <form method="GET" action="/search"><input name="q" placeholder="search"><button>Go</button></form>
      <form method="POST" action="/login"><input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form>
      <form method="POST" action="/signup"><input name="email" type="email"><input name="username" type="text"><input name="password" type="password"><button>Sign up</button></form>
      <a href="/product?id=1">Product 1</a> <a href="/go?next=/home">Continue</a> <a href="/download?file=readme.txt">Docs</a>
      <a href="/fetch?url=http://example.com">Fetch URL</a> <a href="/profile?id=1">My profile</a>
      <a href="/contact">Contact us</a>
      <a href="/greet?name=world">Greet</a> <a href="/dom">DOM lab</a> <a href="/api/users?id=1">User API</a>
    </body></html>`);
  }

  // ---- accounts (intentionally vulnerable to IDOR on /profile) ----
  if (path === '/signup' && req.method === 'POST') {
    const body = await readBody(req);
    const params = new URLSearchParams(body);
    const email = String(params.get('email') || '').trim().toLowerCase();
    const username = String(params.get('username') || 'user').trim();
    const password = String(params.get('password') || '');
    if (!email || !password) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><body><p>Error: email and password are required.</p></body></html>');
    }
    if ([...users.values()].some((x) => x.email === email)) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><body><p>Error: this email is already registered.</p></body></html>');
    }
    const user = { id: nextUserId++, email, username: username || `user${nextUserId}`, password };
    users.set(user.id, user);
    const sid = crypto.randomBytes(16).toString('hex');
    sessions.set(sid, user.id);
    res.writeHead(302, {
      'Content-Type': 'text/html',
      'Set-Cookie': `sid=${sid}; Path=/; HttpOnly`,
      Location: `/profile?id=${user.id}`,
    });
    return res.end(`Account created — <a href="/profile?id=${user.id}">your profile</a>`);
  }

  if (path === '/login' && req.method === 'POST') {
    const body = await readBody(req);
    const params = new URLSearchParams(body);
    const ident = String(params.get('email') || params.get('username') || '').trim().toLowerCase();
    const password = String(params.get('password') || '');
    const user = [...users.values()].find((x) => (x.email === ident || x.username.toLowerCase() === ident) && x.password === password);
    if (!user) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><body><p>Invalid credentials</p></body></html>');
    }
    const sid = crypto.randomBytes(16).toString('hex');
    sessions.set(sid, user.id);
    res.writeHead(302, {
      'Content-Type': 'text/html',
      'Set-Cookie': `sid=${sid}; Path=/; HttpOnly`,
      Location: `/profile?id=${user.id}`,
    });
    return res.end('Welcome back');
  }

  if (path === '/profile') {
    const me = currentUser(req);
    if (!me) {
      res.writeHead(302, { Location: '/login' });
      return res.end();
    }
    const id = Number(q.get('id') || me.id);
    const target = users.get(id);
    if (!target) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      return res.end('<html><body><h1>Profile not found</h1></body></html>');
    }
    // INTENTIONAL IDOR: no check that the logged-in user owns this profile
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<!doctype html><html><head><title>Profile — ${escapeHtml(target.username)}</title></head><body>
      <h1>Profile</h1>
      <p>Username: ${escapeHtml(target.username)}</p>
      <p>Email: ${escapeHtml(target.email)}</p>
      <p><a href="/profile?id=${target.id}">Permanent link</a></p>
    </body></html>`);
  }

  // INTENTIONAL SSTI ({{a*b}} evaluated server-side) + helpful for testing the SSTI module
  if (path === '/greet') {
    const name = String(q.get('name') || 'friend');
    const rendered = name.replace(/\{\{\s*(\d+)\s*\*\s*(\d+)\s*\}\}/g, (_m, a, b) => String(Number(a) * Number(b)));
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<!doctype html><html><head><title>Greeting</title></head><body><h1>Greetings, ${escapeHtml(rendered)}</h1></body></html>`);
  }

  // INTENTIONAL DOM XSS: location.hash flows into innerHTML without sanitisation
  if (path === '/dom') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<!doctype html><html><head><title>DOM Playground</title></head><body>
      <h1>DOM Playground</h1><div id="out"></div>
      <script>document.getElementById('out').innerHTML = decodeURIComponent(location.hash.slice(1));</script>
    </body></html>`);
  }

  // INTENTIONAL unauthenticated IDOR: sequential user IDs expose records without a session
  if (path === '/api/users') {
    const id = Number(q.get('id') || '1');
    const target = users.get(id);
    if (!target) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'not found' }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ id: target.id, username: target.username, email: target.email, role: 'user', api_token: 'demo-token-' + target.id }));
  }

  if (path === '/contact' && req.method === 'GET') {
    const id = String(Date.now() % 100000);
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<!doctype html><html><head><title>Contact us</title></head><body>
      <h1>Contact us</h1>
      <form method="POST" action="/contact">
        <input name="email" type="email" placeholder="your email">
        <textarea name="message"></textarea>
        <img src="/captcha.png?id=${id}" alt="captcha">
        <input name="captcha" placeholder="Enter the code">
        <button type="submit">Send</button>
      </form></body></html>`);
  }

  if (path === '/captcha.png') {
    let png = null;
    let code = '';
    try {
      const outFile = path.join(os.tmpdir(), `vulnlab-captcha-${Date.now()}-${Math.floor(Math.random() * 1e6)}.png`);
      const gen = spawnSync('python3', [path.join(process.cwd(), 'scripts', 'captcha-gen.py'), outFile], { timeout: 8000 });
      if (gen.status === 0) {
        const info = JSON.parse(String(gen.stdout || '').trim().split('\n').pop() || '{}');
        code = info.code || '';
        png = (await import('node:fs')).readFileSync(outFile);
        (await import('node:fs')).unlinkSync(outFile);
      }
    } catch {
      png = null;
    }
    if (!png) {
      const g = generateCaptchaPng(4);
      code = g.code;
      png = g.png;
    }
    captchaCodes.set(String(q.get('id') || ''), code);
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    return res.end(png);
  }

  if (path === '/contact' && req.method === 'POST') {
    const body = await readBody(req);
    const params = new URLSearchParams(body);
    const id = String(q.get('id') || '');
    const expected = captchaCodes.get(id);
    void expected;
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<html><body><h1>Thanks</h1><p>Message received from ${escapeHtml(params.get('email') || '')}</p></body></html>`);
  }

  if (path === '/search') {
    const query = q.get('q') || '';
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<!doctype html><html><head><title>Search</title></head><body><h1>Results for ${query}</h1><p>You searched: ${query}</p></body></html>`);
  }

  if (path === '/product') {
    const id = q.get('id') || '1';
    if (id.includes("'")) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      return res.end(`Error: You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version near '${id}'`);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ id, name: 'Widget', price: 19.99 }));
  }

  if (path === '/go') {
    const next = q.get('next') || '/';
    res.writeHead(302, { Location: next });
    return res.end();
  }

  if (path === '/fetch') {
    const target = q.get('url') || '';
    // INTENTIONAL SSRF: fetches any URL server-side; fakes the AWS metadata endpoint for the lab
    if (target.includes('169.254.169.254')) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ami-id\nami-launch-index\ninstance-id\nplacement/availability-zone\niam/security-credentials/\n');
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end(`fetched: ${target.slice(0, 120)}\n`);
  }

  if (path === '/download') {
    const file = q.get('file') || '';
    if (file.includes('etc/passwd')) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\n');
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('VulnLab documentation\n');
  }

  if (path === '/.env') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('APP_ENV=production\nDATABASE_URL=mysql://lab:labpass@db:3306/lab\nAPI_KEY=sk-live-1234567890abcdef\nJWT_SECRET=supersecret\n');
  }
  if (path === '/.git/config') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n[remote "origin"]\n\turl = https://github.com/vulnlab/store.git\n');
  }
  if (path === '/.git/HEAD') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ref: refs/heads/main\n');
  }
  if (path === '/uploads/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<html><head><title>Index of /uploads</title></head><body><h1>Index of /uploads</h1><a href="a.txt">a.txt</a></body></html>');
  }
  if (path === '/graphql' && req.method === 'POST') {
    await readBody(req);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ data: { __schema: { queryType: { name: 'Query' }, mutationType: { name: 'Mutation' }, types: [{ name: 'Query' }, { name: 'User' }] } } }));
  }
  if (path === '/api/swagger.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ swagger: '2.0', info: { title: 'VulnLab API' }, paths: {} }));
  }
  if (path === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('User-agent: *\nDisallow: /admin\nDisallow: /uploads/\n');
  }

  res.writeHead(404, { 'Content-Type': 'text/html' });
  res.end('<html><head><title>Not Found</title></head><body><h1>404</h1></body></html>');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`VulnLab listening on http://127.0.0.1:${PORT}`);
});
