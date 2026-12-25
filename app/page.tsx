import Link from 'next/link';
import {
  Bug,
  ArrowRight,
  Globe,
  Code2,
  KeyRound,
  ShieldAlert,
  Network,
  RefreshCw,
  Terminal,
  Brain,
  Check,
  Radar,
  Layers,
  Lock,
} from 'lucide-react';

const HERO_LOG: { type: string; text: string }[] = [
  { type: 'phase', text: 'Audit "Acme storefront" started — target https://staging.acme.example' },
  { type: 'info', text: 'Scope parsed: 2 in-scope · 1 out-of-scope → wildcard *.acme.example accepted' },
  { type: 'cmd', text: "curl -sS -k -i --compressed -A 'Mozilla/5.0 (compatible; BugMantri/1.0)' -X GET https://staging.acme.example" },
  { type: 'out', text: 'GET https://staging.acme.example → HTTP 200 (18422 bytes, 212ms)' },
  { type: 'phase', text: '▶ CORS Misconfiguration' },
  { type: 'cmd', text: "curl -sS -k -i --compressed -H 'Origin: https://evil.bugmantri.test' -X GET https://staging.acme.example/api/me" },
  { type: 'finding', text: '[HIGH] CORS reflects any Origin with credentials (arbitrary-origin data theft)' },
  { type: 'phase', text: '▶ SSTI · DOM XSS · SQLi · SSRF · IDOR · 14 more techniques' },
  { type: 'finding', text: '[HIGH] SQL injection in parameter "id" (You have an error in your SQL syntax)' },
  { type: 'finding', text: '[MEDIUM] Reflected XSS via parameter "q"' },
  { type: 'finding', text: '[HIGH] Chain: reflective CORS + authenticated session → cross-origin account data theft' },
  { type: 'ai', text: 'AI verdict: true-positive → severity confirmed high · remediation attached' },
  { type: 'done', text: 'Audit completed in 74s — 9 findings, 1 critical chain, 61 HTTP requests' },
];

export default function LandingPage() {
  return (
    <div>
      <header className="land-nav">
        <Link href="/" className="row" style={{ gap: 10 }}>
          <span className="brand-mark">
            <Bug size={18} strokeWidth={2.4} />
          </span>
          <span style={{ fontWeight: 700, fontSize: 15.5 }}>BugMantri</span>
        </Link>
        <nav className="land-links">
          <a href="#capabilities">What it tests</a>
          <a href="#how">How it works</a>
          <a href="#graph">Attack graph</a>
          <a href="#pricing">Pricing</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div className="row" style={{ gap: 8 }}>
          <Link href="/login" className="btn btn-ghost">
            Log in
          </Link>
          <Link href="/login" className="btn btn-primary">
            Start scanning
          </Link>
        </div>
      </header>

      <section className="land-hero land-wrap">
        <div className="badge badge-purple" style={{ marginBottom: 18 }}>
          <Radar size={12} /> Autonomous security audits · driven by real curl / shell / python on the server
        </div>
        <h1 className="land-h1">Find the vulnerabilities before attackers do.</h1>
        <p className="land-sub">
          BugMantri is your autonomous security mantri. Give it a target and your scope — it maps the surface,
          tests every technique separately, verifies the exploit, checks whether the bug was reported before, and
          links findings together into attack chains. No terminal commands for you to paste.
        </p>
        <div className="land-cta">
          <Link href="/login" className="btn btn-primary" style={{ padding: '11px 18px', fontSize: 13.5 }}>
            Start an audit <ArrowRight size={15} />
          </Link>
          <Link href="/overview" className="btn" style={{ padding: '11px 18px', fontSize: 13.5 }}>
            Open the dashboard
          </Link>
        </div>
        <div className="land-note">Free to run · bring your own free DeepSeek / OpenRouter key (or run local Ollama) · your data stays on your host</div>

        <div className="console land-terminal" style={{ textAlign: 'left' }}>
          {HERO_LOG.map((l, i) => (
            <div key={i} className="log-line">
              <span className={`log-${l.type}`}>{l.type === 'cmd' ? `$ ${l.text}` : l.type === 'phase' ? `▸ ${l.text}` : l.text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="land-section" id="capabilities">
        <div className="land-wrap">
          <div className="land-kicker">What it tests</div>
          <h2 className="land-h2">One engine. Every technique its own module.</h2>
          <p className="land-p">
            Each technique runs independently and reports its own findings — then the correlation engine joins
            them, the way a human pentester chains a CORS bug with a session cookie or an XSS with a missing CSP.
          </p>
          <div className="land-grid">
            {[
              {
                icon: Radar,
                title: 'Recon & surface discovery',
                text: 'Tech fingerprint, links, forms, parameters, robots.txt, sitemap.xml and certificate-transparency subdomains — scoped to your in-scope list.',
              },
              {
                icon: ShieldAlert,
                title: 'CORS · XSS · SQLi · Redirects',
                text: 'Dedicated probes per class: origin reflection with credentials, reflected XSS markers, quote-based SQL error signatures, open redirects, path traversal and more.',
              },
              {
                icon: KeyRound,
                title: 'Sensitive files & exposures',
                text: '.env, .git, backups, phone/config dumps, Spring Actuator, Swagger, GraphQL introspection, directory listing — every hit carries a curl command to reproduce.',
              },
              {
                icon: Network,
                title: 'Correlation → attack chains',
                text: 'Findings from different techniques are linked into chains with raised severity: CORS + session → account data theft; XSS + non-HttpOnly cookie → session hijack.',
              },
              {
                icon: Brain,
                title: 'AI validation & duplicate check',
                text: 'Optionally triage every finding with your LLM (true/false positive, severity, remediation) and check prior public reports + earlier audits before you submit.',
              },
              {
                icon: RefreshCw,
                title: 'Continuous testing',
                text: 'Schedule audits on an interval (every hour … every day). Every run stores results, assets and the full request log for replay.',
              },
            ].map((f) => (
              <div className="land-card" key={f.title}>
                <f.icon size={18} color="#ff8a3d" />
                <h3>{f.title}</h3>
                <p>{f.text}</p>
                <div className="row wrap" style={{ gap: 5 }}>
                  {f.title.toLowerCase().includes('cors') && (
                    <>
                      <span className="chip">cors</span>
                      <span className="chip">xss</span>
                      <span className="chip">sqli</span>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="land-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
            {[
              {
                icon: Terminal,
                title: 'Real commands, run server-side',
                text: 'Every probe is an actual curl / openssl / python / shell command executed by the backend and streamed to the live console. You read the output — you never paste a command.',
              },
              {
                icon: Code2,
                title: 'White-box code reviews',
                text: 'Point a public GitHub repo at it: BugMantri downloads & unpacks the code, scans for hardcoded secrets and risky sinks, and reports file + line.',
              },
            ].map((f) => (
              <div className="land-card" key={f.title}>
                <f.icon size={18} color="#ff8a3d" />
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="land-section" id="how">
        <div className="land-wrap">
          <div className="land-kicker">How it works</div>
          <h2 className="land-h2">From scope text to verified exploit in six moves.</h2>
          <div className="step-grid">
            {[
              ['01', 'Scope intake', 'Paste the program description or scope list. BugMantri extracts in-scope and out-of-scope hosts (heuristics + optional AI) and refuses to touch anything outside.'],
              ['02', 'Recon', 'The target is fetched, the stack fingerprinted, links/forms/parameters harvested, subdomains discovered from CT logs.'],
              ['03', 'Separate technique probes', 'CORS, XSS, SQLi, redirect, traversal, headers, cookies, TLS, exposures, nuclei — each module runs on its own and logs every command.'],
              ['04', 'Verify & de-duplicate', 'Findings are checked against previous audits and public reports, and optionally triaged by your LLM for false positives.'],
              ['05', 'Correlate', 'Linked findings become chain findings with higher severity and a clear "how to combine" explanation.'],
              ['06', 'Report', 'Every finding ships with CVSS, evidence, request logs and a copy-paste curl reproducer.'],
            ].map(([n, t, d]) => (
              <div className="land-card" key={n}>
                <div className="step-num">{n}</div>
                <h3>{t}</h3>
                <p>{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="land-section" id="graph">
        <div className="land-wrap">
          <div className="land-kicker">Attack graph</div>
          <h2 className="land-h2">Each technique runs alone. Then the graph links them.</h2>
          <p className="land-p">
            The attack graph lays out your asset → each technique → its findings → the chains that combine them.
            A lone medium CORS misconfiguration becomes a critical chain when the site also has an
            authenticated session.
          </p>
          <div className="land-card" style={{ marginTop: 22, padding: 22 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              {[
                'asset: staging.acme.example',
                '→ cors: reflects Origin + credentials [HIGH]',
                '→ cookies: session missing HttpOnly [LOW]',
                '→ xss: reflected via q [MEDIUM]',
                '→ exposures: /.env leaks secrets [HIGH]',
                '⇒ CHAIN: CORS + session → account data theft [CRITICAL]',
                '⇒ CHAIN: XSS + non-HttpOnly cookie → session hijack [HIGH]',
              ].map((s) => (
                <span className="chip" key={s} style={{ fontFamily: 'var(--mono)', fontSize: 11.5 }}>
                  {s}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="land-section" id="pricing">
        <div className="land-wrap">
          <div className="land-kicker">Pricing</div>
          <h2 className="land-h2">Free. No paid API required.</h2>
          <p className="land-p">
            BugMantri runs on open-source tools and the model key you already have — a free DeepSeek key or a local
            Ollama model. BugMantri itself is free — no subscription, no wallet, no paid API required.
          </p>
          <div className="land-grid">
            <div className="land-card" style={{ borderColor: '#2c2c36' }}>
              <div className="row-between">
                <span className="badge badge-ok">Free</span>
                <Layers size={16} color="#666671" />
              </div>
              <div style={{ fontSize: 30, fontWeight: 700, marginTop: 12 }}>
                $0<span className="faint" style={{ fontSize: 13, fontWeight: 500 }}> / forever</span>
              </div>
              <ul style={{ listStyle: 'none', padding: 0, margin: '14px 0 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {[
                  'All 19 scan techniques + attack graph + AI chain analyst',
                  'Unlimited audits & continuous schedules',
                  'AI triage with your own DeepSeek / OpenRouter key',
                  'Duplicate search across public reports',
                  'Code reviews for public GitHub repos',
                  'Live console, request log & evidence',
                ].map((t) => (
                  <li key={t} className="row" style={{ gap: 8, fontSize: 12.5 }}>
                    <Check size={14} color="#46a758" /> {t}
                  </li>
                ))}
              </ul>
              <Link href="/login" className="btn btn-primary" style={{ marginTop: 18, justifyContent: 'center', display: 'flex' }}>
                Start free <ArrowRight size={14} />
              </Link>
            </div>
            <div className="land-card">
              <div className="badge">Bring your own key</div>
              <div style={{ fontSize: 30, fontWeight: 700, marginTop: 12 }}>
                $0<span className="faint" style={{ fontSize: 13, fontWeight: 500 }}> / usage</span>
              </div>
              <p style={{ marginTop: 14 }}>
                Works with any OpenAI-compatible endpoint: TokenRouter, OpenRouter, DeepSeek, Groq, or local Ollama.
                Without a key, deterministic checks, graph, duplicate search and reports still run.
              </p>
            </div>
            <div className="land-card">
              <div className="badge">Self-hosted</div>
              <div style={{ fontSize: 30, fontWeight: 700, marginTop: 12 }}>
                Your <span className="faint" style={{ fontSize: 13, fontWeight: 500 }}>server</span>
              </div>
              <p style={{ marginTop: 14 }}>
                Deploy on Render / Vercel / your own VM. Data is stored in Postgres (Neon) or plain files on the
                host — no subscription.
              </p>
              <div className="row" style={{ gap: 8, marginTop: 12 }}>
                <Lock size={14} color="#ff8a3d" />
                <span className="small muted">Runs from Node + curl + openssl</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="land-section" id="faq">
        <div className="land-wrap" style={{ maxWidth: 820 }}>
          <div className="land-kicker">FAQ</div>
          <h2 className="land-h2">Questions, answered.</h2>
          {[
            {
              q: 'Do I need to run terminal commands myself?',
              a: 'No. Everything — curl requests, openssl certificate inspection, python/nuclei when present — is executed by the BugMantri backend. You only read the live console.',
            },
            {
              q: 'Is it legal to scan a website?',
              a: 'Only scan targets you own or have written permission to test, and stay inside the scope you paste. BugMantri checks the target host against your in-scope list before touching anything.',
            },
            {
              q: 'Does it check whether the bug was reported before?',
              a: 'Yes. Every non-chain finding can be checked against earlier audits and public sources (search engine + disclosed report sites) and shows the matches it found.',
            },
            {
              q: 'What does the AI do if I provide a key?',
              a: 'It triages findings (true positive / false positive, suggested severity, plain-English impact and remediation), parses messy program scope text, and writes the audit executive summary. Without a key, the engine still runs all deterministic checks.',
            },
            {
              q: 'Can it scan continuously?',
              a: 'Yes — create a schedule from the Continuous testing page. Every interval it creates a new audit and runs the full pipeline.',
            },
            {
              q: 'Can I test IDOR and get real proof?',
              a: 'Yes. The IDOR module creates two real accounts with temporary email inboxes (Guerrilla Mail / mail.tm), signs both in with separate sessions and checks whether account B can read account A\'s objects. Every finding can be exported as a terminal evidence image rendered verbatim from the stored execution log — real commands, real output.',
            },
            {
              q: 'What about Cloudflare blocking my IP?',
              a: 'Settings → IP rotation keeps a proxy pool (HTTP/SOCKS, Tor, or a loaded free list). When an IP gets challenged or rate-limited (Cloudflare 403/429/503), BugMantri marks it as cooling down and instantly retries with another proxy — each block/switch is logged in the console.',
            },
            {
              q: 'Does it track which bug bounty programs changed?',
              a: 'Yes — the Program Monitor aggregates programs and scope changes across HackerOne, Bugcrowd, Intigriti, YesWeHack and other platforms (via bounty-targets-data and bountyindex.in), the disclose.io VDP database (bugbounty.fyi, bugbountydirectory.com) plus self-hosted security.txt watches, and lets you start an audit straight from a changed target.',
            },
            {
              q: 'Can other people use my instance with their own API keys?',
              a: 'Yes. Every user signs up, gets their own dashboard, audits, findings, documents and settings, and connects their own LLM provider key — TokenRouter, OpenRouter, DeepSeek, Groq, Cerebras, Gemini, Mistral, Together, Fireworks, xAI, Anthropic, or local Ollama.',
            },
          ].map((f) => (
            <div className="faq-item" key={f.q}>
              <div className="faq-q">{f.q}</div>
              <div className="faq-a">{f.a}</div>
            </div>
          ))}
        </div>
      </section>

      <footer className="land-wrap land-foot">
        <div className="row" style={{ gap: 10 }}>
          <span className="brand-mark" style={{ width: 24, height: 24, borderRadius: 7 }}>
            <Bug size={14} strokeWidth={2.4} />
          </span>
          <span>BugMantri — find them before they do.</span>
        </div>
        <div className="row" style={{ gap: 18 }}>
          <Link href="/login">Log in</Link>
          <a href="/BugMantri-Manual.pdf" target="_blank" rel="noreferrer">
            Manual (PDF)
          </a>
          <a href="#capabilities">What it tests</a>
          <a href="#pricing">Pricing</a>
        </div>
      </footer>
    </div>
  );
}
