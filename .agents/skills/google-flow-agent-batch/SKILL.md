---
name: google-flow-agent-batch
description: >-
  Use this skill when producing multi-part scenes inside Google Flow (`flow.google.com`)
  using the built-in Google Flow Agent side panel for fast batch start-frame image generation,
  credit-gated chunked batch video generation, `@asset` character consistency (preventing
  mustache, hair, wardrobe, and shoulder-accessory drift), and Flow Agent error recovery.
---

# Google Flow Agent Batch Production & Zero-Drift QA

## When to Use
- Generating multi-part scenes (e.g., 6 x 8-second parts per scene) in Google Flow (`16:9` stories or `9:16` reels) where speed and strict character consistency are critical.
- Fixing recurring character drift (disappearing mustache, morphing hair, flipped gamcha/accessories, outfit swaps, or speaker lip-sync swaps).
- Training or re-anchoring `FLOW_PROMPT`, `FLOW_ANALYZE`, and `FLOW_VIDEO` sessions on Google Flow Agent workflows.

## 1. Canonical Project Asset Naming (`@` Reference Lock)
Before generating any scene batch inside a Google Flow project, ensure all master reference sheets are uploaded/present in the project library and cleanly named (ask Flow Agent to rename if needed) so `@` tagging works unambiguously:
- Characters: `@char_<name>` (e.g., `@char_raghu`, `@char_meera`, `@char_seth_lalchand`, `@char_montu`)
- Environments: `@env_<location>` (e.g., `@env_magic_mango_jungle`, `@env_raghu_farm_hut`, `@env_seth_haveli_chaupal`)
- Scene Start Frames: `@sXX_pYY_start` (e.g., `@s03_p01_start` .. `@s03_p06_start`)

## 2. Phase 1 — Batch ALL Scene Start Frames AT ONCE (`0` Credits)
1. Toggle **`Flow agent` ON** in the bottom prompt bar and click **`Use side panel` / `Expand`**.
2. Verify settings: **`Image`**, target aspect ratio (**`16:9`** for Brainora long stories), **`x1`** outputs.
3. Send ONE structured **Scene Image Batch Brief** containing:
   - The locked global 2D/cinematic art style verbatim.
   - Explicit `@char_*` and `@env_*` tags for the scene.
   - Explicit **Micro-Trait Locks** for every visible character (mustache shape/thickness, hair style, left/right shoulder accessory side, bindi/tilak, exact garment colors).
   - Ordered shot list for all scene parts (`Part X.1` through `Part X.6`) with varied cinematic camera angles (`Wide Establishing`, `Medium Two-Shot`, `Over-The-Shoulder`, `Side Tracking`, `Low-Angle`, `Close-Up`).
4. **Chunking Rule**: If Flow Agent shows `"Something went wrong"` on a 6-image batch, DO NOT spam Retry — immediately split into **2 waves of 3 images** (`Parts X.1–X.3`, then `Parts X.4–X.6`), or toggle Flow Agent OFF and queue 3 parallel direct `Image` (`x1`) calls attaching the canonical sheets.
5. Download every start frame via `POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/collect-image` (`0` cr) into `./_flow_ingredients/sXX_pYY_start.jpg`.
6. **Mandatory Pre-Video Contact-Sheet QA (`0` cr)**: Stitch all 6 start frames into `./<slug>/build/qa_sXX_starts.jpg` and inspect via `read_file` against the **5-Point Character Invariant Checklist** (Section 4). Regenerate any drifted start frame for FREE before animating.

## 3. Phase 2 — Credit-Gated Batch Video Generation (2 Parallel Waves of 3 Clips)
1. **Hard Credit & Settings Gate (NON-NEGOTIABLE)**:
   - Call `GET $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/health` and confirm `remainingCredits >= batchCount * creditsPerScene` (unless Admin unlimited).
   - Call `POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/preflight-scene` BEFORE starting the wave.
   - Confirm Flow settings are strictly locked: **Model = exact locked model** (`Veo 3.1 - Lite` / `Omni 1.1` / `Omni 1.2`), **Aspect = `16:9` (or `9:16`)**, **Outputs = `x1`** (NEVER `x2`/`x4`), **Resolution = `720p`**, **Length = `8 sec`**.
2. **2-Wave Parallel Execution (3–4x Faster, Zero Timeout Loops)**:
   - Update `production_manifest.json` marking the wave's 3 parts as `"status": "in_progress", "active_stage": "flow_video"`.
   - **Wave A (`Parts X.1–X.3` simultaneously)** via Flow Agent Side Panel (explicitly instructing `x1`, locked model, `16:9`, `720p`, referencing each verified `@sXX_pYY_start` + `@char_*` anchor and using the Layered Prompt Formula: *Camera -> Subject + Verbatim Facial/Mustache/Outfit Lock -> Action -> Environment -> Audio/Dialogue*).
   - Wait for Wave A to finish, then immediately fire **Wave B (`Parts X.4–X.6` simultaneously)**.
   - **Instant Fallback on Error**: If Flow Agent shows `"Something went wrong"` ONCE during video queueing, do NOT repeatedly click Retry (avoids ghost credit burn). Close/reopen side panel once; if it errors again, toggle **`Flow agent` OFF** and submit the 3 clips in parallel directly in Flow's `Frames` / `Ingredients` composer (`x1` locked).
3. **Anti-Drift Continuity Rule (Max 1 Last-Frame Hop)**:
   - NEVER chain more than **1 consecutive** `LAST_FRAME_CONTINUITY_BRIDGE` hop from a generated video.
   - Every 2nd part (and ALL camera angle changes / wide shots) MUST start fresh from a verified Phase-1 `@sXX_pYY_start` image anchored directly to `@char_*` + `@env_*` (optionally using `Start = @sXX_pYY_start` + `End = @sXX_p(Y+1)_start` in `Frames` mode for ultra-smooth continuous bridges).
4. **Sequential Exact Download & Billing Collection**:
   - Because `flowProxy.js` tracks downloads one file at a time, click **Download (`720p Original size`)** on Part `X.1` -> wait -> `POST /api/flow/collect-scene {sceneIndex, targetPath: "flow_scenes/sXX_p01.mp4"}` -> repeat cleanly for `X.2`, `X.3`, etc. Never bulk-download 6 files simultaneously before calling `collect-scene`.

## 4. Mandatory 5-Point Character Invariant QA Checklist
Extract 4 frames (`0.5s`, `2.5s`, `5.0s`, `7.5s`) of EVERY generated video clip into a contact sheet and inspect with `read_file`. Reject and retake any clip failing ANY point:
1. **Facial Hair / Marks Lock**: Mustache (shape, thickness, dark ink contrast — NEVER disappearing or clean-shaven), eyebrows, forehead bindi/tilak present in all 4 frames.
2. **Hair & Headgear Lock**: Exact hairstyle/length/neatness (no sudden curly/fluffy drift) and exact turban/braid/gajra presence.
3. **Left/Right Accessory Lock**: Shoulder cloths/gamcha/bags/canes stay on the exact anatomical side defined in the Bible (never mirrored left/right).
4. **Full-Body Wardrobe & Proportions**: Exact garment colors, sleeve roll, footwear, and relative character heights unchanged.
5. **Speaker Lip-Sync Isolation**: On `[DIALOGUE: <Name>]` clips, ONLY the named speaker's mouth animates while listeners keep closed mouths; on `[NARRATOR]` clips, ZERO speaking voice from Flow (closed/natural expressive acting + ambience/foley only).

## 5. Validation & Live Chat Training
- After updating `FLOW_AGENTS.md` or `PromptSafetyService.java`, verify zero active non-zombie `agy` processes inside `social-studio-worker` (`ps -eo pid,stat,args | awk '$2 !~ /Z/ && /agy/ && !/awk/'`).
- Re-train the target workspace's `flow-prompt-*`, `flow-analyze-*`, and `flow-video-*` CLI sessions so all 3 linked Flow chats confirm `FLOW_PROMPT_READY`, `FLOW_ANALYZE_READY`, and `FLOW_VIDEO_READY`.
