"use client";

import { useEffect, useRef, useState } from "react";
import { Cpu, Flame, Loader2, Rocket, Square, Timer, Zap } from "lucide-react";
import type { FlowProgressSnapshotDto, RenderRuntimeDto } from "@/lib/api";

export interface LiveRenderTimerProps {
  /** Unique active run key (conversationId + startedAt) so state resets cleanly per new render. */
  runKey: string;
  /** Server-anchored epoch ms when the current run started (survives tab switch / reload!). */
  startedAtMs: number;
  /** Studio mode: true for Google Flow, false for Motion Studio. */
  isFlowMode: boolean;
  /** Active chat type (VIDEO, FLOW_VIDEO, PROMPT_ENGINEER, FLOW_PROMPT, ANALYZE, FLOW_ANALYZE). */
  chatType?: string;
  /** Live status line from SSE / hydrated turn. */
  liveStatusText: string;
  /** Live workspace progress snapshot (scenes, clips, overallPct, videoKind, engine). */
  progress: FlowProgressSnapshotDto | null;
  /** Live GPU/CPU runtime status pushed via SSE `gpu.runtime` & `/api/connector/render-runtime`. */
  gpuRuntime: RenderRuntimeDto | null;
  /** Optional Stop handler (shown on top pinned bar). */
  onStop?: () => void;
  stopping?: boolean;
  /** Visual variant: pinned bar at top of chat, or compact inline badge inside streaming bubble. */
  variant?: "bar" | "inline";
}

export function formatDurationClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatEtaShort(remainingSeconds: number): string {
  const s = Math.max(0, Math.round(remainingSeconds));
  if (s <= 15) return "Finishing...";
  if (s < 60) return `~${s}s left`;
  const mins = Math.floor(s / 60);
  const remSec = s % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `~${hrs}h ${remMins}m left`;
  }
  if (mins >= 10) {
    return `~${mins}m left`;
  }
  return `~${mins}m ${String(remSec).padStart(2, "0")}s left`;
}

interface WorkModel {
  /** Non-GPU cloud-bound work (e.g. Google Flow Veo generation, ElevenLabs TTS, LLM planning) in seconds. */
  cloudWorkSec: number;
  /** GPU-acceleratable render work (Remotion batch, Blender 3D, studio-edit FFmpeg encode) in CPU-equivalent seconds. */
  gpuWorkCpuSec: number;
  /** Observed progress fraction 0..0.96 from live manifest / status text, or null if unknown yet. */
  observedPct: number | null;
  /** Human-readable short stage label. */
  stageBadge: string;
}

/**
 * Estimates remaining work split cleanly into Cloud-bound work (unaffected by GPU) +
 * GPU-acceleratable work (Remotion / Blender 3D / studio-edit NVENC), so turning Colab GPU
 * ON, switching T4 <-> L4, or losing GPU mid-render updates the ETA accurately in real time!
 */
export function buildRenderWorkModel(
  isFlowMode: boolean,
  chatType: string | undefined,
  liveStatusText: string,
  progress: FlowProgressSnapshotDto | null
): WorkModel {
  const isAnalyze = chatType === "ANALYZE" || chatType === "FLOW_ANALYZE";
  const statusLow = (liveStatusText || "").toLowerCase();

  if (isAnalyze) {
    return {
      cloudWorkSec: 45,
      gpuWorkCpuSec: 0,
      observedPct: null,
      stageBadge: "Script & Analysis",
    };
  }

  // Stage hints from liveStatusText
  let statusPctHint: number | null = null;
  let stageBadge = isFlowMode ? "Google Flow" : "Motion Studio";
  if (/upload|drive|deliver|finaliz|packaging/i.test(statusLow)) {
    statusPctHint = 0.93;
    stageBadge = "Uploading to Drive";
  } else if (/qa|audit|contact sheet|verify/i.test(statusLow)) {
    statusPctHint = 0.88;
    stageBadge = "Final QA Audit";
  } else if (/composit|master|stitch|studio-edit|ffmpeg|nvenc|offload/i.test(statusLow)) {
    statusPctHint = 0.76;
    stageBadge = "Mastering Video";
  } else if (/remotion|blender|3d|render/i.test(statusLow)) {
    statusPctHint = 0.52;
    stageBadge = "Rendering Scenes";
  } else if (/wave|veo|clip|video/i.test(statusLow)) {
    statusPctHint = 0.42;
    stageBadge = "Generating Clips";
  } else if (/tts|voice|elevenlabs|audio/i.test(statusLow)) {
    statusPctHint = 0.25;
    stageBadge = "Voiceover & Audio";
  } else if (/image|nano banana|sheet|stage 2|start frame/i.test(statusLow)) {
    statusPctHint = 0.35;
    stageBadge = "Generating Images";
  } else if (/script|plan|bible|manifest|prompt/i.test(statusLow)) {
    statusPctHint = 0.10;
    stageBadge = "Planning Script";
  }

  const isLong =
    progress?.videoKind === "LONG" ||
    progress?.format === "16:9" ||
    (isFlowMode && progress?.videoKind !== "SHORT");
  const isPure3d = /blender|3d|cycles|studio-3d/i.test(
    `${progress?.engine || ""} ${progress?.model || ""} ${liveStatusText}`
  );

  // Pull real observed percentage from live manifest if turn is actively running on this project
  let manifestPct: number | null = null;
  if (progress && progress.isTurnRunning) {
    if (progress.totalPartsPlanned > 0 && progress.completedParts > 0) {
      // Clips done + remaining edit weight
      const clipFrac = Math.min(1, progress.completedParts / progress.totalPartsPlanned);
      manifestPct = Math.min(0.86, 0.12 + clipFrac * 0.56);
      stageBadge = `${progress.completedParts}/${progress.totalPartsPlanned} clips`;
    } else if (typeof progress.overallPct === "number" && progress.overallPct > 0 && progress.overallPct < 100) {
      manifestPct = Math.min(0.92, progress.overallPct / 100);
    }
  }

  const observedPct =
    manifestPct !== null && statusPctHint !== null
      ? Math.max(manifestPct, statusPctHint)
      : manifestPct ?? statusPctHint;

  if (isFlowMode) {
    const isStage2ImagesOnly =
      /stage 2|nano banana|character sheet|start frame|portrait/i.test(statusLow) &&
      !(progress && progress.completedParts > 0);
    if (isStage2ImagesOnly) {
      return {
        cloudWorkSec: 210,
        gpuWorkCpuSec: 30,
        observedPct,
        stageBadge,
      };
    }
    const plannedClips =
      progress && progress.totalPartsPlanned > 0
        ? progress.totalPartsPlanned
        : isLong
          ? 22
          : 7;
    // Veo 720p generation runs on Google Flow cloud (~36s avg per clip across parallel waves)
    const flowCloudSec = Math.round(plannedClips * 36 + 90);
    // Remotion [VOX_CUTIN] cards + studio-edit V6 master encode — HEAVILY accelerated by Colab GPU!
    const gpuCpuSec = isLong ? 1800 : 480;
    return {
      cloudWorkSec: flowCloudSec,
      gpuWorkCpuSec: gpuCpuSec,
      observedPct,
      stageBadge,
    };
  }

  // Motion Studio: TTS/Planning (~90s cloud) + heavy Remotion / Blender 3D / studio-edit (GPU-acceleratable!)
  if (isPure3d) {
    return {
      cloudWorkSec: 120,
      gpuWorkCpuSec: isLong ? 2100 : 1200,
      observedPct,
      stageBadge: stageBadge === "Motion Studio" ? "3D Cinema Render" : stageBadge,
    };
  }
  return {
    cloudWorkSec: isLong ? 180 : 110,
    gpuWorkCpuSec: isLong ? 1500 : 720,
    observedPct,
    stageBadge,
  };
}

interface RunLedger {
  runKey: string;
  /** Accumulated work units in CPU-equivalent seconds (scales smoothly when GPU turns ON/OFF mid-run!). */
  completedWorkSec: number;
  lastTickMs: number;
  lastGpuKey: string;
  lastSpeedMult: number;
  initializedFromServer: boolean;
}

export function LiveRenderTimer({
  runKey,
  startedAtMs,
  isFlowMode,
  chatType,
  liveStatusText,
  progress,
  gpuRuntime,
  onStop,
  stopping = false,
  variant = "bar",
}: LiveRenderTimerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [speedFlash, setSpeedFlash] = useState<string | null>(null);
  const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const gpuOnline = Boolean(gpuRuntime?.gpuOnline);
  const gpuTier = gpuOnline ? gpuRuntime?.gpuTier || "GPU" : "CPU";
  const gpuMult = Math.max(1.0, Number(gpuRuntime?.speedMultiplier || 1.0));
  const renderProfile = gpuRuntime?.renderProfile || "AUTO";
  const gpuKey = `${gpuOnline ? "1" : "0"}|${gpuTier}|${renderProfile}|${gpuMult.toFixed(1)}`;

  const model = buildRenderWorkModel(isFlowMode, chatType, liveStatusText, progress);
  const totalBaseWorkSec = Math.max(30, model.cloudWorkSec + model.gpuWorkCpuSec);
  const gpuShare = totalBaseWorkSec > 0 ? model.gpuWorkCpuSec / totalBaseWorkSec : 0;

  // Effective overall throughput multiplier for THIS video (only GPU-acceleratable portion scales with GPU!)
  const effectiveSpeed =
    totalBaseWorkSec /
    Math.max(1, model.cloudWorkSec + model.gpuWorkCpuSec / gpuMult);

  const ledgerRef = useRef<RunLedger>({
    runKey: "",
    completedWorkSec: 0,
    lastTickMs: Date.now(),
    lastGpuKey: gpuKey,
    lastSpeedMult: effectiveSpeed,
    initializedFromServer: false,
  });

  // 1-second smooth live ticker (also syncs instantly when returning to tab!)
  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    const onVis = () => {
      if (document.visibilityState === "visible") setNowMs(Date.now());
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [runKey, startedAtMs]);

  // Detect live mid-render GPU ON / OFF / T4 <-> L4 / Profile change and flash notice!
  useEffect(() => {
    const ledger = ledgerRef.current;
    if (ledger.runKey !== runKey) {
      const elapsedOnOpen = Math.max(0, (Date.now() - startedAtMs) / 1000);
      // Re-entering a running chat: initialize completed work from server elapsed * effectiveSpeed (or manifest pct)
      const estFromElapsed = elapsedOnOpen * effectiveSpeed;
      const estFromManifest = model.observedPct ? totalBaseWorkSec * model.observedPct : 0;
      ledgerRef.current = {
        runKey,
        completedWorkSec: Math.min(totalBaseWorkSec * 0.94, Math.max(estFromElapsed, estFromManifest)),
        lastTickMs: Date.now(),
        lastGpuKey: gpuKey,
        lastSpeedMult: effectiveSpeed,
        initializedFromServer: true,
      };
      setSpeedFlash(null);
      return;
    }

    if (ledger.lastGpuKey !== gpuKey && ledger.initializedFromServer) {
      const prevMult = ledger.lastSpeedMult;
      ledger.lastGpuKey = gpuKey;
      ledger.lastSpeedMult = effectiveSpeed;
      const msg = gpuOnline
        ? effectiveSpeed > prevMult + 0.1
          ? `${gpuTier} GPU online (${gpuMult.toFixed(1)}×) — timer sped up!`
          : `${gpuTier} GPU (${renderProfile}) — timer updated`
        : "No GPU (CPU 1×) — timer adjusted";
      setSpeedFlash(msg);
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
      flashTimeoutRef.current = setTimeout(() => setSpeedFlash(null), 9000);
    }
  }, [runKey, startedAtMs, gpuKey, gpuOnline, gpuTier, gpuMult, renderProfile, effectiveSpeed, model.observedPct, totalBaseWorkSec]);

  useEffect(() => {
    return () => {
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
    };
  }, []);

  // Advance accumulated CPU-equivalent work on every tick using the ACTIVE speed multiplier!
  const ledger = ledgerRef.current;
  const elapsedSec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  if (ledger.runKey === runKey) {
    const dtSec = Math.max(0, Math.min(30, (nowMs - ledger.lastTickMs) / 1000));
    if (dtSec > 0) {
      ledger.completedWorkSec = Math.min(
        totalBaseWorkSec * 0.96,
        ledger.completedWorkSec + dtSec * effectiveSpeed
      );
      ledger.lastTickMs = nowMs;
    }
    // Pull forward smoothly when real manifest/stage progress exceeds estimated progress
    if (model.observedPct !== null) {
      const observedWork = totalBaseWorkSec * model.observedPct;
      if (observedWork > ledger.completedWorkSec) {
        ledger.completedWorkSec = ledger.completedWorkSec * 0.4 + observedWork * 0.6;
      }
    }
  }

  // Remaining CPU-equivalent work -> converted to real wall-clock seconds at CURRENT GPU/CPU speed!
  const remainingWorkSec = Math.max(0, totalBaseWorkSec - ledger.completedWorkSec);
  const modelRemainingWallSec = remainingWorkSec / Math.max(1.0, effectiveSpeed);

  // Blend with observed pace when real manifest progress is solid (>= 15% and >= 45s elapsed)
  let remainingWallSec = modelRemainingWallSec;
  if (model.observedPct !== null && model.observedPct >= 0.15 && model.observedPct <= 0.92 && elapsedSec >= 45) {
    const observedTotal = elapsedSec / model.observedPct;
    const observedRem = Math.max(10, observedTotal - elapsedSec);
    // Adjust observed remaining time if GPU speed changed vs initial average pace
    const paceRatio = ledger.completedWorkSec > 0 ? (elapsedSec * effectiveSpeed) / Math.max(1, ledger.completedWorkSec) : 1.0;
    const speedAdjustedObservedRem = observedRem / Math.max(0.45, Math.min(2.5, paceRatio));
    remainingWallSec = modelRemainingWallSec * 0.55 + speedAdjustedObservedRem * 0.45;
  }

  // Queue wait buffer if Colab GPU has other queued jobs ahead
  const queueBufferSec = gpuOnline && (gpuRuntime?.queueDepth || 0) > 0 ? (gpuRuntime?.queueDepth || 0) * 90 : 0;
  const finalEtaSec = remainingWallSec + queueBufferSec;

  const pctDisplay = Math.max(
    4,
    Math.min(
      96,
      Math.round(
        Math.max(
          (ledger.completedWorkSec / totalBaseWorkSec) * 100,
          model.observedPct ? model.observedPct * 100 : 0
        )
      )
    )
  );

  const elapsedClock = formatDurationClock(elapsedSec);
  const etaLabel = formatEtaShort(finalEtaSec);

  const gpuBadgeCls = !gpuOnline
    ? "border-amber-500/40 bg-amber-500/12 text-amber-200"
    : gpuTier === "L4" || gpuTier === "A100"
      ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
      : "border-sky-400/50 bg-sky-500/15 text-sky-200";

  const gpuBadgeText = !gpuOnline
    ? "CPU 1×"
    : `${gpuTier} GPU ${gpuMult.toFixed(1)}×`;

  if (variant === "inline") {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${gpuBadgeCls}`}
          title={
            gpuOnline
              ? `${gpuRuntime?.gpuName || gpuTier} active (${gpuRuntime?.activeMode || ""}) — ETA auto-adjusted`
              : "No Cloud GPU online — running on Cloud VM CPU (ETA updates automatically if GPU connects)"
          }
        >
          {!gpuOnline ? (
            <Cpu className="h-2.5 w-2.5 shrink-0" />
          ) : gpuTier === "L4" || gpuTier === "A100" ? (
            <Rocket className="h-2.5 w-2.5 shrink-0" />
          ) : (
            <Zap className="h-2.5 w-2.5 shrink-0" />
          )}
          <span>{gpuBadgeText}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] text-indigo-100">
          <Timer className="h-2.5 w-2.5 text-indigo-300" />
          <span>{elapsedClock}</span>
          {gpuShare > 0 || !chatType?.includes("ANALYZE") ? (
            <span className="text-indigo-300/90">• {etaLabel}</span>
          ) : null}
        </span>
      </div>
    );
  }

  return (
    <div className="shrink-0 rounded-2xl border border-indigo-500/35 bg-gradient-to-r from-indigo-950/60 via-zinc-900/95 to-violet-950/50 px-3 py-2 shadow-md shadow-indigo-950/25">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Live running pulse + stage + studio label */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[11px] font-bold text-white">
                {model.stageBadge}
              </span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9.5px] font-bold tracking-wide ${gpuBadgeCls}`}
                title={
                  gpuOnline
                    ? `${gpuRuntime?.gpuName || gpuTier} (${gpuRuntime?.vramTotalGb || 0}GB) • ${gpuRuntime?.activeMode || ""}`
                    : "No GPU active — using Cloud VM CPU (1×). Turn on Colab GPU in Admin Panel to speed up!"
                }
              >
                {!gpuOnline ? (
                  <Cpu className="h-2.5 w-2.5 shrink-0" />
                ) : gpuTier === "L4" || gpuTier === "A100" ? (
                  <Rocket className="h-2.5 w-2.5 shrink-0" />
                ) : (
                  <Zap className="h-2.5 w-2.5 shrink-0" />
                )}
                <span>{gpuOnline ? `${gpuTier} GPU • ${gpuMult.toFixed(1)}×` : "No GPU • CPU 1×"}</span>
              </span>
              {speedFlash && (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-fuchsia-400/50 bg-fuchsia-500/20 px-2 py-0.5 text-[9.5px] font-semibold text-fuchsia-200 animate-pulse">
                  <Flame className="h-2.5 w-2.5" />
                  {speedFlash}
                </span>
              )}
            </div>
            <p className="truncate text-[10px] text-zinc-400">{liveStatusText}</p>
          </div>
        </div>

        {/* Right: Elapsed + Live Dynamic ETA + Stop */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex items-center gap-1.5 rounded-xl border border-indigo-400/30 bg-zinc-950/80 px-2.5 py-1">
            <Timer className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
            <div className="flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="font-mono text-xs font-bold text-white">{elapsedClock}</span>
              <span className="text-[10px] font-semibold text-emerald-300">{etaLabel}</span>
            </div>
          </div>

          {onStop && (
            <button
              type="button"
              disabled={stopping}
              onClick={onStop}
              title="Stop active generation"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-rose-500/50 bg-rose-500/20 px-2.5 py-1.5 text-[10.5px] font-bold text-rose-200 transition hover:bg-rose-500/35 hover:text-white disabled:opacity-50"
            >
              {stopping ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Square className="h-2.5 w-2.5 fill-current" />
              )}
              <span>Stop</span>
            </button>
          )}
        </div>
      </div>

      {/* Smooth Live Progress Track */}
      <div className="mt-2 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800/90">
          <div
            className={`h-full rounded-full transition-all duration-700 ${
              gpuOnline
                ? "bg-gradient-to-r from-emerald-400 via-indigo-400 to-violet-400"
                : "bg-gradient-to-r from-amber-400 via-indigo-400 to-violet-500"
            }`}
            style={{ width: `${pctDisplay}%` }}
          />
        </div>
        <span className="shrink-0 font-mono text-[10px] font-semibold text-zinc-400">
          {pctDisplay}%
        </span>
      </div>
    </div>
  );
}
