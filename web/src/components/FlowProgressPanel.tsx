"use client";

import { useEffect, useMemo, useState } from "react";
import {
  conversationsApi,
  type ChatMessageDto,
  type FlowProgressCharacterDto,
  type FlowProgressEnvironmentDto,
  type FlowProgressLinkedShortDto,
  type FlowProgressPartDto,
  type FlowProgressQaSheetDto,
  type FlowProgressSceneDto,
  type FlowProgressSnapshotDto,
  type FlowProgressStatus,
  type FlowProgressStepDto,
  type FlowProgressThumbnailDto,
  type FlowProgressVideoOptionDto,
} from "@/lib/api";
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clapperboard,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  ImagePlus,
  Images,
  Layers,
  Link2,
  Loader2,
  MapPin,
  Maximize2,
  Mic,
  Monitor,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  Sparkles,
  Unlink,
  Upload,
  Users,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import {
  FlowDirectorModal,
  SMART_SHOT_CAMERA_ANGLES,
} from "./FlowDirectorModal";

type PartFilter = "all" | "done" | "pending" | "narrator" | "dialogue";
type WorkspaceTab = "production" | "thumbnail" | "sheets" | "shorts";
type SheetGalleryTab = "characters" | "environments" | "frames" | "qa";
type ProjectKindFilter = "all" | "LONG" | "SHORT";
type ShortsLinkFilter = "all" | "linked" | "standalone";

interface LightboxImageItem {
  id: string;
  title: string;
  subtitle?: string;
  description?: string;
  url: string;
  fallbackUrl?: string;
  driveViewUrl?: string;
  fileName?: string;
  fixPrompt?: string;
}

function formatThumbBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatVideoDurationPreview(totalParts: number): string {
  const totalSec = Math.max(60, totalParts * 8 + 20);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

async function triggerThumbDownload(url: string, fallbackUrl: string | undefined, fileName: string) {
  const candidates = [url, fallbackUrl].filter((u): u is string => Boolean(u));
  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate);
      if (!res.ok) continue;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = fileName || "youtube_thumbnail_16x9.jpg";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
      return;
    } catch {
      // try next URL
    }
  }
  if (candidates[0]) {
    window.open(candidates[0], "_blank", "noopener,noreferrer");
  }
}

export function buildNanoBananaProThumbnailPrompt({
  studioMode = "FLOW",
  titleHi,
  storySlug,
  variantCount = 1,
  includeText = true,
  headlineText = "",
  customDirection = "",
}: {
  studioMode?: "FLOW" | "MOTION";
  titleHi?: string;
  storySlug?: string;
  variantCount?: 1 | 2;
  includeText?: boolean;
  headlineText?: string;
  customDirection?: string;
}): string {
  const isMotion = studioMode === "MOTION";
  const storyRef = titleHi
    ? `current 16:9 ${isMotion ? "Remotion Motion Studio video" : "Google Flow story"} "${titleHi}" (${storySlug || "active workspace"})`
    : `the active 16:9 ${isMotion ? "Remotion Motion Studio long video" : "Google Flow story"} in this workspace`;
  const cleanHeadline = headlineText.trim();
  const cleanDir = customDirection.trim();
  const outFolder = isMotion ? "thumbnails" : "final";
  const countLine =
    variantCount === 2
      ? `Generate 2 distinct high-CTR A/B click-test thumbnail concepts (Option A & Option B) saved as ${outFolder}/*_Thumbnail_Pro_A_16x9.jpg and ${outFolder}/*_Thumbnail_Pro_B_16x9.jpg so I can compare both in the Front Preview and pick the highest-click winner.`
      : `Generate 1 ultra-high-CTR YouTube 16:9 thumbnail saved as ${outFolder}/*_Thumbnail_Pro_16x9.jpg.`;
  const textLine = includeText
    ? cleanHeadline
      ? `Include bold, ultra-legible high-contrast thumbnail headline text "${cleanHeadline}" (max 3–5 words, big thick outline & drop shadow readable at tiny mobile feed size, placed strictly in the top/left safe zone — NEVER bottom-right where YouTube's timestamp sits!).`
      : "Include a short, scroll-stopping 3–5 word bold headline in the top/left safe zone (huge high-contrast typography readable at mobile feed size; NEVER place text in the bottom-right YouTube timestamp corner!)."
    : "Keep the thumbnail 100% clean visual storytelling with ZERO text on the image (pure cinematic emotion & curiosity gap).";
  const customLine = cleanDir ? ` Extra visual direction: ${cleanDir}.` : "";

  if (isMotion) {
    return [
      `Generate a high-CTR YouTube 16:9 Thumbnail for ${storyRef} using our locked Motion Studio visual palette (clean Nano Banana 3 / Remotion 4 1920x1080 hero composition — bold editorial subject, vivid contrast, crystal-clear visual curiosity gap).`,
      countLine,
      textLine + customLine,
      `Export crisp 1920x1080 JPG (<= 1.8 MB) inside ./motion_studio/${storySlug || "<active_slug>"}/thumbnails/, save desktop+mobile feed check in qa/qa_thumbnail_preview.jpg, and update production_manifest.json (custom_thumbnail + thumbnails[]) so the live Front Preview updates immediately.`,
    ].join(" ");
  }

  return [
    `Generate a high-CTR YouTube 16:9 Thumbnail for ${storyRef} using STRICTLY **Nano Banana Pro** ONLY (Image | Model: Nano Banana Pro | 16:9 | x1 — ONLY use Nano Banana Pro for YouTube Thumbnails, NEVER Nano Banana 3 or Lite!).`,
    countLine,
    `Anchor strictly to the story's locked @char_* & @env_* assets from bible.json so characters match the video 100%, but maximize click-through rate: dramatic expressive close-up/medium hero faces (40–55% frame presence), peak emotional suspense/curiosity gap, vivid warm-vs-cool cinematic lighting and color contrast readable even at small mobile YouTube feed size.`,
    textLine + customLine,
    `Export crisp 1920x1080 JPG (<= 1.8 MB), save desktop+mobile feed legibility check in qa/qa_thumbnail_preview.jpg, update production_manifest.json (custom_thumbnail + thumbnails[] with "image_model": "NANO_BANANA_PRO" and "image_model_ui_label": "Nano Banana Pro") so the live Front Preview updates immediately, and switch Google Flow's Image model right back to Nano Banana 3 afterwards.`,
  ].join(" ");
}

export function buildMotionRemotionLongPrompt({
  topic = "",
  durationMin = "10–12",
  scriptFirst = true,
}: {
  topic?: string;
  durationMin?: string;
  scriptFirst?: boolean;
} = {}): string {
  const cleanTopic = topic.trim();
  if (scriptFirst) {
    return [
      `Create a high-retention **16:9 Remotion 4 Long Video** (${durationMin} min, 1920x1080, 30fps) in Motion Studio — ONLY write the Scene-by-Scene Hindi/Hinglish script & visual blueprint FIRST (0 credits, do not render yet!).`,
      `1. Project Lock: Save inside ./motion_studio/<YYYY-MM>_<video_slug>/ with production_manifest.json set to "studio_scope": "MOTION", "video_kind": "LONG", "aspect_ratio": "16:9", "engine": "REMOTION", "linked_long_project": null.`,
      `2. Visual Architecture: Plan rich editorial Remotion 4 scenes (raw/remotion_app/) + separated raw/{a_roll,b_roll,images,icons,emojis,overlays,audio/{voice,bgm,sfx}} edited via studio-edit V6 GPU 0 with 3-Act BGM, movement SFX v4, kinetic callouts, and 16:9 YouTube Thumbnail.`,
      `3. Include 3 viral hook options + Scene 01..N breakdown + YPP-safe Long-Form metadata (0 #shorts tags, chapters from 00:00) and PAUSE for my approval before Stage 2.`,
      cleanTopic ? `\nTopic: ${cleanTopic}` : `\nTopic: `,
    ].join("\n");
  }
  return [
    `Build and render a full **16:9 Remotion 4 Long Video** (${durationMin} min, 1920x1080, 30fps) inside ./motion_studio/<YYYY-MM>_<video_slug>/ ("studio_scope": "MOTION", "video_kind": "LONG", "aspect_ratio": "16:9", "engine": "REMOTION", "linked_long_project": null).`,
    `Organize all assets cleanly into separated raw/{remotion_app,images,icons,emojis,overlays,audio/{voice,bgm,sfx}}, assemble via studio-edit V6 on GPU 0 (validate watch_speed + qa/qa_master_12frames.jpg), generate a 16:9 YouTube Thumbnail in thumbnails/, and export the final HD master to output/.`,
    cleanTopic ? `\nTopic: ${cleanTopic}` : `\nTopic: `,
  ].join("\n");
}

export function buildLinkedShortsPrompt({
  studioMode = "FLOW",
  titleHi,
  storySlug,
  shortCount = 4,
  scriptFirst = true,
  customFocus = "",
  linkedLongYoutubeId = "",
}: {
  studioMode?: "FLOW" | "MOTION";
  titleHi?: string;
  storySlug?: string;
  shortCount?: 2 | 3 | 4;
  scriptFirst?: boolean;
  customFocus?: string;
  linkedLongYoutubeId?: string;
}): string {
  const isMotion = studioMode === "MOTION";
  const safeSlug = (storySlug || "<active_video_slug>").trim();
  const rootDir = isMotion ? "motion_studio" : "google_flow";
  const folderPath = `./${rootDir}/${safeSlug}/shorts/`;
  const longRef = titleHi
    ? `"${titleHi}" (${safeSlug}${linkedLongYoutubeId ? `, YouTube ID: ${linkedLongYoutubeId}` : ""})`
    : `our active 16:9 long video (${safeSlug})`;
  const focusNote = customFocus.trim() ? ` Specific focus/topics: ${customFocus.trim()}.` : "";

  if (scriptFirst) {
    return [
      `ONLY write and show me the ${shortCount} **Linked 9:16 Viral Shorts** scripts FIRST — DO NOT generate any images, audio, or video yet (0 credits)!`,
      `1. Linked Folder & Manifest Lock: Keep all ${shortCount} Shorts strictly linked inside ${folderPath} (create subfolders short_01/..short_0${shortCount}/ with "video_kind": "SHORT", "aspect_ratio": "9:16", "linked_long_project": "${safeSlug}" and save the combined script at ${folderPath}shorts_${shortCount}_scripts.md — DO NOT create a disconnected standalone folder!).`,
      `2. Link to Long Video (Related Video Funnel): Every Short is linked to our parent 16:9 long video ${longRef}. Read ./VIRAL_SCRIPT_PLAYBOOK.md, ${isMotion ? "./AGENTS.md" : "./FLOW_AGENTS.md"}, and ./GEMINI.md first.`,
      `3. Write ${shortCount} completely distinct, high-retention 9:16 (38–55s, 90–130 spoken Pure Devanagari words each) viral Hindi scripts pulling the strongest hooks/moments from ${longRef} with instant 0:00 pattern-interrupt hooks, ${isMotion ? "Remotion 4 / HyperFrames kinetic editorial 9:16" : "9:16 fresh Nano Banana 3 / Manim / Remotion"} visual plan, 3-second comment challenge, and a natural Related Video CTA pointing back to the 16:9 long video.${focusNote}`,
      `4. Include the 5-Line Viral Retention Scoreboard + YPP-safe Shorts metadata (#shorts, <= 5 hashtags, Not Made for Kids, Related Video link reminder) and STOP for my approval before Stage 2.`,
    ].join("\n");
  }

  if (isMotion) {
    return [
      `Build the approved ${shortCount} **Linked 9:16 Remotion Shorts** for ${longRef} strictly inside ${folderPath} (short_01/..short_0${shortCount}/ with "studio_scope": "MOTION", "video_kind": "SHORT", "aspect_ratio": "9:16", "linked_long_project": "${safeSlug}").`,
      `Match the parent 16:9 video's color palette & editorial motion style using separated raw/ folders + studio-edit V6 on GPU 0 (9:16 safe zone x=64..940, y=190..1540), save permanent qa/ sheets, and update production_manifest.json linked_shorts[].${focusNote}`,
    ].join(" ");
  }

  return [
    `Start Stage 2 fresh 9:16 Nano Banana 3 visual sheets for the approved ${shortCount} Linked Shorts of ${longRef} inside ${folderPath} (short_01/..short_0${shortCount}/ with "linked_long_project": "${safeSlug}" — DO NOT create a separate top-level folder!).`,
    `Generate 100% fresh 9:16 (1080x1920) Nano Banana 3 start-frames with safe zones (x=64..940, y=190..1540), save QA sheets inside ${folderPath}, update production_manifest.json linked_shorts[], and PAUSE for my visual approval before spending any paid video credits.${focusNote}`,
  ].join(" ");
}

export function buildStandaloneShortPrompt({
  studioMode = "FLOW",
  topic = "",
  scriptFirst = true,
  customFocus = "",
}: {
  studioMode?: "FLOW" | "MOTION";
  topic?: string;
  scriptFirst?: boolean;
  customFocus?: string;
} = {}): string {
  const isMotion = studioMode === "MOTION";
  const rootDir = isMotion ? "motion_studio" : "google_flow";
  const cleanTopic = topic.trim();
  const focusNote = customFocus.trim() ? ` Extra direction: ${customFocus.trim()}.` : "";

  if (scriptFirst) {
    return [
      `ONLY write and show me a **Standalone 9:16 Viral Short** script FIRST — NOT linked to any long video (0 credits, do not render yet!).`,
      `1. Standalone Folder & Manifest Lock: Plan this as an independent top-level project inside ./${rootDir}/<YYYY-MM>_<short_slug>/ with "studio_scope": "${studioMode}", "video_kind": "SHORT", "aspect_ratio": "9:16", "linked_long_project": null${isMotion ? `, "engine": "REMOTION"` : ""} in production_manifest.json (ZERO Related Video link to any long video!).`,
      `2. Write a self-contained 40–55s (95–130 spoken Pure Devanagari words) scroll-stopping Hindi/Hinglish script with 3 instant 0:00 hook options, escalating curiosity beats, ${isMotion ? "Remotion 4 / HyperFrames 9:16 kinetic editorial motion graphics" : "9:16 Nano Banana 3 / Google Flow cinema shots"}, binary 1-word comment CTA, 5-Line Viral Retention Scoreboard, and YPP-safe Shorts metadata (#shorts, <= 5 hashtags).${focusNote}`,
      `3. STOP for my approval before Stage 2.`,
      cleanTopic ? `\nTopic: ${cleanTopic}` : `\nTopic: `,
    ].join("\n");
  }

  if (isMotion) {
    return [
      `Create and render a **Standalone 9:16 Remotion Short** (1080x1920, 30fps, 40–55s — independent, NOT linked to any long video) inside its own folder ./motion_studio/<YYYY-MM>_<short_slug>/ with "studio_scope": "MOTION", "video_kind": "SHORT", "aspect_ratio": "9:16", "engine": "REMOTION", "linked_long_project": null.`,
      `Use separated raw/ folders + raw/remotion_app/ + studio-edit V6 GPU 0 editing (safe zone x=64..940, y=190..1540, check watch_speed + qa/qa_master_12frames.jpg) and export final HD master to output/.${focusNote}`,
      cleanTopic ? `\nTopic: ${cleanTopic}` : `\nTopic: `,
    ].join("\n");
  }

  return [
    `Create Stage 1 & Stage 2 FREE 9:16 Nano Banana 3 sheets for a **Standalone 9:16 Short** (independent — NOT linked to any long video) inside its own top-level folder ./google_flow/<YYYY-MM>_<short_slug>/ with "video_kind": "SHORT", "aspect_ratio": "9:16", "linked_long_project": null.`,
    `Save permanent qa/ contact sheets (studio-qc-grid 9:16 safe area check) and PAUSE at Stage 3 for my approval before any paid video credits.${focusNote}`,
    cleanTopic ? `\nTopic: ${cleanTopic}` : `\nTopic: `,
  ].join("\n");
}

interface ParsedScriptData {
  titleHi: string;
  scenes: FlowProgressSceneDto[];
}

function cleanMd(str: string): string {
  return str
    .replace(/\*\*/g, "")
    .replace(/__/g, "")
    .replace(/`/g, "")
    .trim();
}

/**
 * Parses Hindi/English multi-scene 8s-part scripts from chat history (FLOW_ANALYZE / FLOW_PROMPT)
 * so all scenes & line-by-line parts appear in the hierarchical tracker immediately, even before
 * FLOW_VIDEO renders later scenes into `production_manifest.json`.
 */
function parseStoryScriptFromMessages(
  messages: ChatMessageDto[],
  allowNumberedMotionBeats = false
): ParsedScriptData | null {
  if (!messages || messages.length === 0) return null;

  const sceneMap = new Map<number, FlowProgressSceneDto>();
  let detectedTitle = "";

  // Scan assistant messages in chronological order so later script revisions override earlier ones
  for (const msg of messages) {
    if (msg.role !== "ASSISTANT" || !msg.content) continue;
    const text = msg.content;
    if (!/Part\s+\d+\.\d+/i.test(text)) continue;

    const lines = text.split(/\r?\n/);
    let currentSceneNum: number | null = null;
    let lastPart: FlowProgressPartDto | null = null;

    // Optional story title extraction (e.g., **शीर्षक:** ... or # **चतुर किसान...**)
    if (!detectedTitle) {
      const titleMatch = text.match(
        /(?:शीर्षक|Title|कहानी)\s*[:—–-]\s*\*?\*?([^\n*]{4,90})/i
      );
      if (titleMatch) {
        detectedTitle = cleanMd(titleMatch[1]);
      }
    }

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        lastPart = null;
        continue;
      }

      // Match Scene header: e.g. "**Scene 01 — रघु का खेत और झोपड़ी (6 Parts = 0:48)**"
      const cleanedLine = cleanMd(line.replace(/^#{1,4}\s*/, "").replace(/^[-*•]\s*/, ""));
      const sceneMatch = cleanedLine.match(
        /^Scene\s+(\d+)\s*[—–\-:]\s*(.+?)(?:\s*\(\s*\d+\s*Parts?[^)]*\))?$/i
      );
      if (sceneMatch) {
        const sNum = Number.parseInt(sceneMatch[1], 10);
        const sTitle = cleanMd(sceneMatch[2]).replace(/\s*\(\s*\d+\s*Parts?.*$/i, "").trim();
        currentSceneNum = sNum;
        lastPart = null;
        const sceneKey = `scene_${String(sNum).padStart(2, "0")}`;
        if (!sceneMap.has(sNum)) {
          sceneMap.set(sNum, {
            sceneKey,
            sceneNumber: sNum,
            title: sTitle || `Scene ${String(sNum).padStart(2, "0")}`,
            status: "pending",
            doneParts: 0,
            totalParts: 0,
            progressPct: 0,
            parts: [],
          });
        } else if (sTitle) {
          const existing = sceneMap.get(sNum)!;
          existing.title = sTitle;
        }
        continue;
      }

      // Match Part line:
      // e.g. "- **Part 1.1 [0:00–0:08]** `[NARRATOR]` `[HOOK]` घने जंगल में..."
      // or   "- **Part 1.4 [0:24–0:32]** `[DIALOGUE: रघु]` मीरा, आज भी..."
      const partMatch = cleanedLine.match(
        /^Part\s+(\d+)\.(\d+)\s*(?:\[([^\]]+)\])?\s*(.*)$/i
      );
      if (partMatch) {
        const sNum = Number.parseInt(partMatch[1], 10);
        const pNum = Number.parseInt(partMatch[2], 10);
        const timeRange = (partMatch[3] || "").trim();
        let rest = (partMatch[4] || "").trim();

        currentSceneNum = sNum;
        const sceneKey = `scene_${String(sNum).padStart(2, "0")}`;
        if (!sceneMap.has(sNum)) {
          sceneMap.set(sNum, {
            sceneKey,
            sceneNumber: sNum,
            title: `Scene ${String(sNum).padStart(2, "0")}`,
            status: "pending",
            doneParts: 0,
            totalParts: 0,
            progressPct: 0,
            parts: [],
          });
        }

        // Extract leading bracket tags like [NARRATOR], [DIALOGUE: रघु], [HOOK], [BUILD], [TWIST], [CTA]
        const tags: string[] = [];
        while (rest.startsWith("[")) {
          const closeIdx = rest.indexOf("]");
          if (closeIdx <= 0) break;
          tags.push(rest.slice(1, closeIdx).trim());
          rest = rest.slice(closeIdx + 1).trim();
        }
        // Strip leading colon/dash after tags
        rest = rest.replace(/^[:—–\-]\s*/, "").trim();

        let speakerKind: "NARRATOR" | "DIALOGUE" = "NARRATOR";
        let speakerName = "Narrator (Female)";
        let rawType = "NARRATOR";
        let beatTag = "";

        for (const t of tags) {
          if (/^dialogue/i.test(t)) {
            speakerKind = "DIALOGUE";
            rawType = t;
            speakerName = t.replace(/^dialogue\s*:?\s*/i, "").trim() || "Character";
          } else if (/^narrator/i.test(t)) {
            speakerKind = "NARRATOR";
            rawType = "NARRATOR";
            speakerName = "Narrator (Female)";
          } else if (!beatTag) {
            beatTag = t.toUpperCase();
          }
        }

        const partKey = `s${String(sNum).padStart(2, "0")}_p${String(pNum).padStart(2, "0")}`;
        const scene = sceneMap.get(sNum)!;
        const partObj: FlowProgressPartDto = {
          partKey,
          sceneNumber: sNum,
          partNumber: pNum,
          label: `Part ${sNum}.${pNum}`,
          timeRange: timeRange || "0:00–0:08",
          type: rawType,
          speakerKind,
          speakerName,
          tag: beatTag,
          spokenHindi: rest,
          status: "pending",
          stages: {
            script: "done",
            startFrame: "pending",
            flowVideo: "pending",
            audio: "pending",
            qa: "pending",
          },
        };

        const existingIdx = scene.parts.findIndex(
          (p) => p.sceneNumber === sNum && p.partNumber === pNum
        );
        if (existingIdx >= 0) {
          scene.parts[existingIdx] = partObj;
        } else {
          scene.parts.push(partObj);
        }
        lastPart = partObj;
        continue;
      }

      // Append wrapped continuation line belonging to the current Part (skip headings/rules/bullets)
      if (
        lastPart &&
        currentSceneNum !== null &&
        !/^(#{1,4}\s|[-*•]\s|\d+\.\s|---|\*\*(?:Step|Scene|Part|Note|Action|Approval))/i.test(line)
      ) {
        lastPart.spokenHindi = `${lastPart.spokenHindi} ${cleanMd(line)}`.trim();
      } else {
        lastPart = null;
      }
    }
  }

  const scenes = Array.from(sceneMap.values())
    .filter((s) => s.parts.length > 0)
    .sort((a, b) => a.sceneNumber - b.sceneNumber)
    .map((s) => {
      const sortedParts = [...s.parts].sort((a, b) => a.partNumber - b.partNumber);
      return {
        ...s,
        parts: sortedParts,
        totalParts: sortedParts.length,
      };
    });

  if (scenes.length > 0) {
    return { titleHi: detectedTitle, scenes };
  }

  // Fallback parser for numbered Motion Studio scripts (e.g., "1. [HOOK] ..." or "Scene 01 — ..." + numbered beats)
  if (!allowNumberedMotionBeats) return null;

  const beatLineRe =
    /^(\d+)\.\s*\[((?:HOOK|INTRO|SETUP|BUILD|CONFLICT|CLIMAX|TWIST|PROOF|STEP|SCENE|BODY|VALUE|SOLUTION|CTA|OUTRO|NARRATOR|DIALOGUE|VISUAL|DISCLAIMER)[^\]]*)\]\s*(.*)$/i;

  for (let idx = messages.length - 1; idx >= 0; idx--) {
    const msg = messages[idx];
    if (msg.role !== "ASSISTANT" || !msg.content) continue;
    const text = msg.content;
    const lines = text.split(/\r?\n/);
    const matchedBeats: Array<{
      sceneNum: number;
      sceneTitle: string;
      beatNum: number;
      tag: string;
      spoken: string;
    }> = [];
    let curSceneNum = 1;
    let curSceneTitle = "Motion Script Beats";
    let localTitle = detectedTitle;

    if (!localTitle) {
      const tMatch = text.match(/(?:शीर्षक|Title|Topic|Script)\s*[:—–-]\s*\*?\*?([^\n*]{4,90})/i);
      if (tMatch) localTitle = cleanMd(tMatch[1]);
    }

    for (const rawLine of lines) {
      const cleanedLine = cleanMd(
        rawLine
          .trim()
          .replace(/^#{1,4}\s*/, "")
          .replace(/^[-*•]\s*/, "")
      );
      if (!cleanedLine) continue;
      const scMatch = cleanedLine.match(/^Scene\s+(\d+)\s*[—–\-:]\s*(.+)$/i);
      if (scMatch) {
        curSceneNum = Number.parseInt(scMatch[1], 10);
        curSceneTitle = cleanMd(scMatch[2]);
        continue;
      }
      const bMatch = cleanedLine.match(beatLineRe);
      if (bMatch) {
        matchedBeats.push({
          sceneNum: curSceneNum,
          sceneTitle: curSceneTitle,
          beatNum: Number.parseInt(bMatch[1], 10),
          tag: bMatch[2].trim(),
          spoken: bMatch[3].replace(/^[:—–\-]\s*/, "").trim(),
        });
      }
    }

    if (matchedBeats.length >= 3) {
      const fallbackSceneMap = new Map<number, FlowProgressSceneDto>();
      for (const b of matchedBeats) {
        if (!fallbackSceneMap.has(b.sceneNum)) {
          fallbackSceneMap.set(b.sceneNum, {
            sceneKey: `scene_${String(b.sceneNum).padStart(2, "0")}`,
            sceneNumber: b.sceneNum,
            title: b.sceneTitle,
            status: "pending",
            doneParts: 0,
            totalParts: 0,
            progressPct: 0,
            parts: [],
          });
        }
        const sc = fallbackSceneMap.get(b.sceneNum)!;
        const pIdx = sc.parts.length + 1;
        const isDial = /^dialogue/i.test(b.tag);
        sc.parts.push({
          partKey: `s${String(b.sceneNum).padStart(2, "0")}_p${String(pIdx).padStart(2, "0")}`,
          sceneNumber: b.sceneNum,
          partNumber: pIdx,
          label: `Part ${b.sceneNum}.${pIdx}`,
          timeRange: `Beat ${b.beatNum}`,
          type: isDial ? b.tag : "NARRATOR",
          speakerKind: isDial ? "DIALOGUE" : "NARRATOR",
          speakerName: isDial
            ? b.tag.replace(/^dialogue\s*:?\s*/i, "").trim() || "Character"
            : "Voiceover",
          tag: isDial ? "" : b.tag.toUpperCase(),
          spokenHindi: b.spoken,
          status: "pending",
          stages: {
            script: "done",
            startFrame: "pending",
            flowVideo: "pending",
            audio: "pending",
            qa: "pending",
          },
        });
      }
      const built = Array.from(fallbackSceneMap.values())
        .sort((a, b) => a.sceneNumber - b.sceneNumber)
        .map((s) => ({ ...s, totalParts: s.parts.length }));
      return { titleHi: localTitle, scenes: built };
    }
  }

  return null;
}

function StatusCircle({
  status,
  size = "sm",
}: {
  status: FlowProgressStatus;
  size?: "xs" | "sm" | "md";
}) {
  const cls =
    size === "xs" ? "h-3 w-3" : size === "md" ? "h-4 w-4" : "h-3.5 w-3.5";
  if (status === "done") {
    return <CheckCircle2 className={`${cls} shrink-0 text-emerald-400`} />;
  }
  if (status === "in_progress") {
    return <Loader2 className={`${cls} shrink-0 animate-spin text-indigo-400`} />;
  }
  if (status === "failed") {
    return <AlertCircle className={`${cls} shrink-0 text-rose-400`} />;
  }
  return <Circle className={`${cls} shrink-0 text-zinc-600`} />;
}

function MiniProgressBar({
  pct,
  status,
}: {
  pct: number;
  status: FlowProgressStatus;
}) {
  const safePct = Math.max(0, Math.min(100, Math.round(pct)));
  const fill =
    status === "done"
      ? "bg-emerald-500"
      : status === "failed"
      ? "bg-rose-500"
      : status === "in_progress"
      ? "bg-gradient-to-r from-indigo-500 to-cyan-400"
      : "bg-indigo-500/80";
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800/90">
      <div
        className={`h-full rounded-full transition-all duration-500 ${fill}`}
        style={{ width: `${safePct}%` }}
      />
    </div>
  );
}

interface NextBatchRecommendation {
  label: string;
  sublabel: string;
  estCredits: number;
  prompt: string;
}

function buildNextBatchRecommendations(
  titleHi: string,
  storySlug: string,
  scenes: FlowProgressSceneDto[],
  creditsPerPart: number,
  isMotion = false
): { primary: NextBatchRecommendation | null; secondary: NextBatchRecommendation | null } {
  const incompleteScenes = scenes.filter((s) => s.doneParts < s.totalParts);
  if (incompleteScenes.length === 0) return { primary: null, secondary: null };

  const first = incompleteScenes[0];
  const pendingInFirst = first.parts.filter((p) => p.status !== "done");
  const doneInFirst = first.parts.filter((p) => p.status === "done");
  const sNumStr = String(first.sceneNumber).padStart(2, "0");

  const firstPartLabels = pendingInFirst.map((p) => `${p.sceneNumber}.${p.partNumber}`);
  const firstRange =
    firstPartLabels.length === 1
      ? `Part ${firstPartLabels[0]}`
      : `Parts ${firstPartLabels[0]}–${firstPartLabels[firstPartLabels.length - 1]}`;

  if (isMotion) {
    const primaryPrompt =
      doneInFirst.length > 0
        ? `Continue Motion Studio project "${titleHi}" (${storySlug || "active workspace"}): REUSE locked visual theme, existing audio/voice_dry_reusable.m4a + timings.json (0 ElevenLabs credits if narration unchanged), and completed ${doneInFirst
            .map((p) => p.partKey)
            .join(", ")}. Render remaining Scene ${sNumStr} (${firstRange}), save permanent QA contact sheets in qa/, update production_manifest.json live after each part, and verify zero text overlap or blank frames.`
        : `Continue Motion Studio project "${titleHi}" (${storySlug || "active workspace"}): REUSE locked bible/style sheets & preview frames inside motion_studio/${storySlug || "<slug>"}/. Render Scene ${sNumStr} — "${first.title}" (${firstRange}, ${pendingInFirst.length} parts) with high-retention kinetic motion/3D visuals, synced ElevenLabs audio & SFX/BGM, permanent qa/ contact sheets, and live production_manifest.json updates.`;

    const primary: NextBatchRecommendation = {
      label:
        doneInFirst.length > 0
          ? `Continue Scene ${sNumStr} (${firstRange})`
          : `Render Scene ${sNumStr} (${firstRange})`,
      sublabel: `${pendingInFirst.length} parts`,
      estCredits: 0,
      prompt: primaryPrompt,
    };

    let secondary: NextBatchRecommendation | null = null;
    if (incompleteScenes.length > 1) {
      const nextScene = incompleteScenes[1];
      const nextNumStr = String(nextScene.sceneNumber).padStart(2, "0");
      secondary = {
        label: `Render All Remaining`,
        sublabel: `${incompleteScenes.length} scenes`,
        estCredits: 0,
        prompt: `Continue Motion Studio project "${titleHi}" (${storySlug || "active workspace"}): Render all remaining scenes (starting from Scene ${sNumStr} through Scene ${String(incompleteScenes[incompleteScenes.length - 1].sceneNumber).padStart(2, "0")}) using locked visual sheets & timings, save permanent qa/ contact sheets (including qa/qa_master_12frames.jpg), update production_manifest.json live, and export final HD master to output/ for Google Drive upload (starting with Scene ${sNumStr} & Scene ${nextNumStr}).`,
      };
    }
    return { primary, secondary };
  }

  const primaryPrompt =
    doneInFirst.length > 0
      ? `Continue current 16:9 story "${titleHi}" (${storySlug || "active workspace"}): REUSE existing locked Character/Environment sheets and completed ${doneInFirst
          .map((p) => p.partKey)
          .join(", ")}. Generate remaining Scene ${sNumStr} (${firstRange}: ${pendingInFirst
          .map((p) => `${p.label} [${p.type}]`)
          .join(", ")}) with smooth last-frame continuity, hybrid audio (Female ElevenLabs Narrator ONLY for [NARRATOR] parts + preserve native Flow character voices/SFX AS-IS for [DIALOGUE] parts + ducked BGM), run 4-frame QA, update production_manifest.json live after each part, and stitch updated Scene ${sNumStr} preview.`
      : `Continue current 16:9 story "${titleHi}" (${storySlug || "active workspace"}): REUSE existing locked Character/Environment Bible & sheets. Generate Scene ${sNumStr} — "${first.title}" (${firstRange}, ${pendingInFirst.length} x 8s parts) with smooth last-frame continuity, hybrid audio (Female ElevenLabs Narrator for [NARRATOR] + native Flow voices/SFX AS-IS for [DIALOGUE] + ducked BGM), update production_manifest.json live on every part, and run 4-frame QA.`;

  const primary: NextBatchRecommendation = {
    label:
      doneInFirst.length > 0
        ? `Continue Scene ${sNumStr} (${firstRange})`
        : `Generate Scene ${sNumStr} (${firstRange})`,
    sublabel: `${pendingInFirst.length} parts`,
    estCredits: pendingInFirst.length * creditsPerPart,
    prompt: primaryPrompt,
  };

  let secondary: NextBatchRecommendation | null = null;
  if (doneInFirst.length > 0 && incompleteScenes.length > 1) {
    const nextScene = incompleteScenes[1];
    const nextPending = nextScene.parts.filter((p) => p.status !== "done");
    const totalBatchParts = pendingInFirst.length + nextPending.length;
    const nextNumStr = String(nextScene.sceneNumber).padStart(2, "0");
    secondary = {
      label: `+ Scene ${nextNumStr}`,
      sublabel: `${totalBatchParts} parts`,
      estCredits: totalBatchParts * creditsPerPart,
      prompt: `Continue current 16:9 story "${titleHi}" (${storySlug || "active workspace"}): REUSE existing locked Character/Environment Bible & sheets and completed ${doneInFirst
        .map((p) => p.partKey)
        .join(", ")}. Finish Scene ${sNumStr} (${firstRange}) AND generate full Scene ${nextNumStr} — "${nextScene.title}" (Parts ${nextScene.sceneNumber}.1–${nextScene.sceneNumber}.${nextPending.length}) with smooth last-frame continuity, hybrid audio (Female ElevenLabs Narrator for [NARRATOR] + native Flow character voices/SFX AS-IS for [DIALOGUE] + ducked BGM), live production_manifest.json progress updates after every 8s part, and 4-frame QA.`,
    };
  }

  return { primary, secondary };
}

function SheetImage({
  src,
  fallbackSrc,
  alt,
  className = "h-full w-full object-cover",
}: {
  src: string;
  fallbackSrc?: string;
  alt: string;
  className?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [useFallback, setUseFallback] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const baseSrc = useFallback && fallbackSrc ? fallbackSrc : src;
  const effectiveSrc = attempt === 0 ? baseSrc : `${baseSrc}${baseSrc.includes("?") ? "&" : "?"}r=${attempt}`;

  return (
    <div className="relative h-full w-full bg-zinc-950">
      {!loaded && !failed && (
        <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/90">
          <Loader2 className="h-4 w-4 animate-spin text-amber-400/80" />
        </div>
      )}
      {failed ? (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setFailed(false);
            setLoaded(false);
            setUseFallback(false);
            setAttempt((a) => a + 1);
          }}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-zinc-950 text-[10px] text-zinc-400 hover:text-amber-200"
        >
          <AlertCircle className="h-4 w-4 text-amber-400" />
          <span>Tap to reload image</span>
        </div>
      ) : (
        <img
          key={`${useFallback ? "fb" : "pri"}-${attempt}-${baseSrc}`}
          src={effectiveSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (!useFallback && fallbackSrc && fallbackSrc !== src) {
              setUseFallback(true);
              setAttempt(0);
            } else if (attempt < 1) {
              setTimeout(() => setAttempt((a) => a + 1), 1000);
            } else {
              setFailed(true);
            }
          }}
          className={`${className} transition-opacity duration-200 ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      )}
    </div>
  );
}

export function FlowProgressPanel({
  studioMode,
  conversationId = null,
  progress,
  selectedProjectRelDir = null,
  switchingVideo = false,
  onSelectVideo,
  messages,
  extraScriptMessages = [],
  isRunning,
  onQuickPrompt,
  onSendPrompt,
  canSendNow = false,
  openThumbModalSignal = 0,
  openShortsModalSignal = 0,
  openSheetsModalSignal = 0,
  defaultExpanded = false,
  embeddedInModal = false,
}: {
  studioMode?: "FLOW" | "MOTION";
  conversationId?: string | null;
  progress: FlowProgressSnapshotDto | null;
  selectedProjectRelDir?: string | null;
  switchingVideo?: boolean;
  onSelectVideo?: (projectRelDir: string | null) => void;
  messages: ChatMessageDto[];
  extraScriptMessages?: ChatMessageDto[];
  isRunning: boolean;
  onQuickPrompt?: (prompt: string, notice: string) => void;
  onSendPrompt?: (prompt: string) => void;
  canSendNow?: boolean;
  openThumbModalSignal?: number;
  openShortsModalSignal?: number;
  openSheetsModalSignal?: number;
  defaultExpanded?: boolean;
  embeddedInModal?: boolean;
}) {
  const effectiveMode: "FLOW" | "MOTION" =
    studioMode || (progress?.studioScope === "MOTION" ? "MOTION" : "FLOW");
  const isMotion = effectiveMode === "MOTION";
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>("production");
  const [videoSwitcherOpen, setVideoSwitcherOpen] = useState(false);
  const [videoSearch, setVideoSearch] = useState("");
  const [videoKindFilter, setVideoKindFilter] = useState<ProjectKindFilter>("all");
  const [shortsLinkFilter, setShortsLinkFilter] = useState<ShortsLinkFilter>("all");
  const [shortsCreateMode, setShortsCreateMode] = useState<"linked" | "standalone">("linked");
  const [selectedParentLongSlug, setSelectedParentLongSlug] = useState<string>("");
  const [standaloneTopic, setStandaloneTopic] = useState("");
  const [stepsExpanded, setStepsExpanded] = useState(false);
  const [expandedScenes, setExpandedScenes] = useState<Record<number, boolean>>({ 1: true });
  const [expandedParts, setExpandedParts] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<PartFilter>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sheetsTab, setSheetsTab] = useState<SheetGalleryTab>("characters");
  const [lightboxList, setLightboxList] = useState<LightboxImageItem[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number>(0);
  const [triggeringDriveSync, setTriggeringDriveSync] = useState(false);
  const [driveSyncMsg, setDriveSyncMsg] = useState<string | null>(null);
  const [selectedThumbIdx, setSelectedThumbIdx] = useState(0);
  const [thumbComposerOpen, setThumbComposerOpen] = useState(false);
  const [thumbVariantCount, setThumbVariantCount] = useState<1 | 2>(1);
  const [thumbIncludeText, setThumbIncludeText] = useState(true);
  const [thumbHeadline, setThumbHeadline] = useState("");
  const [thumbCustomDir, setThumbCustomDir] = useState("");
  const [shortsComposerOpen, setShortsComposerOpen] = useState(false);
  const [shortsCount, setShortsCount] = useState<2 | 3 | 4>(4);
  const [shortsScriptFirst, setShortsScriptFirst] = useState(true);
  const [shortsCustomFocus, setShortsCustomFocus] = useState("");
  const [directorModalOpen, setDirectorModalOpen] = useState(false);
  const [partCameraChoice, setPartCameraChoice] = useState<Record<string, string>>({});

  useEffect(() => {
    if (openThumbModalSignal > 0) {
      setThumbHeadline((prev) => prev || progress?.titleHi || "");
      setWorkspaceTab("thumbnail");
      setThumbComposerOpen(true);
    }
  }, [openThumbModalSignal, progress?.titleHi]);

  useEffect(() => {
    if (openShortsModalSignal > 0) {
      setWorkspaceTab("shorts");
      setShortsComposerOpen(true);
    }
  }, [openShortsModalSignal]);

  useEffect(() => {
    if (openSheetsModalSignal > 0) {
      setWorkspaceTab("sheets");
      const hasQa = (progress?.qaSheets?.length || 0) > 0;
      const hasChars = (progress?.characters?.length || 0) > 0;
      const hasEnvs = (progress?.environments?.length || 0) > 0;
      if (hasQa) setSheetsTab("qa");
      else if (hasChars) setSheetsTab("characters");
      else if (hasEnvs) setSheetsTab("environments");
      else setSheetsTab("frames");
    }
  }, [openSheetsModalSignal, progress?.qaSheets?.length, progress?.characters?.length, progress?.environments?.length]);

  // Never leave creator staring at an empty Characters(0) screen when QA sheets exist (e.g. Pure-3D V9!)
  useEffect(() => {
    if (workspaceTab !== "sheets") return;
    const qaCnt = progress?.qaSheets?.length || 0;
    const chCnt = progress?.characters?.length || 0;
    const envCnt = progress?.environments?.length || 0;
    const countByTab: Record<SheetGalleryTab, number> = {
      characters: chCnt,
      environments: envCnt,
      frames: progress?.startFramesDone || 0,
      qa: qaCnt,
    };
    if (countByTab[sheetsTab] === 0) {
      if (qaCnt > 0) setSheetsTab("qa");
      else if (chCnt > 0) setSheetsTab("characters");
      else if (envCnt > 0) setSheetsTab("environments");
      else if ((progress?.startFramesDone || 0) > 0) setSheetsTab("frames");
    }
  }, [workspaceTab, sheetsTab, progress?.qaSheets?.length, progress?.characters?.length, progress?.environments?.length, progress?.startFramesDone]);

  useEffect(() => {
    if (lightboxList.length === 0) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setLightboxList([]);
      } else if (e.key === "ArrowLeft" && lightboxList.length > 1) {
        setLightboxIdx((i) => (i - 1 + lightboxList.length) % lightboxList.length);
      } else if (e.key === "ArrowRight" && lightboxList.length > 1) {
        setLightboxIdx((i) => (i + 1) % lightboxList.length);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxList.length]);

  const driveSync = progress?.driveSync ?? null;
  const isDriveSyncing = Boolean(triggeringDriveSync || driveSync?.syncing);

  async function handleTriggerDriveSync() {
    if (!conversationId || isDriveSyncing) return;
    setTriggeringDriveSync(true);
    setDriveSyncMsg(null);
    try {
      await conversationsApi.syncFlowDrive(conversationId, true);
      setDriveSyncMsg("Syncing organized folder to Google Drive...");
      setTimeout(() => setDriveSyncMsg(null), 5000);
    } catch (err) {
      setDriveSyncMsg(err instanceof Error ? err.message : "Could not trigger Drive sync");
    } finally {
      setTriggeringDriveSync(false);
    }
  }

  const availableVideos: FlowProgressVideoOptionDto[] = progress?.availableVideos || [];
  const isViewingArchivedVideo = Boolean(
    selectedProjectRelDir && progress && progress.isLatestVideo === false
  );

  useEffect(() => {
    setSelectedThumbIdx(0);
  }, [progress?.projectRelDir, progress?.storySlug]);

  useEffect(() => {
    setVideoSwitcherOpen(false);
    setVideoSearch("");
  }, [conversationId, effectiveMode]);

  const merged = useMemo(() => {
    const allMsgs = [...extraScriptMessages, ...messages];
    // Never merge the newest chat transcript onto an older video switched from the Video Switcher!
    const parsed = isViewingArchivedVideo
      ? null
      : parseStoryScriptFromMessages(allMsgs, isMotion);
    if (!progress && !parsed) return null;

    // Build merged scenes map (manifest takes priority for status/telemetry; script supplies all planned scenes & Hindi lines)
    const sceneMap = new Map<number, FlowProgressSceneDto>();

    if (parsed) {
      for (const sc of parsed.scenes) {
        sceneMap.set(sc.sceneNumber, {
          ...sc,
          parts: sc.parts.map((p) => ({ ...p, stages: { ...p.stages } })),
        });
      }
    }

    if (progress?.scenes) {
      for (const mSc of progress.scenes) {
        const existing = sceneMap.get(mSc.sceneNumber);
        if (!existing) {
          sceneMap.set(mSc.sceneNumber, {
            ...mSc,
            parts: mSc.parts.map((p) => ({ ...p, stages: { ...p.stages } })),
          });
        } else {
          const partByNum = new Map<number, FlowProgressPartDto>();
          for (const sp of existing.parts) {
            partByNum.set(sp.partNumber, sp);
          }
          for (const mp of mSc.parts) {
            const sp = partByNum.get(mp.partNumber);
            if (!sp) {
              partByNum.set(mp.partNumber, { ...mp, stages: { ...mp.stages } });
            } else {
              partByNum.set(mp.partNumber, {
                ...sp,
                ...mp,
                timeRange: mp.timeRange || sp.timeRange,
                tag: mp.tag || sp.tag,
                spokenHindi: mp.spokenHindi || sp.spokenHindi,
                speakerKind: mp.speakerKind || sp.speakerKind,
                speakerName: mp.speakerName || sp.speakerName,
                stages: {
                  script: "done",
                  startFrame: mp.stages?.startFrame || sp.stages.startFrame,
                  flowVideo: mp.stages?.flowVideo || sp.stages.flowVideo,
                  audio: mp.stages?.audio || sp.stages.audio,
                  qa: mp.stages?.qa || sp.stages.qa,
                },
              });
            }
          }
          const mergedParts = Array.from(partByNum.values()).sort(
            (a, b) => a.partNumber - b.partNumber
          );
          const doneParts = mergedParts.filter((p) => p.status === "done").length;
          const activeParts = mergedParts.filter((p) => p.status === "in_progress").length;
          const totalParts = mergedParts.length;
          const status: FlowProgressStatus =
            totalParts > 0 && doneParts >= totalParts
              ? "done"
              : activeParts > 0 || doneParts > 0
              ? "in_progress"
              : mSc.status;
          sceneMap.set(mSc.sceneNumber, {
            ...existing,
            ...mSc,
            title: mSc.title && !/^Scene \d+$/i.test(mSc.title) ? mSc.title : existing.title,
            parts: mergedParts,
            doneParts,
            totalParts,
            progressPct: totalParts > 0 ? Math.round((doneParts / totalParts) * 100) : 0,
            status,
          });
        }
      }
    }

    const scenes = Array.from(sceneMap.values()).sort((a, b) => a.sceneNumber - b.sceneNumber);
    const totalPartsInTree = scenes.reduce((acc, s) => acc + s.totalParts, 0);
    const completedParts = scenes.reduce((acc, s) => acc + s.doneParts, 0);
    const activeParts = scenes.reduce(
      (acc, s) => acc + s.parts.filter((p) => p.status === "in_progress").length,
      0
    );
    const totalScenesPlanned = Math.max(scenes.length, progress?.totalScenesPlanned || 0);
    const totalPartsPlanned = Math.max(totalPartsInTree, progress?.totalPartsPlanned || 0);
    const overallPct =
      totalPartsPlanned > 0 ? Math.round((completedParts / totalPartsPlanned) * 100) : 0;

    const characters: FlowProgressCharacterDto[] = progress?.characters || [];
    const environments: FlowProgressEnvironmentDto[] = progress?.environments || [];
    const qaSheets: FlowProgressQaSheetDto[] = progress?.qaSheets || [];
    const thumbnails: FlowProgressThumbnailDto[] = progress?.thumbnails || [];
    const linkedShorts: FlowProgressLinkedShortDto[] = progress?.linkedShorts || [];
    const standaloneShorts: FlowProgressLinkedShortDto[] = progress?.standaloneShorts || [];
    const linkedLongYoutubeId: string = progress?.linkedLongYoutubeId || "";
    const linkedShortsScriptRelPath: string | null = progress?.linkedShortsScriptRelPath || null;
    const inferredVideoKind: "LONG" | "SHORT" =
      progress?.videoKind ||
      (/16:9|1920\s*[x×]\s*1080/i.test(progress?.format || "")
        ? "LONG"
        : /9:16|1080\s*[x×]\s*1920/i.test(progress?.format || "")
        ? "SHORT"
        : isMotion
        ? "SHORT"
        : "LONG");
    const inferredLinkMode: "linked" | "standalone" | null =
      progress?.linkMode !== undefined
        ? progress.linkMode
        : inferredVideoKind === "SHORT"
        ? progress?.linkedLongSlug
          ? "linked"
          : "standalone"
        : null;
    const inferredEngine =
      progress?.engine ||
      (isMotion ? (inferredVideoKind === "LONG" ? "REMOTION" : "REMOTION_MOTION") : progress?.model || "VEO_3_1_LITE");

    const fallbackSteps: FlowProgressStepDto[] = isMotion
      ? [
          {
            id: 1,
            key: "script",
            title: "Script & Visual Theme Bible",
            status: totalPartsPlanned > 0 ? "done" : "in_progress",
            detail: `${totalScenesPlanned} Scenes • ${totalPartsPlanned} Parts (0 cr)`,
            doneCount: totalPartsPlanned > 0 ? 1 : 0,
            totalCount: 1,
            progressPct: totalPartsPlanned > 0 ? 100 : 0,
          },
          {
            id: 2,
            key: "visual_previews",
            title: "Style Sheets & Scene Previews",
            status: "pending",
            detail: "Waiting for Step 2 visual previews & QA sheets (0 cr)",
            doneCount: 0,
            totalCount: Math.max(1, totalPartsPlanned),
            progressPct: 0,
          },
          {
            id: 3,
            key: "review_gate",
            title: "User QA Review Checkpoint",
            status: "pending",
            detail: "Inspect Sheets & Preview frames before full render",
            doneCount: 0,
            totalCount: 1,
            progressPct: 0,
          },
          {
            id: 4,
            key: "voiceover",
            title: "ElevenLabs Voiceover & Timings",
            status: "pending",
            detail: "Reusable voice_dry_reusable.m4a + timings.json",
            doneCount: 0,
            totalCount: 1,
            progressPct: 0,
          },
          {
            id: 5,
            key: "motion_render",
            title: "Scene-by-Scene Motion Render",
            status: "pending",
            detail: `0/${totalPartsPlanned} parts rendered`,
            doneCount: 0,
            totalCount: Math.max(1, totalPartsPlanned),
            progressPct: 0,
          },
          {
            id: 6,
            key: "delivery",
            title: "Audio Mix, 12-Frame QA & Drive Upload",
            status: "pending",
            detail: "-16 to -14 LUFS master + permanent qa/ + Drive",
            doneCount: 0,
            totalCount: 1,
            progressPct: 0,
          },
        ]
      : [
          {
            id: 1,
            key: "script",
            title: "Story Arc & 8s-Part Script",
            status: totalPartsPlanned > 0 ? "done" : "in_progress",
            detail: `${totalScenesPlanned} Scenes • ${totalPartsPlanned} Parts (0 cr)`,
            doneCount: totalPartsPlanned > 0 ? 1 : 0,
            totalCount: 1,
            progressPct: totalPartsPlanned > 0 ? 100 : 0,
          },
          {
            id: 2,
            key: "bible",
            title: "Character & Environment Sheets",
            status: "pending",
            detail: "Waiting for Step 2 (FREE 0 cr)",
            doneCount: 0,
            totalCount: 1,
            progressPct: 0,
          },
          {
            id: 3,
            key: "start_frames",
            title: "Camera Plan & Start Frames",
            status: "pending",
            detail: `0/${totalPartsPlanned} Start Frames (FREE 0 cr)`,
            doneCount: 0,
            totalCount: totalPartsPlanned,
            progressPct: 0,
          },
          {
            id: 4,
            key: "pilot_scene",
            title: "Pilot Scene 01 Preview",
            status: "pending",
            detail: "Waiting for Scene 01",
            doneCount: 0,
            totalCount: scenes[0]?.totalParts || 6,
            progressPct: 0,
          },
          {
            id: 5,
            key: "batch_scenes",
            title: "Scene-by-Scene Generation",
            status: "pending",
            detail: `0/${totalPartsPlanned} clips rendered`,
            doneCount: 0,
            totalCount: totalPartsPlanned,
            progressPct: 0,
          },
          {
            id: 6,
            key: "hybrid_audio",
            title: "Hybrid Audio Mix & 16:9 Stitch",
            status: "pending",
            detail: "Female ElevenLabs Narrator + Native Dialogue + BGM",
            doneCount: 0,
            totalCount: 1,
            progressPct: 0,
          },
          {
            id: 7,
            key: "delivery",
            title: "Final QA, Drive & YouTube SEO",
            status: "pending",
            detail: "Waiting for full-film stitch",
            doneCount: 0,
            totalCount: 1,
            progressPct: 0,
          },
        ];

    const steps: FlowProgressStepDto[] =
      progress?.steps && progress.steps.length > 0 ? progress.steps : fallbackSteps;

    const doneStepsCount = steps.filter((s) => s.status === "done").length;
    const activeStep =
      steps.find((s) => s.status === "in_progress") ||
      steps.find((s) => s.status === "pending") ||
      steps[steps.length - 1];

    const titleHi =
      progress?.titleHi ||
      parsed?.titleHi ||
      (isMotion ? "Motion Studio Production" : "16:9 Story Production");
    const storySlug = progress?.storySlug || "";
    const creditsPerPart = isMotion
      ? progress?.creditsPerPart || 0
      : progress?.creditsPerPart || 500;
    const totalCreditsUsed = progress?.totalCreditsUsed || 0;
    const model = progress?.model || (isMotion ? "MOTION_STUDIO" : "VEO_3_1_LITE");
    const liveActive = Boolean(isRunning || progress?.isTurnRunning || activeParts > 0);
    const overallStatus: FlowProgressStatus =
      totalPartsPlanned > 0 && completedParts >= totalPartsPlanned
        ? "done"
        : liveActive
        ? "in_progress"
        : completedParts > 0
        ? "in_progress"
        : "pending";

    return {
      titleHi,
      titleEn: progress?.titleEn || "",
      storySlug,
      videoKind: inferredVideoKind,
      linkMode: inferredLinkMode,
      linkedLongSlug: progress?.linkedLongSlug || "",
      linkedLongTitle: progress?.linkedLongTitle || "",
      engine: inferredEngine,
      format: progress?.format || (inferredVideoKind === "LONG" ? "16:9 (1920x1080, 30fps)" : "9:16 (1080x1920, 30fps)"),
      model,
      creditsPerPart,
      totalCreditsUsed,
      remainingCredits: progress?.remainingCredits ?? null,
      totalScenesPlanned,
      totalPartsPlanned,
      completedParts,
      activeParts,
      overallPct,
      overallStatus,
      liveActive,
      steps,
      doneStepsCount,
      activeStep,
      characters,
      environments,
      qaSheets,
      thumbnails,
      linkedShorts,
      standaloneShorts,
      linkedLongYoutubeId,
      linkedShortsScriptRelPath,
      scenes,
      hasManifest: Boolean(progress),
    };
  }, [progress, messages, extraScriptMessages, isRunning, isMotion, isViewingArchivedVideo]);

  // Prefer fast Google Drive preview URL (direct GCP -> Drive fiber + RAM/browser cache)
  // whenever synced, with automatic fallback to local worker flow-asset endpoint.
  const resolveImageUrls = (
    relPath?: string | null,
    mtimeMs?: number | null,
    driveFileId?: string | null
  ): { primary: string; fallback: string; driveViewUrl?: string } => {
    if (!conversationId) return { primary: "", fallback: "" };
    const workerUrl = relPath ? conversationsApi.flowAssetUrl(conversationId, relPath, mtimeMs) : "";
    const cleanDriveId = (driveFileId || "").trim();
    if (cleanDriveId) {
      return {
        primary: conversationsApi.flowDriveImageUrl(conversationId, cleanDriveId, mtimeMs),
        fallback: workerUrl,
        driveViewUrl: `https://drive.google.com/file/d/${encodeURIComponent(cleanDriveId)}/view`,
      };
    }
    return { primary: workerUrl, fallback: "" };
  };

  if (!merged) {
    if (isMotion) {
      return (
        <div className="flex h-full items-center justify-center overflow-y-auto p-4 sm:p-8">
          <div className="studio-card w-full max-w-2xl space-y-5 rounded-3xl p-6 text-center sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/40 bg-violet-500/15 text-violet-300">
              <Film className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                <span>Remotion 4 • GPU 0 • Long &amp; Short Studio</span>
              </div>
              <h3 className="text-lg font-extrabold tracking-tight text-white">
                Motion Studio Workspace
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                Build 16:9 Remotion Long Videos (8–15 min) OR 9:16 Viral Shorts — either linked to a Long Video funnel or completely Standalone.
              </p>
            </div>
            {(onQuickPrompt || onSendPrompt) && (
              <div className="grid grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() =>
                    onQuickPrompt?.(
                      buildMotionRemotionLongPrompt({ scriptFirst: true }),
                      "Loaded 16:9 Remotion Long Video prompt — add your topic & tap Send!"
                    )
                  }
                  className="studio-gold-glow flex flex-col justify-between gap-2 rounded-2xl border border-amber-300/45 bg-amber-400/12 p-3.5 transition hover:bg-amber-400/20"
                >
                  <div className="flex items-center justify-between gap-1">
                    <Monitor className="h-4 w-4 text-amber-300" />
                    <span className="rounded-full bg-amber-300 px-1.5 py-0.5 text-[9px] font-extrabold text-zinc-950">
                      16:9 LONG
                    </span>
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-white">Remotion Long Video</div>
                    <div className="mt-0.5 text-[10px] text-zinc-400">8–15 min widescreen + thumbnail</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onQuickPrompt?.(
                      buildStandaloneShortPrompt({ studioMode: "MOTION", scriptFirst: true }),
                      "Loaded Standalone 9:16 Short prompt — add your topic & tap Send!"
                    )
                  }
                  className="flex flex-col justify-between gap-2 rounded-2xl border border-violet-400/40 bg-violet-500/12 p-3.5 transition hover:bg-violet-500/20"
                >
                  <div className="flex items-center justify-between gap-1">
                    <Smartphone className="h-4 w-4 text-violet-300" />
                    <span className="rounded-full bg-violet-500/30 px-1.5 py-0.5 text-[9px] font-bold text-violet-200">
                      STANDALONE
                    </span>
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-white">Standalone 9:16 Short</div>
                    <div className="mt-0.5 text-[10px] text-zinc-400">Independent viral Reel/Short</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onQuickPrompt?.(
                      buildLinkedShortsPrompt({ studioMode: "MOTION", shortCount: 3, scriptFirst: true }),
                      "Loaded Linked 9:16 Shorts prompt — tap Send!"
                    )
                  }
                  className="flex flex-col justify-between gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-500/12 p-3.5 transition hover:bg-emerald-500/20"
                >
                  <div className="flex items-center justify-between gap-1">
                    <Link2 className="h-4 w-4 text-emerald-300" />
                    <span className="rounded-full bg-emerald-500/25 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200">
                      LINKED
                    </span>
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-white">Linked Shorts Funnel</div>
                    <div className="mt-0.5 text-[10px] text-zinc-400">Tie 9:16 Shorts to a Long Video</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      );
    }
    if (!onQuickPrompt && !onSendPrompt) return null;
    return (
      <>
        <div className="flex h-full items-center justify-center overflow-y-auto p-4 sm:p-8">
          <div className="studio-card w-full max-w-xl space-y-5 rounded-3xl p-6 text-center sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-300/40 bg-amber-400/15 text-amber-300">
              <Clapperboard className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                <span>GPU 0 • v4 Cinema Pipeline</span>
              </div>
              <h3 className="text-lg font-extrabold tracking-tight text-white">
                Google Flow PRO Studio
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                Launch a new 16:9 or 9:16 production with locked 2-Tier Cast Sheets, Empty Location Plates, Camera Angles, YouTube Thumbnails (Nano Banana Pro), and Linked Shorts Funnel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDirectorModalOpen(true)}
              className="studio-gold-glow inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-400 to-amber-300 px-5 py-3 text-xs font-extrabold text-zinc-950 transition hover:brightness-105 sm:w-auto"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>Open Director Studio (FREE 0 cr Images)</span>
            </button>
          </div>
        </div>
        <FlowDirectorModal
          open={directorModalOpen}
          onClose={() => setDirectorModalOpen(false)}
          canSendNow={canSendNow}
          onQuickPrompt={onQuickPrompt}
          onSendPrompt={onSendPrompt}
        />
      </>
    );
  }

  const charItems: LightboxImageItem[] = merged.characters
    .filter((ch) => Boolean(ch.imageRelPath || ch.driveFileId))
    .map((ch) => {
      const urls = resolveImageUrls(ch.imageRelPath, ch.imageMtimeMs, ch.driveFileId);
      return {
        id: ch.id,
        title: ch.nameHi,
        subtitle: ch.nameEn && ch.nameEn !== ch.nameHi ? `${ch.nameEn}${ch.role ? ` • ${ch.role}` : ""}` : ch.role || ch.id,
        description: [ch.faceHairLock, ch.wardrobeLock].filter(Boolean).join(" — "),
        url: urls.primary,
        fallbackUrl: urls.fallback,
        driveViewUrl: urls.driveViewUrl,
        fixPrompt: `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY character sheet "${ch.id}" (${ch.nameHi} / ${ch.nameEn}) for 0 credits (keep all other character/environment sheets untouched). Fix needed: `,
      };
    });

  const envItems: LightboxImageItem[] = merged.environments
    .filter((env) => Boolean(env.imageRelPath || env.driveFileId))
    .map((env) => {
      const urls = resolveImageUrls(env.imageRelPath, env.imageMtimeMs, env.driveFileId);
      return {
        id: env.id,
        title: env.nameHi,
        subtitle: env.nameEn && env.nameEn !== env.nameHi ? env.nameEn : env.id,
        description: env.description || "",
        url: urls.primary,
        fallbackUrl: urls.fallback,
        driveViewUrl: urls.driveViewUrl,
        fixPrompt: `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY environment sheet "${env.id}" (${env.nameHi}) for 0 credits (keep all other sheets untouched). Fix needed: `,
      };
    });

  const startFrameItems: LightboxImageItem[] = [];
  for (const sc of merged.scenes) {
    for (const pt of sc.parts) {
      if (!pt.startFrameRelPath && !pt.startFrameDriveFileId) continue;
      const urls = resolveImageUrls(pt.startFrameRelPath, pt.startFrameMtimeMs, pt.startFrameDriveFileId);
      startFrameItems.push({
        id: pt.partKey,
        title: `Scene ${String(sc.sceneNumber).padStart(2, "0")} • ${pt.label} (${pt.timeRange})`,
        subtitle: `${pt.speakerKind === "DIALOGUE" ? pt.speakerName : "Narrator"} • ${sc.title}`,
        description: pt.spokenHindi || "",
        url: urls.primary,
        fallbackUrl: urls.fallback,
        driveViewUrl: urls.driveViewUrl,
        fixPrompt: isMotion
          ? `For Motion Studio project "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY visual preview/start-frame for ${pt.label} (${pt.partKey}) for 0 credits (reuse existing audio/voice_dry_reusable.m4a). Fix needed: `
          : `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY start-frame image for ${pt.label} (${pt.partKey}) for 0 credits (reuse locked @char_* & @env_* sheets). Fix needed: `,
      });
    }
  }

  const qaSheetItems: LightboxImageItem[] = merged.qaSheets.map((q) => {
    const urls = resolveImageUrls(q.relPath, q.mtimeMs, q.driveFileId);
    return {
      id: q.id,
      title: q.title,
      subtitle:
        q.kind === "cinema_3d_qa"
          ? "V9 Pure-3D Blender Cycles QA Grid"
          : q.kind === "characters_env"
          ? "Character & Environment Overview QA"
          : q.kind === "scene_starts"
          ? "Scene Start-Frames QA Contact Sheet"
          : q.kind === "scene_videos"
          ? "Scene Video 8-Frame QA Contact Sheet"
          : "Project QA Contact Sheet",
      url: urls.primary,
      fallbackUrl: urls.fallback,
      driveViewUrl: urls.driveViewUrl,
    };
  });

  const thumbnailItems = merged.thumbnails.map((th) => {
    const urls = resolveImageUrls(th.relPath, th.mtimeMs, th.driveFileId);
    const sizeText = formatThumbBytes(th.sizeBytes);
    const modelLabel = th.imageModel || "";
    const isNanoPro = /nano\s*banana\s*pro/i.test(modelLabel);
    const metaBits = [
      modelLabel || "Custom Thumbnail",
      th.resolution || "16:9",
      sizeText,
      th.youtubeVideoId ? `YT: ${th.youtubeVideoId}` : "",
    ].filter(Boolean);
    return {
      ...th,
      url: urls.primary,
      fallbackUrl: urls.fallback,
      driveViewUrl: urls.driveViewUrl,
      sizeText,
      isNanoPro,
      lightboxItem: {
        id: th.id,
        title: th.titleOnThumbnail || th.title || "YouTube Thumbnail",
        subtitle: metaBits.join(" • "),
        description: `File: ${th.fileName} — Generated for high-CTR YouTube clicks. Use Nano Banana Pro ONLY for thumbnail upgrades/retakes.`,
        url: urls.primary,
        fallbackUrl: urls.fallback,
        driveViewUrl: urls.driveViewUrl,
        fileName: th.fileName,
        fixPrompt: `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate/upgrade ONLY the YouTube Thumbnail (${th.fileName}) using STRICTLY **Nano Banana Pro** ONLY (Image | Nano Banana Pro | 16:9 | x1 — never Nano Banana 3 for thumbnails!) keeping locked @char_* & @env_* faces sharp, saving 1920x1080 <= 1.8 MB in final/, updating production_manifest.json custom_thumbnail (image_model: "NANO_BANANA_PRO") so Front Preview updates, and switching Flow back to Nano Banana 3 afterwards. Fix/improvement needed: `,
      } satisfies LightboxImageItem,
    };
  });
  const safeThumbIdx =
    thumbnailItems.length > 0
      ? Math.max(0, Math.min(selectedThumbIdx, thumbnailItems.length - 1))
      : 0;
  const activeFrontThumb = thumbnailItems[safeThumbIdx] || null;
  const thumbLightboxList: LightboxImageItem[] = thumbnailItems.map((t) => t.lightboxItem);

  function openThumbnailGeneratorModal() {
    setThumbHeadline((prev) => prev || merged?.titleHi || "");
    setWorkspaceTab("thumbnail");
    setThumbComposerOpen(true);
  }

  const availableLongVideos = availableVideos.filter((v) => (v.videoKind || (isMotion ? "SHORT" : "LONG")) === "LONG");
  const availableShortVideos = availableVideos.filter((v) => (v.videoKind || (isMotion ? "SHORT" : "LONG")) === "SHORT");
  const effectiveParentLong =
    availableLongVideos.find((v) => v.storySlug === selectedParentLongSlug) ||
    (merged.videoKind === "LONG"
      ? {
          storySlug: merged.storySlug,
          titleHi: merged.titleHi,
          projectRelDir: progress?.projectRelDir || "",
        }
      : availableLongVideos[0] || null);

  function handleConfirmGenerateThumbnail(sendImmediately: boolean) {
    if (!merged) return;
    const promptText = buildNanoBananaProThumbnailPrompt({
      studioMode: effectiveMode,
      titleHi: merged.titleHi,
      storySlug: merged.storySlug,
      variantCount: thumbVariantCount,
      includeText: thumbIncludeText,
      headlineText: thumbHeadline,
      customDirection: thumbCustomDir,
    });
    setThumbComposerOpen(false);
    if (sendImmediately && onSendPrompt && canSendNow) {
      onSendPrompt(promptText);
    } else if (onQuickPrompt) {
      onQuickPrompt(
        promptText,
        isMotion
          ? "Loaded 16:9 Remotion YouTube thumbnail prompt — review or tap Send!"
          : "Loaded Nano Banana Pro high-CTR thumbnail prompt — review or tap Send!"
      );
    }
  }

  function handleConfirmGenerateShorts(sendImmediately: boolean) {
    if (!merged) return;
    let promptText = "";
    let notice = "";
    if (shortsCreateMode === "standalone") {
      promptText = buildStandaloneShortPrompt({
        studioMode: effectiveMode,
        topic: standaloneTopic,
        scriptFirst: shortsScriptFirst,
        customFocus: shortsCustomFocus,
      });
      notice = shortsScriptFirst
        ? "Loaded Standalone 9:16 Short script prompt (0 credits, not linked to any long video) — tap Send!"
        : "Loaded Standalone 9:16 Short production prompt — tap Send!";
    } else {
      const targetLongTitle = effectiveParentLong?.titleHi || merged.titleHi;
      const targetLongSlug = effectiveParentLong?.storySlug || merged.storySlug;
      promptText = buildLinkedShortsPrompt({
        studioMode: effectiveMode,
        titleHi: targetLongTitle,
        storySlug: targetLongSlug,
        shortCount: shortsCount,
        scriptFirst: shortsScriptFirst,
        customFocus: shortsCustomFocus,
        linkedLongYoutubeId: merged.linkedLongYoutubeId,
      });
      notice = shortsScriptFirst
        ? `Loaded Script-First prompt for ${shortsCount} Linked 9:16 Shorts (0 credits) — tap Send!`
        : `Loaded Stage 2 visual prompt for ${shortsCount} Linked 9:16 Shorts — tap Send!`;
    }
    setShortsComposerOpen(false);
    if (sendImmediately && onSendPrompt && canSendNow) {
      onSendPrompt(promptText);
    } else if (onQuickPrompt) {
      onQuickPrompt(promptText, notice);
    }
  }

  const linkedShortsItems = (merged.linkedShorts || []).map((s) => ({
    ...s,
    linkMode: "linked" as const,
  }));
  const standaloneShortsItems = (merged.standaloneShorts || []).map((s) => ({
    ...s,
    linkMode: "standalone" as const,
  }));
  const allShortsCombined = [...linkedShortsItems, ...standaloneShortsItems];
  const visibleShortsItems =
    shortsLinkFilter === "linked"
      ? linkedShortsItems
      : shortsLinkFilter === "standalone"
      ? standaloneShortsItems
      : allShortsCombined;
  const totalSheetsCount =
    merged.characters.length +
    merged.environments.length +
    startFrameItems.length +
    qaSheetItems.length;

  function openLightbox(items: LightboxImageItem[], startIndex: number) {
    if (!items.length) return;
    setLightboxList(items);
    setLightboxIdx(Math.max(0, Math.min(startIndex, items.length - 1)));
  }

  function openSheetsGallery(initialTab: SheetGalleryTab = "characters") {
    setSheetsTab(initialTab);
    setWorkspaceTab("sheets");
  }

  const activeLightbox = lightboxList.length > 0 ? lightboxList[lightboxIdx] : null;

  const recs = buildNextBatchRecommendations(
    merged.titleHi,
    merged.storySlug,
    merged.scenes,
    merged.creditsPerPart,
    isMotion
  );

  async function copyLine(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore
    }
  }

  function toggleScene(sceneNum: number) {
    setExpandedScenes((prev) => ({ ...prev, [sceneNum]: !prev[sceneNum] }));
  }

  function togglePart(partKey: string) {
    setExpandedParts((prev) => ({ ...prev, [partKey]: !prev[partKey] }));
  }

  function matchesFilter(p: FlowProgressPartDto): boolean {
    if (filter === "all") return true;
    if (filter === "done") return p.status === "done";
    if (filter === "pending") return p.status !== "done";
    if (filter === "narrator") return p.speakerKind === "NARRATOR";
    if (filter === "dialogue") return p.speakerKind === "DIALOGUE";
    return true;
  }

  const filteredAvailableVideos = availableVideos.filter((v) => {
    const vKind = v.videoKind || (isMotion ? "SHORT" : "LONG");
    if (videoKindFilter !== "all" && vKind !== videoKindFilter) return false;
    const q = videoSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (v.titleHi || "").toLowerCase().includes(q) ||
      (v.titleEn || "").toLowerCase().includes(q) ||
      (v.storySlug || "").toLowerCase().includes(q) ||
      (v.linkedLongTitle || "").toLowerCase().includes(q)
    );
  });

  function formatShortDate(iso?: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  const readyShortsCount = allShortsCombined.filter((s) => s.status === "done").length;
  const showThumbComposer = thumbComposerOpen || thumbnailItems.length === 0;
  const showShortsComposer = shortsComposerOpen || allShortsCombined.length === 0;
  const parentLongOptionForCurrentShort =
    merged.videoKind === "SHORT" && merged.linkedLongSlug
      ? availableLongVideos.find(
          (v) =>
            v.storySlug.toLowerCase() === merged.linkedLongSlug.toLowerCase() ||
            v.projectRelDir.toLowerCase() === merged.linkedLongSlug.toLowerCase()
        ) || null
      : null;

  return (
    <div
      className={
        embeddedInModal
          ? "flex h-full min-h-0 flex-col bg-[#06070D]"
          : "studio-card flex max-h-[82dvh] shrink-0 flex-col overflow-hidden rounded-2xl"
      }
    >
      {/* Fixed Studio Workspace Sub-Header: Project Title + Progress + Full-Screen Section Tabs */}
      <div className="shrink-0 border-b border-white/[0.08] bg-[#090C16]/95 px-3 py-2.5 sm:px-5">
        <div className="mx-auto max-w-6xl space-y-2.5">
          {/* Row 1: Video Title + Switcher + Director */}
          <div className="flex w-full items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <StatusCircle
                status={
                  isViewingArchivedVideo
                    ? merged.overallStatus
                    : merged.liveActive
                    ? "in_progress"
                    : merged.overallStatus
                }
                size="md"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <h2 className="min-w-0 truncate text-xs font-extrabold text-white sm:text-sm">
                    {merged.titleHi}
                  </h2>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-extrabold ${
                      merged.videoKind === "LONG"
                        ? "border-amber-300/45 bg-amber-400/15 text-amber-200"
                        : "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                    }`}
                  >
                    {merged.videoKind === "LONG"
                      ? isMotion
                        ? "16:9 REMOTION LONG"
                        : "16:9 LONG"
                      : "9:16 SHORT"}
                  </span>
                  {merged.videoKind === "SHORT" && (
                    merged.linkMode === "linked" ? (
                      <button
                        type="button"
                        disabled={!parentLongOptionForCurrentShort || !onSelectVideo}
                        onClick={() => {
                          if (parentLongOptionForCurrentShort && onSelectVideo) {
                            onSelectVideo(
                              parentLongOptionForCurrentShort.isLatest
                                ? null
                                : parentLongOptionForCurrentShort.projectRelDir
                            );
                          }
                        }}
                        title={
                          merged.linkedLongTitle
                            ? `Linked to Long Video: ${merged.linkedLongTitle}`
                            : "Linked Short"
                        }
                        className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-emerald-400/35 bg-emerald-500/12 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200 transition hover:bg-emerald-500/20 disabled:cursor-default sm:inline-flex"
                      >
                        <Link2 className="h-2.5 w-2.5 shrink-0" />
                        <span className="max-w-[120px] truncate">
                          {merged.linkedLongTitle || merged.linkedLongSlug || "Linked"}
                        </span>
                      </button>
                    ) : (
                      <span className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-violet-400/35 bg-violet-500/15 px-1.5 py-0.5 text-[9px] font-bold text-violet-200 sm:inline-flex">
                        <Unlink className="h-2.5 w-2.5 shrink-0" />
                        <span>Standalone</span>
                      </span>
                    )
                  )}
                  {isViewingArchivedVideo && (
                    <span className="shrink-0 whitespace-nowrap rounded-md border border-amber-300/45 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                      History
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isViewingArchivedVideo && onSelectVideo && (
                <button
                  type="button"
                  disabled={switchingVideo}
                  onClick={() => {
                    setVideoSwitcherOpen(false);
                    onSelectVideo(null);
                  }}
                  title="Jump back to latest video"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[10px] font-bold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3 shrink-0" />
                  <span>Latest</span>
                </button>
              )}

              {availableVideos.length > 1 && onSelectVideo && (
                <button
                  type="button"
                  onClick={() => setVideoSwitcherOpen((v) => !v)}
                  title={`Switch video (${availableVideos.length} videos in workspace)`}
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[10px] font-semibold transition ${
                    videoSwitcherOpen || isViewingArchivedVideo
                      ? "border-amber-300/60 bg-amber-400/15 text-amber-100"
                      : "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:border-amber-300/40 hover:text-amber-100"
                  }`}
                >
                  {switchingVideo ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-amber-300" />
                  ) : (
                    <Film className="h-3 w-3 shrink-0 text-amber-300" />
                  )}
                  <span className="hidden sm:inline">Switch Video</span>
                  <span className="sm:hidden">Switch</span>
                  <span className="rounded bg-black/40 px-1 font-mono text-[9px] text-amber-200">
                    {availableVideos.length}
                  </span>
                  <ChevronDown
                    className={`h-3 w-3 shrink-0 transition-transform ${
                      videoSwitcherOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
              )}

              {!isMotion && (onQuickPrompt || onSendPrompt) && (
                <button
                  type="button"
                  onClick={() => setDirectorModalOpen(true)}
                  title="Open Google Flow Director Studio"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-amber-300/45 bg-amber-400/15 px-2.5 py-1.5 text-[10px] font-bold text-amber-100 transition hover:bg-amber-400/25"
                >
                  <Clapperboard className="h-3 w-3 shrink-0 text-amber-300" />
                  <span>Director</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Clean Progress Bar */}
          <div className="flex w-full items-center gap-2.5">
            <span className="shrink-0 whitespace-nowrap rounded-md border border-amber-300/30 bg-amber-400/10 px-2 py-0.5 text-[9px] font-bold text-amber-200">
              Step {merged.activeStep?.id || merged.doneStepsCount}/{merged.steps.length}
            </span>
            <div className="min-w-0 flex-1">
              <MiniProgressBar
                pct={merged.overallPct}
                status={
                  isViewingArchivedVideo
                    ? merged.overallStatus
                    : merged.liveActive
                    ? "in_progress"
                    : merged.overallStatus
                }
              />
            </div>
            <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-semibold text-zinc-300">
              {merged.completedParts}/{merged.totalPartsPlanned} • {merged.overallPct}%
            </span>
          </div>

          {/* Row 3: Full-Screen Studio Workspace Tabs (Full 4-Tab Parity for BOTH Motion & Google Flow!) */}
          <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-1">
            <button
              type="button"
              onClick={() => setWorkspaceTab("production")}
              className={`inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-bold transition ${
                workspaceTab === "production"
                  ? "studio-gold-glow bg-gradient-to-r from-amber-400 to-amber-300 text-zinc-950"
                  : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              <Clapperboard className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Production</span>
            </button>

            <button
              type="button"
              onClick={() => setWorkspaceTab("thumbnail")}
              className={`inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-bold transition ${
                workspaceTab === "thumbnail"
                  ? "studio-gold-glow bg-gradient-to-r from-amber-400 to-amber-300 text-zinc-950"
                  : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Thumbnail</span>
              {thumbnailItems.length > 0 && (
                <span
                  className={`hidden shrink-0 rounded-full px-1.5 py-0.2 font-mono text-[9px] sm:inline ${
                    workspaceTab === "thumbnail"
                      ? "bg-black/20 text-zinc-950"
                      : "bg-white/[0.08] text-amber-200"
                  }`}
                >
                  {thumbnailItems.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setWorkspaceTab("sheets")}
              className={`inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-bold transition ${
                workspaceTab === "sheets"
                  ? "studio-gold-glow bg-gradient-to-r from-amber-400 to-amber-300 text-zinc-950"
                  : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              <Images className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Sheets</span>
              {totalSheetsCount > 0 && (
                <span
                  className={`hidden shrink-0 rounded-full px-1.5 py-0.2 font-mono text-[9px] sm:inline ${
                    workspaceTab === "sheets"
                      ? "bg-black/20 text-zinc-950"
                      : "bg-white/[0.08] text-amber-200"
                  }`}
                >
                  {totalSheetsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setWorkspaceTab("shorts")}
              className={`inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-bold transition ${
                workspaceTab === "shorts"
                  ? "studio-gold-glow bg-gradient-to-r from-amber-400 to-amber-300 text-zinc-950"
                  : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Shorts</span>
              {allShortsCombined.length > 0 && (
                <span
                  className={`hidden shrink-0 rounded-full px-1.5 py-0.2 font-mono text-[9px] sm:inline ${
                    workspaceTab === "shorts"
                      ? "bg-black/20 text-zinc-950"
                      : "bg-white/[0.08] text-amber-200"
                  }`}
                >
                  {allShortsCombined.length}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Video Switcher Drawer (With Long vs Short Filters & Quick-Launch) */}
      {videoSwitcherOpen && availableVideos.length > 1 && onSelectVideo && (
        <div className="shrink-0 border-b border-amber-300/20 bg-[#0B0E19] px-3 py-3 sm:px-5">
          <div className="mx-auto max-w-6xl">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <Film className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="truncate text-[11px] font-bold uppercase tracking-wider text-amber-200">
                  Switch {isMotion ? "Motion" : "Google Flow"} Project
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ["all", `All (${availableVideos.length})`],
                      ["LONG", `Long 16:9 (${availableLongVideos.length})`],
                      ["SHORT", `Shorts 9:16 (${availableShortVideos.length})`],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setVideoKindFilter(k)}
                      className={`shrink-0 whitespace-nowrap rounded-lg px-2 py-0.5 text-[10px] font-bold transition ${
                        videoKindFilter === k
                          ? "border border-amber-300/60 bg-amber-400/20 text-amber-100"
                          : "border border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {isMotion && onQuickPrompt && (
                  <button
                    type="button"
                    onClick={() => {
                      setVideoSwitcherOpen(false);
                      onQuickPrompt(
                        buildMotionRemotionLongPrompt({ scriptFirst: true }),
                        "Loaded 16:9 Remotion Long Video prompt — add your topic & tap Send!"
                      );
                    }}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-300/40 bg-amber-400/15 px-2 py-1 text-[10px] font-bold text-amber-100 hover:bg-amber-400/25"
                  >
                    <Plus className="h-3 w-3" />
                    <span>16:9 Long</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setVideoSwitcherOpen(false)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-zinc-300 hover:bg-white/[0.08]"
                >
                  <X className="h-3 w-3" />
                  <span>Close</span>
                </button>
              </div>
            </div>

            {availableVideos.length >= 5 && (
              <div className="relative mb-2.5">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  value={videoSearch}
                  onChange={(e) => setVideoSearch(e.target.value)}
                  placeholder="Search video title, slug, or linked long video..."
                  className="w-full rounded-xl border border-white/[0.1] bg-[#06070D] py-2 pl-8 pr-3 text-base text-white placeholder:text-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
                />
              </div>
            )}

            <div className="grid max-h-[38dvh] grid-cols-1 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredAvailableVideos.map((v) => {
                const isSelected = Boolean(
                  (progress?.projectRelDir &&
                    v.projectRelDir &&
                    progress.projectRelDir.toLowerCase() === v.projectRelDir.toLowerCase()) ||
                    (!progress?.projectRelDir &&
                      progress?.storySlug &&
                      progress.storySlug.toLowerCase() === v.storySlug.toLowerCase())
                );
                const vKind = v.videoKind || (isMotion ? "SHORT" : "LONG");
                const vStatus: FlowProgressStatus =
                  v.overallPct >= 100
                    ? "done"
                    : v.completedParts > 0 || /in_progress|running|active/i.test(v.status || "")
                    ? "in_progress"
                    : "pending";
                return (
                  <button
                    key={v.projectRelDir || v.storySlug}
                    type="button"
                    disabled={switchingVideo}
                    onClick={() => {
                      setVideoSwitcherOpen(false);
                      setVideoSearch("");
                      onSelectVideo(v.isLatest ? null : v.projectRelDir || v.storySlug);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition disabled:opacity-60 ${
                      isSelected
                        ? "border-amber-300/65 bg-amber-400/12"
                        : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18] hover:bg-white/[0.05]"
                    }`}
                  >
                    <StatusCircle status={vStatus} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-xs font-bold text-white">
                          {v.titleHi || v.storySlug}
                        </span>
                        <span
                          className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[8px] font-extrabold uppercase ${
                            vKind === "LONG"
                              ? "bg-amber-400/20 text-amber-200"
                              : "bg-emerald-500/20 text-emerald-200"
                          }`}
                        >
                          {vKind === "LONG" ? "16:9" : "9:16"}
                        </span>
                        {v.isLatest && (
                          <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[8px] font-bold uppercase text-emerald-200">
                            Latest
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <MiniProgressBar pct={v.overallPct} status={vStatus} />
                        </div>
                        <span className="shrink-0 whitespace-nowrap font-mono text-[9px] font-semibold text-zinc-300">
                          {v.totalPartsPlanned > 0
                            ? `${v.completedParts}/${v.totalPartsPlanned}`
                            : `${v.overallPct}%`}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[9px] text-zinc-500">
                        <span className="min-w-0 flex-1 truncate font-mono">{v.storySlug}</span>
                        {vKind === "SHORT" && (
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.2 font-semibold ${
                              v.linkMode === "linked"
                                ? "bg-emerald-500/20 text-emerald-200"
                                : "bg-violet-500/20 text-violet-200"
                            }`}
                          >
                            {v.linkMode === "linked" ? "Linked" : "Standalone"}
                          </span>
                        )}
                        {v.hasThumbnail && (
                          <span className="shrink-0 rounded bg-amber-400/15 px-1.5 py-0.2 font-semibold text-amber-200">
                            Thumb
                          </span>
                        )}
                        {Boolean(v.linkedShortsCount && v.linkedShortsCount > 0) && (
                          <span className="shrink-0 rounded bg-violet-500/20 px-1.5 py-0.2 font-semibold text-violet-200">
                            {v.linkedShortsCount} Shorts
                          </span>
                        )}
                        {v.updatedAt && (
                          <span className="shrink-0">{formatShortDate(v.updatedAt)}</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
              {filteredAvailableVideos.length === 0 && (
                <div className="col-span-full py-6 text-center text-xs text-zinc-500">
                  No {videoKindFilter === "LONG" ? "Long" : videoKindFilter === "SHORT" ? "Short" : ""} videos match “{videoSearch || "filter"}”
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-Height Independent Scroll Canvas for the Active Studio Tab */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-5">
        <div className="mx-auto max-w-6xl space-y-5">
          {(driveSyncMsg || driveSync?.error) && (
            <div className="flex items-center gap-2 rounded-2xl border border-amber-300/30 bg-amber-400/10 px-3.5 py-2 text-xs text-amber-100">
              <CloudUpload className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="min-w-0 flex-1">{driveSyncMsg || driveSync?.error}</span>
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 1: PRODUCTION (Steps + Scene/Part Hierarchy + Continue Batch)         */}
          {/* ========================================================================= */}
          {workspaceTab === "production" && (
            <div className="space-y-4">
              {/* Quick Workspace Overview Cards (BOTH Motion Studio & Google Flow!) */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => setWorkspaceTab("thumbnail")}
                  className="studio-card group flex items-center justify-between gap-3 rounded-2xl p-3.5 text-left transition hover:border-amber-300/45"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-400/12 text-amber-300">
                      <ImagePlus className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-extrabold text-white group-hover:text-amber-200">
                        YouTube Thumbnail
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">
                        {thumbnailItems.length > 0
                          ? `${thumbnailItems.length} ready • ${isMotion ? "16:9 Remotion / Pro" : "Nano Banana Pro"}`
                          : isMotion
                          ? "Create 16:9 Remotion Thumbnail"
                          : "Create 4K Pro Thumbnail"}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
                </button>

                <button
                  type="button"
                  onClick={() => setWorkspaceTab("sheets")}
                  className="studio-card group flex items-center justify-between gap-3 rounded-2xl p-3.5 text-left transition hover:border-amber-300/45"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-violet-400/35 bg-violet-500/15 text-violet-300">
                      <Images className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-extrabold text-white group-hover:text-amber-200">
                        Visual Sheets
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">
                        {merged.characters.length} {isMotion ? "Style" : "Cast"} • {merged.environments.length} Envs • {qaSheetItems.length} QA
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
                </button>

                <button
                  type="button"
                  onClick={() => setWorkspaceTab("shorts")}
                  className="studio-card group flex items-center justify-between gap-3 rounded-2xl p-3.5 text-left transition hover:border-amber-300/45"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/35 bg-emerald-500/12 text-emerald-300">
                      <Smartphone className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-extrabold text-white group-hover:text-amber-200">
                        9:16 Shorts Studio
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">
                        {allShortsCombined.length > 0
                          ? `${linkedShortsItems.length} Linked • ${standaloneShortsItems.length} Standalone`
                          : "Linked Funnel & Standalone"}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
                </button>
              </div>

              {/* Project Meta & Google Drive Sync Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-2.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1 text-zinc-300">
                    <Film className="h-3 w-3 text-amber-300" />
                    <span>{merged.format}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1 text-zinc-300">
                    <Layers className="h-3 w-3 text-violet-300" />
                    <span>
                      {merged.scenes.length}/{merged.totalScenesPlanned} Scenes
                    </span>
                  </span>
                  {(!isMotion || merged.totalCreditsUsed > 0) && (
                    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1 text-zinc-300">
                      <Zap className="h-3 w-3 text-amber-300" />
                      <span>{merged.totalCreditsUsed.toLocaleString()} cr</span>
                    </span>
                  )}
                  {merged.hasManifest && (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                      <span>Live Sync</span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {driveSync?.videoFolderUrl && (
                    <a
                      href={driveSync.videoFolderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Drive Folder
                        {driveSync.totalCount > 0
                          ? ` (${driveSync.syncedCount}/${driveSync.totalCount})`
                          : ""}
                      </span>
                    </a>
                  )}
                  {conversationId && merged.hasManifest && (
                    <button
                      type="button"
                      disabled={isDriveSyncing}
                      onClick={handleTriggerDriveSync}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/35 bg-amber-400/12 px-3 py-1 font-semibold text-amber-100 transition hover:bg-amber-400/20 disabled:opacity-60"
                    >
                      {isDriveSyncing ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <CloudUpload className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        {driveSync?.syncing && driveSync.totalCount > 0
                          ? `Syncing ${driveSync.syncedCount}/${driveSync.totalCount}`
                          : isDriveSyncing
                          ? "Syncing..."
                          : "Sync to Drive"}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Collapsible 7-Step Production Pipeline */}
              <div className="studio-card overflow-hidden rounded-2xl">
                <button
                  type="button"
                  onClick={() => setStepsExpanded((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-white/[0.02]"
                >
                  <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-200">
                    {stepsExpanded ? (
                      <ChevronDown className="h-4 w-4 text-amber-300" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-zinc-400" />
                    )}
                    <span>
                      Production Pipeline ({merged.doneStepsCount}/{merged.steps.length})
                    </span>
                  </span>
                  <span className="rounded-full border border-amber-300/30 bg-amber-400/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                    {Math.round(
                      (merged.doneStepsCount / Math.max(1, merged.steps.length)) * 100
                    )}
                    %
                  </span>
                </button>
                {stepsExpanded && (
                  <div className="grid grid-cols-1 gap-2 border-t border-white/[0.06] p-3.5 sm:grid-cols-2">
                    {merged.steps.map((st) => (
                      <div
                        key={st.id}
                        className={`rounded-xl border p-3 transition ${
                          st.status === "in_progress"
                            ? "border-amber-300/45 bg-amber-400/[0.07]"
                            : "border-white/[0.06] bg-black/25"
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <div className="mt-0.5">
                            <StatusCircle status={st.status} size="sm" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`truncate text-xs font-bold ${
                                  st.status === "done"
                                    ? "text-emerald-200"
                                    : st.status === "in_progress"
                                    ? "text-white"
                                    : "text-zinc-300"
                                }`}
                              >
                                {st.id}. {st.title}
                              </span>
                              <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-zinc-400">
                                {st.progressPct}%
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                              {st.detail}
                            </div>
                            <div className="mt-2">
                              <MiniProgressBar pct={st.progressPct} status={st.status} />
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Hierarchical Scene -> Every 8s Part Tree */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-300">
                    {isMotion ? "Scene & Beat Breakdown" : "Scene & 8s-Shot Script Breakdown"}
                  </h3>
                  <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
                    {(
                      [
                        ["all", "All"],
                        ["done", "Done"],
                        ["pending", "Waiting"],
                        ["narrator", "Narrator"],
                        ["dialogue", "Dialogue"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setFilter(key)}
                        className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                          filter === key
                            ? "border border-amber-300/50 bg-amber-400/15 text-amber-100"
                            : "border border-white/[0.06] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {merged.scenes.map((scene) => {
                  const filteredParts = scene.parts.filter(matchesFilter);
                  if (filter !== "all" && filteredParts.length === 0) return null;
                  const isOpen = Boolean(expandedScenes[scene.sceneNumber]);

                  return (
                    <div
                      key={scene.sceneKey}
                      className="studio-card overflow-hidden rounded-2xl"
                    >
                      {/* Scene Header Row */}
                      <div className="flex w-full items-center gap-2 px-3.5 py-3 transition hover:bg-white/[0.02]">
                        <button
                          type="button"
                          onClick={() => toggleScene(scene.sceneNumber)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 shrink-0 text-amber-300" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
                          )}
                          <StatusCircle status={scene.status} size="sm" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-bold text-white sm:text-sm">
                                Scene {String(scene.sceneNumber).padStart(2, "0")} — {scene.title}
                              </span>
                              <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-zinc-400">
                                {scene.doneParts}/{scene.totalParts}
                              </span>
                            </div>
                            <div className="mt-1.5">
                              <MiniProgressBar pct={scene.progressPct} status={scene.status} />
                            </div>
                          </div>
                        </button>
                        {(scene.qaStartsRelPath || scene.qaStartsDriveFileId) && conversationId && (
                          <button
                            type="button"
                            onClick={() => {
                              const qaUrls = resolveImageUrls(
                                scene.qaStartsRelPath,
                                null,
                                scene.qaStartsDriveFileId
                              );
                              const matchIdx = qaSheetItems.findIndex(
                                (q) =>
                                  q.url === qaUrls.primary ||
                                  q.id.includes(`s${String(scene.sceneNumber).padStart(2, "0")}`)
                              );
                              if (matchIdx >= 0) {
                                openLightbox(qaSheetItems, matchIdx);
                              } else {
                                openLightbox(
                                  [
                                    {
                                      id: `qa-s${scene.sceneNumber}`,
                                      title: `Scene ${String(scene.sceneNumber).padStart(2, "0")} QA Sheet`,
                                      subtitle: scene.title,
                                      url: qaUrls.primary,
                                      fallbackUrl: qaUrls.fallback,
                                      driveViewUrl: qaUrls.driveViewUrl,
                                    },
                                  ],
                                  0
                                );
                              }
                            }}
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-violet-400/35 bg-violet-500/15 px-2.5 py-1 text-[10px] font-semibold text-violet-200 hover:bg-violet-500/25"
                          >
                            <Layers className="h-3 w-3 shrink-0" />
                            <span>QA Sheet</span>
                          </button>
                        )}
                      </div>

                      {/* Nested 8s Parts Tree */}
                      {isOpen && (
                        <div className="space-y-2 border-t border-white/[0.06] bg-black/25 p-3">
                          {filteredParts.map((part) => {
                            const isPartOpen = Boolean(expandedParts[part.partKey]);
                            const isDialogue = part.speakerKind === "DIALOGUE";
                            const stageList: Array<[string, FlowProgressStatus]> = isMotion
                              ? [
                                  ["Script", part.stages?.script || "done"],
                                  ["Preview", part.stages?.startFrame || "pending"],
                                  ["Motion", part.stages?.flowVideo || "pending"],
                                  [
                                    isDialogue ? "Character VO" : "Voiceover",
                                    part.stages?.audio || "pending",
                                  ],
                                  ["QA", part.stages?.qa || "pending"],
                                ]
                              : [
                                  ["Script", part.stages?.script || "done"],
                                  ["Start Frame", part.stages?.startFrame || "pending"],
                                  ["Flow 8s", part.stages?.flowVideo || "pending"],
                                  [
                                    isDialogue ? "Native Audio" : "Female VO",
                                    part.stages?.audio || "pending",
                                  ],
                                  ["QA", part.stages?.qa || "pending"],
                                ];
                            const stagesDone = stageList.filter(([, st]) => st === "done").length;

                            return (
                              <div
                                key={part.partKey}
                                className={`overflow-hidden rounded-xl border transition ${
                                  part.status === "in_progress"
                                    ? "border-amber-300/45 bg-amber-400/[0.06]"
                                    : part.status === "done"
                                    ? "border-emerald-500/25 bg-white/[0.03]"
                                    : "border-white/[0.07] bg-white/[0.02]"
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => togglePart(part.partKey)}
                                  className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left"
                                >
                                  <div className="mt-0.5">
                                    <StatusCircle status={part.status} size="xs" />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                                        <span className="shrink-0 whitespace-nowrap text-xs font-bold text-white">
                                          {part.label}
                                        </span>
                                        <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-zinc-500">
                                          {part.timeRange}
                                        </span>
                                        <span
                                          className={`inline-flex min-w-0 max-w-[130px] items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[9px] font-semibold ${
                                            isDialogue
                                              ? "bg-amber-400/15 text-amber-200"
                                              : "bg-white/[0.07] text-zinc-300"
                                          }`}
                                        >
                                          {isDialogue ? (
                                            <Volume2 className="h-2.5 w-2.5 shrink-0" />
                                          ) : (
                                            <Mic className="h-2.5 w-2.5 shrink-0" />
                                          )}
                                          <span className="truncate">
                                            {isDialogue ? part.speakerName : "Narrator"}
                                          </span>
                                        </span>
                                        {part.shotType && (
                                          <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-bold text-amber-200 sm:inline">
                                            {part.shotType}
                                          </span>
                                        )}
                                      </div>
                                      <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-zinc-400">
                                        {stagesDone}/5
                                      </span>
                                    </div>
                                    {part.spokenHindi && (
                                      <p
                                        className={`mt-1 text-xs leading-relaxed text-zinc-300 ${
                                          isPartOpen ? "" : "line-clamp-2"
                                        }`}
                                      >
                                        {part.spokenHindi}
                                      </p>
                                    )}
                                    <div className="mt-2 flex items-center gap-1">
                                      {stageList.map(([label, st]) => (
                                        <span
                                          key={label}
                                          title={`${label}: ${st}`}
                                          className={`h-1 flex-1 rounded-full ${
                                            st === "done"
                                              ? "bg-emerald-500"
                                              : st === "in_progress"
                                              ? "animate-pulse bg-amber-400"
                                              : st === "failed"
                                              ? "bg-rose-500"
                                              : "bg-white/[0.08]"
                                          }`}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                </button>

                                {isPartOpen && (
                                  <div className="space-y-3 border-t border-white/[0.06] bg-[#070910] p-3 text-xs">
                                    {part.startFrameRelPath && conversationId && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const idx = startFrameItems.findIndex(
                                            (it) => it.id === part.partKey
                                          );
                                          if (idx >= 0) openLightbox(startFrameItems, idx);
                                        }}
                                        className="group relative block aspect-video w-full max-w-md overflow-hidden rounded-xl border border-white/[0.1] bg-black"
                                      >
                                        {(() => {
                                          const sfUrls = resolveImageUrls(
                                            part.startFrameRelPath,
                                            part.startFrameMtimeMs,
                                            part.startFrameDriveFileId
                                          );
                                          return (
                                            <SheetImage
                                              src={sfUrls.primary}
                                              fallbackSrc={sfUrls.fallback}
                                              alt={`${part.label} Start Frame`}
                                              className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
                                            />
                                          );
                                        })()}
                                        <span className="absolute left-2 top-2 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                          Start Frame
                                        </span>
                                        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                                          <Maximize2 className="h-3 w-3" />
                                          Zoom
                                        </span>
                                      </button>
                                    )}

                                    <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
                                      <div className="mb-1.5 flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                                          Spoken Line (
                                          {isDialogue
                                            ? `Native: ${part.speakerName}`
                                            : "ElevenLabs Narrator"}
                                          )
                                        </span>
                                        {part.spokenHindi && (
                                          <button
                                            type="button"
                                            onClick={() => copyLine(part.partKey, part.spokenHindi)}
                                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:border-amber-300/40 hover:text-amber-100"
                                          >
                                            {copiedKey === part.partKey ? (
                                              <>
                                                <Check className="h-3 w-3 text-emerald-400" />
                                                <span>Copied</span>
                                              </>
                                            ) : (
                                              <>
                                                <Copy className="h-3 w-3" />
                                                <span>Copy</span>
                                              </>
                                            )}
                                          </button>
                                        )}
                                      </div>
                                      <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-white">
                                        {part.spokenHindi || "Script text pending"}
                                      </p>
                                    </div>

                                    <div className="flex flex-wrap gap-1.5">
                                      {stageList.map(([label, st]) => (
                                        <span
                                          key={label}
                                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${
                                            st === "done"
                                              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                                              : st === "in_progress"
                                              ? "border-amber-300/40 bg-amber-400/15 text-amber-100"
                                              : "border-white/[0.08] bg-white/[0.03] text-zinc-400"
                                          }`}
                                        >
                                          <StatusCircle status={st} size="xs" />
                                          <span>{label}</span>
                                        </span>
                                      ))}
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                                      <div className="flex flex-wrap items-center gap-2">
                                        {part.flowDurationSec ? (
                                          <span className="whitespace-nowrap font-mono text-zinc-200">
                                            {part.flowDurationSec.toFixed(2)}s
                                          </span>
                                        ) : null}
                                        {part.creditsUsed ? (
                                          <span className="whitespace-nowrap font-mono text-amber-300">
                                            {part.creditsUsed} cr
                                          </span>
                                        ) : null}
                                        {part.cameraAngle ? (
                                          <span className="truncate text-zinc-400">
                                            Cam: {part.cameraAngle}
                                            {part.cameraMove ? ` • ${part.cameraMove}` : ""}
                                          </span>
                                        ) : null}
                                      </div>
                                      {onQuickPrompt && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onQuickPrompt(
                                              isMotion
                                                ? `For Motion Studio project "${merged.titleHi}" (${merged.storySlug || "active workspace"}): ${
                                                    part.status === "done" ? "Re-render visuals for" : "Render"
                                                  } ${part.label} (${part.partKey}, ${part.timeRange}): "${part.spokenHindi}". Reuse locked style sheets & existing audio/voice_dry_reusable.m4a + timings.json (0 ElevenLabs credits), save updated QA contact sheet in qa/, and update production_manifest.json.`
                                                : `[SURGICAL 1-SHOT RETAKE — 0 WASTED CREDITS] For "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY ${part.label} (${part.partKey}, ${part.timeRange}, [${part.type}]): "${part.spokenHindi}". Call preflight-batch {count: 1} ONLY for this single clip (keep ALL other clips/, audio/, and subtitles/ 100% untouched!). Enforce 5-Part Zero-Glitch Lock (anchored to @CH## + @LOC## + @s${String(part.sceneNumber).padStart(2, "0")}_master_ref01, max 1 primary motion, explicit Speaker Lip-Sync Isolation + verbatim voice_timbre_lock), audit with studio-multitrack-edit qa, and re-export master in <10s on GPU 0 (h264_nvenc)!`,
                                              `Loaded Surgical 1-Shot Retake for ${part.label} — tap Send!`
                                            )
                                          }
                                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-300/40 bg-amber-400/15 px-2.5 py-1 text-[10px] font-bold text-amber-100 hover:bg-amber-400/25"
                                        >
                                          <Sparkles className="h-3 w-3" />
                                          <span>
                                            {part.status === "done"
                                              ? `Surgical Retake ${part.label}`
                                              : `Render ${part.label}`}
                                          </span>
                                        </button>
                                      )}
                                    </div>

                                    {!isMotion && onQuickPrompt && (
                                      <div className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                                            <Camera className="h-3 w-3 shrink-0" />
                                            <span>Smart-Shot Camera &amp; V2 Cutaway</span>
                                          </span>
                                          <span className="text-[10px] text-zinc-500">
                                            180° Axis Locked
                                          </span>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5">
                                          {SMART_SHOT_CAMERA_ANGLES.map((cam) => {
                                            const picked =
                                              (partCameraChoice[part.partKey] ||
                                                part.cameraAngle ||
                                                "WIDE") === cam.id;
                                            return (
                                              <button
                                                key={cam.id}
                                                type="button"
                                                onClick={() =>
                                                  setPartCameraChoice((prev) => ({
                                                    ...prev,
                                                    [part.partKey]: cam.id,
                                                  }))
                                                }
                                                className={`whitespace-nowrap rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                                                  picked
                                                    ? "border-amber-300/70 bg-amber-400/20 text-amber-100"
                                                    : "border-white/[0.08] bg-black/30 text-zinc-400 hover:border-white/[0.18] hover:text-zinc-200"
                                                }`}
                                              >
                                                {cam.label}
                                              </button>
                                            );
                                          })}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const selId =
                                                partCameraChoice[part.partKey] ||
                                                part.cameraAngle ||
                                                "MCU";
                                              const camObj =
                                                SMART_SHOT_CAMERA_ANGLES.find(
                                                  (c) => c.id === selId
                                                ) || SMART_SHOT_CAMERA_ANGLES[0];
                                              onQuickPrompt(
                                                `[SMART-SHOT RE-FRAME — 0 VIDEO CREDITS] For "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY the Start Frame image for ${part.label} (${part.partKey}) using FREE Nano Banana 3 (x1) with Camera Angle: **${camObj.label} (${camObj.id})**, Shot Type: **_${camObj.shotType}**, Camera Move: **${camObj.move}**, Eyeline: **${camObj.eyeline}** (strictly anchored to @CH## 5-angle sheet + @LOC## + @s${String(part.sceneNumber).padStart(2, "0")}_master_ref01). Move the old frame to qa/rejected/, run studio-qc-grid check into qa/, update production_manifest.json, and STOP for my preview!`,
                                                `Loaded ${camObj.label} Re-Frame prompt (0 cr) for ${part.label}!`
                                              );
                                            }}
                                            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/45 bg-amber-400/15 px-3 py-1.5 text-[10px] font-bold text-amber-100 hover:bg-amber-400/25"
                                          >
                                            <Camera className="h-3 w-3 shrink-0" />
                                            <span>Re-Frame Image (0 cr)</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onQuickPrompt(
                                                `[ADD TRACK-V2 WORD-SYNCED CUTAWAY — GPU 0] For "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Keep ${part.label} (${part.partKey}, "${part.spokenHindi}") Track V1+A1 audio 100% UNBROKEN, and add a word-synced Track-V2 cutaway overlay ABOVE V1 in build/edit_timeline.json (using a FREE Nano Banana 3 Ken-Burns _BR/_MG graphic or Flow _BR clip) on the key spoken words, then re-render cleanly via studio-multitrack-edit render on GPU 0 (h264_nvenc). Cutaway visual needed: `,
                                                `Loaded Track-V2 Cutaway prompt for ${part.label} — describe cutaway & tap Send!`
                                              )
                                            }
                                            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                                          >
                                            <Layers className="h-3 w-3 shrink-0" />
                                            <span>Add V2 Word Cutaway</span>
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* One-Tap Continue Production Action Bar */}
              {onQuickPrompt && recs.primary && (
                <div className="studio-card flex flex-col gap-2 rounded-2xl p-3 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={() =>
                      onQuickPrompt(
                        recs.primary!.prompt,
                        recs.primary!.estCredits > 0
                          ? `Loaded "${recs.primary!.label}" (~${recs.primary!.estCredits.toLocaleString()} cr) — tap Send to continue!`
                          : `Loaded "${recs.primary!.label}" — tap Send to continue!`
                      )
                    }
                    className="studio-gold-glow inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-4 py-2.5 text-xs font-extrabold text-zinc-950 transition hover:brightness-105"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span className="truncate">{recs.primary.label}</span>
                    {recs.primary.estCredits > 0 && (
                      <span className="shrink-0 whitespace-nowrap rounded-md bg-black/20 px-1.5 py-0.5 font-mono text-[10px]">
                        {recs.primary.estCredits.toLocaleString()} cr
                      </span>
                    )}
                  </button>
                  {recs.secondary && (
                    <button
                      type="button"
                      onClick={() =>
                        onQuickPrompt(
                          recs.secondary!.prompt,
                          recs.secondary!.estCredits > 0
                            ? `Loaded "${recs.secondary!.label}" (${recs.secondary!.sublabel}, ~${recs.secondary!.estCredits.toLocaleString()} cr) — tap Send!`
                            : `Loaded "${recs.secondary!.label}" (${recs.secondary!.sublabel}) — tap Send!`
                        )
                      }
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-xs font-bold text-zinc-100 transition hover:border-amber-300/45 hover:text-amber-100"
                    >
                      <span>{recs.secondary.label}</span>
                      <span className="font-mono text-[10px] text-amber-200">
                        ({recs.secondary.sublabel})
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 2: FULL-SCREEN YOUTUBE THUMBNAIL STUDIO (BOTH MOTION & FLOW!)         */}
          {/* ========================================================================= */}
          {workspaceTab === "thumbnail" && (
            <div className="space-y-5">
              {/* Studio Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-extrabold tracking-tight text-white sm:text-lg">
                      YouTube Thumbnail Studio
                    </h3>
                    <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                      {isMotion ? "16:9 Remotion / Nano Banana 3" : "Nano Banana Pro ONLY"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    High-CTR 16:9 YouTube preview with live bottom-right timestamp safe-area check &amp; A/B comparison.
                  </p>
                </div>
                {thumbnailItems.length > 0 && (onQuickPrompt || onSendPrompt) && (
                  <button
                    type="button"
                    onClick={() => {
                      setThumbHeadline((prev) => prev || merged.titleHi || "");
                      setThumbComposerOpen((v) => !v);
                    }}
                    className="studio-gold-glow inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-3.5 py-2 text-xs font-extrabold text-zinc-950 transition hover:brightness-105"
                  >
                    <ImagePlus className="h-3.5 w-3.5 shrink-0" />
                    <span>{thumbComposerOpen ? "Hide Generator" : "+ Generate New / A/B"}</span>
                  </button>
                )}
              </div>

              {/* Hero Live YouTube Feed Preview Card */}
              {activeFrontThumb && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  {/* Left 7 cols: Full-Size YouTube Feed Mockup Stage */}
                  <div className="studio-card overflow-hidden rounded-3xl lg:col-span-7">
                    <button
                      type="button"
                      onClick={() => openLightbox(thumbLightboxList, safeThumbIdx)}
                      title="Tap to inspect full-screen 16:9 thumbnail"
                      className="group relative block aspect-video w-full overflow-hidden bg-black"
                    >
                      <SheetImage
                        key={activeFrontThumb.url + (activeFrontThumb.mtimeMs || "")}
                        src={activeFrontThumb.url}
                        fallbackSrc={activeFrontThumb.fallbackUrl}
                        alt={activeFrontThumb.titleOnThumbnail || activeFrontThumb.title}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                      />
                      <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                        <Maximize2 className="h-3 w-3 text-amber-300" />
                        <span>Full-Screen Zoom</span>
                      </span>
                      <span className="pointer-events-none absolute bottom-3 right-3 rounded-md bg-black/85 px-2 py-0.5 font-mono text-xs font-bold text-white shadow-md">
                        {formatVideoDurationPreview(merged.totalPartsPlanned || 90)}
                      </span>
                    </button>

                    {/* Realistic YouTube Feed Metadata Preview */}
                    <div className="flex items-start gap-3 border-t border-white/[0.06] bg-[#0A0D18] p-4">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-amber-300/40 bg-gradient-to-br from-amber-400/25 to-violet-500/25 text-xs font-extrabold text-amber-200">
                        PRO
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm font-bold leading-snug text-white">
                          {activeFrontThumb.titleOnThumbnail || merged.titleHi || activeFrontThumb.title}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-400">
                          <span>{activeFrontThumb.resolution || "1920×1080"}</span>
                          {activeFrontThumb.sizeText && <span>• {activeFrontThumb.sizeText}</span>}
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              activeFrontThumb.isNanoPro
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-amber-400/15 text-amber-200"
                            }`}
                          >
                            {activeFrontThumb.isNanoPro
                              ? "Nano Banana Pro"
                              : `${activeFrontThumb.imageModel || "Legacy"} • Upgrade Pro`}
                          </span>
                          {activeFrontThumb.youtubeVideoId && (
                            <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                              YT Linked
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right 5 cols: Crisp Actions + A/B Variant Switcher */}
                  <div className="flex flex-col gap-4 lg:col-span-5">
                    <div className="studio-card space-y-3 rounded-3xl p-4">
                      <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                        Thumbnail Actions
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => openLightbox(thumbLightboxList, safeThumbIdx)}
                          className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-2.5 text-xs font-semibold text-zinc-100 transition hover:border-amber-300/45 hover:text-amber-100"
                        >
                          <Maximize2 className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                          <span>Inspect 4K</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerThumbDownload(
                              activeFrontThumb.url,
                              activeFrontThumb.fallbackUrl,
                              activeFrontThumb.fileName
                            )
                          }
                          className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/25"
                        >
                          <Download className="h-3.5 w-3.5 shrink-0" />
                          <span>Download JPG</span>
                        </button>
                        {onQuickPrompt && (
                          <button
                            type="button"
                            onClick={() =>
                              onQuickPrompt(
                                activeFrontThumb.lightboxItem.fixPrompt || "",
                                "Loaded Nano Banana Pro thumbnail edit prompt — describe your change & tap Send!"
                              )
                            }
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/40 bg-amber-400/12 px-3 py-2.5 text-xs font-bold text-amber-100 transition hover:bg-amber-400/22"
                          >
                            <Pencil className="h-3.5 w-3.5 shrink-0" />
                            <span>Edit (Pro)</span>
                          </button>
                        )}
                        {onQuickPrompt && (
                          <button
                            type="button"
                            onClick={() =>
                              onQuickPrompt(
                                `Upload the verified 16:9 thumbnail "${activeFrontThumb.relPath}" to our latest published/scheduled YouTube video for "${merged.titleHi}" (${merged.storySlug || "active workspace"}) using the sanctioned 0-credit YouTube thumbnail proxy ($SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail).`,
                                "Loaded 0-credit YouTube thumbnail upload command — tap Send!"
                              )
                            }
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25"
                          >
                            <Upload className="h-3.5 w-3.5 shrink-0" />
                            <span>Set on YouTube</span>
                          </button>
                        )}
                      </div>
                      <div className="truncate rounded-xl border border-white/[0.06] bg-black/30 px-3 py-2 font-mono text-[10px] text-zinc-400">
                        File: {activeFrontThumb.fileName}
                      </div>
                    </div>

                    {/* Multi-Variant A/B Comparison Switcher */}
                    {thumbnailItems.length > 1 && (
                      <div className="studio-card space-y-2.5 rounded-3xl p-4">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-amber-200">
                            A/B Click Variants ({thumbnailItems.length})
                          </span>
                          <span className="text-[10px] text-zinc-400">Tap to compare</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          {thumbnailItems.map((th, idx) => (
                            <button
                              key={th.id + th.relPath}
                              type="button"
                              onClick={() => setSelectedThumbIdx(idx)}
                              className={`group overflow-hidden rounded-2xl border text-left transition ${
                                idx === safeThumbIdx
                                  ? "border-amber-300 ring-2 ring-amber-300/40"
                                  : "border-white/[0.1] opacity-75 hover:opacity-100"
                              }`}
                            >
                              <div className="relative aspect-video w-full bg-black">
                                <SheetImage
                                  src={th.url}
                                  fallbackSrc={th.fallbackUrl}
                                  alt={th.title}
                                  className="h-full w-full object-cover"
                                />
                                <span className="absolute left-1.5 top-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                  Option #{idx + 1}
                                </span>
                                {idx === safeThumbIdx && (
                                  <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-amber-300 text-zinc-950">
                                    <Check className="h-3 w-3" />
                                  </span>
                                )}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Inline Full-Width Nano Banana Pro Generator Studio */}
              {showThumbComposer && (onQuickPrompt || onSendPrompt) && (
                <div className="studio-card overflow-hidden rounded-3xl border-amber-300/30">
                  <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-gradient-to-r from-amber-400/12 via-violet-500/8 to-transparent px-4 py-3.5 sm:px-5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                      <div className="min-w-0">
                        <h4 className="truncate text-sm font-extrabold text-white">
                          Generate High-CTR Thumbnail (Nano Banana Pro)
                        </h4>
                        <p className="truncate text-[11px] text-zinc-400">
                          Locked to story characters &amp; lighting • Auto switches back to Nano Banana 3 afterwards
                        </p>
                      </div>
                    </div>
                    {thumbnailItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setThumbComposerOpen(false)}
                        className="shrink-0 rounded-xl border border-white/[0.1] bg-white/[0.04] p-1.5 text-zinc-400 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="space-y-4 p-4 sm:p-5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setThumbVariantCount(1)}
                        className={`rounded-2xl border p-3.5 text-left transition ${
                          thumbVariantCount === 1
                            ? "border-amber-300/70 bg-amber-400/12"
                            : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-white">
                            1 Hero Thumbnail
                          </span>
                          {thumbVariantCount === 1 && (
                            <Check className="h-4 w-4 shrink-0 text-amber-300" />
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Crisp 1920×1080 16:9 click-magnet thumbnail
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setThumbVariantCount(2)}
                        className={`rounded-2xl border p-3.5 text-left transition ${
                          thumbVariantCount === 2
                            ? "border-amber-300/70 bg-amber-400/12"
                            : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-white">
                            2 A/B Click Variants
                          </span>
                          {thumbVariantCount === 2 && (
                            <Check className="h-4 w-4 shrink-0 text-amber-300" />
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Generate Option A &amp; B side-by-side to pick the highest-CTR winner
                        </p>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-bold text-zinc-200">
                            Hook Text on Thumbnail
                          </label>
                          <button
                            type="button"
                            onClick={() => setThumbIncludeText((v) => !v)}
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold transition ${
                              thumbIncludeText
                                ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                                : "border-white/[0.1] bg-white/[0.04] text-zinc-400"
                            }`}
                          >
                            {thumbIncludeText ? "Text ON (3–5 words)" : "Clean Visual Only"}
                          </button>
                        </div>
                        {thumbIncludeText && (
                          <input
                            type="text"
                            value={thumbHeadline}
                            onChange={(e) => setThumbHeadline(e.target.value)}
                            placeholder="e.g. 5-Mark Proof Trick (or blank for auto viral hook)"
                            className="w-full rounded-xl border border-white/[0.12] bg-[#06070D] px-3.5 py-2.5 text-base text-white placeholder:text-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
                          />
                        )}
                      </div>

                      <div className="space-y-2">
                        <label className="block text-xs font-bold text-zinc-200">
                          Emotion / Visual Direction (Optional)
                        </label>
                        <textarea
                          rows={2}
                          value={thumbCustomDir}
                          onChange={(e) => setThumbCustomDir(e.target.value)}
                          placeholder="e.g. Expressive close-up face, dramatic golden rim-light, high contrast..."
                          className="w-full resize-none rounded-xl border border-white/[0.12] bg-[#06070D] px-3.5 py-2.5 text-base text-white placeholder:text-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-2.5 border-t border-white/[0.06] pt-3.5 sm:flex-row sm:items-center sm:justify-end">
                      <button
                        type="button"
                        onClick={() => handleConfirmGenerateThumbnail(false)}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/[0.08]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>Edit in Chat</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleConfirmGenerateThumbnail(Boolean(onSendPrompt && canSendNow))
                        }
                        className="studio-gold-glow inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-5 py-2.5 text-xs font-extrabold text-zinc-950 transition hover:brightness-105"
                      >
                        <Sparkles className="h-4 w-4 shrink-0" />
                        <span>
                          {onSendPrompt && canSendNow
                            ? "Generate Now (Nano Banana Pro)"
                            : "Load Nano Banana Pro Prompt"}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 3: FULL-SCREEN VISUAL SHEETS STUDIO (CAST / LOCATIONS / FRAMES / QA)  */}
          {/* ========================================================================= */}
          {workspaceTab === "sheets" && (
            <div className="space-y-4">
              {/* Sheets Sub-Bar: Category Pills + Drive Sync + Approve All */}
              <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                  {(
                    [
                      {
                        id: "characters" as const,
                        label: isMotion ? "Style" : "Cast",
                        count: merged.characters.length,
                        icon: Users,
                      },
                      {
                        id: "environments" as const,
                        label: "Locations",
                        count: merged.environments.length,
                        icon: MapPin,
                      },
                      {
                        id: "frames" as const,
                        label: "Start Frames",
                        count: startFrameItems.length,
                        icon: Images,
                      },
                      {
                        id: "qa" as const,
                        label: "QA Sheets",
                        count: qaSheetItems.length,
                        icon: Layers,
                      },
                    ]
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = sheetsTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSheetsTab(t.id)}
                        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-bold transition ${
                          active
                            ? "border border-amber-300/60 bg-amber-400/18 text-amber-100"
                            : "border border-transparent bg-white/[0.03] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{t.label}</span>
                        <span className="rounded-md bg-black/35 px-1.5 py-0.2 font-mono text-[10px]">
                          {t.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {driveSync?.videoFolderUrl && (
                    <a
                      href={driveSync.videoFolderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                      <span>Drive</span>
                    </a>
                  )}
                  {conversationId && (
                    <button
                      type="button"
                      disabled={isDriveSyncing}
                      onClick={handleTriggerDriveSync}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:border-amber-300/45 hover:text-amber-100 disabled:opacity-60"
                    >
                      {isDriveSyncing ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <CloudUpload className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      )}
                      <span>{isDriveSyncing ? "Syncing..." : "Sync Drive"}</span>
                    </button>
                  )}
                  {onQuickPrompt && totalSheetsCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onQuickPrompt(
                          isMotion
                            ? `Approved all style sheets, scene previews, and QA sheets for Motion Studio project "${merged.titleHi}" (${merged.storySlug || "active workspace"}). Proceed to full ElevenLabs voiceover + scene-by-scene Motion render & final HD export now!`
                            : `Approved all character, environment, and start-frame sheets for "${merged.titleHi}" (${merged.storySlug || "active workspace"}). Proceed to the next stage now!`,
                          "Loaded sheets approval message — review or tap Send!"
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-3.5 py-1.5 text-[11px] font-extrabold text-zinc-950 transition hover:brightness-110"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Approve Sheets</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Cast / Character Sheets Grid */}
              {sheetsTab === "characters" && (
                <>
                  {merged.characters.length === 0 ? (
                    <div className="studio-card rounded-3xl p-10 text-center">
                      <Users className="mx-auto h-8 w-8 text-zinc-600" />
                      <div className="mt-3 text-sm font-bold text-white">
                        No Character Sheets Yet
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        Run Stage 2 FREE Nano Banana 3 sheets to lock your cast portraits &amp; 5-angle turnarounds.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {merged.characters.map((ch) => {
                        const imgUrls = resolveImageUrls(
                          ch.imageRelPath,
                          ch.imageMtimeMs,
                          ch.driveFileId
                        );
                        const lbIdx = charItems.findIndex((it) => it.id === ch.id);
                        return (
                          <div
                            key={ch.id}
                            className="studio-card flex flex-col overflow-hidden rounded-3xl"
                          >
                            {imgUrls.primary ? (
                              <button
                                type="button"
                                onClick={() => lbIdx >= 0 && openLightbox(charItems, lbIdx)}
                                className="group relative block aspect-video w-full overflow-hidden border-b border-white/[0.08] bg-black"
                              >
                                <SheetImage
                                  src={imgUrls.primary}
                                  fallbackSrc={imgUrls.fallback}
                                  alt={ch.nameHi}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                />
                                <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-md">
                                  <Maximize2 className="h-3 w-3 text-amber-300" />
                                  <span>Zoom</span>
                                </span>
                                {ch.qaPassed && (
                                  <span className="absolute left-2.5 top-2.5 rounded-full border border-emerald-400/40 bg-black/75 px-2 py-0.5 text-[10px] font-bold text-emerald-300 backdrop-blur-md">
                                    QA OK
                                  </span>
                                )}
                              </button>
                            ) : (
                              <div className="flex aspect-video w-full items-center justify-center border-b border-white/[0.06] bg-black/50 text-xs text-zinc-500">
                                Image pending...
                              </div>
                            )}
                            <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                              <div className="space-y-2">
                                <div>
                                  <div className="truncate text-sm font-extrabold text-white">
                                    {ch.nameHi}
                                  </div>
                                  {ch.nameEn && ch.nameEn !== ch.nameHi && (
                                    <div className="truncate text-[11px] font-medium text-amber-200/85">
                                      {ch.nameEn}
                                    </div>
                                  )}
                                  {ch.role && (
                                    <div className="mt-0.5 text-[11px] text-zinc-300">{ch.role}</div>
                                  )}
                                </div>
                                {ch.faceHairLock && (
                                  <p className="line-clamp-2 text-[11px] leading-relaxed text-zinc-400">
                                    <strong className="text-zinc-200">Face/Hair:</strong>{" "}
                                    {ch.faceHairLock}
                                  </p>
                                )}
                                {ch.wardrobeLock && (
                                  <p className="line-clamp-2 text-[11px] leading-relaxed text-zinc-400">
                                    <strong className="text-zinc-200">Outfit:</strong>{" "}
                                    {ch.wardrobeLock}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                                {ch.voiceProfile ? (
                                  <span className="flex min-w-0 items-center gap-1 text-[10px] text-zinc-300">
                                    <Volume2 className="h-3 w-3 shrink-0 text-amber-300" />
                                    <span className="truncate">{ch.voiceProfile}</span>
                                  </span>
                                ) : (
                                  <span className="font-mono text-[10px] text-zinc-500">
                                    {ch.id}
                                  </span>
                                )}
                                {onQuickPrompt && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onQuickPrompt(
                                        `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY character sheet "${ch.id}" (${ch.nameHi}) for 0 credits (keep all other character/environment sheets untouched). Fix needed: `,
                                        `Loaded fix prompt for ${ch.nameHi} — type your change & tap Send!`
                                      )
                                    }
                                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-300/35 bg-amber-400/12 px-2.5 py-1 text-[10px] font-bold text-amber-100 hover:bg-amber-400/22"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    <span>Fix (0 cr)</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* Location / Environment Plates Grid */}
              {sheetsTab === "environments" && (
                <>
                  {merged.environments.length === 0 ? (
                    <div className="studio-card rounded-3xl p-10 text-center">
                      <MapPin className="mx-auto h-8 w-8 text-zinc-600" />
                      <div className="mt-3 text-sm font-bold text-white">
                        No Location Plates Yet
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        Empty character-free set plates will appear here once generated in Stage 2.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {merged.environments.map((env) => {
                        const imgUrls = resolveImageUrls(
                          env.imageRelPath,
                          env.imageMtimeMs,
                          env.driveFileId
                        );
                        const lbIdx = envItems.findIndex((it) => it.id === env.id);
                        return (
                          <div
                            key={env.id}
                            className="studio-card flex flex-col overflow-hidden rounded-3xl"
                          >
                            {imgUrls.primary ? (
                              <button
                                type="button"
                                onClick={() => lbIdx >= 0 && openLightbox(envItems, lbIdx)}
                                className="group relative block aspect-video w-full overflow-hidden border-b border-white/[0.08] bg-black"
                              >
                                <SheetImage
                                  src={imgUrls.primary}
                                  fallbackSrc={imgUrls.fallback}
                                  alt={env.nameHi}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                />
                                <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-md">
                                  <Maximize2 className="h-3 w-3 text-amber-300" />
                                  <span>Zoom</span>
                                </span>
                                {env.qaPassed && (
                                  <span className="absolute left-2.5 top-2.5 rounded-full border border-emerald-400/40 bg-black/75 px-2 py-0.5 text-[10px] font-bold text-emerald-300 backdrop-blur-md">
                                    Plate OK
                                  </span>
                                )}
                              </button>
                            ) : (
                              <div className="flex aspect-video w-full items-center justify-center border-b border-white/[0.06] bg-black/50 text-xs text-zinc-500">
                                Plate pending...
                              </div>
                            )}
                            <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1.5">
                                  <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                                  <span className="truncate text-sm font-extrabold text-white">
                                    {env.nameHi}
                                  </span>
                                </div>
                                {env.nameEn && env.nameEn !== env.nameHi && (
                                  <div className="truncate text-[11px] text-amber-200/80">
                                    {env.nameEn}
                                  </div>
                                )}
                                {env.description && (
                                  <p className="line-clamp-3 text-[11px] leading-relaxed text-zinc-400">
                                    {env.description}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                                <span className="truncate font-mono text-[10px] text-zinc-500">
                                  {env.id}
                                </span>
                                {onQuickPrompt && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onQuickPrompt(
                                        `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY environment sheet "${env.id}" (${env.nameHi}) for 0 credits (keep all other sheets untouched). Fix needed: `,
                                        `Loaded fix prompt for ${env.nameHi} — type your change & tap Send!`
                                      )
                                    }
                                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-300/35 bg-amber-400/12 px-2.5 py-1 text-[10px] font-bold text-amber-100 hover:bg-amber-400/22"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    <span>Fix (0 cr)</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* Scene Start Frames Grid */}
              {sheetsTab === "frames" && (
                <>
                  {startFrameItems.length === 0 ? (
                    <div className="studio-card rounded-3xl p-10 text-center">
                      <Images className="mx-auto h-8 w-8 text-zinc-600" />
                      <div className="mt-3 text-sm font-bold text-white">
                        No Start Frames Saved Yet
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        All Stage 2 Scene → Part start-frame images will display in a clean gallery here.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                      {startFrameItems.map((sf, idx) => (
                        <div
                          key={sf.id}
                          className="studio-card group overflow-hidden rounded-2xl transition hover:border-amber-300/40"
                        >
                          <button
                            type="button"
                            onClick={() => openLightbox(startFrameItems, idx)}
                            className="relative block aspect-video w-full overflow-hidden border-b border-white/[0.08] bg-black"
                          >
                            <SheetImage
                              src={sf.url}
                              fallbackSrc={sf.fallbackUrl}
                              alt={sf.title}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                            />
                            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-md">
                              <Maximize2 className="h-3 w-3 text-amber-300" />
                              <span>Zoom</span>
                            </span>
                          </button>
                          <div className="space-y-1.5 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-bold text-white">
                                {sf.title}
                              </span>
                              {sf.fixPrompt && onQuickPrompt && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onQuickPrompt(
                                      sf.fixPrompt!,
                                      `Loaded 0-credit fix prompt for ${sf.title} — type your change & tap Send!`
                                    )
                                  }
                                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-amber-300/35 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-400/20"
                                >
                                  <Pencil className="h-2.5 w-2.5" />
                                  <span>Fix</span>
                                </button>
                              )}
                            </div>
                            <p className="line-clamp-2 text-[11px] leading-snug text-zinc-400">
                              {sf.description || sf.subtitle}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* QA Contact Sheets Grid */}
              {sheetsTab === "qa" && (
                <>
                  {qaSheetItems.length === 0 ? (
                    <div className="studio-card rounded-3xl p-10 text-center">
                      <Layers className="mx-auto h-8 w-8 text-zinc-600" />
                      <div className="mt-3 text-sm font-bold text-white">
                        No QA Contact Sheets Yet
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        Permanent QA contact sheets saved in <code className="text-zinc-200">qa/</code> will appear here for full-screen review.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {qaSheetItems.map((q, idx) => (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => openLightbox(qaSheetItems, idx)}
                          className="studio-card group block w-full overflow-hidden rounded-3xl text-left transition hover:border-amber-300/45"
                        >
                          <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-white/[0.08] bg-black">
                            <SheetImage
                              src={q.url}
                              fallbackSrc={q.fallbackUrl}
                              alt={q.title}
                              className="h-full w-full object-contain transition duration-300 group-hover:scale-[1.01]"
                            />
                            <span className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-xl bg-black/80 px-2.5 py-1 text-[10px] font-bold text-white backdrop-blur-md">
                              <Maximize2 className="h-3 w-3 text-amber-300" />
                              <span>Inspect Full Screen</span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 p-4">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold text-white">
                                {q.title}
                              </div>
                              <div className="truncate text-[11px] text-zinc-400">
                                {q.subtitle}
                              </div>
                            </div>
                            <span className="shrink-0 whitespace-nowrap rounded-full border border-violet-400/35 bg-violet-500/15 px-2.5 py-0.5 text-[10px] font-bold text-violet-200">
                              QA Sheet
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 4: FULL-SCREEN 9:16 SHORTS ORGANIZER (LINKED + STANDALONE — BOTH!)    */}
          {/* ========================================================================= */}
          {workspaceTab === "shorts" && (
            <div className="space-y-5">
              {/* Header Banner + Summary Counters */}
              <div className="studio-card overflow-hidden rounded-3xl">
                <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        <Link2 className="h-3 w-3 shrink-0" />
                        <span>Linked to Long Video</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/15 px-2.5 py-0.5 text-[10px] font-bold text-violet-200">
                        <Unlink className="h-3 w-3 shrink-0" />
                        <span>Standalone Shorts</span>
                      </span>
                    </div>
                    <h3 className="truncate text-base font-extrabold text-white sm:text-lg">
                      {isMotion ? "Motion Studio 9:16 Shorts" : "Google Flow 9:16 Shorts"} — Organizer
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                      <span className="inline-flex items-center gap-1 font-mono text-zinc-300">
                        <FolderOpen className="h-3.5 w-3.5 text-amber-300" />
                        ./{isMotion ? "motion_studio" : "google_flow"}/{effectiveParentLong?.storySlug || merged.storySlug || "<slug>"}/shorts/
                      </span>
                      <span className="hidden text-zinc-600 sm:inline">•</span>
                      <span>Standalone Shorts live in their own top-level folder</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {conversationId && (
                      <button
                        type="button"
                        disabled={isDriveSyncing}
                        onClick={handleTriggerDriveSync}
                        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-amber-300/45 hover:text-amber-100 disabled:opacity-60"
                      >
                        {isDriveSyncing ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        ) : (
                          <CloudUpload className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                        )}
                        <span>Sync Drive</span>
                      </button>
                    )}
                    {(onQuickPrompt || onSendPrompt) && (
                      <button
                        type="button"
                        onClick={() => setShortsComposerOpen((v) => !v)}
                        className="studio-gold-glow inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-4 py-2 text-xs font-extrabold text-zinc-950 transition hover:brightness-105"
                      >
                        <Smartphone className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {shortsComposerOpen ? "Hide Builder" : "+ Create Short"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 3 Clean Organizer Metrics */}
                <div className="grid grid-cols-3 gap-2 border-t border-white/[0.06] bg-black/30 px-4 py-3 sm:px-5">
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/90">
                      Linked to Long
                    </div>
                    <div className="mt-0.5 text-lg font-extrabold text-emerald-300">
                      {linkedShortsItems.length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-violet-400/25 bg-violet-500/[0.08] px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-200/90">
                      Standalone
                    </div>
                    <div className="mt-0.5 text-lg font-extrabold text-violet-200">
                      {standaloneShortsItems.length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-amber-300/20 bg-amber-400/[0.06] px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-200/90">
                      Ready MP4
                    </div>
                    <div className="mt-0.5 text-lg font-extrabold text-amber-200">
                      {readyShortsCount}
                    </div>
                  </div>
                </div>
              </div>

              {/* Inline Unified Shorts Builder: Linked to Long Video OR Standalone Short! */}
              {showShortsComposer && (onQuickPrompt || onSendPrompt) && (
                <div className="studio-card overflow-hidden rounded-3xl border-amber-300/30">
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-gradient-to-r from-amber-400/12 via-violet-500/8 to-transparent px-4 py-3.5 sm:px-5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Smartphone className="h-4 w-4 shrink-0 text-amber-300" />
                      <div className="min-w-0">
                        <h4 className="truncate text-sm font-extrabold text-white">
                          9:16 Shorts Builder ({isMotion ? "Remotion 4 / HyperFrames" : "Google Flow PRO"})
                        </h4>
                        <p className="truncate text-[11px] text-zinc-400">
                          Choose whether this Short links back to a 16:9 Long Video OR runs completely Standalone
                        </p>
                      </div>
                    </div>
                    {allShortsCombined.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShortsComposerOpen(false)}
                        className="shrink-0 rounded-xl border border-white/[0.1] bg-white/[0.04] p-1.5 text-zinc-400 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="space-y-4 p-4 sm:p-5">
                    {/* Linked vs Standalone Selector */}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setShortsCreateMode("linked")}
                        className={`rounded-2xl border p-3.5 text-left transition ${
                          shortsCreateMode === "linked"
                            ? "border-emerald-400/75 bg-emerald-500/15"
                            : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-white">
                            <Link2 className="h-3.5 w-3.5 text-emerald-300" />
                            <span>Linked to a Long Video</span>
                          </span>
                          {shortsCreateMode === "linked" && (
                            <Check className="h-4 w-4 shrink-0 text-emerald-300" />
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Related Video funnel saved inside <code className="text-zinc-200">&lt;long_slug&gt;/shorts/</code> &amp; synced to <code className="text-zinc-200">07_Linked_Shorts/</code>
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShortsCreateMode("standalone")}
                        className={`rounded-2xl border p-3.5 text-left transition ${
                          shortsCreateMode === "standalone"
                            ? "border-violet-400/75 bg-violet-500/15"
                            : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-white">
                            <Unlink className="h-3.5 w-3.5 text-violet-300" />
                            <span>Standalone Short (Not Linked)</span>
                          </span>
                          {shortsCreateMode === "standalone" && (
                            <Check className="h-4 w-4 shrink-0 text-violet-300" />
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Independent 9:16 viral Short in its own project folder (<code className="text-zinc-200">linked_long_project: null</code>)
                        </p>
                      </button>
                    </div>

                    {shortsCreateMode === "linked" ? (
                      <>
                        {availableLongVideos.length > 0 && (
                          <div className="space-y-1.5">
                            <label className="text-xs font-bold text-zinc-200">
                              Parent 16:9 Long Video to Link
                            </label>
                            <select
                              value={effectiveParentLong?.storySlug || ""}
                              onChange={(e) => setSelectedParentLongSlug(e.target.value)}
                              className="w-full rounded-xl border border-white/[0.12] bg-[#06070D] px-3 py-2.5 text-xs font-semibold text-white focus:border-emerald-400/60 focus:outline-none"
                            >
                              {availableLongVideos.map((lv) => (
                                <option key={lv.projectRelDir || lv.storySlug} value={lv.storySlug}>
                                  {lv.titleHi || lv.storySlug} ({lv.storySlug})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                          <div className="space-y-2">
                            <label className="text-xs font-bold text-zinc-200">
                              Number of Linked Shorts
                            </label>
                            <div className="grid grid-cols-3 gap-2">
                              {([2, 3, 4] as const).map((cnt) => (
                                <button
                                  key={cnt}
                                  type="button"
                                  onClick={() => setShortsCount(cnt)}
                                  className={`rounded-2xl border p-3 text-center transition ${
                                    shortsCount === cnt
                                      ? "border-amber-300/75 bg-amber-400/15 text-white"
                                      : "border-white/[0.08] bg-white/[0.025] text-zinc-300 hover:border-white/[0.18]"
                                  }`}
                                >
                                  <div className="text-sm font-extrabold">{cnt} Shorts</div>
                                  <div className="mt-0.5 text-[10px] text-zinc-400">
                                    {cnt === 2
                                      ? "Safest minimal"
                                      : cnt === 3
                                      ? "Balanced funnel"
                                      : "Full chapter"}
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold text-zinc-200">
                              Workflow Stage
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setShortsScriptFirst(true)}
                                className={`rounded-2xl border p-3 text-left transition ${
                                  shortsScriptFirst
                                    ? "border-emerald-400/70 bg-emerald-500/15"
                                    : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-xs font-extrabold text-white">
                                    1. Scripts First
                                  </span>
                                  {shortsScriptFirst && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                                  )}
                                </div>
                                <p className="mt-1 text-[10px] text-zinc-400">
                                  Review {shortsCount} scripts at 0 credits first
                                </p>
                              </button>

                              <button
                                type="button"
                                onClick={() => setShortsScriptFirst(false)}
                                className={`rounded-2xl border p-3 text-left transition ${
                                  !shortsScriptFirst
                                    ? "border-amber-300/70 bg-amber-400/15"
                                    : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-xs font-extrabold text-white">
                                    {isMotion ? "2. Remotion Build" : "2. 9:16 Visuals"}
                                  </span>
                                  {!shortsScriptFirst && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                                  )}
                                </div>
                                <p className="mt-1 text-[10px] text-zinc-400">
                                  {isMotion
                                    ? "Render Remotion 9:16 + studio-edit V6"
                                    : "FREE Nano Banana 3 vertical start frames"}
                                </p>
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                        <div className="space-y-2">
                          <label className="text-xs font-bold text-zinc-200">
                            Standalone Short Topic
                          </label>
                          <input
                            type="text"
                            value={standaloneTopic}
                            onChange={(e) => setStandaloneTopic(e.target.value)}
                            placeholder="e.g. Why 90% Railway Aspirants Miss This Document Rule..."
                            className="w-full rounded-xl border border-white/[0.12] bg-[#06070D] px-3.5 py-2.5 text-base text-white placeholder:text-zinc-500 focus:border-violet-400/60 focus:outline-none sm:text-xs"
                          />
                        </div>

                        <div className="space-y-2">
                          <label className="text-xs font-bold text-zinc-200">
                            Workflow Stage
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setShortsScriptFirst(true)}
                              className={`rounded-2xl border p-3 text-left transition ${
                                shortsScriptFirst
                                  ? "border-emerald-400/70 bg-emerald-500/15"
                                  : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-extrabold text-white">
                                  1. Script First
                                </span>
                                {shortsScriptFirst && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                                )}
                              </div>
                              <p className="mt-1 text-[10px] text-zinc-400">
                                3 hooks + script at 0 credits
                              </p>
                            </button>

                            <button
                              type="button"
                              onClick={() => setShortsScriptFirst(false)}
                              className={`rounded-2xl border p-3 text-left transition ${
                                !shortsScriptFirst
                                  ? "border-violet-400/70 bg-violet-500/15"
                                  : "border-white/[0.08] bg-white/[0.025] hover:border-white/[0.18]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-extrabold text-white">
                                  {isMotion ? "2. Render Now" : "2. Stage 2 Sheets"}
                                </span>
                                {!shortsScriptFirst && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                                )}
                              </div>
                              <p className="mt-1 text-[10px] text-zinc-400">
                                {isMotion ? "Full Remotion 9:16 + GPU 0" : "FREE 9:16 Nano Banana 3"}
                              </p>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="text-xs font-bold text-zinc-200">
                        Key Concepts / Hooks / Style Notes (Optional)
                      </label>
                      <textarea
                        rows={2}
                        value={shortsCustomFocus}
                        onChange={(e) => setShortsCustomFocus(e.target.value)}
                        placeholder={
                          shortsCreateMode === "linked"
                            ? "e.g. 1) Twist Hook, 2) Core Mistake Trap, 3) 30-Second Formula Shortcut, 4) Proof Challenge..."
                            : "e.g. Fast editorial pace, bold 3D icons, strong 0:00 shock question..."
                        }
                        className="w-full resize-none rounded-xl border border-white/[0.12] bg-[#06070D] px-3.5 py-2.5 text-base text-white placeholder:text-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
                      />
                    </div>

                    <div className="flex flex-col gap-2.5 border-t border-white/[0.06] pt-3.5 sm:flex-row sm:items-center sm:justify-end">
                      <button
                        type="button"
                        onClick={() => handleConfirmGenerateShorts(false)}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/[0.08]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>Edit in Chat</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleConfirmGenerateShorts(Boolean(onSendPrompt && canSendNow))
                        }
                        className="studio-gold-glow inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-5 py-2.5 text-xs font-extrabold text-zinc-950 transition hover:brightness-105"
                      >
                        <Smartphone className="h-4 w-4 shrink-0" />
                        <span>
                          {shortsCreateMode === "standalone"
                            ? shortsScriptFirst
                              ? "Write Standalone Short Script (0 cr)"
                              : isMotion
                              ? "Build Standalone 9:16 Short"
                              : "Generate Standalone 9:16 Sheets"
                            : shortsScriptFirst
                            ? `Write ${shortsCount} Linked Scripts (0 cr)`
                            : isMotion
                            ? `Build ${shortsCount} Linked Remotion Shorts`
                            : `Generate ${shortsCount} 9:16 Visual Sheets`}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Organized Filterable Shorts Grid (All | Linked to Long | Standalone) */}
              {allShortsCombined.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                      {(
                        [
                          ["all", `All Shorts (${allShortsCombined.length})`],
                          ["linked", `Linked to Long (${linkedShortsItems.length})`],
                          ["standalone", `Standalone (${standaloneShortsItems.length})`],
                        ] as const
                      ).map(([fKey, fLabel]) => (
                        <button
                          key={fKey}
                          type="button"
                          onClick={() => setShortsLinkFilter(fKey)}
                          className={`shrink-0 whitespace-nowrap rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                            shortsLinkFilter === fKey
                              ? "border border-amber-300/60 bg-amber-400/18 text-amber-100"
                              : "border border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {fLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {visibleShortsItems.length === 0 ? (
                    <div className="studio-card rounded-3xl p-8 text-center">
                      <Smartphone className="mx-auto h-7 w-7 text-zinc-600" />
                      <div className="mt-2 text-xs font-bold text-white">
                        No {shortsLinkFilter === "linked" ? "Linked" : "Standalone"} Shorts Yet
                      </div>
                      <p className="mt-1 text-[11px] text-zinc-400">
                        Use the Shorts Builder above to create a{" "}
                        {shortsLinkFilter === "linked" ? "Linked Short attached to a Long Video" : "Standalone 9:16 Short"}.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {visibleShortsItems.map((sh, index) => {
                        const isLinkedShort = sh.linkMode !== "standalone";
                        const shortNum = String(index + 1).padStart(2, "0");
                        const driveViewUrl = sh.driveFileId
                          ? `https://drive.google.com/file/d/${encodeURIComponent(sh.driveFileId)}/view`
                          : sh.driveFolderUrl || null;
                        const driveDownloadUrl = sh.driveFileId
                          ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(sh.driveFileId)}`
                          : null;
                        const posterUrls = sh.posterRelPath
                          ? resolveImageUrls(
                              sh.posterRelPath,
                              sh.posterMtimeMs,
                              sh.posterDriveFileId
                            )
                          : null;
                        const sizeLabel = formatThumbBytes(sh.sizeBytes);
                        const parentLongMatch = isLinkedShort
                          ? availableLongVideos.find(
                              (lv) =>
                                lv.storySlug.toLowerCase() === (sh.linkedLongSlug || "").toLowerCase()
                            ) || null
                          : null;
                        const checklist = isLinkedShort
                          ? [
                              `Linked Short #${shortNum}: ${sh.fileName}`,
                              `Set YouTube Studio "Related Video" to: ${sh.linkedLongTitle || merged.titleHi}`,
                              sh.linkedLongYoutubeId
                                ? `Long Video URL: https://www.youtube.com/watch?v=${sh.linkedLongYoutubeId}`
                                : `Long Video Project: ./${isMotion ? "motion_studio" : "google_flow"}/${sh.linkedLongSlug || merged.storySlug}/`,
                              `Settings: Education | Hindi | Not Made for Kids | #shorts`,
                            ].join("\n")
                          : [
                              `Standalone Short #${shortNum}: ${sh.title}`,
                              `Mode: Standalone 9:16 Short (No Related Video required)`,
                              `Project: ${sh.projectRelDir || sh.relPath}`,
                              `Settings: Hindi | Not Made for Kids | #shorts`,
                            ].join("\n");

                        return (
                          <div
                            key={`${sh.linkMode}-${sh.id}-${sh.relPath}`}
                            className="studio-card flex flex-col overflow-hidden rounded-3xl"
                          >
                            {/* Top Poster / Numbered Storyboard Header */}
                            {posterUrls?.primary ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openLightbox(
                                    [
                                      {
                                        id: sh.id,
                                        title: `Short #${shortNum} — ${sh.title}`,
                                        subtitle: sh.fileName,
                                        description: sh.hookText || undefined,
                                        url: posterUrls.primary,
                                        fallbackUrl: posterUrls.fallback,
                                        driveViewUrl: posterUrls.driveViewUrl,
                                      },
                                    ],
                                    0
                                  )
                                }
                                className="group relative block aspect-video w-full overflow-hidden border-b border-white/[0.08] bg-black"
                              >
                                <SheetImage
                                  src={posterUrls.primary}
                                  fallbackSrc={posterUrls.fallback}
                                  alt={sh.title}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                />
                                <span
                                  className={`absolute left-2.5 top-2.5 rounded-lg px-2 py-0.5 font-mono text-[10px] font-extrabold backdrop-blur-md ${
                                    isLinkedShort
                                      ? "bg-emerald-500/85 text-zinc-950"
                                      : "bg-violet-500/90 text-white"
                                  }`}
                                >
                                  {isLinkedShort ? `LINKED #${shortNum}` : `STANDALONE #${shortNum}`} • 9:16
                                </span>
                                <span
                                  className={`absolute right-2.5 top-2.5 rounded-full px-2 py-0.5 text-[10px] font-bold backdrop-blur-md ${
                                    sh.status === "done"
                                      ? "bg-emerald-500/85 text-zinc-950"
                                      : "bg-amber-300/90 text-zinc-950"
                                  }`}
                                >
                                  {sh.status === "done" ? "Ready MP4" : "Script / WIP"}
                                </span>
                              </button>
                            ) : (
                              <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-gradient-to-r from-white/[0.04] via-amber-400/[0.06] to-transparent px-4 py-3">
                                <div className="flex items-center gap-2">
                                  <span className="flex h-7 w-7 items-center justify-center rounded-xl border border-amber-300/40 bg-amber-400/15 font-mono text-xs font-extrabold text-amber-200">
                                    #{shortNum}
                                  </span>
                                  <span
                                    className={`rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                                      isLinkedShort
                                        ? "border border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                                        : "border border-violet-400/40 bg-violet-500/20 text-violet-200"
                                    }`}
                                  >
                                    {isLinkedShort ? "Linked" : "Standalone"}
                                  </span>
                                </div>
                                <span
                                  className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                    sh.status === "done"
                                      ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                      : "border border-amber-300/40 bg-amber-400/15 text-amber-200"
                                  }`}
                                >
                                  {sh.status === "done" ? "Ready MP4" : "Script / WIP"}
                                </span>
                              </div>
                            )}

                            {/* Card Body */}
                            <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                              <div className="space-y-2.5">
                                <div>
                                  <div className="line-clamp-2 text-sm font-extrabold leading-snug text-white">
                                    {sh.title}
                                  </div>
                                  <div className="mt-1 truncate font-mono text-[10px] text-zinc-400">
                                    {sh.fileName}
                                    {sizeLabel ? ` • ${sizeLabel}` : ""}
                                  </div>
                                </div>

                                {sh.hookText && (
                                  <p className="line-clamp-3 rounded-xl border border-white/[0.06] bg-black/30 p-2.5 text-[11px] leading-relaxed text-zinc-300">
                                    {sh.hookText}
                                  </p>
                                )}

                                {isLinkedShort ? (
                                  <button
                                    type="button"
                                    disabled={!parentLongMatch || !onSelectVideo}
                                    onClick={() => {
                                      if (parentLongMatch && onSelectVideo) {
                                        setWorkspaceTab("production");
                                        onSelectVideo(
                                          parentLongMatch.isLatest ? null : parentLongMatch.projectRelDir
                                        );
                                      }
                                    }}
                                    className="flex w-full items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-2.5 py-1.5 text-left text-[10px] text-emerald-200 transition hover:bg-emerald-500/[0.14] disabled:cursor-default"
                                  >
                                    <Link2 className="h-3 w-3 shrink-0 text-emerald-400" />
                                    <span className="min-w-0 flex-1 truncate">
                                      Linked Long: {sh.linkedLongTitle || merged.titleHi}
                                    </span>
                                  </button>
                                ) : (
                                  <div className="flex items-center gap-1.5 rounded-xl border border-violet-400/25 bg-violet-500/[0.08] px-2.5 py-1.5 text-[10px] text-violet-200">
                                    <Unlink className="h-3 w-3 shrink-0 text-violet-300" />
                                    <span className="min-w-0 flex-1 truncate">
                                      Standalone 9:16 Short (Independent)
                                    </span>
                                  </div>
                                )}
                              </div>

                              {/* Clean Card Action Footer */}
                              <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                                {sh.projectRelDir && onSelectVideo && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setWorkspaceTab("production");
                                      onSelectVideo(sh.projectRelDir || null);
                                    }}
                                    className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/40 bg-amber-400/15 px-3 py-2 text-[11px] font-bold text-amber-100 transition hover:bg-amber-400/25"
                                  >
                                    <Clapperboard className="h-3.5 w-3.5 shrink-0" />
                                    <span>Open Project</span>
                                  </button>
                                )}
                                {driveViewUrl ? (
                                  <a
                                    href={driveViewUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-3 py-2 text-[11px] font-extrabold text-zinc-950 transition hover:brightness-105"
                                  >
                                    <Play className="h-3 w-3 shrink-0 fill-current" />
                                    <span>Watch</span>
                                  </a>
                                ) : !sh.projectRelDir ? (
                                  <button
                                    type="button"
                                    onClick={handleTriggerDriveSync}
                                    disabled={isDriveSyncing}
                                    className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-2 text-[11px] font-bold text-zinc-200 hover:bg-white/[0.1] disabled:opacity-50"
                                  >
                                    <CloudUpload className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                                    <span>Sync Drive</span>
                                  </button>
                                ) : null}
                                {driveDownloadUrl && (
                                  <a
                                    href={driveDownloadUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    title="Download 9:16 Short MP4"
                                    className="inline-flex shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 p-2 text-emerald-200 hover:bg-emerald-500/25"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => copyLine(`short-org-${sh.id}`, checklist)}
                                  title="Copy YouTube Upload Checklist"
                                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-[11px] font-semibold text-zinc-200 hover:border-amber-300/45 hover:text-amber-100"
                                >
                                  {copiedKey === `short-org-${sh.id}` ? (
                                    <>
                                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                                      <span className="text-emerald-300">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3.5 w-3.5" />
                                      <span>Checklist</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Edge-to-Edge Full-Screen Zoom Lightbox (z-[70] + Keyboard Arrows/Escape) */}
      {activeLightbox && (
        <div
          onClick={() => setLightboxList([])}
          className="fixed inset-0 z-[70] flex h-[100dvh] w-full flex-col bg-black/98 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#090C16] px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-extrabold text-white sm:text-sm">
                  {activeLightbox.title}
                  {lightboxList.length > 1
                    ? ` (${lightboxIdx + 1}/${lightboxList.length})`
                    : ""}
                </div>
                {activeLightbox.subtitle && (
                  <div className="truncate text-[10px] text-zinc-400">
                    {activeLightbox.subtitle}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLightboxList([])}
                className="shrink-0 rounded-xl border border-white/[0.1] bg-white/[0.05] p-1.5 text-zinc-200 hover:bg-white/[0.12] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Sub-Toolbar */}
            <div className="no-scrollbar flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/[0.06] bg-[#0B0E19] px-4 py-2">
              {activeLightbox.driveViewUrl && (
                <a
                  href={activeLightbox.driveViewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>Open in Drive</span>
                </a>
              )}
              <button
                type="button"
                onClick={() =>
                  triggerThumbDownload(
                    activeLightbox.url,
                    activeLightbox.fallbackUrl,
                    activeLightbox.fileName || `${activeLightbox.id}.jpg`
                  )
                }
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-300/40 bg-amber-400/15 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-400/25"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>Download</span>
              </button>
              <a
                href={activeLightbox.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.12] bg-white/[0.05] px-3 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/[0.1]"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span>Full Res</span>
              </a>
            </div>

            {/* Image Canvas */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black p-2 sm:p-5">
              <SheetImage
                key={activeLightbox.id + activeLightbox.url}
                src={activeLightbox.url}
                fallbackSrc={activeLightbox.fallbackUrl}
                alt={activeLightbox.title}
                className="h-full w-full object-contain"
              />
              {lightboxList.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIdx((i) => (i - 1 + lightboxList.length) % lightboxList.length)
                    }
                    className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-black/80 p-2.5 text-white hover:bg-white/15"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLightboxIdx((i) => (i + 1) % lightboxList.length)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-black/80 p-2.5 text-white hover:bg-white/15"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {(activeLightbox.description || (activeLightbox.fixPrompt && onQuickPrompt)) && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#090C16] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {activeLightbox.description && (
                  <p className="min-w-0 flex-1 text-xs leading-relaxed text-zinc-300">
                    {activeLightbox.description}
                  </p>
                )}
                {activeLightbox.fixPrompt && onQuickPrompt && (
                  <button
                    type="button"
                    onClick={() => {
                      const promptText = activeLightbox.fixPrompt!;
                      const title = activeLightbox.title;
                      setLightboxList([]);
                      onQuickPrompt(
                        promptText,
                        `Loaded 0-credit fix prompt for ${title} — type your change & tap Send!`
                      );
                    }}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300/45 bg-amber-400/15 px-3.5 py-2 text-xs font-bold text-amber-100 hover:bg-amber-400/25"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Request Fix (0 cr)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* OpenArt-Style Google Flow Director Studio Modal (z-[65]) */}
      {!isMotion && (
        <FlowDirectorModal
          open={directorModalOpen}
          onClose={() => setDirectorModalOpen(false)}
          titleHi={merged.titleHi}
          storySlug={merged.storySlug}
          defaultFormat={merged.format}
          canSendNow={canSendNow}
          onQuickPrompt={onQuickPrompt}
          onSendPrompt={onSendPrompt}
        />
      )}
    </div>
  );
}
