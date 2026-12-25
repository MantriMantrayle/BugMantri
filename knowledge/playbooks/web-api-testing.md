# Web & API Pentesting Playbook

## Order of testing
1. Scope and authorization check (host must be in-scope).
2. Fingerprint stack: headers, cookies, HTML markers, error pages.
3. Map the surface: links, forms, query parameters, JSON APIs, JS files, robots.txt, sitemap.xml.
4. Test each class separately (see below), log one command per probe.
5. Combine findings into chains (e.g. XSS + weak cookie, CORS + auth, SQLi + login).

## Core checks and proof
- **CORS**: send `Origin: https://evil.example` and `Origin: null`. If ACAO reflects it and ACAC is true → high. Wildcard is info.
- **Reflected XSS**: inject a marker like `bmq"><svg/onload=alert(1)>` into every parameter; unencoded reflection in an HTML/XML response is proof. JSON reflection is not XSS.
- **SQL injection**: append `'` and `"`; database error strings (MySQL, PostgreSQL, SQLite, MSSQL, Oracle) that do not appear in the baseline = strong signal. Confirm with boolean/time probes (`AND 1=1`, `AND SLEEP(5)`).
- **SSRF**: find parameters named url, uri, link, src, dest, image, webhook, callback, fetch, proxy. Point them at `http://169.254.169.254/latest/meta-data/` and look for `ami-id`, `instance-id`, `iam/` in the response.
- **Open redirect**: redirect-like params (next, url, redirect, return, dest, continue) set to `https://evil.example`; check Location header and meta/JS redirects.
- **Path traversal**: file-like params with `../../../../etc/passwd`; look for `root:x:0:0`.
- **CSRF**: state-changing POST forms without a hidden anti-CSRF token combined with cookies lacking SameSite.
- **Exposures**: `/.env`, `/.git/config`, `/.git/HEAD`, backups (`backup.zip`, `db.sql`), `phpinfo.php`, `server-status`, `/actuator/env`, Swagger/OpenAPI, GraphQL introspection, directory listing.
- **Headers**: CSP, HSTS, X-Frame-Options/frame-ancestors, X-Content-Type-Options, Referrer-Policy; version banners.
- **Cookies**: HttpOnly, Secure, SameSite on session cookies.
- **TLS**: expiry, self-signed, weak protocols.
- **JWT**: check for `alg:none`, weak secrets, missing expiry, `kid` injection.
- **Auth/session**: username enumeration, password-reset token leaks, session fixation, MFA bypass.
- **IDOR / BOLA**: swap identifiers between two accounts (numeric ids, UUIDs, email lookups) and compare responses.

## Authenticated testing
Use a test account's cookies/headers for every probe. Compare user A's response with user B's request to prove IDOR.

## Evidence standard
For every finding record: curl command that reproduces it, raw response snippet, HTTP status, affected URL, CVSS, remediation. Mark confidence honestly: confirmed (direct proof), high (strong signal), medium (heuristic).
