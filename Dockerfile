FROM node:22-slim

ENV NODE_ENV=production \
    PORT=8080 \
    NEXT_TELEMETRY_DISABLED=1

# curl + openssl are the scanner's core tools; bash/unzip let optional tools install.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl openssl ca-certificates bash unzip \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN (bash scripts/install-tools.sh || true) \
 && npm run build

EXPOSE 8080

# Long-lived Node server: UI, API, SSE stream, in-process scheduler and scan engine.
CMD ["sh", "-c", "PATH=\"$PATH:./bin\" exec node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-8080}"]
