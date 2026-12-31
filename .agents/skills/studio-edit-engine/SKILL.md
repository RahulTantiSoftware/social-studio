---
name: studio-edit-engine
description: Use this skill for ALL Social Studio video editing across every chat (Google Flow, Python/Manim/Remotion local, or Hybrid). Chats prepare ONLY organized separated raw/ assets + edit_blueprint.json and submit to the shared SOLID multithreaded Queue + NVIDIA GPU 0 (`h264_nvenc`) editing engine (`studio-edit` V6).
---

# Studio Edit Engine — Centralized SOLID V6 Broadcast Editing Contract (All Chats)

**MANDATORY GPU-FIRST LAW (UNBREAKABLE):**
- **ALWAYS USE GOOGLE COLAB NVIDIA L4 / T4 GPU FIRST** whenever `studio-gpu status` shows ONLINE!
- **NEVER hand-write custom local CPU render scripts** (`render_*.mjs`, `render_vox*.mjs`, `npx remotion render`, or ad-hoc CPU `ffmpeg` stitching/overlay/audio-mix/color-grade scripts).
- Prepare **ONLY separated `raw/` assets + `edit_blueprint.json`** (using `kind: "remotion_scene"` for Remotion scenes) and execute via **`studio-edit run-now`** or **`studio-edit submit`** — `studio-edit` AUTOMATICALLY chunks large `REMOTION_BATCH` jobs into 18-scene shared-bundle micro-batches (allowing `URGENT` QA/Short preemption and 2× parallel multi-GPU fan-out!) AND offloads `STUDIO_EDIT` `h264_nvenc` mastering to Colab NVIDIA L4/T4 GPU!
- **SURGICAL REMOTION CACHE RULE (ZERO WASTED RE-RENDERS):** During v2/v3/v4 revisions, **NEVER rename, move, or wipe the entire `build/remotion_cache/` directory!** Delete ONLY the exact modified `<scene_id>.mp4` file(s) inside `build/remotion_cache/` so unchanged scenes reuse cached MP4s in `0s`.
- For Pure-3D videos (`motion-pure-3d-explainer`), NEVER fall back to 2D Nano Banana images — build a `studio-3d-engine` blueprint and run `studio-gpu submit --type STUDIO_3D`.

## 1. Mandatory Separated `raw/` Folder Contract (Never Leave Empty!)
Initialize every project with:
```bash
studio-edit init <project_dir> --mode GOOGLE_FLOW|PYTHON_LOCAL|HYBRID --aspect 16:9|9:16 --channel <ChannelName>
```
Always separate EVERY raw asset strictly by role:
```text
<project_dir>/
├── raw/
│   ├── a_roll/        # Main story / host / character Google Flow Veo/Omni clips + living MCU sources
│   ├── b_roll/        # Supporting Track-V2 PiP cutaways, official PDF proofs, screen recordings
│   ├── remotion_app/  # Rich Remotion 4 React scenes (PREFERRED over plain Manim for infographics/diagrams!)
│   ├── manim/         # Optional local Python/Manim 3D math proofs
│   ├── images/        # cutouts/ (transparent PNGs), illus/ (2D editorial illustrations), frames/ (start JPGs)
│   ├── icons/         # High-res 256px vector PNG icons (reuse /workspace/_shared_assets/icons_editorial/)
│   ├── emojis/        # High-res 3D Fluent emoji PNGs (reuse /workspace/_shared_assets/emojis_3d/)
│   ├── overlays/      # 1920x1080 RGBA overlays (bokeh, sunbeams, CTA pill — reuse /workspace/_shared_assets/overlays_broadcast/)
│   └── audio/
│       ├── voice/     # Dry narrator beat WAVs (voice_segments[]) or voice_dry.m4a
│       ├── bgm/       # Multi-act BGM tracks (bgm_acts[] — reuse /workspace/_shared_audio/bgm_library/)
│       └── sfx/       # Optional custom SFX (shared 14 zero-hiss cues auto-loaded from /workspace/_shared_audio/sfx_movement_v4/)
├── edit_blueprint.json
├── qa/                # Auto-generated labeled 4x3 qa_master_12frames.jpg + qa_report.json (NEVER DELETE!)
└── final/             # Exported GPU 0 master .mp4 + single-line .srt
```

## 2. Three Raw Source Modes (`source_mode`)
1. **`GOOGLE_FLOW`**: `google_flow_clip` + `image_static` / `screen_recording`.
2. **`PYTHON_LOCAL`**: `remotion_scene` (single-bundle batch cached!), `manim_scene`, `python_script`, `local_video`, `image_static`.
3. **`HYBRID`** *(recommended for flagship videos)*: Living Flow A-Roll (`raw/a_roll/`) + Living 16:9 `mcu_crop_box` sub-crops + Rich Remotion 4 scenes (`raw/remotion_app/`) + B-Roll PiP Cutaways (`raw/b_roll/`) + 3D Emojis/Icons/Cutouts/Overlays (`raw/{emojis,icons,images,overlays}/`).

## 3. All 7 Pro Pillars + V6 Broadcast Upgrades (`edit_blueprint.json`)
- **Pillar 1 (Pacing & Viewer Watch-Speed):** `role: "a_roll"|"b_roll"|"insert"`, `chapter_id` (zero-drift chunked transitions), Track-V2 `cutaways[]`, `j_cut`/`l_cut`, `smash_cut`, AND automatic **`WatchSpeedChecker`** (`studio-edit validate` + `qa_report.json` audits `115–195 WPM`, `avg_shot_sec`, rushed `<1.8s` flashes, slow `>7.5s` holds!).
- **Pillar 2 (Camera, Keyframes & 2.5D):** `keyframes[]` (multi-point Premiere/AE `time_sec, scale, x_pct, y_pct, opacity, rotation_deg, easing: linear|ease_in|ease_out|ease_in_out|spring|hold`), `mcu_crop_box` (zero static story photos!), `twist_punch: true`, `parallax_25d` (True 2.5D Depth-Map warp), `handheld`, `push_in`, `pull_back`, `speed_ramp`, `rack_focus`, `optical_flow`.
- **Pillar 3 (Motion Graphics, Cutouts, Emojis, Icons & Tracking):**
  - `top_overlay` on every A-Roll story beat (2×-supersampled gold breadcrumb + color-coded vector-icon fact card, `y=14..106`, zero face block!).
  - Track-V3 `graphics[]` (30fps RGBA `.mov`, keyframe-animated): `icon_emoji_pop` (`raw/emojis/` & `raw/icons/` in safe `bottom_left`/`bottom_right` corners), `cutout_callout` (`raw/images/cutouts/` + `auto_cutout: true` or `studio-edit cutout`), `callout_box` (`auto_track: true` FFT ZNCC motion tracker!), `kinetic_text` (`"PREFIX | PILL"` with light-sheen sweep), `text_behind_subject` (foreground rotoscoping), `data_chart`, `counter_card`, `lower_third`.
  - `export.progress_bar: true` (`#F2C230` 6px Champagne Gold retention bar).
- **Pillar 4 (Zero-Drift Directional Transitions):** Chapter-chunked 8-frame (`0.267s`) `xfade` (`whip_pan`, `smooth_right`, `zoom_in`, `zoom_through`, `morph`, `cross_dissolve`, `fade_black`, `light_leak`, `hard_cut`).
- **Pillar 5 (True-Color Grade):** Default `preset: "neutral_clean"` (`contrast 1.01–1.02`, `sat 1.03–1.04`, `vignette 0.05–0.06`, `film_grain: 0.0` on Remotion/Manim slides — NEVER muddy red/pink casts!).
- **Pillar 6 (Zero-Drift 1:1 Broadcast Audio):** Dry `voice_segments[]` (`raw/audio/voice/`) + Multi-Act `bgm_acts[]` (`-6.5/-7.5/-7.2 dB` + `1.95x` endcard swell + `20ms RMS -4.2 dB` ducking — NEVER double-stack BGM!) + `sfx_template` (`pdf_proof`, `bars_3d`, `donut_clock`, `fact_split`, `formula_hero`, `flow_steps`, `grid4`, `endcard`, `flow_story`) firing 1:1 verbatim `movement_sfx_v4` + **2-Pass Linear `-14.6 LUFS` + `alimiter`**.
- **Pillar 7 (RGBA Overlays, GPU 0 & Mandatory Visual QA):** Transparent RGBA overlays from `raw/overlays/` ONLY on warm outdoor A-Roll beats (NEVER on pastel/white Remotion slides!), GPU 0 NVENC (`h264_nvenc -gpu 0`), and mandatory visual inspection of `qa/qa_master_12frames.jpg` before delivering!

## 4. Exact CLI Commands
```bash
studio-edit init <project_dir> --mode HYBRID --aspect 16:9 --channel <ChannelName>
studio-edit cutout <input_char.png> <raw/images/cutouts/char.png>
studio-edit validate <project_dir>/edit_blueprint.json
studio-edit submit <project_dir>/edit_blueprint.json --priority normal
studio-edit status <job_id>
studio-edit queue
# Or immediate run (still respects GPU 0 lock):
studio-edit run-now <project_dir>/edit_blueprint.json --cpu-threads 4
```
