FROM node:22-slim

ENV PORT=8080 \
    NEXT_TELEMETRY_DISABLED=1 \
    BROWSER_COLLECTOR=auto \
    CHROMIUM_PATH=/usr/bin/chromium \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

# Core runtime tools needed before the toolchain installer runs.
# Chromium powers the evidence-first browser collector (headless Chromium via playwright-core).
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl openssl ca-certificates bash unzip xz-utils python3 python3-pil fonts-dejavu-core tesseract-ocr chromium \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install ALL dependencies (including typescript) — NODE_ENV=production is set only after the build,
# otherwise npm would skip devDependencies and Next.js could not resolve tsconfig path aliases.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Install the full security toolchain (nuclei, httpx, katana, nmap, dalfox, sqlmap, ffuf, amass, jadx,
# apktool, frida, mobsf, semgrep, gitleaks, trivy, slither, forge, docker CLI, prowler, burpsuite launcher…).
# This layer is cached across app-code changes because it only depends on the installer script.
COPY scripts/install-tools.sh ./scripts/install-tools.sh
RUN BIN_DIR=/usr/local/bin bash scripts/install-tools.sh || true

COPY . .
RUN npm run build \
 && (npm prune --omit=dev --no-audit --no-fund || true)

ENV NODE_ENV=production

EXPOSE 8080

# Long-lived Node server: UI, API, SSE stream, in-process scheduler and scan engine.
CMD ["sh", "-c", "PATH=\"$PATH:./bin:/usr/local/bin\" exec node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-8080}"]
