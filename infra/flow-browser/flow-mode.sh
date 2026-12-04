#!/usr/bin/env bash
set -euo pipefail

PROFILE_DIR="/data/chrome-profile"
MODE_FILE="${PROFILE_DIR}/.flow-mode"
RELOAD_FLAG="/tmp/flow-chrome-reload"
CDP_CHECK_URL="http://127.0.0.1:9222/json/version"

cmd="${1:-status}"

case "$cmd" in
  login|auto)
    mkdir -p "$PROFILE_DIR"
    echo "$cmd" > "$MODE_FILE"
    touch "$RELOAD_FLAG"
    old_pid="$(pgrep -o -f '/opt/google/chrome/chrome' 2>/dev/null || true)"
    # Gracefully stop Chrome so SQLite cookies & session state flush cleanly to disk
    pkill -TERM -f "/opt/google/chrome/chrome" 2>/dev/null || true
    echo "[flow-mode] Switching Chrome to '${cmd}' mode..."
    if [ -n "$old_pid" ]; then
      for _ in $(seq 1 20); do
        kill -0 "$old_pid" 2>/dev/null || break
        sleep 0.25
      done
    fi
    for _ in $(seq 1 30); do
      sleep 0.5
      new_pid="$(pgrep -o -f '/opt/google/chrome/chrome' 2>/dev/null || true)"
      if [ -n "$new_pid" ] && [ "$new_pid" != "$old_pid" ]; then
        if [ "$cmd" = "auto" ]; then
          if curl -fsS -m 2 "$CDP_CHECK_URL" >/dev/null 2>&1; then
            echo "[flow-mode] Ready in 'auto' mode (PID=${new_pid}, CDP listening on :9222 inside Docker network)."
            exit 0
          fi
        else
          echo "[flow-mode] Ready in 'login' mode (PID=${new_pid}, clean Chrome — zero remote debugging flags)."
          echo "[flow-mode] Open http://127.0.0.1:6080 in your browser to sign into Google Labs Flow."
          exit 0
        fi
      fi
    done
    echo "[flow-mode] Mode set to '${cmd}' (Chrome still starting — run 'flow-mode status' in a few seconds)."
    ;;

  status)
    cur_mode="login"
    [ -f "$MODE_FILE" ] && cur_mode="$(tr -d '[:space:]' < "$MODE_FILE")"
    chrome_ver="$(google-chrome-stable --version 2>/dev/null || echo 'unknown')"
    chrome_pid="$(pgrep -o -f '/opt/google/chrome/chrome' 2>/dev/null || true)"
    echo "Mode:           ${cur_mode}"
    echo "Chrome Version: ${chrome_ver}"
    echo "Chrome PID:     ${chrome_pid:-not-running}"
    echo "Profile Dir:    ${PROFILE_DIR}"
    echo "Downloads Dir:  /flow-staging/downloads"
    if [ "$cur_mode" = "auto" ]; then
      if cdp_json="$(curl -fsS -m 2 "$CDP_CHECK_URL" 2>/dev/null)"; then
        echo "CDP (:9222):    ONLINE"
        echo "$cdp_json"
      else
        echo "CDP (:9222):    OFFLINE (starting or failed)"
      fi
    else
      echo "CDP (:9222):    DISABLED (clean login mode)"
    fi
    ;;

  *)
    echo "Usage: flow-mode <login|auto|status>" >&2
    exit 2
    ;;
esac
