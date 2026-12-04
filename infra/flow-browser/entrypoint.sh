#!/usr/bin/env bash
set -euo pipefail

export DISPLAY="${DISPLAY:-:99}"
PROFILE_DIR="/data/chrome-profile"
DOWNLOAD_DIR="/flow-staging/downloads"
MODE_FILE="${PROFILE_DIR}/.flow-mode"
START_URL="${FLOW_HOME_URL:-https://labs.google/fx/tools/flow}"

mkdir -p "$PROFILE_DIR" /flow-staging/in "$DOWNLOAD_DIR"

# Respect persisted mode if already chosen; otherwise use FLOW_START_MODE (default: login)
if [ ! -f "$MODE_FILE" ]; then
  echo "${FLOW_START_MODE:-login}" > "$MODE_FILE"
fi

# Clean up any stale X lock from an unclean stop
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99 2>/dev/null || true

echo "[flow-browser] Starting Xvfb ${DISPLAY} (${SCREEN_WIDTH:-1440}x${SCREEN_HEIGHT:-900}x${SCREEN_DEPTH:-24})..."
Xvfb "$DISPLAY" -screen 0 "${SCREEN_WIDTH:-1440}x${SCREEN_HEIGHT:-900}x${SCREEN_DEPTH:-24}" -ac +extension GLX +render -noreset >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!

for _ in $(seq 1 30); do
  [ -S /tmp/.X11-unix/X99 ] && break
  sleep 0.2
done

echo "[flow-browser] Starting Fluxbox window manager..."
fluxbox >/tmp/fluxbox.log 2>&1 &

echo "[flow-browser] Starting x11vnc (loopback :5900, auto-restart) and noVNC (:6080)..."
(
  while true; do
    x11vnc -display "$DISPLAY" -listen 127.0.0.1 -rfbport 5900 -forever -shared -nopw -noshm -noxrecord -noxfixes -noxdamage -quiet >>/tmp/x11vnc.log 2>&1 || true
    sleep 1
  done
) &
X11VNC_LOOP_PID=$!
websockify --web /usr/share/novnc 0.0.0.0:6080 127.0.0.1:5900 >/tmp/novnc.log 2>&1 &

SOCAT_PID=""
CHROME_PID=""

stop_socat() {
  if [ -n "${SOCAT_PID}" ] && kill -0 "${SOCAT_PID}" 2>/dev/null; then
    kill "${SOCAT_PID}" 2>/dev/null || true
    wait "${SOCAT_PID}" 2>/dev/null || true
  fi
  SOCAT_PID=""
}

cleanup() {
  echo "[flow-browser] Shutting down cleanly..."
  stop_socat
  if [ -n "${CHROME_PID}" ] && kill -0 "${CHROME_PID}" 2>/dev/null; then
    kill -TERM "${CHROME_PID}" 2>/dev/null || true
    wait "${CHROME_PID}" 2>/dev/null || true
  fi
  kill "${XVFB_PID}" 2>/dev/null || true
  exit 0
}
trap cleanup SIGTERM SIGINT

# Supervisor loop: restarts Chrome cleanly whenever mode switches (login <-> auto) or if Chrome exits
while true; do
  CUR_MODE="$(tr -d '[:space:]' < "$MODE_FILE" 2>/dev/null || echo 'login')"
  [ "$CUR_MODE" = "auto" ] || CUR_MODE="login"

  stop_socat

  # Clear stale Chrome singleton locks from previous container run
  rm -f "${PROFILE_DIR}/SingletonLock" "${PROFILE_DIR}/SingletonCookie" "${PROFILE_DIR}/SingletonSocket" 2>/dev/null || true

  # Ensure download folder preference points to /flow-staging/downloads
  python3 /usr/local/bin/seed-prefs.py "$PROFILE_DIR" "$DOWNLOAD_DIR" || true

  COMMON_ARGS=(
    "--user-data-dir=${PROFILE_DIR}"
    "--no-sandbox"
    "--disable-dev-shm-usage"
    "--no-first-run"
    "--no-default-browser-check"
    "--disable-infobars"
    "--disable-session-crashed-bubble"
    "--password-store=basic"
    "--window-position=0,0"
    "--window-size=${SCREEN_WIDTH:-1440},${SCREEN_HEIGHT:-900}"
  )

  if [ "$CUR_MODE" = "auto" ]; then
    echo "[flow-browser] Launching Chrome in AUTO mode (CDP on internal :9222 -> 127.0.0.1:9223)..."
    socat TCP-LISTEN:9222,bind=0.0.0.0,fork,reuseaddr TCP:127.0.0.1:9223 >/tmp/socat.log 2>&1 &
    SOCAT_PID=$!

    google-chrome-stable \
      "${COMMON_ARGS[@]}" \
      --remote-debugging-address=127.0.0.1 \
      --remote-debugging-port=9223 \
      --disable-blink-features=AutomationControlled \
      "$START_URL" >/tmp/chrome.log 2>&1 &
    CHROME_PID=$!
  else
    echo "[flow-browser] Launching Chrome in CLEAN LOGIN mode (NO remote debugging flags)..."
    google-chrome-stable \
      "${COMMON_ARGS[@]}" \
      "$START_URL" >/tmp/chrome.log 2>&1 &
    CHROME_PID=$!
  fi

  wait "${CHROME_PID}" || true
  CHROME_PID=""
  stop_socat
  rm -f /tmp/flow-chrome-reload 2>/dev/null || true
  sleep 1
done
