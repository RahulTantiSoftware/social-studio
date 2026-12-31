"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Pencil,
} from "lucide-react";
import {
  conversationsApi,
  type FlowProgressSnapshotDto,
} from "@/lib/api";

interface ReviewItem {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  primaryUrl: string;
  fallbackUrl: string;
  driveViewUrl?: string;
  fileName: string;
  priority: number;
  mtimeMs: number;
}

export interface InlineQaReviewCardProps {
  conversationId: string;
  progress: FlowProgressSnapshotDto;
  isPure3dMessage?: boolean;
  canAct: boolean;
  onInspectLightbox: (item: {
    url: string;
    previewUrl: string;
    downloadUrl: string;
    fileName: string;
  }) => void;
  onApproveAndRender: (prompt: string) => void;
  onRequestChanges: (prefill: string) => void;
  onOpenAllSheets: () => void;
}

export function InlineQaReviewCard({
  conversationId,
  progress,
  isPure3dMessage = false,
  canAct,
  onInspectLightbox,
  onApproveAndRender,
  onRequestChanges,
  onOpenAllSheets,
}: InlineQaReviewCardProps) {
  const items = useMemo<ReviewItem[]>(() => {
    const out: ReviewItem[] = [];
    const seen = new Set<string>();

    const buildUrls = (
      relPath?: string | null,
      mtimeMs?: number | null,
      driveFileId?: string | null
    ) => {
      const workerUrl = relPath
        ? conversationsApi.flowAssetUrl(conversationId, relPath, mtimeMs)
        : "";
      const cleanDriveId = (driveFileId || "").trim();
      if (cleanDriveId) {
        return {
          primaryUrl: conversationsApi.flowDriveImageUrl(
            conversationId,
            cleanDriveId,
            mtimeMs
          ),
          fallbackUrl: workerUrl,
          driveViewUrl: `https://drive.google.com/file/d/${encodeURIComponent(cleanDriveId)}/view`,
        };
      }
      return { primaryUrl: workerUrl, fallbackUrl: "", driveViewUrl: undefined };
    };

    for (const q of progress.qaSheets || []) {
      const key = (q.relPath || q.id || "").toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const urls = buildUrls(q.relPath, q.mtimeMs, q.driveFileId);
      if (!urls.primaryUrl) continue;
      const lower = `${q.id} ${q.title} ${q.relPath}`.toLowerCase();
      const isCinema3d =
        q.kind === "cinema_3d_qa" ||
        /v9_qa|cinema_grid|3d_qa|qa_master/i.test(lower);
      out.push({
        id: `qa:${q.id}`,
        title: q.title || q.id,
        subtitle: isCinema3d
          ? "V9 Pure-3D Blender Cycles QA Sheet"
          : q.kind === "characters_env"
          ? "Character & Environment Overview QA"
          : q.kind === "scene_starts"
          ? "Scene Start-Frames QA Contact Sheet"
          : "Project QA Contact Sheet",
        badge: isCinema3d ? "3D QA Grid" : "QA Sheet",
        primaryUrl: urls.primaryUrl,
        fallbackUrl: urls.fallbackUrl,
        driveViewUrl: urls.driveViewUrl,
        fileName: (q.relPath || `${q.id}.jpg`).split("/").pop() || `${q.id}.jpg`,
        priority: isCinema3d ? 0 : q.kind === "characters_env" ? 1 : q.kind === "scene_starts" ? 2 : 3,
        mtimeMs: Number(q.mtimeMs || 0),
      });
    }

    // If no QA contact sheets yet, surface character/environment sheets directly!
    if (out.length === 0) {
      for (const ch of progress.characters || []) {
        if (!ch.imageRelPath) continue;
        const urls = buildUrls(ch.imageRelPath, ch.imageMtimeMs, ch.driveFileId);
        if (!urls.primaryUrl) continue;
        out.push({
          id: `ch:${ch.id}`,
          title: ch.nameEn || ch.nameHi || ch.id,
          subtitle: ch.role || "Character Reference Sheet",
          badge: "Character",
          primaryUrl: urls.primaryUrl,
          fallbackUrl: urls.fallbackUrl,
          driveViewUrl: urls.driveViewUrl,
          fileName: ch.imageRelPath.split("/").pop() || `${ch.id}.jpg`,
          priority: 4,
          mtimeMs: Number(ch.imageMtimeMs || 0),
        });
      }
      for (const env of progress.environments || []) {
        if (!env.imageRelPath) continue;
        const urls = buildUrls(env.imageRelPath, env.imageMtimeMs, env.driveFileId);
        if (!urls.primaryUrl) continue;
        out.push({
          id: `env:${env.id}`,
          title: env.nameEn || env.nameHi || env.id,
          subtitle: env.description || "Environment Plate",
          badge: "Location",
          primaryUrl: urls.primaryUrl,
          fallbackUrl: urls.fallbackUrl,
          driveViewUrl: urls.driveViewUrl,
          fileName: env.imageRelPath.split("/").pop() || `${env.id}.jpg`,
          priority: 5,
          mtimeMs: Number(env.imageMtimeMs || 0),
        });
      }
    }

    out.sort((a, b) => a.priority - b.priority || b.mtimeMs - a.mtimeMs);
    return out;
  }, [conversationId, progress.qaSheets, progress.characters, progress.environments]);

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [useFallback, setUseFallback] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const safeIdx = items.length > 0 ? Math.min(selectedIdx, items.length - 1) : 0;
  const active = items[safeIdx] || null;

  useEffect(() => {
    setSelectedIdx(0);
  }, [progress.storySlug, progress.projectRelDir]);

  useEffect(() => {
    setUseFallback(false);
    setAttempt(0);
    setLoaded(false);
    setFailed(false);
  }, [active?.id, active?.primaryUrl]);

  if (!active) return null;

  const baseSrc =
    useFallback && active.fallbackUrl ? active.fallbackUrl : active.primaryUrl;
  const effectiveSrc =
    attempt === 0
      ? baseSrc
      : `${baseSrc}${baseSrc.includes("?") ? "&" : "?"}r=${attempt}`;

  const isPure3d =
    isPure3dMessage ||
    /STUDIO_3D|BLENDER/i.test(String(progress.engine || "")) ||
    active.badge === "3D QA Grid";

  const approvePrompt = isPure3d
    ? `Approved — proceed to Stage 4 and render the final V9 Pure-3D video for "${progress.titleHi || progress.storySlug}" (${progress.storySlug}) on Colab NVIDIA L4 GPU now!`
    : `Approved — proceed to Stage 4 and render the final video for "${progress.titleHi || progress.storySlug}" (${progress.storySlug}) now!`;

  const changePrefill = `Update Stage 2/3 QA sheet for "${progress.titleHi || progress.storySlug}" (${progress.storySlug}) before rendering (0 credits). Changes needed: `;

  return (
    <div className="mt-2.5 w-full max-w-[96%] overflow-hidden rounded-2xl border border-amber-400/35 bg-gradient-to-b from-amber-500/[0.08] via-zinc-900/95 to-zinc-950/95 shadow-xl shadow-black/40 sm:max-w-[88%]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
            <ImageIcon className="h-3 w-3 shrink-0" />
            <span>Stage 3 Preview</span>
          </span>
          <span className="min-w-0 truncate text-xs font-bold text-white">
            {active.title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {active.driveViewUrl && (
            <a
              href={active.driveViewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-zinc-200 transition hover:border-amber-300/40 hover:text-white"
              title="Open full-resolution image in Google Drive"
            >
              <ExternalLink className="h-3 w-3" />
              <span className="hidden sm:inline">Drive</span>
            </a>
          )}
          <button
            type="button"
            onClick={() =>
              onInspectLightbox({
                url: effectiveSrc,
                previewUrl: effectiveSrc,
                downloadUrl: active.fallbackUrl || effectiveSrc,
                fileName: active.fileName,
              })
            }
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/35 bg-amber-400/15 px-2 py-1 text-[10px] font-bold text-amber-100 transition hover:bg-amber-400/25"
          >
            <Maximize2 className="h-3 w-3" />
            <span>Zoom</span>
          </button>
        </div>
      </div>

      {/* Hero QA Contact Sheet Image (Click anywhere to full-screen zoom) */}
      <button
        type="button"
        onClick={() =>
          onInspectLightbox({
            url: effectiveSrc,
            previewUrl: effectiveSrc,
            downloadUrl: active.fallbackUrl || effectiveSrc,
            fileName: active.fileName,
          })
        }
        className="group relative block w-full bg-black text-left"
      >
        <div className="relative flex min-h-[210px] max-h-[420px] w-full items-center justify-center overflow-hidden bg-zinc-950">
          {!loaded && !failed && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-zinc-950/90 text-[11px] text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
              <span>Loading QA preview sheet...</span>
            </div>
          )}
          {failed ? (
            <div
              onClick={(e) => {
                e.stopPropagation();
                setFailed(false);
                setLoaded(false);
                setUseFallback((v) => !v);
                setAttempt((a) => a + 1);
              }}
              className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center text-xs text-zinc-300"
            >
              <AlertCircle className="h-5 w-5 text-amber-400" />
              <span>Could not load preview inline — tap to retry</span>
            </div>
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              key={`${active.id}-${useFallback ? "fb" : "pri"}-${attempt}`}
              src={effectiveSrc}
              alt={active.title}
              onLoad={() => setLoaded(true)}
              onError={() => {
                if (!useFallback && active.fallbackUrl && active.fallbackUrl !== active.primaryUrl) {
                  setUseFallback(true);
                  setAttempt(0);
                } else if (attempt < 1) {
                  setTimeout(() => setAttempt((a) => a + 1), 900);
                } else {
                  setFailed(true);
                }
              }}
              className={`max-h-[420px] w-full object-contain transition duration-200 group-hover:scale-[1.005] ${
                loaded ? "opacity-100" : "opacity-0"
              }`}
            />
          )}
          {loaded && !failed && (
            <span className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-lg bg-black/80 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-md">
              <Maximize2 className="h-3 w-3 text-amber-300" />
              <span>Tap image to inspect full screen</span>
            </span>
          )}
        </div>
      </button>

      {/* Multi-sheet switcher strip when > 1 sheet exists */}
      {items.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-t border-white/[0.06] bg-black/30 px-3 py-2">
          {items.map((it, idx) => {
            const isSel = idx === safeIdx;
            return (
              <button
                key={it.id}
                type="button"
                onClick={() => setSelectedIdx(idx)}
                className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[10px] font-semibold transition ${
                  isSel
                    ? "border-amber-400/60 bg-amber-400/20 text-amber-100"
                    : "border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                }`}
              >
                {it.title}
              </button>
            );
          })}
        </div>
      )}

      {/* 1-Tap Action Row (375px Mobile-Safe) */}
      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] bg-zinc-950/80 px-3 py-2.5">
        <button
          type="button"
          disabled={!canAct}
          onClick={() => onApproveAndRender(approvePrompt)}
          className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-3 py-2 text-xs font-extrabold text-zinc-950 shadow-md shadow-emerald-950/40 transition hover:brightness-110 disabled:opacity-45"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>Approve &amp; Render Video</span>
        </button>
        <button
          type="button"
          disabled={!canAct}
          onClick={() => onRequestChanges(changePrefill)}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-200 transition hover:bg-amber-400/20 disabled:opacity-45"
        >
          <Pencil className="h-3 w-3 shrink-0" />
          <span>Request Fix</span>
        </button>
        <button
          type="button"
          onClick={onOpenAllSheets}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.04] px-2.5 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-white/[0.1]"
        >
          <Layers className="h-3 w-3 shrink-0 text-violet-300" />
          <span>All Sheets ({items.length})</span>
        </button>
      </div>
    </div>
  );
}
