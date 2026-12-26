# BugMantri

Autonomous security auditor — paste a target and your program scope, and BugMantri runs the whole pipeline server-side: scope parsing, recon, per-technique probes (CORS, XSS, SQLi, redirects, traversal, exposures…), duplicate checks, AI triage, attack-chain correlation and an attack graph with evidence.

No terminal commands for you to paste: every probe is a real `curl` / `openssl` / shell command executed by the backend and streamed to the live console.

## Features

- **Landing + product UI** (dark theme, dashboard, audits, findings, assets, documents, console, inference, code reviews, schedules, continuous testing, attack graph, toolbox, program monitor, settings).
- **Scope intake**: paste the program description; heuristics (+ optional AI) extract in-scope/out-of-scope hosts. The engine refuses to run if the target host is outside the in-scope list.
- **19 scanning techniques, always all enabled**:
  `recon`, `headers`, `cookies`, `methods`, `cors`, `tls`, `exposures`, `xss`, `sqli`, `redirect`, `traversal`, `ssrf`, `ssti`, `domxss`, `csrf`, `access` (unauth IDOR enumeration), `idor`, `captcha`, `nuclei` (optional binary). Every technique runs automatically on every audit — there are no technique checkboxes to opt out of.
- **BugBunny-style intake + AI plan**: the New audit page opens with a single “What should we test?” box where you paste the whole bug bounty program/scope brief (or describe the target), attach HAR / OpenAPI / Postman / Burp files and pick Website / Bug bounty program / Network. AI (or deterministic heuristics without a key) extracts audit name, target URL, description, targets/assets, in-scope, out-of-scope, priority focus areas, what to perform and what not to do. The plan is shown for review/edit before anything runs, stored with the audit, shown on the audit page and passed to the AI agent, chain analyst and report writer.
- **Chain exploitation & smart intelligence**: after the modules and agent, a second correlation pass plus an AI **Chain & Escalation Analyst** combine findings (including low/info signals) into higher-severity chains — low→medium/high/critical, medium→high/critical, high→critical — with exploitation steps; it also saves “what else to exploit” next-step ideas (SSTI→RCE, unauth IDOR, DOM XSS→one-click ATO, OAuth/JWT, GraphQL, cache poisoning, smuggling, race conditions…) displayed on the audit page, in the copyable document and in the report. Knowledge: `knowledge/playbooks/chain-exploitation-smart-intel.md`.
- **Autonomous exploitation agent**: after the modules finish, an LLM agent (any configured DeepSeek/OpenRouter model) retrieves matching knowledge from the knowledge base, plans steps, and executes its own sandboxed `curl` / `python3` / `openssl` / `dig` commands against the in-scope target, reading the output and reporting verified findings. Every command is logged in the audit console. Steps are configurable in Settings (default 3) and can be disabled per audit.
- **Knowledge base**: curated playbooks (`knowledge/playbooks/`) plus 100 imported cybersecurity skills (`knowledge/skills/`) — web, API, recon, mobile (Android/iOS), source review, cloud/IoT/Web3, chaining, reporting — searchable from the **Arsenal & Knowledge** page and used by the agent.
- **Evidence-first correlation engine (v2)**: chains are validated compositions with declared primitive A/B links, attack steps and precondition statuses — never URL/host-coincidence chains. Unverified links become hypotheses capped at Medium; only the browser-PoC CORS + session chain can be verified, and Critical requires an end-to-end demonstration reproduced at least twice.
- **Duplicate check**: compares each finding with earlier audits *and* searches public sources (disclosed report sites, advisories, blogs) for prior reports.
- **AI triage (optional)**: any OpenAI-compatible endpoint (TokenRouter, OpenRouter, DeepSeek, Groq, local Ollama) verifies findings (true/false positive), suggests severity, writes remediation and the executive summary. The engine falls back to the `/responses` API automatically for routers that don't expose `/chat/completions`.
- **Request log / evidence**: every finding carries the exact `curl` command and response snippet.
- **Live console** via SSE: watch every command and result while the audit runs.
- **Attack Graph**: asset → technique → findings → chains, clickable.
- **Scheduled audits & continuous testing**: in-process scheduler re-runs the pipeline on an interval.
- **Code Reviews**: paste a public GitHub repo URL; the server downloads the archive, unpacks it and scans for hardcoded secrets and risky sinks (file + line).
- **IDOR tester (two accounts + temp mail)**: creates two real accounts using temporary email inboxes, signs both in with separate cookie jars, learns account A's identifiers and checks whether account B can read A's objects — evidence includes the B-session request and the leaked A data. Temp-mail provider chain in priority order: **smailpro → tempmail.ai → emailnator → internxt → openinbox → mail.tm → mail.gw → Guerrilla Mail**; when the target rejects an address as temporary/disposable mail the tester automatically switches to the next provider and retries. You can also provide two existing test accounts (email + password) in the New audit form — BugMantri signs in with them instead of registering.
- **Postgres storage (Neon / Supabase)**: set `DATABASE_URL` and every collection (users, audits, findings, assets, settings, programs, schedules, code reviews, inference logs) plus the audit logs are stored in Postgres — tables are created automatically on first use. Without `DATABASE_URL` the app uses the local JSON-file store in `./data`. On hosts with an ephemeral disk (Render free plan, containers) setting `DATABASE_URL` is what keeps accounts and audits across restarts and deploys.
- **Admin Dashboard** (`/admin`, admins only): live monitoring of every account — who is online right now (90-second heartbeat), screen time accumulated from visible-tab heartbeats, page views, device (browser/OS/type/screen/viewport/cores/RAM), timezone, language, IP + approximate geolocation, sign-in history and full event timeline; per-user dossier with targets/audits and documents; detailed **access requests** (everything captured about the requester at signup) with approve/reject; every audit across all users with target and status; all uploaded documents; all Hermes tasks. Access is gated to admins; actions (approve/block/unblock/remove) are logged too.
- **Documents & file uploads** (`/documents`): attach authorization letters, scope papers, evidence, ID documents and reports (up to 4 MB each, images/PDF/text/office). Files are stored in the database (survive Render restarts), can be linked to an audit, opened inline (served sandboxed with `nosniff` + CSP so uploaded HTML/SVG cannot run scripts) or downloaded, and administrators can review every upload from the Admin Dashboard. Audits also have an “Attached documents” card for one-click uploads.
- **Hermes Agent** (`/hermes`): a built-in Hermes-style background automation agent — give it a goal and it plans step by step, using a sandboxed tool loop (`run` allow-listed shell commands like curl/python3/openssl/dig, `http` GET, `remember` durable memory, `finish`). Tasks run immediately or on an interval (scheduler), every step (thought / tool / output / final) is stored and shown live, and templates cover target watching, server hygiene, DNS/TLS recon and digests. Runs on the same multi-provider model chain.
- **Multi-agent pipeline & AI Agents page** (`/agents`): 12 specialised agents (Planner, Recon, Web Auditor, Injection Specialist, Access-Control/IDOR Agent, CAPTCHA Agent, Exploit Agent, Correlation Agent, Duplicate Hunter, Verifier & Triage, Report Writer, Hermes Automation Agent), each with defined skills. The page shows the model routing chain, agent roster, per-model success/latency stats and the learning loop.
- **Multi-model routing — no single-vendor lock-in**: Settings → **Model chain** lets you add up to 8 fallback providers (TokenRouter, OpenRouter, Groq, Cerebras, Gemini, Mistral, Together, Fireworks, xAI, Anthropic, Ollama, custom). Every agent call tries the primary provider first and automatically rolls over to the next one on rate limits, auth errors, timeouts or model-access failures. Optional per-agent model overrides (triage, report writer, Hermes, exploit agent).
- **Report Writer agent**: every completed audit gets a submission-ready Markdown bug-bounty report automatically (deterministic template, no LLM needed). On the audit page you can regenerate it as a plain template or have the AI Report Writer compose it (falls back to the template), then copy or download it as `.md`.
- **Password reset flow**: “Forgot password?” on the login page creates a single-use 30-minute reset link (rate-limited, no account enumeration). The Admin Dashboard → **Password resets** tab lists every request with a copy-link button (or sends the email automatically when SMTP/Resend is configured for arbitrary recipients), and `/reset-password?token=…` enforces the strong-password rules and invalidates all older tokens.
- **Platform submission templates (Bugcrowd VRT · HackerOne · Intigriti · YesWeHack)**: every audit and finding has a **Submit to bug bounty platform** panel that first asks which platform you are submitting to, then builds copy-paste fields matching that platform's official form. Bugcrowd: Summary Title, Target, full **Vulnerability Rating Taxonomy** selector (544 VRT entries from the official JSON, P1–P5 baseline priority), URL/Location, Description with Overview / Walkthrough & POC / Vulnerability Evidence / Demonstrated Impact, Attachments and Confirmation. HackerOne: Title, Asset, Weakness (141 official CWE/CAPEC options), Severity, Description / Steps To Reproduce / Impact / Supporting Material. Intigriti: Submission Title, Asset, Endpoint, vulnerability type, CVSS/severity (Exceptional…Informational), Description, Steps, PoC, Impact, Recommended solution, IP. YesWeHack: Title, Bug type (CWE), Scope, Endpoint, Vulnerable part/name, Payload, Technical environment, Application fingerprint, CVE, Impact, IP, CVSS 3.1, and the official Description / Vulnerability discovery / PoC / Exploitation / Impact / Remediation body. Fields have individual Copy buttons plus **Copy full report**; the target picker lists the audit's in-scope assets. Also available via `POST /api/audits/[id]/submission`.
- **Email delivery settings in the Admin Dashboard**: new **Email delivery** tab lets the administrator configure Resend API key/from address or SMTP (host, port, username, App Password, from) and an admin webhook, save it to the database (takes precedence over Render env vars, no redeploy) and send a test email. Signup notifications and password-reset emails use it immediately.
- **Reports in Markdown and PDF**: every audit drafts a report automatically; on the audit page generate it as template or AI-written, copy it, download `.md`, or download a real **PDF** (`/api/audits/[id]/report/pdf`, dependency-free PDF writer, A4, word-wrapped, page numbers — validated with poppler `pdfinfo`).
- **Evidence-first re-verification (v2)**: every finding panel has **Re-verify evidence** (and the audit page has **Re-verify all**) — BugMantri re-fetches the finding URL (scope-checked) with the same collector and session state, compares the stored `body_sha256` or a unique DOM content marker (never the domain name), and records confirmed / inconclusive / failed honestly. A challenge page or differing non-2xx status is always recorded as inconclusive, never confirmed.
- **Hard scope gate**: the HTTP client refuses any request whose host is out of scope (and the exploit agent rejects commands that contact out-of-scope hosts), so every probe, redirect and agent step stays inside the in-scope list.
- **Resources & Labs** (`/resources`): 60+ researched free resources — bug bounty methodology, modern web/API classes, the full Active Directory & internal pentest list (BloodHound, SharpHound, NetExec, Impacket, Kerbute, Certipy, GOAD, Vulnerable AD, DetectionLab, Cyber Range Builder, HackTricks AD, Orange Cyberdefense mindmaps, The Hacker Recipes, Swisskyrepo, bugbounty-lab101, T3MP3ST), AI model gateways (TokenRouter, FreeModel, OpenRouter, Groq, Gemini, HackerAI) and practice targets — searchable and filterable. Two new deep playbooks (Active Directory & internal; advanced bug bounty methods) feed the agent and Arsenal page.
- **API key pool (parallel multi-model workers)**: Settings → **API key pool** accepts up to 20 OpenAI-compatible keys (any provider preset or custom base URL/model). All keys form a worker pool: concurrent tasks (parallel finding triage, the exploit agent, Hermes steps, report writing, scope analysis) are spread across keys — least-busy first, then round-robin rotation — keys tagged for a task (general, scope, recon, exploit, triage, report, hermes) are preferred for it, and a failed or rate-limited key cools down while work rolls over to the next key automatically. Per-key **Test** buttons and a **Test all keys (parallel)** button validate every key; peak triage concurrency scales with the pool size (audits now triage up to 8 findings in parallel batches of up to 4 and use each key for a different call).
- **Full security toolchain in the Docker image** (`scripts/install-tools.sh`, cached Docker layer): curl, python3, openssl, git, node, nuclei (+ templates prefetched), subfinder, httpx, katana, dnsx, naabu, tlsx, asnmap, alterx, uncover, urlfinder, cdncheck, cloudlist, interactsh-client, proxify, nmap, masscan, whatweb, nikto, feroxbuster, gobuster, dirsearch, wfuzz, wapiti, wafw00f, arjun, dalfox, sqlmap, ffuf, amass, tcpdump, tshark, hydra, john, hashcat, medusa, ncrack, aircrack-ng, testssl.sh, sslscan, jwt_tool, jadx, apktool, frida, mobsf, objection, semgrep, gitleaks, trufflehog, trivy, grype, syft, osv-scanner, checkov, slither, forge (Foundry), docker CLI, prowler, kube-hunter, impacket, netexec, smbclient, ldapsearch, plus kubectl, helm, gcloud, azure-cli, httprobe, waybackurls, assetfinder, photon, enum4linux, censys and a burpsuite launcher (downloads the Community jar on first use). **Toolbox** (`/toolbox`) is a searchable registry of 200+ cybersecurity tools across 17 categories (installed, server toolchain, desktop or external) — the Settings → Server toolchain card shows live installed status.
- **Program Monitor sources fixed & expanded**: fixed a Postgres batch-dedupe bug that stopped disclose.io and bounty-targets-data from syncing, and added per-source error/attempt state so the UI shows real sync errors instead of “not synced yet”. It now syncs HackerOne, Bugcrowd, Intigriti, YesWeHack (bounty-targets-data + bountyindex.in when reachable), disclose.io diodb VDPs, bugbounty.fyi change feed, bugbountydirectory.com and self-hosted security.txt watches — 4k+ programs verified locally. (Federacy data was removed upstream from bounty-targets-data, so that platform is no longer fetched.)
- **More providers + per-provider testing**: new presets for **FreeModel (freemodel.in)**, SambaNova, NVIDIA NIM, GitHub Models, Hugging Face Router, DeepInfra, Novita, Chutes and LM Studio alongside TokenRouter/OpenRouter/Groq/Gemini/etc. Every fallback provider row has its own **Test** button (`POST /api/settings/test-llm` accepts a provider directly and returns specific hints for 401/402/429/403 model-access/network errors); the New audit page shows whether an AI provider chain is ready.
- **Hermes target finder**: Hermes gained a `find_targets` tool that searches the Program Monitor catalog (platform, bounty range, scope size, URL) — a “New target finder” template uses it to shortlist fresh programs, remember the shortlist and report it.
- **Learning loop (“training”)**: every finding panel lets you confirm or reject a result (true/false positive, corrected severity, note). Feedback is stored and fed back into the triage, scope and report prompts as few-shot guidance, so agents improve on your targets with use. Stats and recent feedback appear on `/agents`.
- **Terminal evidence images**: every audit and every finding can be exported as an SVG “terminal screenshot” rendered verbatim from the stored execution log (`/api/audits/[id]/evidence?findingId=…`) — real timestamps, commands and outputs, never hand-written.
- **IP rotation / proxy pool**: Settings → IP rotation accepts a list of HTTP/SOCKS proxies (or loads a free proxy list). Requests round-robin across healthy IPs; Cloudflare challenges / 403 / 429 / 503 or proxy failures mark that IP as cooling down and the request is instantly retried with the next proxy.
- **Program Monitor**: HuntDeck-style tracking of bug bounty / disclosure programs and target changes across platforms — HackerOne, Bugcrowd, Intigriti, YesWeHack (bounty-targets-data / bountyindex.in), VDPs via disclose.io, bugbounty.fyi, directory via bugbountydirectory.com, plus self-hosted `security.txt` watches. Detects added / removed / updated programs, syncs every 6h, and starts an audit from any changed target with one click.
- **CAPTCHA solver**: the `captcha` module detects image CAPTCHAs, reCAPTCHA, hCaptcha and Cloudflare Turnstile on tested pages. Image captchas are solved locally for free — images are pre-processed with Pillow and read with Tesseract OCR (multiple variants + confidence voting). Token captchas use a user-supplied 2Captcha-compatible key (Settings → CAPTCHA solver). The IDOR two-account signup automatically solves a CAPTCHA on the registration form before submitting.
- **Audit detail as a copyable document**: clicking an audit opens a full page whose entire text is selectable — description (auto-identified), in-scope/out-of-scope lists, techniques, every finding expanded with description/impact/remediation/evidence, the report and the console. Use Ctrl+A then Ctrl+C, or the **Copy whole page** button, to copy everything.
- **Admin & signup approval**: `thakurshivam2307@gmail.com` is the main admin — registering with that email creates an active admin account. Every other new signup starts as **pending** and cannot sign in until the admin approves it on the Admin · Users page; the admin can block (instant lockout) or remove (deletes account + workspace data) any account at any time. The main admin account itself cannot be blocked or removed. The website never shows the admin's email address to users (messages just say “the administrator”); instead, each new signup emails the administrator a notification (best-effort, via FormSubmit with no key — click its one-time “Activate Form” link — or via `RESEND_API_KEY` when set). Use **Admin · Users → Send test email** to check delivery.
- **Multi-user**: every registered account gets its own dashboard, audits, findings, assets, schedules, documents and settings — and connects its own LLM provider key. Provider presets: TokenRouter, OpenRouter, DeepSeek, Groq, Cerebras, Gemini, Mistral, Together, Fireworks, xAI, Anthropic, Ollama, custom.
- **Egress proxy** support (`http://` or `socks5://`) for changing the scan IP — configurable globally in Settings or per audit.
- **Auth**: email+password accounts with admin-approved signups, strong password rules (8+ characters, letters + numbers), login brute-force rate limiting and HMAC-signed sessions.

## Quick start (local)

Requires Node 20+ (tested on Node 22) and `curl` + `openssl` on the host.

```bash
npm install
npm run dev          # http://localhost:3000
```

Production build:

```bash
npm run build
npm run start        # uses PORT env var, default 3000
```

Open the site → **Create an account** (new accounts wait for admin approval) or sign in → **New audit**.

### Try it against the bundled vulnerable lab

```bash
node scripts/vulnlab.mjs 4519
```

Then create an audit with target `http://127.0.0.1:4519` and scope text:

```
In scope:
127.0.0.1

Out of scope:
example.org
```

The lab contains intentional bugs (CORS reflection with credentials, reflected XSS, SQLi error, open redirect, path traversal, exposed `.env`/`.git`, directory listing, GraphQL introspection, missing headers, cookie flags, TRACE). A completed audit should produce ~18 findings plus ~8 correlated chains. **Never expose the lab to the internet** — it is deliberately vulnerable.

## Configuring the AI model (free)

The deterministic engine works without any key. A key enables scope-analysis, finding triage and summaries.

**Default provider — TokenRouter (tokenrouter.com):**

| Setting | Value |
|---|---|
| Base URL | `https://api.tokenrouter.com/v1` (OpenAI-compatible) |
| API key | create/copy at `https://www.tokenrouter.com/console/token` |
| Free DeepSeek model | `deepseek/deepseek-v4.1-flash-1214-free` (as listed on `https://www.tokenrouter.com/models`) |

Use **Settings → AI model** in the UI, or set env vars. Values saved in the UI take precedence; env vars seed the defaults when nothing is saved:

| Variable | Example | Notes |
|---|---|---|
| `LLM_API_BASE` or `LLM_BASE_URL` | `https://api.tokenrouter.com/v1` | any OpenAI-compatible base URL |
| `LLM_API_KEY` | TokenRouter key (or `sk-or-…` for OpenRouter, `tr_…` for tokenrouter.io, etc.) | leave empty to run without AI |
| `LLM_MODEL` | `deepseek/deepseek-v4.1-flash-1214-free` | model id from the provider's models page |

Presets in the Settings page cover TokenRouter (DeepSeek free / DeepSeek / GLM 5.3 Flash), OpenRouter (DeepSeek), DeepSeek official and local Ollama. Use **Test connection** to verify; every call and error is visible on the **Inference** page.

If the key is valid but the model is not allowed for it, TokenRouter returns `403 model_access_denied` — enable the model for that API key in the TokenRouter console (Console → API Keys) or pick another model from `tokenrouter.com/models`, then press Test connection again.

The free DeepSeek model is shared and rate-limited: expect HTTP 429 bursts (the engine retries twice with backoff) and 15–45 s per AI call because it reasons before answering. Findings that cannot be triaged in time simply stay without an AI verdict; the deterministic checks are unaffected.

## Deployment

### Render (recommended — runs the whole scanner)

The app needs a long-lived Node process (child_process probes, SSE, in-process scheduler), so a web service such as Render is the right host.

1. Push this repo to GitHub.
2. Render dashboard → **New → Blueprint** → select the repo (it reads `render.yaml`).
   Or **New → Web Service**: build `npm install && npm run build`, start `PATH="$PATH:./bin" npm run start`.
3. Set env vars in Render: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (optional) — `SESSION_SECRET` is generated by the blueprint. **Recommended:** add `DATABASE_URL` from a free Neon project (Neon dashboard → Connect → copy the connection string) so accounts, audits, findings and logs survive restarts — the blueprint sets `DATABASE_URL` from a Neon database if you create both together, or paste it as an env var on the service.
4. Deploy; health check is `/api/health`.
5. The build also runs `scripts/install-tools.sh` which downloads `nuclei` + `subfinder` into `./bin` when the release assets are reachable (optional — the app skips them gracefully if missing).

Notes for the Render free plan:
- The instance sleeps after inactivity and its disk is **ephemeral** — data in `./data` resets on redeploy/restart unless `DATABASE_URL` is set (Postgres keeps everything), and the scheduler only runs while the instance is awake. Add a persistent disk (paid), a Neon `DATABASE_URL`, or run on your own always-on VM for 24/7 continuous testing.
- Session cookies are `Secure` in production (HTTPS on Render). If you run the production build over plain HTTP on a LAN (`npm run start` + `http://192.168.x.x`), set `ALLOW_INSECURE_COOKIE=1`.

### Vercel

The UI works, but Vercel serverless functions are short-lived: long scans, SSE streaming and the in-process scheduler are not a good fit there. If you deploy the frontend separately, host the scanner API on Render/VM and point the pages at it — or simply deploy everything on Render.

### Docker / Cloud Run (FreeMilk Publish)

The repo includes a top-level `Dockerfile` (Node 22 slim + curl/openssl; listens on `$PORT`, default 8080):

```bash
docker build -t bugmantri .
docker run --rm -p 8080:8080 -e LLM_BASE_URL=... -e LLM_API_KEY=... -e LLM_MODEL=... bugmantri
```

Notes: container filesystems are ephemeral — `./data` (audits, findings, users) resets on restart; container memory 512 MB is enough for the UI + engine, but heavy parallel audits benefit from a VM. The in-process scheduler only runs while the instance is up.

### Any VPS / your own Mac

```bash
git clone <your repo> && cd BugMantri
npm install && npm run build
PORT=3000 npm run start
# keep it alive with pm2/systemd; put nginx + HTTPS in front
```

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | OpenRouter/DeepSeek defaults, empty key | AI provider |
| `DATABASE_URL` | — (JSON-file store in `./data`) | Postgres connection string (Neon, Supabase, any Postgres). Tables are created automatically. |
| `SESSION_SECRET` | auto-generated into `data/session-secret` | signs session cookies |
| `DATA_DIR` | `./data` | local JSON store + audit logs (and the generated session secret) |
| `PROXY_URL` | — | default egress proxy for all probes |
| `ALLOW_INSECURE_COOKIE` | — | allow cookie over plain HTTP in production |
| `PORT` | `3000` | port for `npm run start` |
| `PUBLIC_URL` | `https://bugmantri.onrender.com` | base URL used in notification emails |
| `RESEND_API_KEY` + `MAIL_FROM` | — | optional: send admin notifications through Resend instead of the keyless FormSubmit relay |
| `ADMIN_NOTIFY_WEBHOOK` | — | optional: POST admin notifications as JSON to your own webhook instead |

## How an audit runs

1. **Scope** — heuristics (and AI when enabled) parse the scope text; the target host must be in scope.
2. **Recon** — fetch target, fingerprint stack, collect links/forms/parameters, `robots.txt`, `sitemap.xml`, and subdomains via certificate transparency (`crt.sh`, free, no key).
3. **Techniques** — each module runs independently with its own findings and console output (concurrency configurable 1–4; global request budget 320 per audit; per-request timeouts).
4. **Correlation** — rules combine findings into chain findings (stored with references to the source findings).
5. **Duplicate check** — compares with earlier audits and queries a public search for prior reports (only high/medium findings, rate-limited politely).
6. **AI triage** — top findings get a verdict + suggested severity + remediation; then an executive summary is generated.
7. **Report writer** — a submission-ready Markdown report is drafted automatically; AI rewrite and PDF export are on demand. The whole audit page is a copyable document (Ctrl+A / Ctrl+C or “Copy whole page”).

Safety properties: only benign GET/OPTIONS/TRACE requests plus non-destructive parameter probes; no write requests; out-of-scope hosts skipped; hard cap on requests, curl timeouts and a Stop button that aborts in-flight commands.

## Project layout

```
app/                 Next.js App Router pages + API routes
  (app)/             authenticated product pages (overview, audits, findings, arsenal, …)
  api/               auth, audits, SSE stream, findings, assets, graph, schedules,
                     settings, console, inference, code-reviews, tools, toolbox, health
components/          Shell, FindingPanel, LogView, GraphView, ScheduleManager, ui
lib/
  engine/            runner (orchestrator), agent (LLM exploitation agent),
                     http (curl wrapper), exec (spawn),
                     checks/ (recon, web, injection, exposures, ssrf, csrf, tls, nuclei),
                     correlate (chains + graph), duplicate (prior-report search)
  knowledge.ts       knowledge-base loader / keyword search
knowledge/           playbooks + imported skills (markdown), used by the agent and Arsenal page
  auth.ts settings.ts scope.ts audits.ts llm.ts scheduler.ts types.ts
  store.ts           storage facade (Postgres when DATABASE_URL is set, else JSON files)
  store-pg.ts        Postgres store (docs + audit_logs tables, auto-created)
  store-file.ts      local JSON-file store
  tenancy.ts         per-user ownership checks
  engine/mail.ts     temporary-mail provider chain for IDOR account creation
  engine/idor.ts     two-account IDOR tester (auto temp-mail or provided accounts)
  engine/report.ts   Report Writer agent (deterministic template + AI upgrade)
  engine/hermes.ts   Hermes Agent runner (tool loop, memory, scheduled tasks)
  activity.ts        activity tracking (page views, heartbeats, device, IP, geo)
  agents.ts          multi-agent roster metadata
  hermesTemplates.ts Hermes workflow templates (client-safe)
  files.ts           document upload limits/categories/helpers
  notify.ts          admin email notifications (Resend / SMTP / webhook / FormSubmit)
scripts/             install-tools.sh (nuclei/subfinder/…), vulnlab.mjs (test lab), run-tests.mjs (Node test runner)
tests/               evidence-first regression tests (npm test)
data/                runtime store (gitignored)
render.yaml          Render blueprint
```

## Cloud builds & image storage (no local Docker needed)

BugMantri's Docker image is large (Chromium + nuclei + the security toolchain), so you do not have to build or store it on your Mac:

- **Render** builds `Dockerfile` from GitHub on Render's servers and stores the image there (current deployment: `https://bugmantri.onrender.com`; `render.yaml` is a Docker blueprint). Nothing is built locally.
- **GitHub Actions → GHCR**: `.github/workflows/publish-image.yml` builds the image on GitHub's runners and stores it at `ghcr.io/mantrimantrayle/bugmantri:latest` (manual "Run workflow" or `v*` tags). It can optionally mirror the image to Azure Container Registry when `ACR_NAME` and `AZURE_CREDENTIALS` repository secrets exist.
- **Azure (ACR + Container Apps)**: `scripts/azure-container-apps.sh` runs `az acr build` (cloud build; uploads only the small source context), stores the image in Azure Container Registry and deploys it to Azure Container Apps with Neon `DATABASE_URL` secrets. No local Docker daemon is used.
- **Vercel** builds Next.js on its own servers and has no Docker image; it suits a static landing page, while the full scanner (SSE, scheduler, sandboxed tools, Chromium) belongs on Render or Azure.

Full instructions, env vars, cost notes and Mac cleanup commands are in [docs/CLOUD-HOSTING.md](docs/CLOUD-HOSTING.md).

## Evidence-first pipeline (v2)

Every rule below is enforced in code as a hard gate on the pipeline (`lib/engine/evidence.ts`, `lib/engine/policy.ts`, `lib/engine/validators/*`, `lib/engine/chainValidator.ts`, `lib/engine/browser.ts`):

- **Browser collector by default**: headless Chromium via `playwright-core` executes JS, keeps a persistent cookie jar for the whole audit (auth cookie seeding and login form automation when `auth.loginUrl` + credentials are supplied), and stores final URL, status, headers, Set-Cookie, body SHA-256 + length + 500-char excerpt and a unique DOM content marker. The plain HTTP/curl client remains supporting evidence only (and is used for probe requests when per-request IP rotation is active). `BROWSER_COLLECTOR=off` disables the browser; the Docker image installs Chromium at `/usr/bin/chromium`.
- **Response classification gate**: every response is classified as `APP` or `EDGE/CHALLENGE` (DataDome, Cloudflare, Akamai, Imperva, AWS WAF headers; `cf-mitigated`/`cf-chl-*`; challenge body phrases; small-body/non-2xx heuristics). Findings from headers, cookies, CORS or status are never derived from an edge/challenge page; edge-challenge samples are held back by the kill list.
- **CORS validator with 7 preconditions**: APP 2xx response; `Access-Control-Allow-Origin` exactly equals the attacker origin (or `null` for the null-origin variant); `Access-Control-Allow-Credentials: true`; sensitive data when authenticated; session required (no-cookie → 401/redirect vs with-cookie → 200); session cookie sent cross-site (`SameSite=None` + Secure); and a browser PoC from a throwaway localhost origin using `fetch(url, {credentials:'include'})`, run twice. Any failed hard precondition → no finding; unverified precondition/header-only evidence → hypothesis capped Low; `ACAO: *` + `ACAC: true` is informational at most; null-origin without a browser PoC is informational.
- **Header, cookie and TLS validators**: a CSP containing only `frame-ancestors` counts as a CSP; framing checks are read from the APP response; missing headers are hygiene capped at Low/P5. Anti-bot cookies (datadome, `_cfuvid`, etc.) missing HttpOnly are informational/by design; missing SameSite alone is not a finding; missing HttpOnly alone is informational; session-cookie flags are only low when a logged-out vs logged-in comparison confirmed the session cookie. A valid TLS certificate is not a finding — only expiry within 7 days, expiration or self-signed (Low) are reported.
- **CVSS 3.1 + severity caps**: the CVSS base score is computed from the vector; `UI:R` is enforced for visit-based categories; undemonstrated impact caps at 6.5/Medium; hypotheses cap at Medium with low confidence; Critical requires an end-to-end demonstration reproduced at least twice; program `avoid` rules mark excluded categories informational.
- **Verifier gate**: the AI triage prompt embeds the evidence-first hard gates and returns a required verdict. `false-positive` → `emit:false`, status false-positive, held out of emitted findings/reports/platform templates (listed in a separate Held findings section); `needs-review` → downgraded one band and labelled (never Critical); true-positive only with APP evidence and demonstrated impact. Without an LLM key the deterministic gates still run and `verifier.verdict` stays `not-run`.
- **Chain validator**: every chain declares links (primitive A/B), exact attack steps and precondition statuses. Unrelated findings sharing a URL never form a chain; any unverified link makes the chain a hypothesis capped at Medium; AI-composed chains always enter as hypotheses until verified end-to-end.
- **Hypothesis prover (prove or refute)**: after chain analysis every audit automatically runs deterministic, scope-safe checks on redirect findings, cookie hypotheses and hypothesis chains — tracing redirect destinations hop-by-hop (a query string containing the attacker domain no longer counts as an open redirect), probing discovered auth/login URLs with the redirect parameter, checking `document.cookie` readability in the real browser, and reviewing source-finding preconditions. Refuted hypotheses are held (`emit:false`, `hypothesis-refuted`), proven chains become `verified`, unverified hypotheses store every check attempted with its evidence. The finding panel shows the proof card with checks and a **Prove / Re-check hypothesis** button (`POST /api/findings/[id] {action:"prove-hypothesis"}`). Open-redirect validation lives in `lib/engine/validators/redirect.ts`.
- **Output schema fields** on findings: `kind`, `collector`, `responseSource`, `preconditions[]`, `impactDemonstrated`, `hypothesis`, `reproductions`, `emit`, `verifier`, `duplicateCheck` (`searched|match|no-match`), `fingerprint` (body_sha256/domMarker) and structured evidence entries. The finding panel shows all of them; the report template lists preconditions, collector/response source and a separate held section.
- **Regression tests** (40 tests, no external framework or network): `npm test` compiles and runs `tests/evidence-first.test.ts` with Node's test runner — covering the Viator incident (403 DataDome 778-byte `Please enable JS` with ACAO/ACAC must produce no CORS finding), the CSP `frame-ancestors` + XFO + HSTS page producing no missing/framable finding, `ACAO:*` + `ACAC:true` informational, datadome cookie informational, 30-day ACME cert >7 days no finding, no URL-coincidence chains, CVSS/caps, verifier gate, marker-based re-verification, redirect destination validation and hypothesis-prover application.

## API summary

| Endpoint | Description |
|---|---|
| `POST /api/auth/register|login|logout`, `GET /api/auth/me` | accounts & sessions |
| `GET/POST /api/audits` | list / create (+`start`) audit |
| `GET/POST /api/audits/[id]` | detail (audit, findings, assets, logs) / `start`, `stop`, `delete` |
| `GET /api/audits/[id]/stream` | SSE: logs, findings, audit updates, done |
| `GET /api/findings`, `GET/POST /api/findings/[id]` | list / detail / `duplicate-check`, `triage`, `status` |
| `GET /api/assets` | discovered assets |
| `GET /api/graph?auditId=` | attack graph nodes & edges |
| `POST /api/scope/parse` | scope extraction (heuristic + optional AI) |
| `GET/PUT /api/settings`, `POST /api/settings/test-llm` | LLM/proxy settings + connection test |
| `GET/POST /api/schedules`, `POST /api/schedules/[id]` | schedules: create, toggle, run-now, delete |
| `GET /api/stats`, `/api/console`, `/api/inference`, `/api/tools` | dashboard, logs, LLM logs, tool availability |
| `GET/POST /api/code-reviews` | white-box scan of a public GitHub repo |
| `GET /api/admin/dashboard`, `GET/POST /api/admin/users` | Admin Dashboard data (users, activity, requests, audits, files, Hermes) and user actions (approve/block/unblock/remove/test-email) |
| `POST /api/track` | client beacon: page views + 30s heartbeats with device info |
| `GET/POST /api/files`, `GET/DELETE /api/files/[id]` | document upload, list, inline/download (sandboxed), delete |
| `GET/POST /api/hermes`, `GET/POST /api/hermes/[id]` | Hermes Agent tasks: create, list, detail (steps), start/stop/toggle/delete |
| `GET/POST /api/audits/[id]/report` | get / generate the bug-bounty report (AI or template) |
| `GET/POST /api/audits/[id]/submission` | platform submission templates (Bugcrowd VRT, HackerOne, Intigriti, YesWeHack) |
| `GET/PUT/POST /api/admin/mail` | admin email delivery settings (Resend/SMTP/webhook) and test send |
| `GET /api/agents`, `GET/POST /api/feedback` | model chain, agent roster, learning stats; submit feedback on findings |
| `GET /api/health` | health check |

## Limitations (honest list)

- Black-box only from the outside. Authenticated sessions are supported only through the audit auth options (`loginUrl` + username/password form automation in the browser collector, or a supplied cookie/headers); there is no MFA/SSO automation. When IP rotation is active, probe requests use the curl HTTP client (supporting evidence) instead of the browser engine. Chromium adds memory overhead on very small hosts (set `BROWSER_COLLECTOR=off` to disable it and fall back to the HTTP client).
- Nuclei template scanning requires the `nuclei` binary on the host (optional; the built-in checks run regardless).
- The duplicate search relies on a free public HTML search endpoint; it can be rate-limited (the result is then marked “no public matches returned”).
- The scheduler runs inside the Node process — on serverless or sleeping free hosts it only fires while the service is awake.
- Free IP rotation is up to you: point `PROXY_URL` (or the per-audit proxy field) at your proxy/Tor/VM.
- Public GitHub repos only for Code Reviews.

## Legal

Only scan systems you own or have written permission to test, and stay within the agreed scope. Unauthorized scanning is illegal in most jurisdictions. BugMantri asks for an authorisation confirmation before starting an audit; you remain responsible for how you use it.
