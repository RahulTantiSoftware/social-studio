"use client";

import { useEffect, useState } from "react";
import {
  MetaAccountSummaryDto,
  PendingOAuthSelectionDto,
  socialApi,
  SocialAccountDto,
  SocialPlatform,
  SocialProviderDto,
  type StudioScope,
} from "@/lib/api";
import {
  Youtube,
  Instagram,
  Facebook,
  HardDrive,
  LogIn,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Settings2,
  X,
  Film,
  Sparkles,
  RefreshCw,
  Users,
  Heart,
  MessageCircle,
  ExternalLink,
} from "lucide-react";

const PLATFORM_META: Record<
  SocialPlatform,
  { label: string; buttonLabel: string; color: string; hint: string }
> = {
  YOUTUBE: {
    label: "YouTube",
    buttonLabel: "Sign in with Google",
    color: "text-red-400 bg-red-500/15",
    hint: "Sign in with your Google email or mobile — token saved automatically",
  },
  INSTAGRAM: {
    label: "Instagram",
    buttonLabel: "Sign in with Instagram",
    color: "text-pink-400 bg-pink-500/15",
    hint: "Sign in directly with your Instagram account — token saved automatically",
  },
  FACEBOOK: {
    label: "Facebook",
    buttonLabel: "Sign in with Facebook",
    color: "text-blue-400 bg-blue-500/15",
    hint: "Sign in with your Facebook email or mobile — token saved automatically",
  },
  GOOGLE_DRIVE: {
    label: "Google Drive",
    buttonLabel: "Connect Google Drive",
    color: "text-emerald-400 bg-emerald-500/15",
    hint: "Store & sync channel videos, scripts, and assets to your Google Drive",
  },
};

function PlatformIcon({ platform }: { platform: SocialPlatform }) {
  if (platform === "YOUTUBE") return <Youtube className="h-4 w-4" />;
  if (platform === "INSTAGRAM") return <Instagram className="h-4 w-4" />;
  if (platform === "GOOGLE_DRIVE") return <HardDrive className="h-4 w-4" />;
  return <Facebook className="h-4 w-4" />;
}

export function SocialPanel({
  isAdmin,
  targetUserId,
  canConnectForTarget = false,
  viewingUserLabel,
  metaPublishingEnabled,
  flowStudioEnabled = false,
  initialStudio = "MOTION",
  onStudioChange,
  oauthNotice,
  pendingPickId,
  onPickComplete,
}: {
  isAdmin: boolean;
  targetUserId?: string;
  canConnectForTarget?: boolean;
  viewingUserLabel?: string;
  metaPublishingEnabled?: boolean;
  flowStudioEnabled?: boolean;
  initialStudio?: StudioScope;
  onStudioChange?: (scope: StudioScope) => void;
  oauthNotice: { type: "success" | "error"; text: string } | null;
  pendingPickId?: string | null;
  onPickComplete?: (connectedName?: string) => void;
}) {
  const isViewingAnotherUser = Boolean(targetUserId);
  const canConnectOAuth = !isViewingAnotherUser || canConnectForTarget;
  const canUseMeta = metaPublishingEnabled ?? true;
  const [activeStudio, setActiveStudio] = useState<StudioScope>(
    flowStudioEnabled && initialStudio === "FLOW" ? "FLOW" : "MOTION"
  );
  const [providers, setProviders] = useState<SocialProviderDto[]>([]);
  const [accounts, setAccounts] = useState<SocialAccountDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<SocialPlatform | null>(null);
  const [pendingSelection, setPendingSelection] =
    useState<PendingOAuthSelectionDto | null>(null);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [metaSummaries, setMetaSummaries] = useState<
    Record<string, MetaAccountSummaryDto>
  >({});
  const [loadingSummaryIds, setLoadingSummaryIds] = useState<
    Record<string, boolean>
  >({});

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

  const effectiveStudio: StudioScope = flowStudioEnabled ? activeStudio : "MOTION";
  const normalizeAccScope = (acc: SocialAccountDto): StudioScope =>
    acc.studioScope === "FLOW" ? "FLOW" : "MOTION";

  const motionAccounts = accounts.filter((a) => normalizeAccScope(a) === "MOTION");
  const flowAccounts = accounts.filter((a) => normalizeAccScope(a) === "FLOW");
  const scopedAccounts = effectiveStudio === "FLOW" ? flowAccounts : motionAccounts;
  const motionConnectedPlatforms = new Set(
    motionAccounts.filter((a) => a.status === "CONNECTED").map((a) => a.platform)
  ).size;
  const flowConnectedPlatforms = new Set(
    flowAccounts.filter((a) => a.status === "CONNECTED").map((a) => a.platform)
  ).size;

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [p, a] = await Promise.all([
        socialApi.providers(),
        socialApi.accounts(undefined, targetUserId),
      ]);
      setProviders(p);
      setAccounts(a);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load social accounts"
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadMetaSummary(accountId: string) {
    setLoadingSummaryIds((prev) => ({ ...prev, [accountId]: true }));
    try {
      const summary = await socialApi.metaSummary(accountId);
      setMetaSummaries((prev) => ({ ...prev, [accountId]: summary }));
    } catch {
      // keep card clean on network hiccup
    } finally {
      setLoadingSummaryIds((prev) => ({ ...prev, [accountId]: false }));
    }
  }

  useEffect(() => {
    setMetaSummaries({});
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUserId]);

  useEffect(() => {
    const metaAccs = accounts.filter(
      (a) =>
        a.status === "CONNECTED" &&
        (a.platform === "FACEBOOK" || a.platform === "INSTAGRAM")
    );
    for (const acc of metaAccs) {
      if (!metaSummaries[acc.id] && !loadingSummaryIds[acc.id]) {
        loadMetaSummary(acc.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts]);

  useEffect(() => {
    if (!pendingPickId) {
      setPendingSelection(null);
      return;
    }
    socialApi
      .getPendingSelection(pendingPickId)
      .then((sel) => {
        setPendingSelection(sel);
        if (flowStudioEnabled && sel.studioScope === "FLOW") {
          setActiveStudio("FLOW");
        }
      })
      .catch((err) => {
        setError(
          err instanceof Error
            ? err.message
            : "Page selection expired — please tap Sign in again"
        );
        onPickComplete?.();
      });
  }, [pendingPickId]);

  async function handleSelectCandidate(candidateId: string) {
    if (!pendingSelection) return;
    setSelectingId(candidateId);
    setError(null);
    try {
      const saved = await socialApi.selectPendingCandidate(
        pendingSelection.pickId,
        candidateId
      );
      setPendingSelection(null);
      await loadAll();
      onPickComplete?.(saved.accountName);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to connect selected Page"
      );
    } finally {
      setSelectingId(null);
    }
  }

  async function handleOAuthConnect(platform: SocialPlatform) {
    setError(null);
    setConnecting(platform);
    try {
      const { authUrl } = await socialApi.startOAuth(
        platform,
        effectiveStudio,
        isViewingAnotherUser ? targetUserId : undefined
      );
      window.location.href = authUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "OAuth sign-in not configured yet");
      setConnecting(null);
    }
  }

  async function handleDisconnect(acc: SocialAccountDto) {
    if (!confirm(`Disconnect ${acc.platform} (${acc.accountName})?`)) return;
    await socialApi.disconnect(acc.id);
    await loadAll();
  }

  const unconfigured = providers.filter((p) => !p.configured);

  return (
    <div className="space-y-5 overflow-x-hidden">
      {/* Step 3 Guided Header Card — Obsidian & Champagne Gold */}
      <div className="studio-card flex items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
            <span>Step 3 • Auto-Save &amp; Publish</span>
          </div>
          <h1 className="mt-0.5 truncate text-sm font-extrabold text-white">
            Connect Your Channels Once
          </h1>
          <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
            Link Google Drive for automatic HD video backup, plus YouTube, Instagram &amp; Facebook for 1-tap publishing.
          </p>
        </div>
      </div>

      {isViewingAnotherUser && (
        <div
          className={`rounded-xl border px-3 py-2 text-[11px] ${
            canConnectForTarget
              ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-200"
              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
          }`}
        >
          {canConnectForTarget ? "Managing" : "Viewing"} connected social &amp; Google Drive accounts for{" "}
          <strong className="text-white">{viewingUserLabel || "selected user"}</strong>.{" "}
          {canConnectForTarget
            ? "New OAuth connections save directly to this channel."
            : "To connect new OAuth accounts, the creator signs in from their own session."}
        </div>
      )}
      {oauthNotice && (
        <div
          className={`break-words [overflow-wrap:anywhere] rounded-xl border px-3 py-2.5 text-xs ${
            oauthNotice.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-red-500/30 bg-red-500/10 text-red-300"
          }`}
        >
          {oauthNotice.text}
        </div>
      )}

      {error && (
        <div className="break-words [overflow-wrap:anywhere] rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Dual-Studio Social Switcher (Shown ONLY when Google Flow Studio is enabled for this creator) */}
      {flowStudioEnabled && (
        <div className="space-y-2">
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
                {motionConnectedPlatforms}/4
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
                {flowConnectedPlatforms}/4
              </span>
            </button>
          </div>
          <p className="px-1 text-[11px] leading-snug text-zinc-400">
            {effectiveStudio === "FLOW"
              ? "Same Google Drive works for both studios automatically (Flow videos save in \"Social Studio - Google Flow\" and stay separate from Motion videos), or connect a different Drive anytime."
              : "Same Google Drive works for both studios automatically (Motion videos save in \"Social Studio\" and stay separate from Google Flow videos), or connect a different Drive anytime."}
          </p>
        </div>
      )}

      {/* One-Tap Email / Mobile Sign-In (Official OAuth 2.0 — No Token Pasting!) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {flowStudioEnabled
              ? effectiveStudio === "FLOW"
                ? "Google Flow — Connect Accounts"
                : "Motion Studio — Connect Accounts"
              : "Connect Accounts (Sign in with Email or Mobile)"}
          </h2>
        </div>

        <div className="grid gap-2.5">
          {providers.map((p) => {
            const meta = PLATFORM_META[p.platform];
            const connectedForPlatform = scopedAccounts.filter(
              (a) => a.platform === p.platform && a.status === "CONNECTED"
            );
            const sharedDriveFallback =
              flowStudioEnabled &&
              p.platform === "GOOGLE_DRIVE" &&
              connectedForPlatform.length === 0
                ? accounts.find(
                    (a) =>
                      a.platform === "GOOGLE_DRIVE" && a.status === "CONNECTED"
                  ) || null
                : null;
            const isConnected = connectedForPlatform.length > 0;
            const isSharedDrive = Boolean(sharedDriveFallback);
            const isComingSoon =
              !canUseMeta &&
              (p.platform === "FACEBOOK" || p.platform === "INSTAGRAM");
            return (
              <div
                key={p.platform}
                className={`flex flex-col gap-3 rounded-2xl border p-3.5 sm:flex-row sm:items-center sm:justify-between ${
                  isComingSoon
                    ? "border-zinc-800/80 bg-zinc-900/40"
                    : "border-zinc-800 bg-zinc-900/70"
                }`}
              >
                <div className="flex min-w-0 items-start gap-3 sm:items-center">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.color} ${
                      isComingSoon ? "opacity-75" : ""
                    }`}
                  >
                    <PlatformIcon platform={p.platform} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-white">
                        {meta.label}
                      </span>
                      {isComingSoon ? (
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          Coming Soon
                        </span>
                      ) : isConnected ? (
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          Connected
                        </span>
                      ) : (
                        isSharedDrive && (
                          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            Shared (Separate Folder)
                          </span>
                        )
                      )}
                    </div>
                    <div className="mt-0.5 break-words [overflow-wrap:anywhere] text-[11px] leading-snug text-zinc-400">
                      {isComingSoon
                        ? "Direct auto-upload is coming soon! Ask AI in Chat for viral Title/Caption/Hashtags, download your video from the Videos tab, and post it directly."
                        : isConnected
                        ? connectedForPlatform.map((a) => a.accountName).join(", ")
                        : isSharedDrive && sharedDriveFallback
                        ? `Using ${sharedDriveFallback.accountName} • Folder: "${
                            effectiveStudio === "FLOW"
                              ? "Social Studio - Google Flow"
                              : "Social Studio"
                          }"`
                        : meta.hint}
                    </div>
                  </div>
                </div>
                {isComingSoon ? (
                  <button
                    type="button"
                    disabled
                    className="inline-flex w-full shrink-0 cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300/90 sm:w-auto"
                  >
                    Coming Soon
                  </button>
                ) : (
                  <button
                    onClick={() => handleOAuthConnect(p.platform)}
                    disabled={connecting === p.platform || !canConnectOAuth}
                    title={
                      !canConnectOAuth
                        ? "Creator must sign in with their own account to connect OAuth"
                        : undefined
                    }
                    className={`inline-flex w-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto ${
                      isConnected || isSharedDrive
                        ? "border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                        : "bg-indigo-600 text-white hover:bg-indigo-500"
                    }`}
                  >
                    <LogIn className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {connecting === p.platform
                        ? "Opening..."
                        : isConnected
                        ? "Add / Reconnect"
                        : isSharedDrive
                        ? "Use Different Drive"
                        : meta.buttonLabel}
                    </span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* One-Time Admin OAuth App Setup Hint (only visible to Admin if keys missing) */}
      {isAdmin && unconfigured.length > 0 && (
        <section className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
            <Settings2 className="h-4 w-4 shrink-0" />
            <span>Admin One-Time Setup (so all 4 phones can sign in with 1 tap)</span>
          </div>
          <p className="break-words text-[11px] leading-relaxed text-zinc-300">
            Users never paste tokens. Add your Google OAuth &amp; Meta App keys
            once in{" "}
            <code className="break-all">
              server/src/main/resources/application-local.yml
            </code>{" "}
            and register these redirect URIs:
          </p>
          <ul className="space-y-1 break-all font-mono text-[10px] text-zinc-400">
            {unconfigured.map((p) => (
              <li key={p.platform}>
                • {p.platform}: {p.callbackUri}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Connected Accounts List */}
      <section className="space-y-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          {flowStudioEnabled
            ? `${effectiveStudio === "FLOW" ? "Google Flow" : "Motion Studio"} Connected Accounts (${scopedAccounts.length})`
            : `Connected Accounts (${scopedAccounts.length})`}
        </h2>
        {loading ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-400">
            Loading accounts...
          </div>
        ) : scopedAccounts.length === 0 ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400">
            {flowStudioEnabled && effectiveStudio === "FLOW"
              ? "No Google Flow accounts connected yet. Connect a dedicated YouTube, Instagram, Facebook, or Google Drive account above for your Google Flow videos."
              : "No social accounts connected yet. Tap any platform above to sign in with your email or mobile number."}
          </div>
        ) : (
          scopedAccounts.map((acc) => {
            const meta = PLATFORM_META[acc.platform];
            const isMetaAcc =
              acc.platform === "FACEBOOK" || acc.platform === "INSTAGRAM";
            const summary = metaSummaries[acc.id];
            const summaryBusy = Boolean(loadingSummaryIds[acc.id]);
            return (
              <div
                key={acc.id}
                className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.color}`}
                    >
                      <PlatformIcon platform={acc.platform} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="break-words [overflow-wrap:anywhere] text-sm font-medium text-white">
                        {acc.accountName}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                        {acc.status === "CONNECTED" ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                        ) : (
                          <AlertCircle className="h-3 w-3 shrink-0 text-amber-400" />
                        )}
                        <span>{acc.platform}</span>
                        <span>•</span>
                        <span>Token saved securely</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isMetaAcc && acc.status === "CONNECTED" && (
                      <button
                        type="button"
                        onClick={() => loadMetaSummary(acc.id)}
                        disabled={summaryBusy}
                        title="Refresh live Page / Instagram insights"
                        className="shrink-0 rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            summaryBusy ? "animate-spin" : ""
                          }`}
                        />
                      </button>
                    )}
                    <button
                      onClick={() => handleDisconnect(acc)}
                      title="Disconnect account"
                      className="shrink-0 rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {isMetaAcc && acc.status === "CONNECTED" && (
                  <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 px-3 py-2 text-[11px]">
                    {summaryBusy && !summary ? (
                      <span className="text-zinc-400">
                        Loading live{" "}
                        {acc.platform === "FACEBOOK"
                          ? "Page engagement"
                          : "Instagram profile"}
                        ...
                      </span>
                    ) : summary?.warning ? (
                      <span className="text-amber-300/90">{summary.warning}</span>
                    ) : summary ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-300">
                          {typeof summary.followersCount === "number" && (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap">
                              <Users className="h-3 w-3 text-indigo-400" />
                              <strong className="text-white">
                                {summary.followersCount.toLocaleString()}
                              </strong>{" "}
                              Followers
                            </span>
                          )}
                          {acc.platform === "FACEBOOK" &&
                            typeof summary.fanCount === "number" && (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <Heart className="h-3 w-3 text-blue-400" />
                                <strong className="text-white">
                                  {summary.fanCount.toLocaleString()}
                                </strong>{" "}
                                Page Likes
                              </span>
                            )}
                          {acc.platform === "FACEBOOK" &&
                            typeof summary.recentPostsCount === "number" && (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <MessageCircle className="h-3 w-3 text-emerald-400" />
                                <strong className="text-white">
                                  {summary.recentPostsCount}
                                </strong>{" "}
                                Recent Posts
                                {(summary.totalLikes ?? 0) > 0
                                  ? ` (${summary.totalLikes} reactions)`
                                  : ""}
                              </span>
                            )}
                          {acc.platform === "INSTAGRAM" &&
                            typeof summary.mediaCount === "number" && (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <Film className="h-3 w-3 text-pink-400" />
                                <strong className="text-white">
                                  {summary.mediaCount.toLocaleString()}
                                </strong>{" "}
                                Posts
                              </span>
                            )}
                          {summary.category && (
                            <span className="truncate text-zinc-400">
                              • {summary.category}
                            </span>
                          )}
                        </div>
                        {acc.platform === "FACEBOOK" &&
                          Array.isArray(summary.recentPosts) &&
                          summary.recentPosts.length > 0 && (
                            <div className="space-y-1 border-t border-zinc-800/80 pt-1.5">
                              {summary.recentPosts.slice(0, 2).map((post) => (
                                <div
                                  key={post.id}
                                  className="flex items-center justify-between gap-2 text-[10px] text-zinc-400"
                                >
                                  <span className="min-w-0 flex-1 truncate text-zinc-300">
                                    {post.message || "Published Page Video / Post"}
                                  </span>
                                  <span className="shrink-0 whitespace-nowrap text-zinc-400">
                                    {post.likesCount ?? 0} reactions
                                  </span>
                                  {post.permalinkUrl && (
                                    <a
                                      href={post.permalinkUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="shrink-0 text-blue-400 hover:text-blue-300"
                                      title="View post on Facebook"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                      </div>
                    ) : (
                      <span className="text-zinc-500">
                        Tap refresh to load live insights
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Mobile Facebook Page / Instagram Account Picker Modal */}
      {pendingSelection && (
        <div
          onClick={() => {
            if (!selectingId) {
              setPendingSelection(null);
              onPickComplete?.();
            }
          }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-4 backdrop-blur-sm sm:items-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-bold text-white">
                  Choose Your{" "}
                  {pendingSelection.platform === "INSTAGRAM"
                    ? "Instagram Account"
                    : "Facebook Page"}
                </h3>
                <p className="truncate text-[11px] text-zinc-400">
                  Tap the exact account to connect for{" "}
                  {pendingSelection.studioScope === "FLOW"
                    ? "Google Flow"
                    : "Motion Studio"}
                </p>
              </div>
              <button
                onClick={() => {
                  setPendingSelection(null);
                  onPickComplete?.();
                }}
                disabled={!!selectingId}
                className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-72 space-y-2 overflow-y-auto">
              {pendingSelection.candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={!!selectingId}
                  onClick={() => handleSelectCandidate(c.id)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/90 px-3.5 py-3 text-left transition hover:border-blue-500/50 hover:bg-zinc-800/80 disabled:opacity-50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-white">
                      {c.name}
                    </div>
                    {c.subtitle && (
                      <div className="truncate text-[10px] text-zinc-400">
                        {c.subtitle}
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded-xl bg-indigo-600 px-3 py-1.5 text-[11px] font-semibold text-white">
                    {selectingId === c.id ? "Connecting..." : "Select"}
                  </span>
                </button>
              ))}
            </div>

            <p className="mt-3 text-[10px] leading-relaxed text-zinc-500">
              Don&apos;t see your Page? Make sure you&apos;re signed into the
              right Facebook account in your phone browser (or tap &ldquo;Edit
              access&rdquo; on the Facebook screen to select your Page).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
