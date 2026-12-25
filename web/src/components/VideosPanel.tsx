"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  type StudioScope,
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
  Sparkles,
  Cpu,
  Gauge,
  Cloud,
  Eraser,
  Download,
  Share2,
  Loader2,
  ImagePlus,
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

function isWidescreenVideo(v: MediaAssetDto): boolean {
  const ar = (v.aspectRatio || "").trim();
  if (ar === "16:9" || ar === "16:10" || ar === "21:9" || ar === "4:3") {
    return true;
  }
  const resMatch = (v.resolution || "").match(/^(\d+)\s*[xX]\s*(\d+)$/);
  if (resMatch) {
    const w = Number(resMatch[1]);
    const h = Number(resMatch[2]);
    if (w > 0 && h > 0 && w > h) return true;
  }
  if (
    /(?:^|[_\-\s])(16x9|1920x1080|1280x720|landscape|widescreen)(?:[_\-\s.]|$)/i.test(
      v.fileName || ""
    )
  ) {
    return true;
  }
  return false;
}

function isLongFormVideo(v: MediaAssetDto): boolean {
  if (isWidescreenVideo(v)) return true;
  if (typeof v.durationSec === "number" && v.durationSec > 180) return true;
  if (
    v.studioScope === "FLOW" &&
    v.aspectRatio !== "9:16" &&
    (v.durationSec == null || v.durationSec > 60)
  ) {
    return true;
  }
  return false;
}

function buildUploadPromptTemplate(
  video: MediaAssetDto,
  platforms: SocialPlatform[],
  visibility: "PUBLIC" | "UNLISTED" | "PRIVATE",
  scheduledLocal?: string | null,
  aiDisclosureMode: "auto" | "yes" | "no" = "auto"
): string {
  const fileName = video.fileName;
  const isLong = isLongFormVideo(video);
  const hasYT = platforms.includes("YOUTUBE");
  const hasFB = platforms.includes("FACEBOOK");
  const hasIG = platforms.includes("INSTAGRAM");

  const targets: string[] = [];
  if (hasYT) targets.push(isLong ? "YouTube" : "YouTube Shorts");
  if (hasFB) targets.push(isLong ? "Facebook Video" : "Facebook Reels");
  if (hasIG) targets.push(isLong ? "Instagram" : "Instagram Reels");

  if (targets.length === 0) {
    return `Upload video "${fileName}". Select at least one platform above.`;
  }

  const aiFlagText =
    aiDisclosureMode === "yes"
      ? `containsSyntheticMedia=true`
      : aiDisclosureMode === "no"
      ? `containsSyntheticMedia=false`
      : `containsSyntheticMedia (true if realistic AI humans/officers/3D real-world scenes; false if purely stylized 2D/chalkboard/Vox graphics)`;

  const scheduleLine = scheduledLocal
    ? `- Schedule Publish Time: ${new Date(scheduledLocal).toLocaleString(undefined, {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })} (pass scheduledAt="${new Date(scheduledLocal).toISOString()}" to publish API).`
    : null;

  const targetPhrase =
    targets.length === 1
      ? targets[0]
      : targets.length === 2
      ? `${targets[0]} and ${targets[1]}`
      : `${targets[0]}, ${targets[1]}, and ${targets[2]}`;

  if (targets.length === 1) {
    if (hasYT) {
      if (isLong) {
        return [
          `${scheduledLocal ? "Schedule" : "Upload"} video "${fileName}" as a YouTube Long Video (16:9) following ALL 2025-2026 YouTube Policy & channel AGENTS.md/FLOW_AGENTS.md rules:`,
          `- High-CTR Factual YouTube Title (<=90 chars, verified numbers only, Green-$ brand-safe wording, NO broken trailing commas/stray '#', STRICTLY NO #shorts, NO < or >).`,
          `- Clean YPP-Safe Long-Form Description (2-line hook, topic/story summary, Chapter Timestamps starting at 00:00 if multi-scene, verified official portal URLs if applicable, Like + Comment + Subscribe CTA, channel Brand Lock + mandatory 2-line Independent Disclaimer at bottom, and STRICTLY 4-6 clean #hashtags — NEVER copy Shorts 'Related Video' text, STRICTLY NO #shorts or #kids tags).`,
          `- 12-15 high-search YouTube SEO tags (Hindi + Hinglish + English, NO "shorts" or "kids" tags), accurate categoryId (27=Education for careers/exams/tutorials, 1=Film & Animation or 24=Entertainment for animated stories — NEVER 22 People & Blogs), defaultLanguage=hi, madeForKids=false, ${aiFlagText}.`,
          ...(scheduleLine ? [scheduleLine] : [`- Visibility: ${visibility}.`]),
          `- ${scheduledLocal ? "Schedule on YouTube now" : "Upload to YouTube now"} and reply with the final Title, Description, Tags, Category, AI Disclosure, and live YouTube video link (youtube.com/watch?v=...).`,
        ].join("\n");
      }
      return [
        `${scheduledLocal ? "Schedule" : "Upload"} video "${fileName}" to YouTube Shorts following ALL 2025-2026 YouTube Policy & channel AGENTS.md rules:`,
        `- High-CTR Factual Hook Title (<=70 chars, verified facts only, max 1 #shorts tag, NO broken trailing commas/stray '#', NO < or >).`,
        `- Clean YPP-Safe Description (2-line hook, key takeaways, Comment + Subscribe CTA, channel Brand Lock + mandatory 2-line Independent Disclaimer at bottom, and STRICTLY 4-6 clean niche #hashtags — NEVER 10-15 spam hashtags, ZERO #kids tags).`,
        `- 12-15 high-search YouTube SEO tags (Hindi + Hinglish + English, ZERO "kids" tags), accurate categoryId (27=Education for careers/exams/math, 1=Film & Animation or 24=Entertainment for animated stories — NEVER 22 People & Blogs), defaultLanguage=hi, madeForKids=false, ${aiFlagText}.`,
        ...(scheduleLine ? [scheduleLine] : [`- Visibility: ${visibility}.`]),
        `- ${scheduledLocal ? "Schedule on YouTube now" : "Upload to YouTube now"} and reply with the final Title, Description, Tags, Category, AI Disclosure, and live YouTube Shorts link.`,
      ].join("\n");
    }
    if (hasFB) {
      if (isLong) {
        return [
          `${scheduledLocal ? "Schedule" : "Upload"} video "${fileName}" as a Facebook Video (16:9).`,
          `- Create an engaging Facebook Video Title & Caption following channel AGENTS.md/FLOW_AGENTS.md (strong factual hook, Comment + Share CTA, channel disclaimer if applicable, and 4-6 relevant #hashtags — NO #shorts, NO #reels).`,
          ...(scheduleLine ? [scheduleLine] : []),
          `- ${scheduledLocal ? "Schedule on Facebook Page now" : "Upload to Facebook Page now"} and reply with the final Title, Caption, and live Facebook video link.`,
        ].join("\n");
      }
      return [
        `${scheduledLocal ? "Schedule" : "Upload"} video "${fileName}" to Facebook Reels.`,
        `- Create a clean Facebook Reels Caption following channel AGENTS.md (strong hook, Comment CTA, and 4-6 niche #hashtags).`,
        ...(scheduleLine ? [scheduleLine] : []),
        `- ${scheduledLocal ? "Schedule on Facebook Page now" : "Upload to Facebook Page now"} and reply with the final Caption and live Facebook link.`,
      ].join("\n");
    }
    return [
      `${scheduledLocal ? "Schedule" : "Upload"} video "${fileName}" to ${isLong ? "Instagram" : "Instagram Reels"} (mobile-grade best practices):`,
      `- Create a scroll-stopping Hindi/Hinglish Instagram Caption (<=1,800 chars, NO #shorts, NO "Subscribe"): 2-line curiosity hook, key takeaways, Save + Share + Comment + Follow CTA, and 4-6 laser-targeted niche hashtags.`,
      ...(scheduleLine ? [scheduleLine] : []),
      `- Upload to Instagram now (published to Reels + Main Grid automatically) and reply with the final Caption and live Instagram link.`,
    ].join("\n");
  }

  const lines = [
    `${scheduledLocal ? "Schedule" : "Upload"} video "${fileName}"${isLong ? " (16:9 Long Video)" : ""} to ${targetPhrase} following ALL 2025-2026 Policy & channel AGENTS.md/FLOW_AGENTS.md rules:`,
  ];
  if (hasYT) {
    if (isLong) {
      lines.push(
        `- YouTube Long Video: High-CTR Factual Title (<=90 chars, STRICTLY NO #shorts, no < or > or trailing commas), Clean YPP-Safe Description (00:00 chapter timestamps if multi-scene, Like/Comment/Subscribe CTA, channel Brand Lock + mandatory Disclaimer, strictly 4-6 #hashtags, NO #shorts, NO #kids, NEVER 'Related Video'), 12-15 Hindi/English tags (NO "shorts"/"kids" tags), accurate categoryId (27=Education or 1=Film & Animation/24=Entertainment), defaultLanguage=hi, madeForKids=false, ${aiFlagText}${
          scheduledLocal ? "" : `, Visibility: ${visibility}`
        }.`
      );
    } else {
      lines.push(
        `- YouTube Shorts: High-CTR Factual Hook Title (<=70 chars, max 1 #shorts, no < or > or trailing commas), Clean YPP-Safe Description (Comment/Subscribe CTA, channel Brand Lock + mandatory Disclaimer, strictly 4-6 #hashtags, ZERO #kids), 12-15 Hindi/English tags, accurate categoryId (27=Education or 1=Film & Animation/24=Entertainment), defaultLanguage=hi, madeForKids=false, ${aiFlagText}${
          scheduledLocal ? "" : `, Visibility: ${visibility}`
        }.`
      );
    }
  }
  if (hasFB) {
    lines.push(
      isLong
        ? `- Facebook Video: Engaging Title & Caption with hook, Comment/Share CTA & 4-6 relevant hashtags (NO #shorts, NO #reels).`
        : `- Facebook Reels: Viral Reels Caption with hook, Comment CTA & 4-6 niche hashtags.`
    );
  }
  if (hasIG) {
    lines.push(
      `- Instagram: Mobile-grade Caption (<=1,800 chars, Save/Share/Follow CTA, 4-6 focused niche hashtags — #shorts auto-stripped).`
    );
  }
  if (scheduleLine) {
    lines.push(scheduleLine);
  }
  const pluralLabel = targets.length === 3 ? "all 3 platforms" : "both platforms";
  lines.push(
    `- ${scheduledLocal ? "Schedule on" : "Upload to"} ${pluralLabel} now and reply with each platform's Title/Caption, Tags, AI Disclosure, and live link.`
  );
  return lines.join("\n");
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultScheduleLocal(): string {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  return toDatetimeLocalValue(d);
}

function formatDuration(sec?: number | null): string | null {
  if (!sec || sec <= 0) return null;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (mins === 0) return `${rem}s`;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function formatSize(bytes?: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(gb >= 10 ? 1 : 2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 100) return `${mb.toFixed(0)} MB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatBytesPrecise(bytes?: number | null): string {
  if (bytes === null || bytes === undefined || bytes < 0) return "—";
  if (bytes === 0) return "0 MB";
  const tb = bytes / (1024 * 1024 * 1024 * 1024);
  if (tb >= 1) return `${tb.toFixed(2)} TB`;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(gb >= 100 ? 0 : gb >= 10 ? 1 : 2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
  });
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatCodecLabel(v: MediaAssetDto): string | null {
  const vc = v.videoCodec?.toUpperCase();
  const ac = v.audioCodec?.toUpperCase();
  if (vc && ac) return `${vc}/${ac}`;
  if (vc) return vc;
  if (ac) return ac;
  return null;
}

function formatStorageLabel(provider?: string | null): string {
  if (!provider || provider === "GOOGLE_DRIVE") return "Drive";
  if (provider === "STUDIO_DEMO") return "Demo";
  if (provider === "CLOUDFLARE_R2") return "Cloud";
  return provider.replace(/_/g, " ");
}

export function VideosPanel({
  refreshSignal,
  isAdmin = false,
  targetUserId,
  viewingUserLabel,
  metaPublishingEnabled,
  preferDirectPublish = false,
  flowStudioEnabled = false,
  initialStudio = "MOTION",
  onStudioChange,
}: {
  refreshSignal: number;
  isAdmin?: boolean;
  targetUserId?: string;
  viewingUserLabel?: string;
  metaPublishingEnabled?: boolean;
  preferDirectPublish?: boolean;
  flowStudioEnabled?: boolean;
  initialStudio?: StudioScope;
  onStudioChange?: (scope: StudioScope) => void;
}) {
  const canUseMeta = metaPublishingEnabled ?? true;
  const [activeStudio, setActiveStudio] = useState<StudioScope>(
    flowStudioEnabled && initialStudio === "FLOW" ? "FLOW" : "MOTION"
  );
  const effectiveStudio: StudioScope = flowStudioEnabled ? activeStudio : "MOTION";
  const [videos, setVideos] = useState<MediaAssetDto[]>([]);
  const [accounts, setAccounts] = useState<SocialAccountDto[]>([]);
  const [jobs, setJobs] = useState<PublishJobDto[]>([]);
  const [storage, setStorage] = useState<StorageStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!flowStudioEnabled) {
      setActiveStudio("MOTION");
    } else if (initialStudio === "FLOW" || initialStudio === "MOTION") {
      setActiveStudio(initialStudio);
    }
  }, [flowStudioEnabled, initialStudio]);

  function selectStudio(next: StudioScope) {
    setActiveStudio(next);
    onStudioChange?.(next);
  }

  // Video Player modal state
  const [playingVideo, setPlayingVideo] = useState<MediaAssetDto | null>(null);

  // Upload Now modal state
  const [publishingVideo, setPublishingVideo] = useState<MediaAssetDto | null>(
    null
  );
  const [selectedPlatforms, setSelectedPlatforms] = useState<SocialPlatform[]>([
    "YOUTUBE",
  ]);
  const [publishMode, setPublishMode] = useState<"DIRECT" | "CHAT">(
    preferDirectPublish ? "DIRECT" : "CHAT"
  );
  const [directTitle, setDirectTitle] = useState("");
  const [directCaption, setDirectCaption] = useState("");
  const [extraUploadNote, setExtraUploadNote] = useState("");
  const [visibility, setVisibility] = useState<
    "PUBLIC" | "UNLISTED" | "PRIVATE"
  >("PRIVATE");
  const [aiDisclosureMode, setAiDisclosureMode] = useState<
    "auto" | "no" | "yes"
  >("auto");
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  // Clean Drive modal state
  const [cleanModalOpen, setCleanModalOpen] = useState(false);
  const [cleaningDrive, setCleaningDrive] = useState(false);
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [sharingVideoId, setSharingVideoId] = useState<string | null>(null);
  const [uploadingThumbJobId, setUploadingThumbJobId] = useState<string | null>(null);
  const thumbInputRef = useRef<HTMLInputElement | null>(null);
  const pendingThumbJobRef = useRef<PublishJobDto | null>(null);

  function triggerThumbnailPicker(job: PublishJobDto, e: React.MouseEvent) {
    e.stopPropagation();
    pendingThumbJobRef.current = job;
    if (thumbInputRef.current) {
      thumbInputRef.current.value = "";
      thumbInputRef.current.click();
    }
  }

  async function handleThumbnailFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const job = pendingThumbJobRef.current;
    pendingThumbJobRef.current = null;
    if (!file || !job) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("YouTube custom thumbnails must be <= 2 MB (JPG or PNG).");
      return;
    }
    setUploadingThumbJobId(job.id);
    setError(null);
    setChatNotice(null);
    try {
      const res = await publishApi.uploadThumbnail(job.id, file);
      setChatNotice(
        `Custom YouTube thumbnail updated for ${res.accountName || job.accountName}!`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to upload custom YouTube thumbnail"
      );
    } finally {
      setUploadingThumbJobId(null);
    }
  }

  async function handleShareToInstaApp(v: MediaAssetDto, e: React.MouseEvent) {
    e.stopPropagation();
    if (!v.videoUrl) return;
    setSharingVideoId(v.id);
    setError(null);
    setChatNotice(null);

    const isLong = isLongFormVideo(v);
    const title = (v.displayTitle || v.fileName || (isLong ? "Video" : "3D Reel"))
      .replace(/\.mp4$/i, "")
      .trim();
    const caption = isLong
      ? `${title}\n\nWatch till the end & share your thoughts in the comments!`
      : `${title}\n\nSave & share this Reel! Comment below what topic you want next.\n\n#reels #reelsindia #hindi`;

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(caption).catch(() => {});
      }

      const url = resolveMediaUrl(v.videoUrl);
      if (!url) return;
      const canUseNativeFileShare =
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function";

      if (canUseNativeFileShare) {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`Could not load video (${resp.status})`);
        const blob = await resp.blob();
        const fallbackName = isLong ? "video.mp4" : "reel.mp4";
        const safeName = (v.fileName || fallbackName).endsWith(".mp4")
          ? v.fileName
          : `${v.fileName || (isLong ? "video" : "reel")}.mp4`;
        const file = new File([blob], safeName, { type: "video/mp4" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title,
            text: caption,
          });
          setChatNotice(
            isLong
              ? "Caption copied & native Share Sheet opened — pick any app to share your video!"
              : "Caption copied & native Share Sheet opened — pick Instagram Reels for Drafts or Meta AI Voice Translate!"
          );
          return;
        }
      }

      // Desktop / unsupported browser fallback: direct download + copied caption
      const downloadHref = resolveDownloadUrl(v.videoUrl) || url;
      const link = document.createElement("a");
      link.href = downloadHref;
      link.download = v.fileName || (isLong ? "video.mp4" : "reel.mp4");
      document.body.appendChild(link);
      link.click();
      link.remove();
      setChatNotice(
        isLong
          ? "Video downloaded & caption copied — ready to upload or share!"
          : "Video downloaded & Instagram caption copied — open Instagram Reels to upload or save as Draft!"
      );
    } catch (err) {
      // Ignore user-cancelled share sheet silently
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      setError(err instanceof Error ? err.message : "Could not share video");
    } finally {
      setSharingVideoId(null);
    }
  }

  async function handleSyncDrive() {
    setSyncingDrive(true);
    setError(null);
    setChatNotice(null);
    try {
      const res = await mediaApi.syncDrive(
        flowStudioEnabled ? effectiveStudio : undefined,
        targetUserId
      );
      if (Array.isArray(res.videos)) {
        setVideos(res.videos);
      }
      const studioLabel =
        effectiveStudio === "FLOW" ? "Google Flow Drive" : "Motion Studio Drive";
      setChatNotice(
        res.importedCount > 0
          ? `Restored ${res.importedCount} video${res.importedCount === 1 ? "" : "s"} from ${studioLabel}!`
          : `${studioLabel} synced.`
      );
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sync from Google Drive");
    } finally {
      setSyncingDrive(false);
    }
  }

  async function loadAll(silent = false, targetScope: StudioScope = effectiveStudio) {
    if (!silent) setLoading(true);
    setRefreshing(true);
    setError(null);
    try {
      const [stRes, listRes, accsRes, jobRes] = await Promise.allSettled([
        mediaApi.storageStatus(flowStudioEnabled ? targetScope : undefined, targetUserId),
        mediaApi.list(undefined, targetUserId),
        socialApi.accounts(undefined, targetUserId),
        publishApi.listJobs(targetUserId),
      ]);
      if (stRes.status === "fulfilled") setStorage(stRes.value);
      if (listRes.status === "fulfilled") {
        setVideos(listRes.value);
      } else {
        setError(
          listRes.reason instanceof Error
            ? listRes.reason.message
            : "Failed to load videos"
        );
      }
      if (accsRes.status === "fulfilled") setAccounts(accsRes.value);
      if (jobRes.status === "fulfilled") setJobs(jobRes.value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load videos");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    setPlayingVideo(null);
    setPublishingVideo(null);
    setChatNotice(null);
    loadAll(false, effectiveStudio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUserId]);

  useEffect(() => {
    loadAll(videos.length > 0 && refreshSignal > 0, effectiveStudio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal, effectiveStudio, flowStudioEnabled]);

  const hasActivePublishJobs = useMemo(
    () =>
      jobs.some(
        (j) =>
          j.status === "QUEUED" ||
          j.status === "UPLOADING" ||
          j.status === "PROCESSING"
      ),
    [jobs]
  );

  useEffect(() => {
    if (!hasActivePublishJobs) return;
    const timer = setInterval(() => {
      publishApi
        .listJobs(targetUserId)
        .then((nextJobs) => setJobs(nextJobs))
        .catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [hasActivePublishJobs, targetUserId]);

  const motionVideosCount = useMemo(
    () => videos.filter((v) => (v.studioScope === "FLOW" ? "FLOW" : "MOTION") === "MOTION").length,
    [videos]
  );
  const flowVideosCount = useMemo(
    () => videos.filter((v) => v.studioScope === "FLOW").length,
    [videos]
  );

  // Sort strictly by real file generation timestamp (newest first), filtered to active studio tab
  const sortedVideos = useMemo(() => {
    const filtered = flowStudioEnabled
      ? videos.filter(
          (v) => (v.studioScope === "FLOW" ? "FLOW" : "MOTION") === effectiveStudio
        )
      : videos;
    return [...filtered].sort((a, b) => {
      const ta = new Date(a.createdAt).getTime();
      const tb = new Date(b.createdAt).getTime();
      return tb - ta;
    });
  }, [videos, flowStudioEnabled, effectiveStudio]);

  const latestVideo = sortedVideos[0] ?? null;
  const olderVideos = sortedVideos.slice(1);

  const totalLibraryMb = useMemo(() => {
    const totalBytes = sortedVideos.reduce(
      (sum, v) => sum + (v.fileSizeBytes || 0),
      0
    );
    return totalBytes > 0 ? formatBytesPrecise(totalBytes) : null;
  }, [sortedVideos]);

  function accountsForVideoScope(v: MediaAssetDto | null): SocialAccountDto[] {
    const scope = v?.studioScope === "FLOW" ? "FLOW" : "MOTION";
    return accounts.filter((a) => (a.studioScope === "FLOW" ? "FLOW" : "MOTION") === scope);
  }

  function openPublishModal(v: MediaAssetDto, e?: React.MouseEvent) {
    if (e) e.stopPropagation();
    setPlayingVideo(null);
    setPublishingVideo(v);
    const defaultVisibility: "PUBLIC" | "UNLISTED" | "PRIVATE" = "PUBLIC";
    setVisibility(defaultVisibility);
    setAiDisclosureMode("auto");
    setScheduleEnabled(false);
    setScheduledLocal(defaultScheduleLocal());
    const scopedAccounts = accountsForVideoScope(v);
    const connectedPlatforms = Array.from(
      new Set(
        scopedAccounts
          .filter(
            (a) =>
              a.status === "CONNECTED" && a.platform !== "GOOGLE_DRIVE"
          )
          .map((a) => a.platform)
      )
    );
    const initialPlatforms: SocialPlatform[] = canUseMeta
      ? connectedPlatforms.length > 0
        ? connectedPlatforms
        : preferDirectPublish
        ? ["FACEBOOK"]
        : ["YOUTUBE"]
      : ["YOUTUBE"];
    setSelectedPlatforms(initialPlatforms);
    setPublishMode(preferDirectPublish ? "DIRECT" : "CHAT");
    const cleanTitle = (v.displayTitle || v.fileName || "Social Studio Video")
      .replace(/\.mp4$/i, "")
      .trim();
    setDirectTitle(cleanTitle);
    setDirectCaption(
      `${cleanTitle}\n\nPublished directly from Social Studio by RivaanshPrep.\n#SocialStudio #Reels #Video`
    );
    setExtraUploadNote("");
    setError(null);
  }

  function togglePlatform(platform: SocialPlatform) {
    setSelectedPlatforms((prev) =>
      prev.includes(platform)
        ? prev.filter((x) => x !== platform)
        : [...prev, platform]
    );
  }

  function handleVisibilityChange(nextVis: "PUBLIC" | "UNLISTED" | "PRIVATE") {
    setVisibility(nextVis);
  }

  function handleScheduleModeChange(enabled: boolean, customLocal?: string) {
    const nextLocal = customLocal ?? (scheduledLocal || defaultScheduleLocal());
    setScheduleEnabled(enabled);
    if (enabled) setScheduledLocal(nextLocal);
  }

  function applySchedulePreset(kind: "2h" | "today19" | "tom9" | "tom18") {
    const d = new Date();
    if (kind === "2h") {
      d.setTime(Date.now() + 2 * 60 * 60 * 1000);
      d.setSeconds(0, 0);
    } else if (kind === "today19") {
      d.setHours(19, 0, 0, 0);
      if (d.getTime() <= Date.now() + 15 * 60 * 1000) {
        d.setDate(d.getDate() + 1);
      }
    } else if (kind === "tom9") {
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
    } else {
      d.setDate(d.getDate() + 1);
      d.setHours(18, 0, 0, 0);
    }
    handleScheduleModeChange(true, toDatetimeLocalValue(d));
  }

  async function handlePublishSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!publishingVideo || selectedPlatforms.length === 0) return;
    let scheduledIso: string | null = null;
    if (scheduleEnabled) {
      const parsed = new Date(scheduledLocal);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now() + 60_000) {
        setError("Please pick a future schedule date & time (at least 2 minutes from now).");
        return;
      }
      scheduledIso = parsed.toISOString();
    }
    setSubmitting(true);
    setError(null);
    try {
      const scopedAccounts = accountsForVideoScope(publishingVideo);
      const matchedAccountIds = scopedAccounts
        .filter(
          (a) =>
            a.status === "CONNECTED" && selectedPlatforms.includes(a.platform)
        )
        .map((a) => a.id);

      const chosenNames = PLATFORM_OPTIONS.filter((p) =>
        selectedPlatforms.includes(p.key)
      )
        .map((p) => p.label)
        .join(", ");

      if (publishMode === "DIRECT") {
        if (matchedAccountIds.length === 0) {
          setError(
            `Please connect your ${chosenNames} account in the Social tab first before publishing.`
          );
          setSubmitting(false);
          return;
        }
        const resolvedAiFlag =
          aiDisclosureMode === "yes"
            ? true
            : aiDisclosureMode === "no"
            ? false
            : false;
        await publishApi.publishNow(publishingVideo.id, {
          socialAccountIds: matchedAccountIds,
          title:
            directTitle.trim() ||
            (publishingVideo.displayTitle || publishingVideo.fileName || "New Video").replace(
              /\.mp4$/i,
              ""
            ),
          caption: directCaption.trim(),
          scheduledAt: scheduledIso,
          visibility,
          containsSyntheticMedia: resolvedAiFlag,
        });
        setChatNotice(
          scheduledIso
            ? `Scheduled direct upload (${formatDateTime(scheduledIso)}) to ${chosenNames}. Live status appears on the video card below.`
            : `Publishing directly to ${chosenNames}! Live upload status and post link will appear on the video card below.`
        );
        setPublishingVideo(null);
        await loadAll(true);
        return;
      }

      const basePrompt = buildUploadPromptTemplate(
        publishingVideo,
        selectedPlatforms,
        visibility,
        scheduleEnabled ? scheduledLocal : null,
        aiDisclosureMode
      );
      const trimmedExtra = extraUploadNote.trim();
      const finalPrompt = trimmedExtra
        ? `${basePrompt}\n- Extra user instructions: ${trimmedExtra}`
        : basePrompt;

      await publishApi.publishViaChat(publishingVideo.id, {
        platforms: selectedPlatforms,
        socialAccountIds: matchedAccountIds,
        prompt: finalPrompt,
        containsSyntheticMedia:
          aiDisclosureMode === "auto" ? null : aiDisclosureMode === "yes",
        scheduledAt: scheduledIso,
        visibility,
      });
      setChatNotice(
        scheduledIso
          ? `Sent scheduled upload (${formatDateTime(scheduledIso)}) for ${chosenNames} to your Prompt Chat.`
          : `Sent upload request for ${chosenNames} to your Prompt Chat.`
      );
      setPublishingVideo(null);
      await loadAll(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to send upload to chat"
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetry(jobId: string, e: React.MouseEvent) {
    e.stopPropagation();
    await publishApi.retry(jobId);
    await loadAll(true);
  }

  async function handleDelete(v: MediaAssetDto, e: React.MouseEvent) {
    e.stopPropagation();
    if (
      !confirm(
        `Delete "${v.displayTitle || v.fileName}" from Google Drive & library?`
      )
    )
      return;
    await mediaApi.remove(v.id);
    if (playingVideo?.id === v.id) setPlayingVideo(null);
    await loadAll(true);
  }

  async function handleCleanDrive(keepLatest: number) {
    const toDelete = sortedVideos.slice(keepLatest);
    if (toDelete.length === 0) {
      setCleanModalOpen(false);
      return;
    }
    const label =
      keepLatest === 0
        ? `ALL ${toDelete.length} video${toDelete.length === 1 ? "" : "s"}`
        : `${toDelete.length} older video${
            toDelete.length === 1 ? "" : "s"
          } (keeping latest ${keepLatest})`;
    if (
      !confirm(
        `Permanently delete ${label} from your Google Drive to free up space?`
      )
    ) {
      return;
    }
    setCleaningDrive(true);
    setError(null);
    try {
      const res = await mediaApi.cleanDrive(
        keepLatest,
        flowStudioEnabled ? effectiveStudio : undefined,
        targetUserId
      );
      if (res.storage) setStorage(res.storage);
      setCleanModalOpen(false);
      setChatNotice(
        `Cleaned ${res.deletedVideos} ${
          flowStudioEnabled && effectiveStudio === "FLOW"
            ? "Google Flow "
            : ""
        }video${
          res.deletedVideos === 1 ? "" : "s"
        } from Google Drive — freed ${formatBytesPrecise(res.freedBytes)}.`
      );
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clean Drive");
    } finally {
      setCleaningDrive(false);
    }
  }

  function resolveMediaUrl(url: string | null | undefined) {
    if (!url) return undefined;
    if (url.startsWith("/api/")) {
      const token = getToken();
      const sep = url.includes("?") ? "&" : "?";
      return `${API_BASE}${url}${
        token ? `${sep}access_token=${encodeURIComponent(token)}` : ""
      }`;
    }
    return url;
  }

  function resolveDownloadUrl(url: string | null | undefined) {
    if (!url) return undefined;
    if (url.startsWith("/api/")) {
      const token = getToken();
      const sep = url.includes("?") ? "&" : "?";
      return `${API_BASE}${url}${sep}download=1${
        token ? `&access_token=${encodeURIComponent(token)}` : ""
      }`;
    }
    return url;
  }

  function renderStatusPill(status: MediaAssetDto["syncStatus"]) {
    const cls =
      status === "READY"
        ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
        : status === "FAILED"
        ? "border-red-500/30 bg-red-500/15 text-red-300"
        : "border-amber-500/30 bg-amber-500/15 text-amber-300";
    return (
      <span
        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${cls}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            status === "READY"
              ? "bg-emerald-400"
              : status === "FAILED"
              ? "bg-red-400"
              : "animate-pulse bg-amber-400"
          }`}
        />
        {status}
      </span>
    );
  }

  // Single-row horizontal scrollable spec strip — ZERO awkward wrapping on any mobile screen
  function renderSpecStrip(v: MediaAssetDto) {
    const duration = formatDuration(v.durationSec);
    const size = formatSize(v.fileSizeBytes);
    const codec = formatCodecLabel(v);
    const chip =
      "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-950/85 px-2 py-1 text-[10px] font-medium text-zinc-200";

    return (
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {v.resolution && (
          <span className={chip}>
            <Maximize2 className="h-3 w-3 shrink-0 text-indigo-400" />
            {v.resolution}
          </span>
        )}
        {duration && (
          <span className={chip}>
            <Clock className="h-3 w-3 shrink-0 text-sky-400" />
            {duration}
          </span>
        )}
        {v.fps ? (
          <span className={chip}>
            <Gauge className="h-3 w-3 shrink-0 text-violet-400" />
            {Math.round(v.fps)} fps
          </span>
        ) : null}
        {codec && (
          <span className={chip}>
            <Cpu className="h-3 w-3 shrink-0 text-amber-400" />
            {codec}
          </span>
        )}
        {size && (
          <span className={chip}>
            <HardDrive className="h-3 w-3 shrink-0 text-emerald-400" />
            {size}
          </span>
        )}
        <span className={chip}>
          <Cloud className="h-3 w-3 shrink-0 text-emerald-400" />
          {formatStorageLabel(v.storageProvider)}
        </span>
      </div>
    );
  }

  function renderPublishJobs(videoId: string) {
    const videoJobs = jobs.filter((j) => j.mediaAssetId === videoId);
    if (videoJobs.length === 0) return null;
    return (
      <div className="mt-2.5 space-y-1.5 border-t border-zinc-800/80 pt-2.5">
        {videoJobs.map((j) => (
          <div
            key={j.id}
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/70 bg-zinc-950/75 px-3 py-1.5 text-[11px]"
          >
            <div className="flex min-w-0 items-center gap-1.5 truncate">
              <span className="shrink-0 font-semibold text-zinc-200">
                {j.platform}
              </span>
              <span
                className={`shrink-0 whitespace-nowrap ${
                  j.status === "PUBLISHED"
                    ? j.scheduledAt
                      ? "text-sky-400"
                      : "text-emerald-400"
                    : j.status === "FAILED"
                    ? "text-red-400"
                    : "text-amber-300"
                }`}
              >
                • {j.status === "PUBLISHED" && j.scheduledAt ? "SCHEDULED" : j.status}
              </span>
              <span className="truncate text-[10px] text-zinc-500">
                {formatDateTime(j.scheduledAt || j.publishedAt || j.createdAt)}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {j.platform === "YOUTUBE" && j.status === "PUBLISHED" && j.platformPostId && (
                <button
                  type="button"
                  disabled={uploadingThumbJobId === j.id}
                  onClick={(e) => triggerThumbnailPicker(j, e)}
                  title="Upload custom YouTube thumbnail (JPG/PNG <= 2 MB)"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-red-500/35 bg-red-500/10 px-2 py-0.5 text-[10px] font-semibold text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                >
                  {uploadingThumbJobId === j.id ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                  ) : (
                    <ImagePlus className="h-3 w-3 shrink-0" />
                  )}
                  <span>Thumb</span>
                </button>
              )}
              {j.platformPostUrl && (
                <a
                  href={j.platformPostUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg p-1 text-indigo-400 hover:bg-indigo-500/15 hover:text-indigo-300"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              {j.status === "FAILED" && (
                <button
                  onClick={(e) => handleRetry(j.id, e)}
                  title="Retry upload"
                  className="rounded-lg p-1 text-amber-300 hover:bg-amber-500/15 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  }

  const hasQuota =
    storage?.reachable &&
    typeof storage.totalBytes === "number" &&
    storage.totalBytes > 0;
  const totalBytes = storage?.totalBytes || 0;
  const usedBytes = storage?.usedBytes || 0;
  const remainingBytes =
    storage?.remainingBytes ?? Math.max(0, totalBytes - usedBytes);
  const usedPct =
    totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;

  return (
    <div className="space-y-4">
      <input
        ref={thumbInputRef}
        type="file"
        accept="image/jpeg,image/png"
        className="hidden"
        onChange={handleThumbnailFilePicked}
      />
      {/* Step 2 Guided Header Card — Obsidian & Champagne Gold */}
      <div className="studio-card flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
            Step 2 • Your Ready Videos
          </div>
          <h1 className="mt-0.5 truncate text-sm font-extrabold text-white">
            Preview, Download &amp; Publish in 1 Tap
          </h1>
          <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
            Every finished video auto-saves to your Google Drive and appears here ready for YouTube, Instagram &amp; Facebook.
          </p>
        </div>
      </div>
      {targetUserId && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          Viewing video library for{" "}
          <strong className="text-white">{viewingUserLabel || "selected user"}</strong> — tap{" "}
          <strong>Download</strong> on any video to save the MP4 directly.
        </div>
      )}
      {/* Dual-Studio Video Library Tabs (Shown ONLY when Google Flow Studio is enabled) */}
      {flowStudioEnabled && (
        <div className="studio-glass grid grid-cols-2 gap-1.5 rounded-2xl p-1.5">
          <button
            type="button"
            onClick={() => selectStudio("MOTION")}
            className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition ${
              effectiveStudio === "MOTION"
                ? "studio-violet-glow bg-gradient-to-r from-violet-600 to-indigo-600 text-white"
                : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
            }`}
          >
            <Film className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Motion Studio</span>
            <span
              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                effectiveStudio === "MOTION"
                  ? "bg-white/20 text-white"
                  : "bg-white/[0.06] text-zinc-400"
              }`}
            >
              {motionVideosCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => selectStudio("FLOW")}
            className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition ${
              effectiveStudio === "FLOW"
                ? "studio-gold-glow bg-gradient-to-r from-amber-400 via-amber-300 to-violet-400 font-bold text-zinc-950"
                : "text-zinc-300 hover:bg-white/[0.04] hover:text-amber-200"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Google Flow</span>
            <span
              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                effectiveStudio === "FLOW"
                  ? "bg-black/20 text-zinc-950"
                  : "bg-amber-400/15 text-amber-200"
              }`}
            >
              {flowVideosCount}
            </span>
          </button>
        </div>
      )}

      {/* Premium Google Drive Storage Card — Scoped Per Studio */}
      <div
        className={`studio-card rounded-2xl p-3.5 ${
          flowStudioEnabled && effectiveStudio === "FLOW"
            ? "border-amber-300/25"
            : "border-white/[0.08]"
        }`}
      >
        {/* Row 1: Drive Identity + Refresh */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                storage?.reachable
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-400"
              }`}
            >
              {storage?.reachable ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <AlertCircle className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <div className="min-w-0 truncate text-xs font-bold text-white">
                  {flowStudioEnabled
                    ? effectiveStudio === "FLOW"
                      ? "Google Flow • Google Drive"
                      : "Motion Studio • Google Drive"
                    : storage?.provider || "Google Drive"}
                </div>
                {flowStudioEnabled && storage?.reachable && storage?.sharedDrive && (
                  <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                    Shared Drive
                  </span>
                )}
              </div>
              <div className="truncate text-[11px] text-zinc-400">
                {storage?.reachable
                  ? `${storage?.bucket || "Connected"}${
                      storage?.folderName ? ` • ${storage.folderName}` : ""
                    }`
                  : storage?.error || "Connect Google Drive in Social tab"}
              </div>
            </div>
          </div>

          <button
            onClick={() => loadAll(true)}
            title="Refresh videos & Drive space"
            className="shrink-0 rounded-xl border border-zinc-800 bg-zinc-950/80 p-2 text-zinc-300 transition hover:border-indigo-500/40 hover:text-white"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
          </button>
        </div>

        {/* Row 2: Total / Used / Remaining Space Grid + Progress Bar */}
        {hasQuota && (
          <div className="mt-3 space-y-2 border-t border-zinc-800/80 pt-2.5">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-1.5">
                <div className="whitespace-nowrap text-[9px] font-medium uppercase tracking-wider text-zinc-500">
                  Total
                </div>
                <div className="whitespace-nowrap text-xs font-bold text-white">
                  {formatBytesPrecise(totalBytes)}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-1.5">
                <div className="whitespace-nowrap text-[9px] font-medium uppercase tracking-wider text-zinc-500">
                  Used
                </div>
                <div className="whitespace-nowrap text-xs font-bold text-amber-300">
                  {formatBytesPrecise(usedBytes)}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/75 px-2.5 py-1.5">
                <div className="whitespace-nowrap text-[9px] font-medium uppercase tracking-wider text-zinc-500">
                  Remaining
                </div>
                <div
                  className={`whitespace-nowrap text-xs font-bold ${
                    usedPct >= 90
                      ? "text-red-400"
                      : usedPct >= 75
                      ? "text-amber-300"
                      : "text-emerald-400"
                  }`}
                >
                  {formatBytesPrecise(remainingBytes)}
                </div>
              </div>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800/90">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  usedPct >= 90
                    ? "bg-red-500"
                    : usedPct >= 75
                    ? "bg-amber-400"
                    : "bg-gradient-to-r from-emerald-500 to-indigo-500"
                }`}
                style={{ width: `${Math.max(2, usedPct)}%` }}
              />
            </div>
          </div>
        )}

        {/* Row 3: Library Summary + Sync / Clean Drive Actions */}
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-800/70 pt-2.5">
          <div className="truncate text-[11px] font-medium text-zinc-300">
            {sortedVideos.length} video{sortedVideos.length === 1 ? "" : "s"}
            {totalLibraryMb ? ` • ${totalLibraryMb}` : ""}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {storage?.reachable && (
              <button
                type="button"
                disabled={syncingDrive}
                onClick={handleSyncDrive}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 text-[11px] font-semibold text-indigo-200 transition hover:bg-indigo-500/20 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${syncingDrive ? "animate-spin" : ""}`} />
                {syncingDrive ? "Syncing..." : "Sync Drive"}
              </button>
            )}
            {sortedVideos.length > 0 && (
              <button
                onClick={() => setCleanModalOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/20"
              >
                <Eraser className="h-3.5 w-3.5 shrink-0" />
                Clean Drive
              </button>
            )}
          </div>
        </div>
      </div>

      {chatNotice && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <span className="min-w-0 truncate">{chatNotice}</span>
          <button
            onClick={() => setChatNotice(null)}
            className="shrink-0 text-emerald-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <div className="h-64 animate-pulse rounded-3xl border border-zinc-800 bg-zinc-900/60" />
          <div className="h-28 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/40" />
        </div>
      ) : !latestVideo ? (
        <div className="rounded-3xl border border-dashed border-zinc-800 bg-zinc-900/40 p-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
            <Film className="h-6 w-6" />
          </div>
          <div className="text-sm font-semibold text-white">
            {flowStudioEnabled && effectiveStudio === "FLOW"
              ? "No Google Flow long videos yet"
              : "No generated videos yet"}
          </div>
          <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-zinc-400">
            {flowStudioEnabled && effectiveStudio === "FLOW"
              ? storage?.reachable
                ? "Generate a video in Google Flow chat — it automatically uploads into your \"Social Studio - Google Flow\" Drive folder and appears only here."
                : "Connect Google Drive under the Social tab — Motion Studio and Google Flow can use the same Drive cleanly in separate folders."
              : "Generate a video in Chats — it automatically saves metadata in DB, uploads to your \"Social Studio\" Drive folder, and appears only here."}
          </p>
          {storage?.reachable && (
            <button
              type="button"
              disabled={syncingDrive}
              onClick={handleSyncDrive}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingDrive ? "animate-spin" : ""}`} />
              <span>{syncingDrive ? "Syncing from Google Drive..." : "Sync Videos from Google Drive"}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* #1 LATEST FEATURED HERO CARD */}
          <div
            onClick={() => latestVideo.videoUrl && setPlayingVideo(latestVideo)}
            className="group cursor-pointer overflow-hidden rounded-3xl border border-indigo-500/45 bg-gradient-to-b from-indigo-950/45 via-zinc-900/95 to-zinc-950 p-3.5 shadow-xl shadow-indigo-950/20 transition hover:border-indigo-400/70"
          >
            {/* Header Row: LATEST + Relative Time + Status */}
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-sm shadow-indigo-500/40">
                  <Sparkles className="h-3 w-3 shrink-0" />
                  Latest
                </span>
                <span className="truncate whitespace-nowrap text-[11px] font-medium text-zinc-400">
                  {formatRelativeTime(latestVideo.createdAt)}
                </span>
              </div>
              {renderStatusPill(latestVideo.syncStatus)}
            </div>

            {/* Cinematic Preview Stage */}
            <div className="relative mb-3 h-48 w-full overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-950">
              {latestVideo.thumbUrl ? (
                <>
                  <img
                    src={resolveMediaUrl(latestVideo.thumbUrl)}
                    alt=""
                    aria-hidden
                    className="absolute inset-0 h-full w-full scale-110 object-cover opacity-30 blur-xl"
                  />
                  <img
                    src={resolveMediaUrl(latestVideo.thumbUrl)}
                    alt={latestVideo.displayTitle || latestVideo.fileName}
                    className="relative z-10 mx-auto h-full w-full object-contain transition duration-300 group-hover:scale-[1.02]"
                  />
                </>
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-zinc-600">
                  <Film className="h-8 w-8" />
                  <span className="text-[11px]">Tap to play video</span>
                </div>
              )}

              <div className="absolute inset-0 z-20 flex items-center justify-center bg-gradient-to-t from-black/70 via-black/15 to-transparent transition group-hover:from-black/55">
                {latestVideo.videoUrl && (
                  <div className="flex h-13 w-13 items-center justify-center rounded-full border border-white/25 bg-indigo-600/90 text-white shadow-2xl shadow-indigo-600/50 backdrop-blur-sm transition duration-200 group-hover:scale-110 group-hover:bg-indigo-500">
                    <Play className="h-5 w-5 translate-x-0.5 fill-current" />
                  </div>
                )}
              </div>

              {latestVideo.aspectRatio && (
                <span className="absolute left-2.5 top-2.5 z-20 whitespace-nowrap rounded-lg border border-white/10 bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-zinc-100 backdrop-blur-md">
                  {latestVideo.aspectRatio}
                </span>
              )}
              {formatDuration(latestVideo.durationSec) && (
                <span className="absolute bottom-2.5 right-2.5 z-20 whitespace-nowrap rounded-lg border border-white/10 bg-black/80 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md">
                  {formatDuration(latestVideo.durationSec)}
                </span>
              )}
            </div>

            {/* Single-line Title & Date (Zero Wrapping) */}
            <div className="space-y-0.5">
              <h2 className="truncate text-[15px] font-bold text-white">
                {latestVideo.displayTitle || latestVideo.fileName}
              </h2>
              <div className="flex items-center gap-1.5 truncate text-[11px] text-zinc-400">
                <Calendar className="h-3 w-3 shrink-0 text-zinc-500" />
                <span className="truncate">
                  {formatDateTime(latestVideo.createdAt)}
                </span>
              </div>
            </div>

            {/* Single-row Scrollable Metadata Spec Strip */}
            <div className="mt-2.5">{renderSpecStrip(latestVideo)}</div>

            {/* Primary Action Bar (2-Row Mobile-Safe Layout: Upload Now + Share Front & Center) */}
            <div className="mt-3 space-y-2">
              <div
                className={`grid gap-2 ${
                  latestVideo.videoUrl ? "grid-cols-2" : "grid-cols-1"
                }`}
              >
                <button
                  onClick={(e) => openPublishModal(latestVideo, e)}
                  disabled={latestVideo.syncStatus !== "READY"}
                  className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-2.5 text-xs font-semibold text-white shadow-md shadow-indigo-600/25 transition hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
                >
                  <UploadCloud className="h-3.5 w-3.5 shrink-0" />
                  <span>Upload Now</span>
                </button>
                {latestVideo.videoUrl && (
                  <button
                    type="button"
                    disabled={sharingVideoId === latestVideo.id}
                    onClick={(e) => handleShareToInstaApp(latestVideo, e)}
                    title={
                      isLongFormVideo(latestVideo)
                        ? "Share video + copy caption"
                        : "Share video to Instagram app (supports Drafts & Meta AI Translate) + copy caption"
                    }
                    className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-pink-500/45 bg-pink-500/15 px-3 py-2.5 text-xs font-semibold text-pink-100 transition hover:bg-pink-500/25 disabled:opacity-50"
                  >
                    {sharingVideoId === latestVideo.id ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <Share2 className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {isLongFormVideo(latestVideo) ? "Share Video" : "Share Reel"}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {latestVideo.videoUrl && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setPlayingVideo(latestVideo);
                    }}
                    className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-zinc-700 bg-zinc-800/90 px-2.5 py-2 text-xs font-semibold text-white transition hover:bg-zinc-700"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span>Play</span>
                  </button>
                )}
                {latestVideo.videoUrl && (
                  <a
                    href={resolveDownloadUrl(latestVideo.videoUrl)}
                    download={latestVideo.fileName}
                    onClick={(e) => e.stopPropagation()}
                    title="Download video MP4"
                    className="inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-500/10 px-2.5 py-2 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/20"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span>Download</span>
                  </a>
                )}
                {latestVideo.driveUrl && (
                  <a
                    href={latestVideo.driveUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    title="Review in Google Drive"
                    className="inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    <span>Drive</span>
                  </a>
                )}
                <button
                  onClick={(e) => handleDelete(latestVideo, e)}
                  title="Delete video"
                  className="shrink-0 rounded-xl border border-zinc-800 bg-zinc-900/80 p-2 text-zinc-400 transition hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {renderPublishJobs(latestVideo.id)}
          </div>

          {/* PREVIOUS VIDEOS LIBRARY */}
          {olderVideos.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Previous Videos ({olderVideos.length})
                </h3>
                <span className="whitespace-nowrap text-[10px] text-zinc-500">
                  Sorted by generated time
                </span>
              </div>

              <div className="space-y-3">
                {olderVideos.map((v) => (
                  <div
                    key={v.id}
                    onClick={() => v.videoUrl && setPlayingVideo(v)}
                    className="group cursor-pointer rounded-2xl border border-zinc-800/90 bg-zinc-900/75 p-3 transition hover:border-indigo-500/45 hover:bg-zinc-900"
                  >
                    {/* Top Row: Thumbnail + Single-Line Title & Date + Status */}
                    <div className="flex items-center gap-3">
                      <div className="relative h-16 w-14 shrink-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                        {v.thumbUrl ? (
                          <img
                            src={resolveMediaUrl(v.thumbUrl)}
                            alt={v.displayTitle || v.fileName}
                            className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-zinc-600">
                            <Film className="h-4 w-4" />
                          </div>
                        )}
                        {v.videoUrl && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600/90 text-white shadow">
                              <Play className="h-3 w-3 translate-x-0.5 fill-current" />
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="truncate text-xs font-bold text-white">
                            {v.displayTitle || v.fileName}
                          </div>
                          {renderStatusPill(v.syncStatus)}
                        </div>
                        <div className="flex items-center gap-1.5 truncate text-[11px] text-zinc-400">
                          <Calendar className="h-3 w-3 shrink-0 text-zinc-500" />
                          <span className="truncate">
                            {formatDateTime(v.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Middle Row: Single-Row Scrollable Metadata Specs */}
                    <div className="mt-2.5">{renderSpecStrip(v)}</div>

                    {/* Bottom Action Bar (2-Row Mobile-Safe: Upload Now + Share Front & Center) */}
                    <div className="mt-2.5 space-y-2">
                      <div
                        className={`grid gap-2 ${
                          v.videoUrl ? "grid-cols-2" : "grid-cols-1"
                        }`}
                      >
                        <button
                          onClick={(e) => openPublishModal(v, e)}
                          disabled={v.syncStatus !== "READY"}
                          className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                        >
                          <UploadCloud className="h-3.5 w-3.5 shrink-0" />
                          <span>Upload Now</span>
                        </button>
                        {v.videoUrl && (
                          <button
                            type="button"
                            disabled={sharingVideoId === v.id}
                            onClick={(e) => handleShareToInstaApp(v, e)}
                            title={
                              isLongFormVideo(v)
                                ? "Share video + copy caption"
                                : "Share to Instagram app (Drafts & Meta AI Translate) + copy caption"
                            }
                            className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-pink-500/45 bg-pink-500/15 px-3 py-2 text-xs font-semibold text-pink-100 hover:bg-pink-500/25 disabled:opacity-50"
                          >
                            {sharingVideoId === v.id ? (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            ) : (
                              <Share2 className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>
                              {isLongFormVideo(v) ? "Share Video" : "Share Reel"}
                            </span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {v.videoUrl && (
                          <a
                            href={resolveDownloadUrl(v.videoUrl)}
                            download={v.fileName}
                            onClick={(e) => e.stopPropagation()}
                            title="Download video MP4"
                            className="inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20"
                          >
                            <Download className="h-3.5 w-3.5 shrink-0" />
                            <span>Download</span>
                          </a>
                        )}
                        {v.driveUrl && (
                          <a
                            href={v.driveUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title="Open in Google Drive"
                            className="inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                          >
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            <span>Drive</span>
                          </a>
                        )}
                        <button
                          onClick={(e) => handleDelete(v, e)}
                          title="Delete video"
                          className="shrink-0 rounded-xl border border-zinc-800 p-1.5 text-zinc-400 hover:border-red-500/40 hover:bg-red-500/20 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {renderPublishJobs(v.id)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Video Player Modal */}
      {playingVideo && (
        <div
          onClick={() => setPlayingVideo(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-white">
                  {playingVideo.displayTitle || playingVideo.fileName}
                </div>
                <div className="truncate text-[10px] text-zinc-400">
                  {formatDateTime(playingVideo.createdAt)} •{" "}
                  {playingVideo.fileName}
                </div>
              </div>
              <button
                onClick={() => setPlayingVideo(null)}
                className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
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
                className="max-h-[58dvh] w-full bg-black object-contain"
              />
            )}

            <div className="border-t border-zinc-800/80 bg-zinc-900/50 px-4 py-2.5">
              {renderSpecStrip(playingVideo)}
            </div>

            <div className="space-y-2 border-t border-zinc-800 p-3">
              <div
                className={`grid gap-2 ${
                  playingVideo.videoUrl ? "grid-cols-2" : "grid-cols-1"
                }`}
              >
                <button
                  onClick={() => openPublishModal(playingVideo)}
                  className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-2 text-xs font-semibold text-white hover:from-indigo-500 hover:to-violet-500"
                >
                  <UploadCloud className="h-3.5 w-3.5 shrink-0" />
                  <span>Upload Now</span>
                </button>
                {playingVideo.videoUrl && (
                  <button
                    type="button"
                    disabled={sharingVideoId === playingVideo.id}
                    onClick={(e) => handleShareToInstaApp(playingVideo, e)}
                    className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-pink-500/45 bg-pink-500/15 px-3 py-2 text-xs font-semibold text-pink-100 hover:bg-pink-500/25 disabled:opacity-50"
                  >
                    {sharingVideoId === playingVideo.id ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <Share2 className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {isLongFormVideo(playingVideo) ? "Share Video" : "Share Reel"}
                    </span>
                  </button>
                )}
              </div>
              <div
                className={`grid gap-2 ${
                  playingVideo.videoUrl && playingVideo.driveUrl
                    ? "grid-cols-2"
                    : "grid-cols-1"
                }`}
              >
                {playingVideo.videoUrl && (
                  <a
                    href={resolveDownloadUrl(playingVideo.videoUrl)}
                    download={playingVideo.fileName}
                    className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span>Download MP4</span>
                  </a>
                )}
                {playingVideo.driveUrl && (
                  <a
                    href={playingVideo.driveUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    <span>Open in Drive</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clean Google Drive Modal */}
      {cleanModalOpen && (
        <div
          onClick={() => !cleaningDrive && setCleanModalOpen(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
                  <Eraser className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-white">
                    Clean Google Drive
                  </h3>
                  <p className="truncate text-[11px] text-zinc-400">
                    Permanently deletes videos from Drive
                  </p>
                </div>
              </div>
              <button
                onClick={() => setCleanModalOpen(false)}
                disabled={cleaningDrive}
                className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {hasQuota && (
              <div className="mb-4 grid grid-cols-3 gap-2 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-3 text-center">
                <div>
                  <div className="whitespace-nowrap text-[10px] text-zinc-400">
                    Total
                  </div>
                  <div className="whitespace-nowrap text-xs font-bold text-white">
                    {formatBytesPrecise(totalBytes)}
                  </div>
                </div>
                <div>
                  <div className="whitespace-nowrap text-[10px] text-zinc-400">
                    Used
                  </div>
                  <div className="whitespace-nowrap text-xs font-bold text-amber-300">
                    {formatBytesPrecise(usedBytes)}
                  </div>
                </div>
                <div>
                  <div className="whitespace-nowrap text-[10px] text-zinc-400">
                    Remaining
                  </div>
                  <div className="whitespace-nowrap text-xs font-bold text-emerald-400">
                    {formatBytesPrecise(remainingBytes)}
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {[
                {
                  keep: 3,
                  title: "Keep Latest 3 Videos",
                  desc: "Clean older videos from Drive & DB",
                },
                {
                  keep: 1,
                  title: "Keep Only Latest (#1)",
                  desc: "Clean all previous renders from Drive & DB",
                },
                {
                  keep: 0,
                  title:
                    flowStudioEnabled && effectiveStudio === "FLOW"
                      ? "Clean All Google Flow Videos"
                      : "Clean All Studio Videos",
                  desc:
                    flowStudioEnabled && effectiveStudio === "FLOW"
                      ? "Delete synced Google Flow videos from Flow Drive & DB"
                      : "Delete every synced video from Drive & DB",
                },
              ].map((opt) => {
                const targetVideos = sortedVideos.slice(opt.keep);
                const bytesToFree = targetVideos.reduce(
                  (sum, v) => sum + (v.fileSizeBytes || 0),
                  0
                );
                const disabled = cleaningDrive || targetVideos.length === 0;
                const isDanger = opt.keep === 0;
                return (
                  <button
                    key={opt.keep}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleCleanDrive(opt.keep)}
                    className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-left transition disabled:opacity-40 ${
                      isDanger
                        ? "border-red-500/35 bg-red-500/10 hover:bg-red-500/20"
                        : "border-zinc-800 bg-zinc-950/80 hover:border-amber-500/40 hover:bg-zinc-800/80"
                    }`}
                  >
                    <div className="min-w-0">
                      <div
                        className={`truncate text-xs font-semibold ${
                          isDanger ? "text-red-300" : "text-white"
                        }`}
                      >
                        {opt.title}
                      </div>
                      <div className="truncate text-[10px] text-zinc-400">
                        {opt.desc}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="whitespace-nowrap text-[11px] font-bold text-zinc-200">
                        {targetVideos.length} video
                        {targetVideos.length === 1 ? "" : "s"}
                      </div>
                      <div className="whitespace-nowrap text-[10px] text-emerald-400">
                        Free {formatBytesPrecise(bytesToFree)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Upload Now Modal (sends prompt to linked Chat) */}
      {publishingVideo && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center">
          <div className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="truncate text-sm font-bold text-white">
                    Upload Now
                  </h3>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      isLongFormVideo(publishingVideo)
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                        : "border-sky-500/40 bg-sky-500/15 text-sky-200"
                    }`}
                  >
                    {isLongFormVideo(publishingVideo)
                      ? "16:9 Long Video"
                      : "9:16 Short / Reel"}
                  </span>
                </div>
                <p className="truncate text-[11px] text-zinc-400">
                  {publishingVideo.displayTitle || publishingVideo.fileName}
                </p>
              </div>
              <button
                onClick={() => setPublishingVideo(null)}
                className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handlePublishSubmit} className="space-y-3.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-medium text-zinc-400">
                    Select Platforms (YT, Facebook, Insta)
                  </label>
                  {flowStudioEnabled && (
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        publishingVideo.studioScope === "FLOW"
                          ? "border-violet-500/40 bg-violet-500/15 text-violet-200"
                          : "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                      }`}
                    >
                      {publishingVideo.studioScope === "FLOW"
                        ? "Google Flow Accounts"
                        : "Motion Studio Accounts"}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {PLATFORM_OPTIONS.map((opt) => {
                    const isComingSoon =
                      !canUseMeta &&
                      (opt.key === "FACEBOOK" || opt.key === "INSTAGRAM");
                    const active = !isComingSoon && selectedPlatforms.includes(opt.key);
                    const connected = accountsForVideoScope(publishingVideo).find(
                      (a) => a.platform === opt.key && a.status === "CONNECTED"
                    );
                    return (
                      <button
                        type="button"
                        key={opt.key}
                        disabled={isComingSoon}
                        onClick={() => {
                          if (!isComingSoon) togglePlatform(opt.key);
                        }}
                        className={`flex flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2.5 text-center transition ${
                          isComingSoon
                            ? "cursor-not-allowed border-zinc-800/70 bg-zinc-950/60 text-zinc-500 opacity-75"
                            : active
                            ? opt.accent
                            : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                        }`}
                      >
                        {opt.key === "YOUTUBE" && (
                          <Youtube className="h-4 w-4" />
                        )}
                        {opt.key === "FACEBOOK" && (
                          <Facebook className="h-4 w-4" />
                        )}
                        {opt.key === "INSTAGRAM" && (
                          <Instagram className="h-4 w-4" />
                        )}
                        <span className="whitespace-nowrap text-xs font-semibold">
                          {opt.label}
                        </span>
                        <span
                          className={`max-w-full truncate text-[9px] ${
                            isComingSoon
                              ? "font-semibold text-amber-300"
                              : "opacity-80"
                          }`}
                        >
                          {isComingSoon
                            ? "Coming Soon"
                            : connected
                            ? connected.accountName
                            : publishMode === "DIRECT"
                            ? "Not Connected"
                            : "Via Chat"}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {!canUseMeta && (
                  <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 text-[10px] leading-relaxed text-amber-200/90">
                    Direct Facebook &amp; Instagram auto-upload is coming soon!
                    For now, ask AI in Chat for viral Title/Caption/Hashtags,
                    tap <strong>Download</strong> on your video, and post
                    directly to FB &amp; IG.
                  </p>
                )}
              </div>

              {canUseMeta && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-zinc-400">
                    Publish Mode
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPublishMode("DIRECT")}
                      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                        publishMode === "DIRECT"
                          ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                          : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
                      }`}
                    >
                      <UploadCloud className="h-3.5 w-3.5 shrink-0" />
                      Direct Publish
                    </button>
                    <button
                      type="button"
                      onClick={() => setPublishMode("CHAT")}
                      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                        publishMode === "CHAT"
                          ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                          : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      AI SEO via Chat
                    </button>
                  </div>
                </div>
              )}

              {publishMode === "DIRECT" ? (
                <div className="space-y-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                      Video Title
                    </label>
                    <input
                      type="text"
                      required
                      value={directTitle}
                      onChange={(e) => setDirectTitle(e.target.value)}
                      placeholder="Enter video title..."
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500/60 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                      Caption &amp; Hashtags
                    </label>
                    <textarea
                      rows={3}
                      value={directCaption}
                      onChange={(e) => setDirectCaption(e.target.value)}
                      placeholder="Write your Facebook / Instagram caption & hashtags..."
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500/60 focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    Extra Instructions (optional)
                  </label>
                  <input
                    type="text"
                    value={extraUploadNote}
                    onChange={(e) => setExtraUploadNote(e.target.value)}
                    placeholder={
                      isLongFormVideo(publishingVideo)
                        ? "e.g. Hindi story title, chapter timestamps, custom hashtags..."
                        : "e.g. Hinglish title, custom hook, niche hashtags..."
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500/60 focus:outline-none"
                  />
                </div>
              )}

              {/* Timing: Upload Now vs Schedule */}
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-zinc-400">
                  Publish Timing
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleScheduleModeChange(false)}
                    className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      !scheduleEnabled
                        ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    <UploadCloud className="h-3.5 w-3.5 shrink-0" />
                    Upload Now
                  </button>
                  <button
                    type="button"
                    onClick={() => handleScheduleModeChange(true)}
                    className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      scheduleEnabled
                        ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    <Calendar className="h-3.5 w-3.5 shrink-0" />
                    Schedule
                  </button>
                </div>

                {scheduleEnabled && (
                  <div className="space-y-2 rounded-2xl border border-sky-500/30 bg-sky-950/20 p-3">
                    <input
                      type="datetime-local"
                      required
                      value={scheduledLocal}
                      min={toDatetimeLocalValue(new Date(Date.now() + 5 * 60 * 1000))}
                      onChange={(e) =>
                        handleScheduleModeChange(true, e.target.value)
                      }
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white"
                    />
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {[
                        { id: "2h" as const, label: "+2 Hours" },
                        { id: "today19" as const, label: "Today 7 PM" },
                        { id: "tom9" as const, label: "Tomorrow 9 AM" },
                        { id: "tom18" as const, label: "Tomorrow 6 PM" },
                      ].map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applySchedulePreset(preset.id)}
                          className="shrink-0 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[10px] font-medium text-sky-300 hover:border-sky-500/50 hover:bg-sky-500/15"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {selectedPlatforms.includes("YOUTUBE") && !scheduleEnabled && (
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
                    <option value="PUBLIC">Public</option>
                    <option value="UNLISTED">Unlisted</option>
                    <option value="PRIVATE">Private (safe for testing)</option>
                  </select>
                </div>
              )}

              {selectedPlatforms.includes("YOUTUBE") && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    AI / Altered Content Disclosure (YouTube Policy)
                  </label>
                  <select
                    value={aiDisclosureMode}
                    onChange={(e) =>
                      setAiDisclosureMode(
                        e.target.value as "auto" | "no" | "yes"
                      )
                    }
                    className="w-full min-w-0 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="auto">
                      Auto (AI decides: Yes for realistic AI scenes, No for 2D/Vox)
                    </option>
                    <option value="no">
                      No — Stylized 2D Cartoon / Chalkboard / Vox Graphics
                    </option>
                    <option value="yes">
                      Yes — Realistic AI Humans / Officers / 3D Scenes
                    </option>
                  </select>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || selectedPlatforms.length === 0}
                className="w-full whitespace-nowrap rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-2.5 text-xs font-semibold text-white hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
              >
                {submitting
                  ? publishMode === "DIRECT"
                    ? "Publishing..."
                    : "Sending to Chat..."
                  : `${
                      scheduleEnabled
                        ? "Schedule Upload"
                        : publishMode === "DIRECT"
                        ? "Publish Now"
                        : "Upload Now"
                    } (${PLATFORM_OPTIONS.filter(
                      (p) => selectedPlatforms.includes(p.key)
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
