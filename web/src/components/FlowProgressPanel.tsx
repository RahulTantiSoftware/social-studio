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
  Pencil,
  Play,
  RotateCcw,
  Search,
  Smartphone,
  Sparkles,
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
type SheetGalleryTab = "characters" | "environments" | "qa" | "frames" | "thumbnails" | "shorts";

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
  titleHi,
  storySlug,
  variantCount = 1,
  includeText = true,
  headlineText = "",
  customDirection = "",
}: {
  titleHi?: string;
  storySlug?: string;
  variantCount?: 1 | 2;
  includeText?: boolean;
  headlineText?: string;
  customDirection?: string;
}): string {
  const storyRef = titleHi
    ? `current 16:9 Google Flow story "${titleHi}" (${storySlug || "active workspace"})`
    : "the active 16:9 Google Flow story in this workspace";
  const cleanHeadline = headlineText.trim();
  const cleanDir = customDirection.trim();
  const countLine =
    variantCount === 2
      ? "Generate 2 distinct high-CTR A/B click-test thumbnail concepts (Option A & Option B) saved as final/*_Thumbnail_Pro_A_16x9.jpg and final/*_Thumbnail_Pro_B_16x9.jpg so I can compare both in the Front Preview and pick the highest-click winner."
      : "Generate 1 ultra-high-CTR YouTube 16:9 thumbnail saved as final/*_Thumbnail_Pro_16x9.jpg.";
  const textLine = includeText
    ? cleanHeadline
      ? `Include bold, ultra-legible high-contrast thumbnail headline text "${cleanHeadline}" (max 3–5 words, big thick outline & drop shadow readable at tiny mobile feed size, placed strictly in the top/left safe zone — NEVER bottom-right where YouTube's timestamp sits!).`
      : "Include a short, scroll-stopping 3–5 word bold Pure Devanagari Hindi headline in the top/left safe zone (huge high-contrast typography readable at mobile feed size; NEVER place text in the bottom-right YouTube timestamp corner!)."
    : "Keep the thumbnail 100% clean visual storytelling with ZERO text on the image (pure cinematic emotion & curiosity gap).";
  const customLine = cleanDir ? ` Extra visual direction: ${cleanDir}.` : "";

  return [
    `Generate a high-CTR YouTube 16:9 Thumbnail for ${storyRef} using STRICTLY **Nano Banana Pro** ONLY (Image | Model: Nano Banana Pro | 16:9 | x1 — ONLY use Nano Banana Pro for YouTube Thumbnails, NEVER Nano Banana 3 or Lite!).`,
    countLine,
    `Anchor strictly to the story's locked @char_* & @env_* assets from bible.json so characters match the video 100%, but maximize click-through rate: dramatic expressive close-up/medium hero faces (40–55% frame presence), peak emotional suspense/curiosity gap, vivid warm-vs-cool cinematic lighting and color contrast readable even at small mobile YouTube feed size.`,
    textLine + customLine,
    `Export crisp 1920x1080 JPG (<= 1.8 MB), save desktop+mobile feed legibility check in qa/qa_thumbnail_preview.jpg, update production_manifest.json (custom_thumbnail + thumbnails[] with "image_model": "NANO_BANANA_PRO" and "image_model_ui_label": "Nano Banana Pro") so the live Front Preview updates immediately, and switch Google Flow's Image model right back to Nano Banana 3 afterwards.`,
  ].join(" ");
}

export function buildLinkedShortsPrompt({
  titleHi,
  storySlug,
  shortCount = 4,
  scriptFirst = true,
  customFocus = "",
  linkedLongYoutubeId = "",
}: {
  titleHi?: string;
  storySlug?: string;
  shortCount?: 2 | 3 | 4;
  scriptFirst?: boolean;
  customFocus?: string;
  linkedLongYoutubeId?: string;
}): string {
  const safeSlug = (storySlug || "<active_video_slug>").trim();
  const folderPath = `./google_flow/${safeSlug}/shorts/`;
  const longRef = titleHi
    ? `"${titleHi}" (${safeSlug}${linkedLongYoutubeId ? `, YouTube ID: ${linkedLongYoutubeId}` : ""})`
    : `our active 16:9 long video (${safeSlug})`;
  const focusNote = customFocus.trim() ? ` Specific focus/topics: ${customFocus.trim()}.` : "";

  if (scriptFirst) {
    return [
      `ONLY write and show me the ${shortCount} linked 9:16 viral Shorts scripts FIRST — DO NOT generate any images, audio, or video yet (0 credits)!`,
      `1. Folder Lock: Keep all ${shortCount} Shorts strictly linked inside ${folderPath} (create subfolders short_01/..short_0${shortCount}/ and save the combined script at ${folderPath}shorts_${shortCount}_scripts.md — DO NOT create a separate disconnected top-level project folder!).`,
      `2. Link to Long Video (Related Video Funnel): Every Short is linked to our parent 16:9 long video ${longRef}. Read ./VIRAL_SCRIPT_PLAYBOOK.md, ./FLOW_AGENTS.md, and ./GEMINI.md first.`,
      `3. Write ${shortCount} completely distinct, standalone 9:16 (38–50s, 90–125 spoken Pure Devanagari words each) viral Hindi scripts covering the most important concepts from ${longRef} with zero repetitive templates, instant 0:00 pattern-interrupt hooks, 9:16 fresh Nano Banana 3 / Manim / KaTeX visual plan, 3-second comment challenge, and a natural Related Video CTA pointing back to the 16:9 masterclass.${focusNote}`,
      `4. Include the 5-Line Viral Retention Scoreboard + YPP-safe Shorts metadata (#shorts, <= 5 hashtags, Not Made for Kids, AI use = No, Related Video link reminder) and STOP for my approval before Stage 2 image generation.`,
    ].join("\n");
  }

  return [
    `Start Stage 2 fresh 9:16 Nano Banana 3 visual sheets for the approved ${shortCount} Linked Shorts of ${longRef} inside ${folderPath} (short_01/..short_0${shortCount}/ — DO NOT create a separate top-level folder!).`,
    `Generate 100% fresh 9:16 (1080x1920) Nano Banana 3 start-frames with safe zones (x=64..940, y=190..1540), save QA sheets inside ${folderPath}, update production_manifest.json linked_shorts[], and PAUSE for my visual approval before spending any paid video credits.${focusNote}`,
  ].join(" ");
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
  defaultExpanded = false,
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
  defaultExpanded?: boolean;
}) {
  const effectiveMode: "FLOW" | "MOTION" =
    studioMode || (progress?.studioScope === "MOTION" ? "MOTION" : "FLOW");
  const isMotion = effectiveMode === "MOTION";
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [videoSwitcherOpen, setVideoSwitcherOpen] = useState(false);
  const [videoSearch, setVideoSearch] = useState("");
  const [stepsExpanded, setStepsExpanded] = useState(true);
  const [bibleExpanded, setBibleExpanded] = useState(false);
  const [expandedScenes, setExpandedScenes] = useState<Record<number, boolean>>({ 1: true });
  const [expandedParts, setExpandedParts] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<PartFilter>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sheetsOpen, setSheetsOpen] = useState(false);
  const [sheetsTab, setSheetsTab] = useState<SheetGalleryTab>("characters");
  const [lightboxList, setLightboxList] = useState<LightboxImageItem[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number>(0);
  const [triggeringDriveSync, setTriggeringDriveSync] = useState(false);
  const [driveSyncMsg, setDriveSyncMsg] = useState<string | null>(null);
  const [thumbFrontOpen, setThumbFrontOpen] = useState(true);
  const [selectedThumbIdx, setSelectedThumbIdx] = useState(0);
  const [thumbModalOpen, setThumbModalOpen] = useState(false);
  const [thumbVariantCount, setThumbVariantCount] = useState<1 | 2>(1);
  const [thumbIncludeText, setThumbIncludeText] = useState(true);
  const [thumbHeadline, setThumbHeadline] = useState("");
  const [thumbCustomDir, setThumbCustomDir] = useState("");
  const [linkedShortsOpen, setLinkedShortsOpen] = useState(true);
  const [shortsModalOpen, setShortsModalOpen] = useState(false);
  const [shortsCount, setShortsCount] = useState<2 | 3 | 4>(4);
  const [shortsScriptFirst, setShortsScriptFirst] = useState(true);
  const [shortsCustomFocus, setShortsCustomFocus] = useState("");
  const [directorModalOpen, setDirectorModalOpen] = useState(false);
  const [partCameraChoice, setPartCameraChoice] = useState<Record<string, string>>({});

  useEffect(() => {
    if (openThumbModalSignal > 0 && !isMotion) {
      setThumbHeadline((prev) => prev || progress?.titleHi || "");
      setThumbModalOpen(true);
    }
  }, [openThumbModalSignal, isMotion, progress?.titleHi]);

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
    const linkedLongYoutubeId: string = progress?.linkedLongYoutubeId || "";
    const linkedShortsScriptRelPath: string | null = progress?.linkedShortsScriptRelPath || null;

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
      format: progress?.format || (isMotion ? "9:16 / 16:9 HD (30fps)" : "16:9 (1920x1080, 30fps)"),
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
    // On a brand-new or empty Google Flow chat, render a sleek OpenArt-style Director Studio quick-launch bar!
    if (isMotion || (!onQuickPrompt && !onSendPrompt)) return null;
    return (
      <>
        <div className="shrink-0 overflow-hidden rounded-2xl border border-amber-400/35 bg-gradient-to-r from-zinc-950 via-amber-950/20 to-zinc-950 px-3 py-2 shadow-lg shadow-amber-950/15">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-500/15 text-amber-300">
                <Clapperboard className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[11px] font-bold text-white">
                    Google Flow Director Studio
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[8px] font-bold text-emerald-200">
                    GPU 0 • v4
                  </span>
                </div>
                <p className="truncate text-[9px] text-zinc-400">
                  2-Tier Cast (CH00+5-Angle) • Empty Rooms • Camera Angles • Safe Grid QC • V2 Cutaways
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDirectorModalOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 px-3 py-1.5 text-[10px] font-bold text-zinc-950 shadow-sm transition hover:brightness-110"
            >
              <Sparkles className="h-3 w-3 shrink-0" />
              <span>Director Studio (0 cr Images)</span>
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
        q.kind === "characters_env"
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
    setThumbModalOpen(true);
  }

  function handleConfirmGenerateThumbnail(sendImmediately: boolean) {
    if (!merged) return;
    const promptText = buildNanoBananaProThumbnailPrompt({
      titleHi: merged.titleHi,
      storySlug: merged.storySlug,
      variantCount: thumbVariantCount,
      includeText: thumbIncludeText,
      headlineText: thumbHeadline,
      customDirection: thumbCustomDir,
    });
    setThumbModalOpen(false);
    if (sendImmediately && onSendPrompt && canSendNow) {
      onSendPrompt(promptText);
    } else if (onQuickPrompt) {
      onQuickPrompt(
        promptText,
        "Loaded Nano Banana Pro high-CTR thumbnail prompt — review or tap Send!"
      );
    }
  }

  function handleConfirmGenerateShorts(sendImmediately: boolean) {
    if (!merged) return;
    const promptText = buildLinkedShortsPrompt({
      titleHi: merged.titleHi,
      storySlug: merged.storySlug,
      shortCount: shortsCount,
      scriptFirst: shortsScriptFirst,
      customFocus: shortsCustomFocus,
      linkedLongYoutubeId: merged.linkedLongYoutubeId,
    });
    setShortsModalOpen(false);
    if (sendImmediately && onSendPrompt && canSendNow) {
      onSendPrompt(promptText);
    } else if (onQuickPrompt) {
      onQuickPrompt(
        promptText,
        shortsScriptFirst
          ? `Loaded Script-First prompt for ${shortsCount} Linked 9:16 Shorts (0 credits) — tap Send!`
          : `Loaded Stage 2 visual prompt for ${shortsCount} Linked 9:16 Shorts — tap Send!`
      );
    }
  }

  const linkedShortsItems = merged.linkedShorts || [];
  const totalRefSheetsCount = merged.characters.length + merged.environments.length;
  const totalVisualAssetsCount =
    charItems.length +
    envItems.length +
    qaSheetItems.length +
    startFrameItems.length +
    thumbnailItems.length +
    linkedShortsItems.length;
  const canOpenSheets = Boolean(
    conversationId && (totalVisualAssetsCount > 0 || totalRefSheetsCount > 0)
  );

  function openLightbox(items: LightboxImageItem[], startIndex: number) {
    if (!items.length) return;
    setLightboxList(items);
    setLightboxIdx(Math.max(0, Math.min(startIndex, items.length - 1)));
  }

  function openSheetsGallery(initialTab: SheetGalleryTab = "characters") {
    setSheetsTab(initialTab);
    setSheetsOpen(true);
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
    const q = videoSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (v.titleHi || "").toLowerCase().includes(q) ||
      (v.titleEn || "").toLowerCase().includes(q) ||
      (v.storySlug || "").toLowerCase().includes(q)
    );
  });

  function formatShortDate(iso?: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  return (
    <div className="shrink-0 overflow-hidden rounded-2xl border border-cyan-500/30 bg-zinc-950/95 shadow-lg shadow-cyan-950/20">
      {/* Upgraded Mobile-Safe 2-Row Top Bar: Row 1 = Title + Video Switcher, Row 2 = Progress + Quick Actions */}
      <div className="space-y-1.5 px-3 py-2 transition hover:bg-zinc-900/50">
        {/* Row 1: Video Title + Live/History indicator + Switch Video Picker */}
        <div className="flex w-full items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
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
            <span className="min-w-0 flex-1 truncate text-[11px] font-bold text-white">
              {merged.titleHi}
            </span>
            {isViewingArchivedVideo && (
              <span className="shrink-0 whitespace-nowrap rounded-md border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                History
              </span>
            )}
          </button>

          {isViewingArchivedVideo && onSelectVideo && (
            <button
              type="button"
              disabled={switchingVideo}
              onClick={() => {
                setVideoSwitcherOpen(false);
                onSelectVideo(null);
              }}
              title="Jump back to current latest video"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <RotateCcw className="h-2.5 w-2.5 shrink-0" />
              <span>Latest</span>
            </button>
          )}

          {availableVideos.length > 1 && onSelectVideo && (
            <button
              type="button"
              onClick={() => setVideoSwitcherOpen((v) => !v)}
              title={`Switch video (${availableVideos.length} videos in workspace)`}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                videoSwitcherOpen || isViewingArchivedVideo
                  ? "border-cyan-400/70 bg-cyan-500/20 text-cyan-100 shadow-sm shadow-cyan-950/40"
                  : "border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20"
              }`}
            >
              {switchingVideo ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-cyan-300" />
              ) : (
                <Film className="h-3 w-3 shrink-0 text-cyan-300" />
              )}
              <span>Switch</span>
              <span className="rounded bg-black/35 px-1 font-mono text-[9px] text-cyan-100">
                {availableVideos.length}
              </span>
              <ChevronDown
                className={`h-2.5 w-2.5 shrink-0 transition-transform ${
                  videoSwitcherOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          )}
        </div>

        {/* Row 2: Progress Bar + Step Pill + Thumb / Sheets / QA / Steps Controls */}
        <div className="flex w-full items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <span className="shrink-0 whitespace-nowrap rounded-md border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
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
          </button>

          {!isMotion && (onQuickPrompt || onSendPrompt) && (
            <button
              type="button"
              onClick={() => setDirectorModalOpen(true)}
              title="OpenArt-Grade Google Flow Director Studio (Generate All FREE Images, 5-Angle Sheets, Camera Angles, Color Grade & GPU 0 Multi-Track Master)"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/55 bg-gradient-to-r from-amber-500/20 to-yellow-500/20 px-2 py-1 text-[10px] font-bold text-amber-100 transition hover:brightness-110"
            >
              <Clapperboard className="h-3 w-3 shrink-0 text-amber-300" />
              <span>Director</span>
            </button>
          )}
          {!isMotion && (onQuickPrompt || onSendPrompt) && (
            <button
              type="button"
              onClick={() => {
                if (thumbnailItems.length > 0 && !thumbFrontOpen) {
                  setThumbFrontOpen(true);
                } else {
                  openThumbnailGeneratorModal();
                }
              }}
              title="Generate High-CTR YouTube Thumbnail (Nano Banana Pro ONLY) & Front Preview"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-fuchsia-500/50 bg-gradient-to-r from-fuchsia-500/20 to-amber-500/20 px-2 py-1 text-[10px] font-semibold text-fuchsia-100 transition hover:brightness-110"
            >
              <ImagePlus className="h-3 w-3 shrink-0 text-amber-300" />
              <span>Thumb</span>
              {thumbnailItems.length > 0 && (
                <span className="rounded bg-black/35 px-1 font-mono text-[9px] text-amber-200">
                  {thumbnailItems.length}
                </span>
              )}
            </button>
          )}
          {canOpenSheets && (
            <button
              type="button"
              onClick={() =>
                openSheetsGallery(
                  charItems.length > 0 ? "characters" : envItems.length > 0 ? "environments" : "qa"
                )
              }
              title="View Character Sheets & Environment Plates"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/45 bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
            >
              <Images className="h-3 w-3 shrink-0" />
              <span>Sheets</span>
              <span className="rounded bg-black/30 px-1 font-mono text-[9px] text-amber-100">
                {charItems.length + envItems.length || totalRefSheetsCount}
              </span>
            </button>
          )}
          {conversationId && qaSheetItems.length > 0 && (
            <button
              type="button"
              onClick={() => openSheetsGallery("qa")}
              title="View Saved QA Contact Sheets"
              className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-violet-500/45 bg-violet-500/15 px-2 py-1 text-[10px] font-semibold text-violet-200 transition hover:bg-violet-500/25 sm:inline-flex"
            >
              <Layers className="h-3 w-3 shrink-0" />
              <span>QA</span>
              <span className="rounded bg-black/30 px-1 font-mono text-[9px] text-violet-100">
                {qaSheetItems.length}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-900/90 px-2 py-1 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800"
          >
            <span>{expanded ? "Hide" : "Steps"}</span>
            {expanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Video Switcher Drawer (Switch between ALL videos in workspace!) */}
      {videoSwitcherOpen && availableVideos.length > 1 && onSelectVideo && (
        <div className="border-t border-cyan-500/25 bg-zinc-950/95 px-2.5 py-2">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Film className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span className="truncate text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                Switch {isMotion ? "Motion" : "Google Flow"} Video ({availableVideos.length})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setVideoSwitcherOpen(false)}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[9px] font-medium text-zinc-300 hover:bg-zinc-800"
            >
              <X className="h-2.5 w-2.5" />
              <span>Close</span>
            </button>
          </div>

          {availableVideos.length >= 5 && (
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={videoSearch}
                onChange={(e) => setVideoSearch(e.target.value)}
                placeholder="Search video title or folder..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900/90 py-1.5 pl-7 pr-2.5 text-[11px] text-white placeholder:text-zinc-500 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>
          )}

          <div className="max-h-[42dvh] space-y-1.5 overflow-y-auto pr-0.5">
            {filteredAvailableVideos.map((v) => {
              const isSelected = Boolean(
                (progress?.projectRelDir &&
                  v.projectRelDir &&
                  progress.projectRelDir.toLowerCase() === v.projectRelDir.toLowerCase()) ||
                  (!progress?.projectRelDir &&
                    progress?.storySlug &&
                    progress.storySlug.toLowerCase() === v.storySlug.toLowerCase())
              );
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
                  className={`flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition disabled:opacity-60 ${
                    isSelected
                      ? "border-cyan-400/70 bg-cyan-500/15 shadow-sm shadow-cyan-950/30"
                      : "border-zinc-800/90 bg-zinc-900/70 hover:border-zinc-700 hover:bg-zinc-900"
                  }`}
                >
                  <StatusCircle status={vStatus} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[11px] font-bold text-white">
                        {v.titleHi || v.storySlug}
                      </span>
                      {v.isLatest && (
                        <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/45 bg-emerald-500/15 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-emerald-200">
                          Latest
                        </span>
                      )}
                      {isSelected && (
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-cyan-500/25 px-1.5 py-0.5 text-[8px] font-bold uppercase text-cyan-200">
                          Viewing
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <MiniProgressBar pct={v.overallPct} status={vStatus} />
                      </div>
                      <span className="shrink-0 whitespace-nowrap font-mono text-[9px] font-semibold text-zinc-300">
                        {v.totalPartsPlanned > 0
                          ? `${v.completedParts}/${v.totalPartsPlanned} • ${v.overallPct}%`
                          : `${v.overallPct}%`}
                      </span>
                      {v.updatedAt && (
                        <span className="hidden shrink-0 whitespace-nowrap text-[9px] text-zinc-500 sm:inline">
                          {formatShortDate(v.updatedAt)}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[9px] text-zinc-500">
                      <span className="truncate font-mono">{v.storySlug}</span>
                      {v.hasThumbnail && (
                        <span className="shrink-0 whitespace-nowrap rounded bg-fuchsia-500/15 px-1 text-[8px] font-semibold text-fuchsia-300">
                          Thumb
                        </span>
                      )}
                      {Boolean(v.linkedShortsCount && v.linkedShortsCount > 0) && (
                        <span className="shrink-0 whitespace-nowrap rounded bg-sky-500/15 px-1 text-[8px] font-semibold text-sky-300">
                          Shorts ({v.linkedShortsCount})
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
            {filteredAvailableVideos.length === 0 && (
              <div className="py-4 text-center text-[11px] text-zinc-500">
                No videos match “{videoSearch}”
              </div>
            )}
          </div>
        </div>
      )}

      {/* Prominent Front Preview of YouTube Thumbnail (Google Flow Long-Form Studio — Nano Banana Pro ONLY!) */}
      {!isMotion && (
        <div className="border-t border-fuchsia-500/20 bg-gradient-to-r from-zinc-950 via-fuchsia-950/15 to-zinc-950 px-2.5 py-2">
          {activeFrontThumb ? (
            <div className="space-y-2">
              {/* Front Preview Mini Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate text-[10px] font-bold uppercase tracking-wide text-fuchsia-200">
                    Thumbnail Front Preview
                  </span>
                  {activeFrontThumb.isNanoPro ? (
                    <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200">
                      Nano Banana Pro
                    </span>
                  ) : (
                    <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                      {activeFrontThumb.imageModel || "Legacy"} • Upgrade Pro
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setThumbFrontOpen((v) => !v)}
                  className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-900/90 px-1.5 py-0.5 text-[9px] font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  <span>{thumbFrontOpen ? "Minimize" : "Preview"}</span>
                  {thumbFrontOpen ? (
                    <ChevronDown className="h-2.5 w-2.5" />
                  ) : (
                    <ChevronRight className="h-2.5 w-2.5" />
                  )}
                </button>
              </div>

              {thumbFrontOpen && (
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                  {/* Live 16:9 YouTube-Style Front Preview Frame */}
                  <button
                    type="button"
                    onClick={() => openLightbox(thumbLightboxList, safeThumbIdx)}
                    title="Tap to inspect full-screen YouTube Thumbnail"
                    className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-xl border border-fuchsia-500/35 bg-black shadow-md shadow-black/50 sm:w-52"
                  >
                    <SheetImage
                      key={activeFrontThumb.url + (activeFrontThumb.mtimeMs || "")}
                      src={activeFrontThumb.url}
                      fallbackSrc={activeFrontThumb.fallbackUrl}
                      alt={activeFrontThumb.titleOnThumbnail || activeFrontThumb.title}
                      className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                    />
                    <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur-sm">
                      <Maximize2 className="h-2.5 w-2.5 text-amber-300" />
                      <span>Preview</span>
                    </span>
                    {/* Simulated YouTube Feed Timestamp Badge so creator verifies bottom-right safe area */}
                    <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/85 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">
                      {formatVideoDurationPreview(merged.totalPartsPlanned || 90)}
                    </span>
                  </button>

                  {/* Right Side: Metadata + High-CTR Nano Banana Pro Controls */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-white">
                        {activeFrontThumb.titleOnThumbnail || merged.titleHi || activeFrontThumb.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                        <span className="whitespace-nowrap">
                          {activeFrontThumb.resolution || "1920×1080"}
                        </span>
                        {activeFrontThumb.sizeText && (
                          <span className="whitespace-nowrap">• {activeFrontThumb.sizeText}</span>
                        )}
                        {activeFrontThumb.youtubeVideoId && (
                          <span className="whitespace-nowrap rounded bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-rose-300">
                            YT Linked
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {(onQuickPrompt || onSendPrompt) && (
                        <button
                          type="button"
                          onClick={openThumbnailGeneratorModal}
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-r from-fuchsia-600 to-amber-500 px-2.5 py-1 text-[10px] font-bold text-white shadow-sm transition hover:brightness-110"
                        >
                          <ImagePlus className="h-3 w-3 shrink-0" />
                          <span>
                            {activeFrontThumb.isNanoPro ? "New Thumbnail (Pro)" : "Upgrade w/ Nano Banana Pro"}
                          </span>
                        </button>
                      )}
                      {onQuickPrompt && (
                        <button
                          type="button"
                          onClick={() =>
                            onQuickPrompt(
                              activeFrontThumb.lightboxItem.fixPrompt || "",
                              `Loaded Nano Banana Pro thumbnail edit prompt — type your change & tap Send!`
                            )
                          }
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
                        >
                          <Pencil className="h-3 w-3 shrink-0" />
                          <span>Edit (Pro)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          triggerThumbDownload(
                            activeFrontThumb.url,
                            activeFrontThumb.fallbackUrl,
                            activeFrontThumb.fileName
                          )
                        }
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                      >
                        <Download className="h-3 w-3 shrink-0" />
                        <span>Download</span>
                      </button>
                      {onQuickPrompt && (
                        <button
                          type="button"
                          onClick={() =>
                            onQuickPrompt(
                              `Upload the verified 16:9 thumbnail "${activeFrontThumb.relPath}" to our latest published/scheduled YouTube video for "${merged.titleHi}" (${merged.storySlug || "active workspace"}) using the sanctioned 0-credit YouTube thumbnail proxy ($SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail).`,
                              "Loaded 0-credit YouTube thumbnail upload command — tap Send!"
                            )
                          }
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-200 transition hover:bg-rose-500/25"
                        >
                          <Upload className="h-3 w-3 shrink-0" />
                          <span>Set on YouTube</span>
                        </button>
                      )}
                    </div>

                    {/* Multi-Variant A/B Switcher when 2+ thumbnails exist */}
                    {thumbnailItems.length > 1 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        {thumbnailItems.map((th, idx) => (
                          <button
                            key={th.id + th.relPath}
                            type="button"
                            onClick={() => setSelectedThumbIdx(idx)}
                            className={`relative h-9 w-16 shrink-0 overflow-hidden rounded-md border transition ${
                              idx === safeThumbIdx
                                ? "border-amber-400 ring-1 ring-amber-400/60"
                                : "border-zinc-700 opacity-70 hover:opacity-100"
                            }`}
                            title={th.fileName}
                          >
                            <SheetImage
                              src={th.url}
                              fallbackSrc={th.fallbackUrl}
                              alt={th.title}
                              className="h-full w-full object-cover"
                            />
                            <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 text-[8px] font-bold text-white">
                              #{idx + 1}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="truncate text-[10px] font-semibold text-zinc-200">
                  YouTube Thumbnail
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-full border border-fuchsia-500/35 bg-fuchsia-500/15 px-1.5 py-0.5 text-[9px] font-bold text-fuchsia-200">
                  Nano Banana Pro ONLY
                </span>
              </div>
              {(onQuickPrompt || onSendPrompt) && (
                <button
                  type="button"
                  onClick={openThumbnailGeneratorModal}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-r from-fuchsia-600 to-amber-500 px-2.5 py-1 text-[10px] font-bold text-white shadow-sm transition hover:brightness-110"
                >
                  <ImagePlus className="h-3 w-3 shrink-0" />
                  <span>Generate Thumbnail</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Linked 9:16 Shorts Funnel Strip (Attached to Active 16:9 Google Flow Long Video!) */}
      {!isMotion && (
        <div className="border-t border-sky-500/20 bg-gradient-to-r from-zinc-950 via-sky-950/15 to-zinc-950 px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <Smartphone className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="truncate text-[10px] font-bold uppercase tracking-wide text-sky-200">
                Linked 9:16 Shorts
              </span>
              <span className="shrink-0 whitespace-nowrap rounded-full border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-200">
                {linkedShortsItems.length} {linkedShortsItems.length === 1 ? "Short" : "Shorts"}
              </span>
              <span
                title={`Related Video Funnel -> ${merged.titleHi}`}
                className="hidden min-w-0 max-w-[180px] items-center gap-1 truncate rounded-full border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-medium text-emerald-200 sm:inline-flex"
              >
                <Link2 className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">Related: {merged.titleHi}</span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {(onQuickPrompt || onSendPrompt) && (
                <button
                  type="button"
                  onClick={() => setShortsModalOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-r from-sky-600 to-cyan-500 px-2 py-1 text-[10px] font-bold text-white shadow-sm transition hover:brightness-110"
                >
                  <Smartphone className="h-3 w-3 shrink-0" />
                  <span>{linkedShortsItems.length > 0 ? "+ Linked Shorts" : "Create Linked Shorts"}</span>
                </button>
              )}
              {linkedShortsItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLinkedShortsOpen((v) => !v)}
                  className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-900/90 px-1.5 py-1 text-[9px] font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  <span>{linkedShortsOpen ? "Hide" : "Show"}</span>
                  {linkedShortsOpen ? (
                    <ChevronDown className="h-2.5 w-2.5" />
                  ) : (
                    <ChevronRight className="h-2.5 w-2.5" />
                  )}
                </button>
              )}
            </div>
          </div>

          {linkedShortsOpen && linkedShortsItems.length > 0 && (
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[9px] text-emerald-200/90 sm:hidden">
                <Link2 className="h-2.5 w-2.5 shrink-0 text-emerald-400" />
                <span className="min-w-0 flex-1 truncate">
                  Related Video: {merged.titleHi}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {linkedShortsItems.slice(0, 4).map((sh) => {
                  const driveViewUrl = sh.driveFileId
                    ? `https://drive.google.com/file/d/${encodeURIComponent(sh.driveFileId)}/view`
                    : null;
                  const driveDownloadUrl = sh.driveFileId
                    ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(sh.driveFileId)}`
                    : null;
                  const relatedChecklist = [
                    `Short File: ${sh.fileName}`,
                    `Linked Long Video (Set as YouTube Studio "Related Video"): ${sh.linkedLongTitle || merged.titleHi}`,
                    sh.linkedLongYoutubeId
                      ? `Long Video Link: https://www.youtube.com/watch?v=${sh.linkedLongYoutubeId}`
                      : `Long Video Folder: ./google_flow/${sh.linkedLongSlug || merged.storySlug}/`,
                    `YouTube Studio Settings: Category = Education • Audience = Not Made for Kids • AI use = No • Add #shorts in description`,
                  ].join("\n");
                  const sizeLabel = formatThumbBytes(sh.sizeBytes);
                  return (
                    <div
                      key={sh.id + sh.relPath}
                      className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/90 bg-zinc-900/75 px-2.5 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="shrink-0 whitespace-nowrap rounded bg-sky-500/20 px-1 py-0.5 font-mono text-[8px] font-bold text-sky-200">
                            9:16
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[10px] font-bold text-white">
                            {sh.title}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[9px] text-zinc-400">
                          <span className="truncate font-mono">{sh.fileName}</span>
                          {sizeLabel && <span className="shrink-0 whitespace-nowrap">• {sizeLabel}</span>}
                          <span
                            className={`shrink-0 whitespace-nowrap rounded px-1 py-0.2 text-[8px] font-semibold ${
                              sh.status === "done"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-amber-500/15 text-amber-200"
                            }`}
                          >
                            {sh.status === "done" ? "Ready" : "Script Ready"}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {driveViewUrl ? (
                          <a
                            href={driveViewUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Watch / Open Linked Short in Google Drive"
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[9px] font-semibold text-sky-200 hover:bg-sky-500/25"
                          >
                            <Play className="h-2.5 w-2.5 shrink-0" />
                            <span>Watch</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={handleTriggerDriveSync}
                            disabled={isDriveSyncing}
                            title="Sync Linked Shorts to Google Drive (07_Linked_Shorts/)"
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-800/80 px-2 py-1 text-[9px] font-semibold text-zinc-300 hover:bg-zinc-700 disabled:opacity-50"
                          >
                            <CloudUpload className="h-2.5 w-2.5 shrink-0 text-sky-300" />
                            <span>Sync</span>
                          </button>
                        )}
                        {driveDownloadUrl && (
                          <a
                            href={driveDownloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Download 9:16 Short MP4 from Google Drive"
                            className="inline-flex shrink-0 items-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 p-1 text-emerald-200 hover:bg-emerald-500/25"
                          >
                            <Download className="h-2.5 w-2.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => copyLine(`short-rel-${sh.id}`, relatedChecklist)}
                          title="Copy YouTube Related Video Link & Upload Checklist"
                          className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-[9px] font-semibold text-zinc-200 hover:border-emerald-500/50 hover:text-emerald-200"
                        >
                          {copiedKey === `short-rel-${sh.id}` ? (
                            <Check className="h-2.5 w-2.5 text-emerald-400" />
                          ) : (
                            <Link2 className="h-2.5 w-2.5 text-emerald-300" />
                          )}
                          <span>{copiedKey === `short-rel-${sh.id}` ? "Copied" : "Link"}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {linkedShortsItems.length > 0 && canOpenSheets && (
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[9px] text-zinc-400">
                  <span className="truncate font-mono">
                    Folder: ./google_flow/{merged.storySlug}/shorts/
                  </span>
                  <button
                    type="button"
                    onClick={() => openSheetsGallery("shorts")}
                    className="shrink-0 whitespace-nowrap font-semibold text-sky-300 hover:text-sky-200"
                  >
                    Open Shorts Drawer ({linkedShortsItems.length}) →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Expanded Antigravity Hierarchical Progress Tree */}
      {expanded && (
        <div className="max-h-[58vh] space-y-2.5 overflow-y-auto overflow-x-hidden border-t border-zinc-800/90 bg-zinc-950/90 px-2.5 py-2.5">
          {/* Quick Meta Badges */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
              <Film className="h-3 w-3 text-cyan-400" />
              <span>{merged.format}</span>
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
              <Layers className="h-3 w-3 text-indigo-400" />
              <span>{merged.scenes.length}/{merged.totalScenesPlanned} Scenes</span>
            </span>
            {(!isMotion || merged.totalCreditsUsed > 0) && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                <Zap className="h-3 w-3 text-amber-400" />
                <span>{merged.totalCreditsUsed.toLocaleString()} cr used</span>
              </span>
            )}
            {merged.hasManifest && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                <span>Live Sync</span>
              </span>
            )}
            {driveSync?.videoFolderUrl && (
              <a
                href={driveSync.videoFolderUrl}
                target="_blank"
                rel="noreferrer"
                title={`Open ${driveSync.videoFolderName || "video"} folder on Google Drive`}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                <FolderOpen className="h-3 w-3 shrink-0" />
                <span>
                  Drive Folder
                  {driveSync.totalCount > 0 ? ` (${driveSync.syncedCount}/${driveSync.totalCount})` : ""}
                </span>
              </a>
            )}
            {conversationId && merged.hasManifest && (
              <button
                type="button"
                disabled={isDriveSyncing}
                onClick={handleTriggerDriveSync}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-60"
              >
                {isDriveSyncing ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                ) : (
                  <CloudUpload className="h-3 w-3 shrink-0" />
                )}
                <span>
                  {driveSync?.syncing && driveSync.totalCount > 0
                    ? `Syncing ${driveSync.syncedCount}/${driveSync.totalCount}`
                    : isDriveSyncing
                    ? "Syncing Drive..."
                    : "Sync to Drive"}
                </span>
              </button>
            )}
          </div>

          {/* 1. Master 7-Step Antigravity Pipeline */}
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/50">
            <button
              type="button"
              onClick={() => setStepsExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[10px] font-bold uppercase tracking-wider text-zinc-400 hover:text-zinc-200"
            >
              <span className="flex items-center gap-1.5">
                {stepsExpanded ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                <span>Production Steps ({merged.doneStepsCount}/{merged.steps.length})</span>
              </span>
              <span className="font-mono text-[10px] text-cyan-300">
                {Math.round((merged.doneStepsCount / Math.max(1, merged.steps.length)) * 100)}%
              </span>
            </button>
            {stepsExpanded && (
              <div className="space-y-1 border-t border-zinc-800/70 px-2.5 py-2">
                {merged.steps.map((st) => (
                  <div
                    key={st.id}
                    className={`rounded-lg px-2 py-1.5 transition ${
                      st.status === "in_progress"
                        ? "border border-indigo-500/35 bg-indigo-500/10"
                        : "border border-transparent bg-zinc-950/50"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <StatusCircle status={st.status} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`truncate text-[11px] font-semibold ${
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
                        <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                          {st.detail}
                        </div>
                        <div className="mt-1">
                          <MiniProgressBar pct={st.progressPct} status={st.status} />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. Locked Characters & Environments Bible (With Visual 16:9 Sheet Previews!) */}
          {(merged.characters.length > 0 || merged.environments.length > 0) && (
            <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/50">
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                <button
                  type="button"
                  onClick={() => setBibleExpanded((v) => !v)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left text-[10px] font-bold uppercase tracking-wider text-zinc-400 hover:text-zinc-200"
                >
                  {bibleExpanded ? (
                    <ChevronDown className="h-3 w-3 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0" />
                  )}
                  <Users className="h-3 w-3 shrink-0 text-amber-400" />
                  <span className="truncate">
                    Character & Environment Sheets ({merged.characters.length} Chars • {merged.environments.length} Envs)
                  </span>
                </button>
                {canOpenSheets && (
                  <button
                    type="button"
                    onClick={() => openSheetsGallery("characters")}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <Images className="h-3 w-3 shrink-0" />
                    <span>Open Gallery</span>
                  </button>
                )}
              </div>
              {bibleExpanded && (
                <div className="space-y-3 border-t border-zinc-800/70 px-2.5 py-2.5 text-[11px]">
                  {merged.characters.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-300/90">
                          Character Sheets ({merged.characters.length})
                        </span>
                        {qaSheetItems.some((q) => q.id.toLowerCase().includes("char")) && (
                          <button
                            type="button"
                            onClick={() => {
                              const idx = qaSheetItems.findIndex((q) =>
                                q.id.toLowerCase().includes("char")
                              );
                              if (idx >= 0) openLightbox(qaSheetItems, idx);
                            }}
                            className="whitespace-nowrap text-[10px] font-semibold text-cyan-300 hover:text-cyan-200"
                          >
                            View Combined QA Sheet →
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {merged.characters.map((ch) => {
                          const imgUrls = resolveImageUrls(ch.imageRelPath, ch.imageMtimeMs, ch.driveFileId);
                          const lbIdx = charItems.findIndex((it) => it.id === ch.id);
                          return (
                            <div
                              key={ch.id}
                              className="overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-950/85"
                            >
                              {imgUrls.primary && (
                                <button
                                  type="button"
                                  onClick={() => lbIdx >= 0 && openLightbox(charItems, lbIdx)}
                                  className="group relative block aspect-video w-full overflow-hidden border-b border-zinc-800/80 bg-black"
                                >
                                  <SheetImage
                                    src={imgUrls.primary}
                                    fallbackSrc={imgUrls.fallback}
                                    alt={ch.nameHi}
                                    className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                                  />
                                  <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur-sm">
                                    <Maximize2 className="h-2.5 w-2.5" />
                                    Zoom
                                  </span>
                                </button>
                              )}
                              <div className="p-2">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <StatusCircle status={ch.status} size="xs" />
                                    <span className="truncate font-semibold text-white">
                                      {ch.nameHi}
                                    </span>
                                  </div>
                                  {ch.qaPassed && (
                                    <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                      QA OK
                                    </span>
                                  )}
                                </div>
                                {ch.role && (
                                  <div className="mt-0.5 truncate text-[10px] text-amber-200/80">
                                    {ch.role}
                                  </div>
                                )}
                                {ch.wardrobeLock && (
                                  <p className="mt-1 line-clamp-2 break-words text-[10px] leading-relaxed text-zinc-400">
                                    {ch.wardrobeLock}
                                  </p>
                                )}
                                <div className="mt-1.5 flex items-center justify-between gap-2">
                                  {ch.voiceProfile ? (
                                    <div className="flex min-w-0 items-center gap-1 text-[9px] text-cyan-300/90">
                                      <Volume2 className="h-3 w-3 shrink-0" />
                                      <span className="truncate">{ch.voiceProfile}</span>
                                    </div>
                                  ) : (
                                    <span />
                                  )}
                                  {onQuickPrompt && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onQuickPrompt(
                                          `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY character sheet "${ch.id}" (${ch.nameHi}) for 0 credits (keep all other sheets untouched). Change needed: `,
                                          `Loaded fix prompt for ${ch.nameHi} — type what to change & tap Send!`
                                        )
                                      }
                                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-200 hover:border-amber-500/50 hover:text-amber-200"
                                    >
                                      <Pencil className="h-2.5 w-2.5" />
                                      Fix
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {merged.environments.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-cyan-300/90">
                        Environment Plates ({merged.environments.length})
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {merged.environments.map((env) => {
                          const imgUrls = resolveImageUrls(env.imageRelPath, env.imageMtimeMs, env.driveFileId);
                          const lbIdx = envItems.findIndex((it) => it.id === env.id);
                          return (
                            <div
                              key={env.id}
                              className="overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-950/85"
                            >
                              {imgUrls.primary && (
                                <button
                                  type="button"
                                  onClick={() => lbIdx >= 0 && openLightbox(envItems, lbIdx)}
                                  className="group relative block aspect-video w-full overflow-hidden border-b border-zinc-800/80 bg-black"
                                >
                                  <SheetImage
                                    src={imgUrls.primary}
                                    fallbackSrc={imgUrls.fallback}
                                    alt={env.nameHi}
                                    className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                                  />
                                  <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-white backdrop-blur-sm">
                                    <Maximize2 className="h-2.5 w-2.5" />
                                    Zoom
                                  </span>
                                </button>
                              )}
                              <div className="p-2">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <StatusCircle status={env.status} size="xs" />
                                    <MapPin className="h-3 w-3 shrink-0 text-cyan-400" />
                                    <span className="truncate font-semibold text-white">
                                      {env.nameHi}
                                    </span>
                                  </div>
                                  {env.qaPassed && (
                                    <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                      Plate OK
                                    </span>
                                  )}
                                </div>
                                {env.description && (
                                  <p className="mt-1 line-clamp-2 break-words text-[10px] leading-relaxed text-zinc-400">
                                    {env.description}
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. Hierarchical Scene -> Every 8s Part Tree */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5 px-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                {isMotion ? "Scene & Beat Hierarchy" : "Scene & 8s-Part Hierarchy"}
              </span>
              <div className="flex flex-wrap items-center gap-1">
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
                    className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                      filter === key
                        ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40"
                        : "bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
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
                  className="overflow-hidden rounded-xl border border-zinc-800/90 bg-zinc-900/50"
                >
                  {/* Scene Header Row */}
                  <div className="flex w-full items-center gap-1.5 px-2.5 py-2 transition hover:bg-zinc-800/50">
                    <button
                      type="button"
                      onClick={() => toggleScene(scene.sceneNumber)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      )}
                      <StatusCircle status={scene.status} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[11px] font-semibold text-white">
                            Scene {String(scene.sceneNumber).padStart(2, "0")} — {scene.title}
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-zinc-400">
                            {scene.doneParts}/{scene.totalParts}
                          </span>
                        </div>
                        <div className="mt-1">
                          <MiniProgressBar pct={scene.progressPct} status={scene.status} />
                        </div>
                      </div>
                    </button>
                    {(scene.qaStartsRelPath || scene.qaStartsDriveFileId) && conversationId && (
                      <button
                        type="button"
                        onClick={() => {
                          const qaUrls = resolveImageUrls(scene.qaStartsRelPath, null, scene.qaStartsDriveFileId);
                          const matchIdx = qaSheetItems.findIndex(
                            (q) => q.url === qaUrls.primary || q.id.includes(`s${String(scene.sceneNumber).padStart(2, "0")}`)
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
                        title={`View Scene ${String(scene.sceneNumber).padStart(2, "0")} QA contact sheet`}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-violet-200 hover:bg-violet-500/25"
                      >
                        <Layers className="h-2.5 w-2.5" />
                        <span>QA Sheet</span>
                      </button>
                    )}
                  </div>

                  {/* Nested 8s Parts Tree */}
                  {isOpen && (
                    <div className="space-y-1 border-t border-zinc-800/80 bg-zinc-950/65 py-1.5 pl-4 pr-2">
                      {filteredParts.map((part) => {
                        const isPartOpen = Boolean(expandedParts[part.partKey]);
                        const isDialogue = part.speakerKind === "DIALOGUE";
                        const stageList: Array<[string, FlowProgressStatus]> = isMotion
                          ? [
                              ["Script", part.stages?.script || "done"],
                              ["Preview", part.stages?.startFrame || "pending"],
                              ["Motion", part.stages?.flowVideo || "pending"],
                              [isDialogue ? "Character VO" : "Voiceover", part.stages?.audio || "pending"],
                              ["QA", part.stages?.qa || "pending"],
                            ]
                          : [
                              ["Script", part.stages?.script || "done"],
                              ["Start Frame", part.stages?.startFrame || "pending"],
                              ["Flow 8s", part.stages?.flowVideo || "pending"],
                              [isDialogue ? "Native Audio" : "Female VO", part.stages?.audio || "pending"],
                              ["QA", part.stages?.qa || "pending"],
                            ];
                        const stagesDone = stageList.filter(([, st]) => st === "done").length;

                        return (
                          <div
                            key={part.partKey}
                            className={`relative rounded-lg border transition ${
                              part.status === "in_progress"
                                ? "border-indigo-500/45 bg-indigo-500/10"
                                : part.status === "done"
                                ? "border-emerald-500/20 bg-zinc-900/75"
                                : "border-zinc-800/80 bg-zinc-900/40"
                            }`}
                          >
                            {/* Part Summary Row */}
                            <button
                              type="button"
                              onClick={() => togglePart(part.partKey)}
                              className="flex w-full items-start gap-2 px-2 py-1.5 text-left"
                            >
                              <div className="mt-0.5">
                                <StatusCircle status={part.status} size="xs" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="whitespace-nowrap text-[11px] font-semibold text-zinc-100">
                                    {part.label}
                                  </span>
                                  <span className="whitespace-nowrap font-mono text-[9px] text-zinc-500">
                                    [{part.timeRange}]
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-0.5 whitespace-nowrap rounded px-1.5 py-0.2 text-[9px] font-semibold ${
                                      isDialogue
                                        ? "bg-amber-500/15 text-amber-200"
                                        : "bg-violet-500/15 text-violet-200"
                                    }`}
                                  >
                                    {isDialogue ? (
                                      <Volume2 className="h-2.5 w-2.5" />
                                    ) : (
                                      <Mic className="h-2.5 w-2.5" />
                                    )}
                                    <span>
                                      {isDialogue ? part.speakerName : "Narrator"}
                                    </span>
                                  </span>
                                  {part.shotType && (
                                    <span
                                      className={`whitespace-nowrap rounded px-1.5 py-0.2 text-[9px] font-bold ${
                                        part.shotType === "AR"
                                          ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35"
                                          : part.shotType === "BR"
                                          ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35"
                                          : "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/35"
                                      }`}
                                    >
                                      {part.shotType}
                                    </span>
                                  )}
                                  {part.cameraAngle && (
                                    <span className="hidden whitespace-nowrap rounded bg-zinc-800/90 px-1.5 py-0.2 text-[9px] font-medium text-zinc-300 sm:inline">
                                      {part.cameraAngle}
                                    </span>
                                  )}
                                  {part.tag && (
                                    <span className="whitespace-nowrap rounded bg-zinc-800 px-1 py-0.2 text-[9px] font-medium text-cyan-300">
                                      {part.tag}
                                    </span>
                                  )}
                                  <span className="ml-auto shrink-0 whitespace-nowrap font-mono text-[9px] text-zinc-400">
                                    {stagesDone}/5
                                  </span>
                                </div>
                                {part.spokenHindi && (
                                  <p
                                    className={`mt-0.5 text-[11px] leading-snug text-zinc-300 ${
                                      isPartOpen ? "" : "line-clamp-1"
                                    }`}
                                  >
                                    {part.spokenHindi}
                                  </p>
                                )}
                                {/* 5 Micro-Stage Progress Dots */}
                                <div className="mt-1 flex items-center gap-1">
                                  {stageList.map(([label, st]) => (
                                    <span
                                      key={label}
                                      title={`${label}: ${st}`}
                                      className={`h-1 flex-1 rounded-full ${
                                        st === "done"
                                          ? "bg-emerald-500"
                                          : st === "in_progress"
                                          ? "animate-pulse bg-indigo-400"
                                          : st === "failed"
                                          ? "bg-rose-500"
                                          : "bg-zinc-800"
                                      }`}
                                    />
                                  ))}
                                </div>
                              </div>
                            </button>

                            {/* Expandable Line-by-Line Part Data Inspector */}
                            {isPartOpen && (
                              <div className="space-y-2 border-t border-zinc-800/80 bg-zinc-950/90 px-2.5 py-2 text-[10px]">
                                {/* Inline Start-Frame Image Preview (when generated in Stage 2) */}
                                {part.startFrameRelPath && conversationId && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const idx = startFrameItems.findIndex(
                                        (it) => it.id === part.partKey
                                      );
                                      if (idx >= 0) openLightbox(startFrameItems, idx);
                                    }}
                                    className="group relative block aspect-video w-full overflow-hidden rounded-lg border border-zinc-800 bg-black"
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
                                    <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                      Start Frame
                                    </span>
                                    <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                                      <Maximize2 className="h-2.5 w-2.5" />
                                      Zoom
                                    </span>
                                  </button>
                                )}
                                {/* Full Spoken Script Line + Copy */}
                                <div className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-2">
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="font-semibold uppercase tracking-wide text-zinc-400">
                                      Spoken Hindi Line ({isDialogue ? `Native Flow: ${part.speakerName}` : "ElevenLabs Female Narrator"})
                                    </span>
                                    {part.spokenHindi && (
                                      <button
                                        type="button"
                                        onClick={() => copyLine(part.partKey, part.spokenHindi)}
                                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] font-medium text-zinc-200 hover:bg-indigo-600 hover:text-white"
                                      >
                                        {copiedKey === part.partKey ? (
                                          <>
                                            <Check className="h-2.5 w-2.5 text-emerald-400" />
                                            <span>Copied</span>
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="h-2.5 w-2.5" />
                                            <span>Copy Line</span>
                                          </>
                                        )}
                                      </button>
                                    )}
                                  </div>
                                  <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-white">
                                    {part.spokenHindi || "Script text pending"}
                                  </p>
                                </div>

                                {/* 5 Sub-Stage Circles */}
                                <div className="flex flex-wrap gap-1.5">
                                  {stageList.map(([label, st]) => (
                                    <span
                                      key={label}
                                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-medium ${
                                        st === "done"
                                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                                          : st === "in_progress"
                                          ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                                          : "border-zinc-800 bg-zinc-900 text-zinc-400"
                                      }`}
                                    >
                                      <StatusCircle status={st} size="xs" />
                                      <span>{label}</span>
                                    </span>
                                  ))}
                                </div>

                                {/* Telemetry & Action Row */}
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] text-zinc-400">
                                  <div className="flex flex-wrap items-center gap-2">
                                    {part.flowDurationSec ? (
                                      <span className="whitespace-nowrap font-mono text-zinc-300">
                                        Clip: {part.flowDurationSec.toFixed(2)}s
                                      </span>
                                    ) : null}
                                    {part.creditsUsed ? (
                                      <span className="whitespace-nowrap font-mono text-amber-300">
                                        {part.creditsUsed} cr
                                      </span>
                                    ) : null}
                                    {part.continuityMethod ? (
                                      <span className="truncate text-cyan-300/80">
                                        {part.continuityMethod.replace(/_/g, " ")}
                                      </span>
                                    ) : null}
                                    {part.cameraAngle ? (
                                      <span className="truncate text-zinc-400">
                                        Cam: {part.cameraAngle}
                                        {part.cameraMove ? ` • ${part.cameraMove}` : ""}
                                        {part.eyeline ? ` • ${part.eyeline}` : ""}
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
                                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                                    >
                                      <Sparkles className="h-2.5 w-2.5" />
                                      <span>
                                        {part.status === "done" ? `Surgical Retake ${part.label}` : `Render ${part.label}`}
                                      </span>
                                    </button>
                                  )}
                                </div>

                                {/* OpenArt Smart-Shot Camera Angle Re-Frame & Track-V2 Cutaway Controls (Flow Only) */}
                                {!isMotion && onQuickPrompt && (
                                  <div className="space-y-1.5 rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                                        <Camera className="h-3 w-3 shrink-0" />
                                        <span>Smart-Shot Camera Angle &amp; V2 Cutaway</span>
                                      </span>
                                      <span className="text-[9px] text-zinc-500">
                                        180° Eyeline Locked
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {SMART_SHOT_CAMERA_ANGLES.map((cam) => {
                                        const picked = (partCameraChoice[part.partKey] || part.cameraAngle || "WIDE") === cam.id;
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
                                            className={`whitespace-nowrap rounded-lg border px-1.5 py-0.5 text-[9px] font-semibold transition ${
                                              picked
                                                ? "border-amber-400/70 bg-amber-500/20 text-amber-100"
                                                : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                                            }`}
                                          >
                                            {cam.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const selId = partCameraChoice[part.partKey] || part.cameraAngle || "MCU";
                                          const camObj = SMART_SHOT_CAMERA_ANGLES.find((c) => c.id === selId) || SMART_SHOT_CAMERA_ANGLES[0];
                                          onQuickPrompt(
                                            `[SMART-SHOT RE-FRAME — 0 VIDEO CREDITS] For "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY the Start Frame image for ${part.label} (${part.partKey}) using FREE Nano Banana 3 (x1) with Camera Angle: **${camObj.label} (${camObj.id})**, Shot Type: **_${camObj.shotType}**, Camera Move: **${camObj.move}**, Eyeline: **${camObj.eyeline}** (strictly anchored to @CH## 5-angle sheet + @LOC## + @s${String(part.sceneNumber).padStart(2, "0")}_master_ref01). Move the old frame to qa/rejected/, run studio-qc-grid check into qa/, update production_manifest.json, and STOP for my preview!`,
                                            `Loaded ${camObj.label} Re-Frame prompt (0 cr) for ${part.label}!`
                                          );
                                        }}
                                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/45 bg-amber-500/15 px-2 py-1 text-[9px] font-semibold text-amber-200 hover:bg-amber-500/25"
                                      >
                                        <Camera className="h-2.5 w-2.5 shrink-0" />
                                        <span>Re-Frame Start Image (0 cr)</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onQuickPrompt(
                                            `[ADD TRACK-V2 WORD-SYNCED CUTAWAY — GPU 0] For "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Keep ${part.label} (${part.partKey}, "${part.spokenHindi}") Track V1+A1 audio 100% UNBROKEN, and add a word-synced Track-V2 cutaway overlay ABOVE V1 in build/edit_timeline.json (using a FREE Nano Banana 3 Ken-Burns _BR/_MG graphic or Flow _BR clip) on the key spoken words, then re-render cleanly via studio-multitrack-edit render on GPU 0 (h264_nvenc). Cutaway visual needed: `,
                                            `Loaded Track-V2 Cutaway prompt for ${part.label} — describe cutaway & tap Send!`
                                          )
                                        }
                                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-2 py-1 text-[9px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                                      >
                                        <Layers className="h-2.5 w-2.5 shrink-0" />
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

          {/* 4. One-Tap Continue Current Video Action Bar */}
          {onQuickPrompt && recs.primary && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-gradient-to-r from-indigo-950/60 to-cyan-950/40 p-2">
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
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <Play className="h-3 w-3 shrink-0" />
                <span className="truncate">{recs.primary.label}</span>
                {recs.primary.estCredits > 0 && (
                  <span className="shrink-0 whitespace-nowrap rounded bg-black/25 px-1.5 py-0.5 font-mono text-[9px]">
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
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-100 transition hover:bg-cyan-500/25"
                >
                  <span>{recs.secondary.label}</span>
                  <span className="font-mono text-[9px] text-cyan-300">
                    ({recs.secondary.sublabel})
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {/* Visual Character, Environment & Start-Frame Sheets Gallery Modal */}
      {sheetsOpen && (
        <div
          onClick={() => setSheetsOpen(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Images className="h-4 w-4 shrink-0 text-amber-400" />
                  <h3 className="truncate text-sm font-bold text-white">
                    {isMotion ? "Style, Preview & QA Sheets" : "Character & Scene Sheets"}
                  </h3>
                </div>
                <p className="truncate text-[11px] text-zinc-400">
                  {merged.titleHi}
                  {merged.titleEn ? ` • ${merged.titleEn}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {driveSync?.videoFolderUrl && (
                  <a
                    href={driveSync.videoFolderUrl}
                    target="_blank"
                    rel="noreferrer"
                    title={`Open ${driveSync.videoFolderName || "video"} folder in Google Drive`}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <FolderOpen className="h-3 w-3 shrink-0" />
                    <span>
                      Drive{driveSync.totalCount > 0 ? ` (${driveSync.syncedCount}/${driveSync.totalCount})` : ""}
                    </span>
                  </a>
                )}
                {conversationId && (
                  <button
                    type="button"
                    disabled={isDriveSyncing}
                    onClick={handleTriggerDriveSync}
                    title="Upload all character sheets, environments, QA sheets, start frames & script into a dedicated folder on your connected Google Drive"
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-60"
                  >
                    {isDriveSyncing ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    ) : (
                      <CloudUpload className="h-3 w-3 shrink-0" />
                    )}
                    <span>
                      {driveSync?.syncing && driveSync.totalCount > 0
                        ? `Syncing ${driveSync.syncedCount}/${driveSync.totalCount}`
                        : isDriveSyncing
                        ? "Syncing..."
                        : "Sync Drive"}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSheetsOpen(false)}
                  className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {(driveSyncMsg || driveSync?.error) && (
              <div className="border-b border-zinc-800/80 bg-zinc-900/80 px-4 py-1.5 text-[10px] text-cyan-200">
                {driveSyncMsg || driveSync?.error}
              </div>
            )}

            {/* Tab Switcher (Mobile-Safe Scrollable Pill Bar: Chars | Envs | QA | Frames | Thumb | Shorts) */}
            <div className="flex items-center gap-1 overflow-x-auto border-b border-zinc-800/80 bg-zinc-900/50 p-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => setSheetsTab("characters")}
                className={`inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[10px] font-semibold transition sm:text-[11px] ${
                  sheetsTab === "characters"
                    ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/45"
                    : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                }`}
              >
                <Users className="h-3 w-3 shrink-0" />
                <span>Chars ({merged.characters.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSheetsTab("environments")}
                className={`inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[10px] font-semibold transition sm:text-[11px] ${
                  sheetsTab === "environments"
                    ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/45"
                    : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                }`}
              >
                <MapPin className="h-3 w-3 shrink-0" />
                <span>Envs ({merged.environments.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSheetsTab("qa")}
                className={`inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[10px] font-semibold transition sm:text-[11px] ${
                  sheetsTab === "qa"
                    ? "bg-violet-500/20 text-violet-200 ring-1 ring-violet-500/45"
                    : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                }`}
              >
                <Layers className="h-3 w-3 shrink-0" />
                <span>QA ({qaSheetItems.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSheetsTab("frames")}
                className={`inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[10px] font-semibold transition sm:text-[11px] ${
                  sheetsTab === "frames"
                    ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/45"
                    : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                }`}
              >
                <Images className="h-3 w-3 shrink-0" />
                <span>Frames ({startFrameItems.length})</span>
              </button>
              {!isMotion && (
                <button
                  type="button"
                  onClick={() => setSheetsTab("thumbnails")}
                  className={`inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[10px] font-semibold transition sm:text-[11px] ${
                    sheetsTab === "thumbnails"
                      ? "bg-fuchsia-500/20 text-fuchsia-200 ring-1 ring-fuchsia-500/45"
                      : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                  }`}
                >
                  <ImagePlus className="h-3 w-3 shrink-0" />
                  <span>Thumb ({thumbnailItems.length})</span>
                </button>
              )}
              {!isMotion && (
                <button
                  type="button"
                  onClick={() => setSheetsTab("shorts")}
                  className={`inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[10px] font-semibold transition sm:text-[11px] ${
                    sheetsTab === "shorts"
                      ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/45"
                      : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                  }`}
                >
                  <Smartphone className="h-3 w-3 shrink-0" />
                  <span>Shorts ({linkedShortsItems.length})</span>
                </button>
              )}
            </div>

            {/* Scrollable Gallery Grid */}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
              {sheetsTab === "characters" && (
                <>
                  {merged.characters.length === 0 ? (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs text-zinc-400">
                      No character sheets generated yet for this story.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {merged.characters.map((ch) => {
                        const imgUrls = resolveImageUrls(ch.imageRelPath, ch.imageMtimeMs, ch.driveFileId);
                        const lbIdx = charItems.findIndex((it) => it.id === ch.id);
                        return (
                          <div
                            key={ch.id}
                            className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/75"
                          >
                            {imgUrls.primary ? (
                              <button
                                type="button"
                                onClick={() => lbIdx >= 0 && openLightbox(charItems, lbIdx)}
                                className="group relative block aspect-video w-full overflow-hidden border-b border-zinc-800 bg-black"
                              >
                                <SheetImage
                                  src={imgUrls.primary}
                                  fallbackSrc={imgUrls.fallback}
                                  alt={ch.nameHi}
                                  className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                                />
                                <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                                  <Maximize2 className="h-3 w-3" />
                                  Zoom
                                </span>
                              </button>
                            ) : (
                              <div className="flex aspect-video w-full items-center justify-center border-b border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
                                Image pending...
                              </div>
                            )}
                            <div className="space-y-1.5 p-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-bold text-white">
                                    {ch.nameHi}
                                  </div>
                                  {ch.nameEn && ch.nameEn !== ch.nameHi && (
                                    <div className="truncate text-[10px] text-amber-200/80">
                                      {ch.nameEn}
                                    </div>
                                  )}
                                </div>
                                {ch.qaPassed && (
                                  <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                    QA OK
                                  </span>
                                )}
                              </div>
                              {ch.role && (
                                <p className="text-[10px] text-zinc-300">{ch.role}</p>
                              )}
                              {ch.faceHairLock && (
                                <p className="line-clamp-2 text-[10px] leading-relaxed text-zinc-400">
                                  <strong className="text-zinc-300">Face/Hair:</strong>{" "}
                                  {ch.faceHairLock}
                                </p>
                              )}
                              {ch.wardrobeLock && (
                                <p className="line-clamp-2 text-[10px] leading-relaxed text-zinc-400">
                                  <strong className="text-zinc-300">Outfit:</strong>{" "}
                                  {ch.wardrobeLock}
                                </p>
                              )}
                              {onQuickPrompt && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSheetsOpen(false);
                                    onQuickPrompt(
                                      `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY character sheet "${ch.id}" (${ch.nameHi}) for 0 credits (keep all other character/environment sheets untouched). Fix needed: `,
                                      `Loaded fix prompt for ${ch.nameHi} — type your change & tap Send!`
                                    );
                                  }}
                                  className="mt-1 inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20"
                                >
                                  <Pencil className="h-3 w-3" />
                                  <span>Request Fix (0 cr)</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {sheetsTab === "environments" && (
                <>
                  {merged.environments.length === 0 ? (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs text-zinc-400">
                      No environment plates generated yet for this story.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {merged.environments.map((env) => {
                        const imgUrls = resolveImageUrls(env.imageRelPath, env.imageMtimeMs, env.driveFileId);
                        const lbIdx = envItems.findIndex((it) => it.id === env.id);
                        return (
                          <div
                            key={env.id}
                            className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/75"
                          >
                            {imgUrls.primary ? (
                              <button
                                type="button"
                                onClick={() => lbIdx >= 0 && openLightbox(envItems, lbIdx)}
                                className="group relative block aspect-video w-full overflow-hidden border-b border-zinc-800 bg-black"
                              >
                                <SheetImage
                                  src={imgUrls.primary}
                                  fallbackSrc={imgUrls.fallback}
                                  alt={env.nameHi}
                                  className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                                />
                                <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                                  <Maximize2 className="h-3 w-3" />
                                  Zoom
                                </span>
                              </button>
                            ) : (
                              <div className="flex aspect-video w-full items-center justify-center border-b border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
                                Image pending...
                              </div>
                            )}
                            <div className="space-y-1.5 p-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-bold text-white">
                                    {env.nameHi}
                                  </div>
                                  {env.nameEn && env.nameEn !== env.nameHi && (
                                    <div className="truncate text-[10px] text-cyan-200/80">
                                      {env.nameEn}
                                    </div>
                                  )}
                                </div>
                                {env.qaPassed && (
                                  <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                    Plate OK
                                  </span>
                                )}
                              </div>
                              {env.description && (
                                <p className="line-clamp-3 text-[10px] leading-relaxed text-zinc-400">
                                  {env.description}
                                </p>
                              )}
                              {onQuickPrompt && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSheetsOpen(false);
                                    onQuickPrompt(
                                      `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): Regenerate ONLY environment sheet "${env.id}" (${env.nameHi}) for 0 credits (keep all other sheets untouched). Fix needed: `,
                                      `Loaded fix prompt for ${env.nameHi} — type your change & tap Send!`
                                    );
                                  }}
                                  className="mt-1 inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
                                >
                                  <Pencil className="h-3 w-3" />
                                  <span>Request Fix (0 cr)</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {sheetsTab === "qa" && (
                <div className="space-y-3">
                  {qaSheetItems.length === 0 ? (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs text-zinc-400">
                      No QA contact sheets saved in <code className="text-zinc-300">qa/</code> yet for this story.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {qaSheetItems.map((q, idx) => (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => openLightbox(qaSheetItems, idx)}
                          className="group block w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/75 text-left transition hover:border-violet-500/50"
                        >
                          <div className="relative aspect-[16/8] w-full overflow-hidden border-b border-zinc-800 bg-black">
                            <SheetImage
                              src={q.url}
                              fallbackSrc={q.fallbackUrl}
                              alt={q.title}
                              className="h-full w-full object-contain transition duration-200 group-hover:scale-[1.01]"
                            />
                            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-black/80 px-2 py-1 text-[10px] font-semibold text-white">
                              <Maximize2 className="h-3 w-3" />
                              Full Screen Zoom
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 p-3">
                            <div className="min-w-0">
                              <div className="truncate text-xs font-bold text-white">
                                {q.title}
                              </div>
                              <div className="truncate text-[10px] text-zinc-400">
                                {q.subtitle}
                              </div>
                            </div>
                            <span className="shrink-0 whitespace-nowrap rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                              QA Sheet
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {sheetsTab === "frames" && (
                <div className="space-y-3">
                  {startFrameItems.length === 0 ? (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs text-zinc-400">
                      No Scene → Part start-frame images saved yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {startFrameItems.map((sf, idx) => (
                        <button
                          key={sf.id}
                          type="button"
                          onClick={() => openLightbox(startFrameItems, idx)}
                          className="group overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/75 text-left transition hover:border-emerald-500/50"
                        >
                          <div className="relative aspect-video w-full overflow-hidden border-b border-zinc-800 bg-black">
                            <SheetImage
                              src={sf.url}
                              fallbackSrc={sf.fallbackUrl}
                              alt={sf.title}
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                            />
                          </div>
                          <div className="p-2">
                            <div className="truncate text-[10px] font-bold text-white">
                              {sf.title}
                            </div>
                            <div className="mt-0.5 line-clamp-2 text-[9px] leading-snug text-zinc-400">
                              {sf.description || sf.subtitle}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {sheetsTab === "thumbnails" && !isMotion && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 py-2 text-[11px] text-fuchsia-100">
                    <span className="min-w-0 flex-1">
                      YouTube Thumbnails use <strong>Nano Banana Pro ONLY</strong> for maximum CTR &amp; click appeal.
                    </span>
                    {(onQuickPrompt || onSendPrompt) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSheetsOpen(false);
                          openThumbnailGeneratorModal();
                        }}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-r from-fuchsia-600 to-amber-500 px-2.5 py-1 text-[10px] font-bold text-white hover:brightness-110"
                      >
                        <ImagePlus className="h-3 w-3 shrink-0" />
                        <span>Generate New (Pro)</span>
                      </button>
                    )}
                  </div>
                  {thumbnailItems.length === 0 ? (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs text-zinc-400">
                      No YouTube Thumbnails generated yet for this story. Click <strong>Generate New (Pro)</strong> above!
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {thumbnailItems.map((th, idx) => (
                        <div
                          key={th.id + th.relPath}
                          className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/75"
                        >
                          <button
                            type="button"
                            onClick={() => openLightbox(thumbLightboxList, idx)}
                            className="group relative block aspect-video w-full overflow-hidden border-b border-zinc-800 bg-black"
                          >
                            <SheetImage
                              src={th.url}
                              fallbackSrc={th.fallbackUrl}
                              alt={th.titleOnThumbnail || th.title}
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
                            />
                            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-black/80 px-2 py-1 text-[10px] font-semibold text-white">
                              <Maximize2 className="h-3 w-3" />
                              Full Screen Zoom
                            </span>
                            <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                              {formatVideoDurationPreview(merged.totalPartsPlanned || 90)}
                            </span>
                          </button>
                          <div className="flex flex-wrap items-center justify-between gap-2 p-3">
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-bold text-white">
                                {th.titleOnThumbnail || th.title}
                              </div>
                              <div className="truncate text-[10px] text-zinc-400">
                                {th.fileName} {th.sizeText ? `• ${th.sizeText}` : ""}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  th.isNanoPro
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-amber-500/15 text-amber-200"
                                }`}
                              >
                                {th.imageModel || "Custom"}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  triggerThumbDownload(th.url, th.fallbackUrl, th.fileName)
                                }
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                              >
                                <Download className="h-3 w-3" />
                                <span>Download</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {sheetsTab === "shorts" && !isMotion && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-100">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-bold text-white">
                        <Link2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate">Related Video Funnel → {merged.titleHi}</span>
                      </div>
                      <div className="text-[10px] text-sky-200/80">
                        Stored in <code className="font-mono">./google_flow/{merged.storySlug}/shorts/</code> &amp; synced to Google Drive <code className="font-mono">07_Linked_Shorts/</code>.
                      </div>
                    </div>
                    {(onQuickPrompt || onSendPrompt) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSheetsOpen(false);
                          setShortsModalOpen(true);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-r from-sky-600 to-cyan-500 px-2.5 py-1 text-[10px] font-bold text-white hover:brightness-110"
                      >
                        <Smartphone className="h-3 w-3 shrink-0" />
                        <span>+ Create Linked Shorts</span>
                      </button>
                    )}
                  </div>

                  {linkedShortsItems.length === 0 ? (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center text-xs text-zinc-400">
                      No linked <code>9:16</code> Shorts inside <code>shorts/</code> yet for this long video. Click <strong>+ Create Linked Shorts</strong> above to draft 2–4 YPP-safe Shorts scripts first!
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {linkedShortsItems.map((sh) => {
                        const driveViewUrl = sh.driveFileId
                          ? `https://drive.google.com/file/d/${encodeURIComponent(sh.driveFileId)}/view`
                          : null;
                        const driveDownloadUrl = sh.driveFileId
                          ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(sh.driveFileId)}`
                          : null;
                        const posterUrls = sh.posterRelPath
                          ? resolveImageUrls(sh.posterRelPath, sh.posterMtimeMs, sh.posterDriveFileId)
                          : null;
                        const sizeLabel = formatThumbBytes(sh.sizeBytes);
                        const checklist = [
                          `Short: ${sh.fileName}`,
                          `Set YouTube Studio "Related Video" to: ${sh.linkedLongTitle || merged.titleHi}`,
                          sh.linkedLongYoutubeId
                            ? `Long Video URL: https://www.youtube.com/watch?v=${sh.linkedLongYoutubeId}`
                            : `Long Video Project: ./google_flow/${sh.linkedLongSlug || merged.storySlug}/`,
                          `Settings: Education | Hindi | Not Made for Kids | AI use = No`,
                        ].join("\n");
                        return (
                          <div
                            key={sh.id + sh.relPath}
                            className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/75"
                          >
                            {posterUrls?.primary && (
                              <div className="relative aspect-video w-full overflow-hidden border-b border-zinc-800 bg-black">
                                <SheetImage
                                  src={posterUrls.primary}
                                  fallbackSrc={posterUrls.fallback}
                                  alt={sh.title}
                                  className="h-full w-full object-cover"
                                />
                              </div>
                            )}
                            <div className="space-y-2 p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="shrink-0 whitespace-nowrap rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-sky-200">
                                      9:16
                                    </span>
                                    <span className="truncate text-xs font-bold text-white">
                                      {sh.title}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-400">
                                    {sh.fileName} {sizeLabel ? `• ${sizeLabel}` : ""}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[9px] font-bold ${
                                    sh.status === "done"
                                      ? "bg-emerald-500/15 text-emerald-300"
                                      : "bg-amber-500/15 text-amber-200"
                                  }`}
                                >
                                  {sh.status === "done" ? "Ready" : "Script Ready"}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-200">
                                <Link2 className="h-3 w-3 shrink-0 text-emerald-400" />
                                <span className="min-w-0 flex-1 truncate">
                                  Related Video: {sh.linkedLongTitle || merged.titleHi}
                                </span>
                              </div>
                              {sh.hookText && (
                                <p className="line-clamp-2 text-[10px] leading-relaxed text-zinc-300">
                                  {sh.hookText}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {driveViewUrl ? (
                                  <a
                                    href={driveViewUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25"
                                  >
                                    <Play className="h-3 w-3" />
                                    <span>Watch in Drive</span>
                                  </a>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={handleTriggerDriveSync}
                                    disabled={isDriveSyncing}
                                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
                                  >
                                    <CloudUpload className="h-3 w-3 text-sky-300" />
                                    <span>Sync to Drive</span>
                                  </button>
                                )}
                                {driveDownloadUrl && (
                                  <a
                                    href={driveDownloadUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                                  >
                                    <Download className="h-3 w-3" />
                                    <span>Download</span>
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => copyLine(`drawer-short-${sh.id}`, checklist)}
                                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:border-emerald-500/45 hover:text-emerald-200"
                                >
                                  {copiedKey === `drawer-short-${sh.id}` ? (
                                    <Check className="h-3 w-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  <span>{copiedKey === `drawer-short-${sh.id}` ? "Copied" : "Copy Related Info"}</span>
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

            {/* Bottom Approve / Close Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-900/80 px-4 py-2.5">
              <span className="truncate text-[10px] text-zinc-400">
                Tap any sheet to inspect full screen
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {onQuickPrompt && (
                  <button
                    type="button"
                    onClick={() => {
                      setSheetsOpen(false);
                      onQuickPrompt(
                        isMotion
                          ? `Approved all style sheets, scene previews, and QA sheets for Motion Studio project "${merged.titleHi}" (${merged.storySlug || "active workspace"}). Proceed to full ElevenLabs voiceover + scene-by-scene Motion render & final HD export now!`
                          : `Approved all character, environment, and start-frame sheets for "${merged.titleHi}" (${merged.storySlug || "active workspace"}). Proceed to the next stage now!`,
                        "Loaded approval message — review or tap Send!"
                      );
                    }}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:brightness-110"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Approve Sheets</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSheetsOpen(false)}
                  className="whitespace-nowrap rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-700"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Zoom Lightbox */}
      {activeLightbox && (
        <div
          onClick={() => setLightboxList([])}
          className="fixed inset-0 z-[60] flex flex-col bg-black/95 p-3 backdrop-blur-md sm:p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-auto flex w-full max-w-5xl flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-white sm:text-sm">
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
              <div className="flex shrink-0 items-center gap-1.5">
                {activeLightbox.driveViewUrl && (
                  <a
                    href={activeLightbox.driveViewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <FolderOpen className="h-3 w-3" />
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
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                >
                  <Download className="h-3 w-3" />
                  <span>Download</span>
                </button>
                <a
                  href={activeLightbox.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-zinc-800"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Full Res</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxList([])}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black p-2">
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
                    className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full border border-zinc-700 bg-black/75 p-2 text-white hover:bg-zinc-800"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLightboxIdx((i) => (i + 1) % lightboxList.length)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-zinc-700 bg-black/75 p-2 text-white hover:bg-zinc-800"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {(activeLightbox.description || (activeLightbox.fixPrompt && onQuickPrompt)) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-900/80 px-4 py-2.5">
                {activeLightbox.description && (
                  <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-zinc-300">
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
                      setSheetsOpen(false);
                      onQuickPrompt(
                        promptText,
                        `Loaded 0-credit fix prompt for ${title} — type your change & tap Send!`
                      );
                    }}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>Request Fix (0 cr)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* High-CTR YouTube Thumbnail Generator Modal (Nano Banana Pro ONLY!) */}
      {thumbModalOpen && !isMotion && (
        <div
          onClick={() => setThumbModalOpen(false)}
          className="fixed inset-0 z-[55] flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-fuchsia-500/40 bg-zinc-950 shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-amber-500/25 text-amber-300 ring-1 ring-fuchsia-500/40">
                  <ImagePlus className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h3 className="truncate text-sm font-bold text-white">
                      Generate YouTube Thumbnail
                    </h3>
                    <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-200">
                      Nano Banana Pro
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-zinc-400">
                    {merged.titleHi}
                    {merged.storySlug ? ` • ${merged.storySlug}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setThumbModalOpen(false)}
                className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-3.5 overflow-y-auto px-4 py-3.5 text-xs">
              <div className="flex items-start gap-2 rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 py-2 text-[11px] text-fuchsia-100">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                <div className="min-w-0 flex-1 leading-relaxed">
                  <strong>Strict Model Lock:</strong> Uses{" "}
                  <strong className="text-emerald-300">Nano Banana Pro</strong>{" "}
                  exclusively for YouTube Thumbnails (sharper emotion, cinematic lighting &amp; higher clicks), then switches Google Flow back to{" "}
                  <strong className="text-zinc-200">Nano Banana 3</strong> for Stage 2 story scenes. Live preview updates right at the top of chat!
                </div>
              </div>

              {/* Variants Selector */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-300">
                  Thumbnail Options
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setThumbVariantCount(1)}
                    className={`rounded-2xl border p-2.5 text-left transition ${
                      thumbVariantCount === 1
                        ? "border-fuchsia-400/70 bg-fuchsia-500/15"
                        : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-white">
                        1 Best Thumbnail
                      </span>
                      {thumbVariantCount === 1 && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      )}
                    </div>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      Fast 16:9 high-CTR hero thumbnail (1920×1080)
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setThumbVariantCount(2)}
                    className={`rounded-2xl border p-2.5 text-left transition ${
                      thumbVariantCount === 2
                        ? "border-amber-400/70 bg-amber-500/15"
                        : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-white">
                        2 A/B Click Variants
                      </span>
                      {thumbVariantCount === 2 && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      )}
                    </div>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      Compare Option A &amp; B side-by-side in Front Preview
                    </p>
                  </button>
                </div>
              </div>

              {/* Thumbnail Text Toggle + Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-zinc-300">
                    Hindi / Hook Text on Thumbnail
                  </label>
                  <button
                    type="button"
                    onClick={() => setThumbIncludeText((v) => !v)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                      thumbIncludeText
                        ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                        : "border-zinc-700 bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    {thumbIncludeText ? "Text ON (3–5 words)" : "Visual Only (No Text)"}
                  </button>
                </div>
                {thumbIncludeText && (
                  <input
                    type="text"
                    value={thumbHeadline}
                    onChange={(e) => setThumbHeadline(e.target.value)}
                    placeholder="e.g. ठंडी में मटन बिरयानी (or leave blank for auto viral hook)"
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-fuchsia-400 focus:outline-none"
                  />
                )}
              </div>

              {/* Custom Visual Direction */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-zinc-300">
                  Emotion / Scene Focus (Optional)
                </label>
                <textarea
                  rows={2}
                  value={thumbCustomDir}
                  onChange={(e) => setThumbCustomDir(e.target.value)}
                  placeholder="Optional: e.g. Close-up shocked face vs glowing biryani pot, dramatic fire rim-light vs snowy night..."
                  className="w-full resize-none rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-fuchsia-400 focus:outline-none"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-900/80 px-4 py-2.5">
              <button
                type="button"
                onClick={() => handleConfirmGenerateThumbnail(false)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-700"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit in Chat</span>
              </button>
              <button
                type="button"
                onClick={() => handleConfirmGenerateThumbnail(Boolean(onSendPrompt && canSendNow))}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-fuchsia-600 to-amber-500 px-3 py-1.5 text-[11px] font-bold text-white shadow-md transition hover:brightness-110"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {onSendPrompt && canSendNow
                    ? "Generate Now (Nano Banana Pro)"
                    : "Load Nano Banana Pro Prompt"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Linked 9:16 Shorts Builder Modal (Script-First + Linked to Parent 16:9 Long Video!) */}
      {shortsModalOpen && !isMotion && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm"
          onClick={() => setShortsModalOpen(false)}
        >
          <div
            className="flex w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-sky-500/35 bg-zinc-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-gradient-to-r from-sky-950/50 via-zinc-900 to-cyan-950/35 px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Smartphone className="h-4 w-4 shrink-0 text-sky-400" />
                  <h3 className="truncate text-sm font-bold text-white">
                    Linked 9:16 Shorts Builder
                  </h3>
                  <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-200">
                    YPP-Safe Funnel
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[10px] text-zinc-400">
                  Linked Long Video: {merged.titleHi}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShortsModalOpen(false)}
                className="shrink-0 rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-3 p-4">
              <div className="flex items-center gap-1.5 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-[10px] text-sky-100">
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span className="min-w-0 flex-1 truncate font-mono">
                  ./google_flow/{merged.storySlug}/shorts/
                </span>
              </div>

              {/* Count selector */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-zinc-300">
                  Number of Linked Shorts (2–4 recommended for YPP safety)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {([2, 3, 4] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setShortsCount(cnt)}
                      className={`rounded-2xl border p-2 text-center transition ${
                        shortsCount === cnt
                          ? "border-sky-400/75 bg-sky-500/15 text-white"
                          : "border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700"
                      }`}
                    >
                      <div className="text-xs font-bold">{cnt} Shorts</div>
                      <div className="text-[9px] text-zinc-400">
                        {cnt === 2 ? "Safest minimal" : cnt === 3 ? "Balanced funnel" : "Full chapter"}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Step selector */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-zinc-300">
                  Workflow Stage
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShortsScriptFirst(true)}
                    className={`rounded-2xl border p-2.5 text-left transition ${
                      shortsScriptFirst
                        ? "border-emerald-400/70 bg-emerald-500/15"
                        : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-white">1. Scripts First (0 cr)</span>
                      {shortsScriptFirst && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />}
                    </div>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      Review all {shortsCount} scripts before generating any images
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShortsScriptFirst(false)}
                    className={`rounded-2xl border p-2.5 text-left transition ${
                      !shortsScriptFirst
                        ? "border-sky-400/70 bg-sky-500/15"
                        : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-white">2. Fresh 9:16 Visuals</span>
                      {!shortsScriptFirst && <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />}
                    </div>
                    <p className="mt-0.5 text-[10px] text-zinc-400">
                      Generate free Nano Banana 3 start-frames for approved scripts
                    </p>
                  </button>
                </div>
              </div>

              {/* Custom concepts */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-zinc-300">
                  Key Concepts to Cover (Optional)
                </label>
                <textarea
                  rows={2}
                  value={shortsCustomFocus}
                  onChange={(e) => setShortsCustomFocus(e.target.value)}
                  placeholder="Optional: e.g. 1) Everest Hook, 2) Angle Swap Trap, 3) 5-Finger Scanner, 4) 5-Mark Ex 8.3 Proof..."
                  className="w-full resize-none rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-sky-400 focus:outline-none"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-900/80 px-4 py-2.5">
              <button
                type="button"
                onClick={() => handleConfirmGenerateShorts(false)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-700"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit in Chat</span>
              </button>
              <button
                type="button"
                onClick={() => handleConfirmGenerateShorts(Boolean(onSendPrompt && canSendNow))}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-sky-600 to-cyan-500 px-3 py-1.5 text-[11px] font-bold text-white shadow-md transition hover:brightness-110"
              >
                <Smartphone className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {onSendPrompt && canSendNow
                    ? shortsScriptFirst
                      ? `Write ${shortsCount} Linked Scripts (0 cr)`
                      : `Generate ${shortsCount} 9:16 Visual Sheets`
                    : `Load ${shortsCount} Linked Shorts Prompt`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OpenArt-Style Google Flow Director Studio Modal */}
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
