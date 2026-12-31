#!/usr/bin/env bash
# Social Studio Post-Boot & Self-Healing Startup Script
# Guarantees BOTH social-studio-worker AND social-studio-flow-browser + studio-edit daemon
# come online automatically after EVERY 7:00 AM IST wake or manual VM reboot!
set -u

LOG="/var/log/studio-vm-boot.log"
# Never race against an intentional night shutdown
if [ -f /run/studio-night-sleeping ]; then
  exit 0
fi

# Wait up to 60s for Docker daemon to be ready after boot
for i in $(seq 1 30); do
  if docker info >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

WORKER_UP=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -c '^social-studio-worker$' || true)
BROWSER_UP=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -c '^social-studio-flow-browser$' || true)

if [ "${WORKER_UP:-0}" -eq 0 ] || [ "${BROWSER_UP:-0}" -eq 0 ]; then
  echo "[$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')] Starting containers (worker=$WORKER_UP browser=$BROWSER_UP)..." >> "$LOG"
  cd /opt/social-studio-src || exit 1
  docker compose --env-file /opt/social-studio-docker/.env -f infra/worker/docker-compose.linux-cpu.yml up -d >> "$LOG" 2>&1 || true
  sleep 6
fi

if docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^social-studio-worker$'; then
  if ! docker exec social-studio-worker pgrep -f 'studio_edit_engine.cli daemon' >/dev/null 2>&1; then
    docker exec social-studio-worker bash /workspace/studio-edit-engine/start_daemon.sh >> "$LOG" 2>&1 || true
    echo "[$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')] studio-edit daemon started." >> "$LOG"
  fi
fi
