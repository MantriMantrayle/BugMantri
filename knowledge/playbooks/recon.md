# Recon & Attack Surface Playbook

## Goals
Map every in-scope host, endpoint, parameter, technology and exposed file before exploitation.

## Passive recon (safe, fast)
- DNS: A/AAAA/MX/TXT/CNAME records; zone transfer attempt (`dig AXFR @ns host`).
- Certificate transparency: query `crt.sh` for `%.domain` → subdomains (free, no API key).
- Historical URLs: robots.txt, sitemap.xml, JavaScript files (parse for endpoints and API paths).
- Tech fingerprint: Server, X-Powered-By, cookies (PHPSESSID, laravel_session, JSESSIONID, csrftoken, wp-settings), HTML markers (__NEXT_DATA__, wp-content, ng-version, data-v-).
- TLS certificate: issuer, expiry, SANs (reveals extra hostnames).

## Active recon
- HTTP probe every in-scope host: status, title, redirects, security headers.
- Crawl same-origin links (bounded, respect scope) and collect forms, inputs, query parameters.
- OPTIONS request per endpoint: `Allow` header exposes API methods.
- Check common paths: /api, /graphql, /swagger.json, /openapi.json, /api-docs, /.well-known/security.txt.

## Scope discipline
Every hostname must match the in-scope list (wildcards `*.example.com` include subdomains). Out-of-scope hosts get zero requests.

## Outputs
- Asset inventory: host, URL, type, status code, title, tech.
- Parameter inventory: URL + parameter + method + source (query/form).
- Tech list → used to retrieve matching CVE knowledge and to choose the next tests.
