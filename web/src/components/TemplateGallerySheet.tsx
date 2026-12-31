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
  Film,
  Globe,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Monitor,
  Play,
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

export function TemplateGallerySheet({
  open,
  studioScope,
  isAnalyzeTab = false,
  targetUserId,
  activeStorySlug,
  flowDownloadQuality = "720P",
  onChangeFlowDownloadQuality,
  onInsertCompiled,
  onClose,
}: {
  open: boolean;
  studioScope: "MOTION" | "FLOW";
  isAnalyzeTab?: boolean;
  targetUserId?: string;
  activeStorySlug?: string | null;
  flowDownloadQuality?: "720P" | "1080P";
  onChangeFlowDownloadQuality?: (next: "720P" | "1080P") => Promise<void> | void;
  onInsertCompiled: (compiled: CompiledTemplateResultDto) => void;
  onClose: () => void;
}) {
  const isFlow = studioScope === "FLOW";
  const [catalog, setCatalog] = useState<TemplateCatalogDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>("ALL");
  const [selectedTpl, setSelectedTpl] = useState<ProductionTemplateDto | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [compiling, setCompiling] = useState(false);
  const [savingDefaultSlug, setSavingDefaultSlug] = useState<string | null>(null);
  const [togglingQuality, setTogglingQuality] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedTpl(null);
    setError(null);
    setActiveCategory(isAnalyzeTab && !isFlow ? "ANALYZE" : "ALL");
    let cancelled = false;
    setLoading(true);
    templatesApi
      .list(studioScope, targetUserId)
      .then((res) => {
        if (!cancelled) setCatalog(res);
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
  }, [open, studioScope, targetUserId, isAnalyzeTab, isFlow]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (selectedTpl) setSelectedTpl(null);
        else onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, selectedTpl, onClose]);

  const templates = useMemo(() => {
    const raw = catalog?.templates || [];
    // Pin user's Default Template cleanly to the top so 1-tap access is always instant
    return [...raw].sort((a, b) => {
      if (a.isDefault && !b.isDefault) return -1;
      if (!a.isDefault && b.isDefault) return 1;
      return a.sortOrder - b.sortOrder;
    });
  }, [catalog]);

  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const t of catalog?.templates || []) {
      if (!seen.has(t.category)) seen.set(t.category, t.categoryLabel || t.category);
    }
    return [{ key: "ALL", label: "All Blueprints" }, ...Array.from(seen.entries()).map(([key, label]) => ({ key, label }))];
  }, [catalog]);

  const filteredTemplates = useMemo(() => {
    if (activeCategory === "ALL") return templates;
    return templates.filter((t) => t.category === activeCategory);
  }, [templates, activeCategory]);

  if (!open) return null;

  function openBlueprintForm(tpl: ProductionTemplateDto) {
    const defaults: Record<string, string> = {};
    for (const f of tpl.fields || []) {
      if (f.key === "downloadQuality") {
        defaults[f.key] =
          flowDownloadQuality === "1080P"
            ? f.options?.find((o) => o.toUpperCase().startsWith("1080P")) || "1080P"
            : f.options?.find((o) => o.toUpperCase().startsWith("720P")) || "720P";
      } else {
        defaults[f.key] = f.defaultValue || (f.options && f.options[0]) || "";
      }
    }
    setFieldValues(defaults);
    setError(null);
    setSelectedTpl(tpl);
  }

  async function handleSetDefault(tpl: ProductionTemplateDto, e: React.MouseEvent) {
    e.stopPropagation();
    if (savingDefaultSlug) return;
    setSavingDefaultSlug(tpl.slug);
    setError(null);
    try {
      const updated = await templatesApi.setDefault(studioScope, tpl.slug, targetUserId);
      setCatalog(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save default template");
    } finally {
      setSavingDefaultSlug(null);
    }
  }

  async function handleQuickQualitySwitch(next: "720P" | "1080P") {
    if (!onChangeFlowDownloadQuality || togglingQuality || next === flowDownloadQuality) return;
    setTogglingQuality(true);
    try {
      await onChangeFlowDownloadQuality(next);
      setCatalog((prev) => (prev ? { ...prev, flowDownloadQuality: next } : prev));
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
      if (isFlow && qualityOverride && qualityOverride !== flowDownloadQuality && onChangeFlowDownloadQuality) {
        await onChangeFlowDownloadQuality(qualityOverride);
      }
      onInsertCompiled(compiled);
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl"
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
                <Sparkles className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-bold text-white">
                  {selectedTpl
                    ? selectedTpl.title
                    : isFlow
                    ? "Google Flow Production Blueprints"
                    : "Motion Studio Production Blueprints"}
                </h3>
                <span
                  className={`hidden shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9px] font-bold sm:inline-flex ${accentBadgeCls}`}
                >
                  {isFlow ? "GOOGLE FLOW" : "MOTION STUDIO"}
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {selectedTpl
                  ? "Fill 2–3 quick fields → compiles a zero-drift Visual DNA + QA blueprint"
                  : isFlow
                  ? "Built-in Style Bible, 4-Stage credit safety, 8s shot grammar & clip quality lock"
                  : "Built-in Parallax DNA, >=28px mobile typography, WatchSpeed 90+ & 0-TTS visual edits"}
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

        {/* Google Flow Clip Download Quality Strip (ONLY in Google Flow Studio!) */}
        {isFlow && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.02] px-4 py-2 text-[11px]">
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
            <div className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-black/30 p-0.5">
              <button
                type="button"
                disabled={togglingQuality}
                onClick={() => handleQuickQualitySwitch("720P")}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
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
                disabled={togglingQuality}
                onClick={() => handleQuickQualitySwitch("1080P")}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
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

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
              Loading {isFlow ? "Google Flow" : "Motion Studio"} blueprints...
            </div>
          ) : selectedTpl ? (
            /* Guided Blueprint Form */
            <form onSubmit={handleCompileAndInsert} className="space-y-3.5">
              {/* Quality DNA Advantage Banner */}
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.07] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-200">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    Built-In Quality &amp; QA Advantage (Auto-Applied)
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
                      : `Set as ${isFlow ? "Flow" : "Motion"} Default`}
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
                    <span>Use Blueprint in Chat</span>
                  </button>
                </div>
              </div>
            </form>
          ) : (
            /* Categorized Studio Blueprint Browser */
            <div className="space-y-3">
              {/* Category Tabs */}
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

              {/* Blueprint Cards Grid */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {filteredTemplates.map((tpl) => {
                  const Icon = ICON_MAP[tpl.iconName] || Sparkles;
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
                      className={`group flex cursor-pointer flex-col justify-between gap-2.5 rounded-2xl border p-3 text-left transition ${
                        tpl.isDefault
                          ? isFlow
                            ? "border-amber-400/55 bg-amber-400/[0.08] shadow-sm shadow-amber-950/30"
                            : "border-indigo-400/55 bg-indigo-500/[0.09] shadow-sm shadow-indigo-950/30"
                          : "border-white/[0.09] bg-white/[0.025] hover:border-white/[0.22] hover:bg-white/[0.05]"
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <div
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border ${accentBadgeCls}`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-bold text-white">
                                  {tpl.title}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                                <span className="truncate">{tpl.aspectRatio}</span>
                                <span>•</span>
                                <span className="truncate text-emerald-300/90">
                                  {tpl.creditBadge}
                                </span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => handleSetDefault(tpl, e)}
                            disabled={savingDefaultSlug === tpl.slug}
                            title={
                              tpl.isDefault
                                ? `Active default for ${isFlow ? "Google Flow" : "Motion Studio"}`
                                : `Pin as your default ${isFlow ? "Google Flow" : "Motion Studio"} template`
                            }
                            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9.5px] font-bold transition ${
                              tpl.isDefault
                                ? "border-amber-400/60 bg-amber-400/20 text-amber-200"
                                : "border-white/[0.1] bg-black/25 text-zinc-400 hover:border-amber-300/50 hover:text-amber-200"
                            }`}
                          >
                            {savingDefaultSlug === tpl.slug ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            ) : (
                              <Star
                                className={`h-2.5 w-2.5 ${
                                  tpl.isDefault ? "fill-amber-400 text-amber-400" : ""
                                }`}
                              />
                            )}
                            <span>{tpl.isDefault ? "Default" : "Pin"}</span>
                          </button>
                        </div>

                        <p className="line-clamp-2 text-[11px] leading-snug text-zinc-400">
                          {tpl.subtitle}
                        </p>
                      </div>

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
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
