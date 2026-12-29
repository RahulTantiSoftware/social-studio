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

## 7. Centralized SOLID Pure-3D Engine (`studio-3d-engine` V3 Ultra — Zero Nano Banana / Zero Veo Credits)
- **Engine Location & Architecture**: Lives permanently on **D drive (`D:\Social Studio\studio-3d-engine` ↔ `/workspace/studio-3d-engine`)** built with strict SOLID + Design Patterns (`SceneRegistry` OCP plugins, `PrefabCacheRepository` Flyweight `.blend` prefabs, `MultithreadedPBRTextureBaker` 8-thread 1K PBR baker, `MaterialFactory` NVIDIA 581.86 EEVEE Next safe shaders + `LayerWeight` Fresnel liquid water, `AtmosphereFactory` 6 crystal-clear HDRI/Mist/Bloom strategies, `CameraDirector` S-curve/orbital keyframes + Bokeh DOF + Motion Blur, `CinemaColorGrader` 6 `33×33×33` `.cube` 3D LUTs, `SQLiteJobQueue`, and `MultiprocessHUDCompositor` 6-core Pro Spring-Physics Broadcast Motion Graphics HUD).
- **Zero-Contention Staged Multithreaded Pipeline (RTX 3050 + WSL2 Docker Rule)**: NEVER run WSL2 `h264_nvenc` concurrently with Windows Blender EEVEE Next on a single 6GB RTX 3050! Always execute strictly in separated stages via `cli.py`: **Stage 1** (`prep-cache`: 8-thread PBR + LUT bake) → **Stage 2** (`build-prefabs`: Poly Haven LOD trees, feathered palms, posed MPFB2 humans) → **Stage 3A** (Windows Blender RTX 3050: 2.5s staggered dual-worker `light` scenes, exclusive lock `heavy` scenes, resumable + solo auto-retry) → **Stage 3B** (WSL2 GPU 0 parallel `grade-all` staged via `/tmp` to avoid 9P muxer `I/O error`) → **Stage 4** (6-core CPU Pro Spring HUD composite piped into GPU 0 NVENC via `/tmp` + `qa_master` contact sheet + `DECODE_ERRORS=0` verification).
- **Fast QA Before Full Render**: Always run `cli.py qa --blueprint <bp> --workers 2` + visually inspect cinema-graded QA grids via `read_file` BEFORE running full animation renders. Full guide: `.agents/skills/procedural-3d-explainer/SKILL.md` & `/workspace/_shared_skills/procedural-3d-explainer/SKILL.md`.


