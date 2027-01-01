"use client";

import { useEffect, useRef, useState } from "react";
import {
  adminCreditsApi,
  authApi,
  type AdminElevenLabsConfigDto,
  type ElevenLabsVoiceConfigDto,
  type ElevenLabsVoiceDto,
  type UserElevenLabsConfigDto,
} from "@/lib/api";
import {
  X,
  AudioLines,
  Play,
  Square,
  RefreshCw,
  Loader2,
  CheckCircle2,
  HelpCircle,
  ExternalLink,
  RotateCcw,
  KeyRound,
  Search,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Volume2,
  Zap,
} from "lucide-react";

const MODEL_OPTIONS = [
  {
    id: "eleven_v4",
    label: "Eleven v4 (Recommended)",
    desc: "Flagship Hindi & High Energy • 1x credits",
  },
  {
    id: "eleven_v4_turbo",
    label: "Eleven v4 Turbo (0.5x)",
    desc: "Low-latency v4 • HALF credits per Reel",
  },
  {
    id: "eleven_multilingual_v2",
    label: "Multilingual v2 (Classic)",
    desc: "Legacy Hindi / Hinglish • 1x credits",
  },
  {
    id: "eleven_flash_v2_5",
    label: "Flash v2.5 (Fast • 0.5x)",
    desc: "2x faster • HALF credits per Reel",
  },
  {
    id: "eleven_turbo_v2_5",
    label: "Turbo v2.5 (0.5x)",
    desc: "Smooth speed • HALF credits per Reel",
  },
  {
    id: "eleven_v3",
    label: "Eleven v3 (Expressive)",
    desc: "Audio tags supported • 1x credits",
  },
] as const;

const ENERGY_OPTIONS = [
  {
    id: "HIGH_ENERGY",
    label: "High Energy",
    desc: "Punchy viral Reels ([excited] on v4)",
  },
  {
    id: "BALANCED",
    label: "Balanced",
    desc: "Natural, clear everyday voice",
  },
  {
    id: "CALM",
    label: "Calm / Story",
    desc: "Composed pacing ([calm] on v4)",
  },
  {
    id: "CUSTOM",
    label: "Custom",
    desc: "No auto-tag • manual script control",
  },
] as const;

const FORMAT_OPTIONS = [
  { id: "mp3_44100_192", label: "MP3 44.1 kHz • 192 kbps (Studio HD)" },
  { id: "mp3_44100_128", label: "MP3 44.1 kHz • 128 kbps (Standard)" },
  { id: "mp3_44100_96", label: "MP3 44.1 kHz • 96 kbps (Compact)" },
  { id: "mp3_22050_32", label: "MP3 22 kHz • 32 kbps (Lightweight)" },
] as const;

export function getShortModelLabel(modelId?: string | null): string {
  switch (modelId) {
    case "eleven_v4_turbo":
      return "v4 Turbo (0.5x)";
    case "eleven_multilingual_v2":
      return "Multilingual v2";
    case "eleven_flash_v2_5":
      return "Flash v2.5 (0.5x)";
    case "eleven_turbo_v2_5":
      return "Turbo v2.5 (0.5x)";
    case "eleven_v3":
      return "Eleven v3";
    case "eleven_v4":
    default:
      return "Eleven v4";
  }
}

export function VoiceConfigModal({
  mode = "user",
  studioScope = "MOTION",
  flowEnabled = false,
  targetUserId,
  channelLabel,
  onClose,
  onSaved,
}: {
  mode?: "user" | "admin";
  studioScope?: "MOTION" | "FLOW";
  flowEnabled?: boolean;
  targetUserId?: string;
  channelLabel?: string;
  onClose: () => void;
  onSaved?: (
    effective: ElevenLabsVoiceConfigDto,
    voices: ElevenLabsVoiceDto[],
    flowEffective?: ElevenLabsVoiceConfigDto
  ) => void;
}) {
  const isAdminMode = mode === "admin";
  const [activeScope, setActiveScope] = useState<"MOTION" | "FLOW">(studioScope);
  const [applyToBoth, setApplyToBoth] = useState(false);
  const [motionEffectiveCfg, setMotionEffectiveCfg] = useState<ElevenLabsVoiceConfigDto | null>(null);
  const [flowEffectiveCfg, setFlowEffectiveCfg] = useState<ElevenLabsVoiceConfigDto | null>(null);
  const [hasFlowUserOverride, setHasFlowUserOverride] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshingVoices, setRefreshingVoices] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [voices, setVoices] = useState<ElevenLabsVoiceDto[]>([]);
  const [workerOnline, setWorkerOnline] = useState(false);
  const [hasUserOverride, setHasUserOverride] = useState(false);
  const [hasCustomApiKey, setHasCustomApiKey] = useState(false);
  const [apiKeyHint, setApiKeyHint] = useState("");

  // Form fields
  const [voiceId, setVoiceId] = useState("FZkK3TvQ0pjyDmT8fzIW");
  const [modelId, setModelId] = useState("eleven_v4");
  const [stability, setStability] = useState(0.5);
  const [similarityBoost, setSimilarityBoost] = useState(0.85);
  const [style, setStyle] = useState(0.3);
  const [useSpeakerBoost, setUseSpeakerBoost] = useState(true);
  const [outputFormat, setOutputFormat] = useState("mp3_44100_192");
  const [voiceEnergy, setVoiceEnergy] = useState("HIGH_ENERGY");

  // Admin API key rotation
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [clearCustomKey, setClearCustomKey] = useState(false);

  // UI helpers
  const [voiceSearch, setVoiceSearch] = useState("");
  const [showVoiceGuide, setShowVoiceGuide] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const isV4Family = modelId.startsWith("eleven_v4") || modelId === "eleven_v3";

  function applyConfig(cfg: ElevenLabsVoiceConfigDto) {
    setVoiceId(cfg.voiceId || "FZkK3TvQ0pjyDmT8fzIW");
    setModelId(cfg.modelId || "eleven_v4");
    setStability(typeof cfg.stability === "number" ? cfg.stability : 0.5);
    setSimilarityBoost(
      typeof cfg.similarityBoost === "number" ? cfg.similarityBoost : 0.85
    );
    setStyle(typeof cfg.style === "number" ? cfg.style : 0.3);
    setUseSpeakerBoost(cfg.useSpeakerBoost !== false);
    setOutputFormat(cfg.outputFormat || "mp3_44100_192");
    setVoiceEnergy(cfg.voiceEnergy || "HIGH_ENERGY");
  }

  async function loadConfig() {
    setLoading(true);
    setError(null);
    try {
      if (isAdminMode) {
        const res: AdminElevenLabsConfigDto =
          await adminCreditsApi.getElevenLabsConfig();
        applyConfig(res.studioDefault);
        setVoices(res.voices || []);
        setWorkerOnline(Boolean(res.workerOnline));
        setHasCustomApiKey(Boolean(res.hasCustomApiKey));
        setApiKeyHint(res.apiKeyHint || "");
      } else {
        const res: UserElevenLabsConfigDto =
          await authApi.getElevenLabsConfig(targetUserId);
        const motionCfg = res.effective;
        const flowCfg = res.flowEffective || res.effective;
        setMotionEffectiveCfg(motionCfg);
        setFlowEffectiveCfg(flowCfg);
        applyConfig(activeScope === "FLOW" ? flowCfg : motionCfg);
        setVoices(res.voices || []);
        setWorkerOnline(Boolean(res.workerOnline));
        setHasUserOverride(Boolean(res.hasUserOverride));
        setHasFlowUserOverride(Boolean(res.hasFlowUserOverride));
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not load ElevenLabs configuration"
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSwitchScope(nextScope: "MOTION" | "FLOW") {
    if (nextScope === activeScope) return;
    setActiveScope(nextScope);
    setApplyToBoth(false);
    setNotice(null);
    setError(null);
    if (nextScope === "FLOW" && flowEffectiveCfg) {
      applyConfig(flowEffectiveCfg);
    } else if (nextScope === "MOTION" && motionEffectiveCfg) {
      applyConfig(motionEffectiveCfg);
    }
  }

  useEffect(() => {
    loadConfig();
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdminMode, targetUserId]);

  function stopPreview() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingVoiceId(null);
  }

  function togglePreview(v: ElevenLabsVoiceDto) {
    if (!v.previewUrl) return;
    if (playingVoiceId === v.voiceId) {
      stopPreview();
      return;
    }
    stopPreview();
    const audio = new Audio(v.previewUrl);
    audioRef.current = audio;
    setPlayingVoiceId(v.voiceId);
    audio.onended = () => setPlayingVoiceId(null);
    audio.onerror = () => setPlayingVoiceId(null);
    audio.play().catch(() => setPlayingVoiceId(null));
  }

  async function handleRefreshVoices() {
    setRefreshingVoices(true);
    setError(null);
    try {
      const res = await authApi.refreshElevenLabsVoices();
      setVoices(res.voices || []);
      setWorkerOnline(Boolean(res.workerOnline));
      setNotice(
        (res.voices || []).length > 0
          ? `Synced ${res.voices.length} ElevenLabs voice(s)!`
          : "No voices returned — check worker connection or ElevenLabs key."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh voices");
    } finally {
      setRefreshingVoices(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedVoice = voiceId.trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(trimmedVoice)) {
      setError(
        "Voice ID must be 8–64 letters/numbers (e.g. FZkK3TvQ0pjyDmT8fzIW). See the guide below to copy it from ElevenLabs."
      );
      setShowVoiceGuide(true);
      return;
    }

    setSaving(true);
    try {
      if (isAdminMode) {
        const updated = await adminCreditsApi.updateElevenLabsConfig({
          voiceId: trimmedVoice,
          modelId,
          stability,
          similarityBoost,
          style,
          useSpeakerBoost,
          outputFormat,
          voiceEnergy,
          apiKey: apiKeyInput.trim() || undefined,
          clearCustomApiKey: clearCustomKey || undefined,
        });
        applyConfig(updated.studioDefault);
        setVoices(updated.voices || []);
        setHasCustomApiKey(Boolean(updated.hasCustomApiKey));
        setApiKeyHint(updated.apiKeyHint || "");
        setApiKeyInput("");
        setClearCustomKey(false);
        setNotice(
          updated.syncedToWorker
            ? "Saved Studio Default ElevenLabs config & synced API key live to worker!"
            : "Saved Studio Default ElevenLabs config! Next video uses it immediately."
        );
        onSaved?.(updated.studioDefault, updated.voices || []);
      } else {
        const updated = await authApi.updateElevenLabsConfig(
          {
            voiceId: trimmedVoice,
            modelId,
            stability,
            similarityBoost,
            style,
            useSpeakerBoost,
            outputFormat,
            voiceEnergy,
            scope: applyToBoth ? "BOTH" : activeScope,
            applyToBoth,
          },
          targetUserId
        );
        const motionCfg = updated.effective;
        const flowCfg = updated.flowEffective || updated.effective;
        setMotionEffectiveCfg(motionCfg);
        setFlowEffectiveCfg(flowCfg);
        applyConfig(activeScope === "FLOW" ? flowCfg : motionCfg);
        setHasUserOverride(Boolean(updated.hasUserOverride));
        setHasFlowUserOverride(Boolean(updated.hasFlowUserOverride));
        setVoices(updated.voices || []);
        setNotice(
          applyToBoth
            ? "Saved! Applied this voice to BOTH Motion Studio & Google Flow Studio."
            : activeScope === "FLOW"
            ? "Saved your separate Google Flow Studio voice! Motion Studio voice was kept unchanged."
            : "Saved your Motion Studio voice! Google Flow Studio voice was kept separate."
        );
        onSaved?.(motionCfg, updated.voices || [], flowCfg);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save ElevenLabs config"
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleResetToDefault() {
    if (isAdminMode) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await authApi.updateElevenLabsConfig(
        {
          resetToDefault: true,
          scope: activeScope,
        },
        targetUserId
      );
      const motionCfg = updated.effective;
      const flowCfg = updated.flowEffective || updated.effective;
      setMotionEffectiveCfg(motionCfg);
      setFlowEffectiveCfg(flowCfg);
      applyConfig(activeScope === "FLOW" ? flowCfg : motionCfg);
      setHasUserOverride(Boolean(updated.hasUserOverride));
      setHasFlowUserOverride(Boolean(updated.hasFlowUserOverride));
      setNotice(
        activeScope === "FLOW"
          ? "Reset Google Flow voice override (now inherits Motion Studio / Studio default)."
          : "Reset Motion Studio voice back to Studio Default."
      );
      onSaved?.(motionCfg, updated.voices || [], flowCfg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset config");
    } finally {
      setSaving(false);
    }
  }

  const matchedVoice = voices.find((v) => v.voiceId === voiceId.trim()) || null;
  const filteredVoices = voices.filter((v) => {
    const q = voiceSearch.trim().toLowerCase();
    if (!q) return true;
    return `${v.name} ${v.voiceId} ${v.accent} ${v.gender} ${v.category} ${v.description}`
      .toLowerCase()
      .includes(q);
  });

  return (
    <div
      onClick={() => {
        stopPreview();
        onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-3 py-4 backdrop-blur-sm sm:px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800 bg-gradient-to-r from-cyan-950/60 via-zinc-900 to-zinc-950 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/35">
              <AudioLines className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white">
                {isAdminMode
                  ? "Admin ElevenLabs Config & API"
                  : activeScope === "FLOW"
                  ? "Google Flow Narrator Voice"
                  : "Motion Studio Voice & Config"}
              </h2>
              <p className="truncate text-[11px] text-zinc-400">
                {isAdminMode
                  ? "Default studio voice & encrypted API key"
                  : channelLabel
                  ? `Channel: ${channelLabel} • Separate Motion & Flow voices`
                  : "Separate ElevenLabs voices for Motion Studio & Google Flow"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopPreview();
              onClose();
            }}
            className="rounded-xl border border-zinc-800 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        {loading ? (
          <div className="flex items-center justify-center py-12 text-xs text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-400" />
            Loading ElevenLabs config...
          </div>
        ) : (
          <form
            onSubmit={handleSave}
            className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5"
          >
            {error && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {error}
              </div>
            )}
            {notice && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            {/* Separate Studio Scope Switcher (Motion vs Google Flow — Mobile-Safe!) */}
            {!isAdminMode && flowEnabled && (
              <div className="space-y-1.5 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchScope("MOTION")}
                    className={`min-w-0 truncate whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-bold transition ${
                      activeScope === "MOTION"
                        ? "bg-violet-600 text-white"
                        : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                    }`}
                  >
                    Motion Voice
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchScope("FLOW")}
                    className={`min-w-0 truncate whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-bold transition ${
                      activeScope === "FLOW"
                        ? "bg-amber-400 text-zinc-950"
                        : "text-zinc-400 hover:bg-white/[0.05] hover:text-amber-200"
                    }`}
                  >
                    Flow Voice{hasFlowUserOverride ? " • Custom" : ""}
                  </button>
                </div>
                <p className="px-1 text-[10px] text-zinc-400">
                  {activeScope === "FLOW"
                    ? hasFlowUserOverride
                      ? "Editing Google Flow's dedicated voice (separate from Motion Studio)."
                      : "Google Flow currently inherits your Motion voice — save here to give Flow its own voice (e.g., Female Storyteller)."
                    : "Editing Motion Studio's voice (separate from Google Flow)."}
                </p>
              </div>
            )}

            {/* 1. Voice ID Input + Active Voice Indicator */}
            <div className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="whitespace-nowrap text-xs font-bold text-white">
                  ElevenLabs Voice ID *
                </label>
                <button
                  type="button"
                  onClick={() => setShowVoiceGuide((v) => !v)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
                >
                  <HelpCircle className="h-3 w-3 shrink-0" />
                  <span>{showVoiceGuide ? "Hide Guide" : "How to get ID?"}</span>
                </button>
              </div>

              <div className="relative">
                <input
                  type="text"
                  required
                  value={voiceId}
                  onChange={(e) => setVoiceId(e.target.value)}
                  placeholder="e.g. FZkK3TvQ0pjyDmT8fzIW"
                  className="w-full rounded-xl border border-zinc-700/90 bg-zinc-950 px-3 py-2.5 font-mono text-xs text-white placeholder-zinc-500 focus:border-cyan-500 focus:outline-none"
                />
                {matchedVoice && (
                  <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <Volume2 className="h-3 w-3" />
                    <span>
                      Matched: {matchedVoice.name}
                      {matchedVoice.accent ? ` (${matchedVoice.accent})` : ""}
                    </span>
                  </span>
                )}
              </div>

              {/* Step-by-Step Guide: How to get Voice ID from ElevenLabs */}
              {showVoiceGuide && (
                <div className="mt-2 space-y-2 rounded-xl border border-cyan-500/30 bg-cyan-950/25 p-3 text-[11px] leading-relaxed text-zinc-200">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-cyan-200">
                      How to get any Voice ID from ElevenLabs (30 sec)
                    </span>
                    <a
                      href="https://elevenlabs.io/app/voice-library"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-cyan-500/20 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/30"
                    >
                      <span>Open Voice Library</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                  <ol className="list-decimal space-y-1 pl-4 text-[11px] text-zinc-300">
                    <li>
                      Open{" "}
                      <a
                        href="https://elevenlabs.io/app/voice-library"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-cyan-300 underline"
                      >
                        elevenlabs.io/app/voice-library
                      </a>{" "}
                      (free sign-in works).
                    </li>
                    <li>
                      Filter by <strong>Language → Hindi</strong> (or Indian
                      English, Male/Female) and click <strong>▶</strong> to
                      preview voices.
                    </li>
                    <li>
                      Click the voice you like → click{" "}
                      <strong>&ldquo;Add to My Voices&rdquo;</strong> or open{" "}
                      <strong>My Voices</strong> → tap the{" "}
                      <strong>ID / Copy Voice ID</strong> button (looks like{" "}
                      <code className="rounded bg-zinc-900 px-1 py-0.5 font-mono text-[10px] text-cyan-200">
                        FZkK3TvQ0pjyDmT8fzIW
                      </code>
                      ).
                    </li>
                    <li>
                      Paste that Voice ID in the box above and tap{" "}
                      <strong>Save Config</strong> — your very next Reel uses it
                      automatically!
                    </li>
                  </ol>
                  <p className="text-[10px] text-zinc-400">
                    Tip: You can also pick from the ready-to-use voices listed
                    right below without leaving Rivaansh Studio!
                  </p>
                </div>
              )}
            </div>

            {/* 2. Live ElevenLabs Voice Picker (with Preview Audio!) */}
            <div className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="whitespace-nowrap text-xs font-bold text-white">
                  Available Voices ({voices.length})
                </span>
                <button
                  type="button"
                  disabled={refreshingVoices || !workerOnline}
                  onClick={handleRefreshVoices}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[10px] font-semibold text-zinc-300 hover:bg-zinc-800 disabled:opacity-45"
                >
                  <RefreshCw
                    className={`h-3 w-3 shrink-0 ${refreshingVoices ? "animate-spin" : ""}`}
                  />
                  <span>Sync</span>
                </button>
              </div>

              {voices.length > 0 ? (
                <>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={voiceSearch}
                      onChange={(e) => setVoiceSearch(e.target.value)}
                      placeholder="Search voice, Hindi, male/female..."
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-[11px] text-white placeholder-zinc-500 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                    {filteredVoices.slice(0, 40).map((v) => {
                      const selected = voiceId.trim() === v.voiceId;
                      const isPlaying = playingVoiceId === v.voiceId;
                      return (
                        <div
                          key={v.voiceId}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 transition ${
                            selected
                              ? "border-cyan-500/60 bg-cyan-500/15"
                              : "border-zinc-800/90 bg-zinc-950/70 hover:border-zinc-700"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setVoiceId(v.voiceId)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-white">
                                {v.name}
                              </span>
                              {v.category && (
                                <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] uppercase text-zinc-400">
                                  {v.category}
                                </span>
                              )}
                              {v.accent && (
                                <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[9px] text-indigo-300">
                                  {v.accent}
                                </span>
                              )}
                              {v.gender && (
                                <span className="text-[9px] capitalize text-zinc-500">
                                  {v.gender}
                                </span>
                              )}
                            </div>
                            <div className="truncate font-mono text-[10px] text-zinc-500">
                              {v.voiceId}
                            </div>
                          </button>
                          {v.previewUrl && (
                            <button
                              type="button"
                              onClick={() => togglePreview(v)}
                              title={isPlaying ? "Stop preview" : "Play voice preview"}
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition ${
                                isPlaying
                                  ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-300"
                                  : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-cyan-500/50 hover:text-cyan-200"
                              }`}
                            >
                              {isPlaying ? (
                                <Square className="h-3 w-3 fill-current" />
                              ) : (
                                <Play className="h-3 w-3 fill-current" />
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {filteredVoices.length === 0 && (
                      <div className="py-3 text-center text-[11px] text-zinc-500">
                        No voice matched &ldquo;{voiceSearch}&rdquo;. You can still paste any ElevenLabs Voice ID above!
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-[11px] text-zinc-400">
                  {workerOnline
                    ? "Tap 'Sync Voices' to load voices from ElevenLabs, or paste any Voice ID directly above."
                    : "PC worker is offline — you can still paste any Voice ID directly above and save."}
                </p>
              )}
            </div>

            {/* 3. Model Selection */}
            <div className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3.5">
              <label className="block text-xs font-bold text-white">
                ElevenLabs Model
              </label>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {MODEL_OPTIONS.map((opt) => {
                  const active = modelId === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setModelId(opt.id)}
                      className={`rounded-xl border px-3 py-2 text-left transition ${
                        active
                          ? "border-cyan-500/70 bg-cyan-500/15"
                          : "border-zinc-800 bg-zinc-950/70 hover:border-zinc-700"
                      }`}
                    >
                      <div className="text-[11px] font-bold text-white">
                        {opt.label}
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-400">
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3b. Voice Energy / Delivery Preset */}
            <div className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex min-w-0 items-center gap-1.5 text-xs font-bold text-white">
                  <Zap className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">Voice Energy &amp; Delivery</span>
                </label>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                  {ENERGY_OPTIONS.find((o) => o.id === voiceEnergy)?.label || "High Energy"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {ENERGY_OPTIONS.map((opt) => {
                  const active = voiceEnergy === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setVoiceEnergy(opt.id)}
                      className={`rounded-xl border px-2.5 py-2 text-left transition ${
                        active
                          ? "border-amber-500/70 bg-amber-500/15"
                          : "border-zinc-800 bg-zinc-950/70 hover:border-zinc-700"
                      }`}
                    >
                      <div className="truncate text-[11px] font-bold text-white">
                        {opt.label}
                      </div>
                      <div className="mt-0.5 text-[10px] leading-snug text-zinc-400">
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Collapsible Advanced ElevenLabs Voice Settings */}
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-bold text-zinc-200 hover:text-white"
              >
                <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                  <span className="truncate">Voice Tuning &amp; Quality</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5">
                  <span className="whitespace-nowrap rounded-md bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                    {isV4Family
                      ? `${Math.round(stability * 100)}% / ${Math.round(similarityBoost * 100)}%`
                      : `${Math.round(stability * 100)}% / ${Math.round(similarityBoost * 100)}% / ${Math.round(style * 100)}%`}
                  </span>
                  {showAdvanced ? (
                    <ChevronUp className="h-4 w-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-zinc-400" />
                  )}
                </span>
              </button>

              {showAdvanced && (
                <div className="space-y-3 border-t border-zinc-800/80 px-3.5 py-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                      <span className="min-w-0 flex-1 font-medium text-zinc-300">
                        Stability (50% balanced expressive)
                      </span>
                      <span className="shrink-0 whitespace-nowrap font-mono font-bold text-cyan-300">
                        {Math.round(stability * 100)}% ({stability.toFixed(2)})
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={stability}
                      onChange={(e) => setStability(Number(e.target.value))}
                      className="w-full accent-cyan-500"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                      <span className="min-w-0 flex-1 font-medium text-zinc-300">
                        Similarity Boost (85% crisp speaker lock)
                      </span>
                      <span className="shrink-0 whitespace-nowrap font-mono font-bold text-cyan-300">
                        {Math.round(similarityBoost * 100)}% ({similarityBoost.toFixed(2)})
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={similarityBoost}
                      onChange={(e) =>
                        setSimilarityBoost(Number(e.target.value))
                      }
                      className="w-full accent-cyan-500"
                    />
                  </div>

                  {isV4Family ? (
                    <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 px-2.5 py-2 text-[10px] leading-relaxed text-cyan-200/90">
                      Eleven v4 uses <strong>Stability</strong>,{" "}
                      <strong>Similarity</strong>, and{" "}
                      <strong>Voice Energy</strong> above — legacy Style &amp;
                      Speaker Boost are managed automatically.
                    </div>
                  ) : (
                    <>
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                          <span className="min-w-0 flex-1 font-medium text-zinc-300">
                            Style Exaggeration (legacy v2/v2.5)
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-mono font-bold text-cyan-300">
                            {Math.round(style * 100)}% ({style.toFixed(2)})
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={style}
                          onChange={(e) => setStyle(Number(e.target.value))}
                          className="w-full accent-cyan-500"
                        />
                      </div>

                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                        <input
                          type="checkbox"
                          checked={useSpeakerBoost}
                          onChange={(e) => setUseSpeakerBoost(e.target.checked)}
                          className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 accent-cyan-500"
                        />
                        <span>Speaker Boost (legacy v2/v2.5)</span>
                      </label>
                    </>
                  )}

                  <div className="flex flex-col gap-1.5 pt-1 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-[11px] font-medium text-zinc-400">
                      Audio Format
                    </span>
                    <select
                      value={outputFormat}
                      onChange={(e) => setOutputFormat(e.target.value)}
                      className="w-full max-w-full rounded-xl border border-white/[0.1] bg-[#080A12] px-2.5 py-1.5 text-[11px] text-white focus:border-amber-300/60 focus:outline-none sm:w-auto"
                    >
                      {FORMAT_OPTIONS.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* 5. Admin-Only Encrypted API Key Rotation */}
            {isAdminMode && (
              <div className="space-y-2.5 rounded-2xl border border-amber-500/30 bg-amber-950/15 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-bold text-amber-200">
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">ElevenLabs API Key (Admin)</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-black/50 px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                    {hasCustomApiKey
                      ? `Custom: ${apiKeyHint || "Saved"}`
                      : "Worker Env Key"}
                  </span>
                </div>
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(e) => {
                    setApiKeyInput(e.target.value);
                    if (e.target.value.trim()) setClearCustomKey(false);
                  }}
                  placeholder="Paste new ElevenLabs API key (sk_...) to switch accounts"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white placeholder-zinc-500 focus:border-amber-500 focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
                  <span>
                    Stored AES-256-GCM encrypted • Get key at{" "}
                    <a
                      href="https://elevenlabs.io/app/settings/api-keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-amber-300 underline"
                    >
                      elevenlabs.io/app/settings/api-keys
                    </a>
                  </span>
                  {hasCustomApiKey && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-rose-300">
                      <input
                        type="checkbox"
                        checked={clearCustomKey}
                        onChange={(e) => {
                          setClearCustomKey(e.target.checked);
                          if (e.target.checked) setApiKeyInput("");
                        }}
                        className="accent-rose-500"
                      />
                      <span>Revert to Worker Env Key</span>
                    </label>
                  )}
                </div>
              </div>
            )}

            {/* Optional Sync Both Studios Checkbox */}
            {!isAdminMode && flowEnabled && (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-[11px] text-zinc-300 transition hover:border-zinc-700">
                <input
                  type="checkbox"
                  checked={applyToBoth}
                  onChange={(e) => setApplyToBoth(e.target.checked)}
                  className="h-3.5 w-3.5 shrink-0 accent-fuchsia-500"
                />
                <span className="min-w-0 flex-1">
                  Also apply this same voice to{" "}
                  <strong className="text-white">
                    {activeScope === "FLOW" ? "Motion Studio" : "Google Flow Studio"}
                  </strong>
                </span>
              </label>
            )}

            {/* Footer Action Buttons */}
            <div className="flex items-center justify-between gap-2 pt-1">
              {!isAdminMode &&
              (activeScope === "FLOW" ? hasFlowUserOverride : hasUserOverride) ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleResetToDefault}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-zinc-800 hover:text-white disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                  <span>{activeScope === "FLOW" ? "Reset Flow" : "Reset"}</span>
                </button>
              ) : (
                <span className="min-w-0 truncate text-[10px] text-zinc-500">
                  {activeScope === "FLOW"
                    ? "Applies to Google Flow chats"
                    : "Applies to Motion Studio chats"}
                </span>
              )}

              <button
                type="submit"
                disabled={saving}
                className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:brightness-110 disabled:opacity-50 ${
                  activeScope === "FLOW" && !isAdminMode
                    ? "bg-gradient-to-r from-fuchsia-600 to-indigo-600 shadow-fuchsia-950/40"
                    : "bg-gradient-to-r from-cyan-600 to-indigo-600 shadow-cyan-950/40"
                }`}
              >
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {isAdminMode
                        ? "Save Studio Config"
                        : applyToBoth
                        ? "Save to Both"
                        : activeScope === "FLOW"
                        ? "Save Flow Voice"
                        : "Save Motion Voice"}
                    </span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
