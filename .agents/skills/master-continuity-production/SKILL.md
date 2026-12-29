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

## 9. Fixed-8.0s Veo 3.1 Real-Camera Multi-Angle Directing & Zero-Glitch 5-Part Prompt Lock
Google Flow (**Veo 3.1**) ALWAYS generates a **fixed 8.0-second clip** (it cannot generate `< 8s` or `> 8s` in one take). Direct every single 8.0s clip like a **real human cinematographer shooting a live multi-camera film set** — NEVER robotic static AI stock or glitchy multi-scene montages:
1. **100% Image-First + Use ALL Stage-2 Images Properly (Zero Wasted Assets):** Always animate verified `Nano Banana 3` Start Frames (`@sXX_pYY_start`) in `Frames to Video` (`1080p`, `x1`). For bigger pose/prop transitions, pass BOTH verified Start + End Frame PNGs so end-of-clip drift drops near `0%`. Utilize EVERY generated `_AR`/`_BR` PNG as a Veo 3.1 start frame and EVERY `_MG` PNG as a word-synced Track-V2 overlay/cutaway base. Map Audio-First `slot_dur` cleanly to fixed 8.0s (`5.5s–8.0s` beats trim cleanly at sentence end; `> 8.0s` beats bridge smoothly via Track-V2 cutaway or max 1 last-frame hop; short `3s–4s` adjacent beats pair into 1 continuous 8.0s take so zero paid seconds are wasted).
2. **Real Multi-Camera Coverage Across Consecutive 8s Shots (Same Moment, Different Physical Camera Positions):** NEVER repeat two identical wide shots back-to-back across 8s seams. Shoot each scene like a real manual multi-camera cinema setup keeping `180°` eyeline + exact lighting direction locked:
   - `28mm f/4 Wide Master` (establishing room & blocking) → `50mm f/2.0 OTS Left` (shallow foreground bokeh past speaker's shoulder) → `85mm f/1.8 Macro Hands/Prop Insert` (optical rack focus from prop to subject) → `50mm f/2.0 OTS Right` (reverse reaction keeping 180° axis) → `35mm f/2.8 Gentle Steadicam/Handheld 2-Shot` → `_MG` Cutaway Card.
   - Hard-reset to a fresh verified Start Frame PNG on every 2nd clip (max 1 consecutive last-frame hop).
3. **Mandatory 5-Part Fixed-8.0s Veo 3.1 Real-Camera Prompt Structure:**
   - `[1. IDENTITY, SET & LENS LOCK]`: Anchor `@sXX_pYY_start` + `@CH##` + `@LOC##` + `@sXX_master_ref01`, plus real camera lens & rig (`ARRI Alexa 35mm cinema prime, 50mm f/2.0 OTS / 85mm macro / 28mm wide, consistent directional key light`).
   - `[2. FULL 8.0s 3-BEAT REAL-ACTION CHOREOGRAPHY]`: Pace **1 primary physical motion + living human micro-acting** across all 8.0 seconds (`[0.0s–2.5s]` natural opening settle from exact start frame → `[2.5s–5.5s]` ONE smooth primary gesture/prop action or gentle Steadicam glide/optical rack-focus → `[5.5s–8.0s]` living natural landing hold with subtle breathing, eye blinks, sunlit dust motes, leaf breeze — NEVER finish motion at 2s causing a freeze, and NEVER cram 15s of multi-scene cuts causing morphing!).
   - `[3. SPEAKER LIP-SYNC ISOLATION]`: For dialogue (`_AR`), explicitly state `ONLY @CH01 speaks [<voice_timbre_lock>] with synchronized lip movement: "<14–18 words>". @CH02 stays strictly silent with mouth closed and subtle listening nods.` For narrator-VO videos, keep ALL characters' lips naturally closed & calm (`ZERO random mouth-flapping`).
   - `[4. PHYSICAL CAMERA RIG & LIGHTING LOCK]`: `Single unbroken 8.0-second real camera take, subtle organic handheld/Steadicam micro-breathing or 4-inch slider push-in, real lens parallax, constant key light & shadows.`
   - `[5. HARD ANTI-GLITCH LOCK]`: `STRICTLY NO mid-clip camera cuts, NO fades, NO teleporting, NO face/hand morphing, NO extra fingers, NO outfit/color shift, NO floating/swapping props, NO artificial zoom snaps, NO static freeze frames, NO on-screen text or watermarks.`
4. **Automated 3-Gate Clip QA Before Editing:** Run `studio-multitrack-edit qa clips/ --json-out qa/clips_qa_report.json` to catch non-1080p clips, mid-clip jump-cuts (`gt(scene,0.35)`), and frozen frames (`freezedetect`) automatically!

## 10. Premiere-Style Multi-Track Word-Synced V2 Cutaway Editing (`studio-multitrack-edit`)
When a continuous 8s dialogue or narration beat needs **multiple different visuals synced to specific spoken words** (just like a human editor placing B-Roll / Motion Graphics on Track V2 ABOVE the main speaking clip in Premiere Pro / DaVinci Resolve!):
- **Track V1 + A1 (Unbroken Master Track):** Main `_AR` speaking clip(s) OR continuous `studio-pause-cut` ElevenLabs voiceover plays **100% unbroken** (with `15ms` audio `acrossfade` between consecutive V1 clips — zero clicks/audio greeching!).
- **Track V2 (Word-Synced Cutaways ABOVE V1!):** Write `build/edit_timeline.json` mapping exact spoken word timestamps (`audio/timings.json`) to V2 cutaway overlays:
  - Google Flow `_BR` B-Roll / reaction `.mp4` clips,
  - HyperFrames + GSAP or Flow `_MG` Motion Graphic cards,
  - OR **FREE `Nano Banana 3` `.png`/`.jpg` cutaways** with smooth Ken Burns zoom (`"mode": "kenburns", "zoom": 1.08`, `0` extra video credits!).
- Run ONE command to composite V1 + V2 + continuous per-scene mood BGM + word-synced SFX + single-line `.ass` subtitles + `-15 LUFS` broadcast loudness on **NVIDIA GPU 0 (`h264_nvenc`)**:
  ```bash
  studio-multitrack-edit render --edl build/edit_timeline.json --out final/<Master>.mp4
  ```

## 11. OpenArt-Grade Continuity & Finishing Locks (Audio-First, Eyeline, Color Unity & Surgical Retakes)
1. **Audio-First Timing Lock (Narrator / Hybrid Videos):** For narrator-driven videos, generate + `studio-pause-cut` ElevenLabs voiceover & `audio/timings.json` BEFORE launching paid Stage 4 video batches so every 8s clip and Track-V2 cutaway duration matches exact spoken words (zero sluggish tail padding or clipped speech!).
2. **180-Degree Eyeline & Camera Blocking Matrix:** Lock `camera_shot` (`WIDE`, `MCU`, `OTS_LEFT`, `OTS_RIGHT`, `CU_PROP`, `MG_CARD`), `camera_move` (`LOCKED`, `PUSH_IN_3PCT`, `PAN_SLOW`), and `eyeline` (`LOOK_RIGHT` vs `LOOK_LEFT`) for every shot in `production_manifest.json` BEFORE Stage 2 images — prevents 180-degree axis flips and repetitive framing!
3. **Persistent Per-Character Voice Timbre Lock (`bible.json`):** Lock a verbatim `voice_timbre_lock` (e.g., `"warm 26yo Indian female voice, crisp conversational Hinglish, calm confident pitch"`) for every speaking character in `bible.json` and repeat it verbatim in every `_AR` Flow video prompt (or assign dedicated per-character ElevenLabs Voice IDs for dubbed dialogue) so character voices never shift across clips or episodes!
4. **Unified Scene Color-Grade & Subtle Grain Pass:** Pass `"color_grade": "warm_cinema" | "neutral_clean" | "cool_editorial" | "dark_dramatic"` (and optional `"film_grain": 0.25`) in `build/edit_timeline.json` for `studio-multitrack-edit render` so multi-wave Flow clips, Ken-Burns PNGs, and `_MG` cards share identical contrast, white balance, and cinema texture on GPU 0!
5. **Surgical Single-Shot Retake (`0` Wasted Credits):** When the creator asks to fix 1 specific shot (`s02_p04`), NEVER re-run the whole scene or re-generate audio — regenerate ONLY that 1 shot (`preflight-batch {count: 1}`), keep all other `clips/`, `audio/`, and `subtitles/` untouched, update `edit_timeline.json`, and re-export the master in `<10s` on GPU 0!
6. **Zero-Glitch OpenArt Physics Lock (`ZERO_GLITCH_OPENART_PHYSICS_V5` — Eliminates Frozen Cars, Moonwalking & Morphing Props!):**
   - **Model Physics Tier:** Use **`Veo 3.1 - Fast` / `Veo 3.1 - Quality`** (or `Omni 1.2`) for photorealistic human/vehicle/drama shots — NEVER `Veo 3.1 - Lite` for complex real-world motion!
   - **Mandatory `Start + End Frame` Lock:** Attach BOTH verified `Nano Banana 3` `Start Frame` AND `End Frame` in Google Flow `Frames to Video` for every walking, turning, or vehicle-movement shot so subjects interpolate smoothly A→B instead of freezing or teleporting.
   - **Hitchcock Montage Rule (ZERO Impossible Stunts):** NEVER animate literal car-hitting-human collisions, flying debris/papers, or chaotic crowds in 1 continuous AI clip — build tense action through tight low-motion montage cuts (hero close-up → isolated headlight/wheel motion without human → FFmpeg SFX impact + 4-frame flash/shake cut → calm macro prop push-in → aftermath slow establishing shot).
   - **Calm Grounded Start Frames:** NEVER put frozen mid-air papers, smoke explosions, or mid-fall bodies in Start Frames (start from grounded, resting poses with 1–2 focal subjects).
   - **2-Clip Pilot Motion QA Gate:** Before batching a full scene, generate ONLY 2 pilot clips, stitch & visually inspect a 6-frame motion strip (`qa/qa_wave1_motion_audit.jpg`) via `read_file` for frozen cars, moonwalking, teleporting, and duplicate props (do NOT rely only on `gt(scene,0.35)`!).
