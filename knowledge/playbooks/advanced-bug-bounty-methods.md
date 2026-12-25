# Advanced Bug Bounty Playbook — Modern Web, API & AI Attack Classes

This playbook extends BugMantri's classic modules (CORS, XSS, SQLi, redirects, traversal, SSRF, CSRF, IDOR, captcha, exposures, TLS) with the bug classes that
dominate modern programs. Use it to plan manual follow-ups and to feed the exploit agent when it reasons about a target.

## 0. Operating discipline
- **Scope first**: parse in-scope (exact hosts, wildcards `*.example.com`, API hosts, mobile API domains) and out-of-scope (marketing sites, blogs, third-party SaaS, specific paths). BugMantri's HTTP client enforces a hard scope gate; every probe, redirect and agent command must stay in scope.
- **Respect program rules**: rate limits (start ≤ 5 req/s), no destructive requests, no spam, no social engineering unless allowed, no testing real users, use a research header if asked (`X-Bug-Bounty: handle`), stop if you see production impact.
- **Evidence is everything**: store the exact request (`curl`), the response excerpt, timestamps and why it proves impact. If you cannot reproduce it, do not report it.
- **Duplicate check first**: search Hacktivity/Google/GitHub for the pattern and title before writing the report.
- **Impact-first reports**: Summary, Steps to reproduce, Impact (business terms), Affected assets, Remediation. Screenshots/video only as support, never instead of the request.

## 1. Recon pipeline (manual + BugMantri automation)
1. **Subdomains**: certificate transparency (crt.sh — BugMantri recon), subfinder/amass, passive DNS, permutations, virtual host fuzzing.
2. **Live hosts & tech**: httpx probing, tech fingerprint, favicon hash, response diffing.
3. **Content & URLs**: katana crawl, JS parsing (endpoints, API base URLs, API keys, source maps), gau/waybackurls for historical URLs, sitemap/robots/security.txt.
4. **Parameter discovery**: Arjun, ParamSpider, JS regex for query params, `?debug=`, `?callback=`, JSON body keys.
5. **Subdomain takeover check**: for each CNAME pointing at third-party services (GitHub Pages, Heroku, S3, CloudFront, Vercel, Netlify, Azure, Zendesk, etc.) check the takeover fingerprint response. Dangling CNAME = quick bounty.
6. **Cloud assets**: S3/GCS/Azure blob names from JS/HTML, misconfigured bucket listing, Firebase URLs.
7. **Mobile/API**: extract API hosts from mobile app traffic / JS bundles; test the API directly (often less protected than the web UI).

## 2. Access control (IDOR / BOLA / BFLA) — highest paying
- Map every object reference: numeric ids, UUIDs, slugs, order/invoice ids, file names, org/tenant ids, GraphQL node ids.
- Create **two accounts** (BugMantri's IDOR agent does this with temp mail or your own accounts): capture account A's objects, request them as account B. Test read, update, delete, rename, export, share, invite.
- Test **tenant isolation** (change org_id/team_id), **privilege fields in requests** (role, isAdmin, permissions, plan), hidden API versions (`/v1`, `/v2`, `/internal`, `/admin`, `/beta`).
- IDOR in file downloads/exports, PDF generators, invoice emails, webhooks. Broken function-level auth: regular user calling admin endpoints (`/api/admin/users`, `/api/internal/*`).
- Automate with two-session diffing: swap identifiers in every parameter value and compare status/body length/content.

## 3. Authentication & tokens
- **JWT**: `alg:none`, RS256→HS256 key confusion (use public JWKS as HMAC secret), `kid` injection (path traversal / SQLi / command), `jku`/`x5u` self-hosted JWKS, weak HMAC secret (hashcat), missing signature verification (change payload, keep signature), audience/issuer confusion, expired token accepted, `crit` header tricks. Always try `jwt_tool`.
- **OAuth/OIDC**: redirect_uri bypass (open redirect, path traversal, prefix/subdomain confusion, scheme abuse), missing `state` (login CSRF), missing PKCE, token leakage in Referer / fragment, authorization code replay, pre-account-takeover (register with victim email), id_token signature not verified, `email_verified` trust.
- **Password reset**: host header poisoning (reset link points to attacker), token predictability / reuse / no expiry, user enumeration via response/time, token in Referer, response-body token leak, reset flow skipping current password for email change.
- **MFA**: bypass via response manipulation, OTP brute force (no rate limit), OTP reuse, backup code leak, MFA not enforced on sensitive endpoints, push fatigue.
- **Sessions**: fixed session on login, no invalidation on logout/password change, cookie flags, JWT in localStorage, CORS + credentials data theft.

## 4. Injection classes
- **SQLi**: error/boolean/time-based in params, JSON bodies, headers (X-Forwarded-For, User-Agent, Referer), `ORDER BY`/sort params, GraphQL args, second-order (stored input used in query). Test SQLite/Postgres/MySQL/MSSQL syntax per stack. Use sqlmap only after manual confirmation.
- **NoSQLi**: MongoDB operator injection via JSON (`{"$ne":null}`), `$regex` in login, `$where`. URL-encoded `[$ne]` variants.
- **SSTI**: template engines (Jinja2, Twig, FreeMarker, Velocity, Handlebars, EJS, Pug) in email templates, invoices, PDF generators, error pages. Fuzz `{{7*7}}`, `${7*7}`, `<%= 7*7 %>`.
- **Command injection**: ping/backup/export features, GitHub webhooks, filename injection (`;`, `|`, `$(...)`), newline in headers, ImageMagick/Ghostscript (ImageTragick), PDF converters.
- **XXE**: SVG/DOCX/XLSX/PPTX uploads, SOAP endpoints, XML parameters; blind OOB with Collaborator/interactsh.
- **Prototype pollution**: JSON merge on server/client (`__proto__`, `constructor.prototype`), then chain to XSS or RCE (child_process options, EJS gadgets).
- **SSRF**: URL preview, image fetch, webhooks, PDF generators, import-from-URL, open redirection chains. Bypass allowlists with DNS rebinding, decimal IPs, IPv6, `@`, redirect chains. Target cloud metadata: AWS `169.254.169.254/latest/meta-data/iam/security-credentials/`, GCP `metadata.google.internal/computeMetadata/v1/` (Metadata-Flavor: Google), Azure `169.254.169.254/metadata/instance?api-version=...` (Metadata: true), DigitalOcean `169.254.169.254/metadata/v1.json`. In internal apps, gopher:// to Redis/Memcached. Cloud metadata = often full access.

## 5. Request smuggling, desync & caching
- **HTTP/1.1 smuggling**: CL.TE / TE.CL / TE.TE, H2.CL / H2.TE (h2c upgrade). Detect with timing (smuggled request causes delay) — use Burp HTTP Request Smuggler / smuggler.py, then weaponize for cache poisoning/auth bypass.
- **Cache poisoning / deception**: unkeyed headers (X-Forwarded-Host, X-Forwarded-Scheme, X-Original-URL, X-Host), parameter cloaking, fat GET, cache key normalization; Web Cache Deception with path suffixes (`/account/x.css`, `/account%2f..%2f`). Check CDN behavior first.
- **Host header injection**: password reset poisoning, cache poisoning, routing SSRF, absolute URL generation.
- **CRLF injection**: response splitting, header injection via URL params; often WAF-adjacent.

## 6. Race conditions & business logic
- Single-packet attack / last-byte sync: concurrent requests to redeem coupon/gift card, withdraw, transfer, vote, apply promo, create invite, verify OTP.
- **Business logic**: quantity negative/overflow, price manipulation, currency/precision rounding, coupon stacking, plan downgrade/upgrade abuse, trial reset, referral self-credit, approval bypass (mass assignment on status fields), workflow step skipping.
- **Mass assignment**: add fields like `is_admin`, `role`, `verified`, `balance`, `credits`, `subscription_plan`, `permissions` to profile/register/update requests.

## 7. Upload & file handling
- Extension/Content-Type bypass, double extensions, `.htaccess`, SVG XSS, HTML upload → stored XSS, polyglot files, ZIP slip/tar traversal, XXE in Office files, ImageMagick/Ghostscript, filename path traversal, unrestricted size (DoS only if allowed).
- Check direct file URLS for IDOR / auth bypass (private files accessible without cookie).

## 8. Client-side & browser bugs
- **XSS**: reflected, stored, DOM (sources: location, document.referrer, postMessage, localStorage; sinks: innerHTML, eval, location). CSP bypass, Angular/React escapes, mXSS.
- **CSRF**: state-changing GET/POST without token; SameSite=Lax bypasses (sibling subdomain, top-level GET), JSON CSRF via text/plain, CORS-based CSRF.
- **CORS**: origin reflection with credentials, null origin, subdomain regex bypass (BugMantri cors module tests this).
- **Clickjacking**: missing X-Frame-Options/frame-ancestors on sensitive actions.
- **DOM clobbering, postMessage origin checks, dangling markup, XS-Leaks** (timing/cache probes).
- **Dependency / supply chain**: exposed source maps, leaked secrets in JS, npm package confusion, CI tokens in PR builds.

## 9. AI / LLM application security (growing fast)
- **Prompt injection** (direct/indirect via documents, emails, web pages the model reads), system-prompt leakage, tool-use abuse (fetch internal URLs via model tools → SSRF), markdown image exfiltration, RAG poisoning, cross-tenant vector store access, insecure output handling (LLM HTML → XSS), agent plugin/MCP tool permission abuse.
- Treat the LLM as an untrusted user: test whether instructions in uploaded content change actions, leak conversation history or make outbound requests.

## 10. GraphQL & API specifics
- Introspection enabled (BugMantri exposures checks this), field suggestions, alias overloading / batching (rate-limit bypass), deep nested queries (DoS only if allowed), IDOR through node(id:), hidden mutations, `__schema` recursion limits.
- REST: mass assignment, HTTP method tampering (`X-HTTP-Method-Override`), API versioning (old `/v1` without fixes), verbose errors, CORS on API hosts, JWT in query strings.

## 11. Subdomain takeover fingerprints (quick list)
CNAME → service response containing "NoSuchBucket" (S3), "There isn't a GitHub Pages site here" (GitHub Pages), "NoSuchApp"/"heroku" (Heroku), "Fastly error: unknown domain", "This domain is not configured" (Vercel/Netlify/Azure), "Trying to access a domain that is not registered" (Unbounce), "project not found" (Surge), Zendesk/Desk/Statuspage/SmartJob/Readme/Tumblr/Wordpress patterns. Confirm the CNAME target can be claimed by you; never claim with real customer data.

## 12. Reporting checklist
- Title: `<Vuln class> in <endpoint> allows <impact>` (e.g. "IDOR in /api/invoices/{id} exposes any customer's invoices").
- Include: summary, severity + CVSS vector, affected asset(s) in scope, steps to reproduce (numbered, exact requests), proof (response excerpt / screenshot), impact (what an attacker gains, at scale), remediation, and notes (rate-limit/duplicate checks).
- Mention duplicate-check results and any chained findings (e.g. CORS + credentials → data theft; open redirect + OAuth → token theft; SSRF → cloud metadata).
- BugMantri's Report Writer agent turns an audit's verified findings into this structure automatically (template or AI-authored) and exports Markdown + PDF.

## 13. Tool matrix (free)
| Phase | Tools |
|---|---|
| Subdomain/recon | crt.sh, subfinder, amass, httpx, dnsx, katana, gau, waybackurls, ParamSpider, Arjun |
| Content/fuzz | ffuf, feroxbuster, dirsearch, gobuster |
| Web scanners | nuclei, dalfox, sqlmap, nikto, whatweb |
| Smoke/manual | Burp Suite Community, Caido, browser DevTools, curl |
| SSRF/OOB | interactsh, Collaborator, webhook.site |
| JWT/OAuth | jwt_tool, Burp JWT Editor |
| GraphQL | graphql-cop, clairvoyance, InQL, GraphQL Voyager |
| Race | Burp Repeater parallel / turbo-intruder, single-packet scripts |
| Secrets | trufflehog, gitleaks (for JS/source review) |
| Cloud | cloud_enum, s3scanner, awscli |
| AI testing | garak, promptfoo, PyRIT |

## 14. Resources & labs
PortSwigger Web Security Academy, Hacker101, HackTricks, PayloadsAllTheThings, SecLists, OWASP WSTG, HackerOne Hacktivity, bugbounty-lab101 and its T3MP3ST agent engine, HackerAI — all linked on BugMantri's **Resources & Labs** page.
