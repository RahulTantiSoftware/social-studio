"use client";

import { useEffect, useMemo, useState } from "react";
import {
  templatesApi,
  type CompiledTemplateResultDto,
  type ProductionTemplateDto,
  type TemplateCatalogDto,
} from "@/lib/api";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Eye,
  Film,
  Globe,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Lock,
  Monitor,
  Play,
  Power,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  Wand2,
  X,
  Zap,
} from "lucide-react";

const ICON_MAP: Record<string, typeof Sparkles> = {
  Smartphone,
  Monitor,
  Layers,
  Link2,
  Globe,
  TrendingUp,
  Wand2,
  Sparkles,
  ImagePlus,
  Film,
  Play,
  Users,
  RotateCcw,
  SlidersHorizontal,
};

function resolvePreviewSrc(tpl: ProductionTemplateDto): string {
  if (tpl.previewImageUrl && tpl.previewImageUrl.trim()) {
    return tpl.previewImageUrl.trim();
  }
  return `/template-previews/${tpl.slug}.jpg`;
}

export function TemplateGallerySheet({
  open,
  studioScope,
  flowEnabled = true,
  isAnalyzeTab = false,
  targetUserId,
  activeStorySlug,
  flowDownloadQuality = "720P",
  onChangeFlowDownloadQuality,
  onSwitchStudioScope,
  onUpgradeFlow,
  onInsertCompiled,
  onClose,
}: {
  open: boolean;
  studioScope: "MOTION" | "FLOW";
  flowEnabled?: boolean;
  isAnalyzeTab?: boolean;
  targetUserId?: string;
  activeStorySlug?: string | null;
  flowDownloadQuality?: "720P" | "1080P";
  onChangeFlowDownloadQuality?: (next: "720P" | "1080P") => Promise<void> | void;
  onSwitchStudioScope?: (nextScope: "MOTION" | "FLOW") => void;
  onUpgradeFlow?: () => void;
  onInsertCompiled: (
    compiled: CompiledTemplateResultDto,
    selectedScope: "MOTION" | "FLOW"
  ) => void;
  onClose: () => void;
}) {
  const [viewScope, setViewScope] = useState<"MOTION" | "FLOW">(studioScope);
  const [catalogByScope, setCatalogByScope] = useState<
    Partial<Record<"MOTION" | "FLOW", TemplateCatalogDto>>
  >({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>("ALL");
  const [selectedTpl, setSelectedTpl] = useState<ProductionTemplateDto | null>(null);
  const [zoomTpl, setZoomTpl] = useState<ProductionTemplateDto | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [compiling, setCompiling] = useState(false);
  const [savingDefaultSlug, setSavingDefaultSlug] = useState<string | null>(null);
  const [togglingPower, setTogglingPower] = useState(false);
  const [togglingQuality, setTogglingQuality] = useState(false);

  const isFlow = viewScope === "FLOW";
  const catalog = catalogByScope[viewScope] || null;
  const motionCatalog = catalogByScope.MOTION || null;
  const flowCatalog = catalogByScope.FLOW || null;

  // Sync active toggle with current chat studio when opening (existing chats stay untouched!)
  useEffect(() => {
    if (!open) return;
    setViewScope(studioScope);
    setSelectedTpl(null);
    setZoomTpl(null);
    setError(null);
    setActiveCategory(isAnalyzeTab && studioScope === "MOTION" ? "ANALYZE" : "ALL");

    let cancelled = false;
    setLoading(true);
    Promise.all([
      templatesApi.list("MOTION", targetUserId),
      templatesApi.list("FLOW", targetUserId),
    ])
      .then(([motionRes, flowRes]) => {
        if (!cancelled) {
          setCatalogByScope({ MOTION: motionRes, FLOW: flowRes });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load studio templates");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, studioScope, targetUserId, isAnalyzeTab]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (zoomTpl) setZoomTpl(null);
        else if (selectedTpl) setSelectedTpl(null);
        else onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, selectedTpl, zoomTpl, onClose]);

  const templates = useMemo(() => {
    const raw = catalog?.templates || [];
    return [...raw].sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return (a.sortOrder ?? 100) - (b.sortOrder ?? 100);
    });
  }, [catalog]);

  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    seen.set("ALL", "All");
    for (const t of catalog?.templates || []) {
      if (!seen.has(t.category)) seen.set(t.category, t.categoryLabel || t.category);
    }
    return Array.from(seen.entries()).map(([key, label]) => ({ key, label }));
  }, [catalog]);

  const filteredTemplates = useMemo(() => {
    if (activeCategory === "ALL") return templates;
    return templates.filter((t) => t.category === activeCategory);
  }, [templates, activeCategory]);

  if (!open) return null;

  const isFlowLockedForUse = isFlow && !flowEnabled;
  const activePowerOn = Boolean(catalog?.templatePowerOn);
  const activeDefaultTpl =
    templates.find((t) => t.isDefault) ||
    templates.find((t) => t.slug === catalog?.defaultTemplateSlug) ||
    null;

  function handleSwitchViewScope(nextScope: "MOTION" | "FLOW") {
    if (nextScope === viewScope) return;
    setViewScope(nextScope);
    setSelectedTpl(null);
    setZoomTpl(null);
    setError(null);
    setActiveCategory("ALL");
  }

  function openBlueprintForm(tpl: ProductionTemplateDto) {
    if (isFlowLockedForUse) {
      onClose();
      onUpgradeFlow?.();
      return;
    }
    const defaults: Record<string, string> = {};
    for (const f of tpl.fields || []) {
      if (f.key === "downloadQuality" && isFlow) {
        defaults[f.key] =
          flowDownloadQuality === "1080P"
            ? "1080p HD Upscaled (Takes extra ~30–60s/clip)"
            : "720p Original (Fast — Instant Download)";
      } else if (f.key === "storySlug" && activeStorySlug) {
        defaults[f.key] = activeStorySlug;
      } else {
        defaults[f.key] = f.defaultValue || (f.options && f.options[0]) || "";
      }
    }
    setFieldValues(defaults);
    setSelectedTpl(tpl);
    setError(null);
  }

  async function handleSetDefault(tpl: ProductionTemplateDto, e?: React.MouseEvent) {
    e?.stopPropagation();
    if (savingDefaultSlug) return;
    if (isFlowLockedForUse) {
      onClose();
      onUpgradeFlow?.();
      return;
    }
    setSavingDefaultSlug(tpl.slug);
    setError(null);
    try {
      const updated = await templatesApi.setDefault(viewScope, tpl.slug, targetUserId);
      setCatalogByScope((prev) => ({ ...prev, [viewScope]: updated }));
      if (selectedTpl && selectedTpl.slug === tpl.slug) {
        setSelectedTpl({ ...selectedTpl, isDefault: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save default template");
    } finally {
      setSavingDefaultSlug(null);
    }
  }

  async function handleTogglePower() {
    if (togglingPower) return;
    if (isFlowLockedForUse) {
      onClose();
      onUpgradeFlow?.();
      return;
    }
    const nextEnabled = !activePowerOn;
    setTogglingPower(true);
    setError(null);
    try {
      const updated = await templatesApi.setPower(viewScope, nextEnabled, targetUserId);
      setCatalogByScope((prev) => ({ ...prev, [viewScope]: updated }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update template power switch");
    } finally {
      setTogglingPower(false);
    }
  }

  async function handleQuickQualitySwitch(next: "720P" | "1080P") {
    if (!onChangeFlowDownloadQuality || togglingQuality || next === flowDownloadQuality) return;
    setTogglingQuality(true);
    try {
      await onChangeFlowDownloadQuality(next);
      setCatalogByScope((prev) => ({
        ...prev,
        FLOW: prev.FLOW ? { ...prev.FLOW, flowDownloadQuality: next } : prev.FLOW,
      }));
    } finally {
      setTogglingQuality(false);
    }
  }

  async function handleCompileAndInsert(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTpl || compiling) return;
    for (const f of selectedTpl.fields || []) {
      if (f.required && !(fieldValues[f.key] || "").trim()) {
        setError(`Please fill "${f.label}" before inserting.`);
        return;
      }
    }
    setCompiling(true);
    setError(null);
    try {
      let qualityOverride: "720P" | "1080P" | undefined;
      if (isFlow) {
        const rawDq = fieldValues.downloadQuality;
        if (rawDq) {
          qualityOverride = rawDq.toUpperCase().includes("1080") ? "1080P" : "720P";
        } else {
          qualityOverride = flowDownloadQuality;
        }
      }
      const compiled = await templatesApi.compile(selectedTpl.slug, {
        inputs: fieldValues,
        downloadQuality: qualityOverride,
        activeStorySlug: activeStorySlug || null,
        userId: targetUserId,
      });
      if (
        isFlow &&
        qualityOverride &&
        qualityOverride !== flowDownloadQuality &&
        onChangeFlowDownloadQuality
      ) {
        await onChangeFlowDownloadQuality(qualityOverride);
      }
      if (viewScope !== studioScope && onSwitchStudioScope) {
        onSwitchStudioScope(viewScope);
      }
      onInsertCompiled(compiled, viewScope);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to compile blueprint");
    } finally {
      setCompiling(false);
    }
  }

  const accentBadgeCls = isFlow
    ? "border-amber-400/40 bg-amber-400/15 text-amber-200"
    : "border-indigo-400/40 bg-indigo-500/15 text-indigo-200";

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-2 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {selectedTpl ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedTpl(null);
                  setError(null);
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-white"
                title="Back to templates"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : (
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${accentBadgeCls}`}
              >
                {isFlow ? <Crown className="h-4 w-4" /> : <Film className="h-4 w-4" />}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-bold text-white">
                  {selectedTpl
                    ? selectedTpl.title
                    : isFlow
                    ? "Google Flow Templates (Preview Gallery)"
                    : "Motion Studio Templates (Preview Gallery)"}
                </h3>
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {selectedTpl
                  ? "Preview exact visual output below & fill 2–3 quick fields"
                  : "Alag-alag Motion & Flow templates • Every card shows a visual video preview"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-white/[0.08] bg-white/[0.04] p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2 Dedicated Studio Template Toggles (Top/Left = Motion Studio, Bottom/Right = Google Flow) */}
        <div className="shrink-0 border-b border-white/[0.08] bg-[#090B14] px-4 py-2.5">
          <div className="grid grid-cols-2 gap-2">
            {/* Toggle 1: Motion Studio Templates */}
            <button
              type="button"
              onClick={() => handleSwitchViewScope("MOTION")}
              className={`flex min-w-0 items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-left transition ${
                !isFlow
                  ? "border-violet-400/70 bg-gradient-to-r from-violet-600/25 to-indigo-600/20 text-white shadow-sm shadow-violet-950/50"
                  : "border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:border-violet-400/40 hover:text-zinc-100"
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                    !isFlow
                      ? "bg-violet-500 text-white"
                      : "bg-violet-500/15 text-violet-300"
                  }`}
                >
                  <Film className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold">
                    Motion Templates
                  </div>
                  <div className="truncate text-[10px] text-zinc-400">
                    {motionCatalog?.templates?.length ?? 9} blueprints
                  </div>
                </div>
              </div>
              <span
                className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[9px] font-extrabold ${
                  motionCatalog?.templatePowerOn
                    ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40"
                    : "bg-white/[0.06] text-zinc-400"
                }`}
              >
                {motionCatalog?.templatePowerOn ? "ON" : "OFF"}
              </span>
            </button>

            {/* Toggle 2: Google Flow Templates */}
            <button
              type="button"
              onClick={() => handleSwitchViewScope("FLOW")}
              className={`flex min-w-0 items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-left transition ${
                isFlow
                  ? "border-amber-300/75 bg-gradient-to-r from-amber-400/20 to-amber-300/10 text-white shadow-sm shadow-amber-950/50"
                  : "border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:border-amber-300/40 hover:text-zinc-100"
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                    isFlow
                      ? "bg-amber-400 text-zinc-950"
                      : "bg-amber-400/15 text-amber-300"
                  }`}
                >
                  {flowEnabled ? (
                    <Crown className="h-3.5 w-3.5" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold">
                    Google Flow Templates
                  </div>
                  <div className="truncate text-[10px] text-zinc-400">
                    {flowCatalog?.templates?.length ?? 11} blueprints
                  </div>
                </div>
              </div>
              <span
                className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[9px] font-extrabold ${
                  flowCatalog?.templatePowerOn
                    ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40"
                    : "bg-white/[0.06] text-zinc-400"
                }`}
              >
                {flowCatalog?.templatePowerOn ? "ON" : "OFF"}
              </span>
            </button>
          </div>

          {/* Per-Studio Power ON/OFF Bar + Non-Destructive Active Chat Guarantee */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px]">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 font-bold text-white">
                <span className="truncate">
                  {isFlow ? "Google Flow" : "Motion Studio"} Default Power
                </span>
                {activeDefaultTpl && (
                  <span className="hidden truncate rounded-full border border-white/[0.1] bg-black/30 px-2 py-0.5 text-[10px] font-medium text-zinc-300 sm:inline">
                    ★ {activeDefaultTpl.title}
                  </span>
                )}
              </div>
              <p className="truncate text-[10px] text-zinc-400">
                {activePowerOn
                  ? "ON • Your pinned default is ready for 1-tap launch (active chats stay untouched)"
                  : "OFF • Pure free-form chat active (existing chats are never disturbed)"}
              </p>
            </div>
            <button
              type="button"
              disabled={togglingPower}
              onClick={handleTogglePower}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] font-extrabold transition disabled:opacity-50 ${
                activePowerOn
                  ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200 shadow-sm shadow-emerald-950/40 hover:bg-emerald-500/30"
                  : "border-white/[0.14] bg-white/[0.06] text-zinc-300 hover:border-amber-300/45 hover:text-white"
              }`}
            >
              {togglingPower ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Power className="h-3.5 w-3.5" />
              )}
              <span>{activePowerOn ? "Power ON" : "Power OFF"}</span>
            </button>
          </div>
        </div>

        {/* Google Flow Clip Download Quality Strip (ONLY shown on Google Flow Templates!) */}
        {isFlow && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-amber-400/[0.04] px-4 py-2 text-[11px]">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-zinc-300">
              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="truncate">
                Flow Clip Download:{" "}
                <strong className="text-white">
                  {flowDownloadQuality === "1080P"
                    ? "1080p HD (Takes extra ~30–60s/clip)"
                    : "720p Original (Fast instant download)"}
                </strong>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-black/35 p-0.5">
              <button
                type="button"
                disabled={togglingQuality || isFlowLockedForUse}
                onClick={() => handleQuickQualitySwitch("720P")}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold transition disabled:opacity-50 ${
                  flowDownloadQuality === "720P"
                    ? "bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Zap className="h-2.5 w-2.5" />
                720p Fast
              </button>
              <button
                type="button"
                disabled={togglingQuality || isFlowLockedForUse}
                onClick={() => handleQuickQualitySwitch("1080P")}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold transition disabled:opacity-50 ${
                  flowDownloadQuality === "1080P"
                    ? "bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Clock className="h-2.5 w-2.5" />
                1080p HD ⏱
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {error && (
            <div className="mb-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          {isFlowLockedForUse && !selectedTpl && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300/35 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-100">
              <div className="min-w-0 flex-1">
                <strong className="text-amber-200">Google Flow PRO Preview Mode:</strong> Browse all 10 Flow visual previews below — unlock Google Flow PRO to launch them in Flow Chat.
              </div>
              {onUpgradeFlow && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onUpgradeFlow();
                  }}
                  className="shrink-0 whitespace-nowrap rounded-xl bg-amber-400 px-3 py-1.5 text-[11px] font-extrabold text-zinc-950 hover:brightness-105"
                >
                  Unlock Flow PRO
                </button>
              )}
            </div>
          )}

          {loading && !catalog ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
              Loading Motion &amp; Google Flow visual templates...
            </div>
          ) : selectedTpl ? (
            /* Guided Blueprint Form with Visual Preview Banner */
            <form onSubmit={handleCompileAndInsert} className="space-y-3.5">
              {/* Visual Output Preview + QA Advantage Grid */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                <div className="relative overflow-hidden rounded-2xl border border-white/[0.12] bg-black/50 sm:col-span-2">
                  <img
                    src={resolvePreviewSrc(selectedTpl)}
                    alt={`${selectedTpl.title} visual preview`}
                    className="aspect-video h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2.5 pb-2 pt-6">
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-bold text-white ring-1 ring-white/15">
                      <Eye className="h-2.5 w-2.5 text-amber-300" />
                      Visual Style Preview • {selectedTpl.aspectRatio}
                    </span>
                  </div>
                </div>

                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.07] p-3 sm:col-span-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-200">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      Built-In Quality &amp; QA Gates
                    </span>
                    <span className="whitespace-nowrap rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                      {selectedTpl.creditBadge}
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1 text-[11px] text-zinc-300">
                    {(selectedTpl.qaGates || []).slice(0, 3).map((gate, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                        <span className="min-w-0 leading-snug">{gate}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Guided Inputs */}
              <div className="space-y-3">
                {(selectedTpl.fields || []).map((f) => (
                  <label key={f.key} className="block space-y-1">
                    <span className="flex items-center justify-between gap-2 text-[11px] font-semibold text-zinc-200">
                      <span className="truncate">
                        {f.label}
                        {f.required && <span className="ml-0.5 text-amber-400">*</span>}
                      </span>
                    </span>
                    {f.type === "textarea" ? (
                      <textarea
                        rows={3}
                        required={Boolean(f.required)}
                        value={fieldValues[f.key] || ""}
                        onChange={(e) =>
                          setFieldValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        placeholder={f.placeholder || ""}
                        className="w-full rounded-xl border border-white/[0.12] bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-amber-300/60 focus:outline-none"
                      />
                    ) : f.type === "select" && Array.isArray(f.options) && f.options.length > 0 ? (
                      <select
                        value={fieldValues[f.key] || f.options[0]}
                        onChange={(e) =>
                          setFieldValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        className="w-full rounded-xl border border-white/[0.12] bg-[#0F1220] px-3 py-2 text-xs text-white focus:border-amber-300/60 focus:outline-none"
                      >
                        {f.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        required={Boolean(f.required)}
                        value={fieldValues[f.key] || ""}
                        onChange={(e) =>
                          setFieldValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        placeholder={f.placeholder || ""}
                        className="w-full rounded-xl border border-white/[0.12] bg-black/35 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-amber-300/60 focus:outline-none"
                      />
                    )}
                  </label>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
                <button
                  type="button"
                  onClick={(e) => handleSetDefault(selectedTpl, e)}
                  disabled={savingDefaultSlug === selectedTpl.slug}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-[11px] font-semibold transition ${
                    selectedTpl.isDefault
                      ? "border-amber-400/50 bg-amber-400/15 text-amber-200"
                      : "border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:border-amber-300/45 hover:text-amber-100"
                  }`}
                >
                  <Star
                    className={`h-3.5 w-3.5 shrink-0 ${
                      selectedTpl.isDefault ? "fill-amber-400 text-amber-400" : ""
                    }`}
                  />
                  <span>
                    {selectedTpl.isDefault
                      ? `Default for ${isFlow ? "Flow" : "Motion"}`
                      : `Pin as ${isFlow ? "Flow" : "Motion"} Default`}
                  </span>
                </button>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedTpl(null)}
                    className="rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-xs text-zinc-300 hover:text-white"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={compiling}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-extrabold transition disabled:opacity-50 ${
                      isFlow
                        ? "bg-gradient-to-r from-amber-400 to-amber-300 text-zinc-950 hover:brightness-105"
                        : "bg-gradient-to-r from-indigo-500 to-violet-500 text-white hover:brightness-110"
                    }`}
                  >
                    {compiling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {viewScope !== studioScope
                        ? `Open in ${isFlow ? "Flow" : "Motion"} Chat`
                        : "Use Blueprint in Chat"}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          ) : (
            /* Visual Preview Gallery Grid */
            <div className="space-y-3">
              {/* Category Filter Tabs */}
              <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {categories.map((cat) => {
                  const active = activeCategory === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setActiveCategory(cat.key)}
                      className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                        active
                          ? isFlow
                            ? "border-amber-400/60 bg-amber-400/20 text-amber-100"
                            : "border-indigo-400/60 bg-indigo-500/20 text-indigo-100"
                          : "border-white/[0.09] bg-white/[0.03] text-zinc-400 hover:border-white/[0.2] hover:text-zinc-200"
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              {/* Blueprint Cards with Real Visual Preview Images */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {filteredTemplates.map((tpl) => {
                  const Icon = ICON_MAP[tpl.iconName] || Sparkles;
                  const previewUrl = resolvePreviewSrc(tpl);
                  return (
                    <div
                      key={tpl.slug}
                      role="button"
                      tabIndex={0}
                      onClick={() => openBlueprintForm(tpl)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openBlueprintForm(tpl);
                        }
                      }}
                      className={`group flex cursor-pointer flex-col overflow-hidden rounded-2xl border text-left transition ${
                        tpl.isDefault
                          ? isFlow
                            ? "border-amber-400/60 bg-amber-400/[0.08] shadow-md shadow-amber-950/35"
                            : "border-indigo-400/60 bg-indigo-500/[0.09] shadow-md shadow-indigo-950/35"
                          : "border-white/[0.09] bg-white/[0.025] hover:border-white/[0.24] hover:bg-white/[0.05]"
                      }`}
                    >
                      {/* Full-Width 16:9 Visual Video Preview Image */}
                      <div className="relative aspect-video w-full overflow-hidden bg-[#0A0D18]">
                        <img
                          src={previewUrl}
                          alt={`${tpl.title} preview`}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B0E1A] via-black/15 to-black/35" />

                        {/* Top-Left Aspect & Credit Badges */}
                        <div className="absolute left-2 top-2 flex items-center gap-1">
                          <span className="whitespace-nowrap rounded-full bg-black/75 px-2 py-0.5 text-[9.5px] font-bold text-white ring-1 ring-white/15 backdrop-blur-sm">
                            {tpl.aspectRatio}
                          </span>
                          <span className="whitespace-nowrap rounded-full bg-emerald-950/85 px-2 py-0.5 text-[9.5px] font-bold text-emerald-200 ring-1 ring-emerald-400/35 backdrop-blur-sm">
                            {tpl.creditBadge}
                          </span>
                        </div>

                        {/* Top-Right Default Star Pin Button */}
                        <button
                          type="button"
                          onClick={(e) => handleSetDefault(tpl, e)}
                          disabled={savingDefaultSlug === tpl.slug}
                          title={
                            tpl.isDefault
                              ? `Active default for ${isFlow ? "Google Flow" : "Motion Studio"}`
                              : `Pin as default ${isFlow ? "Google Flow" : "Motion Studio"} template`
                          }
                          className={`absolute right-2 top-2 inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9.5px] font-bold backdrop-blur-md transition ${
                            tpl.isDefault
                              ? "border-amber-300/80 bg-amber-400/90 text-zinc-950"
                              : "border-white/20 bg-black/65 text-zinc-200 hover:border-amber-300/70 hover:text-amber-200"
                          }`}
                        >
                          {savingDefaultSlug === tpl.slug ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <Star
                              className={`h-2.5 w-2.5 ${
                                tpl.isDefault ? "fill-zinc-950 text-zinc-950" : ""
                              }`}
                            />
                          )}
                          <span>{tpl.isDefault ? "Default" : "Pin"}</span>
                        </button>

                        {/* Bottom-Right Full-Size Visual Preview Zoom */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setZoomTpl(tpl);
                          }}
                          title="Zoom visual preview"
                          className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/70 px-2 py-0.5 text-[9.5px] font-semibold text-zinc-100 backdrop-blur-md transition hover:border-amber-300/60 hover:text-amber-200"
                        >
                          <Eye className="h-2.5 w-2.5" />
                          <span>Preview</span>
                        </button>

                        {/* Bottom-Left Studio Icon + Title Over Image Edge */}
                        <div className="pointer-events-none absolute bottom-2 left-2.5 flex max-w-[70%] items-center gap-1.5">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border backdrop-blur-md ${accentBadgeCls}`}
                          >
                            <Icon className="h-3 w-3" />
                          </span>
                          <span className="truncate text-xs font-extrabold text-white drop-shadow">
                            {tpl.title}
                          </span>
                        </div>
                      </div>

                      {/* Card Details */}
                      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                        <p className="line-clamp-2 text-[11px] leading-snug text-zinc-400">
                          {tpl.subtitle}
                        </p>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1">
                            {(tpl.badges || []).slice(0, 3).map((b) => (
                              <span
                                key={b}
                                className="whitespace-nowrap rounded-md border border-white/[0.08] bg-black/30 px-1.5 py-0.5 text-[9.5px] font-medium text-zinc-300"
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
                            <span className="truncate">{tpl.estimatedTimeLabel}</span>
                            {tpl.usageCount > 0 && (
                              <span className="shrink-0 whitespace-nowrap text-zinc-400">
                                Used {tpl.usageCount}×
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Full-Size Visual Preview Lightbox */}
      {zoomTpl && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setZoomTpl(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl overflow-hidden rounded-3xl border border-white/15 bg-[#0B0E1A] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-white">{zoomTpl.title}</div>
                <div className="truncate text-[11px] text-zinc-400">
                  {zoomTpl.studioScope === "FLOW" ? "Google Flow" : "Motion Studio"} • {zoomTpl.aspectRatio} • {zoomTpl.creditBadge}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setZoomTpl(null)}
                className="shrink-0 rounded-xl border border-white/10 bg-white/[0.05] p-1.5 text-zinc-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={resolvePreviewSrc(zoomTpl)}
              alt={zoomTpl.title}
              className="aspect-video w-full object-cover"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 p-3.5">
              <p className="min-w-0 flex-1 text-xs text-zinc-300">{zoomTpl.subtitle}</p>
              <button
                type="button"
                onClick={() => {
                  const chosen = zoomTpl;
                  setZoomTpl(null);
                  openBlueprintForm(chosen);
                }}
                className={`shrink-0 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-extrabold ${
                  zoomTpl.studioScope === "FLOW"
                    ? "bg-amber-400 text-zinc-950"
                    : "bg-indigo-500 text-white"
                }`}
              >
                Use This Template
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
