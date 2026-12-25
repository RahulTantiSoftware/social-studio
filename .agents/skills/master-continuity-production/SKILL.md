---
name: master-continuity-production
description: >-
  Studio-grade Master Continuity & Organized Production System (v4) for ALL Social Studio
  Google Flow & Motion Studio videos: 2-tier character portraits + CH00 height-scale lineup +
  5-angle turnarounds, character-free LOC01..N location plates, per-scene MASTER_REF01 anchor
  chains, _AR/_BR/_MG 3-shot cinema grammar, studio-qc-grid Safe Area QC, studio-srt-gen
  single-line cut-to-cut Roman Hinglish subtitles, and dynamic per-video/per-scene BGM & SFX.
---

# Master Continuity & Studio-Grade Production System (v4)

Use this standard on EVERY multi-scene narrative, educational series, documentary, or character-driven video in Social Studio (both Google Flow and Motion Studio, `9:16` vertical and `16:9` horizontal).

## 1. 2-Tier Character Consistency Lock (`01_Character_Portraits` → `02_Character_Reference_Sheets`)
Never jump straight to scene shots from a single loose prompt. Lock recurring cast in **2 tiers** (saved in `ingredients/` AND copied to `_shared_assets/` for multi-episode series reuse at `0` extra credits!):
1. **Tier 1 — Individual Full-Body Studio Portraits (`CH01_<Name>.png` .. `CH0N_<Name>.png`):**
   - Clean head-to-toe studio portrait on neutral backdrop locking exact face identity, age, skin tone, hairstyle, facial hair/glasses, left/right accessories (watch/bag side), outfit, and footwear.
2. **Tier 2 — Master Cast Lineup + 5-Angle Turnarounds (`02_Character_Reference_Sheets/`):**
   - **`CH00_Master_Character_Reference_Sheet.png`**: ALL main characters standing side-by-side against an exact **Height Ruler (`100–180 cm`)**, relative proportion scale, series costume color palette swatches, and headshot insets (guarantees height & age ratios NEVER drift!).
   - **`CH01..CH0N_<Name>_Character_Reference_Sheet.png`**: Anchored to Tier 1 portrait, showing:
     - **5-Angle Turnaround**: `Front View | 3/4 View (Left) | Side View (Left) | 3/4 View (Back) | Back View` (eliminates OTS & reverse-angle face/wardrobe drift!)
     - **3 Reference Expressions** (e.g., Happy/Confident, Thinking/Curious, Concerned/Determined)
     - **Key Props Strip** (laptop, phone, notebook, watch, bag, tools) + **Color Palette Swatches**

## 2. Character-Free Empty Location Reference Plates (`03_Location_References/LOC01..LOC0N`)
- Generate ONE clean, **character-free** empty set plate for every recurring room/street/location (`LOC01_<Place>_Day.png`, `LOC02_<Place>_Night.png`, etc.) BEFORE generating scene shots.
- Anchor EVERY shot in that location to `@LOC##` so furniture, wall art, windows, lighting, and room geometry remain 100% identical across cuts and episodes.

## 3. Scene Continuity Anchor Chain (`sXX_master_ref01.png`) + `qa/rejected/` Quarantine
- Before batching individual shots for any scene (`Scene 01..N`), generate and verify ONE establishing anchor image **`ingredients/sXX_master_ref01.png`** locking exact character seating positions, wardrobe, lighting direction, and tabletop props.
- Every shot inside that scene (`SH01..SH0N`, OTS, close-up, phone screen) MUST reference: **`@CH##` + `@LOC##` + `@sXX_master_ref01` (or the immediately preceding approved shot!)** so camera axis, lighting, and wardrobe NEVER break across cuts.
- Quarantine any failed OTS/framing attempt inside **`qa/rejected/`** — never leave rejected frames mixed inside `ingredients/`.

## 4. 3-Shot-Type Hybrid Cinema Grammar (`_AR` / `_BR` / `_MG`) & 1:1 PNG↔MP4 Pairing
Tag EVERY shot explicitly across `script.md`, `production_manifest.json`, `ingredients/`, and `clips/` with matching base filenames between `.png` start-frame and `.mp4` clip:
- **`_AR` (A-Roll — Dialogue Shot):** Speaking character facing camera or co-actor; natural facial expressions & hand gestures; mouth 100% unobstructed for lip-sync; medium-wide framing with generous headroom; zero cluttered text overlays.
- **`_BR` (B-Roll — Action / OTS / Device Shot):** Characters DOING the described action (OTS phone screen, writing in notebook, walking, street action, reaction close-up — never idle talking heads!).
- **`_MG` (Motion Graphic — Visual Explainer / Calculation / Tracker):** Clean, bold, mobile-readable graphic card (strictly English or Roman-script Hinglish — **ZERO Devanagari text in AI images** to prevent garbling!), exact verified figures (`₹500`, `₹1,00,000`), animated smoothly via HyperFrames + GSAP or Flow!

## 5. Master Safe Area Framing & Automated Post-Gen Grid QC (`studio-qc-grid`)
- Pull the camera back to **medium-wide** by default — NEVER tightly crop heads, hands, phones, or graphics against frame edges!
- **`9:16` (`1080×1920`) Strict Safe Boundaries:**
  - Outer Safe Area: `X = 152..928`, `Y = 256..1360` (Conservative Foreground Lock: `X = 216..864`, `Y = 300..1200`).
  - Top-Right Logo Reserve: `X = 762..928, Y = 90..256` (keep clear!).
  - Single-Line Subtitle Reserve Band: `Y = 1360..1464` (keep clear!).
- **`16:9` (`1920×1080`) Safe Boundaries:** `10%` side/top action-safe margins, bottom `14%` subtitle safe band, bottom-right YouTube duration pill clear.
- **Mandatory Non-Destructive Grid QC:** Before spending paid video credits, run:
  ```bash
  studio-qc-grid check ingredients/ --out qa/qa_grid_safe_area.jpg --aspect auto
  ```
  Inspect `qa/qa_grid_safe_area.jpg` via `read_file` to confirm ZERO foreground elements spill into margins, logo zone, or subtitle band. NEVER bake visible grid lines, watermarks, or embedded subtitles into `ingredients/` production images!

## 6. Dynamic Per-Video & Per-Scene Audio (`studio-audio-fetch` — NEVER Constant Repetitive BGM/SFX!)
Every video MUST feel sonically fresh and emotionally tailored to its specific story & scenes:
- **Per-Scene Mood-Matched BGM (NO Constant 1-Track Loops!):** Fetch fresh copyright-safe CC0 instrumental tracks per emotional beat (`curiosity`, `hopeful`, `motivational`, `playful`, `tension`, `emotional`, `epic`, `mystery`) via:
  ```bash
  studio-audio-fetch bgm --mood "<scene emotion & style>" --out audio/bgm/sc01_mood.mp3
  ```
  (`studio-audio-fetch` automatically rotates away from recently used tracks so consecutive videos never sound identical!)
- **Dynamic Scene-Specific SFX (Beyond Basic Motion Foley):** Combine base `SFX_FOLEY_V2` motion hits with bespoke scene-matched SFX fetched/generated per video via:
  ```bash
  studio-audio-fetch sfx "<exact scene action sound>" --out audio/sfx/sc01_action.mp3 --duration 2.0
  ```
  (Uses ElevenLabs Sound Generation via `$SOCIAL_STUDIO_TTS_PROXY_URL/v1/sound-generation` with automatic disk caching + CC0 Openverse fallback — zero raw API keys, 100% copyright-safe!)
- **Broadcast Audio Lock:** Combine with **`studio-pause-cut`** (zero dead pauses on voiceover), real subtle transition VFX (`film grain` / `light leak` when stylistically appropriate), and master to **`-16` to `-14 LUFS`, peak `<= -1.0 dB`, `0` clipped samples**.

## 7. Single-Line Cut-to-Cut Roman Hinglish Subtitles (`studio-srt-gen`)
Generate a validated UTF-8 Premiere/YouTube-ready `.srt` saved in **`srt/<Video_Slug>_Hinglish_Single_Line_CutToCut.srt`** (auto-synced to Google Drive `05_Script_&_Bible/`) using:
```bash
studio-srt-gen --timings audio/timings.json --out srt/<Slug>_Hinglish_Single_Line_CutToCut.srt --ass-out build/subs.ass --aspect 9:16
```
- **Strictly 1 line per block** (`22–28` chars preferred, hard cap `<= 30` chars, never break words).
- **Roman Hinglish** (exact spoken dialogue, Indian Rupee formatting `₹500`, `₹1,00,000`, `20%`).
- **Cut-to-Cut Zero Gaps:** `Caption A end == Caption B start` during continuous speech, `0` overlaps.
- **Delivery Default:** On **`9:16` Shorts/Episodes**, burn in the sleek single-line translucent dark-pill `.ass` inside the Subtitle Reserve Band (`Y=1360..1464`) unless user requests clean/no-subs; on **`16:9` YouTube Long-Form**, deliver clean video + uploadable `.srt` (unless user requests burned-in subtitles).

## 8. NVIDIA GPU 0 (`h264_nvenc`) Hardware Video Editing Lock
- `social-studio-worker` exposes **GPU 0 (`NVIDIA GeForce RTX 3050 6GB`)** directly to FFmpeg!
- ALWAYS use **`-c:v h264_nvenc -gpu 0 -preset p5 -rc vbr -cq 21 -b:v 0 -pix_fmt yuv420p -movflags +faststart`** for ALL FFmpeg scene assembly, scaling, subtitle burn-in, VFX compositing, and final mastering (5–10× faster than CPU `libx264`!). Fall back to `-c:v libx264 -crf 21` ONLY if `h264_nvenc` fails.
