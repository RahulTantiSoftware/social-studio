#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Social Studio — 1-Command Production Docker Deploy Script
# Usage:
#   bash deploy/docker-deploy.sh                  # Standalone VM (Caddy Auto-HTTPS on 80/443)
#   bash deploy/docker-deploy.sh --shared-vm      # Shared VM (127.0.0.1:8090 + 127.0.0.1:3010)
#   bash deploy/docker-deploy.sh --pull           # Git pull latest code before rebuilding
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

MODE="standalone"
DO_PULL="false"

for arg in "$@"; do
  case "$arg" in
    --shared-vm) MODE="shared-vm" ;;
    --standalone) MODE="standalone" ;;
    --pull) DO_PULL="true" ;;
    -h|--help)
      echo "Usage: bash deploy/docker-deploy.sh [--standalone | --shared-vm] [--pull]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: Docker is not installed. Install Docker Engine first:"
  echo "  curl -fsSL https://get.docker.com | sh"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "ERROR: Docker Compose v2 plugin not found (docker compose)."
  exit 1
fi

if [ "$DO_PULL" = "true" ]; then
  echo "[1/4] Pulling latest repository changes..."
  git pull --ff-only
fi

ENV_FILE="$ROOT_DIR/.env.prod"
if [ ! -f "$ENV_FILE" ]; then
  echo "[Setup] Creating $ENV_FILE from .env.prod.example with random 64-char secrets..."
  cp "$ROOT_DIR/.env.prod.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  if command -v openssl >/dev/null 2>&1; then
    RAND_JWT="$(openssl rand -hex 32)"
    RAND_AES="$(openssl rand -hex 32)"
    RAND_CON="$(openssl rand -hex 32)"
    sed -i "s|CHANGE_ME_64_CHAR_HEX_JWT_SECRET|$RAND_JWT|g" "$ENV_FILE"
    sed -i "s|CHANGE_ME_64_CHAR_HEX_AES_KEY|$RAND_AES|g" "$ENV_FILE"
    sed -i "s|CHANGE_ME_64_CHAR_HEX_PC_CONNECTOR_TOKEN|$RAND_CON|g" "$ENV_FILE"
  fi
  echo ""
  echo "Created $ENV_FILE with fresh JWT/AES/CONNECTOR secrets."
  echo "Edit APP_DOMAIN, APP_ADMIN_PASSWORD, and OAuth/Razorpay keys first:"
  echo "  nano $ENV_FILE"
  echo "Then re-run:"
  echo "  bash deploy/docker-deploy.sh ${MODE:+--$MODE}"
  exit 0
fi

if grep -q "CHANGE_ME_STRONG_ADMIN_PASSWORD\|CHANGE_ME_64_CHAR_HEX" "$ENV_FILE"; then
  echo "WARNING: $ENV_FILE still contains CHANGE_ME_* placeholders! Update them before exposing publicly."
fi

COMPOSE_FILE="$ROOT_DIR/docker-compose.yml"
HEALTH_URL="http://127.0.0.1:8080/api/health"
if [ "$MODE" = "shared-vm" ]; then
  COMPOSE_FILE="$ROOT_DIR/docker-compose.shared-vm.yml"
  HEALTH_URL="http://127.0.0.1:8090/api/health"
fi

echo "=========================================================="
echo "Deploying Social Studio via Docker ($MODE mode)"
echo "Compose: $COMPOSE_FILE"
echo "=========================================================="

docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" build
docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d --remove-orphans

echo "Waiting for social-studio-server to pass healthcheck..."
for i in $(seq 1 30); do
  STATUS="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' social-studio-server 2>/dev/null || echo "starting")"
  if [ "$STATUS" = "healthy" ]; then
    echo "social-studio-server is HEALTHY!"
    break
  fi
  if [ "$i" -eq 30 ]; then
    echo "Timed out waiting for healthy state (current: $STATUS). Check logs:"
    docker compose -f "$COMPOSE_FILE" logs --tail=50 server
    exit 1
  fi
  sleep 2
done

echo ""
docker compose -f "$COMPOSE_FILE" ps
echo ""
echo "Deploy complete!"
echo "Logs:   docker compose -f $COMPOSE_FILE logs -f"
echo "Health: docker exec social-studio-server curl -fsS http://127.0.0.1:8080/api/health"
if [ "$MODE" = "shared-vm" ]; then
  echo "Local:  curl -fsS $HEALTH_URL"
fi
