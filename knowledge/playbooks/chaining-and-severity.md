# Chaining & Severity Playbook

## Why chains matter
Single findings are often medium; combinations become critical. The correlation engine links findings whose combined impact is greater than the parts.

## High-value chains
- **CORS reflection with credentials + session cookie/login** → cross-origin authenticated data theft (critical).
- **Reflected XSS + cookie without HttpOnly** → session hijack (high).
- **SQL injection + login form** → authentication bypass / credential dump (critical).
- **Exposed `.env` / private key / cloud credentials** → service/cloud compromise (critical).
- **Open redirect inside login/OAuth flow** → token or credential theft (medium/high).
- **XSS + missing CSP** → unmitigated script execution (medium).
- **Exposed `.git` + any other finding** → white-box source knowledge for targeted exploitation (medium).
- **Directory listing + sensitive file exposure** → broad data leak (high).
- **SSRF + cloud metadata reachable** → IAM credential theft (critical).
- **CSRF on POST form with missing SameSite** → state-changing actions as the victim (medium).

## Severity baseline (CVSS 3.1)
- Critical: 9.0–10.0 — pre-auth RCE, full account/data takeover, credential/secret leaks at scale.
- High: 7.0–8.9 — authenticated RCE/SQLi, XSS chains, SSRF to metadata, exposed secrets.
- Medium: 4.0–6.9 — reflected XSS standalone, CSRF, open redirect in flows, missing headers enabling clickjacking.
- Low: 0.1–3.9 — info disclosure, TRACE, missing flags without exploit path.
- Info: advisory, no direct risk.

## Reporting rules
Write for a busy triager: title = vuln + asset, impact first, exact repro command, evidence snippet, remediation. Avoid "could potentially" — prove it or mark confidence low.
