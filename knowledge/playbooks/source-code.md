# Source Code & White-box Review Playbook

## Secrets (highest signal first)
- AWS access key: `AKIA[0-9A-Z]{16}`
- Private keys: `-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----`
- API tokens: `sk-...`, `ghp_...`, `xox[baprs]-...`, `eyJ...` JWTs
- Hardcoded password/secret/token assignments in config and source
- `.env` files, `config.json`, `docker-compose.yml`, CI files (`.github/workflows`), Terraform state
- Check git history when available — secrets removed from HEAD often remain in commits.

## Injection sinks
- HTML sinks: `dangerouslySetInnerHTML`, `innerHTML`, `document.write`, template `|safe` (Jinja)
- Code execution: `eval`, `new Function`, `exec`, `system`, `child_process.exec` with concatenation
- SQL: string-built queries (`SELECT ... + req.query.id`, template literals around query text)
- Command injection: `exec(\`... ${input}\`)`, shell=True with user input
- Path traversal: `fs.readFile(path.join(dir, req.params.name))` without canonicalisation
- SSRF: server-side fetch of user-supplied URL without allow-list
- Deserialization: `pickle.loads`, `yaml.load` (SafeLoader missing), `JSON.parse` into prototype-sensitive merge

## Auth & crypto
- Missing authorization checks on routes (compare similar handlers)
- JWT: verify signature, algorithm allow-list, expiry, audience/issuer
- Password hashing: bcrypt/argon2 vs md5/sha1; rate limiting on login
- TLS verification disabled (`rejectUnauthorized: false`, `verify=False`)

## Fix workflow
1. Reproduce with a PoC request/command.
2. Write a failing test or exact patch (parameterised query, output encoding, allow-list).
3. Prefer minimal patches; never change unrelated behaviour.
