// Deliberately vulnerable lab server used to verify the BugMantri engine end-to-end.
// Run: node scripts/vulnlab.mjs [port]
// It contains intentional bugs — never expose it to the public internet.
import http from 'node:http';
import { URL } from 'node:url';

const PORT = Number(process.argv[2] || 4519);

const server = http.createServer((req, res) => {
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
      <form method="POST" action="/login"><input name="username" type="text"><input name="password" type="password"><button>Sign in</button></form>
      <a href="/product?id=1">Product 1</a> <a href="/go?next=/home">Continue</a> <a href="/download?file=readme.txt">Docs</a>
      <a href="/fetch?url=http://example.com">Fetch URL</a>
    </body></html>`);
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
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { __schema: { queryType: { name: 'Query' }, mutationType: { name: 'Mutation' }, types: [{ name: 'Query' }, { name: 'User' }] } } }));
    });
    return;
  }
  if (path === '/api/swagger.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ swagger: '2.0', info: { title: 'VulnLab API' }, paths: {} }));
  }
  if (path === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('User-agent: *\nDisallow: /admin\nDisallow: /uploads/\n');
  }
  if (path === '/login' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<html><body>Welcome back</body></html>');
  }

  res.writeHead(404, { 'Content-Type': 'text/html' });
  res.end('<html><head><title>Not Found</title></head><body><h1>404</h1></body></html>');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`VulnLab listening on http://127.0.0.1:${PORT}`);
});
