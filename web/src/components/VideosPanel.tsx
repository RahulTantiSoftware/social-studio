"use client";

import { useEffect, useState } from "react";
import {
  API_BASE,
  getToken,
  mediaApi,
  MediaAssetDto,
  publishApi,
  PublishJobDto,
  socialApi,
  SocialAccountDto,
  SocialPlatform,
  StorageStatusDto,
} from "@/lib/api";
import {
  Film,
  UploadCloud,
  Trash2,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  X,
  ExternalLink,
  RotateCcw,
  Play,
  Calendar,
  Clock,
  Maximize2,
  HardDrive,
  Youtube,
  Facebook,
  Instagram,
} from "lucide-react";

const PLATFORM_OPTIONS: {
  key: SocialPlatform;
  label: string;
  shortLabel: string;
  accent: string;
}[] = [
  {
    key: "YOUTUBE",
    label: "YouTube",
    shortLabel: "YT",
    accent: "border-red-500/60 bg-red-500/15 text-red-200",
  },
  {
    key: "FACEBOOK",
    label: "Facebook",
    shortLabel: "FB",
    accent: "border-blue-500/60 bg-blue-500/15 text-blue-200",
  },
  {
    key: "INSTAGRAM",
    label: "Instagram",
    shortLabel: "Insta",
    accent: "border-pink-500/60 bg-pink-500/15 text-pink-200",
  },
];

function buildUploadPromptTemplate(
  fileName: string,
  platforms: SocialPlatform[],
  visibility: "PUBLIC" | "UNLISTED" | "PRIVATE"
): string {
  const hasYT = platforms.includes("YOUTUBE");
  const hasFB = platforms.includes("FACEBOOK");
  const hasIG = platforms.includes("INSTAGRAM");

  const targets: string[] = [];
  if (hasYT) targets.push("YouTube Shorts");
  if (hasFB) targets.push("Facebook Reels");
  if (hasIG) targets.push("Instagram Reels");

  if (targets.length === 0) {
    return `Upload video "${fileName}". Select at least one platform above.`;
  }

  const targetPhrase =
    targets.length === 1
      ? targets[0]
      : targets.length === 2
      ? `${targets[0]} and ${targets[1]}`
      : `${targets[0]}, ${targets[1]}, and ${targets[2]}`;

  if (targets.length === 1) {
    if (hasYT) {
      return [
        `Upload video "${fileName}" to YouTube Shorts.`,
        `- Create a catchy YouTube Shorts Title (under 70 chars), SEO Description, and Hashtags (#shorts + topic tags).`,
        `- Visibility: ${visibility}.`,
        `- Upload to YouTube now and reply with the final Title, Description, and live YouTube link.`,
      ].join("\n");
    }
    if (hasFB) {
      return [
        `Upload video "${fileName}" to Facebook Reels.`,
        `- Create an engaging Facebook Reels Caption with a hook and relevant Hashtags.`,
        `- Upload to Facebook Page now and reply with the final Caption and live Facebook link.`,
      ].join("\n");
    }
    return [
      `Upload video "${fileName}" to Instagram Reels.`,
      `- Create a short punchy Instagram Reels Caption with CTA (save/share/follow) and Hashtags (#reels + niche tags).`,
      `- Upload to Instagram now and reply with the final Caption and live Instagram link.`,
    ].join("\n");
  }

  const lines = [`Upload video "${fileName}" to ${targetPhrase}.`];
  if (hasYT) {
    lines.push(
      `- YouTube: Catchy Title (<70 chars), SEO Description, #shorts hashtags, Visibility: ${visibility}.`
    );
  }
  if (hasFB) {
    lines.push(`- Facebook: Engaging Reels Caption with hook & hashtags.`);
  }
  if (hasIG) {
    lines.push(`- Instagram: Punchy Reels Caption with CTA & #reels hashtags.`);
  }
  const pluralLabel = targets.length === 3 ? "all 3 platforms" : "both platforms";
  lines.push(
    `- Upload to ${pluralLabel} now and reply with each platform's Title/Caption and live link.`
  );
  return lines.join("\n");
}

export function VideosPanel({ refreshSignal }: { refreshSignal: number }) {
  const [videos, setVideos] = useState<MediaAssetDto[]>([]);
  const [accounts, setAccounts] = useState<SocialAccountDto[]>([]);
  const [jobs, setJobs] = useState<PublishJobDto[]>([]);
  const [storage, setStorage] = useState<StorageStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Video Player modal state (click card to play)
  const [playingVideo, setPlayingVideo] = useState<MediaAssetDto | null>(null);

  // Upload Now modal state
  const [publishingVideo, setPublishingVideo] = useState<MediaAssetDto | null>(null);
  const [selectedPlatforms, setSelectedPlatforms] = useState<SocialPlatform[]>(["YOUTUBE"]);
  const [uploadPrompt, setUploadPrompt] = useState("");
  const [visibility, setVisibility] = useState<"PUBLIC" | "UNLISTED" | "PRIVATE">("PRIVATE");
  const [submitting, setSubmitting] = useState(false);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  async function loadAll(silent = false) {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [st, list, accs, jobList] = await Promise.all([
        mediaApi.storageStatus(),
        mediaApi.list(),
        socialApi.accounts(),
        publishApi.listJobs(),
      ]);
      setStorage(st);
      setVideos(list);
      setAccounts(accs);
      setJobs(jobList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load videos");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    loadAll(refreshSignal > 0);
  }, [refreshSignal]);

  function openPublishModal(v: MediaAssetDto, e?: React.MouseEvent) {
    if (e) e.stopPropagation();
    setPlayingVideo(null);
    setPublishingVideo(v);
    const defaultVisibility: "PUBLIC" | "UNLISTED" | "PRIVATE" = "PRIVATE";
    setVisibility(defaultVisibility);
    const connectedPlatforms = Array.from(
      new Set(
        accounts
          .filter(
            (a) =>
              a.status === "CONNECTED" && a.platform !== "GOOGLE_DRIVE"
          )
          .map((a) => a.platform)
      )
    );
    const initialPlatforms: SocialPlatform[] =
      connectedPlatforms.length > 0 ? connectedPlatforms : ["YOUTUBE"];
    setSelectedPlatforms(initialPlatforms);
    setUploadPrompt(
      buildUploadPromptTemplate(v.fileName, initialPlatforms, defaultVisibility)
    );
    setError(null);
  }

  function togglePlatform(platform: SocialPlatform) {
    setSelectedPlatforms((prev) => {
      const next = prev.includes(platform)
        ? prev.filter((x) => x !== platform)
        : [...prev, platform];
      if (publishingVideo) {
        setUploadPrompt(
          buildUploadPromptTemplate(publishingVideo.fileName, next, visibility)
        );
      }
      return next;
    });
  }

  function handleVisibilityChange(nextVis: "PUBLIC" | "UNLISTED" | "PRIVATE") {
    setVisibility(nextVis);
    if (publishingVideo) {
      setUploadPrompt(
        buildUploadPromptTemplate(
          publishingVideo.fileName,
          selectedPlatforms,
          nextVis
        )
      );
    }
  }

  async function handlePublishSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!publishingVideo || selectedPlatforms.length === 0 || !uploadPrompt.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const matchedAccountIds = accounts
        .filter(
          (a) =>
            a.status === "CONNECTED" && selectedPlatforms.includes(a.platform)
        )
        .map((a) => a.id);

      await publishApi.publishViaChat(publishingVideo.id, {
        platforms: selectedPlatforms,
        socialAccountIds: matchedAccountIds,
        prompt: uploadPrompt.trim(),
        visibility,
      });
      const chosenNames = PLATFORM_OPTIONS.filter((p) =>
        selectedPlatforms.includes(p.key)
      )
        .map((p) => p.label)
        .join(", ");
      setChatNotice(
        `Sent upload prompt for ${chosenNames} to your linked Chat! Chat will craft title, description & hashtags and handle the upload.`
      );
      setPublishingVideo(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send upload to chat");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetry(jobId: string, e: React.MouseEvent) {
    e.stopPropagation();
    await publishApi.retry(jobId);
    await loadAll();
  }

  async function handleDelete(v: MediaAssetDto, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm(`Remove "${v.fileName}" from library?`)) return;
    await mediaApi.remove(v.id);
    if (playingVideo?.id === v.id) setPlayingVideo(null);
    await loadAll();
  }

  function formatDateTime(iso: string) {
    return new Date(iso).toLocaleString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function resolveMediaUrl(url: string | null | undefined) {
    if (!url) return undefined;
    if (url.startsWith("/api/")) {
      const token = getToken();
      const sep = url.includes("?") ? "&" : "?";
      return `${API_BASE}${url}${token ? `${sep}access_token=${encodeURIComponent(token)}` : ""}`;
    }
    return url;
  }

  return (
    <div className="space-y-4">
      {/* Google Drive Storage Status Banner */}
      <div className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {storage?.reachable ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
          )}
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-white">
              {storage?.provider || "Google Drive"}{" "}
              {storage?.bucket ? `(${storage.bucket})` : ""} •{" "}
              <span className="text-zinc-400 font-normal">
                {videos.length} video{videos.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="truncate text-[11px] text-zinc-400">
              {storage?.reachable
                ? "Connected — tap any video to play or open Drive review link"
                : storage?.error || "Connect Google Drive in the Social tab"}
            </div>
          </div>
        </div>
        <button
          onClick={() => loadAll(false)}
          title="Refresh videos"
          className="shrink-0 rounded-lg border border-zinc-800 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {chatNotice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {chatNotice}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400">
          Loading videos...
        </div>
      ) : videos.length === 0 ? (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center">
          <Film className="mx-auto mb-2.5 h-8 w-8 text-indigo-400" />
          <div className="text-sm font-semibold text-white">
            No synced videos yet
          </div>
          <p className="mt-1 text-xs text-zinc-400">
            Videos generated in your linked Antigravity chat sync automatically
            to Cloudflare R2 and appear here as cards.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {videos.map((v) => {
            const videoJobs = jobs.filter((j) => j.mediaAssetId === v.id);
            return (
              <div
                key={v.id}
                onClick={() => v.videoUrl && setPlayingVideo(v)}
                className="group cursor-pointer rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3 transition hover:border-indigo-500/50"
              >
                <div className="flex gap-3">
                  {/* Compact Clickable Thumbnail */}
                  <div className="relative h-28 w-20 shrink-0 overflow-hidden rounded-xl bg-zinc-950 border border-zinc-800">
                    {v.thumbUrl ? (
                      <img
                        src={resolveMediaUrl(v.thumbUrl)}
                        alt={v.fileName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-600">
                        <Film className="h-5 w-5" />
                      </div>
                    )}
                    {v.videoUrl && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/35 transition group-hover:bg-black/20">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600/90 text-white shadow-lg">
                          <Play className="h-3.5 w-3.5 translate-x-0.5 fill-current" />
                        </div>
                      </div>
                    )}
                    {v.durationSec ? (
                      <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 py-0.5 text-[9px] font-medium text-white">
                        {v.durationSec}s
                      </span>
                    ) : null}
                  </div>

                  {/* Rich Metadata Body */}
                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="line-clamp-2 break-words [overflow-wrap:anywhere] text-xs font-semibold text-white">
                          {v.fileName}
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            v.syncStatus === "READY"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : v.syncStatus === "FAILED"
                              ? "bg-red-500/15 text-red-300"
                              : "bg-amber-500/15 text-amber-300"
                          }`}
                        >
                          {v.syncStatus}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-400">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3 text-zinc-500" />
                          {formatDateTime(v.createdAt)}
                        </span>
                        {v.durationSec ? (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3 text-zinc-500" />
                            {v.durationSec}s
                          </span>
                        ) : null}
                        {v.resolution ? (
                          <span className="inline-flex items-center gap-1">
                            <Maximize2 className="h-3 w-3 text-zinc-500" />
                            {v.resolution}
                            {v.aspectRatio ? ` (${v.aspectRatio})` : ""}
                          </span>
                        ) : null}
                        {v.fileSizeBytes ? (
                          <span className="inline-flex items-center gap-1">
                            <HardDrive className="h-3 w-3 text-zinc-500" />
                            {(v.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Action Row */}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={(e) => openPublishModal(v, e)}
                        disabled={v.syncStatus !== "READY"}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
                      >
                        <UploadCloud className="h-3.5 w-3.5" />
                        Upload Now
                      </button>
                      {v.driveUrl && (
                        <a
                          href={v.driveUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Open in Google Drive"
                          className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Drive
                        </a>
                      )}
                      <button
                        onClick={(e) => handleDelete(v, e)}
                        title="Delete video"
                        className="rounded-xl border border-zinc-800 p-1.5 text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Per-Platform Publish History Chips */}
                {videoJobs.length > 0 && (
                  <div className="mt-2.5 space-y-1.5 border-t border-zinc-800 pt-2">
                    {videoJobs.map((j) => (
                      <div
                        key={j.id}
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center justify-between gap-2 rounded-lg bg-zinc-950/70 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-zinc-200">
                            {j.platform}
                          </span>{" "}
                          <span
                            className={
                              j.status === "PUBLISHED"
                                ? "text-emerald-400"
                                : j.status === "FAILED"
                                ? "text-red-400"
                                : "text-amber-300"
                            }
                          >
                            • {j.status}
                          </span>
                          <span className="ml-2 text-[10px] text-zinc-500">
                            {formatDateTime(j.publishedAt || j.createdAt)}
                          </span>
                          {j.errorMessage && (
                            <div className="truncate text-[10px] text-red-400">
                              {j.errorMessage}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {j.platformPostUrl && (
                            <a
                              href={j.platformPostUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-indigo-400 hover:text-indigo-300"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          {j.status === "FAILED" && (
                            <button
                              onClick={(e) => handleRetry(j.id, e)}
                              title="Retry upload"
                              className="text-amber-300 hover:text-white"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Video Player Modal (opens when clicking a video card) */}
      {playingVideo && (
        <div
          onClick={() => setPlayingVideo(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-white">
                  {playingVideo.fileName}
                </div>
                <div className="text-[10px] text-zinc-400">
                  {formatDateTime(playingVideo.createdAt)}
                  {playingVideo.resolution ? ` • ${playingVideo.resolution}` : ""}
                  {playingVideo.durationSec ? ` • ${playingVideo.durationSec}s` : ""}
                </div>
              </div>
              <button
                onClick={() => setPlayingVideo(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {playingVideo.videoUrl && (
              <video
                src={resolveMediaUrl(playingVideo.videoUrl)}
                poster={resolveMediaUrl(playingVideo.thumbUrl)}
                controls
                autoPlay
                playsInline
                className="max-h-[65dvh] w-full bg-black object-contain"
              />
            )}
            <div className="flex items-center justify-end gap-2 border-t border-zinc-800 p-3">
              {playingVideo.driveUrl && (
                <a
                  href={playingVideo.driveUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in Drive
                </a>
              )}
              <button
                onClick={() => openPublishModal(playingVideo)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                Upload Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Upload Now Modal (sends prompt to linked Chat) */}
      {publishingVideo && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="truncate text-sm font-semibold text-white">
                Upload Now — {publishingVideo.fileName}
              </h3>
              <button
                onClick={() => setPublishingVideo(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handlePublishSubmit} className="space-y-3.5">
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-zinc-400">
                  Select Platforms (YT, Facebook, Insta)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {PLATFORM_OPTIONS.map((opt) => {
                    const active = selectedPlatforms.includes(opt.key);
                    const connected = accounts.find(
                      (a) => a.platform === opt.key && a.status === "CONNECTED"
                    );
                    return (
                      <button
                        type="button"
                        key={opt.key}
                        onClick={() => togglePlatform(opt.key)}
                        className={`flex flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2.5 text-center transition ${
                          active
                            ? opt.accent
                            : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                        }`}
                      >
                        {opt.key === "YOUTUBE" && <Youtube className="h-4 w-4" />}
                        {opt.key === "FACEBOOK" && <Facebook className="h-4 w-4" />}
                        {opt.key === "INSTAGRAM" && <Instagram className="h-4 w-4" />}
                        <span className="text-xs font-semibold">{opt.label}</span>
                        <span className="max-w-full truncate text-[9px] opacity-80">
                          {connected ? connected.accountName : "Via Chat"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-[11px] font-medium text-zinc-400">
                    Full Chat Upload Prompt (auto-updates per platform)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setUploadPrompt(
                        buildUploadPromptTemplate(
                          publishingVideo.fileName,
                          selectedPlatforms,
                          visibility
                        )
                      )
                    }
                    className="text-[10px] font-medium text-indigo-400 hover:text-indigo-300"
                  >
                    Reset template
                  </button>
                </div>
                <textarea
                  rows={5}
                  required
                  value={uploadPrompt}
                  onChange={(e) => setUploadPrompt(e.target.value)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs leading-relaxed text-white placeholder-zinc-600"
                />
              </div>

              {selectedPlatforms.includes("YOUTUBE") && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Visibility (YouTube)
                  </label>
                  <select
                    value={visibility}
                    onChange={(e) =>
                      handleVisibilityChange(
                        e.target.value as "PUBLIC" | "UNLISTED" | "PRIVATE"
                      )
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="PRIVATE">Private (safe for testing)</option>
                    <option value="UNLISTED">Unlisted</option>
                    <option value="PUBLIC">Public</option>
                  </select>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  submitting ||
                  selectedPlatforms.length === 0 ||
                  !uploadPrompt.trim()
                }
                className="w-full rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {submitting
                  ? "Sending to Chat..."
                  : `Send to Chat (${PLATFORM_OPTIONS.filter((p) =>
                      selectedPlatforms.includes(p.key)
                    )
                      .map((p) => p.shortLabel)
                      .join(" + ")})`}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
