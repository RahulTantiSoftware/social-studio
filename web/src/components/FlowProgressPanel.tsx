"use client";

import { useMemo, useState } from "react";
import type {
  ChatMessageDto,
  FlowProgressCharacterDto,
  FlowProgressEnvironmentDto,
  FlowProgressPartDto,
  FlowProgressSceneDto,
  FlowProgressSnapshotDto,
  FlowProgressStatus,
  FlowProgressStepDto,
} from "@/lib/api";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Film,
  Layers,
  Loader2,
  MapPin,
  Mic,
  Play,
  Sparkles,
  Users,
  Volume2,
  Zap,
} from "lucide-react";

type PartFilter = "all" | "done" | "pending" | "narrator" | "dialogue";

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
function parseStoryScriptFromMessages(messages: ChatMessageDto[]): ParsedScriptData | null {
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

  if (scenes.length === 0) return null;
  return { titleHi: detectedTitle, scenes };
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
  creditsPerPart: number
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

export function FlowProgressPanel({
  progress,
  messages,
  extraScriptMessages = [],
  isRunning,
  onQuickPrompt,
}: {
  progress: FlowProgressSnapshotDto | null;
  messages: ChatMessageDto[];
  extraScriptMessages?: ChatMessageDto[];
  isRunning: boolean;
  onQuickPrompt?: (prompt: string, notice: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [stepsExpanded, setStepsExpanded] = useState(true);
  const [bibleExpanded, setBibleExpanded] = useState(false);
  const [expandedScenes, setExpandedScenes] = useState<Record<number, boolean>>({ 1: true });
  const [expandedParts, setExpandedParts] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<PartFilter>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const merged = useMemo(() => {
    const allMsgs = [...extraScriptMessages, ...messages];
    const parsed = parseStoryScriptFromMessages(allMsgs);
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

    const fallbackSteps: FlowProgressStepDto[] = [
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

    const titleHi = progress?.titleHi || parsed?.titleHi || "16:9 Story Production";
    const storySlug = progress?.storySlug || "";
    const creditsPerPart = progress?.creditsPerPart || 500;
    const totalCreditsUsed = progress?.totalCreditsUsed || 0;
    const model = progress?.model || "VEO_3_1_LITE";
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
      format: progress?.format || "16:9 (1920x1080, 30fps)",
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
      scenes,
      hasManifest: Boolean(progress),
    };
  }, [progress, messages, extraScriptMessages, isRunning]);

  if (!merged) return null;

  const recs = buildNextBatchRecommendations(
    merged.titleHi,
    merged.storySlug,
    merged.scenes,
    merged.creditsPerPart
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

  return (
    <div className="shrink-0 overflow-hidden rounded-2xl border border-cyan-500/30 bg-zinc-950/95 shadow-lg shadow-cyan-950/20">
      {/* Compact Always-Visible Antigravity Header Bar */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-zinc-900/70"
      >
        <StatusCircle status={merged.liveActive ? "in_progress" : merged.overallStatus} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[11px] font-bold text-white">
              {merged.titleHi}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-md border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
              Step {merged.activeStep?.id || merged.doneStepsCount}/{merged.steps.length}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <MiniProgressBar
                pct={merged.overallPct}
                status={merged.liveActive ? "in_progress" : merged.overallStatus}
              />
            </div>
            <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-semibold text-zinc-300">
              {merged.completedParts}/{merged.totalPartsPlanned} parts • {merged.overallPct}%
            </span>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-900/90 px-2 py-1 text-[10px] font-medium text-zinc-300">
          <span>{expanded ? "Hide" : "Steps"}</span>
          {expanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
        </span>
      </button>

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
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
              <Zap className="h-3 w-3 text-amber-400" />
              <span>{merged.totalCreditsUsed.toLocaleString()} cr used</span>
            </span>
            {merged.hasManifest && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                <span>Live Sync</span>
              </span>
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

          {/* 2. Locked Characters & Environments Bible */}
          {(merged.characters.length > 0 || merged.environments.length > 0) && (
            <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/50">
              <button
                type="button"
                onClick={() => setBibleExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[10px] font-bold uppercase tracking-wider text-zinc-400 hover:text-zinc-200"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  {bibleExpanded ? (
                    <ChevronDown className="h-3 w-3 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0" />
                  )}
                  <Users className="h-3 w-3 shrink-0 text-amber-400" />
                  <span className="truncate">
                    Character & Environment Bible ({merged.characters.length} Chars • {merged.environments.length} Envs)
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold text-emerald-300">
                  Locked
                </span>
              </button>
              {bibleExpanded && (
                <div className="space-y-2 border-t border-zinc-800/70 px-2.5 py-2 text-[11px]">
                  {merged.characters.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-300/90">
                        Characters ({merged.characters.length})
                      </div>
                      {merged.characters.map((ch) => (
                        <div
                          key={ch.id}
                          className="rounded-lg border border-zinc-800/80 bg-zinc-950/75 p-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <StatusCircle status={ch.status} size="xs" />
                              <span className="truncate font-semibold text-white">
                                {ch.nameHi}
                              </span>
                              {ch.role && (
                                <span className="truncate text-[10px] text-zinc-400">
                                  ({ch.role})
                                </span>
                              )}
                            </div>
                            {ch.qaPassed && (
                              <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                QA OK
                              </span>
                            )}
                          </div>
                          {ch.wardrobeLock && (
                            <p className="mt-1 break-words text-[10px] leading-relaxed text-zinc-400">
                              {ch.wardrobeLock}
                            </p>
                          )}
                          {ch.voiceProfile && (
                            <div className="mt-1 flex items-center gap-1 text-[10px] text-cyan-300/90">
                              <Volume2 className="h-3 w-3 shrink-0" />
                              <span className="truncate">{ch.voiceProfile}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {merged.environments.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-cyan-300/90">
                        Environments ({merged.environments.length})
                      </div>
                      {merged.environments.map((env) => (
                        <div
                          key={env.id}
                          className="rounded-lg border border-zinc-800/80 bg-zinc-950/75 p-2"
                        >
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
                            <p className="mt-1 break-words text-[10px] leading-relaxed text-zinc-400">
                              {env.description}
                            </p>
                          )}
                        </div>
                      ))}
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
                Scene & 8s-Part Hierarchy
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
                  <button
                    type="button"
                    onClick={() => toggleScene(scene.sceneNumber)}
                    className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition hover:bg-zinc-800/50"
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

                  {/* Nested 8s Parts Tree */}
                  {isOpen && (
                    <div className="space-y-1 border-t border-zinc-800/80 bg-zinc-950/65 py-1.5 pl-4 pr-2">
                      {filteredParts.map((part) => {
                        const isPartOpen = Boolean(expandedParts[part.partKey]);
                        const isDialogue = part.speakerKind === "DIALOGUE";
                        const stageList: Array<[string, FlowProgressStatus]> = [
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
                                      </span>
                                    ) : null}
                                  </div>
                                  {onQuickPrompt && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onQuickPrompt(
                                          `For current 16:9 story "${merged.titleHi}" (${merged.storySlug || "active workspace"}): ${
                                            part.status === "done" ? "Regenerate" : "Generate"
                                          } ${part.label} (${part.partKey}, ${part.timeRange}, [${part.type}]): "${part.spokenHindi}". Reuse locked Character/Environment sheets & smooth continuity from previous part's last frame, keep ${
                                            isDialogue
                                              ? "native Flow character dialogue/SFX AS-IS + ducked BGM"
                                              : "ElevenLabs Female Narrator voiceover + ducked BGM"
                                          }, run 4-frame QA, and update production_manifest.json.`,
                                          `Loaded ${part.label} prompt — review or tap Send!`
                                        )
                                      }
                                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                                    >
                                      <Sparkles className="h-2.5 w-2.5" />
                                      <span>
                                        {part.status === "done" ? `Re-do ${part.label}` : `Render ${part.label}`}
                                      </span>
                                    </button>
                                  )}
                                </div>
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
                    `Loaded "${recs.primary!.label}" (~${recs.primary!.estCredits.toLocaleString()} cr) — tap Send to continue!`
                  )
                }
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <Play className="h-3 w-3 shrink-0" />
                <span className="truncate">{recs.primary.label}</span>
                <span className="shrink-0 whitespace-nowrap rounded bg-black/25 px-1.5 py-0.5 font-mono text-[9px]">
                  {recs.primary.estCredits.toLocaleString()} cr
                </span>
              </button>
              {recs.secondary && (
                <button
                  type="button"
                  onClick={() =>
                    onQuickPrompt(
                      recs.secondary!.prompt,
                      `Loaded "${recs.secondary!.label}" (${recs.secondary!.sublabel}, ~${recs.secondary!.estCredits.toLocaleString()} cr) — tap Send!`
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
    </div>
  );
}
