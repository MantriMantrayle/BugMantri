# Cloud builds & image storage (keep the Mac clean)

BugMantri is a Docker app with a large image (Chromium, nuclei and the security toolchain). You do
**not** need Docker or the toolchain installed on your Mac to run or deploy it — every platform
below builds the image on its own servers from this GitHub repository, or from a registry that
stores the image in the cloud.

## Where the image lives

| Platform | Stores a Docker image? | Builds on its servers? | Notes |
|---|---|---|---|
| **Render** | Yes, internally (per deploy) | Yes — builds `Dockerfile` from GitHub | Already used at `https://bugmantri.onrender.com`. Nothing is stored on your Mac. You do not need `docker build` locally. |
| **GitHub Actions + GHCR** | Yes — `ghcr.io/<owner>/bugmantri` | Yes — `.github/workflows/publish-image.yml` | Run **Actions → Build and publish Docker image → Run workflow**. Free for public repositories. |
| **Azure Container Registry (ACR) + Container Apps** | Yes — ACR keeps the image | Yes — `az acr build` (cloud build, uploads only the small source context) | Uses your Azure for Students credit. Helper: `scripts/azure-container-apps.sh`. |
| **Vercel** | No Docker image | Yes — builds the Next.js project in Vercel's cloud | Good for a static landing page/marketing site. The full BugMantri scanner (long-running audits, SSE, in-process scheduler, `curl`/nuclei/Chromium child processes) should stay on Render or Azure. |

## 1. Render (current setup — already cloud-built)

Render clones the repository and builds `Dockerfile` on Render's infrastructure on every deploy. The
finished image is stored and run by Render; your Mac only has the source code.

- Live URL: `https://bugmantri.onrender.com`
- Blueprint: `render.yaml` (Docker runtime, health check `/api/health`, free plan)
- Env vars on Render: `DATABASE_URL` (Neon Postgres), `SESSION_SECRET`, `LLM_API_BASE`,
  `LLM_API_KEY`, `LLM_MODEL`. The image already contains Chromium for the browser collector.
- To deploy a prebuilt image instead of rebuilding from the Dockerfile, create a Render Web
  Service from an existing image URL (for example `ghcr.io/mantrimantrayle/bugmantri:latest` or
  `<acr>.azurecr.io/bugmantri:latest`) with the same env vars.

## 2. GitHub (free cloud image storage in GHCR)

1. Push this repository to GitHub (already at `MantriMantrayle/BugMantri`).
2. Open **GitHub → Actions → Build and publish Docker image → Run workflow**.
3. GitHub builds `Dockerfile` on an Ubuntu runner and pushes:
   - `ghcr.io/mantrimantrayle/bugmantri:latest`
   - `ghcr.io/mantrimantrayle/bugmantri:<commit-sha>`

The image is stored in GitHub Container Registry, not on your Mac. For public repositories, make
the package public in **GitHub → Packages → bugmantri → Package settings** if you want Azure/Render
to pull it anonymously. No local Docker is involved.

The workflow also has an optional Azure Container Registry mirror step. Add two repository secrets
to enable it:

- `ACR_NAME` — your Azure Container Registry name (globally unique, lowercase letters/numbers)
- `AZURE_CREDENTIALS` — service-principal JSON with push permission on that registry, created with:
  ```bash
  az ad sp create-for-rbac --name bugmantri-github --scopes /subscriptions/<SUB_ID>/resourceGroups/<RG> --role AcrPush --sdk-auth
  ```

## 3. Azure (ACR + Container Apps) — no local Docker

`az acr build` uploads only the Docker build context (the source files; `node_modules`, `.next`,
`data`, `.git` are excluded by `.dockerignore`) and builds the image inside Azure. The image is
stored in Azure Container Registry; your Mac never builds or keeps it.

Quick manual steps:

```bash
az login
RG=bugmantri-rg
LOC=centralindia
ACR=bugmantri<your-unique-suffix>      # globally unique, lowercase letters/numbers
APP=bugmantri

az group create -n "$RG" -l "$LOC"
az acr create -g "$RG" -n "$ACR" --sku Standard --admin-enabled true
# ACR Tasks may be disabled on student subscriptions. If `az acr build` fails with
# TasksOperationsNotAllowed, import the public GHCR image built by GitHub Actions instead:
az acr import -n "$ACR" --source ghcr.io/mantrimantrayle/bugmantri:latest --image bugmantri:latest --force
# ...or build in the cloud when ACR Tasks are allowed:
# az acr build -r "$ACR" -t bugmantri:latest --file Dockerfile .

# Create the Container Apps environment (once) and app
az containerapp env create -g "$RG" -n bugmantri-env -l "$LOC"
LOGIN_SERVER=$(az acr show -n "$ACR" --query loginServer -o tsv)
ACR_USER=$(az acr credential show -n "$ACR" --query username -o tsv)
ACR_PASS=$(az acr credential show -n "$ACR" --query 'passwords[0].value' -o tsv)

az containerapp create -g "$RG" -n "$APP" \
  --environment bugmantri-env \
  --image "$LOGIN_SERVER/bugmantri:latest" \
  --target-port 8080 --ingress external \
  --cpu 1.0 --memory 2.0Gi --min-replicas 0 --max-replicas 1 \
  --registry-server "$LOGIN_SERVER" --registry-username "$ACR_USER" --registry-password "$ACR_PASS" \
  --secrets database-url="$DATABASE_URL" session-secret="$SESSION_SECRET" llm-api-key="$LLM_API_KEY" \
  --env-vars DATABASE_URL=secretref:database-url SESSION_SECRET=secretref:session-secret \
    LLM_API_KEY=secretref:llm-api-key LLM_API_BASE="$LLM_API_BASE" LLM_MODEL="$LLM_MODEL" \
    BROWSER_COLLECTOR=auto NODE_ENV=production

az containerapp show -g "$RG" -n "$APP" --query properties.configuration.ingress.fqdn -o tsv
```

Or use the wrapper script, which does the same idempotently (create or update) and keeps the image
tag in ACR:

```bash
export AZURE_RESOURCE_GROUP=bugmantri-rg
export AZURE_LOCATION=centralindia
export ACR_NAME=bugmantri<your-unique-suffix>
export APP_NAME=bugmantri
export DATABASE_URL='postgresql://...neon.tech/neondb?sslmode=require'
export SESSION_SECRET='some-long-random-string'
export LLM_API_BASE='https://api.tokenrouter.com/v1'
export LLM_API_KEY='...'
export LLM_MODEL='...'
./scripts/azure-container-apps.sh
```

Notes:

- Container Apps uses 0.25–2 GiB RAM; **2 GiB is recommended** because the evidence-first pipeline
  runs headless Chromium and nuclei. Set `BROWSER_COLLECTOR=off` to use less memory.
- Keep using **Neon Postgres** for `DATABASE_URL` — accounts, audits, findings and uploaded documents
  are stored in Postgres and survive container restarts/redeploys. Container filesystem writes are
  ephemeral.
- Azure for Students includes 1 **Standard** ACR registry with 100 GB storage for 12 months (the script defaults to Standard for that reason; after the student period switch to Basic or pull the image from GHCR and delete ACR). Container Apps has an always-free monthly grant of 180,000 vCPU-seconds, 360,000 GiB-seconds and 2M requests — at 1 vCPU + 2 GiB that is about 50 active hours/month; beyond that it consumes credit (~$0.11/active hour at US baseline rates). Keep min replicas 0 to scale to zero, and set Azure budget alerts.
- `az acr build` runs as an ACR Task in Azure, not on your Mac. If your student subscription blocks ACR Tasks (`TasksOperationsNotAllowed`), let GitHub Actions build the image to GHCR first and run `az acr import` (the script falls back to this automatically), or run the script with `SKIP_ACR_BUILD=1` after importing.

## 4. Vercel

Vercel builds a Next.js app from GitHub in its cloud and does not use a Docker image. It is fine for
the static pages, but the full BugMantri backend needs a long-running Node process (SSE, scheduler,
sandboxed commands, Chromium, nuclei) and Postgres, so keep the app on Render or Azure unless you
refactor it for serverless. Deploying the full repo on Vercel as-is is not recommended.

## Cleaning the Mac

Local Docker is only needed if you choose to build the image yourself. To see what Docker keeps:

```bash
docker system df
docker images
# remove old BugMantri test images (safe: cloud platforms rebuild from GitHub/Dockerfile)
docker rmi bugmantri-debug:latest bugmantri-fixed:latest bugmantri-test2:latest node:22-slim
# clear build cache (does not touch images or containers)
docker builder prune -af
```

You can quit Docker Desktop when you are not building locally. Nothing in Render, GitHub Actions,
GHCR or Azure needs Docker on the Mac.
