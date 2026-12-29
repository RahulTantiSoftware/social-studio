# Social Studio — Engineering & Prompt-Hub Guardrails

## 1. Prompt-First Hub Architecture (Prompt -> Analyze -> Video)
- Every user has 1 base Video ID (`<baseId>`) with 3 linked chats:
  1. `PROMPT_ENGINEER` (`prompt-eng-<baseId>`) — **Front-door Hub** (Creator's single chat; Admin's top rail button).
  2. `ANALYZE` (`analyze-<baseId>`) — Script & URL analysis (`0` ElevenLabs credits).
  3. `VIDEO` (`<baseId>`) — Full 3D/Motion rendering, ElevenLabs TTS proxy, Google Drive upload.
- **Strict Admin Rail Order (Top -> Bottom)**: `Prompt` -> `Analyze` -> `Video` -> `Channel`.
- **Never Leak Internal Prompt-Eng CLI Logs**: `pc-connector/src/index.js` must always skip 2-way CLI tailing and transcript replay on `prompt-eng-*` conversations so raw `TARGET_TAB` / `ROUTE:` lines never appear in creator chats.
- **Mirror Media Cards**: `ConnectorHubService.markMediaUploadComplete()` must post Google Drive `"Video ready"` cards to both `<baseId>` (`VIDEO`) and `prompt-eng-<baseId>` (`PROMPT_ENGINEER`).

## 2. Unbreakable Senior Prompt Engineer Invariants
- Never let a Prompt Engineer failure block a user turn: always maintain 3-tier fail-safe (**LLM Router -> Auto-heal fresh session retry -> Deterministic `heuristicRouteForPrompt()` fallback**).
- Prevent context bloat & drift by auto-rotating `prompt-eng-*` CLI sessions every 25 turns (`turnCount >= 25`) and always re-anchoring `<router_contract>` + `AGENTS.md`/`GEMINI.md` grounding.
- Always merge existing fields when updating `.cli-sessions.json` (never drop `trainedAt`, `cwd`, or `promptVersion`).
- Enforce mutually exclusive `ANALYZE` vs `VIDEO` boundaries (explicit `INCLUDES` / `EXCLUDES` + Hinglish edge cases), zero tool execution inside Prompt Engineer, verbatim preservation of user URLs/numbers/attachments, and concise high-signal directives (120–260 words unless user pasted a long script).
- Enforce `CreditService` paywall & `maxVideoMinutes` duration validation on `PROMPT_ENGINEER` just like `VIDEO`.

## 3. Frontend State, Mobile Layout & Asset Isolation
- **Channel Switching (`ChatsPanel.tsx`)**: Always synchronize `viewingUserIdRef.current` immediately on switch and pass `conv.userId` into `openConversation()` — never read stale React `viewingUserId` state inside async fetch callbacks.
- **Mobile 375px Safety**: Use `min-w-0 flex-1` + `whitespace-nowrap shrink-0` on composer pills, modal badges, and buttons so nothing overlaps or wraps awkwardly on `375x812` / `430x932` viewports.
- **Reference Assets in User Workspaces**: Store reusable reference `.mp4` clips inside `./_ref_assets/` (matches `^_?ref` in `mediaWatcher.js` `IGNORED_DIR_REGEX`) and scripts inside `./scripts/` so `mediaWatcher.js` never auto-uploads or deletes reference clips.

## 4. Storage, Security & Deployment Gates
- **Google Drive is Primary**: Never reference Cloudflare R2 in creator-facing UI, rules, or replies.
- **Zero Secret Leaks in Release JAR**: Before committing/pushing `release/social-studio.jar`, always run `jar tf release/social-studio.jar | Select-String "application-local"` and fail on any match.
- **Safe Worker Restarts**: Always verify zero active `agy` child processes inside `social-studio-worker` before restarting the container (and never run `chown` inside `social-studio-worker` since `CAP_CHOWN` is dropped).
- **PowerShell 5.1**: Use `;` (never `&&`) in Windows PowerShell commands.

## 5. Google Flow Agent Batch, Scalable Folder & 4-Stage Human-in-the-Loop Guardrails
- **Scalable Per-Video Folder Structure (`./google_flow/` — 30+ Videos/Month)**: Isolate ALL Google Flow videos inside `./google_flow/<YYYY-MM>_<video_slug>/` (`script.md`, `bible.json`, `production_manifest.json`, `ingredients/`, `qa/`, `clips/`, `audio/`, `build/`, `scripts/`, `final/`), with reusable channel assets in `./google_flow/_shared_assets/`. Only `final/` auto-uploads to Google Drive (via 16 MiB chunked resumable PUTs for reliable 500MB–2GB uploads); `ingredients/`, `qa/`, `clips/`, `audio/`, `build/`, `scripts/`, and `_shared_assets/` are ignored by `mediaWatcher.js`. **NEVER remove/delete `ingredients/` or `qa/`** from a video folder!
- **4-Stage Staged Parallel Pipeline**: (1) Write & organize full `script.md` Scene → Part by Part for every line of dialogue/narration + `bible.json` + `production_manifest.json`; (2) Generate ALL FREE character/environment sheets & start-frame images in parallel (`ingredients/`) and save ALL QA sheets permanently inside `qa/`; (3) **MANDATORY USER REVIEW STOP** before spending any paid video credits; (4) Only after user approval, run parallel 4-slot video waves (`evaluate_script` + `preflight-batch` + `collect-scenes-batch`, `x1` locked, zero idle GPU wait). Never spam Retry on `"Something went wrong"` — split batches or toggle `Flow agent` OFF.
- **Zero-Glitch 8s Continuity, Multi-Track V2 Cutaways & GPU 0 Mastering**: Enforce the 5-part zero-glitch 8s Flow prompt lock (identity/set anchor, max 1 primary motion across 3 beats, explicit speaker lip-sync isolation, single unbroken take, hard negative lock), 180-degree eyeline/camera blocking, persistent per-character `voice_timbre_lock`, Audio-First pacing for narrator videos, max **1 consecutive last-frame hop**, automated `studio-multitrack-edit qa` (`1080p` + `gt(scene,0.35)` + `freezedetect`) + 8-frame dense QA (kept in `qa/`), surgical single-shot retakes (`0` wasted credits), Premiere-style Track-V2 word-synced cutaways with unified scene color grade on **NVIDIA GPU 0 (`h264_nvenc -gpu 0`)**, and ZERO mid-video CTA audit before export.

## 6. Centralized SOLID `studio-edit` V6 Engine & Per-Turn Docker Anti-Drift Guardrails
- **Engine Location & Persistent Queue**: Lives permanently on **D drive (`D:\Social Studio\studio-edit-engine` ↔ `/workspace/studio-edit-engine`)** with global CLI `/usr/local/bin/studio-edit` and persistent SQLite WAL GPU 0 daemon (`start_daemon.sh`, `--parallel-jobs 2 --cpu-threads 4 --gpu-slots 1`).
- **Strict Separated `raw/` Structure (ALL Chats)**: Every project MUST organize assets into `raw/a_roll/`, `raw/b_roll/`, `raw/remotion_app/` (prefer Rich Remotion 4 over plain Manim!), `raw/manim/`, `raw/images/` (`cutouts/`, `illus/`, `frames/`), `raw/icons/`, `raw/emojis/`, `raw/overlays/`, and `raw/audio/{voice,bgm,sfx}/` — reusing `/workspace/_shared_assets/{emojis_3d,icons_editorial,overlays_broadcast}` and `/workspace/_shared_audio/{sfx_movement_v4,bgm_library}`.
- **Always Remind on Every Docker `VIDEO` Turn**: `pc-connector/src/agyRunner.js` automatically appends the compact `[STUDIO_EDIT_V6_REMINDER]` on every `isVideoExecutionTurn` (and `[FRESH_SESSION_ANCHOR]` on session rotation) so small Docker context windows NEVER lose the `studio-edit` V6, separated `raw/`, `WatchSpeedChecker`, `KeyframeEngine`, Cutout/Emoji/Icon, or `qa/qa_master_12frames.jpg` visual QA contract.

