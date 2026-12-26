#!/usr/bin/env bash
# Cloud-build BugMantri in Azure Container Registry and deploy it to Azure Container Apps.
# No local Docker needed: `az acr build` uploads only the small source context and builds in Azure;
# the finished image is stored in ACR (cloud), not on the Mac.
#
# Required environment variables (export them or put them in a local file and pass it as $1):
#   ACR_NAME             Azure Container Registry name (globally unique, lowercase letters/numbers)
#   DATABASE_URL         Neon/Postgres connection string
#   SESSION_SECRET       long random string for session cookies
# Optional:
#   AZURE_RESOURCE_GROUP (default bugmantri-rg)
#   AZURE_LOCATION       (default centralindia)
#   APP_NAME             (default bugmantri)
#   ENVIRONMENT_NAME     (default bugmantri-env)
#   IMAGE_TAG            (default latest)
#   LLM_API_BASE / LLM_API_KEY / LLM_MODEL
#   BROWSER_COLLECTOR    (default auto; set off on very small instances)
#   CPU / MEMORY         Container Apps size (default 1.0 / 2.0Gi — Chromium + nuclei need headroom)
#   ACR_SKU              (default Standard: Azure for Students includes 1 Standard registry 100 GB for 12 months;
#                         switch to Basic after the student period if you keep ACR, or delete ACR and pull from GHCR)
#   SKIP_ACR_BUILD       set to 1 to reuse an image already in ACR (image tag must exist there)
#   GHCR_SOURCE          fallback image to import when ACR Tasks are blocked (default ghcr.io/mantrimantrayle/bugmantri:$IMAGE_TAG)
set -euo pipefail

if [ "${1:-}" != "" ]; then
  # shellcheck disable=SC1090
  source "$1"
fi

RG="${AZURE_RESOURCE_GROUP:-bugmantri-rg}"
LOC="${AZURE_LOCATION:-centralindia}"
ACR="${ACR_NAME:-}"
APP="${APP_NAME:-bugmantri}"
ENV_NAME="${ENVIRONMENT_NAME:-bugmantri-env}"
TAG="${IMAGE_TAG:-latest}"
CPU="${CPU:-1.0}"
MEMORY="${MEMORY:-2.0Gi}"
ACR_SKU="${ACR_SKU:-Standard}"
SKIP_ACR_BUILD="${SKIP_ACR_BUILD:-0}"
GHCR_SOURCE="${GHCR_SOURCE:-ghcr.io/mantrimantrayle/bugmantri:${TAG}}"

if ! command -v az >/dev/null 2>&1; then
  echo "Azure CLI (az) is not installed. Install it from https://learn.microsoft.com/cli/azure/install-azure-cli" >&2
  exit 1
fi
if ! az account show >/dev/null 2>&1; then
  echo "Not signed in to Azure. Run: az login" >&2
  exit 1
fi
if [ -z "$ACR" ]; then
  echo "ACR_NAME is required (globally unique, lowercase letters/numbers)." >&2
  exit 1
fi
if [ -z "${DATABASE_URL:-}" ] || [ -z "${SESSION_SECRET:-}" ]; then
  echo "DATABASE_URL and SESSION_SECRET are required." >&2
  exit 1
fi
if [ ! -f Dockerfile ]; then
  echo "Run this script from the BugMantri repository root (Dockerfile not found)." >&2
  exit 1
fi

echo "== Resource group $RG ($LOC) =="
az group create -n "$RG" -l "$LOC" -o none

echo "== Container registry $ACR =="
if az acr show -n "$ACR" -o none 2>/dev/null; then
  az acr update -n "$ACR" --admin-enabled true -o none
else
  az acr create -g "$RG" -n "$ACR" --sku "$ACR_SKU" --admin-enabled true -o none
fi

if [ "$SKIP_ACR_BUILD" = "1" ]; then
  echo "== Reusing the existing image bugmantri:${TAG} in ACR (SKIP_ACR_BUILD=1) =="
  if ! az acr repository show-tags -n "$ACR" --repository bugmantri -o tsv 2>/dev/null | grep -qx "$TAG"; then
    echo "Image bugmantri:${TAG} is not in ACR $ACR. Unset SKIP_ACR_BUILD or build/import it first." >&2
    exit 1
  fi
else
  echo "== Cloud build in Azure (az acr build; local Docker not used) =="
  if ! az acr build --registry "$ACR" --image "bugmantri:${TAG}" --file Dockerfile .; then
    echo "az acr build failed (some student subscriptions disable ACR Tasks). Trying az acr import from GHCR: $GHCR_SOURCE"
    az acr import --name "$ACR" --source "$GHCR_SOURCE" --image "bugmantri:${TAG}" --force
  fi
fi

LOGIN_SERVER="$(az acr show -n "$ACR" --query loginServer -o tsv)"
ACR_USER="$(az acr credential show -n "$ACR" --query username -o tsv)"
ACR_PASS="$(az acr credential show -n "$ACR" --query 'passwords[0].value' -o tsv)"
IMAGE="${LOGIN_SERVER}/bugmantri:${TAG}"

echo "== Container Apps environment $ENV_NAME =="
if ! az containerapp env show -g "$RG" -n "$ENV_NAME" -o none 2>/dev/null; then
  az containerapp env create -g "$RG" -n "$ENV_NAME" -l "$LOC" --logs-destination none -o none
fi

COMMON_ENV=(
  "DATABASE_URL=secretref:database-url"
  "SESSION_SECRET=secretref:session-secret"
  "LLM_API_KEY=secretref:llm-api-key"
  "LLM_API_BASE=${LLM_API_BASE:-}"
  "LLM_MODEL=${LLM_MODEL:-}"
  "BROWSER_COLLECTOR=${BROWSER_COLLECTOR:-auto}"
  "NODE_ENV=production"
)
SECRETS=(
  "database-url=${DATABASE_URL}"
  "session-secret=${SESSION_SECRET}"
  "llm-api-key=${LLM_API_KEY:-}"
)

if az containerapp show -g "$RG" -n "$APP" -o none 2>/dev/null; then
  echo "== Updating existing app $APP with $IMAGE =="
  az containerapp secret set -g "$RG" -n "$APP" --secrets "${SECRETS[@]}" -o none
  az containerapp update -g "$RG" -n "$APP" --image "$IMAGE" --set-env-vars "${COMMON_ENV[@]}" -o none
else
  echo "== Creating app $APP with $IMAGE =="
  az containerapp create -g "$RG" -n "$APP" \
    --environment "$ENV_NAME" \
    --image "$IMAGE" \
    --target-port 8080 --ingress external \
    --cpu "$CPU" --memory "$MEMORY" \
    --min-replicas 0 --max-replicas 1 \
    --registry-server "$LOGIN_SERVER" --registry-username "$ACR_USER" --registry-password "$ACR_PASS" \
    --secrets "${SECRETS[@]}" \
    --env-vars "${COMMON_ENV[@]}" -o none
fi

FQDN="$(az containerapp show -g "$RG" -n "$APP" --query properties.configuration.ingress.fqdn -o tsv)"
echo
echo "Deployed. Open: https://${FQDN}"
echo "Health check: https://${FQDN}/api/health"
echo "Image stored in Azure Container Registry: ${IMAGE}"
echo "Tip: set Container Apps min replicas to 0 (default here) to save student credit; requests cold-start."
