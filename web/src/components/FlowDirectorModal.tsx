"use client";

import { useState } from "react";
import {
  Camera,
  Check,
  Clapperboard,
  Film,
  Grid,
  Layers,
  Music,
  Palette,
  Pencil,
  Sparkles,
  Subtitles,
  Users,
  Video,
  X,
} from "lucide-react";

export type DirectorAspect = "9:16" | "16:9";
export type DirectorVisualStyle =
  | "photorealistic"
  | "3d_pixar"
  | "2d_story"
  | "anime"
  | "documentary";
export type DirectorCameraPreset =
  | "cinema_dialogue"
  | "explainer_proof"
  | "action_suspense";
export type DirectorColorGrade =
  | "warm_cinema"
  | "neutral_clean"
  | "cool_editorial"
  | "dark_dramatic";

export const SMART_SHOT_CAMERA_ANGLES = [
  { id: "WIDE", label: "Wide Master", shotType: "AR", move: "LOCKED", eyeline: "NATURAL" },
  { id: "OTS_LEFT", label: "OTS Left", shotType: "AR", move: "LOCKED", eyeline: "LOOK_RIGHT" },
  { id: "OTS_RIGHT", label: "OTS Right", shotType: "AR", move: "LOCKED", eyeline: "LOOK_LEFT" },
  { id: "MCU", label: "Medium CU", shotType: "AR", move: "PUSH_IN_3PCT", eyeline: "LOOK_CAMERA" },
  { id: "CU_REACT", label: "Reaction CU", shotType: "BR", move: "PUSH_IN_3PCT", eyeline: "LOOK_RIGHT" },
  { id: "BR_ACTION", label: "B-Roll Action", shotType: "BR", move: "SLIGHT_PAN", eyeline: "PROP_FOCUS" },
  { id: "MG_CARD", label: "MG Graphic", shotType: "MG", move: "LOCKED", eyeline: "CENTER_SAFE" },
] as const;

const STYLE_OPTIONS: Array<{ id: DirectorVisualStyle; label: string; desc: string }> = [
  { id: "photorealistic", label: "Cinema Realism", desc: "Natural Indian film look (Canva Series)" },
  { id: "3d_pixar", label: "3D Pixar / CGI", desc: "Rich stylized 3D characters & depth" },
  { id: "2d_story", label: "2D Illustrated", desc: "Warm storybook / painted frames" },
  { id: "anime", label: "Anime / Stylized", desc: "Expressive cel-shaded cinematic" },
  { id: "documentary", label: "Documentary", desc: "Real-world + crisp telemetry cards" },
];

const CAMERA_PRESETS: Array<{ id: DirectorCameraPreset; label: string; sequence: string }> = [
  {
    id: "cinema_dialogue",
    label: "Cinema Dialogue (180° Locked)",
    sequence: "Wide Master -> OTS Left -> OTS Right -> MCU -> B-Roll Prop -> MG Card",
  },
  {
    id: "explainer_proof",
    label: "Explainer & Visual Proof",
    sequence: "Hero Wide -> B-Roll Action -> MG Infographic -> Reaction MCU",
  },
  {
    id: "action_suspense",
    label: "High-Tension Storytelling",
    sequence: "High Establishing -> Slow Push-In MCU -> Reaction CU -> Overhead B-Roll",
  },
];

const COLOR_GRADES: Array<{ id: DirectorColorGrade; label: string; swatch: string }> = [
  { id: "warm_cinema", label: "Warm Cinema", swatch: "from-amber-500/80 to-orange-700/80" },
  { id: "neutral_clean", label: "Neutral Clean", swatch: "from-zinc-300/80 to-zinc-600/80" },
  { id: "cool_editorial", label: "Cool Editorial", swatch: "from-cyan-400/80 to-slate-700/80" },
  { id: "dark_dramatic", label: "Dark Dramatic", swatch: "from-slate-700/90 to-indigo-950/90" },
];

export function buildDirectorStage2ImagesPrompt(opts: {
  titleHi?: string;
  storySlug?: string;
  topicNote?: string;
  aspect: DirectorAspect;
  visualStyle: DirectorVisualStyle;
  cameraPreset: DirectorCameraPreset;
  include2TierCast: boolean;
  includeEmptyLocations: boolean;
  includeSafeGridQc: boolean;
  includeMasterRef: boolean;
}): string {
  const styleLabel = STYLE_OPTIONS.find((s) => s.id === opts.visualStyle)?.label || opts.visualStyle;
  const camPreset = CAMERA_PRESETS.find((c) => c.id === opts.cameraPreset);
  const projectRef = opts.titleHi
    ? `current project "${opts.titleHi}" (${opts.storySlug || "active folder"})`
    : "this Google Flow project";
  const topicLine = opts.topicNote?.trim()
    ? `Topic / Creative Direction: ${opts.topicNote.trim()}\n`
    : "";

  return [
    `[OPENART-GRADE MASTER CONTINUITY v4 — STAGE 2 ALL IMAGES & CAMERA BLOCKING (0 VIDEO CREDITS)]`,
    `For ${projectRef} in **${opts.aspect}** (${opts.aspect === "9:16" ? "1080x1920 vertical" : "1920x1080 widescreen"}), Visual Style: **${styleLabel}**.`,
    topicLine +
      `Execute Stage 1 & Stage 2 using STRICTLY FREE **Nano Banana 3** (\`Image | Nano Banana 3 | ${opts.aspect} | x1 | 0 video credits\`) and STOP at Stage 3 for my visual approval BEFORE spending any paid video credits:`,
    opts.include2TierCast
      ? `1. **2-Tier Character Lock (\`_shared_assets/\` + \`ingredients/\`)**: Generate \`CH01..CH0N\` full-body neutral studio portraits -> \`CH00_Master_Character_Reference_Sheet.png\` (full cast side-by-side on a \`100-180cm\` height ruler + silhouette ratios + series palette) -> \`CH01..CH0N_Character_Reference_Sheet.png\` (5-Angle Turnaround: Front | 3/4 Left | Side Left | 3/4 Back | Back + 3 Expressions + Key Props) and lock verbatim \`voice_timbre_lock\` per character in \`bible.json\`.`
      : `1. Reuse existing locked \`CH00\` / \`CH01..N\` sheets from \`_shared_assets/\` (0 extra regeneration).`,
    opts.includeEmptyLocations
      ? `2. **Character-Free Empty Locations**: Generate clean empty set plates \`LOC01..LOC0N_<Place>_<Time>.png\` saved in \`_shared_assets/03_Location_References/\` & \`ingredients/\`.`
      : `2. Reuse existing locked \`LOC01..N\` empty location plates from \`_shared_assets/\`.`,
    `3. **Camera Angle Blocking & 180° Eyeline Matrix (\`${camPreset?.label}\`)**: Lock \`shot_type\` (\`AR\` / \`BR\` / \`MG\`), \`camera_shot\`, \`camera_move\`, and \`eyeline\` (\`LOOK_RIGHT\` vs \`LOOK_LEFT\`) for EVERY shot in \`production_manifest.json\` following \`${camPreset?.sequence}\`.`,
    opts.includeMasterRef
      ? `4. **Scene \`sXX_master_ref01.png\` Anchor + ALL Shot Start Frames**: Lock ONE \`ingredients/sXX_master_ref01.png\` establishing anchor per scene FIRST, then batch-generate ALL \`_AR\` (unobstructed mouth dialogue), \`_BR\` (action/OTS/prop), and \`_MG\` (bold English/Roman-Hinglish graphic card, ZERO Devanagari text in AI images) start frames anchored to \`@CH## + @LOC## + @sXX_master_ref01\`. Quarantine any bad OTS/framing takes in \`qa/rejected/\`.`
      : `4. Batch-generate all scene start frames anchored to \`@CH## + @LOC##\`.`,
    opts.includeSafeGridQc
      ? `5. **Master Safe Area Grid QC**: Run \`studio-qc-grid check ingredients/ --out qa/qa_grid_safe_area.jpg --aspect ${opts.aspect}\`, inspect \`qa/qa_grid_safe_area.jpg\` via \`read_file\` (confirming clear top-right logo zone & bottom subtitle reserve band), sync all sheets to Google Drive, and PAUSE at Stage 3 for my review!`
      : `5. Save permanent QA contact sheets in \`qa/\` and PAUSE at Stage 3 for my approval!`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildDirectorStage4RenderPrompt(opts: {
  titleHi?: string;
  storySlug?: string;
  topicNote?: string;
  aspect: DirectorAspect;
  colorGrade: DirectorColorGrade;
  filmGrain: boolean;
  audioFirst: boolean;
  v2Cutaways: boolean;
  singleLineSrt: boolean;
  dynamicAudio: boolean;
}): string {
  const projectRef = opts.titleHi
    ? `approved project "${opts.titleHi}" (${opts.storySlug || "active folder"})`
    : "this approved Google Flow project";
  const extra = opts.topicNote?.trim() ? ` Extra notes: ${opts.topicNote.trim()}` : "";

  return [
    `[STAGE 4 APPROVED — ZERO-GLITCH GPU 0 MULTI-TRACK MASTER (${opts.aspect})]`,
    `Stage 2 sheets & start frames for ${projectRef} are APPROVED. Proceed to Stage 4:`,
    opts.audioFirst
      ? `1. **Audio-First Pacing**: Generate + \`studio-pause-cut\` ElevenLabs narration & \`audio/timings.json\` FIRST so clip & cutaway timing matches exact spoken words.`
      : `1. Preserve native Flow \`_AR\` character lip-sync dialogue with verbatim \`voice_timbre_lock\` from \`bible.json\`.`,
    `2. **Dual-Tab 1080p Flow Batching & 5-Part Anti-Glitch Lock**: Animate verified Start Frames (\`Frames to Video\` Start+End frames for bigger pose shifts; max 1 primary motion per 8s; explicit Speaker Lip-Sync Isolation [non-speaker silent, mouth closed]; max 1 last-frame hop; \`1080p\` HD downloads locked), then run \`studio-multitrack-edit qa clips/ --json-out qa/clips_qa_report.json\` + 8-frame dense QA in \`qa/\` (surgical 1-shot retake for any failed clip!).`,
    opts.dynamicAudio
      ? `3. **Dynamic Per-Scene BGM & Bespoke SFX**: Use \`studio-audio-fetch bgm\` & \`studio-audio-fetch sfx\` per scene mood/action (NEVER constant repetitive tracks!).`
      : `3. Layer clean scene-matched BGM (-24 dB) & studio Foley.`,
    opts.singleLineSrt
      ? `4. **Single-Line Cut-to-Cut Hinglish SRT**: Run \`studio-srt-gen\` to save \`subtitles/*_Hinglish_Single_Line_CutToCut.srt\` (<=30 chars, ₹ Indian commas, 0 gaps)${opts.aspect === "9:16" ? " and burn in the clean 1-line dark pill `.ass` inside the Subtitle Reserve Band" : " (keep 16:9 clean + uploadable .srt)"}.`
      : `4. Export clean video without burned-in subtitles.`,
    `5. **NVIDIA GPU 0 Multi-Track Export**: Assemble Track V1+A1 (15ms audio \`acrossfade\`) ${opts.v2Cutaways ? "+ Track V2 word-synced cutaway overlays (`_BR`/`_MG`/Ken-Burns PNGs) ABOVE unbroken audio " : ""}using \`studio-multitrack-edit render --edl build/edit_timeline.json\` on **GPU 0 (\`h264_nvenc -gpu 0\`)** with \`"color_grade": "${opts.colorGrade}"\`${opts.filmGrain ? `, \`"film_grain": 0.22\`` : ""}, broadcast loudness \`-16..-14 LUFS\`, \`0\` decode errors -> \`final/\` for Google Drive upload!${extra}`,
  ].join("\n");
}

export function FlowDirectorModal({
  open,
  onClose,
  titleHi,
  storySlug,
  defaultFormat,
  canSendNow,
  onQuickPrompt,
  onSendPrompt,
}: {
  open: boolean;
  onClose: () => void;
  titleHi?: string;
  storySlug?: string;
  defaultFormat?: string;
  canSendNow?: boolean;
  onQuickPrompt?: (prompt: string, hint: string) => void;
  onSendPrompt?: (prompt: string) => void;
}) {
  const [aspect, setAspect] = useState<DirectorAspect>(
    defaultFormat && /9:16|1080x1920/i.test(defaultFormat) ? "9:16" : "16:9"
  );
  const [visualStyle, setVisualStyle] = useState<DirectorVisualStyle>("photorealistic");
  const [cameraPreset, setCameraPreset] = useState<DirectorCameraPreset>("cinema_dialogue");
  const [colorGrade, setColorGrade] = useState<DirectorColorGrade>("warm_cinema");
  const [filmGrain, setFilmGrain] = useState(true);
  const [include2TierCast, setInclude2TierCast] = useState(true);
  const [includeEmptyLocations, setIncludeEmptyLocations] = useState(true);
  const [includeMasterRef, setIncludeMasterRef] = useState(true);
  const [includeSafeGridQc, setIncludeSafeGridQc] = useState(true);
  const [audioFirst, setAudioFirst] = useState(true);
  const [v2Cutaways, setV2Cutaways] = useState(true);
  const [singleLineSrt, setSingleLineSrt] = useState(true);
  const [dynamicAudio, setDynamicAudio] = useState(true);
  const [topicNote, setTopicNote] = useState("");

  if (!open) return null;

  function dispatch(promptText: string, sendNow: boolean, hint: string) {
    onClose();
    if (sendNow && onSendPrompt && canSendNow) {
      onSendPrompt(promptText);
    } else if (onQuickPrompt) {
      onQuickPrompt(promptText, hint);
    }
  }

  function handleRunStage2(sendNow: boolean) {
    const promptText = buildDirectorStage2ImagesPrompt({
      titleHi,
      storySlug,
      topicNote,
      aspect,
      visualStyle,
      cameraPreset,
      include2TierCast,
      includeEmptyLocations,
      includeSafeGridQc,
      includeMasterRef,
    });
    dispatch(
      promptText,
      sendNow,
      "Loaded Master Continuity v4 Stage 2 Image + 5-Angle + Camera Blocking prompt (0 video cr)!"
    );
  }

  function handleRunStage4(sendNow: boolean) {
    const promptText = buildDirectorStage4RenderPrompt({
      titleHi,
      storySlug,
      topicNote,
      aspect,
      colorGrade,
      filmGrain,
      audioFirst,
      v2Cutaways,
      singleLineSrt,
      dynamicAudio,
    });
    dispatch(
      promptText,
      sendNow,
      "Loaded GPU 0 Multi-Track V2 Cutaway + Color-Unity Stage 4 Master prompt!"
    );
  }

  const toggleItems = [
    { label: "2-Tier Cast + 5-Angle", active: include2TierCast, toggle: () => setInclude2TierCast((v) => !v), icon: Users },
    { label: "Empty Locations (LOC)", active: includeEmptyLocations, toggle: () => setIncludeEmptyLocations((v) => !v), icon: Layers },
    { label: "Scene MASTER_REF01", active: includeMasterRef, toggle: () => setIncludeMasterRef((v) => !v), icon: Camera },
    { label: "Safe Area Grid QC", active: includeSafeGridQc, toggle: () => setIncludeSafeGridQc((v) => !v), icon: Grid },
    { label: "Audio-First Pacing", active: audioFirst, toggle: () => setAudioFirst((v) => !v), icon: Music },
    { label: "Dynamic BGM & SFX", active: dynamicAudio, toggle: () => setDynamicAudio((v) => !v), icon: Sparkles },
    { label: "V2 Word-Sync Cutaways", active: v2Cutaways, toggle: () => setV2Cutaways((v) => !v), icon: Film },
    { label: "Cut-to-Cut Hinglish SRT", active: singleLineSrt, toggle: () => setSingleLineSrt((v) => !v), icon: Subtitles },
  ];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-2 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-amber-400/35 bg-zinc-950 shadow-2xl shadow-amber-950/30"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-gradient-to-r from-amber-500/15 via-zinc-950 to-cyan-500/10 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-500/15 text-amber-300">
              <Clapperboard className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h3 className="truncate text-sm font-bold text-white">
                  Google Flow Director Studio
                </h3>
                <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-200">
                  GPU 0 • v4
                </span>
              </div>
              <p className="truncate text-[10px] text-zinc-400">
                {titleHi
                  ? `Active: ${titleHi}`
                  : "OpenArt-grade 2-Tier Cast • 5-Angle • Camera Blocking • V2 Cutaways"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3.5 text-xs">
          {/* Format & Visual Style */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-zinc-300">
                Aspect Ratio & Safe Area Grid
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(["9:16", "16:9"] as const).map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => setAspect(ar)}
                    className={`rounded-2xl border p-2.5 text-left transition ${
                      aspect === ar
                        ? "border-amber-400/75 bg-amber-500/15 text-white"
                        : "border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold">{ar}</span>
                      {aspect === ar && <Check className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
                    </div>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      {ar === "9:16" ? "Reels / Episodic" : "YouTube Long-Form"}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center justify-between text-[11px] font-semibold text-zinc-300">
                <span className="inline-flex items-center gap-1">
                  <Palette className="h-3.5 w-3.5 text-amber-300" />
                  <span>Scene Color Grade (GPU 0)</span>
                </span>
                <button
                  type="button"
                  onClick={() => setFilmGrain((v) => !v)}
                  className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[9px] font-semibold transition ${
                    filmGrain
                      ? "bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50"
                      : "bg-zinc-800 text-zinc-400"
                  }`}
                >
                  Grain: {filmGrain ? "ON" : "OFF"}
                </button>
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {COLOR_GRADES.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setColorGrade(g.id)}
                    className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[10px] font-semibold transition ${
                      colorGrade === g.id
                        ? "border-cyan-400/70 bg-cyan-500/15 text-white"
                        : "border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700"
                    }`}
                  >
                    <span className={`h-3 w-3 shrink-0 rounded-full bg-gradient-to-br ${g.swatch}`} />
                    <span className="truncate">{g.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Visual Style Chips */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-zinc-300">
              Visual Style Lock (Nano Banana 3 • FREE 0 Video Credits)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {STYLE_OPTIONS.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setVisualStyle(st.id)}
                  title={st.desc}
                  className={`whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[10px] font-semibold transition ${
                    visualStyle === st.id
                      ? "border-amber-400/70 bg-amber-500/20 text-amber-100"
                      : "border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Camera Angle & 180-Degree Eyeline Preset */}
          <div className="space-y-1.5">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
              <Camera className="h-3.5 w-3.5 text-cyan-300" />
              <span>Smart-Shot Camera Blocking &amp; 180° Eyeline Matrix</span>
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {CAMERA_PRESETS.map((cp) => (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => setCameraPreset(cp.id)}
                  className={`rounded-2xl border p-2.5 text-left transition ${
                    cameraPreset === cp.id
                      ? "border-cyan-400/70 bg-cyan-500/15"
                      : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-bold text-white">{cp.label}</span>
                    {cameraPreset === cp.id && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[9px] leading-snug text-zinc-400">
                    {cp.sequence}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Master Continuity v4 Toggles */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-zinc-300">
              Active Master Continuity &amp; OpenArt-Grade Pipeline Locks
            </label>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {toggleItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.toggle}
                    className={`flex items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left text-[10px] font-semibold transition ${
                      item.active
                        ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-100"
                        : "border-zinc-800 bg-zinc-900/60 text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    <Icon className="h-3 w-3 shrink-0" />
                    <span className="min-w-0 flex-1 leading-tight">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Story/Episode Topic or Custom Direction */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-zinc-300">
              Episode Topic / Cast / Extra Camera Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={topicNote}
              onChange={(e) => setTopicNote(e.target.value)}
              placeholder="e.g. Episode 1: Canva Design Bechkar Kamao — Natasha (165cm, sage kurti) & Riya (162cm, olive shirt) in sunlit Indian bedroom..."
              className="w-full resize-none rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-amber-400 focus:outline-none"
            />
          </div>
        </div>

        {/* Footer Actions (Mobile-Safe: Full-Width Primary CTA on <sm!) */}
        <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] bg-[#080A12] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => handleRunStage2(false)}
            className="order-2 inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 py-2 text-[11px] font-semibold text-zinc-200 hover:bg-white/[0.08] sm:order-1 sm:flex-none"
          >
            <Pencil className="h-3 w-3 shrink-0" />
            <span>Edit Prompt</span>
          </button>
          <button
            type="button"
            onClick={() => handleRunStage2(Boolean(onSendPrompt && canSendNow))}
            className="studio-gold-glow order-1 inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-3 py-2.5 text-[11px] font-extrabold text-zinc-950 transition hover:brightness-105 sm:order-2 sm:w-auto sm:flex-1 sm:py-2"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Generate All Images (0 cr)</span>
          </button>
          <button
            type="button"
            onClick={() => handleRunStage4(Boolean(onSendPrompt && canSendNow))}
            className="order-3 inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-violet-400/45 bg-violet-500/15 px-3 py-2 text-[11px] font-bold text-violet-100 transition hover:bg-violet-500/25 sm:flex-none"
          >
            <Video className="h-3.5 w-3.5 shrink-0" />
            <span>GPU 0 Master</span>
          </button>
        </div>
      </div>
    </div>
  );
}
