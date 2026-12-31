#!/usr/bin/env bash
# Social Studio Load-Aware Night Sleep Guard (12:00 AM - 06:15 AM IST)
# - Powers off social-studio-worker-vm ONLY when 100% idle during night hours
# - Ignores Linux <defunct> zombie processes (STAT Z) so zombies never keep the VM awake!
# - Protects active agy turns, Remotion/FFmpeg renders, edit_queue jobs, and Drive archive/rclone runs
# - Supports --dry-run (safe live verification without shutting down) and --force-window (test outside night hours)
set -u

LOG="/var/log/studio-night-sleep.log"
DRY_RUN=0
FORCE_WINDOW=0

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --force-window) FORCE_WINDOW=1 ;;
  esac
done

if [ ! -f /etc/social-studio-night-sleep.enabled ]; then
  [ "$DRY_RUN" -eq 1 ] && echo "[dry-run] Night sleep guard disabled (/etc/social-studio-night-sleep.enabled missing)."
  exit 0
fi

IST_NOW=$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')
IST_HHMM=$(TZ=Asia/Kolkata date +%H%M)
IST_NUM=$((10#$IST_HHMM))

# Only shut down during 00:00 - 06:15 IST (never near 07:00 AM GCP wake schedule or daytime!)
if [ "$FORCE_WINDOW" -eq 0 ] && [ "$IST_NUM" -ge 615 ]; then
  [ "$DRY_RUN" -eq 1 ] && echo "[$IST_NOW] [dry-run] Outside 00:00-06:15 IST window (HHMM=$IST_HHMM) — staying awake."
  exit 0
fi

# Count ONLY LIVE (non-zombie STAT != Z) agy CLI processes inside social-studio-worker
LIVE_AGY=$(docker exec social-studio-worker ps -eo stat=,comm= 2>/dev/null | awk '$1 !~ /^Z/ && $2 == "agy" {c++} END {print c+0}')
ZOMBIE_AGY=$(docker exec social-studio-worker ps -eo stat=,comm= 2>/dev/null | awk '$1 ~ /^Z/ && $2 == "agy" {c++} END {print c+0}')
LIVE_AGY=${LIVE_AGY:-0}
ZOMBIE_AGY=${ZOMBIE_AGY:-0}

# Count live Remotion / FFmpeg render workers inside social-studio-worker (ignoring zombies)
ACTIVE_RENDER=$(docker exec social-studio-worker ps -eo stat=,comm= 2>/dev/null | awk '$1 !~ /^Z/ && ($2 == "ffmpeg" || $2 ~ /^chrome-headless/) {c++} END {print c+0}')
ACTIVE_RENDER=${ACTIVE_RENDER:-0}

# Check studio-edit V6 SQLite queue for any queued or running jobs
ACTIVE_EDIT=$(docker exec social-studio-worker python3 -c "
import sqlite3, pathlib
db = pathlib.Path('/workspace/_edit_queue/queue.db')
if not db.exists():
    print(0)
else:
    c = sqlite3.connect(str(db))
    n = c.execute(\"SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')\").fetchone()[0]
    print(n)
" 2>/dev/null || echo 0)
ACTIVE_EDIT=${ACTIVE_EDIT:-0}

# Protect active Drive-first raw archive / rclone sync jobs on host
ACTIVE_ARCHIVE=$(ps -eo stat=,args= | awk '$1 !~ /^Z/ && ($0 ~ /studio-drive-archive/ || $0 ~ /\brclone\b/) && $0 !~ /awk/ {c++} END {print c+0}')
ACTIVE_ARCHIVE=${ACTIVE_ARCHIVE:-0}

LOAD_INT=$(awk '{printf "%d", $1 * 100}' /proc/loadavg)
UPTIME_SEC=$(awk '{printf "%d", $1}' /proc/uptime)

STATUS_LINE="[$IST_NOW] check: live_agy=$LIVE_AGY zombie_agy=$ZOMBIE_AGY render=$ACTIVE_RENDER edit_jobs=$ACTIVE_EDIT archive=$ACTIVE_ARCHIVE load_x100=$LOAD_INT uptime=${UPTIME_SEC}s"
if [ "$DRY_RUN" -eq 1 ]; then
  echo "[dry-run] $STATUS_LINE"
else
  echo "$STATUS_LINE" >> "$LOG"
fi

# Require >= 15m uptime (protects manual emergency night restarts!) + 0 live agy/renders/edit/archive + load < 1.00
if [ "$UPTIME_SEC" -lt 900 ] || [ "$LIVE_AGY" -gt 0 ] || [ "$ACTIVE_RENDER" -gt 0 ] || [ "$ACTIVE_EDIT" -gt 0 ] || [ "$ACTIVE_ARCHIVE" -gt 0 ] || [ "$LOAD_INT" -ge 100 ]; then
  MSG="[$IST_NOW] BUSY/GRACE — staying awake."
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] $MSG"
  else
    echo "$MSG" >> "$LOG"
  fi
  exit 0
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[dry-run] [$IST_NOW] IDLE during 12AM-6:15AM IST window — WOULD gracefully stop Docker & poweroff VM!"
  exit 0
fi

echo "[$IST_NOW] IDLE during 12AM-6:15AM IST window — gracefully stopping Docker daemon & powering off VM!" >> "$LOG"
# Signal watchdog not to revive containers while shutting down
touch /run/studio-night-sleeping
# Stop docker.service (NOT `docker compose stop`!) so containers are NOT marked ManuallyStopped and auto-boot cleanly at 7 AM IST!
systemctl stop docker.service >> "$LOG" 2>&1 || true
sync
/sbin/poweroff
