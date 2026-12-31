"use client";

import { useState } from "react";
import {
  authApi,
  type FlowModelOptionDto,
  type UserFlowConfigDto,
} from "@/lib/api";
import {
  X,
  Sparkles,
  Film,
  AudioLines,
  Image as ImageIcon,
  Check,
  Clock,
  Download,
  Loader2,
  ShieldCheck,
  Zap,
} from "lucide-react";

const FALLBACK_MODELS: FlowModelOptionDto[] = [
  {
    id: "VEO_3_1_LITE",
    label: "Veo 3.1-Lite",
    flowUiLabel: "Veo 3.1 - Lite",
    creditsPerScene: 500,
    badge: "Default • Best Value",
    description: "Fast 6–8s Image-to-Video with crisp motion & lowest credit cost",
  },
  {
    id: "OMNI_1_2_FLASH",
    label: "Omni 1.2 Flash",
    flowUiLabel: "Omni 1.2 Flash",
    creditsPerScene: 750,
    badge: "Fast Flash • T2V & B-Roll",
    description: "High-speed 6–8s Omni 1.2 Flash for Text-to-Video & Motion hybrid B-roll",
  },
  {
    id: "OMNI_1_1",
    label: "Omni 1.1",
    flowUiLabel: "Omni 1.1",
    creditsPerScene: 900,
    badge: "High Consistency",
    description: "Stronger character & wardrobe lock across multi-angle 6–8s cuts",
  },
  {
    id: "OMNI_1_2",
    label: "Omni 1.2",
    flowUiLabel: "Omni 1.2",
    creditsPerScene: 1200,
    badge: "Flagship Cinematic",
    description: "Highest Omni character, dress & full-body motion realism",
  },
];

export function FlowConfigModal({
  config,
  isAdmin = false,
  targetUserId,
  onClose,
  onSaved,
}: {
  config: UserFlowConfigDto | null;
  isAdmin?: boolean;
  targetUserId?: string;
  onClose: () => void;
  onSaved: (updated: UserFlowConfigDto) => void;
}) {
  const models = config?.models?.length ? config.models : FALLBACK_MODELS;
  const [selectedModel, setSelectedModel] = useState<string>(
    config?.model || "VEO_3_1_LITE"
  );
  const [generationMode, setGenerationMode] = useState<string>(
    config?.generationMode || "IMAGE_TO_VIDEO"
  );
  const [audioMode, setAudioMode] = useState<string>(
    config?.audioMode || "ELEVENLABS_VO"
  );
  const [downloadQuality, setDownloadQuality] = useState<"720P" | "1080P">(
    String(config?.downloadQuality || "720P").toUpperCase() === "1080P" ? "1080P" : "720P"
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeModelObj =
    models.find((m) => m.id === selectedModel) || models[0];

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const updated = await authApi.updateFlowConfig(
        {
          model: selectedModel,
          generationMode,
          audioMode,
          downloadQuality,
        },
        targetUserId
      );
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save Google Flow settings"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-400/15 text-amber-300">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-sm font-bold text-white">
                Google Flow Video Model
              </h3>
              <p className="truncate text-[11px] text-zinc-400">
                6–8s scene-by-scene AI video • Character &amp; dress locked
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-white/[0.08] bg-white/[0.04] p-1.5 text-zinc-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3.5 text-xs">
          {/* FREE Images Banner */}
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
            <span className="flex min-w-0 items-center gap-2">
              <ImageIcon className="h-4 w-4 shrink-0 text-emerald-400" />
              <span className="min-w-0">
                Character sheets &amp; 9:16 scene keyframes are{" "}
                <strong>FREE (0 credits)</strong>
              </span>
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              0 cr
            </span>
          </div>

          {/* Model Picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-zinc-300">
              <span className="min-w-0 flex-1 truncate">Select Video Model (per 6–8s scene)</span>
              {isAdmin && (
                <span className="shrink-0 whitespace-nowrap text-[10px] font-medium text-amber-300">
                  Admin: Unlimited
                </span>
              )}
            </div>
            <div className="space-y-2">
              {models.map((m) => {
                const active = selectedModel === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedModel(m.id)}
                    className={`flex w-full items-start justify-between gap-2 rounded-2xl border p-3 text-left transition ${
                      active
                        ? "border-fuchsia-400/70 bg-fuchsia-500/15 shadow-sm shadow-fuchsia-950/40"
                        : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-white">{m.label}</span>
                        <span
                          className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                            active
                              ? "bg-fuchsia-500/30 text-fuchsia-200"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {m.badge}
                        </span>
                      </div>
                      <p className="text-[11px] leading-snug text-zinc-400">
                        {m.description}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-zinc-950 px-2 py-1 text-[11px] font-bold text-amber-300 ring-1 ring-zinc-800">
                        <Zap className="h-3 w-3 text-amber-400" />
                        {m.creditsPerScene.toLocaleString()} cr
                      </span>
                      <span className="text-[9px] text-zinc-500">per 6–8s</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Visual Generation Mode */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-zinc-300">
              Visual Consistency Pipeline
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => setGenerationMode("IMAGE_TO_VIDEO")}
                className={`rounded-2xl border p-2.5 text-left transition ${
                  generationMode === "IMAGE_TO_VIDEO"
                    ? "border-emerald-400/60 bg-emerald-500/15"
                    : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-white">
                    Image → Video
                  </span>
                  {generationMode === "IMAGE_TO_VIDEO" && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  )}
                </div>
                <p className="mt-1 text-[10px] leading-snug text-zinc-400">
                  FREE scene keyframe first, then animate
                </p>
              </button>
              <button
                type="button"
                onClick={() => setGenerationMode("TEXT_TO_VIDEO")}
                className={`rounded-2xl border p-2.5 text-left transition ${
                  generationMode === "TEXT_TO_VIDEO"
                    ? "border-sky-400/60 bg-sky-500/15"
                    : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-white">
                    Text → Video
                  </span>
                  {generationMode === "TEXT_TO_VIDEO" && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  )}
                </div>
                <p className="mt-1 text-[10px] leading-snug text-zinc-400">
                  Direct prompt-to-video (ideal for Omni 1.2 Flash)
                </p>
              </button>
              <button
                type="button"
                onClick={() => setGenerationMode("INGREDIENTS_TO_VIDEO")}
                className={`rounded-2xl border p-2.5 text-left transition ${
                  generationMode === "INGREDIENTS_TO_VIDEO"
                    ? "border-fuchsia-400/60 bg-fuchsia-500/15"
                    : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-white">
                    Ingredients
                  </span>
                  {generationMode === "INGREDIENTS_TO_VIDEO" && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                  )}
                </div>
                <p className="mt-1 text-[10px] leading-snug text-zinc-400">
                  Multi-image character &amp; dress locks
                </p>
              </button>
            </div>
          </div>

          {/* Flow Video Download Quality (720p Fast vs 1080p HD Takes Extra Time) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-zinc-300">
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                <Download className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="truncate">Flow Video Clip Download Quality</span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-[10px] font-normal text-zinc-400">
                {downloadQuality === "1080P" ? "⏱ Takes extra time" : "⚡ Fast download"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setDownloadQuality("720P")}
                className={`rounded-2xl border p-2.5 text-left transition ${
                  downloadQuality === "720P"
                    ? "border-emerald-400/65 bg-emerald-500/15"
                    : "border-white/[0.08] bg-white/[0.03] hover:border-white/[0.15]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-white">
                    <Zap className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="truncate">720p Original</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                    Fast
                  </span>
                </div>
                <p className="mt-1 text-[10px] leading-snug text-zinc-400">
                  Instant clip download (0 upscale wait). Final export still masters cleanly to 1080p30.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setDownloadQuality("1080P")}
                className={`rounded-2xl border p-2.5 text-left transition ${
                  downloadQuality === "1080P"
                    ? "border-amber-400/70 bg-amber-500/15"
                    : "border-white/[0.08] bg-white/[0.03] hover:border-white/[0.15]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-white">
                    <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <span className="truncate">1080p HD</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                    +30–60s/clip
                  </span>
                </div>
                <p className="mt-1 text-[10px] leading-snug text-zinc-400">
                  Triggers Flow&apos;s HD upscaler before each download — sharper raw clips, takes extra time.
                </p>
              </button>
            </div>
          </div>

          {/* Audio Mode */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-zinc-300">
              Voice &amp; Audio Sync
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setAudioMode("ELEVENLABS_VO")}
                className={`rounded-2xl border p-2.5 text-left transition ${
                  audioMode === "ELEVENLABS_VO"
                    ? "border-amber-300/60 bg-amber-400/12"
                    : "border-white/[0.08] bg-white/[0.03] hover:border-white/[0.15]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-white">
                    <AudioLines className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <span className="truncate">ElevenLabs VO</span>
                  </span>
                  {audioMode === "ELEVENLABS_VO" && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  )}
                </div>
                <p className="mt-1 text-[10px] leading-snug text-zinc-400">
                  Default: 100% consistent Hindi voice synced word-by-word
                </p>
              </button>
              <button
                type="button"
                onClick={() => setAudioMode("NATIVE_LIPSYNC")}
                className={`rounded-2xl border p-2.5 text-left transition ${
                  audioMode === "NATIVE_LIPSYNC"
                    ? "border-violet-400/60 bg-violet-500/15"
                    : "border-white/[0.08] bg-white/[0.03] hover:border-white/[0.15]"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-white">
                    <Film className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                    <span className="truncate">Flow Lip-Sync</span>
                  </span>
                  {audioMode === "NATIVE_LIPSYNC" && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                  )}
                </div>
                <p className="mt-1 text-[10px] leading-snug text-zinc-400">
                  Characters speak directly inside each 6–8s Google Flow clip
                </p>
              </button>
            </div>
          </div>

          {/* Est 6-scene Reel preview */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] text-zinc-300">
            <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="truncate">Est. 6-scene (~45s) Reel:</span>
            </span>
            <strong className="shrink-0 whitespace-nowrap text-white">
              ~{((activeModelObj?.creditsPerScene || 500) * 6).toLocaleString()} cr
              {audioMode === "ELEVENLABS_VO" ? " + VO" : ""}
            </strong>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/[0.08] bg-[#080A12] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 whitespace-nowrap rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="studio-gold-glow inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-4 py-2 text-xs font-extrabold text-zinc-950 transition hover:brightness-105 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Save Flow Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
}
