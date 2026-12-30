#!/usr/bin/env bash
# ==============================================================================
# Social Studio — Verified Archive-First-Then-Prune Engine (Motion + Google Flow)
#
# Golden Rule (ZERO DATA LOSS):
#   NEVER delete ANY Motion Studio (`motion_studio/`) or Google Flow (`google_flow/`)
#   raw/clips/build data on the 100 GB Cloud VM until AFTER:
#     1. `rclone copy` uploads the full project cleanly to `rivaanshprep@gmail.com`'s
#        massive Google Drive (`gdrive:Social_Studio_Archive/<Channel>/<studio>/<slug>/`), AND
#     2. `rclone check --one-way --size-only` verifies 100% file integrity (exit 0)!
#
# Usage:
#   studio-drive-archive backup-all            # Archive & verify ALL Motion + Flow projects (0 deletes)
#   studio-drive-archive archive-and-prune     # Archive & verify, then prune heavy raw/clips/build older than PRUNE_AGE_DAYS
#   studio-drive-archive restore <Channel> <motion_studio|google_flow> <slug>
# ==============================================================================
set -euo pipefail

if [ -d "/workspace/_shared_tools" ] && [ ! -d "/opt/social-studio-docker/workspaces" ]; then
  DEFAULT_WS_ROOT="/workspace"
  DEFAULT_LOG="/workspace/_edit_queue/logs/studio-drive-archive.log"
else
  DEFAULT_WS_ROOT="/opt/social-studio-docker/workspaces"
  DEFAULT_LOG="/var/log/studio-drive-archive.log"
fi

WORKSPACES_ROOT="${STUDIO_WORKSPACES_ROOT:-$DEFAULT_WS_ROOT}"
RCLONE_BIN="${STUDIO_RCLONE_BIN:-${WORKSPACES_ROOT}/_shared_tools/rclone}"
RCLONE_CONF="${STUDIO_RCLONE_CONF:-${WORKSPACES_ROOT}/studio-gpu-bridge/rclone.conf}"
DRIVE_ARCHIVE_ROOT="${STUDIO_DRIVE_ARCHIVE_ROOT:-gdrive:Social_Studio_Archive}"
PRUNE_AGE_DAYS="${STUDIO_PRUNE_AGE_DAYS:-3}"
MIN_IDLE_HOURS="${STUDIO_MIN_IDLE_HOURS:-48}"
LOG_FILE="${STUDIO_ARCHIVE_LOG:-$DEFAULT_LOG}"

if [ ! -x "$RCLONE_BIN" ]; then
  RCLONE_BIN="$(command -v rclone || true)"
fi

log_msg() {
  local line="[$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')] $*"
  echo "$line"
  mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true
  echo "$line" >> "$LOG_FILE" 2>/dev/null || true
}

require_rclone() {
  if [ -z "$RCLONE_BIN" ] || [ ! -x "$RCLONE_BIN" ]; then
    log_msg "ERROR: rclone binary not found — ABORTING (zero files deleted)."
    exit 1
  fi
  if [ ! -f "$RCLONE_CONF" ]; then
    log_msg "ERROR: rclone config missing ($RCLONE_CONF) — ABORTING (zero files deleted)."
    exit 1
  fi
}

RCLONE_EXCLUDES=(
  "--exclude" "node_modules/**"
  "--exclude" ".remotion_cache/**"
  "--exclude" "__pycache__/**"
  "--exclude" "*.pyc"
  "--exclude" ".DS_Store"
  "--exclude" "*.crdownload"
  "--exclude" "*.tmp"
  "--exclude" ".drive-sync-state.json"
)

archive_project_dir() {
  local channel="$1"
  local studio_type="$2"   # motion_studio or google_flow
  local proj_dir="$3"
  local do_prune="${4:-0}" # 0 = backup only, 1 = prune heavy raw/clips/build AFTER verified check

  local slug
  slug="$(basename "$proj_dir")"
  case "$slug" in
    _shared_assets|_shared_audio|_ref_assets|.* ) return 0 ;;
  esac

  local remote_dest="${DRIVE_ARCHIVE_ROOT}/${channel}/${studio_type}/${slug}"

  # Skip empty directories
  local file_count
  file_count=$(find "$proj_dir" -type f ! -name '.archived_to_drive.json' ! -path '*/node_modules/*' ! -path '*/.remotion_cache/*' 2>/dev/null | wc -l)
  if [ "$file_count" -eq 0 ]; then
    return 0
  fi

  # Check if recently modified (skip pruning active/recent projects)
  local recent_files
  recent_files=$(find "$proj_dir" -type f -mmin "-$((MIN_IDLE_HOURS * 60))" ! -name '.archived_to_drive.json' 2>/dev/null | head -n 1 | wc -l)

  log_msg "[ARCHIVE] Uploading ${channel}/${studio_type}/${slug} (${file_count} files) -> ${remote_dest}"
  if ! "$RCLONE_BIN" --config "$RCLONE_CONF" copy "$proj_dir" "$remote_dest" \
      "${RCLONE_EXCLUDES[@]}" \
      --transfers 4 --checkers 8 --retries 3 --low-level-retries 5 --stats 0 --quiet; then
    log_msg "[FAIL] rclone copy failed for ${channel}/${studio_type}/${slug} — KEEPING ALL LOCAL FILES!"
    return 1
  fi

  log_msg "[VERIFY] Running strict Drive verification (rclone check --one-way --size-only) on ${channel}/${studio_type}/${slug}..."
  if ! "$RCLONE_BIN" --config "$RCLONE_CONF" check "$proj_dir" "$remote_dest" \
      "${RCLONE_EXCLUDES[@]}" \
      --one-way --size-only --checkers 8 --quiet; then
    log_msg "[FAIL] rclone check MISMATCH for ${channel}/${studio_type}/${slug} — ZERO LOCAL FILES DELETED!"
    return 1
  fi

  log_msg "[VERIFIED_OK] 100% backed up on rivaanshprep Drive -> ${remote_dest}"

  # Write lightweight receipt inside project folder
  cat <<EOF > "${proj_dir}/.archived_to_drive.json"
{
  "verified": true,
  "channel": "${channel}",
  "studioType": "${studio_type}",
  "slug": "${slug}",
  "remotePath": "${remote_dest}",
  "archivedAtIst": "$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')",
  "restoreCommand": "/workspace/_shared_tools/studio-drive-archive restore-dir /workspace/${channel}/${studio_type}/${slug}"
}
EOF
  chown 1001:1001 "${proj_dir}/.archived_to_drive.json" 2>/dev/null || true

  if [ "$do_prune" -eq 1 ]; then
    if [ "$recent_files" -gt 0 ]; then
      log_msg "[KEEP_RECENT] ${channel}/${studio_type}/${slug} modified within ${MIN_IDLE_HOURS}h — keeping local raw data."
      return 0
    fi

    # Check project age >= PRUNE_AGE_DAYS before reclaiming heavy raw/build/clips folders
    local newer_than_prune
    newer_than_prune=$(find "$proj_dir" -type f -mtime "-${PRUNE_AGE_DAYS}" ! -name '.archived_to_drive.json' 2>/dev/null | head -n 1 | wc -l)
    if [ "$newer_than_prune" -gt 0 ]; then
      log_msg "[KEEP_AGE] ${channel}/${studio_type}/${slug} newer than ${PRUNE_AGE_DAYS}d — keeping local raw data."
      return 0
    fi

    # ONLY prune heavy raw/intermediate folders AFTER verified Drive backup!
    # NEVER delete ingredients/, qa/, script.md, bible.json, production_manifest.json, or subtitles/!
    local pruned_any=0
    for heavy_dir in raw clips build renders frames partial_movie_files temp tmp cache flow_scenes; do
      if [ -d "${proj_dir}/${heavy_dir}" ]; then
        local sz
        sz=$(du -sh "${proj_dir}/${heavy_dir}" 2>/dev/null | awk '{print $1}')
        rm -rf "${proj_dir}/${heavy_dir}"
        log_msg "[PRUNED_AFTER_DRIVE_VERIFY] Freed ${sz} from ${channel}/${studio_type}/${slug}/${heavy_dir} (safe on ${remote_dest})"
        pruned_any=1
      fi
    done

    # Also prune old loose .mp4 in output/ or final/ inside archived projects (already verified on Drive!)
    for out_dir in output final; do
      if [ -d "${proj_dir}/${out_dir}" ]; then
        find "${proj_dir}/${out_dir}" -maxdepth 2 -type f -name '*.mp4' -mtime "+${PRUNE_AGE_DAYS}" -delete 2>/dev/null || true
      fi
    done

    if [ "$pruned_any" -eq 0 ]; then
      log_msg "[CLEAN] ${channel}/${studio_type}/${slug} already lightweight locally."
    fi
  fi
}

run_sweep() {
  local do_prune="${1:-0}"
  require_rclone

  # Never prune while any agy video turn is active
  local active_agy
  active_agy=$(( $(docker exec social-studio-worker pgrep -f "agy" 2>/dev/null | wc -l) ))
  if [ "$do_prune" -eq 1 ] && [ "$active_agy" -gt 0 ]; then
    log_msg "[BUSY] ${active_agy} active agy turn(s) running — switching sweep to backup-only mode (0 deletes)."
    do_prune=0
  fi

  local total_ok=0
  local total_fail=0

  for ch_dir in "$WORKSPACES_ROOT"/*; do
    [ -d "$ch_dir" ] || continue
    local ch_name
    ch_name="$(basename "$ch_dir")"
    case "$ch_name" in
      _*|studio-edit-engine|studio-gpu-bridge ) continue ;;
    esac

    for studio_type in motion_studio google_flow; do
      local studio_root="${ch_dir}/${studio_type}"
      [ -d "$studio_root" ] || continue
      for proj_dir in "$studio_root"/*; do
        [ -d "$proj_dir" ] || continue
        if archive_project_dir "$ch_name" "$studio_type" "$proj_dir" "$do_prune"; then
          total_ok=$((total_ok + 1))
        else
          total_fail=$((total_fail + 1))
        fi
      done
    done
  done

  log_msg "=== SWEEP SUMMARY (prune=${do_prune}) === verified_ok=${total_ok} failed=${total_fail} | Disk: $(df -h / | awk 'NR==2{print $4" free / "$2" ("$5" used)"}')"
}

restore_project() {
  require_rclone
  local channel="${1:?Usage: studio-drive-archive restore <Channel> <motion_studio|google_flow> <slug>}"
  local studio_type="${2:?Usage: studio-drive-archive restore <Channel> <motion_studio|google_flow> <slug>}"
  local slug="${3:?Usage: studio-drive-archive restore <Channel> <motion_studio|google_flow> <slug>}"
  local remote_src="${DRIVE_ARCHIVE_ROOT}/${channel}/${studio_type}/${slug}"
  local local_dest="${WORKSPACES_ROOT}/${channel}/${studio_type}/${slug}"
  mkdir -p "$local_dest"
  log_msg "[RESTORE] Downloading ${remote_src} -> ${local_dest}"
  "$RCLONE_BIN" --config "$RCLONE_CONF" copy "$remote_src" "$local_dest" --transfers 4 --checkers 8 --stats 0 --quiet
  chown -R 1001:1001 "$local_dest" 2>/dev/null || true
  log_msg "[RESTORE_OK] Restored ${local_dest}"
}

restore_dir_from_receipt() {
  require_rclone
  local target_dir="${1:?Usage: studio-drive-archive restore-dir <project_dir>}"
  local abs_dir
  abs_dir="$(cd "$target_dir" 2>/dev/null && pwd || echo "$target_dir")"
  local receipt="${abs_dir}/.archived_to_drive.json"
  local remote_src=""
  if [ -f "$receipt" ]; then
    remote_src=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get('remotePath',''))" "$receipt" 2>/dev/null || true)
  fi
  if [ -z "$remote_src" ]; then
    # Fallback: infer <Channel>/<motion_studio|google_flow>/<slug> from path
    local rel="${abs_dir#${WORKSPACES_ROOT}/}"
    if [ "$rel" != "$abs_dir" ]; then
      remote_src="${DRIVE_ARCHIVE_ROOT}/${rel}"
    else
      log_msg "ERROR: Cannot infer Drive archive path for ${target_dir} (missing .archived_to_drive.json)"
      exit 1
    fi
  fi
  mkdir -p "$abs_dir"
  log_msg "[RESTORE_DIR] Pulling raw project from rivaanshprep Drive: ${remote_src} -> ${abs_dir}"
  "$RCLONE_BIN" --config "$RCLONE_CONF" copy "$remote_src" "$abs_dir" --transfers 4 --checkers 8 --stats 0 --quiet
  chown -R 1001:1001 "$abs_dir" 2>/dev/null || true
  log_msg "[RESTORE_DIR_OK] Restored full raw data into ${abs_dir}"
}

cmd="${1:-backup-all}"
case "$cmd" in
  backup-all)
    run_sweep 0
    ;;
  archive-and-prune)
    run_sweep 1
    ;;
  restore)
    shift
    restore_project "$@"
    ;;
  restore-dir)
    shift
    restore_dir_from_receipt "$@"
    ;;
  *)
    echo "Usage: $0 {backup-all|archive-and-prune|restore <Channel> <motion_studio|google_flow> <slug>|restore-dir <project_dir>}" >&2
    exit 2
    ;;
esac
