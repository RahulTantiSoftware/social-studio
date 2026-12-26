---
name: luminous-editorial-motion
description: Bright, airy Apple/Vox/Polity-in-Motion Luminous Editorial Motion Graphics system for BOTH 9:16 vertical Shorts/Reels (1080x1920) and 16:9 widescreen YouTube Long Videos (1920x1080) using Remotion + TransitionSeries + pushCut + Lucide Icons + Spring Choreography.
---

# Luminous Editorial Motion System (`LUMINOUS_EDITORIAL_APPLE_VOX_V9_LOCKED`)

Use this visual design system as the **PRIMARY visual architecture** for BOTH `9:16` Shorts/Reels (`1080×1920 @ 30fps`) and `16:9` Long-Form YouTube Videos (`1920×1080 @ 30fps`).

## 1. Visual DNA & Color Tokens (ZERO Dark Muddy Slides!)

### A. `EditorialCanvas` — Airy Luminous Off-White + Soft Breathing Pastel Washes
- **Base background:** `#F8FAFC` (crisp luminous off-white — NEVER dark black/navy/murky green PowerPoint slides!).
- **Dynamic mood radial washes** (two drifting subtle radial gradients per scene, rotating mood tint across consecutive scenes so the viewer feels fresh energy every chapter):
  - `sky`: `rgba(186, 230, 253, 0.55)` + `rgba(224, 231, 255, 0.45)` (hooks, reveals, tech/system overview)
  - `rose`: `rgba(254, 202, 202, 0.55)` + `rgba(254, 215, 170, 0.40)` (pain points, myths, danger, warning beats)
  - `emerald`: `rgba(167, 243, 208, 0.55)` + `rgba(186, 230, 253, 0.42)` (wins, solutions, savings, verified facts)
  - `indigo`: `rgba(199, 210, 254, 0.55)` + `rgba(224, 231, 255, 0.45)` (deep breakdowns, data, step-by-step frameworks)
  - `amber`: `rgba(253, 230, 138, 0.55)` + `rgba(254, 215, 170, 0.40)` (desert/gold/salary/prestige/CTA highlights)
  - `violet`: `rgba(221, 214, 254, 0.55)` + `rgba(224, 231, 255, 0.45)` (comparisons, voice/AI power, special insights)
- **Subtle depth accents:** 4 gently drifting translucent micro-dots (`rgba(15, 23, 42, 0.07)`) + clean understated brand footer (`fontSize: 16–18px`, `letterSpacing: 0.22em`, `#64748B`). **NO heavy top header bars (`CH 01/10`) and NO dark glassmorphism clutter!**

### B. `KineticHeadline` — Heavy Ink + Vivid Solid Highlight Pill
- **Font stack:** `'Inter', 'Noto Sans', 'DejaVu Sans', sans-serif` (`fontWeight: 900–950`, tight `-0.02em` tracking).
- **Prefix text:** Deep ink `#0F172A` (`44–54px` on 9:16, `52–64px` on 16:9).
- **Highlight pill:** Solid vivid background (`padding: 8px 20px`, `borderRadius: 14`, `#FFFFFF` text, matching soft colored drop-shadow `0 10px 26px <color>44`):
  - Emerald win: `#10B981`
  - Crimson alert/pain: `#EF4444`
  - Royal blue authority: `#2563EB`
  - Indigo/Violet feature: `#6366F1` / `#7C3AED`
  - Amber highlight: `#D97706`
- **Spring physics:** `spring({ frame, fps, config: { damping: 12–16, stiffness: 260–300, mass: 0.55–0.65 } })`.

### C. Pure White Floating Cards (`#FFFFFF`) & 40%+ Whitespace Rule
- **Cards:** Pure `#FFFFFF` surface, `border: 1.5px solid rgba(15, 23, 42, 0.08)`, `borderRadius: 18–24`, crisp layered soft shadow `0 14px 36px rgba(15, 23, 42, 0.09)` (optional `3px` vivid colored top accent strip).
- **Anti-Text-Wall Law (NON-NEGOTIABLE):** Max **2–5 punchy words** per card/badge/beat! NEVER write 4-line paragraphs or dense bullet slides — let the Hindi ElevenLabs narration carry explanations while the screen fires ultra-clean visual proof, animated numbers, checkmarks, icons (`lucide-react`), and comparison bars!
- **Breathing Room:** Keep **40%+** of the pastel canvas clean and uncluttered so every frame looks like an Apple Keynote / Vox / Polity-in-Motion broadcast.

### D. Hero Visuals, Transparent Cutouts & Live Media
- **Large, Bright, Uncropped Visuals (`Nano Banana 3`, 0 cr):** Display generated `Nano Banana 3` scene stills, maps, thumbnails, and real video clips (`<OffthreadVideo>`) LARGE and razor-sharp inside crisp white/light rounded frames (`borderRadius: 18–22`, subtle zoom/Ken Burns motion) with vivid corner label pills (`background: #0F172A` or `#2563EB`/`#10B981`, `#FFFFFF` crisp text).
- **Transparent Character Cutouts:** Stand clean RGBA character cutouts (`rembg` / alpha-verified) **directly on the airy pastel canvas** (no boxy square borders around characters!), with subtle breathing float + spring entrance.
- **HARD BAN on SVG Stick Figures:** NEVER hand-code human figures using crude `<circle>`/`<rect>`/`<path>` SVG shapes!

### E. `SingleLineSubtitlePill` (When Captions Are Used)
- Clean dark pill (`background: rgba(15, 23, 42, 0.92)`, `color: #FFFFFF`, `borderRadius: 14`, `padding: 10px 24px`, subtle spring pop on each cut-to-cut single-line cue).
- **9:16 Safe Zone:** Strictly keep ALL headlines, cards, visuals, and captions inside `x = 64..940`, `y = 190..1540` (captions at `y = 1430..1520`).
- **16:9 Safe Zone:** Keep ALL headlines/cards inside `x = 96..1824`, `y = 64..990` (captions centered at `y = 955..1025`).

## 2. Remotion Architecture & Word-Synced Every-Second Motion (`0.6s–1.2s`)
- **Primary Engine:** Remotion (`node /opt/remotion-studio/render-studio.mjs`) with `@remotion/transitions` (`TransitionSeries` + `pushCut` / `slide` + `linearTiming({ durationInFrames: 8 })`), `lucide-react` icons, and `spring()` micro-beats!
- **Clause & Word Sync:** Read exact timestamps from `audio/timings.json` (`cFrame(scene, clauseIdx, fps)`) so a fresh visual card, stat badge, comparison bar, icon stamp, map pin, or photo swap lands ON the exact spoken keyword every **`0.6s–1.2s`** (ZERO `> 1.5s` static holds!).
- **Varied Layouts Across Consecutive Scenes (Never Repeat the Same Layout Twice in a Row):**
  1. **Hero Split Showcase:** `KineticHeadline` top + 2 side-by-side crisp white framed visuals + character cutout below/side.
  2. **2×2 / 4-Grid Stat Matrix:** Crisp white numbered cards popping in rhythm with red/emerald status badges.
  3. **Pain vs Solution Comparison:** Split red ❌ card vs emerald ✅ card with animated progress/cost bars.
  4. **3-Step Horizontal / Vertical Flow:** Connected white cards with animated arrows (`ArrowRight`/`ArrowDown`) and step badges.
  5. **Large Cinema Proof Wall:** Hero wide 16:9 photo/clip card (`70%` width) + stacked right/bottom micro-badges + count-up stat.
  6. **Finale CTA Card:** Glowing summary badges + bold action pill + channel handle.

## 3. Audio, Foley & GPU 0 Broadcast Mastering
- **Zero-Dead-Pause Audio:** Always run `studio-pause-cut audio` (`--min-pause 0.08 --max-pause 0.0 --xfade 0.010`) on ElevenLabs Pure Devanagari clips + `0.02s–0.05s` inter-scene gaps (`0` dead air!).
- **0-Credit Voiceover Reuse:** ALWAYS preserve `audio/voice_dry_reusable.m4a`, `audio/master_audio.m4a`, and `audio/timings.json` — on any visual redesign/re-edit, reuse existing audio at **0 credits**!
- **Real `CC0` Stereo Foley (`SFX_FOLEY_V2`):** Layer real crisp whooshes, card pops, shutter clicks, stamps, and subtle dynamic mood BGM ducked cleanly (`-24 to -26 dB`), mastered to `-16` to `-14 LUFS`, peak `<= -1.0 dB`, `0` clipped samples.
- **NVIDIA GPU 0 Export:** Final mux/encode via `h264_nvenc -gpu 0 -preset p5 -rc vbr -cq 21 -b:v 0 -pix_fmt yuv420p -movflags +faststart` at exact `30fps`.
- **Mandatory 12-Frame Visual QA (`qa/qa_master_12frames.jpg`):** ALWAYS render & visually inspect 12 evenly spaced frames BEFORE final export — reject ANY dark muddy frame, text wall, overlap, cropped head, or safe-zone breach!
