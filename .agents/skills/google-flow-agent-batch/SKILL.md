---
name: google-flow-agent-batch
description: >-
  Use this skill when producing multi-part scenes inside Google Flow (`flow.google.com`)
  using the built-in Google Flow Agent side panel for fast batch start-frame image generation,
  credit-gated chunked batch video generation, 2-tier `@CH00`/`@CH01..N` & `@LOC01..N`
  character/location consistency, `sXX_master_ref01` continuity chains, `_AR`/`_BR`/`_MG`
  shot grammar, Safe Area Grid QC, dynamic per-scene BGM/SFX, and Flow Agent error recovery.
---

# Google Flow Universal Production, Master Continuity v4 & Zero-Drift QA

## When to Use
- Training ANY new creator's 3 Google Flow chats (`FLOW_PROMPT`, `FLOW_ANALYZE`, `FLOW_VIDEO`) or generating multi-part long-form (`16:9`, 10–14 min) or vertical episodic/short-form (`9:16`) videos inside Google Flow (`flow.google.com`) in **ANY visual style** (2D Cartoon, 3D Pixar/CGI, Photorealistic Cinematic, Anime, Claymation, Horror/Mythology, Documentary, or Original IP).
- Preventing character/height/wardrobe/room drift, tight framing crops, sparse backgrounds, repetitive audio, slow 1-by-1 generation, safety-filter prompt blocks, mid-video CTAs, or audio clipping.
- Always pair with `.agents/skills/master-continuity-production/SKILL.md` for full 2-Tier `CH00`/`CH01..N` + `LOC01..N` + `MASTER_REF01` + `studio-qc-grid` + `studio-srt-gen` + `studio-audio-fetch` details.

## 1. Scalable Per-Video Folder Structure (`./google_flow/` — 30+ Videos/Month) & 4-Stage Human-in-the-Loop Pipeline
Isolate every Google Flow video inside **`./google_flow/<YYYY-MM>_<video_slug>/`** (reusable multi-episode cast portraits, 5-angle reference sheets, empty location plates, Safe Area Grid templates, and SFX cache live in `./google_flow/_shared_assets/`; NEVER mix into Motion Studio `./output/`):
- **Stage 1 (`0` cr)**: `script.md` (full Instant-`0:00` script organized **Dedicated Viral Hook → Scene 01..N Part-by-Part** with explicit **`_AR` / `_BR` / `_MG`** shot tags), `bible.json` (locking ONE Global Visual Style String + cast heights/wardrobes + locations), `production_manifest.json` (live UI tracker pre-populated for all scenes/parts + hook beats).
- **Stage 2 (Parallel FREE `Nano Banana 3` Images + Permanent QA — NEVER DELETE!)**:
  - **2A Master Cast & Locations (`0` video cr):** Lock `CH01..N` full-body portraits → `CH00_Master_Character_Reference_Sheet.png` (`100–180cm` height scale lineup!) + `CH01..N_Character_Reference_Sheet.png` (5-angle turnarounds + 3 expressions + key props!) → `LOC01..N` character-free empty set plates (copy into `_shared_assets/` so Episode 2+ reuses them for `0` extra credits!).
  - **2B Scene Anchor & Shot Start Frames (`0` video cr):** Lock `ingredients/sXX_master_ref01.png` establishing anchor per scene FIRST, then batch `_AR`/`_BR`/`_MG` start frames anchored to `@CH##` + `@LOC##` + `@sXX_master_ref01` + previous approved shot! Quarantine any rejected OTS/framing takes into `qa/rejected/`.
  - **2C Mandatory Safe Area Grid QC:** Run `studio-qc-grid check ingredients/ --out qa/qa_grid_safe_area.jpg --aspect auto` and inspect via `read_file` alongside `qa/qa_characters_env.jpg` & `qa/qa_sXX_starts.jpg`!
- **Stage 3 (Mandatory Human-in-the-Loop QA Review Checkpoint)**: STOP after Stage 2 images + Grid QC sheets are saved in `ingredients/` and `qa/` and wait for explicit creator approval BEFORE spending ANY paid video credits!
- **Stage 4 (Dual-Tab `1080p` Parallel Video Batching + Dynamic Audio + Cut-to-Cut SRT + Broadcast Master)**: `clips/` (`1:1` paired `.mp4` matching each `.png` base name), `audio/` (ElevenLabs narrator + dynamic per-scene BGM & bespoke SFX via `studio-audio-fetch`!), `srt/` (`studio-srt-gen` single-line cut-to-cut Roman Hinglish `.srt`), `build/` (temp scene checkpoints), `scripts/`, and **`final/`** (ONLY folder auto-uploaded as the final master `.mp4` to Google Drive!). Keeping `ingredients/`, `qa/`, `clips/`, `audio/`, and `srt/` permanently enables **0-Flow-credit rebrands & audio remasters**!

## 2. Permanent Instant-`0:00` High-Retention Broadcast Structure (HARD BAN on 4s Static Disclaimer Walls!)
1. **Zone 1 (`0:00–0:16` — Instant Frame-1 Dedicated Viral Hook `hook_p01`–`hook_p02` + Slim `0:00–0:03` Bottom Ticker ONLY!):**
   - Open IMMEDIATELY on Frame 1 (`t = 0.00s`) with `1–2` standalone 8s Viral Hook clips anchored to `@CH##`/`@LOC##` — NEVER put a static 4-second Disclaimer wall at `0:00`, and NEVER alter main scene clips (`s01_p01`–`sNN_pMM`)! Show only a slim non-blocking translucent bottom ticker (`0:00–0:03`) while placing the full disclaimer in the YouTube Description.
2. **Zone 2 (`0:16 onward` — Untouched Full Story `Scene 01..N` + `3.2s` Branded Closing End-Card):**
   - Hybrid Audio (preserve native Flow `_AR` dialogue lip-sync & Foley OR use `100%` ElevenLabs `1.0x` Pure Devanagari Narrator + **`studio-pause-cut`** per project brief), **dynamic per-scene mood BGM + bespoke scene SFX via `studio-audio-fetch`** (NEVER repeat one constant track across videos; NEVER synthesize harsh numpy `np.sin()` beeps!), crisp `_MG` HyperFrames/GSAP motion-graphic overlays & velocity-matched LEFT whip cuts, subtle optional film-grain/light-leak VFX, Closing Moral & Channel Subscribe CTA **STRICTLY ONLY on `Scene N — Part N.last`** (ZERO mid-video CTAs!) + clean `3.2s` Branded Closing End-Card.
3. **Zone 3 (Optional Safe `2–4` Linked `9:16` Discovery Shorts Funnel in `shorts/short_XX/`):**
   - Curate at most `2–4` hero Shorts using the exact same unified visual palette & single-line cut-to-cut Hinglish pill subtitles (`studio-srt-gen --ass-out`), linked via YouTube Studio **`Related Video`**.

## 3. Phase 1 — Canonical `@` Assets & Batch Start Frames (`0` Credits — `Nano Banana 3` LOCKED!)
1. Name canonical reference sheets cleanly inside the Flow project library: `@CH00_lineup`, `@CH01_<name>`, `@LOC01_<place>`, `@sXX_master_ref01`, `@hook_p01_start`, `@sXX_pYY_AR|BR|MG`.
2. Toggle **`Flow agent` ON** → **`Use side panel` / `Expand`**. Lock: **`Image` | `Nano Banana 3` | `16:9` (or `9:16`) | `x1`**. (NEVER use `Nano Banana 2.1`!)
3. Pull camera back to medium-wide safe-area framing by default (`9:16`: essential foreground inside `X=216..864, Y=300..1200`, clear top-right logo & bottom subtitle band; `16:9`: 10% action-safe margins).
4. Send ONE structured **Scene Image Batch Brief** repeating the project's locked Global Visual Style String, `@CH##` + `@LOC##` + `@sXX_master_ref01` tags, explicit character micro-trait locks, and **Policy-Safe Descriptive Prompt Hygiene**.
5. **Chunking Rule**: On `"Something went wrong"` for a 6-image batch, NEVER spam Retry — split into 2 waves of 3 (`Parts X.1–X.3`, then `Parts X.4–X.6`).
6. Download via `POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/collect-images-batch` (`0` cr) into `ingredients/`, run **`studio-qc-grid check`** + build permanent QA sheets in `qa/`, and inspect via `read_file` against the **7-Point Character, Safe-Area, Word-by-Word & Rich World Density Checklist**. Fix any drift while FREE, quarantine failed takes in `qa/rejected/`, and **STOP at Stage 3 for explicit user review**.

## 4. Phase 2 — Dual-Tab Parallel Flow Agent Side-Panel Video Batching (12 Clips / 2 Scenes Simultaneously, `1080p` HD LOCKED!)
1. **Hard Credit & Settings Gate**: Always call `GET $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/health` and **`POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/preflight-batch`** (`{count}`) BEFORE triggering any wave. Lock **`Video` | exact locked model (`Veo 3.1 - Lite` / `Veo 3.1 - Fast` / `Omni 1.1` / `Omni 1.2`) | `16:9` (or `9:16`) | `8 sec` | `x1`** (NEVER `x2`/`x4`) and **ALWAYS download `1080p` HD** (`1920x1080` / `1080x1920`, verified via `ffprobe` — re-download any `720p` clip for `0` extra credits!).
2. **Dual-Tab 12-Clip Parallel Workflow (`Tab 1` + `new_page` → `Tab 2`)**:
   - Open TWO Flow tabs on the same project with **`Flow agent` ON → `Use side panel`** on BOTH tabs.
   - Dispatch **Tab 1 (`Scene N` — 6 clips)** and **IMMEDIATELY dispatch Tab 2 (`Scene N+1` — 6 clips)** without waiting for Tab 1 (4-slot sliding window across Google GPUs!).
   - **MANDATORY In-Flow Video Asset Renaming (`sXX_pYY` / `hook_pYY` / `EP##_SC##_SH##_AR`)**: Instruct Flow Agent inside EVERY batch brief to immediately rename every generated video clip inside the Flow library to match its exact start-frame ID before downloading so `evaluate_script` downloads map 1:1 with zero order mix-ups!
   - **Zero Idle GPU Time**: While both tabs render (~3–4 min), overlap ElevenLabs `[NARRATOR]` TTS (`studio-pause-cut`), dynamic per-scene BGM/SFX (`studio-audio-fetch`), FFmpeg jump-cut checks, 8-frame dense QA sheets, and cached 1080p30 scene checkpoints (`build/scene_XX_assembled.mp4`) for the previous wave.
   - **Instant Fallback**: On `"Something went wrong"` ONCE on a 6-clip tab batch, NEVER spam Retry — split ONLY that tab into 3+3 inside Flow Agent while keeping the other tab running; only toggle Flow Agent OFF (`x1` locked) if 3-clip waves fail twice.
3. **Anti-Drift Continuity & Single-Take Lock**:
   - Map every 8s clip into **3 timed visual micro-beats (`0–2.5s`, `2.5–5.5s`, `5.5–8.0s`)** literally showing spoken props/actions on-screen.
   - Enforce **`Single continuous unbroken 8-second camera take, ZERO mid-clip camera cuts, ZERO fades, ZERO teleporting, ZERO morphing, max 1 primary physical action + 1 gradual camera move`**.
   - **Max 1 Consecutive Last-Frame Bridge Hop**: Re-anchor every 2nd part & every angle shift from verified `@sXX_pYY` + `@CH##` + `@sXX_master_ref01`.

## 5. Mandatory 8-Frame Glitch QA, Cut-to-Cut SRT, Broadcast Mastering (`-16` to `-14 LUFS`) & YPP Audit
1. **Automated Jump-Cut / Glitch Check**: `ffmpeg -i clips/<id>.mp4 -vf "select='gt(scene,0.35)',showinfo" -f null -` — ANY mid-clip spike (`0.3s < t < 7.6s`, score `> 0.35`) = AUTO RETAKE!
2. **8-Frame Dense Visual Contact Sheet (`0.5s..7.5s`)**: Saved permanently in `qa/qa_sXX_videos.jpg` & `qa/qa_viral_hook_videos.jpg`, verifying facial identity, height ratios, 5-angle consistency, left/right accessories, full-body wardrobe, speaker lip-sync, word-by-word visual match, and zero mid-clip glitches.
3. **Single-Line Cut-to-Cut Hinglish Subtitles**: Run `studio-srt-gen` to save `srt/<Slug>_Hinglish_Single_Line_CutToCut.srt` (1 line `<= 30` chars, `₹` Indian commas, `0` gaps/overlaps); burn in clean translucent pill `.ass` on `9:16` Shorts/Episodes by default, keep `16:9` clean + `.srt` uploadable unless requested.
4. **Pre-Export Audits & Broadcast Verification**: Verify **Zero Mid-Video CTA Audit (`Scenes 01..N-1` = PASS)** and **Zero Legacy/Foreign Brand Audit (`PASS`)**. Export single-pass `1920x1080` (or `1080x1920`) `30 fps` `yuv420p` H.264 (`-crf 21`, Lanczos) + AAC `192k` `+faststart` into `final/`; verify **`-16` to `-14 LUFS`** integrated loudness, **`<= -1.0 dB`** peak, **`0` clipped samples**, **`0` decode errors**, **A/V sync delta `<= 0.10s`**, and permanent 12-frame Master QA sheet in `qa/`.
5. **YouTube Thumbnails ONLY (`Nano Banana Pro` LOCKED)**: Keep **`Nano Banana 3`** locked for Stage 2 images, and use **`Nano Banana Pro`** (`Image | Nano Banana Pro | 16:9 | x1`) **EXCLUSIVELY for High-CTR YouTube Thumbnails** anchored to `@CH##` & `@LOC##`, saving `1920x1080` JPG (`<= 1.8 MB`) in `final/*Thumbnail*.jpg`, updating `production_manifest.json` (`custom_thumbnail` + `image_model: "NANO_BANANA_PRO"`), archiving `qa/qa_thumbnail_preview.jpg`, and switching Flow back to `Nano Banana 3` immediately after. Upload via `$SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail` (`0` cr).
