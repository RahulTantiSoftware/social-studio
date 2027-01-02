"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  adminUsersApi,
  API_BASE,
  authApi,
  ChatAttachmentRef,
  ChatMessageDto,
  connectorApi,
  ConnectorStatusDto,
  ConversationDto,
  conversationsApi,
  ElevenLabsVoiceConfigDto,
  ElevenLabsVoiceDto,
  type FlowProgressSnapshotDto,
  type RenderRuntimeDto,
  getToken,
  type StudioScope,
  UserDto,
  type UserFlowConfigDto,
  type UserVidiqConfigDto,
} from "@/lib/api";
import { BuyCreditsModal } from "./BuyCreditsModal";
import { FlowConfigModal } from "./FlowConfigModal";
import { TemplateGallerySheet } from "./TemplateGallerySheet";
import { VidiqConfigModal } from "./VidiqConfigModal";
import {
  FlowProgressPanel,
  buildLinkedShortsPrompt,
  buildMotionRemotionLongPrompt,
  buildNanoBananaProThumbnailPrompt,
  buildStandaloneShortPrompt,
} from "./FlowProgressPanel";
import { getShortModelLabel, VoiceConfigModal } from "./VoiceConfigModal";
import { LiveRenderTimer } from "./LiveRenderTimer";
import { InlineQaReviewCard } from "./InlineQaReviewCard";
import {
  MessageSquare,
  RefreshCw,
  Send,
  Loader2,
  Link2,
  Sparkles,
  Copy,
  Check,
  Film,
  FileText,
  Globe,
  Wand2,
  Paperclip,
  X,
  Maximize2,
  Download,
  Play,
  ExternalLink,
  Image as ImageIcon,
  ImagePlus,
  Crown,
  Lock,
  ArrowRight,
  Users,
  Eye,
  Zap,
  AudioLines,
  SlidersHorizontal,
  TrendingUp,
  Square,
  Undo2,
  ClipboardPaste,
  Monitor,
  Smartphone,
  Unlink,
  Clock,
} from "lucide-react";

export interface StreamState {
  conversationId: string;
  text: string;
  status?: string;
  startedAt?: number;
  running: boolean;
  error?: string;
}

interface PendingAttachment {
  id: string;
  file: File;
  previewUrl: string | null;
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)]+)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-zinc-800/90 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noreferrer"
          className="text-indigo-300 underline decoration-indigo-400/50 underline-offset-2 hover:text-indigo-200"
        >
          {part}
        </a>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function CopyableCodeBlock({
  lang,
  code,
}: {
  lang: string;
  code: string;
}) {
  const [copied, setCopied] = useState(false);
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }
  return (
    <div className="my-2 overflow-hidden rounded-xl border border-zinc-700/80 bg-zinc-950/95">
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/90 px-3 py-1.5 text-[10px]">
        <span className="font-mono uppercase tracking-wide text-zinc-400">
          {lang || "copy-paste"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-2 py-0.5 font-medium text-zinc-200 transition hover:bg-indigo-600 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
        {code}
      </pre>
    </div>
  );
}

interface CopyableSection {
  label: string;
  value: string;
}

/**
 * Automatically extracts YouTube/Reels Title, Description, Caption, Hashtags, and Tags
 * from assistant responses so users can copy-paste each field with 1 tap on mobile.
 */
function extractCopyableFields(text: string): CopyableSection[] {
  if (!text) return [];
  // Strip fenced code blocks first so we don't duplicate code-block content
  const clean = text.replace(/```[\s\S]*?```/g, "").trim();
  const lines = clean.split(/\r?\n/);

  const headerPattern =
    /^(?:#{1,4}\s*)?(?:\*\*|__)?\s*(YouTube\s+Title|YT\s+Title|Video\s+Title|Title|YouTube\s+Description|YT\s+Description|Description|Facebook\s+Caption|Instagram\s+Caption|Reels?\s+Caption|Caption|SEO\s+Tags|YouTube\s+Tags|Tags|Hashtags)\s*(?:\*\*|__)?\s*[:\-–]\s*(.*)$/i;
  const sectionStopPattern =
    /^(?:#{1,4}\s+|(?:\*\*|__)?(?:Platform|Visibility|Status|Review\s+link|Video\s+ready|Live\s+link|Notes?|Summary|Next\s+Steps?)\s*(?:\*\*|__)?\s*:|-{3,})/i;

  const sections: CopyableSection[] = [];
  let currentLabel: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentLabel) {
      const val = buffer
        .join("\n")
        .replace(/^\*\*|\*\*$/g, "")
        .trim();
      if (val.length >= 2) {
        sections.push({ label: currentLabel, value: val });
      }
    }
    currentLabel = null;
    buffer = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const match = trimmed.match(headerPattern);
    if (match) {
      flush();
      const rawLabel = match[1].replace(/\s+/g, " ").trim();
      currentLabel =
        rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
      const inlineVal = (match[2] || "").replace(/^\*\*|\*\*$/g, "").trim();
      if (inlineVal) buffer.push(inlineVal);
      continue;
    }
    if (currentLabel) {
      if (sectionStopPattern.test(trimmed)) {
        flush();
      } else {
        // For single-line fields like Title, stop on blank line if we already have text
        if (!trimmed && /title/i.test(currentLabel) && buffer.length > 0) {
          flush();
        } else {
          buffer.push(rawLine);
        }
      }
    }
  }
  flush();

  // Deduplicate by label+value
  const seen = new Set<string>();
  return sections.filter((s) => {
    const key = `${s.label.toLowerCase()}::${s.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function QuickCopyFieldsBox({ sections }: { sections: CopyableSection[] }) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  if (sections.length === 0) return null;

  async function handleCopy(idx: number, val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1800);
    } catch {
      // ignore
    }
  }

  return (
    <div className="mt-2.5 space-y-2 rounded-xl border border-indigo-500/30 bg-zinc-950/90 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
          Quick Copy-Paste ({sections.length})
        </span>
      </div>
      <div className="space-y-1.5">
        {sections.map((sec, idx) => (
          <div
            key={`${sec.label}-${idx}`}
            className="rounded-xl border border-zinc-800/90 bg-zinc-900/80 p-2"
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                {sec.label}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(idx, sec.value)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-indigo-600/90 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-indigo-500"
              >
                {copiedIdx === idx ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-300" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy {sec.label.split(" ").pop()}</span>
                  </>
                )}
              </button>
            </div>
            <div className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-lg bg-zinc-950/80 px-2 py-1.5 text-[11px] leading-relaxed text-zinc-100">
              {sec.value}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AntigravityMarkdown({ text }: { text: string }) {
  // Split into fenced code blocks (```lang\n...\n```) and prose segments
  const segments: { type: "prose" | "code"; content: string; lang?: string }[] = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ type: "prose", content: text.slice(lastIdx, match.index) });
    }
    segments.push({
      type: "code",
      lang: match[1] || "copy-paste",
      content: match[2].replace(/\n$/, ""),
    });
    lastIdx = fenceRegex.lastIndex;
  }
  if (lastIdx < text.length) {
    segments.push({ type: "prose", content: text.slice(lastIdx) });
  }

  return (
    <div className="space-y-1.5">
      {segments.map((seg, sIdx) => {
        if (seg.type === "code") {
          return (
            <CopyableCodeBlock
              key={sIdx}
              lang={seg.lang || "copy-paste"}
              code={seg.content}
            />
          );
        }
        const lines = seg.content.split(/\r?\n/);
        return (
          <div key={sIdx} className="space-y-1">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="h-1" />;
              if (/^-{3,}$/.test(trimmed)) {
                return <hr key={lIdx} className="my-2 border-zinc-800" />;
              }
              if (trimmed.startsWith("### ")) {
                return (
                  <h4
                    key={lIdx}
                    className="pt-1 text-xs font-bold text-indigo-200"
                  >
                    {renderInlineMarkdown(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith("## ") || trimmed.startsWith("# ")) {
                const heading = trimmed.replace(/^#+\s+/, "");
                return (
                  <h3
                    key={lIdx}
                    className="pt-1 text-[13px] font-bold text-white"
                  >
                    {renderInlineMarkdown(heading)}
                  </h3>
                );
              }
              if (/^[-*•]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex gap-2 pl-1">
                    <span className="mt-0.5 text-indigo-400">•</span>
                    <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                      {renderInlineMarkdown(trimmed.replace(/^[-*•]\s+/, ""))}
                    </span>
                  </div>
                );
              }
              const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={lIdx} className="flex gap-2 pl-1">
                    <span className="shrink-0 font-semibold text-indigo-300">
                      {numMatch[1]}
                    </span>
                    <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                      {renderInlineMarkdown(numMatch[2])}
                    </span>
                  </div>
                );
              }
              return (
                <p
                  key={lIdx}
                  className="break-words [overflow-wrap:anywhere] leading-relaxed"
                >
                  {renderInlineMarkdown(line)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

interface ExtractedMediaItem {
  kind: "image" | "video";
  url: string;
  previewUrl: string;
  streamUrls?: string[];
  posterUrl?: string;
  downloadUrl?: string;
  fileName: string;
  isDrive?: boolean;
  driveFileId?: string;
  mediaAssetId?: string;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif)(?:[?#]|$)/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov)(?:[?#]|$)/i;

function buildAuthenticatedMediaUrl(apiPath: string): string {
  const token = getToken();
  if (!token) return `${API_BASE}${apiPath}`;
  const sep = apiPath.includes("?") ? "&" : "?";
  return `${API_BASE}${apiPath}${sep}access_token=${encodeURIComponent(token)}`;
}

function buildVideoStreamUrls(
  mediaAssetId?: string | null,
  driveFileId?: string | null,
  ownerUserId?: string | null
): string[] {
  const urls: string[] = [];
  if (mediaAssetId) {
    urls.push(buildAuthenticatedMediaUrl(`/api/media/${encodeURIComponent(mediaAssetId)}/stream`));
  }
  if (driveFileId) {
    const ownerQs = ownerUserId ? `?userId=${encodeURIComponent(ownerUserId)}` : "";
    urls.push(
      buildAuthenticatedMediaUrl(
        `/api/media/drive/${encodeURIComponent(driveFileId)}/stream${ownerQs}`
      )
    );
  }
  return urls;
}

function buildVideoDownloadUrl(
  mediaAssetId?: string | null,
  driveFileId?: string | null,
  ownerUserId?: string | null,
  fileName?: string | null
): string | undefined {
  if (mediaAssetId) {
    return buildAuthenticatedMediaUrl(
      `/api/media/${encodeURIComponent(mediaAssetId)}/stream?download=1`
    );
  }
  if (driveFileId) {
    const qs = new URLSearchParams();
    qs.set("download", "1");
    if (ownerUserId) qs.set("userId", ownerUserId);
    if (fileName && fileName !== "Video Preview") qs.set("fileName", fileName);
    return buildAuthenticatedMediaUrl(
      `/api/media/drive/${encodeURIComponent(driveFileId)}/stream?${qs.toString()}`
    );
  }
  return undefined;
}

function extractChatMedia(
  content: string,
  mediaAssetId?: string | null,
  ownerUserId?: string | null
): ExtractedMediaItem[] {
  if (!content && !mediaAssetId) return [];
  const items: ExtractedMediaItem[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: ExtractedMediaItem) => {
    const key = `${item.kind}:${item.driveFileId || item.mediaAssetId || item.previewUrl}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  // 1. Markdown images: ![alt](https://...)
  const mdImgRe = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = mdImgRe.exec(content || "")) !== null) {
    const alt = (m[1] || "image.png").trim() || "image.png";
    const url = m[2].trim();
    const driveMatch = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
    if (driveMatch) {
      const id = driveMatch[1];
      pushUnique({
        kind: "image",
        url,
        previewUrl: `https://drive.google.com/thumbnail?id=${id}&sz=w1200`,
        downloadUrl: `https://drive.google.com/uc?export=download&id=${id}`,
        fileName: IMAGE_EXT_RE.test(alt) ? alt : `${alt}.png`,
        isDrive: true,
        driveFileId: id,
      });
    } else {
      pushUnique({
        kind: "image",
        url,
        previewUrl: url,
        downloadUrl: url,
        fileName: alt,
      });
    }
  }

  // 2. Direct URLs in text (images, videos, or Google Drive file links)
  const urlRe = /https?:\/\/[^\s<>()"'\]]+/gi;
  while ((m = urlRe.exec(content || "")) !== null) {
    const rawUrl = m[0].replace(/[.,;!?]+$/, "");
    const driveMatch = rawUrl.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
    if (driveMatch) {
      const id = driveMatch[1];
      // Check if nearby text explicitly mentions an image file for this Drive link
      const windowStart = Math.max(0, m.index - 120);
      const nearby = (content || "").slice(windowStart, m.index + rawUrl.length + 40);
      const isExplicitImage =
        /\.(png|jpe?g|webp|gif)\b/i.test(nearby) && !/\.mp4\b/i.test(nearby);
      if (isExplicitImage) {
        const nameMatch = nearby.match(/([\w.-]+\.(?:png|jpe?g|webp|gif))/i);
        pushUnique({
          kind: "image",
          url: rawUrl,
          previewUrl: `https://drive.google.com/thumbnail?id=${id}&sz=w1200`,
          downloadUrl: `https://drive.google.com/uc?export=download&id=${id}`,
          fileName: nameMatch ? nameMatch[1] : `image_${id.slice(0, 6)}.png`,
          isDrive: true,
          driveFileId: id,
        });
      } else {
        const vidName = nearby.match(/([\w.-]+\.mp4)/i);
        const resolvedName = vidName ? vidName[1] : "Video Preview";
        pushUnique({
          kind: "video",
          url: rawUrl,
          previewUrl: `https://drive.google.com/file/d/${id}/preview`,
          streamUrls: buildVideoStreamUrls(mediaAssetId, id, ownerUserId),
          downloadUrl: buildVideoDownloadUrl(mediaAssetId, id, ownerUserId, resolvedName),
          posterUrl: mediaAssetId
            ? buildAuthenticatedMediaUrl(`/api/media/${encodeURIComponent(mediaAssetId)}/thumb`)
            : undefined,
          fileName: resolvedName,
          isDrive: true,
          driveFileId: id,
          mediaAssetId: mediaAssetId || undefined,
        });
      }
      continue;
    }

    if (IMAGE_EXT_RE.test(rawUrl)) {
      const cleanName = decodeURIComponent(rawUrl.split("?")[0].split("/").pop() || "image.png");
      pushUnique({
        kind: "image",
        url: rawUrl,
        previewUrl: rawUrl,
        downloadUrl: rawUrl,
        fileName: cleanName,
      });
    } else if (VIDEO_EXT_RE.test(rawUrl)) {
      const cleanName = decodeURIComponent(rawUrl.split("?")[0].split("/").pop() || "video.mp4");
      pushUnique({
        kind: "video",
        url: rawUrl,
        previewUrl: rawUrl,
        streamUrls: [rawUrl],
        downloadUrl: rawUrl,
        fileName: cleanName,
      });
    }
  }

  // 3. Fallback: message has an attached mediaAssetId even without a Drive URL in the text
  if (mediaAssetId && !items.some((it) => it.kind === "video")) {
    const vidName = (content || "").match(/([\w.-]+\.mp4)/i);
    const resolvedName = vidName ? vidName[1] : "Video Preview";
    const streamUrls = buildVideoStreamUrls(mediaAssetId, null, ownerUserId);
    pushUnique({
      kind: "video",
      url: streamUrls[0] || "",
      previewUrl: streamUrls[0] || "",
      streamUrls,
      downloadUrl: buildVideoDownloadUrl(mediaAssetId, null, ownerUserId, resolvedName),
      posterUrl: buildAuthenticatedMediaUrl(`/api/media/${encodeURIComponent(mediaAssetId)}/thumb`),
      fileName: resolvedName,
      mediaAssetId,
    });
  }

  return items;
}

function stripImageMarkdownLines(content: string): string {
  return content
    .replace(/!\[[^\]]*\]\(https?:\/\/[^\s)]+\)\s*/gi, "")
    .trim();
}

interface PromptRewriteInfo {
  route: "VIDEO" | "ANALYZE" | "AUTO";
  rawChars: number;
  upgradedChars: number;
  upgradedText: string;
  createdAt: string;
}

function normalizePromptCompare(text: string): string {
  return stripImageMarkdownLines(text || "")
    .replace(/^📎[^\n]*\n?/gm, "")
    .replace(/^\[Auto-Rewrite for [^\]]+\]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function matchPromptRewrites(
  mainMessages: ChatMessageDto[],
  peMessages: ChatMessageDto[]
): Record<string, PromptRewriteInfo> {
  if (!peMessages || peMessages.length === 0) return {};

  interface PePair {
    normUser: string;
    rawLen: number;
    upgradedText: string;
    route: "VIDEO" | "ANALYZE" | "AUTO";
    createdAt: string;
    ts: number;
    used: boolean;
  }

  const pairs: PePair[] = [];
  for (let i = 0; i < peMessages.length - 1; i++) {
    const u = peMessages[i];
    const a = peMessages[i + 1];
    if (u.role !== "USER" || a.role !== "ASSISTANT") continue;
    const rawBody = u.content.replace(/^\[Auto-Rewrite for ([^\]]+)\]\s*/i, "").trim();
    const targetHintMatch = u.content.match(/^\[Auto-Rewrite for ([^\]]+)\]/i);
    const targetHint = (targetHintMatch?.[1] || "").toUpperCase();

    let route: "VIDEO" | "ANALYZE" | "AUTO" = targetHint.includes("ANALYZE")
      ? "ANALYZE"
      : targetHint.includes("VIDEO")
      ? "VIDEO"
      : "AUTO";

    let upgradedText = (a.content || "").trim();
    const routeLine = upgradedText.match(/^\[?ROUTE\s*:\s*(ANALYZE|VIDEO)\]?\s*[\r\n]+([\s\S]+)$/i);
    if (routeLine) {
      route = routeLine[1].toUpperCase() as "VIDEO" | "ANALYZE";
      upgradedText = routeLine[2].trim();
    }

    const normUser = normalizePromptCompare(rawBody);
    if (!normUser || !upgradedText) continue;
    pairs.push({
      normUser,
      rawLen: rawBody.length,
      upgradedText,
      route,
      createdAt: a.createdAt || u.createdAt,
      ts: Date.parse(u.createdAt || a.createdAt) || 0,
      used: false,
    });
  }

  const out: Record<string, PromptRewriteInfo> = {};
  for (const m of mainMessages) {
    if (m.role !== "USER") continue;
    const normMain = normalizePromptCompare(m.content);
    if (!normMain) continue;
    const mainTs = Date.parse(m.createdAt) || 0;

    let bestIdx = -1;
    let bestDelta = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      if (p.used) continue;
      const textMatch =
        p.normUser === normMain ||
        (normMain.length >= 25 && p.normUser.startsWith(normMain.slice(0, 60))) ||
        (p.normUser.length >= 25 && normMain.startsWith(p.normUser.slice(0, 60))) ||
        (normMain.length >= 25 && p.normUser.includes(normMain.slice(0, 48)));
      if (!textMatch) continue;
      const delta = mainTs && p.ts ? Math.abs(p.ts - mainTs) : 0;
      if (delta <= 15 * 60 * 1000 && delta < bestDelta) {
        bestDelta = delta;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const p = pairs[bestIdx];
      p.used = true;
      out[m.id] = {
        route: p.route,
        rawChars: p.rawLen,
        upgradedChars: p.upgradedText.length,
        upgradedText: p.upgradedText,
        createdAt: p.createdAt,
      };
    }
  }
  return out;
}

function isLegacyPromptDebugMessage(m: ChatMessageDto): boolean {
  const txt = (m.content || "").trim();
  if (m.role === "USER") {
    return /^\[Auto-Rewrite for /i.test(txt);
  }
  return (
    /^\[?ROUTE\s*:\s*(VIDEO|ANALYZE)\]?/i.test(txt) ||
    /^PROMPT_ENGINEER_READY\.?$/i.test(txt)
  );
}

/**
 * Matches user messages in the Prompt Hub (`PROMPT_ENGINEER`) to the exact
 * `[Routed from Prompt Engineer → ANALYZE/VIDEO]` turn logged in Analyze or Video chats
 * so Admin sees which worker chat was chosen and can inspect/jump straight to it!
 */
function matchHubRoutedTraces(
  hubMessages: ChatMessageDto[],
  analyzeMessages: ChatMessageDto[],
  videoMessages: ChatMessageDto[]
): Record<string, PromptRewriteInfo> {
  interface RoutedEntry {
    route: "ANALYZE" | "VIDEO";
    upgradedText: string;
    createdAt: string;
    ts: number;
    used: boolean;
  }

  const entries: RoutedEntry[] = [];
  const collect = (list: ChatMessageDto[], fallbackRoute: "ANALYZE" | "VIDEO") => {
    for (const msg of list || []) {
      if (msg.role !== "USER") continue;
      const match = (msg.content || "").match(
        /^\[Routed from Prompt Engineer(?:\s*(?:→|->)\s*(ANALYZE|VIDEO))?\]\s*([\s\S]+)$/i
      );
      if (!match) continue;
      const route = (match[1]?.toUpperCase() as "ANALYZE" | "VIDEO") || fallbackRoute;
      const upgradedText = (match[2] || "").trim();
      if (!upgradedText) continue;
      entries.push({
        route,
        upgradedText,
        createdAt: msg.createdAt,
        ts: Date.parse(msg.createdAt) || 0,
        used: false,
      });
    }
  };

  collect(analyzeMessages, "ANALYZE");
  collect(videoMessages, "VIDEO");
  if (entries.length === 0) return {};

  const out: Record<string, PromptRewriteInfo> = {};
  for (const m of hubMessages) {
    if (m.role !== "USER" || isLegacyPromptDebugMessage(m)) continue;
    const rawLen = stripImageMarkdownLines(m.content || "").length;
    const mainTs = Date.parse(m.createdAt) || 0;
    let bestIdx = -1;
    let bestDelta = Number.POSITIVE_INFINITY;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.used) continue;
      // Routed message is logged right after the user sends their prompt (within -5s to +90s)
      const delta = mainTs && e.ts ? e.ts - mainTs : 0;
      if (delta >= -5000 && delta <= 120_000 && Math.abs(delta) < bestDelta) {
        bestDelta = Math.abs(delta);
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const e = entries[bestIdx];
      e.used = true;
      out[m.id] = {
        route: e.route,
        rawChars: rawLen,
        upgradedChars: e.upgradedText.length,
        upgradedText: e.upgradedText,
        createdAt: e.createdAt,
      };
    }
  }
  return out;
}

async function triggerImageDownload(url: string, fileName: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error("fetch failed");
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = fileName || "image.png";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
  } catch {
    // Fallback for cross-origin (e.g. Google Drive uc?export=download)
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName || "image.png";
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

function ChatVideoPlayerCard({ item }: { item: ExtractedMediaItem }) {
  const streamUrls =
    item.streamUrls && item.streamUrls.length > 0
      ? item.streamUrls
      : !item.isDrive && item.previewUrl
      ? [item.previewUrl]
      : [];

  const [isPlaying, setIsPlaying] = useState(false);
  const [sourceIdx, setSourceIdx] = useState(0);
  const [streamFailed, setStreamFailed] = useState(false);
  const [useIframeFallback, setUseIframeFallback] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  const activeStreamUrl = streamUrls[sourceIdx] || null;
  const hasExternalLink = Boolean(item.url && /^https?:\/\//i.test(item.url));
  const downloadHref = item.downloadUrl || activeStreamUrl || (hasExternalLink ? item.url : null);
  const downloadFileName =
    item.fileName && item.fileName !== "Video Preview" ? item.fileName : "video.mp4";

  const handleRetry = () => {
    setSourceIdx(0);
    setStreamFailed(false);
    setUseIframeFallback(false);
    setIsPlaying(true);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-700/80 bg-zinc-950/90">
      {!isPlaying ? (
        item.posterUrl && !posterFailed ? (
          <button
            type="button"
            onClick={() => setIsPlaying(true)}
            className="group relative flex w-full items-center justify-center bg-black/90"
            title="Tap to play video"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.posterUrl}
              alt={item.fileName}
              loading="lazy"
              onError={() => setPosterFailed(true)}
              className="max-h-72 w-full object-contain opacity-90 transition group-hover:opacity-100"
            />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-t from-black/75 via-black/25 to-transparent">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-indigo-600/95 text-white shadow-xl shadow-indigo-950/60 transition group-hover:scale-105 group-hover:bg-indigo-500">
                <Play className="h-5 w-5 translate-x-0.5 fill-current" />
              </div>
              <span className="rounded-full bg-black/65 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-100 backdrop-blur-sm">
                Tap to play video
              </span>
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setIsPlaying(true)}
            className="flex w-full items-center justify-between gap-3 bg-gradient-to-r from-indigo-950/70 via-zinc-900 to-zinc-950 px-3 py-3 text-left transition hover:from-indigo-900/70"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40">
                <Play className="h-4 w-4 fill-indigo-300" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-white">
                  {item.fileName}
                </div>
                <div className="text-[10px] text-zinc-400">
                  Tap to play inline HD video
                </div>
              </div>
            </div>
            <span className="shrink-0 whitespace-nowrap rounded-lg bg-indigo-600 px-2.5 py-1 text-[10px] font-semibold text-white">
              Play
            </span>
          </button>
        )
      ) : useIframeFallback && item.isDrive ? (
        <div className="aspect-[9/16] max-h-96 w-full bg-black">
          <iframe
            src={item.previewUrl}
            title={item.fileName}
            allow="autoplay; fullscreen"
            className="h-full w-full border-0"
          />
        </div>
      ) : activeStreamUrl && !streamFailed ? (
        <video
          key={activeStreamUrl}
          src={activeStreamUrl}
          poster={!posterFailed ? item.posterUrl : undefined}
          controls
          autoPlay
          playsInline
          preload="auto"
          onError={() => {
            if (sourceIdx + 1 < streamUrls.length) {
              setSourceIdx((idx) => idx + 1);
            } else {
              setStreamFailed(true);
            }
          }}
          className="max-h-[420px] w-full bg-black object-contain"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 bg-zinc-950 px-4 py-6 text-center">
          <div className="text-xs font-medium text-zinc-200">
            Could not stream video inline.
          </div>
          <div className="text-[11px] text-zinc-400">
            {item.isDrive
              ? "Check that Google Drive is connected in the Social tab, or open it directly in Drive."
              : "The video file could not be loaded."}
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleRetry}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry</span>
            </button>
            {item.isDrive && (
              <button
                type="button"
                onClick={() => setUseIframeFallback(true)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1 text-[11px] font-medium text-zinc-200 hover:border-indigo-500/50"
              >
                <Play className="h-3 w-3" />
                <span>Drive Embed</span>
              </button>
            )}
            {downloadHref && (
              <a
                href={downloadHref}
                download={downloadFileName}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25"
              >
                <Download className="h-3 w-3" />
                <span>Download</span>
              </a>
            )}
            {hasExternalLink && (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
              >
                <ExternalLink className="h-3 w-3" />
                <span>Open in Drive</span>
              </a>
            )}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-zinc-800/80 px-2.5 py-1.5 text-[10px] text-zinc-400">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
          <Film className="h-3 w-3 shrink-0 text-indigo-400" />
          <span className="truncate">{item.fileName}</span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {downloadHref && (
            <a
              href={downloadHref}
              download={downloadFileName}
              title="Download video MP4"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-200 transition hover:bg-sky-500/25 hover:text-white"
            >
              <Download className="h-2.5 w-2.5 shrink-0" />
              <span>Download</span>
            </a>
          )}
          {hasExternalLink && (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-medium text-indigo-300 transition hover:border-indigo-500/50 hover:text-indigo-200"
            >
              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              <span>Open</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function ChatMediaPreviews({
  items,
  isUser,
  onOpenImage,
}: {
  items: ExtractedMediaItem[];
  isUser: boolean;
  onOpenImage: (item: ExtractedMediaItem) => void;
}) {
  if (items.length === 0) return null;

  return (
    <div className="mt-2 space-y-2">
      {items.map((item, idx) => {
        const key = `${item.kind}-${idx}-${item.driveFileId || item.mediaAssetId || item.previewUrl}`;
        if (item.kind === "image") {
          return (
            <div
              key={key}
              className={`overflow-hidden rounded-xl border ${
                isUser
                  ? "border-white/20 bg-black/25"
                  : "border-zinc-700/80 bg-zinc-950/90"
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenImage(item)}
                className="block w-full bg-black/40 text-left"
                title="Tap to preview full image"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.previewUrl}
                  alt={item.fileName}
                  loading="lazy"
                  className="max-h-72 w-full object-contain"
                />
              </button>
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-zinc-200">
                  <ImageIcon className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                  <span className="truncate">{item.fileName}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    triggerImageDownload(item.downloadUrl || item.url, item.fileName)
                  }
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-emerald-600/90 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-emerald-500"
                >
                  <Download className="h-3 w-3" />
                  <span>Download</span>
                </button>
              </div>
            </div>
          );
        }

        return <ChatVideoPlayerCard key={key} item={item} />;
      })}
    </div>
  );
}

export function ChatsPanel({
  isAdmin,
  viewAsUserMode = false,
  controlledViewingUserId,
  onViewingUserChange,
  isViewAsActive = false,
  onOpenViewAsModal,
  user,
  onUserUpdated,
  onOpenBuyCredits,
  onNavigateTab,
  trainingProgress,
  connectorStatus,
  gpuRuntime = null,
  lastSseMessage,
  streamsByConv = {},
  flowProgressByBaseId = {},
  sseConnected = false,
  refreshSignal = 0,
  onStudioScopeChange,
}: {
  isAdmin: boolean;
  viewAsUserMode?: boolean;
  controlledViewingUserId?: string;
  onViewingUserChange?: (userId: string) => void;
  isViewAsActive?: boolean;
  onOpenViewAsModal?: () => void;
  user?: UserDto | null;
  onUserUpdated?: (u: UserDto) => void;
  onOpenBuyCredits?: () => void;
  onNavigateTab?: (tab: "chats" | "videos" | "social" | "team") => void;
  trainingProgress?: {
    status: string;
    completedChats: number;
    totalChats: number;
    currentChat?: string;
    message?: string;
  } | null;
  connectorStatus: ConnectorStatusDto | null;
  gpuRuntime?: RenderRuntimeDto | null;
  lastSseMessage: { conversationId: string; message: ChatMessageDto } | null;
  streamsByConv?: Record<string, StreamState>;
  flowProgressByBaseId?: Record<string, FlowProgressSnapshotDto>;
  sseConnected?: boolean;
  refreshSignal?: number;
  onStudioScopeChange?: (scope: StudioScope) => void;
}) {
  const showAdminUi = isAdmin && !viewAsUserMode;
  const initialUid = controlledViewingUserId || user?.id || "";
  const [selectedPlan, setSelectedPlan] = useState<"STARTER" | "PRO" | "STUDIO">("PRO");
  const [subContact, setSubContact] = useState(user?.contactInfo || "");
  const [submittingSub, setSubmittingSub] = useState(false);
  const [checkingSub, setCheckingSub] = useState(false);
  const [subNotice, setSubNotice] = useState<string | null>(null);
  const [adminUsers, setAdminUsers] = useState<UserDto[]>([]);
  const [viewingUserId, setViewingUserId] = useState<string>(initialUid);
  const [conversations, setConversations] = useState<ConversationDto[]>([]);
  const [selected, setSelected] = useState<ConversationDto | null>(null);

  useEffect(() => {
    if (!selected || !onStudioScopeChange) return;
    onStudioScopeChange(selected.chatType?.startsWith("FLOW_") ? "FLOW" : "MOTION");
  }, [selected?.id, selected?.chatType, onStudioScopeChange]);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlderMsgs, setLoadingOlderMsgs] = useState(false);
  const [totalMsgCount, setTotalMsgCount] = useState(0);
  const [promptEngMessages, setPromptEngMessages] = useState<ChatMessageDto[]>([]);
  const [analyzeTraceMessages, setAnalyzeTraceMessages] = useState<ChatMessageDto[]>([]);
  const [videoTraceMessages, setVideoTraceMessages] = useState<ChatMessageDto[]>([]);
  const [expandedRewriteIds, setExpandedRewriteIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [agyIdInput, setAgyIdInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [linking, setLinking] = useState(false);
  const [promptInput, setPromptInput] = useState("");
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [awaitingReply, setAwaitingReply] = useState(false);
  const [hydratedStatus, setHydratedStatus] = useState<string | null>(null);
  const [hydratedText, setHydratedText] = useState<string>("");
  const [waitStartedAt, setWaitStartedAt] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fullViewMessage, setFullViewMessage] = useState<ChatMessageDto | null>(null);
  const [lightboxImage, setLightboxImage] = useState<ExtractedMediaItem | null>(null);
  const [showQuickPrompts, setShowQuickPrompts] = useState(false);
  const [topPopupOpen, setTopPopupOpen] = useState(false);
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [dragOverComposer, setDragOverComposer] = useState(false);
  const [thumbModalSignal, setThumbModalSignal] = useState(0);
  const [shortsModalSignal, setShortsModalSignal] = useState(0);
  const [sheetsModalSignal, setSheetsModalSignal] = useState(0);
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [activeVoiceCfg, setActiveVoiceCfg] = useState<ElevenLabsVoiceConfigDto | null>(null);
  const [activeFlowVoiceCfg, setActiveFlowVoiceCfg] = useState<ElevenLabsVoiceConfigDto | null>(null);
  const [voiceCatalog, setVoiceCatalog] = useState<ElevenLabsVoiceDto[]>([]);
  const [flowModalOpen, setFlowModalOpen] = useState(false);
  const [flowUpgradeModalOpen, setFlowUpgradeModalOpen] = useState(false);
  const [flowConfig, setFlowConfig] = useState<UserFlowConfigDto | null>(null);
  const [savingFlowQuality, setSavingFlowQuality] = useState(false);
  const [vidiqModalOpen, setVidiqModalOpen] = useState(false);
  const [vidiqConfig, setVidiqConfig] = useState<UserVidiqConfigDto | null>(null);
  const [fetchedFlowProgress, setFetchedFlowProgress] =
    useState<FlowProgressSnapshotDto | null>(null);
  const [polledGpuRuntime, setPolledGpuRuntime] =
    useState<RenderRuntimeDto | null>(null);
  const [selectedProjectRelDir, setSelectedProjectRelDir] = useState<string | null>(null);
  const [switchingVideo, setSwitchingVideo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const voiceTargetUserId =
    isAdmin && viewingUserId && viewingUserId !== user?.id
      ? viewingUserId
      : undefined;

  useEffect(() => {
    authApi
      .getElevenLabsConfig(voiceTargetUserId)
      .then((res) => {
        setActiveVoiceCfg(res.effective);
        setActiveFlowVoiceCfg(res.flowEffective || res.effective);
        setVoiceCatalog(res.voices || []);
      })
      .catch(() => {});
  }, [user?.id, voiceTargetUserId]);

  useEffect(() => {
    authApi
      .getFlowConfig(voiceTargetUserId)
      .then((res) => setFlowConfig(res))
      .catch(() => {});
  }, [user?.id, voiceTargetUserId]);

  useEffect(() => {
    authApi
      .getVidiqConfig(voiceTargetUserId)
      .then((res) => setVidiqConfig(res))
      .catch(() => {});
  }, [user?.id, voiceTargetUserId]);

  const INITIAL_CHAT_PAGE_SIZE = 16;
  const OLDER_CHAT_PAGE_SIZE = 20;
  const TRACE_CHAT_LIMIT = 30;

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  const viewingUserIdRef = useRef<string>(initialUid);
  const selectedProjectScopeRef = useRef<string>("");
  const selectedProjectRelDirRef = useRef<string | null>(null);
  const olderCursorRef = useRef<{ beforeCreatedAt: string; beforeId: string } | null>(null);
  const loadingOlderRef = useRef<boolean>(false);
  const pendingScrollRestoreRef = useRef<{ prevScrollHeight: number; prevScrollTop: number } | null>(null);
  const lastBottomMsgIdRef = useRef<string | null>(null);
  const forceInstantBottomRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isAdmin || !controlledViewingUserId) return;
    if (viewingUserIdRef.current !== controlledViewingUserId) {
      viewingUserIdRef.current = controlledViewingUserId;
      setViewingUserId(controlledViewingUserId);
      setError(null);
      loadUserChat("PROMPT_ENGINEER", controlledViewingUserId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, controlledViewingUserId]);

  useEffect(() => {
    if (!viewAsUserMode || !selected) return;
    const inFlow = Boolean(selected.chatType?.startsWith("FLOW_"));
    const isAlreadyFrontDoor =
      selected.chatType === "PROMPT_ENGINEER" || selected.chatType === "FLOW_PROMPT";
    if (!isAlreadyFrontDoor) {
      const targetHub = conversations.find((c) =>
        inFlow ? c.chatType === "FLOW_PROMPT" : c.chatType === "PROMPT_ENGINEER"
      );
      if (targetHub) {
        openConversation(targetHub, targetHub.userId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewAsUserMode]);

  const selectedStream = selected ? streamsByConv[selected.id] ?? null : null;

  function isConversationRunning(conv: ConversationDto): boolean {
    const live = streamsByConv[conv.id];
    if (live !== undefined) return live.running;
    return conv.runState === "RUNNING";
  }

  async function loadUserChat(
    preferType?:
      | "VIDEO"
      | "ANALYZE"
      | "PROMPT_ENGINEER"
      | "FLOW_PROMPT"
      | "FLOW_ANALYZE"
      | "FLOW_VIDEO",
    targetUserId?: string
  ) {
    setLoading(true);
    try {
      const uid = targetUserId ?? viewingUserIdRef.current ?? viewingUserId ?? user?.id ?? "";
      if (uid) {
        viewingUserIdRef.current = uid;
      }
      const list =
        isAdmin && uid && uid !== user?.id
          ? await conversationsApi.listForUserAdmin(uid)
          : await conversationsApi.list();
      // Ignore stale response if Admin already switched to another channel mid-request
      if (uid && viewingUserIdRef.current && viewingUserIdRef.current !== uid) {
        return;
      }
      setConversations(list);
      setPromptEngMessages([]);
      setAnalyzeTraceMessages([]);
      setVideoTraceMessages([]);
      setExpandedRewriteIds({});
      setFetchedFlowProgress(null);
      setSelectedProjectRelDir(null);
      selectedProjectRelDirRef.current = null;
      selectedProjectScopeRef.current = "";
      if (list.length > 0) {
        const target =
          (preferType && list.find((c) => (c.chatType || "VIDEO") === preferType)) ||
          list.find((c) => c.chatType === "PROMPT_ENGINEER") ||
          list.find((c) => (c.chatType || "VIDEO") === "VIDEO") ||
          list[0];
        await openConversation(target, uid, true, list);
      } else {
        activeConvIdRef.current = null;
        setSelected(null);
        setMessages([]);
        setHasMoreOlder(false);
        setTotalMsgCount(0);
        olderCursorRef.current = null;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load chat");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isAdmin) {
      adminUsersApi
        .list()
        .then((u) => {
          setAdminUsers(u);
          if (!viewingUserIdRef.current && user?.id) {
            viewingUserIdRef.current = user.id;
            setViewingUserId(user.id);
          }
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, user?.id]);

  async function sendScriptToVideoStudio(scriptContent: string) {
    const inFlowMode = Boolean(selected?.chatType?.startsWith("FLOW_"));
    const targetType = inFlowMode ? "FLOW_VIDEO" : "VIDEO";
    const videoConv = conversations.find((c) => (c.chatType || "VIDEO") === targetType);
    if (!videoConv) return;
    await openConversation(videoConv, videoConv.userId);
    const handoffPrompt = inFlowMode
      ? `Generate the 6-8s scene-by-scene Google Flow Image-to-Video Reel (locked character & dress consistency, full-body smooth motion, varied camera angles) using this approved 6-8s script:\n\n${scriptContent.trim()}`
      : `Create a new 9:16 viral Short/Reel using this approved script & analysis from Script & Analyze:\n\n${scriptContent.trim()}`;
    setPromptInput(handoffPrompt);
    setHandoffNotice(
      inFlowMode
        ? "6–8s script loaded into Google Flow Video Director — review or tap Send!"
        : "Script loaded into Video Studio — review or tap Send to start rendering!"
    );
    setTimeout(() => setHandoffNotice(null), 5000);
    setTimeout(() => textareaRef.current?.focus(), 80);
  }

  useEffect(() => {
    loadUserChat();
  }, []);

  async function openConversation(
    conv: ConversationDto,
    explicitUserId?: string,
    skipListRefresh = false,
    knownList?: ConversationDto[]
  ) {
    const ownerUid =
      explicitUserId || conv.userId || viewingUserIdRef.current || user?.id || "";
    activeConvIdRef.current = conv.id;
    setSelected(conv);
    setError(null);
    // Prefer authoritative live SSE state for THIS exact conversation over cached runState!
    const live = streamsByConv[conv.id];
    const runningNow = live !== undefined ? live.running : conv.runState === "RUNNING";
    if (runningNow) {
      setAwaitingReply(true);
      setHydratedStatus(live?.status || conv.liveStatus || "Antigravity is working...");
      setHydratedText(live?.text || conv.liveText || "");
      setWaitStartedAt(live?.startedAt || conv.liveStartedAt || Date.now());
    } else {
      setAwaitingReply(false);
      setHydratedStatus(null);
      setHydratedText("");
      setWaitStartedAt(null);
    }
    setLoadingMsgs(true);
    setHasMoreOlder(false);
    setLoadingOlderMsgs(false);
    setTotalMsgCount(0);
    olderCursorRef.current = null;
    loadingOlderRef.current = false;
    pendingScrollRestoreRef.current = null;
    lastBottomMsgIdRef.current = null;
    forceInstantBottomRef.current = true;
    try {
      const listPromise = skipListRefresh
        ? Promise.resolve(null)
        : isAdmin && ownerUid && ownerUid !== user?.id
        ? conversationsApi.listForUserAdmin(ownerUid)
        : conversationsApi.list();
      const candidateList = knownList || conversations;
      const isFlowConv = Boolean(conv.chatType?.startsWith("FLOW_"));
      const nextScopeKey = `${ownerUid}:${isFlowConv ? "FLOW" : "MOTION"}`;
      if (selectedProjectScopeRef.current !== nextScopeKey) {
        selectedProjectScopeRef.current = nextScopeKey;
        selectedProjectRelDirRef.current = null;
        setSelectedProjectRelDir(null);
        setFetchedFlowProgress(null);
      }
      const activeRelToFetch = selectedProjectRelDirRef.current;
      const isMainConv =
        (conv.chatType || "VIDEO") === "VIDEO" || conv.chatType === "FLOW_VIDEO";
      const isHubConv =
        conv.chatType === "PROMPT_ENGINEER" || conv.chatType === "FLOW_PROMPT";
      const peType = isFlowConv ? "FLOW_PROMPT" : "PROMPT_ENGINEER";
      const anType = isFlowConv ? "FLOW_ANALYZE" : "ANALYZE";
      const vidType = isFlowConv ? "FLOW_VIDEO" : "VIDEO";
      const knownPeConv =
        isAdmin && isMainConv
          ? candidateList.find(
              (c) => c.chatType === peType && c.userId === conv.userId
            ) || null
          : null;
      const knownAnalyzeConv =
        isAdmin && (isHubConv || conv.chatType !== anType)
          ? candidateList.find(
              (c) => c.chatType === anType && c.userId === conv.userId
            ) || null
          : null;
      const knownVideoConv =
        isAdmin && isHubConv
          ? candidateList.find(
              (c) => (c.chatType || "VIDEO") === vidType && c.userId === conv.userId
            ) || null
          : null;

      const pePromise = knownPeConv
        ? conversationsApi.messages(knownPeConv.id, TRACE_CHAT_LIMIT).catch(() => null)
        : Promise.resolve(null);
      const analyzeTracePromise = knownAnalyzeConv
        ? conversationsApi.messages(knownAnalyzeConv.id, TRACE_CHAT_LIMIT).catch(() => null)
        : Promise.resolve(null);
      const videoTracePromise = knownVideoConv
        ? conversationsApi.messages(knownVideoConv.id, TRACE_CHAT_LIMIT).catch(() => null)
        : Promise.resolve(null);
      const flowProgressPromise = conversationsApi
        .flowProgress(conv.id, activeRelToFetch)
        .catch(() => null);

      const [
        fetchedPage,
        freshList,
        peFetched,
        analyzeTraceFetched,
        videoTraceFetched,
        flowProgressRes,
      ] = await Promise.all([
        conversationsApi.messagesPage(conv.id, { limit: INITIAL_CHAT_PAGE_SIZE }),
        listPromise.catch(() => null),
        pePromise,
        analyzeTracePromise,
        videoTracePromise,
        flowProgressPromise,
      ]);
      // Guard against stale async response if user already switched tabs or channels
      const sameChannel =
        !viewingUserIdRef.current || !ownerUid || viewingUserIdRef.current === ownerUid;
      if (activeConvIdRef.current === conv.id && sameChannel) {
        const initialMsgs = Array.isArray(fetchedPage?.messages) ? fetchedPage.messages : [];
        setMessages(initialMsgs);
        const more = Boolean(fetchedPage?.hasMore);
        setHasMoreOlder(more);
        setTotalMsgCount(Number(fetchedPage?.totalCount ?? initialMsgs.length));
        olderCursorRef.current =
          more && fetchedPage?.nextBeforeCreatedAt && fetchedPage?.nextBeforeId
            ? {
                beforeCreatedAt: fetchedPage.nextBeforeCreatedAt,
                beforeId: fetchedPage.nextBeforeId,
              }
            : null;
        if (selectedProjectRelDirRef.current === activeRelToFetch) {
          setFetchedFlowProgress(
            flowProgressRes?.available ? flowProgressRes.progress : null
          );
        }
        if (peFetched) {
          setPromptEngMessages(peFetched);
        } else if (isAdmin && isMainConv && freshList) {
          const freshPe = freshList.find(
            (c) => c.chatType === peType && c.userId === conv.userId
          );
          if (freshPe) {
            conversationsApi
              .messages(freshPe.id, TRACE_CHAT_LIMIT)
              .then((msgs) => {
                if (activeConvIdRef.current === conv.id) setPromptEngMessages(msgs);
              })
              .catch(() => {});
          }
        }
        setAnalyzeTraceMessages(analyzeTraceFetched || []);
        if (videoTraceFetched) {
          setVideoTraceMessages(videoTraceFetched);
        } else if (!isHubConv) {
          setVideoTraceMessages([]);
        }
        if (freshList) {
          setConversations(freshList);
          const freshConv = freshList.find((c) => c.id === conv.id);
          if (freshConv) {
            setSelected(freshConv);
            const liveAfter = streamsByConv[freshConv.id];
            const stillRunning =
              liveAfter !== undefined
                ? liveAfter.running
                : freshConv.runState === "RUNNING";
            if (!stillRunning) {
              setAwaitingReply(false);
              setHydratedStatus(null);
              setHydratedText("");
              setWaitStartedAt(null);
            } else {
              setAwaitingReply(true);
              setHydratedStatus(
                liveAfter?.status || freshConv.liveStatus || "Antigravity is working..."
              );
              setHydratedText(liveAfter?.text || freshConv.liveText || "");
              if (liveAfter?.startedAt || freshConv.liveStartedAt) {
                setWaitStartedAt(liveAfter?.startedAt || freshConv.liveStartedAt || Date.now());
              }
            }
          }
        }
      }
    } catch (err) {
      if (activeConvIdRef.current === conv.id) {
        setError(err instanceof Error ? err.message : "Failed to load messages");
      }
    } finally {
      if (activeConvIdRef.current === conv.id) {
        setLoadingMsgs(false);
      }
    }
  }

  useEffect(() => {
    if (!lastSseMessage) return;
    if (lastSseMessage.message.role === "ASSISTANT") {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === lastSseMessage.conversationId
            ? { ...c, runState: "IDLE" }
            : c
        )
      );
    }
    if (!selected) return;
    if (isAdmin) {
      const selFlow = Boolean(selected.chatType?.startsWith("FLOW_"));
      const peConv = conversations.find(
        (c) =>
          c.chatType === (selFlow ? "FLOW_PROMPT" : "PROMPT_ENGINEER") &&
          c.userId === selected.userId
      );
      if (peConv && lastSseMessage.conversationId === peConv.id) {
        setPromptEngMessages((prev) =>
          prev.some((m) => m.id === lastSseMessage.message.id)
            ? prev
            : [...prev, lastSseMessage.message]
        );
      }
      const anConv = conversations.find(
        (c) =>
          c.chatType === (selFlow ? "FLOW_ANALYZE" : "ANALYZE") &&
          c.userId === selected.userId
      );
      if (anConv && lastSseMessage.conversationId === anConv.id) {
        setAnalyzeTraceMessages((prev) =>
          prev.some((m) => m.id === lastSseMessage.message.id)
            ? prev
            : [...prev, lastSseMessage.message]
        );
      }
      const vidConv = conversations.find(
        (c) =>
          (c.chatType || "VIDEO") === (selFlow ? "FLOW_VIDEO" : "VIDEO") &&
          c.userId === selected.userId
      );
      if (vidConv && lastSseMessage.conversationId === vidConv.id) {
        setVideoTraceMessages((prev) =>
          prev.some((m) => m.id === lastSseMessage.message.id)
            ? prev
            : [...prev, lastSseMessage.message]
        );
      }
    }
    if (lastSseMessage.conversationId === selected.id) {
      setMessages((prev) =>
        prev.some((m) => m.id === lastSseMessage.message.id)
          ? prev
          : [...prev, lastSseMessage.message]
      );
      if (lastSseMessage.message.role === "ASSISTANT") {
        setAwaitingReply(false);
        setWaitStartedAt(null);
      }
    }
  }, [lastSseMessage, selected, isAdmin, conversations]);

  // Keep conversations[] runState in sync with per-conversation live SSE updates so switching tabs never shows stale "working" state!
  useEffect(() => {
    const entries = Object.values(streamsByConv);
    if (entries.length === 0) return;
    setConversations((prev) => {
      let changed = false;
      const next = prev.map((c) => {
        const s = streamsByConv[c.id];
        if (!s) return c;
        const desiredState: "IDLE" | "RUNNING" = s.running ? "RUNNING" : "IDLE";
        if (c.runState !== desiredState) {
          changed = true;
          return {
            ...c,
            runState: desiredState,
            liveStatus: s.running ? s.status ?? c.liveStatus : null,
            liveText: s.running ? s.text ?? c.liveText : null,
          };
        }
        return c;
      });
      return changed ? next : prev;
    });
  }, [streamsByConv]);

  useEffect(() => {
    if (!selected || !selectedStream) return;
    if (selectedStream.running) {
      setAwaitingReply(true);
      if (selectedStream.startedAt) setWaitStartedAt(selectedStream.startedAt);
    } else {
      setAwaitingReply(false);
      setHydratedStatus(null);
      setHydratedText("");
      setWaitStartedAt(null);
    }
  }, [selectedStream, selected]);

  const isStreamingHere = Boolean(selected) && awaitingReply;

  const [refreshingChat, setRefreshingChat] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    if (refreshSignal > 0) {
      if (selected) {
        refreshActiveConversation();
      } else {
        loadUserChat();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  const isSubscribedFlag = isAdmin || !user || user.subscribed !== false;
  useEffect(() => {
    if (isSubscribedFlag && !selected) {
      loadUserChat();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSubscribedFlag]);

  // Fallback poll while brand-new user's 3 AI chats are training post-payment
  const isTrainingStudio =
    !isAdmin && Boolean(user) && user?.studioTrainingStatus === "TRAINING";
  useEffect(() => {
    if (!isTrainingStudio) return;
    const timer = setInterval(async () => {
      try {
        const me = await authApi.me();
        onUserUpdated?.(me);
        if (me.studioTrainingStatus === "READY") {
          await loadUserChat();
        }
      } catch {
        // ignore transient poll error
      }
    }, 2500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTrainingStudio]);

  async function refreshActiveConversation() {
    if (!selected) {
      await loadUserChat();
      return;
    }
    setRefreshingChat(true);
    try {
      const uid = selected.userId || viewingUserIdRef.current || viewingUserId;
      const list =
        isAdmin && uid && uid !== user?.id
          ? await conversationsApi.listForUserAdmin(uid)
          : await conversationsApi.list();
      if (uid && viewingUserIdRef.current && viewingUserIdRef.current !== uid) {
        return;
      }
      setConversations(list);
      const fresh = list.find((c) => c.id === selected.id) || list[0];
      if (fresh) {
        await openConversation(fresh, uid, true, list);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh chat");
    } finally {
      setRefreshingChat(false);
    }
  }

  useEffect(() => {
    if (!isStreamingHere || !selected) return;
    const convId = selected.id;
    const ownerUid = selected.userId || viewingUserIdRef.current || viewingUserId;
    const poll = setInterval(async () => {
      try {
        const listPromise =
          isAdmin && ownerUid && ownerUid !== user?.id
            ? conversationsApi.listForUserAdmin(ownerUid)
            : conversationsApi.list();
        const pinnedRelAtStart = selectedProjectRelDirRef.current;
        const [list, latestPage, fpRes] = await Promise.all([
          listPromise,
          conversationsApi.messagesPage(convId, { limit: INITIAL_CHAT_PAGE_SIZE }),
          conversationsApi.flowProgress(convId, pinnedRelAtStart).catch(() => null),
        ]);
        if (activeConvIdRef.current !== convId) return;
        if (ownerUid && viewingUserIdRef.current && viewingUserIdRef.current !== ownerUid) return;
        if (
          fpRes?.available &&
          fpRes.progress &&
          selectedProjectRelDirRef.current === pinnedRelAtStart
        ) {
          setFetchedFlowProgress(fpRes.progress);
        }
        setConversations(list);
        const fresh = list.find((c) => c.id === convId);
        if (fresh) {
          setSelected(fresh);
          if (fresh.runState !== "RUNNING") {
            setAwaitingReply(false);
            setHydratedStatus(null);
            setHydratedText("");
            setWaitStartedAt(null);
          }
        }
        const latest = Array.isArray(latestPage?.messages) ? latestPage.messages : [];
        if (typeof latestPage?.totalCount === "number") {
          setTotalMsgCount(latestPage.totalCount);
        }
        setMessages((prev) => {
          if (latest.length === 0) return prev;
          const byId = new Map(prev.map((m) => [m.id, m]));
          let added = false;
          for (const item of latest) {
            if (!byId.has(item.id)) {
              added = true;
            }
            byId.set(item.id, item);
          }
          if (!added) return prev;
          const merged = Array.from(byId.values()).sort((a, b) => {
            const cmp = String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
            return cmp !== 0 ? cmp : String(a.id || "").localeCompare(String(b.id || ""));
          });
          const lastMsg = merged[merged.length - 1];
          if (lastMsg?.role === "ASSISTANT") {
            setAwaitingReply(false);
            setWaitStartedAt(null);
          }
          return merged;
        });
      } catch {
        // ignore transient errors
      }
    }, 4000);
    return () => clearInterval(poll);
  }, [isStreamingHere, selected?.id, isAdmin, viewingUserId, user?.id]);

  // Keep live GPU speed fresh while a video is running (backup in case SSE reconnects or user returns to chat)
  useEffect(() => {
    if (!isStreamingHere && !conversations.some((c) => c.runState === "RUNNING")) return;
    let cancelled = false;
    const syncRuntime = () => {
      connectorApi
        .renderRuntime()
        .then((rt) => {
          if (!cancelled) setPolledGpuRuntime(rt);
        })
        .catch(() => {});
    };
    syncRuntime();
    const id = setInterval(syncRuntime, 15000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [isStreamingHere, selected?.id, conversations]);

  // If a Google Flow or active Motion Studio chat is open while live workspace progress is still warming up
  // (e.g. immediately after a server restart), retry on-demand pull until synced.
  useEffect(() => {
    if (!selected) return;
    const isFlowSel = Boolean(selected.chatType?.startsWith("FLOW_"));
    if (!isFlowSel && messages.length === 0) return;
    const baseId = (selected.agyConversationId || "").replace(
      /^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/,
      ""
    );
    const storeKey = baseId ? (isFlowSel ? baseId : `motion:${baseId}`) : "";
    if (fetchedFlowProgress || (storeKey && flowProgressByBaseId[storeKey])) return;
    const convId = selected.id;
    const maxAttempts = isFlowSel ? 5 : 2;
    let cancelled = false;
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts += 1;
      if (cancelled || attempts > maxAttempts) {
        clearInterval(timer);
        return;
      }
      try {
        const pinnedRelAtStart = selectedProjectRelDirRef.current;
        const res = await conversationsApi.flowProgress(convId, pinnedRelAtStart);
        if (
          !cancelled &&
          activeConvIdRef.current === convId &&
          selectedProjectRelDirRef.current === pinnedRelAtStart &&
          res?.available &&
          res.progress
        ) {
          setFetchedFlowProgress(res.progress);
          clearInterval(timer);
        }
      } catch {
        // ignore transient errors
      }
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    selected?.id,
    selected?.chatType,
    selected?.agyConversationId,
    messages.length,
    fetchedFlowProgress,
    flowProgressByBaseId,
  ]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 56), 200)}px`;
  }, [promptInput]);

  async function loadOlderMessages() {
    const convId = activeConvIdRef.current;
    const cursor = olderCursorRef.current;
    if (!convId || !cursor || loadingOlderRef.current || !hasMoreOlder) return;
    loadingOlderRef.current = true;
    setLoadingOlderMsgs(true);
    try {
      const page = await conversationsApi.messagesPage(convId, {
        limit: OLDER_CHAT_PAGE_SIZE,
        beforeCreatedAt: cursor.beforeCreatedAt,
        beforeId: cursor.beforeId,
      });
      if (activeConvIdRef.current !== convId) return;
      const olderChunk = Array.isArray(page?.messages) ? page.messages : [];
      const el = messagesContainerRef.current;
      if (el && olderChunk.length > 0) {
        pendingScrollRestoreRef.current = {
          prevScrollHeight: el.scrollHeight,
          prevScrollTop: el.scrollTop,
        };
      }
      if (olderChunk.length > 0) {
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const uniqueOlder = olderChunk.filter((m) => !existingIds.has(m.id));
          if (uniqueOlder.length === 0) return prev;
          return [...uniqueOlder, ...prev];
        });
      }
      const more = Boolean(page?.hasMore) && olderChunk.length > 0;
      setHasMoreOlder(more);
      if (typeof page?.totalCount === "number") {
        setTotalMsgCount(page.totalCount);
      }
      olderCursorRef.current =
        more && page?.nextBeforeCreatedAt && page?.nextBeforeId
          ? {
              beforeCreatedAt: page.nextBeforeCreatedAt,
              beforeId: page.nextBeforeId,
            }
          : null;
    } catch {
      // Non-fatal: user can scroll up or tap "Load older messages" again
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlderMsgs(false);
    }
  }

  function handleMessagesScroll() {
    const el = messagesContainerRef.current;
    if (!el || loadingMsgs || loadingOlderRef.current || !hasMoreOlder) return;
    if (el.scrollTop <= 140) {
      loadOlderMessages();
    }
  }

  // Strictly lock scroll position when older messages prepend at the top (zero jump!)
  useLayoutEffect(() => {
    const pending = pendingScrollRestoreRef.current;
    const el = messagesContainerRef.current;
    if (pending && el) {
      const delta = el.scrollHeight - pending.prevScrollHeight;
      el.scrollTop = pending.prevScrollTop + delta;
      pendingScrollRestoreRef.current = null;
    }
  }, [messages]);

  // Smart bottom scroll: instant on initial open, smooth on new bottom message or streaming near bottom,
  // and NEVER fights the user when they scroll up to load older chunks!
  useEffect(() => {
    const newestId = messages.length > 0 ? messages[messages.length - 1].id : null;
    if (forceInstantBottomRef.current && !loadingMsgs) {
      forceInstantBottomRef.current = false;
      lastBottomMsgIdRef.current = newestId;
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
      return;
    }
    if (newestId && newestId !== lastBottomMsgIdRef.current) {
      lastBottomMsgIdRef.current = newestId;
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    if (isStreamingHere || selectedStream?.text) {
      const el = messagesContainerRef.current;
      const nearBottom =
        !el || el.scrollHeight - el.scrollTop - el.clientHeight < 260;
      if (nearBottom) {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
      }
    }
  }, [messages, loadingMsgs, selectedStream?.text, isStreamingHere]);

  useEffect(() => {
    if (!topPopupOpen && !toolsSheetOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setTopPopupOpen(false);
        setToolsSheetOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [topPopupOpen, toolsSheetOpen]);

  function attachFiles(files: File[], sourceLabel?: string) {
    if (files.length === 0) return;
    const next: PendingAttachment[] = files.map((file, idx) => {
      let normalized = file;
      if (!file.name || /^image\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
        const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
        const stamp = new Date()
          .toTimeString()
          .slice(0, 8)
          .replace(/:/g, "");
        normalized = new File(
          [file],
          `pasted-image-${stamp}${files.length > 1 ? `-${idx + 1}` : ""}.${ext}`,
          { type: file.type || "image/png" }
        );
      }
      return {
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}`,
        file: normalized,
        previewUrl: normalized.type.startsWith("image/")
          ? URL.createObjectURL(normalized)
          : null,
      };
    });
    setPendingFiles((prev) => [...prev, ...next].slice(0, 5));
    if (sourceLabel) {
      setHandoffNotice(
        `${sourceLabel}: ${next.length} image${next.length > 1 ? "s" : ""} attached — ready to send!`
      );
      setTimeout(() => setHandoffNotice(null), 3200);
    }
  }

  function handleFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    attachFiles(files);
    e.target.value = "";
  }

  function handleComposerPaste(e: React.ClipboardEvent) {
    const dt = e.clipboardData;
    if (!dt) return;
    const imageFiles: File[] = [];
    if (dt.items && dt.items.length > 0) {
      for (let i = 0; i < dt.items.length; i++) {
        const item = dt.items[i];
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
    }
    if (imageFiles.length === 0 && dt.files && dt.files.length > 0) {
      for (let i = 0; i < dt.files.length; i++) {
        const f = dt.files[i];
        if (f.type.startsWith("image/")) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      const plainText = dt.getData("text/plain") || "";
      if (!plainText.trim()) {
        e.preventDefault();
      }
      attachFiles(imageFiles, "Pasted from clipboard");
    }
  }

  async function handlePasteImageButton() {
    if (!pcOnline || sending) return;
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.read === "function"
      ) {
        const clipItems = await navigator.clipboard.read();
        const extracted: File[] = [];
        for (const clipItem of clipItems) {
          const imgType = clipItem.types.find((t) => t.startsWith("image/"));
          if (imgType) {
            const blob = await clipItem.getType(imgType);
            const ext = (imgType.split("/")[1] || "png").replace("jpeg", "jpg");
            extracted.push(new File([blob], `image.${ext}`, { type: imgType }));
          }
        }
        if (extracted.length > 0) {
          attachFiles(extracted, "Pasted from clipboard");
          textareaRef.current?.focus();
          return;
        }
        setHandoffNotice(
          "No image found in clipboard — copy any image/screenshot first, then tap Paste or press Ctrl+V."
        );
        setTimeout(() => setHandoffNotice(null), 4000);
        textareaRef.current?.focus();
        return;
      }
    } catch {
      // Clipboard read permission denied or unsupported — guide user to Ctrl+V
    }
    textareaRef.current?.focus();
    setHandoffNotice(
      "Press Ctrl+V (or long-press Paste) inside the input box to paste a copied image."
    );
    setTimeout(() => setHandoffNotice(null), 4000);
  }

  function handleComposerDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOverComposer(false);
    if (!pcOnline || sending) return;
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) {
      attachFiles(files, "Dropped");
    }
  }

  function removePendingFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  async function handleAdminLink(
    e?: React.FormEvent,
    opts?: { reassign?: boolean; replaceExisting?: boolean }
  ) {
    if (e) e.preventDefault();
    if (!agyIdInput.trim()) return;
    setLinking(true);
    setError(null);
    const targetUserId = viewingUserId || user?.id;
    const targetUser = adminUsers.find((u) => u.id === targetUserId) || user;
    try {
      await conversationsApi.link({
        agyConversationId: agyIdInput.trim(),
        title:
          titleInput.trim() ||
          (targetUser
            ? `${targetUser.channelName || targetUser.username} Chat`
            : undefined),
        userId: targetUserId,
        reassign: opts?.reassign,
        replaceExisting: opts?.replaceExisting,
      });
      setAgyIdInput("");
      setTitleInput("");
      await loadUserChat("VIDEO", targetUserId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to link chat");
    } finally {
      setLinking(false);
    }
  }

  async function submitPrompt(overrideText?: string) {
    const rawText = typeof overrideText === "string" ? overrideText : promptInput;
    const useOverride = typeof overrideText === "string";
    if (
      !selected ||
      (!rawText.trim() && (useOverride || pendingFiles.length === 0)) ||
      sending
    ) {
      return;
    }
    const wasAlreadyWorking = isStreamingHere;
    const text = rawText.trim();
    const filesToSend = useOverride ? [] : [...pendingFiles];
    setSending(true);
    setError(null);
    try {
      const uploadedRefs: ChatAttachmentRef[] = [];
      for (const item of filesToSend) {
        const ref = await conversationsApi.uploadAttachment(
          selected.id,
          item.file
        );
        uploadedRefs.push(ref);
      }

      const res = await conversationsApi.sendMessage(
        selected.id,
        text,
        uploadedRefs
      );
      if (!useOverride) {
        setPromptInput("");
        filesToSend.forEach((f) => {
          if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
        });
        setPendingFiles([]);
      }
      setAwaitingReply(true);
      const sentConvId = selected.id;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === sentConvId
            ? { ...c, runState: "RUNNING", liveStartedAt: Date.now() }
            : c
        )
      );
      if (!wasAlreadyWorking) {
        setWaitStartedAt(Date.now());
      } else {
        setHydratedStatus("Follow-up queued — will run right after current step...");
      }
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send prompt");
      if (!wasAlreadyWorking) {
        setAwaitingReply(false);
        setWaitStartedAt(null);
      }
    } finally {
      setSending(false);
    }
  }

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    submitPrompt();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      const isTouch =
        typeof window !== "undefined" &&
        window.matchMedia("(pointer: coarse)").matches;
      if (!isTouch) {
        e.preventDefault();
        submitPrompt();
      }
    }
  }

  function applyQuickPrompt(template: string) {
    setPromptInput((prev) => (prev.trim() ? `${prev}\n${template}` : template));
    textareaRef.current?.focus();
  }

  async function handleChangeFlowDownloadQuality(next: "720P" | "1080P") {
    if (savingFlowQuality) return;
    const current = flowConfig?.downloadQuality === "1080P" ? "1080P" : "720P";
    if (current === next) return;
    setSavingFlowQuality(true);
    try {
      const updated = await authApi.updateFlowConfig(
        { downloadQuality: next },
        voiceTargetUserId
      );
      setFlowConfig(updated);
      setHandoffNotice(
        next === "1080P"
          ? "Flow clip download set to 1080p HD Upscaled (takes +30–60s extra per clip)."
          : "Flow clip download set to 720p Original (instant download; final master still 1080p)."
      );
      setTimeout(() => setHandoffNotice(null), 4500);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update Flow clip download quality"
      );
    } finally {
      setSavingFlowQuality(false);
    }
  }

  async function copyText(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  }

  async function handleStopChat() {
    if (!selected || stopping) return;
    setStopping(true);
    setError(null);
    try {
      await conversationsApi.stop(selected.id);
      setAwaitingReply(false);
      setHydratedStatus(null);
      setHydratedText("");
      setWaitStartedAt(null);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selected.id
            ? { ...c, runState: "IDLE", liveStatus: null, liveText: null }
            : c
        )
      );
      setHandoffNotice("Chat generation stopped.");
      setTimeout(() => setHandoffNotice(null), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to stop chat");
    } finally {
      setStopping(false);
    }
  }

  async function handleUndoLastTurn() {
    if (!selected || undoing) return;
    const ok = window.confirm(
      "Undo last turn? Your last prompt and its reply will be removed from this chat, and your prompt will be placed back in the input box to edit."
    );
    if (!ok) return;
    setUndoing(true);
    setError(null);
    try {
      const res = await conversationsApi.undoLast(selected.id);
      const delSet = new Set(res.deletedIds || []);
      if (delSet.size > 0) {
        setMessages((prev) => prev.filter((m) => !delSet.has(m.id)));
      }
      setAwaitingReply(false);
      setHydratedStatus(null);
      setHydratedText("");
      setWaitStartedAt(null);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selected.id
            ? { ...c, runState: "IDLE", liveStatus: null, liveText: null }
            : c
        )
      );
      if (res.restoredPrompt) {
        setPromptInput(res.restoredPrompt);
        setTimeout(() => textareaRef.current?.focus(), 60);
      }
      setHandoffNotice(
        res.restoredPrompt
          ? "Undid last turn — your prompt is back in the input box."
          : "Undid last turn."
      );
      setTimeout(() => setHandoffNotice(null), 4500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to undo last turn");
    } finally {
      setUndoing(false);
    }
  }

  const pcOnline = Boolean(connectorStatus?.online);

  const MIN_CREDITS_FOR_ONE_VIDEO = 350;
  const isSubscribed = isAdmin || !user || user.subscribed !== false;
  const isAnyTurnRunning =
    sending ||
    awaitingReply ||
    Object.values(streamsByConv).some((s) => Boolean(s?.running));
  const currentCreditBalance = user?.creditBalance ?? 0;
  const isBelowOneVideoCredits =
    !showAdminUi &&
    Boolean(user) &&
    user?.role !== "ADMIN" &&
    currentCreditBalance < MIN_CREDITS_FOR_ONE_VIDEO &&
    !isAnyTurnRunning;
  const showUpgradeGate = Boolean(user) && (!isSubscribed || isBelowOneVideoCredits);

  async function handleSubscribeRequest() {
    setSubmittingSub(true);
    setError(null);
    setSubNotice(null);
    try {
      const updated = await authApi.requestSubscription(
        selectedPlan,
        subContact.trim() || undefined
      );
      onUserUpdated?.(updated);
      setSubNotice(
        `Subscription request for ${selectedPlan} plan sent! Admin will activate your AI Studio Chat shortly.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit request");
    } finally {
      setSubmittingSub(false);
    }
  }

  async function handleRefreshSubStatus() {
    setCheckingSub(true);
    try {
      const me = await authApi.me();
      onUserUpdated?.(me);
      if (me.subscribed && (me.role === "ADMIN" || (me.creditBalance ?? 0) >= MIN_CREDITS_FOR_ONE_VIDEO)) {
        await loadUserChat();
      }
    } catch {
      // ignore
    } finally {
      setCheckingSub(false);
    }
  }

  if (showUpgradeGate && user) {
    const isDepletedReturningUser = isSubscribed && isBelowOneVideoCredits;
    const creditsProgressPct = Math.min(
      100,
      Math.max(4, Math.round((currentCreditBalance / 400) * 100))
    );
    return (
      <div className="h-full overflow-y-auto px-3 py-4 pb-12">
        <div className="mx-auto max-w-lg space-y-3">
          {isDepletedReturningUser ? (
            <div className="rounded-3xl border border-amber-300/30 bg-gradient-to-br from-[#141728] via-[#0E1120] to-[#0A0C16] p-4 shadow-2xl shadow-black/60">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-300/35 bg-gradient-to-br from-amber-300/20 to-rose-500/20 text-amber-200">
                    <Crown className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-200">
                        <Lock className="h-2.5 w-2.5 shrink-0" />
                        Upgrade Required
                      </span>
                      <span className="whitespace-nowrap font-mono text-[10px] font-semibold text-amber-200/90">
                        {currentCreditBalance.toLocaleString()} / 400 cr
                      </span>
                    </div>
                    <h2 className="mt-1.5 text-sm font-bold text-white">
                      Not Enough Credits to Generate a Video
                    </h2>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                      You have{" "}
                      <strong className="text-amber-200">
                        {currentCreditBalance.toLocaleString()} cr
                      </strong>{" "}
                      left — 1 complete HD Short needs ~400 credits. Top up below to unlock AI Video Studio immediately.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={checkingSub}
                  onClick={handleRefreshSubStatus}
                  title="Refresh credit balance"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/[0.09] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${checkingSub ? "animate-spin" : ""}`}
                  />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="mt-3 space-y-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-amber-300 transition-all duration-500"
                    style={{ width: `${creditsProgressPct}%` }}
                  />
                </div>
                <div className="flex flex-col gap-2 pt-1 text-[10px] text-zinc-400 sm:flex-row sm:items-center sm:justify-between">
                  <span className="leading-snug">
                    Your created videos stay safe in the Videos tab.
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab("videos")}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-zinc-200 transition hover:bg-white/[0.1]"
                      >
                        <Film className="h-3 w-3 text-amber-300" />
                        <span>My Videos</span>
                      </button>
                    )}
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(
                        `Main apne AI videos (animation, explainer, cartoon, 3D & real AI human) Rivaansh Studio se bana raha hoon! Sirf ₹99 mein 3 HD videos trial + mere link se join karne par hum dono ko +300 FREE credits milenge:\n${
                          typeof window !== "undefined"
                            ? window.location.origin
                            : "https://studio.rivaanshprep.com"
                        }/login?ref=${encodeURIComponent(user.username)}`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-emerald-200 transition hover:bg-emerald-500/25"
                    >
                      <Sparkles className="h-3 w-3 shrink-0" />
                      <span>+300 Free</span>
                    </a>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-zinc-300">
                Top up Studio Credits to unlock AI Video Studio
              </span>
              <button
                type="button"
                disabled={checkingSub}
                onClick={handleRefreshSubStatus}
                title="Refresh credit balance"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${checkingSub ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </button>
            </div>
          )}
          <BuyCreditsModal
            inline
            user={user}
            onPurchased={async (updated) => {
              onUserUpdated?.(updated);
              setSubNotice("Credits added! Loading your AI Video Studio...");
              await loadUserChat();
            }}
          />
        </div>
      </div>
    );
  }

  if (isTrainingStudio) {
    const doneCount = Math.min(3, Math.max(0, trainingProgress?.completedChats ?? 0));
    const steps = [
      { key: "PROMPT_ENGINEER", label: "1. Prompt Engineer (Brand & Workflow Rules)" },
      { key: "ANALYZE", label: "2. Script & Analyze AI (Viral Hooks & Structure)" },
      { key: "VIDEO", label: "3. Video Studio AI (ElevenLabs Hindi VO & Manim QA)" },
    ];
    return (
      <div className="flex h-full items-center justify-center overflow-y-auto px-4 py-6">
        <div className="w-full max-w-md space-y-4 rounded-3xl border border-indigo-500/30 bg-gradient-to-b from-zinc-900/95 via-zinc-950 to-zinc-950 p-6 shadow-2xl">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Training Your 3 AI Studio Chats...
              </h2>
              <p className="text-[11px] text-zinc-400">
                One-time parallel setup after payment (~15–25 sec) • Auto-unlocks when ready
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-indigo-200">
                {trainingProgress?.message || "Locking in brand rules, AGENTS.md & GEMINI.md..."}
              </span>
              <span className="font-bold text-indigo-300">{doneCount}/3</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all duration-500"
                style={{ width: `${Math.max(12, Math.round((doneCount / 3) * 100))}%` }}
              />
            </div>
          </div>

          <div className="space-y-2">
            {steps.map((st, idx) => {
              const isDone = doneCount > idx;
              const isCurrent = doneCount === idx;
              return (
                <div
                  key={st.key}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] ${
                    isDone
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                      : isCurrent
                      ? "border-indigo-500/35 bg-indigo-500/10 text-indigo-200"
                      : "border-zinc-800/80 bg-zinc-900/40 text-zinc-500"
                  }`}
                >
                  <span>{st.label}</span>
                  {isDone ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : isCurrent ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                  ) : (
                    <span className="text-[10px]">Queued</span>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            disabled={checkingSub}
            onClick={handleRefreshSubStatus}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 py-2 text-[11px] font-medium text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${checkingSub ? "animate-spin" : ""}`} />
            <span>Check Status Now</span>
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400">
        Loading your chat...
      </div>
    );
  }

  if (selected) {
    const streamErrorHere = selectedStream?.error;
    const liveStatusText =
      (selectedStream?.running && selectedStream.status) ||
      hydratedStatus ||
      "Antigravity is thinking...";
    const liveStreamText =
      (selectedStream?.running && selectedStream.text) ||
      hydratedText ||
      "";
    const isFlowMode = Boolean(selected.chatType?.startsWith("FLOW_"));
    const motionPromptConv = conversations.find((c) => c.chatType === "PROMPT_ENGINEER") || null;
    const motionVideoConv = conversations.find((c) => (c.chatType || "VIDEO") === "VIDEO") || null;
    const flowPromptConv = conversations.find((c) => c.chatType === "FLOW_PROMPT") || null;
    const flowAnalyzeConv = conversations.find((c) => c.chatType === "FLOW_ANALYZE") || null;
    const flowVideoConv = conversations.find((c) => c.chatType === "FLOW_VIDEO") || null;
    const hasFlowStudio = Boolean(flowPromptConv || flowVideoConv);

    const videoConv = isFlowMode ? flowVideoConv : motionVideoConv;
    const analyzeConv = isFlowMode
      ? flowAnalyzeConv
      : conversations.find((c) => c.chatType === "ANALYZE") || null;
    const promptEngConv = showAdminUi
      ? isFlowMode
        ? flowPromptConv
        : motionPromptConv
      : null;
    const isAnalyzeTab =
      selected.chatType === "ANALYZE" || selected.chatType === "FLOW_ANALYZE";
    const isPromptEngTab =
      selected.chatType === "PROMPT_ENGINEER" || selected.chatType === "FLOW_PROMPT";
    const activeChannelUser =
      adminUsers.find((u) => u.id === (selected.userId || viewingUserId || user?.id)) || user;
    const isViewingOtherChannel = Boolean(
      isAdmin && selected.userId && user?.id && selected.userId !== user.id
    );
    const activeChatModeLabel = isFlowMode
      ? isPromptEngTab
        ? "Flow Prompt Hub"
        : isAnalyzeTab
        ? "Flow Script (6–8s)"
        : "Flow Video Director"
      : isPromptEngTab
      ? "Prompt Hub"
      : isAnalyzeTab
      ? "Script & Analyze"
      : "Video Studio";
    const visibleMessages = showAdminUi
      ? messages
      : messages.filter((m) => !isLegacyPromptDebugMessage(m));
    const selectedBaseAgyId = (selected.agyConversationId || "").replace(
      /^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/,
      ""
    );
    const progressStoreKey = selectedBaseAgyId
      ? isFlowMode
        ? selectedBaseAgyId
        : `motion:${selectedBaseAgyId}`
      : "";
    const sseFlowProgress = progressStoreKey
      ? flowProgressByBaseId[progressStoreKey] ?? null
      : null;
    const isPinnedToOlderVideo = Boolean(selectedProjectRelDir);
    const activeFlowProgress = isPinnedToOlderVideo
      ? fetchedFlowProgress
        ? {
            ...fetchedFlowProgress,
            // Keep video catalog list fresh from live SSE whenever a new video appears
            availableVideos:
              sseFlowProgress?.availableVideos && sseFlowProgress.availableVideos.length > 0
                ? sseFlowProgress.availableVideos.map((v) => ({
                    ...v,
                    isCurrent:
                      (v.projectRelDir || "").toLowerCase() ===
                      (fetchedFlowProgress.projectRelDir || selectedProjectRelDir || "").toLowerCase(),
                  }))
                : fetchedFlowProgress.availableVideos,
          }
        : sseFlowProgress
      : sseFlowProgress && fetchedFlowProgress
      ? (sseFlowProgress.updatedAt || "") >= (fetchedFlowProgress.updatedAt || "")
        ? sseFlowProgress
        : fetchedFlowProgress
      : sseFlowProgress || fetchedFlowProgress;

    async function handleSelectStudioVideo(nextProjectRelDir: string | null) {
      if (!selected) return;
      const convIdAtStart = selected.id;
      const ownerAtStart = selected.userId || viewingUserIdRef.current || "";
      const cleanNext = nextProjectRelDir && nextProjectRelDir.trim() ? nextProjectRelDir.trim() : null;
      selectedProjectRelDirRef.current = cleanNext;
      setSelectedProjectRelDir(cleanNext);
      setSwitchingVideo(true);
      try {
        const res = await conversationsApi.flowProgress(convIdAtStart, cleanNext);
        const sameChannel =
          !viewingUserIdRef.current || !ownerAtStart || viewingUserIdRef.current === ownerAtStart;
        if (
          activeConvIdRef.current === convIdAtStart &&
          sameChannel &&
          selectedProjectRelDirRef.current === cleanNext
        ) {
          if (res?.available && res.progress) {
            setFetchedFlowProgress(res.progress);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not switch video");
      } finally {
        if (activeConvIdRef.current === convIdAtStart) {
          setSwitchingVideo(false);
        }
      }
    }
    const promptRewritesByMsgId = showAdminUi
      ? isPromptEngTab
        ? matchHubRoutedTraces(messages, analyzeTraceMessages, videoTraceMessages)
        : !isAnalyzeTab
        ? matchPromptRewrites(messages, promptEngMessages)
        : {}
      : {};

    const motionAnalyzeConv = conversations.find((c) => c.chatType === "ANALYZE") || null;
    const isMotionRunning = Boolean(
      (motionVideoConv && isConversationRunning(motionVideoConv)) ||
        (motionPromptConv && isConversationRunning(motionPromptConv)) ||
        (motionAnalyzeConv && isConversationRunning(motionAnalyzeConv))
    );
    const isFlowRunning = Boolean(
      (flowVideoConv && isConversationRunning(flowVideoConv)) ||
        (flowPromptConv && isConversationRunning(flowPromptConv)) ||
        (flowAnalyzeConv && isConversationRunning(flowAnalyzeConv))
    );

    const hasActiveProgress = Boolean(
      activeFlowProgress ||
        isStreamingHere ||
        (videoConv && isConversationRunning(videoConv))
    );

    // Choose freshest GPU runtime snapshot (SSE push vs fallback poll)
    const effectiveGpuRuntime: RenderRuntimeDto | null =
      gpuRuntime && polledGpuRuntime
        ? (gpuRuntime.updatedAtEpochMs || 0) >= (polledGpuRuntime.updatedAtEpochMs || 0)
          ? gpuRuntime
          : polledGpuRuntime
        : gpuRuntime || polledGpuRuntime;

    // Show pinned dynamic timer whenever THIS chat OR its sibling Video tab in the active studio is running!
    const siblingVideoRunning = Boolean(
      !isStreamingHere && videoConv && isConversationRunning(videoConv)
    );
    const activeTimerConv = isStreamingHere
      ? selected
      : siblingVideoRunning
        ? videoConv
        : null;
    const activeTimerStream = activeTimerConv
      ? streamsByConv[activeTimerConv.id]
      : undefined;
    const activeTimerStartedAt =
      (isStreamingHere ? selectedStream?.startedAt || waitStartedAt : null) ||
      activeTimerStream?.startedAt ||
      activeTimerConv?.liveStartedAt ||
      null;
    const activeTimerStatusText = isStreamingHere
      ? liveStatusText
      : activeTimerStream?.status ||
        activeTimerConv?.liveStatus ||
        (isFlowMode ? "Google Flow rendering..." : "Motion Studio rendering...");

    return (
      <div className="relative flex h-full min-h-0 w-full flex-col gap-1">
        {/* Top-Right Stacked 2-Button Studio Switcher: Top = Motion Studio, Bottom = Google Flow */}
        <div className="pointer-events-none absolute right-1.5 top-1.5 z-20 flex flex-col items-center gap-1.5">
          {/* 1. TOP: Motion Studio Chat Button */}
          <button
            type="button"
            onClick={() => {
              if (!isFlowMode) {
                setTopPopupOpen(true);
              } else {
                const target = motionPromptConv || motionVideoConv;
                if (target) openConversation(target, target.userId);
              }
            }}
            title={
              !isFlowMode
                ? `Motion Studio (${activeChatModeLabel}) — Tap to view live progress`
                : "Switch to Motion Studio Chat"
            }
            aria-label="Motion Studio Chat"
            className="pointer-events-auto flex flex-col items-center gap-0.5"
          >
            <span
              className={`relative flex h-9 w-9 items-center justify-center rounded-full border shadow-lg backdrop-blur-xl transition active:scale-95 ${
                !isFlowMode
                  ? "border-violet-400/80 bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-violet-500/30"
                  : "border-zinc-700/75 bg-[#0D101D]/85 text-violet-300 hover:border-violet-400/70 hover:bg-[#14192C]"
              }`}
            >
              <Film className="h-4 w-4" />
              {(isMotionRunning || (!isFlowMode && hasActiveProgress)) && (
                <span
                  className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#070911] ${
                    isMotionRunning ? "animate-pulse bg-emerald-400" : "bg-cyan-400"
                  }`}
                />
              )}
            </span>
            <span
              className={`rounded px-1 text-[8px] font-bold leading-tight ${
                !isFlowMode
                  ? "bg-violet-600/90 text-white"
                  : "bg-black/60 text-violet-200"
              }`}
            >
              Motion
            </span>
          </button>

          {/* 2. BOTTOM: Google Flow Chat Button */}
          <button
            type="button"
            onClick={() => {
              if (!hasFlowStudio) {
                setFlowUpgradeModalOpen(true);
                return;
              }
              if (isFlowMode) {
                setTopPopupOpen(true);
              } else {
                const target = flowPromptConv || flowVideoConv;
                if (target) openConversation(target, target.userId);
              }
            }}
            title={
              !hasFlowStudio
                ? "Google Flow PRO — Tap to unlock"
                : isFlowMode
                ? `Google Flow PRO (${activeChatModeLabel}) — Tap to view live progress`
                : "Switch to Google Flow Chat"
            }
            aria-label="Google Flow Chat"
            className="pointer-events-auto flex flex-col items-center gap-0.5"
          >
            <span
              className={`relative flex h-9 w-9 items-center justify-center rounded-full border shadow-lg backdrop-blur-xl transition active:scale-95 ${
                isFlowMode
                  ? "border-amber-300/90 bg-gradient-to-br from-amber-400 to-amber-300 text-zinc-950 shadow-amber-500/30"
                  : "border-zinc-700/75 bg-[#0D101D]/85 text-amber-300 hover:border-amber-300/70 hover:bg-[#14192C]"
              }`}
            >
              {hasFlowStudio ? (
                <Crown className="h-4 w-4" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              {(isFlowRunning || (isFlowMode && hasActiveProgress)) && (
                <span
                  className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#070911] ${
                    isFlowRunning ? "animate-pulse bg-emerald-400" : "bg-cyan-400"
                  }`}
                />
              )}
            </span>
            <span
              className={`rounded px-1 text-[8px] font-bold leading-tight ${
                isFlowMode
                  ? "bg-amber-400 text-zinc-950"
                  : "bg-black/60 text-amber-200"
              }`}
            >
              Flow
            </span>
          </button>
        </div>

        {/* Full-Screen Google Flow PRO / Motion Studio Workspace (Zero Cramped Popups!) */}
        {topPopupOpen && (
          <div className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col bg-[#06070D]">
            {/* Sleek Full-Screen Studio Top Bar */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0B0E19]/95 px-3 py-2 backdrop-blur-xl sm:px-5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
                    isFlowMode
                      ? "border-amber-300/45 bg-amber-400/15 text-amber-300"
                      : "border-violet-400/45 bg-violet-500/15 text-violet-300"
                  }`}
                >
                  {isFlowMode ? (
                    <Crown className="h-4 w-4" />
                  ) : (
                    <Film className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-extrabold tracking-tight text-white sm:text-sm">
                      {isFlowMode ? "Google Flow" : "Motion Studio"}
                    </span>
                    {isFlowMode && (
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-gradient-to-r from-amber-400 to-amber-300 px-1.5 py-0.5 text-[9px] font-extrabold text-zinc-950">
                        PRO
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[10px] text-zinc-400">
                    {activeChannelUser?.channelName || selected.username} • {activeChatModeLabel}
                  </div>
                </div>
              </div>

              {/* Desktop Compact Studio Switcher */}
              <div className="hidden items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11px] sm:flex">
                <button
                  type="button"
                  onClick={() => {
                    const target = motionPromptConv || motionVideoConv;
                    if (target) openConversation(target, target.userId);
                    setTopPopupOpen(false);
                  }}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 font-semibold transition ${
                    !isFlowMode
                      ? "bg-gradient-to-r from-violet-600 to-indigo-600 text-white"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Film className="h-3 w-3 shrink-0" />
                  <span>Motion</span>
                </button>
                {hasFlowStudio ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = flowPromptConv || flowVideoConv;
                      if (target) openConversation(target, target.userId);
                      setTopPopupOpen(false);
                    }}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 font-bold transition ${
                      isFlowMode
                        ? "bg-gradient-to-r from-amber-400 to-amber-300 text-zinc-950"
                        : "text-zinc-300 hover:text-amber-200"
                    }`}
                  >
                    <Crown className="h-3 w-3 shrink-0" />
                    <span>Flow PRO</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTopPopupOpen(false);
                      setFlowUpgradeModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-400/10"
                  >
                    <Lock className="h-3 w-3 shrink-0 text-amber-300" />
                    <span>Flow PRO</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setTopPopupOpen(false)}
                title="Back to Chat"
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.1] bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-300/40 hover:bg-white/[0.1] hover:text-white"
              >
                <X className="h-3.5 w-3.5 shrink-0" />
                <span>Chat</span>
              </button>
            </div>

            {/* Mobile Studio Switcher + Admin Channel Strip */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#080B14] px-3 py-1.5 sm:px-5">
              <div className="flex w-full items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11px] sm:hidden">
                <button
                  type="button"
                  onClick={() => {
                    const target = motionPromptConv || motionVideoConv;
                    if (target) openConversation(target, target.userId);
                    setTopPopupOpen(false);
                  }}
                  className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 font-semibold transition ${
                    !isFlowMode
                      ? "bg-gradient-to-r from-violet-600 to-indigo-600 text-white"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Film className="h-3 w-3 shrink-0" />
                  <span>Motion</span>
                </button>
                {hasFlowStudio ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = flowPromptConv || flowVideoConv;
                      if (target) openConversation(target, target.userId);
                      setTopPopupOpen(false);
                    }}
                    className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 font-bold transition ${
                      isFlowMode
                        ? "bg-gradient-to-r from-amber-400 to-amber-300 text-zinc-950"
                        : "text-zinc-300 hover:text-amber-200"
                    }`}
                  >
                    <Crown className="h-3 w-3 shrink-0" />
                    <span>Google Flow PRO</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTopPopupOpen(false);
                      setFlowUpgradeModalOpen(true);
                    }}
                    className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-400/10 px-2 py-1 font-semibold text-amber-200"
                  >
                    <Lock className="h-3 w-3 shrink-0 text-amber-300" />
                    <span>Google Flow PRO</span>
                  </button>
                )}
              </div>

              {showAdminUi && (isViewingOtherChannel || isAnalyzeTab || isPromptEngTab || isFlowMode) && (
                <div className="flex w-full items-center justify-between gap-2 text-[11px]">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        isPromptEngTab
                          ? "bg-amber-400"
                          : isAnalyzeTab
                          ? "bg-violet-400"
                          : "bg-emerald-400"
                      }`}
                    />
                    <span className="truncate font-semibold text-white">
                      {activeChannelUser?.channelName || selected.username}
                    </span>
                    <span className="shrink-0 text-zinc-600">•</span>
                    <span className="min-w-0 truncate font-medium text-amber-200/90">
                      {activeChatModeLabel}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isPromptEngTab && videoConv ? (
                      <button
                        type="button"
                        onClick={() => {
                          openConversation(videoConv, videoConv.userId);
                          setTopPopupOpen(false);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-white/[0.1]"
                      >
                        <Film className="h-2.5 w-2.5" />
                        <span>Video</span>
                      </button>
                    ) : !isPromptEngTab && promptEngConv ? (
                      <button
                        type="button"
                        onClick={() => {
                          openConversation(promptEngConv, promptEngConv.userId);
                          setTopPopupOpen(false);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-400/20"
                      >
                        <Wand2 className="h-2.5 w-2.5" />
                        <span>Prompt</span>
                      </button>
                    ) : null}
                    {isViewingOtherChannel && user?.id && (
                      <button
                        type="button"
                        onClick={() => {
                          viewingUserIdRef.current = user.id;
                          setViewingUserId(user.id);
                          onViewingUserChange?.(user.id);
                          loadUserChat("PROMPT_ENGINEER", user.id);
                          setTopPopupOpen(false);
                        }}
                        className="shrink-0 whitespace-nowrap rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-white/[0.1]"
                      >
                        My Chat
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Full-Height Dedicated Studio Workspace Body */}
            <div className="min-h-0 flex-1 overflow-hidden">
              <FlowProgressPanel
                studioMode={isFlowMode ? "FLOW" : "MOTION"}
                conversationId={selected?.id || null}
                progress={activeFlowProgress}
                selectedProjectRelDir={selectedProjectRelDir}
                switchingVideo={switchingVideo}
                onSelectVideo={(relDir) => {
                  void handleSelectStudioVideo(relDir);
                }}
                messages={visibleMessages}
                extraScriptMessages={analyzeTraceMessages}
                isRunning={
                  isStreamingHere ||
                  Boolean(videoConv && isConversationRunning(videoConv))
                }
                canSendNow={pcOnline && !sending}
                openThumbModalSignal={thumbModalSignal}
                openShortsModalSignal={shortsModalSignal}
                openSheetsModalSignal={sheetsModalSignal}
                defaultExpanded={true}
                embeddedInModal={true}
                onSendPrompt={(promptText) => {
                  setTopPopupOpen(false);
                  void submitPrompt(promptText);
                }}
                onQuickPrompt={(promptText, noticeText) => {
                  setTopPopupOpen(false);
                  setPromptInput(promptText);
                  setHandoffNotice(noticeText);
                  setTimeout(() => setHandoffNotice(null), 5000);
                  setTimeout(() => textareaRef.current?.focus(), 60);
                }}
              />
            </div>
          </div>
        )}

        {/* Admin-Only Floating Overlay Rail: Prompt (Top) -> Analyze -> Video -> Channel -> View */}
        {showAdminUi && ((videoConv && analyzeConv) || adminUsers.length > 1 || Boolean(onOpenViewAsModal)) && (
          <div className="pointer-events-none fixed bottom-[184px] right-1.5 z-20 flex flex-col items-center gap-1.5 opacity-85 transition-opacity hover:opacity-100">
            {promptEngConv && (
              <button
                type="button"
                onClick={() => openConversation(promptEngConv, promptEngConv.userId)}
                title="1. Prompt Engineer Chat (User Input & Smart Router)"
                className="pointer-events-auto flex flex-col items-center gap-0.5"
              >
                <span
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full border shadow-md backdrop-blur-md transition ${
                    isPromptEngTab
                      ? "border-amber-400/70 bg-amber-600/85 text-white"
                      : "border-zinc-700/70 bg-zinc-900/65 text-amber-300 hover:bg-zinc-800/90"
                  }`}
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {isConversationRunning(promptEngConv) && (
                    <span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full border border-zinc-950 bg-emerald-400" />
                  )}
                </span>
                <span className="rounded bg-black/55 px-1 text-[8px] font-semibold text-amber-200">
                  Prompt
                </span>
              </button>
            )}

            {analyzeConv && (
              <button
                type="button"
                onClick={() => openConversation(analyzeConv, analyzeConv.userId)}
                title="2. Script & Analyze Chat"
                className="pointer-events-auto flex flex-col items-center gap-0.5"
              >
                <span
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full border shadow-md backdrop-blur-md transition ${
                    isAnalyzeTab
                      ? "border-violet-400/70 bg-violet-600/85 text-white"
                      : "border-zinc-700/70 bg-zinc-900/65 text-zinc-200 hover:bg-zinc-800/90"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {isConversationRunning(analyzeConv) && (
                    <span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full border border-zinc-950 bg-emerald-400" />
                  )}
                </span>
                <span className="rounded bg-black/55 px-1 text-[8px] font-semibold text-zinc-200">
                  Analyze
                </span>
              </button>
            )}

            {videoConv && (
              <button
                type="button"
                onClick={() => openConversation(videoConv, videoConv.userId)}
                title="3. Video Studio Chat"
                className="pointer-events-auto flex flex-col items-center gap-0.5"
              >
                <span
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full border shadow-md backdrop-blur-md transition ${
                    !isAnalyzeTab && !isPromptEngTab
                      ? "border-indigo-400/70 bg-indigo-600/85 text-white"
                      : "border-zinc-700/70 bg-zinc-900/65 text-zinc-200 hover:bg-zinc-800/90"
                  }`}
                >
                  <Film className="h-3.5 w-3.5" />
                  {isConversationRunning(videoConv) && (
                    <span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full border border-zinc-950 bg-emerald-400" />
                  )}
                </span>
                <span className="rounded bg-black/55 px-1 text-[8px] font-semibold text-zinc-200">
                  Video
                </span>
              </button>
            )}

            {isAdmin && adminUsers.length > 1 && (
              <div className="pointer-events-auto relative flex flex-col items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setChannelMenuOpen((v) => !v)}
                  title="Switch user channel (Admin)"
                  className={`flex h-8 w-8 items-center justify-center rounded-full border shadow-md backdrop-blur-md transition ${
                    channelMenuOpen
                      ? "border-sky-400/70 bg-sky-600/85 text-white"
                      : "border-zinc-700/70 bg-zinc-900/65 text-sky-300 hover:bg-zinc-800/90"
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                </button>
                <span className="max-w-[42px] truncate rounded bg-black/55 px-1 text-[8px] font-semibold text-sky-200">
                  {adminUsers.find((u) => u.id === (viewingUserId || user?.id))?.username || "User"}
                </span>

                {channelMenuOpen && (
                  <div className="absolute bottom-0 right-10 z-30 max-h-[55dvh] w-48 max-w-[calc(100vw-4rem)] overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950/95 p-1 shadow-2xl backdrop-blur-xl">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      Switch Channel
                    </div>
                    {adminUsers.map((u) => {
                      const active = u.id === (viewingUserId || user?.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setChannelMenuOpen(false);
                            viewingUserIdRef.current = u.id;
                            setViewingUserId(u.id);
                            onViewingUserChange?.(u.id);
                            loadUserChat("PROMPT_ENGINEER", u.id);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[11px] transition ${
                            active
                              ? "bg-indigo-600 font-semibold text-white"
                              : "text-zinc-200 hover:bg-zinc-800"
                          }`}
                        >
                          <span className="truncate">
                            {u.channelName || u.username}
                          </span>
                          <span className="shrink-0 text-[10px] opacity-75">
                            @{u.username}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {isAdmin && onOpenViewAsModal && (
              <button
                type="button"
                onClick={() => {
                  setChannelMenuOpen(false);
                  onOpenViewAsModal();
                }}
                title="View all tabs (Chats, Videos, Social) as user"
                className="pointer-events-auto flex flex-col items-center gap-0.5"
              >
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full border shadow-md backdrop-blur-md transition ${
                    isViewAsActive
                      ? "border-amber-400/75 bg-amber-600/90 text-white"
                      : "border-zinc-700/70 bg-zinc-900/65 text-amber-300 hover:bg-zinc-800/90"
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                </span>
                <span className="rounded bg-black/55 px-1 text-[8px] font-semibold text-amber-200">
                  View
                </span>
              </button>
            )}
          </div>
        )}

        {handoffNotice && (
          <div className="shrink-0 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-300">
            {handoffNotice}
          </div>
        )}

        {(error || streamErrorHere) && (
          <div className="shrink-0 break-words [overflow-wrap:anywhere] rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error || streamErrorHere}
          </div>
        )}

        {/* Live Dynamic Video Render Timer (Pinned in BOTH Motion Studio & Google Flow — auto-adapts to L4/T4/CPU!) */}
        {activeTimerConv && (
          <div className="shrink-0 pr-12">
            <LiveRenderTimer
              runKey={`${activeTimerConv.id}:${activeTimerStartedAt || "live"}`}
              startedAtMs={activeTimerStartedAt || Date.now()}
              isFlowMode={isFlowMode}
              chatType={activeTimerConv.chatType}
              liveStatusText={activeTimerStatusText}
              progress={activeFlowProgress}
              gpuRuntime={effectiveGpuRuntime}
              onStop={handleStopChat}
              stopping={stopping}
              variant="bar"
            />
          </div>
        )}

        {/* Independent Full-Width Full-Height Scrollable Messages Feed */}
        <div
          ref={messagesContainerRef}
          onScroll={handleMessagesScroll}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden pb-2 pt-1"
        >
          {!loadingMsgs && visibleMessages.length > 0 && (
            <div className="flex justify-center pb-0.5 pt-1">
              {loadingOlderMsgs ? (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#111424]/90 px-3 py-1 text-[11px] font-medium text-zinc-300">
                  <Loader2 className="h-3 w-3 animate-spin text-amber-300" />
                  <span>Loading older messages...</span>
                </div>
              ) : hasMoreOlder ? (
                <button
                  type="button"
                  onClick={() => loadOlderMessages()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#111424]/90 px-3 py-1 text-[11px] font-semibold text-zinc-300 transition hover:border-amber-300/45 hover:bg-amber-400/10 hover:text-amber-100"
                >
                  <RefreshCw className="h-3 w-3 text-amber-300" />
                  <span>
                    Load older messages
                    {totalMsgCount > messages.length
                      ? ` (${Math.max(1, totalMsgCount - messages.length)} older)`
                      : ""}
                  </span>
                </button>
              ) : totalMsgCount > INITIAL_CHAT_PAGE_SIZE ? (
                <span className="rounded-full border border-white/[0.06] bg-white/[0.02] px-2.5 py-0.5 text-[10px] text-zinc-500">
                  Beginning of conversation
                </span>
              ) : null}
            </div>
          )}
          {loadingMsgs ? (
            <div className="studio-card rounded-2xl p-6 text-center text-xs text-zinc-400">
              Loading synced studio...
            </div>
          ) : visibleMessages.length === 0 && !isStreamingHere ? (
            <div className="studio-card space-y-4 rounded-3xl p-4 sm:p-5">
              {/* Luxury Welcome Header (pr-10 keeps clear of top-right floating indicator icon) */}
              <div className="flex items-start justify-between gap-3 pr-10">
                <div className="min-w-0 flex-1">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
                    <Sparkles className="h-3 w-3 text-amber-300" />
                    <span>
                      {isFlowMode ? "Google Flow PRO 3D Studio" : "AI 3D Motion Studio"}
                    </span>
                  </div>
                  <h2 className="mt-2 text-base font-extrabold tracking-tight text-white">
                    {showAdminUi && isPromptEngTab
                      ? `${activeChannelUser?.channelName || selected.username} — Prompt Hub`
                      : showAdminUi && isAnalyzeTab
                      ? `${activeChannelUser?.channelName || selected.username} — Script & Analyze`
                      : "What would you like to create today?"}
                  </h2>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                    {isFlowMode
                      ? "Pick a goal below — create 16:9 Cinema Long Videos, Linked 9:16 Shorts, or Standalone 9:16 Shorts."
                      : "Create 16:9 Remotion Long Videos OR 9:16 Shorts (Linked to a Long Video or Standalone). Scripts & visual edits are FREE (0 cr)."}
                  </p>
                </div>
              </div>

              {/* 3-Step Guided Studio Journey Strip */}
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/[0.06] bg-black/30 p-2 text-[10px]">
                <div className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-400/20 font-extrabold text-amber-200">
                    1
                  </span>
                  <span className="truncate font-semibold text-zinc-200">Pick Goal</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-500/25 font-extrabold text-violet-200">
                    2
                  </span>
                  <span className="truncate font-semibold text-zinc-200">AI Builds</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 font-extrabold text-emerald-300">
                    3
                  </span>
                  <span className="truncate font-semibold text-zinc-200">Publish</span>
                </div>
              </div>

              {/* 4 Tap-to-Start Goal Cards (Zero Blank-Screen Confusion!) */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(isFlowMode
                  ? [
                      {
                        title: "New 10–15 Min Cinema Script",
                        desc: "Full 3-zone Hindi story with 8s scenes & viral hooks",
                        badge: "16:9 LONG",
                        badgeTone: "bg-amber-400/15 text-amber-200 border-amber-300/35",
                        icon: Monitor,
                        prompt:
                          "Write a high-retention 10–15 minute 16:9 viral story script (Instant 0:00 Hook + Scene 01..15 x 8s Parts, Pure Devanagari Hindi, script only — 0 credits) on the topic: ",
                      },
                      {
                        title: "Linked 9:16 Shorts Funnel",
                        desc: "2–4 vertical Shorts linked back to your 16:9 Long Video",
                        badge: "LINKED",
                        badgeTone: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
                        icon: Link2,
                        prompt: buildLinkedShortsPrompt({ studioMode: "FLOW", shortCount: 4, scriptFirst: true }),
                      },
                      {
                        title: "Standalone 9:16 Short",
                        desc: "Independent vertical 9:16 Short (not linked to any Long Video)",
                        badge: "STANDALONE",
                        badgeTone: "bg-violet-500/20 text-violet-200 border-violet-400/30",
                        icon: Unlink,
                        prompt: buildStandaloneShortPrompt({ studioMode: "FLOW", scriptFirst: true }),
                      },
                      {
                        title: "4K YouTube Thumbnail (Pro)",
                        desc: "High-CTR 16:9 thumbnail using Nano Banana Pro",
                        badge: "PRO CTR",
                        badgeTone: "bg-amber-400/15 text-amber-200 border-amber-300/35",
                        icon: ImagePlus,
                        prompt: buildNanoBananaProThumbnailPrompt({
                          studioMode: "FLOW",
                          variantCount: 1,
                          includeText: true,
                        }),
                      },
                    ]
                  : [
                      {
                        title: "16:9 Remotion Long Video",
                        desc: "8–15 min editorial Remotion 4 widescreen + 16:9 thumbnail",
                        badge: "16:9 LONG",
                        badgeTone: "bg-amber-400/15 text-amber-200 border-amber-300/35",
                        icon: Monitor,
                        prompt: buildMotionRemotionLongPrompt({ scriptFirst: true }),
                      },
                      {
                        title: "Standalone 9:16 Short",
                        desc: "Independent viral Reel/Short (not linked to any Long Video)",
                        badge: "STANDALONE",
                        badgeTone: "bg-violet-500/20 text-violet-200 border-violet-400/30",
                        icon: Smartphone,
                        prompt: buildStandaloneShortPrompt({ studioMode: "MOTION", scriptFirst: false }),
                      },
                      {
                        title: "Linked 9:16 Shorts Funnel",
                        desc: "Tie 2–4 Remotion Shorts to a parent 16:9 Long Video",
                        badge: "LINKED",
                        badgeTone: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
                        icon: Link2,
                        prompt: buildLinkedShortsPrompt({ studioMode: "MOTION", shortCount: 3, scriptFirst: true }),
                      },
                      {
                        title: "Beat a Viral URL / Script First",
                        desc: "Paste any Reel/Short link or topic for a 0-credit viral script",
                        badge: "FREE • 0 cr",
                        badgeTone: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30",
                        icon: Globe,
                        prompt:
                          "Analyze this Instagram Reel / YouTube Short URL (0-3s hook, pacing, visuals) and write a 100% original better Hindi/Hinglish script only (do not render video yet):\n",
                      },
                    ]
                ).map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.title}
                      type="button"
                      disabled={!pcOnline}
                      onClick={() => applyQuickPrompt(card.prompt)}
                      className="group flex flex-col justify-between gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3 text-left transition hover:border-amber-300/45 hover:bg-white/[0.05] disabled:opacity-45"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-amber-200 transition group-hover:border-amber-300/40 group-hover:bg-amber-400/15">
                          <Icon className="h-3.5 w-3.5" />
                        </div>
                        <span
                          className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9px] font-bold ${card.badgeTone}`}
                        >
                          {card.badge}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-white group-hover:text-amber-100">
                          {card.title}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-zinc-400">
                          {card.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            (() => {
              const latestAssistantId =
                [...visibleMessages].reverse().find((msg) => msg.role !== "USER")?.id || null;
              const hasReviewableSheets = Boolean(
                activeFlowProgress &&
                  ((activeFlowProgress.qaSheets?.length || 0) > 0 ||
                    (activeFlowProgress.characters?.length || 0) > 0 ||
                    (activeFlowProgress.environments?.length || 0) > 0)
              );
              const manifestAwaitingApproval = Boolean(
                activeFlowProgress &&
                  (/stage_3|review_gate/i.test(String(activeFlowProgress.stage || "")) ||
                    /awaiting_approval|preview_ready/i.test(String(activeFlowProgress.status || "")))
              );
              return visibleMessages.map((m) => {
              const isUser = m.role === "USER";
              const rewriteInfo = isUser ? promptRewritesByMsgId[m.id] : undefined;
              const isRewriteOpen = Boolean(expandedRewriteIds[m.id]);
              const showInlineQaReview = Boolean(
                !isUser &&
                  !isAnalyzeTab &&
                  !m.mediaAssetId &&
                  selected?.id &&
                  activeFlowProgress &&
                  hasReviewableSheets &&
                  m.id === latestAssistantId &&
                  (manifestAwaitingApproval ||
                    /stage\s*3|review\s*gate|qa\s*(?:contact\s*)?sheet|awaiting\s*(?:your\s*)?approval|approve\s*sheets|preview\s*gate|qa_v9|qa_characters|qa_s\d|approved.*render|pasand\s+aaye/i.test(
                      m.content
                    ))
              );
              const looksPure3dMsg =
                /v9\s+pure-?3d|blender\s*4?\.?5?|cycles\s+(?:l4|t4|optix)|studio_3d|studio-3d-engine|motion-pure-3d-explainer|wap-?7.*3d|3d\s+train/i.test(
                  m.content
                );
              return (
                <div
                  key={m.id}
                  className={`flex min-w-0 flex-col ${
                    isUser ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`group relative min-w-0 overflow-hidden rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm ${
                      isUser
                        ? "studio-violet-glow max-w-[90%] bg-gradient-to-br from-violet-600 via-indigo-600 to-violet-700 text-white"
                        : "w-full border border-white/[0.08] bg-[#0E111D]/92 text-zinc-200"
                    }`}
                  >
                    {(() => {
                      const chatOwnerUserId = selected?.userId || viewingUserId || user?.id || null;
                      const mediaItems = extractChatMedia(m.content, m.mediaAssetId, chatOwnerUserId);
                      const cleanedText = stripImageMarkdownLines(m.content);
                      return isUser ? (
                        <>
                          {cleanedText && (
                            <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                              {cleanedText}
                            </div>
                          )}
                          <ChatMediaPreviews
                            items={mediaItems}
                            isUser={true}
                            onOpenImage={(img) => setLightboxImage(img)}
                          />
                        </>
                      ) : (
                        <>
                          {cleanedText && <AntigravityMarkdown text={cleanedText} />}
                          <ChatMediaPreviews
                            items={mediaItems}
                            isUser={false}
                            onOpenImage={(img) => setLightboxImage(img)}
                          />
                          <QuickCopyFieldsBox
                            sections={extractCopyableFields(m.content)}
                          />
                        </>
                      );
                    })()}
                    <div
                      className={`mt-2 flex items-center justify-between gap-2 border-t pt-1.5 text-[10px] ${
                        isUser
                          ? "border-white/15 text-indigo-200/80"
                          : "border-zinc-800/80 text-zinc-500"
                      }`}
                    >
                      <span className="whitespace-nowrap">
                        {formatTime(m.createdAt)}
                      </span>
                      {isUser && (
                        <button
                          type="button"
                          onClick={() =>
                            copyText(m.id, stripImageMarkdownLines(m.content) || m.content)
                          }
                          title="Copy prompt"
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-indigo-100/85 transition hover:bg-white/15 hover:text-white"
                        >
                          {copiedId === m.id ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-300" />
                              <span className="text-emerald-200">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      )}
                      {!isUser && (
                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                          {isAnalyzeTab && videoConv && (
                            <button
                              type="button"
                              onClick={() => sendScriptToVideoStudio(m.content)}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-gradient-to-r from-indigo-600 to-violet-600 px-2 py-0.5 font-semibold text-white shadow-sm transition hover:from-indigo-500 hover:to-violet-500"
                            >
                              <span>Send to Video Studio</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          )}
                          {!isAnalyzeTab &&
                            !m.mediaAssetId &&
                            !showInlineQaReview &&
                            !isLegacyPromptDebugMessage(m) &&
                            !/(production summary|video ready|google drive|final\s+video\s+is\s+ready|render(?:ed)?\s+(?:successfully|complete))/i.test(
                              m.content
                            ) &&
                            /(scene\s*0?1|hook\s*#?1|blueprint|voiceover|script)/i.test(
                              m.content
                            ) && (
                              <button
                                type="button"
                                disabled={!pcOnline || sending}
                                onClick={() => {
                                  const looksLong =
                                    /16:9|1920\s*[x×]\s*1080|long\s+video|remotion.*long|8[–-]15\s*min|10[–-]15\s*min|scene\s*0?5/i.test(
                                      m.content
                                    ) && !/9:16|1080\s*[x×]\s*1920|\bshort\b/i.test(m.content);
                                  setPromptInput(
                                    isFlowMode
                                      ? looksLong
                                        ? "Start Stage 1 & Stage 2 ONLY in 16:9 widescreen (fresh Nano Banana 3 Story Image Sheets first — pause at Stage 3 for my approval before any paid video credits) using the approved script above!"
                                        : "Start Stage 1 & Stage 2 ONLY in the exact aspect ratio & link mode (Linked vs Standalone) specified in the approved script above (fresh Nano Banana 3 sheets first — pause at Stage 3 for my review before paid video credits)!"
                                      : looksPure3dMsg
                                      ? "Build the V9 Pure-3D Blender blueprint (STUDIO_3D, ZERO Nano Banana 3 / ZERO 2D stills) and run Colab GPU Stage 2/3 QA grid first using the approved script above!"
                                      : looksLong
                                      ? "Create and render the final 16:9 Remotion 4 Long Video (1920x1080, video_kind: LONG, studio-edit V6 GPU 0) using the approved script above!"
                                      : "Create and render the final 9:16 HD Remotion/Motion video (honoring the exact Linked vs Standalone folder rule above) using the approved script above!"
                                  );
                                  setTimeout(() => textareaRef.current?.focus(), 60);
                                }}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-gradient-to-r from-emerald-600 to-teal-600 px-2 py-0.5 font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-40"
                              >
                                <Film className="h-3 w-3" />
                                <span>Make This Video</span>
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => setFullViewMessage(m)}
                            title="Open full screen response"
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-medium text-zinc-300 transition hover:border-amber-300/40 hover:bg-amber-400/10 hover:text-amber-100"
                          >
                            <Maximize2 className="h-3 w-3 shrink-0" />
                            <span className="hidden sm:inline">Full View</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(m.id, m.content)}
                            title="Copy entire reply"
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
                          >
                            {copiedId === m.id ? (
                              <>
                                <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                                <span className="hidden text-emerald-300 sm:inline">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3 shrink-0" />
                                <span className="hidden sm:inline">Copy all</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Inline Stage 3 Visual QA Review Card (Shows QA Contact Sheets directly inside chat!) */}
                  {showInlineQaReview && selected?.id && activeFlowProgress && (
                    <InlineQaReviewCard
                      conversationId={selected.id}
                      progress={activeFlowProgress}
                      isPure3dMessage={looksPure3dMsg}
                      canAct={pcOnline && !sending && !isStreamingHere}
                      onInspectLightbox={(img) =>
                        setLightboxImage({
                          kind: "image",
                          url: img.url,
                          previewUrl: img.previewUrl,
                          downloadUrl: img.downloadUrl,
                          fileName: img.fileName,
                        })
                      }
                      onApproveAndRender={(promptText) => {
                        void submitPrompt(promptText);
                      }}
                      onRequestChanges={(prefill) => {
                        setPromptInput(prefill);
                        setTimeout(() => textareaRef.current?.focus(), 60);
                      }}
                      onOpenAllSheets={() => {
                        setTopPopupOpen(true);
                        setTimeout(() => setSheetsModalSignal((n) => n + 1), 60);
                      }}
                    />
                  )}

                  {/* Admin-Only Inline Prompt Engineer Rewrite & Route Trace */}
                  {showAdminUi && isUser && rewriteInfo && (
                    <div className="mt-1.5 w-full max-w-[92%] overflow-hidden rounded-xl border border-amber-500/30 bg-amber-500/[0.07] text-[11px] text-amber-100">
                      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <Wand2 className="h-3 w-3 shrink-0 text-amber-300" />
                          <span className="whitespace-nowrap font-semibold text-amber-200">
                            Prompt Engineer
                          </span>
                          <span
                            className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                              rewriteInfo.route === "ANALYZE"
                                ? "bg-violet-500/25 text-violet-200"
                                : "bg-indigo-500/25 text-indigo-200"
                            }`}
                          >
                            → {rewriteInfo.route}
                          </span>
                          <span className="whitespace-nowrap font-mono text-[10px] text-amber-200/75">
                            {rewriteInfo.rawChars.toLocaleString()} →{" "}
                            {rewriteInfo.upgradedChars.toLocaleString()} chars
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRewriteIds((prev) => ({
                                ...prev,
                                [m.id]: !prev[m.id],
                              }))
                            }
                            className="whitespace-nowrap rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-100 transition hover:bg-amber-500/25"
                          >
                            {isRewriteOpen ? "Hide Rewrite" : "Show Rewrite"}
                          </button>
                          {isPromptEngTab ? (
                            rewriteInfo.route === "ANALYZE" && analyzeConv ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openConversation(analyzeConv, analyzeConv.userId)
                                }
                                className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-md border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/25"
                              >
                                <span>Open Analyze</span>
                                <ArrowRight className="h-2.5 w-2.5" />
                              </button>
                            ) : videoConv ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openConversation(videoConv, videoConv.userId)
                                }
                                className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200 transition hover:bg-indigo-500/25"
                              >
                                <span>Open Video</span>
                                <ArrowRight className="h-2.5 w-2.5" />
                              </button>
                            ) : null
                          ) : promptEngConv ? (
                            <button
                              type="button"
                              onClick={() =>
                                openConversation(promptEngConv, promptEngConv.userId)
                              }
                              className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-md border border-zinc-700/80 bg-zinc-900/80 px-2 py-0.5 text-[10px] font-medium text-zinc-200 transition hover:bg-zinc-800 hover:text-white"
                            >
                              <span>Prompt Tab</span>
                              <ArrowRight className="h-2.5 w-2.5" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {isRewriteOpen && (
                        <div className="border-t border-amber-500/20 bg-zinc-950/85 px-3 py-2">
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300/80">
                              Rewritten Prompt Sent to {rewriteInfo.route === "ANALYZE" ? "Script & Analyze" : "Video Studio"}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(`pe-${m.id}`, rewriteInfo.upgradedText)
                              }
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-zinc-800 px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-amber-600 hover:text-white"
                            >
                              {copiedId === `pe-${m.id}` ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-300" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                          <div className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-[11px] leading-relaxed text-zinc-200">
                            {rewriteInfo.upgradedText}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            });
            })()
          )}

          {/* Antigravity-Style Live SSE Streaming Card */}
          {isStreamingHere && (
            <div className="flex min-w-0 justify-start">
              <div className="w-full min-w-0 overflow-hidden rounded-2xl border border-indigo-500/40 bg-gradient-to-b from-indigo-950/35 to-zinc-900/95 px-3 py-2.5 text-xs leading-relaxed text-zinc-200 shadow-lg shadow-indigo-950/30">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 truncate text-[11px] font-medium text-indigo-300">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-400" />
                    <span className="truncate">{liveStatusText}</span>
                  </span>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    <LiveRenderTimer
                      runKey={`${selected.id}:${activeTimerStartedAt || "live"}`}
                      startedAtMs={activeTimerStartedAt || Date.now()}
                      isFlowMode={isFlowMode}
                      chatType={selected.chatType}
                      liveStatusText={liveStatusText}
                      progress={activeFlowProgress}
                      gpuRuntime={effectiveGpuRuntime}
                      variant="inline"
                    />
                    <button
                      type="button"
                      disabled={stopping}
                      onClick={handleStopChat}
                      title="Stop current generation"
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-rose-500/50 bg-rose-500/20 px-2.5 py-0.5 text-[10px] font-bold text-rose-200 transition hover:bg-rose-500/35 hover:text-white disabled:opacity-50"
                    >
                      {stopping ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      ) : (
                        <Square className="h-2.5 w-2.5 fill-current" />
                      )}
                      <span>Stop</span>
                    </button>
                  </div>
                </div>
                {liveStreamText ? (
                  <div className="text-zinc-100">
                    <AntigravityMarkdown text={liveStreamText} />
                    <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-indigo-400 align-middle" />
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.2s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.1s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400" />
                  </div>
                )}
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Full-Screen Image Preview Lightbox (Download ONLY for images) */}
        {lightboxImage && (
          <div
            onClick={() => setLightboxImage(null)}
            className="fixed inset-0 z-50 flex flex-col bg-black/95 backdrop-blur-md"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/90 px-4 py-3"
            >
              <span className="flex min-w-0 items-center gap-2 truncate text-xs font-semibold text-white">
                <ImageIcon className="h-4 w-4 shrink-0 text-indigo-400" />
                <span className="truncate">{lightboxImage.fileName}</span>
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerImageDownload(
                      lightboxImage.downloadUrl || lightboxImage.url,
                      lightboxImage.fileName
                    )
                  }
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
                  title="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxImage.previewUrl}
                alt={lightboxImage.fileName}
                onClick={(e) => e.stopPropagation()}
                className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
              />
            </div>
          </div>
        )}

        {/* Full-Screen Response Reader Modal */}
        {fullViewMessage && (
          <div
            onClick={() => setFullViewMessage(null)}
            className="fixed inset-0 z-50 flex flex-col bg-zinc-950/98 backdrop-blur-md"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="mx-auto flex h-full w-full max-w-2xl flex-col"
            >
              <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/90 px-4 py-3">
                <div className="flex min-w-0 items-center gap-2">
                  <Sparkles className="h-4 w-4 shrink-0 text-indigo-400" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-white">
                      Full Response
                    </div>
                    <div className="truncate text-[10px] text-zinc-400">
                      {formatTime(fullViewMessage.createdAt)}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      copyText(`full-${fullViewMessage.id}`, fullViewMessage.content)
                    }
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                  >
                    {copiedId === `full-${fullViewMessage.id}` ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-300" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy All</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFullViewMessage(null)}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 text-[13px] leading-relaxed text-zinc-100">
                <ChatMediaPreviews
                  items={extractChatMedia(
                    fullViewMessage.content,
                    fullViewMessage.mediaAssetId,
                    selected?.userId || viewingUserId || user?.id || null
                  )}
                  isUser={fullViewMessage.role === "USER"}
                  onOpenImage={(img) => setLightboxImage(img)}
                />
                <QuickCopyFieldsBox
                  sections={extractCopyableFields(fullViewMessage.content)}
                />
                <AntigravityMarkdown text={fullViewMessage.content} />
              </div>
            </div>
          </div>
        )}

        {/* Ultra-Premium Frosted Obsidian Composer + Smart Next-Step Strip */}
        <div className="shrink-0 bg-[#06070D]/95 pb-1 pt-1">
          {/* Smart Contextual "What's Next?" Strip (eliminates creator confusion after every AI reply!) */}
          {!isStreamingHere && !showQuickPrompts && visibleMessages.length > 0 && (() => {
            const lastAssistant = [...visibleMessages]
              .reverse()
              .find((msg) => msg.role === "ASSISTANT");
            if (!lastAssistant) return null;
            const txt = lastAssistant.content || "";
            const isVideoDone =
              Boolean(lastAssistant.mediaAssetId) ||
              /video ready|uploaded to google drive|drive\.google\.com\/file/i.test(txt);
            const isStage2Review =
              isFlowMode &&
              /stage\s*2|stage\s*3|review.*approve|approve.*images|qa_|start.?frame/i.test(txt) &&
              !isVideoDone;
            const isScriptDraft =
              !isVideoDone &&
              !isStage2Review &&
              /scene\s*0?1|viral hook|0 credits|script only|part\s*1\.1|do not render/i.test(txt);

            if (!isVideoDone && !isStage2Review && !isScriptDraft) return null;

            return (
              <div className="mb-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <span className="shrink-0 text-[9px] font-bold uppercase tracking-wider text-zinc-500">
                  Next:
                </span>
                {isVideoDone ? (
                  <>
                    {onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab("videos")}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300/45 bg-gradient-to-r from-amber-400/20 to-amber-300/10 px-2.5 py-1 text-[10px] font-bold text-amber-100 transition hover:brightness-110"
                      >
                        <Film className="h-3 w-3 text-amber-300" />
                        <span>Open Videos &amp; Publish</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!pcOnline}
                      onClick={() =>
                        applyQuickPrompt(
                          "Edit visuals of this video reusing the exact same voiceover (0 credits). Changes I want: "
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-40"
                    >
                      <Wand2 className="h-3 w-3 text-emerald-300" />
                      <span>Edit Visuals (0 cr)</span>
                    </button>
                  </>
                ) : isStage2Review ? (
                  <>
                    <button
                      type="button"
                      disabled={!pcOnline}
                      onClick={() =>
                        void submitPrompt(
                          "Images approved! Proceed to Stage 4 and render the full video cleanly."
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300/50 bg-gradient-to-r from-amber-400 to-amber-300 px-3 py-1 text-[10px] font-extrabold text-zinc-950 shadow-sm transition hover:brightness-110 disabled:opacity-40"
                    >
                      <Check className="h-3 w-3" />
                      <span>Approve Images &amp; Render Video</span>
                    </button>
                    <button
                      type="button"
                      disabled={!pcOnline}
                      onClick={() =>
                        applyQuickPrompt(
                          "Please regenerate ONLY this Stage 2 image (0 video credits) before we render videos: "
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
                    >
                      <span>Fix an Image (0 cr)</span>
                    </button>
                  </>
                ) : isScriptDraft ? (
                  <>
                    <button
                      type="button"
                      disabled={!pcOnline}
                      onClick={() => {
                        const looksLong =
                          /16:9|1920\s*[x×]\s*1080|long\s+video|remotion.*long|8[–-]15\s*min|10[–-]15\s*min|scene\s*0?5/i.test(
                            txt
                          ) && !/9:16|1080\s*[x×]\s*1920|\bshort\b/i.test(txt);
                        void submitPrompt(
                          isFlowMode
                            ? "Script approved! Generate Stage 1 files + Stage 2 FREE Nano Banana 3 preview sheets in the exact format & link mode above and pause for my review before paid video credits."
                            : looksLong
                            ? "Script approved! Please render the full 16:9 Remotion 4 Long Video (1920x1080, video_kind: LONG, studio-edit V6 GPU 0) now with Hindi voiceover and crisp motion graphics."
                            : "Script approved! Please render the full 9:16 HD Motion video now with Hindi voiceover and crisp motion graphics."
                        );
                      }}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300/50 bg-gradient-to-r from-amber-400 to-amber-300 px-3 py-1 text-[10px] font-extrabold text-zinc-950 shadow-sm transition hover:brightness-110 disabled:opacity-40"
                    >
                      <Check className="h-3 w-3" />
                      <span>
                        {isFlowMode
                          ? "Approve Script → Free 3D Previews"
                          : "Approve Script & Render Video"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!pcOnline}
                      onClick={() =>
                        applyQuickPrompt("Refine this script (0 credits, do not render yet): ")
                      }
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
                    >
                      <span>Tweak Script (0 cr)</span>
                    </button>
                  </>
                ) : null}
              </div>
            );
          })()}

          {!isAdmin &&
            user &&
            (user.creditBalance ?? 0) < (isAnalyzeTab ? 100 : 800) && (
              <div className="mb-1.5 flex flex-col gap-1.5 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200 sm:flex-row sm:items-center sm:justify-between">
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="leading-snug">
                    Low Credits:{" "}
                    <strong>{(user.creditBalance ?? 0).toLocaleString()} cr</strong>{" "}
                    left
                  </span>
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      `Main apne AI videos (animation, explainer, cartoon, 3D & real AI human) Rivaansh Studio se bana raha hoon! Sirf ₹99 mein 3 HD videos trial + mere link se join karne par hum dono ko +300 FREE credits milenge:\n${
                        typeof window !== "undefined" ? window.location.origin : "https://studio.rivaanshprep.com"
                      }/login?ref=${encodeURIComponent(user.username)}`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25"
                  >
                    +300 Free
                  </a>
                  {onOpenBuyCredits && (
                    <button
                      type="button"
                      onClick={onOpenBuyCredits}
                      className="whitespace-nowrap rounded-lg bg-gradient-to-r from-amber-400 to-amber-300 px-2.5 py-1 text-[10px] font-bold text-[#090B12] hover:brightness-105"
                    >
                      Top Up
                    </button>
                  )}
                </div>
              </div>
            )}

          {/* Luxury Obsidian & Champagne Gold Composer (Supports Ctrl+V Image Paste & Drag-Drop) */}
          <form
            onSubmit={handleSend}
            onPaste={handleComposerPaste}
            onDragOver={(e) => {
              e.preventDefault();
              if (!dragOverComposer) setDragOverComposer(true);
            }}
            onDragLeave={() => setDragOverComposer(false)}
            onDrop={handleComposerDrop}
            className={`overflow-hidden rounded-2xl border bg-[#0F1220]/95 shadow-xl shadow-black/60 transition focus-within:border-amber-300/55 focus-within:ring-1 focus-within:ring-amber-300/20 ${
              dragOverComposer
                ? "border-amber-300 ring-2 ring-amber-300/40"
                : "border-white/[0.11]"
            }`}
          >
            {/* Attached / Pasted File Preview Chips */}
            {pendingFiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-b border-zinc-800/80 px-3 py-2">
                {pendingFiles.map((item) => (
                  <div
                    key={item.id}
                    className="flex max-w-full items-center gap-2 rounded-xl border border-zinc-700/80 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
                  >
                    {item.previewUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxImage({
                            kind: "image",
                            url: item.previewUrl!,
                            previewUrl: item.previewUrl!,
                            downloadUrl: item.previewUrl!,
                            fileName: item.file.name,
                          })
                        }
                        title="Preview pasted/attached image"
                        className="shrink-0 overflow-hidden rounded-lg ring-1 ring-white/15 transition hover:ring-amber-300/60"
                      >
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="h-9 w-9 object-cover"
                        />
                      </button>
                    ) : (
                      <FileText className="h-4 w-4 shrink-0 text-indigo-400" />
                    )}
                    <span className="max-w-[140px] truncate font-medium">
                      {item.file.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => removePendingFile(item.id)}
                      title="Remove attachment"
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Row 1: Full-Width Spacious Auto-Growing Input */}
            <textarea
              ref={textareaRef}
              rows={2}
              disabled={!pcOnline || sending}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                !pcOnline
                  ? "Studio offline..."
                  : isStreamingHere
                  ? "Add a follow-up prompt or Ctrl+V paste an image..."
                  : isFlowMode && isAnalyzeTab
                  ? "Ask for a 6–8s scene-by-scene Hindi script or Ctrl+V paste reference image..."
                  : isFlowMode
                  ? "Describe your story or Ctrl+V paste a reference image for Google Flow..."
                  : isAnalyzeTab
                  ? "Paste a Reel/Short URL, topic, or Ctrl+V paste screenshot to analyze..."
                  : "Describe your Reel topic, paste a URL/script, or Ctrl+V paste an image..."
              }
              className="max-h-[200px] min-h-[56px] w-full resize-none bg-transparent px-3.5 pb-1.5 pt-2.5 text-sm leading-relaxed text-white placeholder-zinc-500 focus:outline-none disabled:opacity-50"
            />

            {/* Row 2: Strictly Single-Row Mobile-Safe Action Bar (Zero 2-3 Row Wrapping!) */}
            <div className="flex h-11 flex-nowrap items-center justify-between gap-1.5 border-t border-white/[0.06] bg-black/25 px-2">
              <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,.pdf,.txt,.md,.csv,.json,.doc,.docx"
                  onChange={handleFilePicked}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={!pcOnline || sending}
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach photo, PDF, or script"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition hover:bg-white/[0.07] hover:text-amber-200 disabled:opacity-40"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!pcOnline || sending}
                  onClick={handlePasteImageButton}
                  title="Paste copied image from clipboard (or press Ctrl+V in input)"
                  className="hidden h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.03] px-2 text-[11px] font-medium text-zinc-300 transition hover:border-amber-300/45 hover:bg-amber-400/10 hover:text-amber-200 disabled:opacity-40 sm:inline-flex"
                >
                  <ClipboardPaste className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span>Paste Img</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowQuickPrompts((v) => !v)}
                  title={
                    isFlowMode
                      ? "Google Flow Production Blueprints & Default Template"
                      : "Motion Studio Production Blueprints & Default Template"
                  }
                  className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2 text-[11px] font-semibold transition ${
                    showQuickPrompts
                      ? isFlowMode
                        ? "border border-amber-300/45 bg-amber-400/15 text-amber-200"
                        : "border border-violet-400/45 bg-violet-500/15 text-violet-200"
                      : isFlowMode
                      ? "border border-amber-300/20 bg-amber-400/[0.06] text-amber-200/90 hover:border-amber-300/45 hover:bg-amber-400/15"
                      : "border border-violet-400/20 bg-violet-500/[0.08] text-violet-200/90 hover:border-violet-400/45 hover:bg-violet-500/15"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">Templates</span>
                </button>
                {isFlowMode && (
                  <button
                    type="button"
                    disabled={savingFlowQuality}
                    onClick={() =>
                      void handleChangeFlowDownloadQuality(
                        flowConfig?.downloadQuality === "1080P" ? "720P" : "1080P"
                      )
                    }
                    title={
                      flowConfig?.downloadQuality === "1080P"
                        ? "Flow clip download: 1080p HD Upscaled (takes +30–60s extra per clip). Tap to switch to 720p Fast."
                        : "Flow clip download: 720p Original (instant download; final master still 1080p). Tap to switch to 1080p HD (+30–60s/clip)."
                    }
                    className={`hidden h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2 text-[10px] font-bold transition disabled:opacity-50 sm:inline-flex ${
                      flowConfig?.downloadQuality === "1080P"
                        ? "border-amber-300/45 bg-amber-400/15 text-amber-200 hover:bg-amber-400/20"
                        : "border-emerald-400/30 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400/50 hover:bg-emerald-500/15"
                    }`}
                  >
                    {savingFlowQuality ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    ) : flowConfig?.downloadQuality === "1080P" ? (
                      <Clock className="h-3 w-3 shrink-0 text-amber-300" />
                    ) : (
                      <Zap className="h-3 w-3 shrink-0 text-emerald-300" />
                    )}
                    <span>
                      {flowConfig?.downloadQuality === "1080P"
                        ? "1080p HD ⏱"
                        : "720p Fast"}
                    </span>
                  </button>
                )}
                {/* Single Unified Studio Tools Trigger (Model, Voice, vidIQ, Thumbnail Pro, Undo) */}
                <button
                  type="button"
                  onClick={() => setToolsSheetOpen(true)}
                  title="Studio Tools: Video Model, Voice, vidIQ, Thumbnail Pro & Undo"
                  className="inline-flex h-8 min-w-0 max-w-[180px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.1] bg-white/[0.04] px-2.5 text-[11px] font-semibold text-zinc-200 transition hover:border-amber-300/45 hover:bg-white/[0.08] hover:text-amber-100 sm:max-w-[230px]"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="min-w-0 flex-1 truncate text-left">
                    {isFlowMode
                      ? flowConfig?.modelLabel || "Veo 3.1-Lite"
                      : (() => {
                          const vid =
                            activeVoiceCfg?.voiceId ||
                            user?.elevenLabsVoiceId ||
                            "FZkK3TvQ0pjyDmT8fzIW";
                          const match = voiceCatalog.find((v) => v.voiceId === vid);
                          return match ? match.name : "Studio Tools";
                        })()}
                  </span>
                  {vidiqConfig?.linked && (
                    <span
                      title="vidIQ Connected"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                    />
                  )}
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {isStreamingHere && (
                  <button
                    type="button"
                    disabled={stopping}
                    onClick={handleStopChat}
                    title="Stop active generation"
                    className="inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-rose-500/60 bg-rose-600/90 px-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-rose-500 disabled:opacity-50"
                  >
                    {stopping ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Square className="h-3 w-3 fill-current" />
                    )}
                    <span>Stop</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={
                    !pcOnline ||
                    sending ||
                    (!promptInput.trim() && pendingFiles.length === 0)
                  }
                  title={
                    isStreamingHere
                      ? "Queue follow-up prompt (runs right after current step)"
                      : "Send message"
                  }
                  className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold shadow-sm transition disabled:opacity-40 ${
                    isStreamingHere && (promptInput.trim() || pendingFiles.length > 0)
                      ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
                      : "studio-violet-glow bg-gradient-to-r from-violet-600 to-indigo-600 text-white hover:brightness-110"
                  }`}
                >
                  {sending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isStreamingHere && (promptInput.trim() || pendingFiles.length > 0) ? (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>Send</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* Clean Obsidian & Champagne Gold Studio Tools Bottom-Sheet (Model, Voice, vidIQ, Thumbnail Pro, Paste Img, Undo) */}
        {toolsSheetOpen && (
          <div
            onClick={() => setToolsSheetOpen(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="studio-modal flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-400/15 text-amber-300">
                    <SlidersHorizontal className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-white">Studio Tools</h3>
                    <p className="truncate text-[10px] text-zinc-400">
                      {isFlowMode ? "Google Flow PRO Settings" : "Motion Studio Settings"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setToolsSheetOpen(false)}
                  className="shrink-0 rounded-xl border border-white/[0.08] bg-white/[0.04] p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
                {isFlowMode && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setToolsSheetOpen(false);
                        setFlowModalOpen(true);
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-2xl border border-amber-300/30 bg-amber-400/[0.07] px-3.5 py-3 text-left transition hover:border-amber-300/55 hover:bg-amber-400/[0.12]"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <Crown className="h-4 w-4 shrink-0 text-amber-300" />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-white">
                            Video Model &amp; Mode
                          </div>
                          <div className="truncate text-[11px] text-amber-200/85">
                            {flowConfig?.modelLabel || "Veo 3.1-Lite"} •{" "}
                            {(flowConfig?.creditsPerScene ?? 500).toLocaleString()} cr/scene •{" "}
                            {flowConfig?.generationMode === "INGREDIENTS_TO_VIDEO"
                              ? "Ingredients"
                              : flowConfig?.generationMode === "TEXT_TO_VIDEO"
                              ? "Text-to-Video"
                              : "Image-to-Video"}{" "}
                            •{" "}
                            {flowConfig?.downloadQuality === "1080P"
                              ? "1080p HD"
                              : "720p Fast"}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-amber-300" />
                    </button>

                    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                            <Download className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                            <span className="truncate">Flow Clip Download Quality</span>
                          </div>
                          <p className="mt-0.5 text-[10px] leading-snug text-zinc-400">
                            {flowConfig?.downloadQuality === "1080P"
                              ? "1080p HD upscales each clip in Flow (+30–60s extra per clip)."
                              : "720p Original downloads instantly; final export is still 1080p30."}
                          </p>
                        </div>
                        {savingFlowQuality && (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
                        )}
                      </div>
                      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={savingFlowQuality}
                          onClick={() => void handleChangeFlowDownloadQuality("720P")}
                          className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-2 text-[11px] font-bold transition disabled:opacity-50 ${
                            flowConfig?.downloadQuality !== "1080P"
                              ? "border-emerald-400/55 bg-emerald-500/15 text-emerald-100"
                              : "border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          <Zap className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                          <span>720p Fast</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingFlowQuality}
                          onClick={() => void handleChangeFlowDownloadQuality("1080P")}
                          className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-2 text-[11px] font-bold transition disabled:opacity-50 ${
                            flowConfig?.downloadQuality === "1080P"
                              ? "border-amber-300/55 bg-amber-400/15 text-amber-100"
                              : "border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                          <span>1080p HD ⏱</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {(!isFlowMode || flowConfig?.audioMode !== "NATIVE_LIPSYNC") && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsSheetOpen(false);
                      setVoiceModalOpen(true);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3 text-left transition hover:border-amber-300/40 hover:bg-white/[0.06]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <AudioLines className="h-4 w-4 shrink-0 text-amber-300" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-white">
                          ElevenLabs Voice
                        </div>
                        <div className="truncate text-[11px] text-zinc-400">
                          {(() => {
                            const scopedCfg = isFlowMode
                              ? activeFlowVoiceCfg || activeVoiceCfg
                              : activeVoiceCfg;
                            const vid =
                              scopedCfg?.voiceId ||
                              user?.elevenLabsVoiceId ||
                              "FZkK3TvQ0pjyDmT8fzIW";
                            const match = voiceCatalog.find((v) => v.voiceId === vid);
                            const label = match ? match.name : vid;
                            return `${label} • ${getShortModelLabel(
                              scopedCfg?.modelId || user?.elevenLabsModelId
                            )}`;
                          })()}
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-zinc-400" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setToolsSheetOpen(false);
                    setVidiqModalOpen(true);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3 text-left transition hover:border-amber-300/40 hover:bg-white/[0.06]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <TrendingUp
                      className={`h-4 w-4 shrink-0 ${
                        vidiqConfig?.linked ? "text-emerald-400" : "text-zinc-300"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-white">
                        vidIQ SEO &amp; Outliers
                      </div>
                      <div className="truncate text-[11px] text-zinc-400">
                        {vidiqConfig?.linked
                          ? `Connected (${vidiqConfig.keyHint || "active"})`
                          : "Link API key for live viral hooks & titles"}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      vidiqConfig?.linked
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-white/[0.06] text-zinc-300"
                    }`}
                  >
                    {vidiqConfig?.linked ? "Connected" : "Link"}
                  </span>
                </button>

                {!isAnalyzeTab && (
                  <>
                    <button
                      type="button"
                      disabled={!pcOnline || sending}
                      onClick={() => {
                        setToolsSheetOpen(false);
                        if (activeFlowProgress) {
                          setTopPopupOpen(true);
                          setTimeout(() => setShortsModalSignal((n) => n + 1), 60);
                        } else {
                          setPromptInput(
                            buildStandaloneShortPrompt({
                              studioMode: isFlowMode ? "FLOW" : "MOTION",
                              scriptFirst: true,
                            })
                          );
                          setHandoffNotice(
                            "Loaded 9:16 Short prompt (switch to Linked inside Full-Screen Studio -> Shorts anytime)!"
                          );
                          setTimeout(() => setHandoffNotice(null), 5000);
                          setTimeout(() => textareaRef.current?.focus(), 60);
                        }
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3 text-left transition hover:border-amber-300/40 hover:bg-white/[0.06] disabled:opacity-40"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <Smartphone className="h-4 w-4 shrink-0 text-emerald-300" />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-white">
                            9:16 Shorts Studio (Linked &amp; Standalone)
                          </div>
                          <div className="truncate text-[11px] text-zinc-400">
                            Organize &amp; build Linked Funnel or Standalone Shorts
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-zinc-400" />
                    </button>

                    <button
                      type="button"
                      disabled={!pcOnline || sending}
                      onClick={() => {
                        setToolsSheetOpen(false);
                        if (activeFlowProgress) {
                          setTopPopupOpen(true);
                          setTimeout(() => setThumbModalSignal((n) => n + 1), 60);
                        } else {
                          setPromptInput(
                            buildNanoBananaProThumbnailPrompt({
                              studioMode: isFlowMode ? "FLOW" : "MOTION",
                              variantCount: 1,
                              includeText: true,
                            })
                          );
                          setHandoffNotice(
                            isFlowMode
                              ? "Loaded Nano Banana Pro YouTube Thumbnail prompt — review or tap Send!"
                              : "Loaded 16:9 Remotion YouTube Thumbnail prompt — review or tap Send!"
                          );
                          setTimeout(() => setHandoffNotice(null), 5000);
                          setTimeout(() => textareaRef.current?.focus(), 60);
                        }
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3 text-left transition hover:border-amber-300/40 hover:bg-white/[0.06] disabled:opacity-40"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <ImagePlus className="h-4 w-4 shrink-0 text-amber-300" />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-white">
                            YouTube Thumbnail ({isFlowMode ? "Nano Banana Pro" : "16:9 Remotion / Pro"})
                          </div>
                          <div className="truncate text-[11px] text-zinc-400">
                            Generate high-CTR 16:9 thumbnail preview
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-zinc-400" />
                    </button>
                  </>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!pcOnline || sending}
                    onClick={() => {
                      setToolsSheetOpen(false);
                      void handlePasteImageButton();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2.5 text-xs font-semibold text-zinc-200 transition hover:border-amber-300/40 hover:text-amber-100 disabled:opacity-40"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <span>Paste Image</span>
                  </button>
                  {visibleMessages.some((m) => m.role === "USER") && (
                    <button
                      type="button"
                      disabled={undoing || sending}
                      onClick={() => {
                        setToolsSheetOpen(false);
                        void handleUndoLastTurn();
                      }}
                      className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2.5 text-xs font-semibold text-zinc-200 transition hover:border-rose-400/45 hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-40"
                    >
                      {undoing ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <Undo2 className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      )}
                      <span>Undo Turn</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {voiceModalOpen && (
          <VoiceConfigModal
            mode="user"
            studioScope={isFlowMode ? "FLOW" : "MOTION"}
            flowEnabled={Boolean(flowConfig?.enabled || isAdmin)}
            targetUserId={voiceTargetUserId}
            channelLabel={activeChannelUser?.channelName || activeChannelUser?.username}
            onClose={() => setVoiceModalOpen(false)}
            onSaved={(effective, voices, flowEffective) => {
              setActiveVoiceCfg(effective);
              setActiveFlowVoiceCfg(flowEffective || effective);
              setVoiceCatalog(voices);
            }}
          />
        )}

        {flowModalOpen && (
          <FlowConfigModal
            config={flowConfig}
            isAdmin={isAdmin}
            targetUserId={voiceTargetUserId}
            onClose={() => setFlowModalOpen(false)}
            onSaved={(updated) => setFlowConfig(updated)}
          />
        )}

        <TemplateGallerySheet
          open={showQuickPrompts}
          studioScope={isFlowMode ? "FLOW" : "MOTION"}
          flowEnabled={hasFlowStudio}
          isAnalyzeTab={isAnalyzeTab}
          targetUserId={voiceTargetUserId}
          activeStorySlug={activeFlowProgress?.storySlug || null}
          flowDownloadQuality={
            flowConfig?.downloadQuality === "1080P" ? "1080P" : "720P"
          }
          onChangeFlowDownloadQuality={handleChangeFlowDownloadQuality}
          onUpgradeFlow={() => setFlowUpgradeModalOpen(true)}
          onSwitchStudioScope={(nextScope) => {
            if (nextScope === "FLOW" && !isFlowMode) {
              const target = flowPromptConv || flowVideoConv;
              if (target) openConversation(target, target.userId);
            } else if (nextScope === "MOTION" && isFlowMode) {
              const target = motionPromptConv || motionVideoConv;
              if (target) openConversation(target, target.userId);
            }
          }}
          onInsertCompiled={(compiled, selectedScope) => {
            setPromptInput(compiled.compiledPrompt);
            setShowQuickPrompts(false);
            setHandoffNotice(
              `Loaded ${selectedScope === "FLOW" ? "Google Flow" : "Motion Studio"} blueprint (${compiled.estimatedTimeNote || compiled.targetRoute}) — review or tap Send!`
            );
            setTimeout(() => setHandoffNotice(null), 5000);
            setTimeout(() => textareaRef.current?.focus(), 60);
          }}
          onClose={() => setShowQuickPrompts(false)}
        />

        {flowUpgradeModalOpen && (
          <div
            onClick={() => setFlowUpgradeModalOpen(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="studio-modal flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-gradient-to-r from-amber-400/12 via-violet-500/10 to-transparent px-4 py-3.5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-400/15 text-amber-300">
                    <Crown className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="truncate text-sm font-extrabold text-white">
                        Upgrade to Google Flow
                      </h3>
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-300 px-1.5 py-0.5 text-[9px] font-extrabold text-zinc-950">
                        PRO
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-zinc-400">
                      10–15 min Cinema Stories, 3D AI Videos &amp; Veo/Omni
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFlowUpgradeModalOpen(false)}
                  className="shrink-0 rounded-xl border border-white/[0.08] bg-white/[0.04] p-1.5 text-zinc-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-xs">
                <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
                  <div className="text-[11px] font-bold text-amber-200">
                    What unlocks with Google Flow Studio:
                  </div>
                  <ul className="space-y-2 text-[11px] text-zinc-300">
                    <li className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>
                        <strong className="text-white">Veo 3.1-Lite, Omni 1.1 &amp; Omni 1.2</strong> — smooth 6–8s AI video scenes with locked character &amp; outfit consistency.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>
                        <strong className="text-white">FREE Nano Banana 3 Character &amp; Scene Keyframes</strong> — preview &amp; approve all story visuals at 0 credits before rendering video.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>
                        <strong className="text-white">16:9 Long-Form + Linked 9:16 Shorts + 4K Thumbnail</strong> — complete YouTube monetization pipeline with separate Drive &amp; Channel publishing.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>
                        <strong className="text-white">Studio-Managed Google Flow Access</strong> — zero Google AI Ultra setup needed on your side.
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300/30 bg-amber-400/10 px-3 py-2 text-[11px]">
                  <span className="min-w-0 flex-1 text-amber-100">
                    VIP Pro Access • Instant Admin Activation
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-extrabold text-amber-200">
                    ₹1,999–₹2,999/mo
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-white/[0.08] bg-[#080A12] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between">
                {onOpenBuyCredits ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFlowUpgradeModalOpen(false);
                      onOpenBuyCredits();
                    }}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <Zap className="h-3.5 w-3.5 text-amber-300" />
                    <span>Buy Credits</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setFlowUpgradeModalOpen(false)}
                    className="shrink-0 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:text-white"
                  >
                    Maybe Later
                  </button>
                )}
                <a
                  href={`https://wa.me/917463954350?text=${encodeURIComponent(
                    `Hi Rivaansh Studio! I want to upgrade to Google Flow Studio (Realistic AI Human & Cinema Long-Video Access) for my channel "${
                      activeChannelUser?.channelName || user?.channelName || user?.username || ""
                    }" (@${activeChannelUser?.username || user?.username || ""}).`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="studio-gold-glow inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-4 py-2 text-xs font-extrabold text-zinc-950 transition hover:brightness-105"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>Upgrade on WhatsApp</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </a>
              </div>
            </div>
          </div>
        )}

        {vidiqModalOpen && (
          <VidiqConfigModal
            initialConfig={vidiqConfig}
            targetUserId={voiceTargetUserId}
            channelLabel={activeChannelUser?.channelName || activeChannelUser?.username}
            onClose={() => setVidiqModalOpen(false)}
            onSaved={(updated) => setVidiqConfig(updated)}
          />
        )}
      </div>
    );
  }

  // No conversation assigned yet
  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center">
        <MessageSquare className="mx-auto mb-3 h-8 w-8 text-indigo-400" />
        <h2 className="text-sm font-semibold text-white">
          No Chat Assigned Yet
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Your admin hasn&apos;t linked an Antigravity conversation ID to your
          account yet. Ask your admin to assign it from the Team tab.
        </p>
      </div>
    );
  }

  const available = connectorStatus?.availableConversations || [];
  const targetUserId = viewingUserId || user?.id || "";
  const targetUserObj = adminUsers.find((u) => u.id === targetUserId) || user;
  const targetLabel = targetUserObj
    ? `${targetUserObj.channelName || targetUserObj.username} (@${targetUserObj.username})`
    : "Admin";
  const canReassignError = Boolean(error && /already linked to @/i.test(error));

  return (
    <div className="space-y-3 overflow-y-auto pb-8">
      {isAdmin && adminUsers.length > 1 && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/90 bg-zinc-900/70 px-2.5 py-1.5 text-[11px]">
          <span className="shrink-0 font-medium text-zinc-400">Channel:</span>
          <select
            value={viewingUserId || user?.id || ""}
            onChange={(e) => {
              const nextUid = e.target.value;
              viewingUserIdRef.current = nextUid;
              setViewingUserId(nextUid);
              onViewingUserChange?.(nextUid);
              setError(null);
              loadUserChat("VIDEO", nextUid);
            }}
            className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-white focus:border-indigo-500 focus:outline-none"
          >
            {adminUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.channelName || u.username} (@{u.username})
                {u.id === user?.id ? " — You" : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
        <Link2 className="h-4 w-4 text-indigo-400" />
        Link Conversation ID for {targetLabel}
      </div>
      {error && (
        <div className="mb-3 space-y-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          <div>{error}</div>
          {canReassignError && agyIdInput.trim() && (
            <button
              type="button"
              disabled={linking}
              onClick={() => handleAdminLink(undefined, { reassign: true })}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
            >
              {linking ? "Moving..." : `Move & Assign to ${targetLabel}`}
            </button>
          )}
        </div>
      )}
      <form onSubmit={(e) => handleAdminLink(e)} className="space-y-3">
        {available.length > 0 && (
          <select
            value={agyIdInput}
            onChange={(e) => {
              const id = e.target.value;
              setAgyIdInput(id);
              const found = available.find((c) => c.id === id);
              if (found && !titleInput) setTitleInput(found.title);
            }}
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">
              Pick a conversation discovered on your PC ({available.length})...
            </option>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.id.slice(0, 8)}...)
              </option>
            ))}
          </select>
        )}

        <div className="grid gap-2.5 sm:grid-cols-2">
          <input
            type="text"
            required
            placeholder="Antigravity conversationId"
            value={agyIdInput}
            onChange={(e) => setAgyIdInput(e.target.value)}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            placeholder="Display title (optional)"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={linking}
          className="w-full rounded-xl bg-indigo-600 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {linking ? "Linking..." : `Link to ${targetUserObj?.channelName || targetUserObj?.username || "User"} & Sync`}
        </button>
      </form>
    </section>
    </div>
  );
}
