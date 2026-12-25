// Client-safe metadata for the scan techniques (mirror of lib/engine/checks).
export interface ModuleInfo {
  id: string;
  name: string;
  description: string;
}

export const MODULE_LIST: ModuleInfo[] = [
  { id: 'recon', name: 'Recon & Surface Discovery', description: 'Tech fingerprint, links, forms, parameters, robots/sitemap, CT-log subdomains.' },
  { id: 'headers', name: 'Security Headers & Clickjacking', description: 'CSP, HSTS, X-Frame-Options, content-type options, version banners.' },
  { id: 'cookies', name: 'Cookie Flags', description: 'Secure, HttpOnly and SameSite attributes on session cookies.' },
  { id: 'methods', name: 'HTTP Methods & TRACE', description: 'OPTIONS Allow list and TRACE method (Cross-Site Tracing).' },
  { id: 'cors', name: 'CORS Misconfiguration', description: 'Arbitrary origin reflection, null-origin trust, credentials.' },
  { id: 'tls', name: 'TLS Certificate', description: 'Expiry, issuer and self-signed checks with openssl.' },
  { id: 'exposures', name: 'Sensitive Files & Exposures', description: '.env, .git, backups, actuator, Swagger, GraphQL introspection, directory listing.' },
  { id: 'xss', name: 'Cross-Site Scripting (Reflected)', description: 'Injects markers into every parameter and detects unencoded reflection.' },
  { id: 'sqli', name: 'SQL Injection (error-based)', description: 'Quote probes with database error signature detection.' },
  { id: 'redirect', name: 'Open Redirect', description: 'Redirect-style parameters pointing to external Location headers.' },
  { id: 'traversal', name: 'Path Traversal / File Read', description: 'File-like parameters probed for /etc/passwd disclosure.' },
  { id: 'ssrf', name: 'Server-Side Request Forgery (SSRF)', description: 'URL-like parameters pointed at cloud metadata to see if the server fetches them.' },
  { id: 'ssti', name: 'Server-Side Template Injection (SSTI)', description: 'Harmless template arithmetic in parameters detects server-side template evaluation (a direct path to RCE).' },
  { id: 'domxss', name: 'DOM-based XSS (client-side sinks)', description: 'Analyses inline and external JavaScript for URL-controlled sources flowing into dangerous DOM sinks.' },
  { id: 'csrf', name: 'CSRF (anti-CSRF token & SameSite)', description: 'POST forms without anti-CSRF tokens combined with cookies lacking SameSite.' },
  { id: 'access', name: 'Broken Object Access (unauth IDOR)', description: 'Walks object identifiers on discovered endpoints without a session and flags records that change when an ID is incremented.' },
  { id: 'idor', name: 'IDOR (two accounts + temp mail)', description: 'Creates two accounts with temporary email inboxes, logs both in and checks whether account B can read account A\'s objects.' },
  { id: 'captcha', name: 'CAPTCHA Detection & Solver', description: 'Detects image captchas, reCAPTCHA, hCaptcha and Turnstile; solves image captchas locally via OCR (free) and token captchas through a 2captcha-compatible key.' },
  { id: 'nuclei', name: 'Nuclei Template Scan', description: 'Community CVE/misconfig templates when the nuclei binary is installed.' },
];

export const MODULE_NAMES: Record<string, string> = Object.fromEntries(MODULE_LIST.map((m) => [m.id, m.name]));
