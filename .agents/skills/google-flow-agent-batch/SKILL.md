---
name: google-flow-agent-batch
description: >-
  Use this skill when producing multi-part scenes inside Google Flow (`flow.google.com`)
  using the built-in Google Flow Agent side panel for fast batch start-frame image generation,
  credit-gated chunked batch video generation, `@asset` character consistency (preventing
  mustache, hair, wardrobe, and shoulder-accessory drift), and Flow Agent error recovery.
---

# Google Flow Universal Production, 3-Zone Broadcast & Zero-Drift QA

## When to Use
- Training ANY new creator's 3 Google Flow chats (`FLOW_PROMPT`, `FLOW_ANALYZE`, `FLOW_VIDEO`) or generating multi-part long-form (`16:9`, 8–15 min) or short-form (`9:16`) videos inside Google Flow (`flow.google.com`) in **ANY visual style** (2D Cartoon, 3D Pixar/CGI, Photorealistic Cinematic, Anime, Claymation, Horror/Mythology, Documentary, or Original IP).
- Preventing character/wardrobe/scene drift, sparse backgrounds, slow 1-by-1 generation, safety-filter prompt blocks, mid-video CTAs, or audio clipping.

## 1. Scalable Per-Video Folder Structure (`./google_flow/` — 30+ Videos/Month) & 4-Stage Human-in-the-Loop Pipeline
Isolate every Google Flow video inside its own dedicated dated folder **`./google_flow/<YYYY-MM>_<video_slug>/`** (reusable channel BGM/cast sheets in `./google_flow/_shared_assets/`; NEVER mix into Motion Studio `./output/`):
- **Stage 1 (`0` cr)**: `script.md` (full 3-Zone script organized **Opening Disclaimer → Dedicated Viral Hook → Scene 01..N Part-by-Part**), `bible.json` (locking ONE Global Visual Style String for 2D/3D/Realistic/Anime/Original + canonical characters & environments), `production_manifest.json` (live UI tracker pre-populated for all scenes/parts + hook beats).
- **Stage 2 (Parallel FREE `Nano Banana 2.1` Images + Permanent QA — NEVER DELETE!)**: `ingredients/` (`char_*.jpg`, `env_*.jpg`, `hook_p01_start.jpg`..`hook_p02_start.jpg`, `sXX_pYY_start.jpg` — kept permanently!) and **`qa/`** (`qa_characters_env.jpg`, `qa_viral_hook_starts.jpg`, `qa_sXX_starts.jpg`, `qa_viral_hook_videos.jpg`, `qa_sXX_videos.jpg`, + JSON QA reports — kept permanently, NEVER deleted!).
- **Stage 3 (Mandatory Human-in-the-Loop QA Review Checkpoint)**: STOP after Stage 2 images + QA are saved in `ingredients/` and `qa/` and wait for explicit creator approval BEFORE spending ANY paid video credits!
- **Stage 4 (Dual-Tab Parallel Video Batching + Broadcast Master)**: `clips/` (`hook_p01..02.mp4` + `s01_p01..sNN_pMM.mp4`), `audio/` (ElevenLabs narrator MP3s + custom BGM/SFX), `build/` (temp scene checkpoints), `scripts/`, and **`final/`** (ONLY folder auto-uploaded to Google Drive!). Keeping `ingredients/`, `qa/`, `clips/`, and `audio/` permanently enables **0-Flow-credit rebrands & audio remasters**!

## 2. Permanent 3-Zone Broadcast Structure (Proven High-Retention Formula)
1. **Zone 1 (`0:00–0:04` — Policy-Safe Opening Disclaimer):** Broadcast-quality English-only disclaimer card branded strictly to the creator's channel (fictional/entertainment or educational notice compliant with YouTube Community Guidelines) + story-related BGM + atmospheric SFX.
2. **Zone 2 (`0:04–0:20` — Dedicated Viral Hook, 1–2 SEPARATE NEW CLIPS `hook_p01`–`hook_p02` — STRICTLY ZERO NARRATOR!):** Standalone cold-open hook clips anchored to `@char_*`/`@env_*` placed between the Disclaimer and `Scene 01` (**never altering main scene clips!**), driven 100% by **native character voices + high-energy viral BGM + expressive VFX + punchy SFX** — **ZERO narrator voiceover!**
3. **Zone 3 (`0:20 onward` — Untouched Full Story `Scene 01..N` + `3.2s` Branded Closing End-Card):** Hybrid Audio (all native Flow `[DIALOGUE]` clips & Foley preserved AS-IS + ElevenLabs `[NARRATOR]` at `1.0x` natural speed over ducked ambience `-12` to `-16 dB` + pure `[VISUAL_CINEMATIC]` BGM/VFX/SFX breathing beats + custom ducked BGM `-22` to `-25 dB`), with Closing Moral & Channel Subscribe CTA **STRICTLY ONLY on `Scene N — Part N.last`** (ZERO mid-video CTAs!) + clean `3.2s` Branded Closing End-Card.

## 3. Phase 1 — Canonical `@` Assets & Batch Start Frames (`0` Credits — `Nano Banana 2.1` LOCKED!)
1. Name canonical reference sheets cleanly inside the Flow project library: `@char_<name>`, `@env_<location>`, `@hook_p01_start`..`@hook_p02_start`, `@sXX_pYY_start`.
2. Toggle **`Flow agent` ON** → **`Use side panel` / `Expand`**. Lock: **`Image` | `Nano Banana 2.1` | `16:9` (or `9:16`) | `x1`**.
3. Send ONE structured **Scene Image Batch Brief** repeating the project's locked Global Visual Style String (2D, 3D, Realistic, Anime, etc.), `@char_*` + `@env_*` tags, explicit character micro-trait locks, and **Policy-Safe Descriptive Prompt Hygiene** (clean descriptive wording avoiding automated safety filters without changing spoken script dialogue).
4. **Chunking Rule**: On `"Something went wrong"` for a 6-image batch, NEVER spam Retry — split into 2 waves of 3 (`Parts X.1–X.3`, then `Parts X.4–X.6`).
5. Download via `POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/collect-images-batch` (`0` cr) into `ingredients/`, build permanent QA sheets in `qa/`, and inspect via `read_file` against the **7-Point Character, Word-by-Word & Rich World Density Checklist** (1–6 character/face/outfit/prop/text checks + **7. Rich World Density**: dense crowds/background life, layered architecture, foliage/wildlife, handcrafted props, volumetric atmosphere — ZERO sparse/empty frames!). Fix any issues while FREE, rebuild permanent `qa/` sheets, and **STOP at Stage 3 for explicit user review**.

## 4. Phase 2 — Dual-Tab Parallel Flow Agent Side-Panel Video Batching (12 Clips / 2 Scenes Simultaneously)
1. **Hard Credit & Settings Gate**: Always call `GET $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/health` and **`POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/preflight-batch`** (`{count}`) BEFORE triggering any wave. Lock **`Video` | exact locked model (`Veo 3.1 - Lite` / `Omni 1.1` / `Omni 1.2`) | `16:9` (or `9:16`) | `720p` | `8 sec` | `x1`** (NEVER `x2`/`x4`).
2. **Dual-Tab 12-Clip Parallel Workflow (`Tab 1` + `new_page` → `Tab 2`)**:
   - Open TWO Flow tabs on the same project with **`Flow agent` ON → `Use side panel`** on BOTH tabs.
   - Dispatch **Tab 1 (`Scene N` — 6 clips)** and **IMMEDIATELY dispatch Tab 2 (`Scene N+1` — 6 clips)** without waiting for Tab 1 (4-slot sliding window across Google GPUs!).
   - **MANDATORY In-Flow Video Asset Renaming (`sXX_pYY` / `hook_pYY`)**: Instruct Flow Agent inside EVERY batch brief to immediately rename every generated video clip inside the Flow library to its exact Scene & Part ID (`hook_p01`, `s01_p01`..`sNN_pMM`) before downloading so 1-shot `evaluate_script` downloads map 1:1 with zero order mix-ups!
   - **Zero Idle GPU Time**: While both tabs render (~3–4 min), overlap ElevenLabs `[NARRATOR]` TTS, FFmpeg jump-cut checks, 8-frame dense QA sheets, and cached 1080p30 scene checkpoints (`build/scene_XX_assembled.mp4`) for the previous wave.
   - **Instant Fallback**: On `"Something went wrong"` ONCE on a 6-clip tab batch, NEVER spam Retry — split ONLY that tab into 3+3 inside Flow Agent while keeping the other tab running; only toggle Flow Agent OFF (`x1` locked) if 3-clip waves fail twice.
3. **Anti-Drift Continuity & Single-Take Lock**:
   - Map every 8s clip into **3 timed visual micro-beats (`0–2.5s`, `2.5–5.5s`, `5.5–8.0s`)** literally showing spoken props/actions on-screen.
   - Enforce **`Single continuous unbroken 8-second camera take, ZERO mid-clip camera cuts, ZERO fades, ZERO teleporting, ZERO morphing, max 1 primary physical action + 1 gradual camera move`**.
   - **Max 1 Consecutive Last-Frame Bridge Hop**: Re-anchor every 2nd part & every angle shift from verified `@sXX_pYY_start` + `@char_*`.

## 5. Mandatory 8-Frame Glitch QA, Broadcast Mastering (`-16` to `-14 LUFS`) & YPP Audit
1. **Automated Jump-Cut / Glitch Check**: `ffmpeg -i clips/<id>.mp4 -vf "select='gt(scene,0.35)',showinfo" -f null -` — ANY mid-clip spike (`0.3s < t < 7.6s`, score `> 0.35`) = AUTO RETAKE!
2. **8-Frame Dense Visual Contact Sheet (`0.5s..7.5s`)**: Saved permanently in `qa/qa_sXX_videos.jpg` & `qa/qa_viral_hook_videos.jpg` (+ structured JSON QA reports), verifying facial traits/marks, hair/headgear, left/right accessories, full-body wardrobe, speaker lip-sync + word-by-word visual match, and zero mid-clip glitches.
3. **Pre-Export Audits & Broadcast Verification**: Verify **Zero Mid-Video CTA Audit (`Scenes 01..N-1` = PASS)** and **Zero Legacy/Foreign Brand Audit (`PASS`)**. Export single-pass `1920x1080` (or `1080x1920`) `30 fps` `yuv420p` H.264 (`-crf 21`, Lanczos) + AAC `192k` `+faststart` into `final/`; verify **`-16` to `-14 LUFS`** integrated loudness, **`<= -1.0 dB`** peak, **`0` clipped samples**, **`0` decode errors**, **A/V sync delta `<= 0.10s`**, and permanent 12-frame Master QA sheet in `qa/`.
4. **YouTube Delivery, High-CTR `Nano Banana Pro` Thumbnails & YPP Monetization**:
   - **YouTube Thumbnails ONLY (`Nano Banana Pro` LOCKED)**: Keep **`Nano Banana 2.1`** locked for Stage 2 character/environment/start-frame images, and use **`Nano Banana Pro`** (`Image | Nano Banana Pro | 16:9 | x1`) **EXCLUSIVELY for YouTube Thumbnails** anchored to locked `@char_*` & `@env_*` for maximum click-through rate (expressive close/medium hero faces, strong curiosity gap & contrast, clean bottom-right safe zone for YouTube timestamp, crisp 3–5 word Devanagari/English hook text when requested). Save `1920x1080` JPG (`<= 1.8 MB`) inside `final/*Thumbnail*.jpg`, update `production_manifest.json` (`custom_thumbnail` + `thumbnails[]` with `"image_model": "NANO_BANANA_PRO"` so the live Front Preview updates immediately), save desktop+mobile QA in `qa/qa_thumbnail_preview.jpg`, and switch Flow back to `Nano Banana 2.1` immediately after.
   - Deliver clean Title, Description with Chapter Timestamps (`0:00`..End, zero `<`/`>`), Hashtags, Tags, and YPP checklist (`No, not made for kids` for general/family stories, Mid-Roll Ads ON, End-Screen over `3.2s` outro card); upload custom thumbnails via `$SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail` (`0` cr).

## 6. Automatic New-User Flow Studio Provisioning & Validation
- Enabling `flowStudioEnabled = true` on any user (or calling `POST /api/admin/users/{id}/train-flow-studio`) automatically writes their universal style-agnostic `FLOW_AGENTS.md` (preserving customized `FLOW_AGENTS.md` unless `?upgradeRules=true`) and trains all 3 Flow chats (`FLOW_PROMPT_READY`, `FLOW_ANALYZE_READY`, `FLOW_VIDEO_READY`) via `workspace.provision_flow`.
- Always verify zero active non-zombie `agy` processes inside `social-studio-worker` before restarting the container.
