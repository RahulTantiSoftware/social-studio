"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  adminUsersApi,
  API_BASE,
  authApi,
  ChatMessageDto,
  clearAuth,
  connectorApi,
  ConnectorStatusDto,
  type FlowProgressSnapshotDto,
  type RenderRuntimeDto,
  getToken,
  saveAuth,
  type StudioScope,
  UserDto,
} from "@/lib/api";
import { TeamPanel } from "@/components/TeamPanel";
import { ChatsPanel, StreamState } from "@/components/ChatsPanel";
import { VideosPanel } from "@/components/VideosPanel";
import { SocialPanel } from "@/components/SocialPanel";
import { ProfileModal } from "@/components/ProfileModal";
import { OnboardingModal } from "@/components/OnboardingModal";
import { BuyCreditsModal } from "@/components/BuyCreditsModal";
import { ThemeToggle } from "@/components/ThemeToggle";
import { initMetaPixel } from "@/lib/metaPixel";
import {
  Sparkles,
  Film,
  Share2,
  Users,
  LogOut,
  WifiOff,
  RefreshCw,
  Zap,
  Gift,
  Eye,
  Shield,
  Search,
  Check,
  X,
} from "lucide-react";

type Tab = "chats" | "videos" | "social" | "team";

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<UserDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("chats");
  const [connectorStatus, setConnectorStatus] =
    useState<ConnectorStatusDto | null>(null);
  const [gpuRuntime, setGpuRuntime] = useState<RenderRuntimeDto | null>(null);
  const [lastSseMessage, setLastSseMessage] = useState<{
    conversationId: string;
    message: ChatMessageDto;
  } | null>(null);
  const [streamsByConv, setStreamsByConv] = useState<
    Record<string, StreamState>
  >({});
  const [flowProgressByBaseId, setFlowProgressByBaseId] = useState<
    Record<string, FlowProgressSnapshotDto>
  >({});
  const [sseConnected, setSseConnected] = useState(false);
  const [mediaRefresh, setMediaRefresh] = useState(0);
  const [chatRefresh, setChatRefresh] = useState(0);
  const [adminRefresh, setAdminRefresh] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [buyCreditsOpen, setBuyCreditsOpen] = useState(false);
  const [trainingProgress, setTrainingProgress] = useState<{
    status: string;
    completedChats: number;
    totalChats: number;
    currentChat?: string;
    message?: string;
  } | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [pendingPickId, setPendingPickId] = useState<string | null>(null);
  const [socialStudio, setSocialStudio] = useState<StudioScope>("MOTION");
  const [adminUsers, setAdminUsers] = useState<UserDto[]>([]);
  const [viewingUserId, setViewingUserId] = useState<string | null>(null);
  const [viewAsUserMode, setViewAsUserMode] = useState(false);
  const [viewAsMenuOpen, setViewAsMenuOpen] = useState(false);
  const [viewAsSearch, setViewAsSearch] = useState("");
  const pendingOAuthUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const reqTab = params.get("tab") as Tab | null;
    const reqStudio = (params.get("studio") || "").trim().toUpperCase();
    const reqUserId = params.get("userId")?.trim();
    const connected = params.get("connected");
    const oauthErr = params.get("oauth_error");
    const pick = params.get("pick");
    if (reqUserId) {
      pendingOAuthUserIdRef.current = reqUserId;
    }
    if (reqStudio === "FLOW" || reqStudio === "MOTION") {
      setSocialStudio(reqStudio);
    }
    if (reqTab && ["chats", "videos", "social", "team"].includes(reqTab)) {
      setTab(reqTab);
    }
    if (pick) {
      setTab("social");
      setPendingPickId(pick);
      window.history.replaceState({}, "", "/");
    } else if (connected) {
      setTab("social");
      const nicePlatform =
        connected === "FACEBOOK"
          ? "Facebook Page"
          : connected === "INSTAGRAM"
          ? "Instagram"
          : connected === "YOUTUBE"
          ? "YouTube"
          : connected === "GOOGLE_DRIVE"
          ? "Google Drive"
          : connected;
      const studioSuffix = reqStudio === "FLOW" ? " for Google Flow" : "";
      setOauthNotice({
        type: "success",
        text: `${nicePlatform} connected${studioSuffix}! Your encrypted OAuth token has been saved securely.`,
      });
      window.history.replaceState({}, "", "/");
    } else if (oauthErr) {
      setTab("social");
      setOauthNotice({ type: "error", text: `Sign-in failed: ${oauthErr}` });
      window.history.replaceState({}, "", "/");
    }
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }

    authApi
      .capacity()
      .then((c) => initMetaPixel(c.metaPixelId))
      .catch(() => {});

    authApi
      .me()
      .then((me) => {
        const targetOAuthUserId = pendingOAuthUserIdRef.current;
        pendingOAuthUserIdRef.current = null;
        setUser(me);
        if (
          me.role === "ADMIN" &&
          targetOAuthUserId &&
          targetOAuthUserId !== me.id
        ) {
          setViewingUserId(targetOAuthUserId);
        }
        return Promise.all([
          connectorApi.status().then(setConnectorStatus).catch(() => {}),
          connectorApi.renderRuntime().then(setGpuRuntime).catch(() => {}),
        ]);
      })
      .catch(() => router.replace("/login"))
      .finally(() => setLoading(false));

    // Refresh live GPU speed when user returns to browser tab / switches back to app
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        connectorApi.renderRuntime().then(setGpuRuntime).catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Subscribe to live SSE events from Spring Boot
    const es = new EventSource(
      `${API_BASE}/api/events?access_token=${encodeURIComponent(token)}`
    );
    es.onopen = () => {
      setSseConnected(true);
      connectorApi.renderRuntime().then(setGpuRuntime).catch(() => {});
    };
    es.onerror = () => setSseConnected(false);
    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("pc.status", () => {
      connectorApi.status().then(setConnectorStatus).catch(() => {});
    });
    es.addEventListener("gpu.runtime", (ev) => {
      try {
        const data = JSON.parse(ev.data) as RenderRuntimeDto;
        setGpuRuntime(data);
        setAdminRefresh((n) => n + 1);
      } catch {
        // ignore
      }
    });
    es.addEventListener("chat.message", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        setLastSseMessage({
          conversationId: data.conversationId,
          message: {
            id: data.id,
            role: data.role,
            content: data.content,
            mediaAssetId: data.mediaAssetId || null,
            createdAt: data.createdAt,
          },
        });
      } catch {
        // ignore
      }
    });
    es.addEventListener("chat.status", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        const cid = data.conversationId as string;
        if (!cid) return;
        setStreamsByConv((prev) => {
          const cur = prev[cid];
          return {
            ...prev,
            [cid]: {
              conversationId: cid,
              text: cur && cur.running ? cur.text : "",
              status: data.status,
              startedAt: cur && cur.running ? cur.startedAt : Date.now(),
              running: true,
            },
          };
        });
      } catch {
        // ignore
      }
    });
    es.addEventListener("chat.chunk", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        const cid = data.conversationId as string;
        if (!cid) return;
        setStreamsByConv((prev) => {
          const cur = prev[cid];
          return {
            ...prev,
            [cid]: {
              conversationId: cid,
              text: cur && cur.running ? cur.text + data.delta : data.delta,
              status: "Writing response...",
              startedAt: cur && cur.running ? cur.startedAt : Date.now(),
              running: true,
            },
          };
        });
      } catch {
        // ignore
      }
    });
    es.addEventListener("chat.done", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        const cid = data.conversationId as string;
        if (!cid) return;
        setStreamsByConv((prev) => ({
          ...prev,
          [cid]: {
            conversationId: cid,
            text: "",
            status: undefined,
            running: false,
          },
        }));
      } catch {
        // ignore
      }
    });
    es.addEventListener("chat.error", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        const cid = data.conversationId as string;
        if (!cid) return;
        setStreamsByConv((prev) => ({
          ...prev,
          [cid]: {
            conversationId: cid,
            text: "",
            status: undefined,
            running: false,
            error: data.error,
          },
        }));
      } catch {
        // ignore
      }
    });
    es.addEventListener("media.ready", () => {
      setMediaRefresh((n) => n + 1);
    });
    es.addEventListener("publish.status", () => {
      setMediaRefresh((n) => n + 1);
    });
    es.addEventListener("elevenlabs.quota", () => {
      setAdminRefresh((n) => n + 1);
    });
    es.addEventListener("flow.progress", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        const baseId = String(data.baseConversationId || "").trim();
        if (!baseId || !data.progress) return;
        const rawScope = String(
          data.studioScope || data.progress?.studioScope || ""
        ).toUpperCase();
        const rawConvId = String(data.conversationId || "");
        const isMotion =
          rawScope === "MOTION" ||
          (!rawScope && Boolean(rawConvId) && !rawConvId.startsWith("flow-"));
        const storeKey = isMotion ? `motion:${baseId}` : baseId;
        setFlowProgressByBaseId((prev) => ({
          ...prev,
          [storeKey]: data.progress as FlowProgressSnapshotDto,
        }));
      } catch {
        // ignore
      }
    });
    es.addEventListener("credit.updated", (ev) => {
      setAdminRefresh((n) => n + 1);
      try {
        const data = JSON.parse(ev.data);
        setUser((prev) => {
          if (!prev || prev.id !== data.userId) return prev;
          const next: UserDto = {
            ...prev,
            creditBalance:
              typeof data.creditBalance === "number"
                ? data.creditBalance
                : prev.creditBalance,
            totalCreditsPurchased:
              typeof data.totalCreditsPurchased === "number"
                ? data.totalCreditsPurchased
                : prev.totalCreditsPurchased,
            totalCreditsUsed:
              typeof data.totalCreditsUsed === "number"
                ? data.totalCreditsUsed
                : prev.totalCreditsUsed,
            elevenLabsCreditsUsed:
              typeof data.elevenLabsCreditsUsed === "number"
                ? data.elevenLabsCreditsUsed
                : prev.elevenLabsCreditsUsed,
            elevenLabsAudioSeconds:
              typeof data.elevenLabsAudioSeconds === "number"
                ? data.elevenLabsAudioSeconds
                : prev.elevenLabsAudioSeconds,
          };
          const tok = getToken();
          if (tok) saveAuth(tok, next);
          return next;
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener("studio.training", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        setUser((prev) => {
          if (!prev || prev.id !== data.userId) return prev;
          const next: UserDto = {
            ...prev,
            studioTrainingStatus: data.status || prev.studioTrainingStatus,
          };
          const tok = getToken();
          if (tok) saveAuth(tok, next);
          return next;
        });
        setTrainingProgress({
          status: data.status || "TRAINING",
          completedChats: Number(data.completedChats || 0),
          totalChats: Number(data.totalChats || 3),
          currentChat: data.currentChat,
          message: data.message,
        });
        if (data.status === "READY") {
          setChatRefresh((n) => n + 1);
        }
      } catch {
        // ignore
      }
    });

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      es.close();
    };
  }, [router]);

  function handleLogout() {
    clearAuth();
    router.replace("/login");
  }

  useEffect(() => {
    if (!user || user.role !== "ADMIN") return;
    adminUsersApi
      .list()
      .then((list) => setAdminUsers(list))
      .catch(() => {});
  }, [user?.id, user?.role, adminRefresh]);

  if (loading || !user) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 text-sm text-zinc-400">
        <img
          src="/logo-192.png"
          alt="Rivaansh Studio"
          className="h-12 w-12 animate-pulse rounded-full object-cover ring-2 ring-indigo-500/40"
        />
        <span>Loading Rivaansh Studio...</span>
      </main>
    );
  }

  const pcOnline = Boolean(connectorStatus?.online);
  const isChatsTab = tab === "chats";
  const isRealAdmin = user.role === "ADMIN";
  const viewingUser: UserDto | null =
    isRealAdmin && viewingUserId && viewingUserId !== user.id
      ? adminUsers.find((u) => u.id === viewingUserId) || null
      : null;
  const effectiveUser: UserDto = viewingUser || user;
  const activeTargetUserId: string | undefined =
    isRealAdmin && viewingUserId && viewingUserId !== user.id
      ? viewingUserId
      : undefined;
  const isPreviewingOtherOrUserUi = Boolean(isRealAdmin && (viewingUser || viewAsUserMode));
  const effectiveFlowStudioEnabled = Boolean(effectiveUser.flowStudioEnabled);
  const isMetaReviewer = effectiveUser.username.toLowerCase() === "metareviewer";
  const metaPublishingEnabled = true;

  function handleSelectViewAsUser(target: UserDto, asUserUi = true, jumpToChats = false) {
    setViewAsMenuOpen(false);
    setViewAsSearch("");
    if (target.id === user?.id) {
      setViewingUserId(null);
      setViewAsUserMode(asUserUi);
    } else {
      setViewingUserId(target.id);
      setViewAsUserMode(asUserUi);
    }
    if (jumpToChats) {
      setTab("chats");
    }
  }

  function handleExitViewAs() {
    setViewAsMenuOpen(false);
    setViewAsSearch("");
    setViewingUserId(null);
    setViewAsUserMode(false);
  }

  const filteredViewAsUsers = adminUsers.filter((u) => {
    const q = viewAsSearch.trim().toLowerCase();
    if (!q) return true;
    return `${u.username} ${u.channelName || ""}`.toLowerCase().includes(q);
  });
  const showStandaloneRightEye =
    isRealAdmin && (!isChatsTab || viewAsUserMode) && !isPreviewingOtherOrUserUi;

  return (
    <div
      className={`studio-ambient-bg mx-auto flex max-w-2xl flex-col ${
        isChatsTab ? "h-dvh overflow-hidden" : "min-h-dvh"
      }`}
    >
      {/* Ultra-Premium Frosted Obsidian Top Header (48px) */}
      <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#070911]/90 px-3 backdrop-blur-xl">
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          title="Open Profile & Account Settings"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-1 pr-1.5 text-left transition hover:bg-white/[0.04]"
        >
          <div className="relative shrink-0">
            <img
              src="/logo-192.png"
              alt="Rivaansh Studio"
              className="h-8 w-8 rounded-full object-cover ring-1 ring-amber-300/40"
            />
            <span
              title={pcOnline ? "Studio Online" : "Studio Offline"}
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#070911] ${
                pcOnline ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-xs font-bold tracking-tight text-white">
              {effectiveUser.channelName || effectiveUser.username}
            </div>
            <div className="flex items-center gap-1 truncate text-[10px] font-medium text-zinc-400">
              <span className="truncate">@{effectiveUser.username}</span>
              {!pcOnline ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-amber-300">
                  • Offline
                </span>
              ) : isChatsTab && sseConnected ? (
                <span className="shrink-0 whitespace-nowrap text-emerald-400/90">
                  • Live
                </span>
              ) : null}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            title="Share Rivaansh Studio & Earn +300 Free Credits"
            className="hidden items-center gap-1 whitespace-nowrap rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/20 sm:inline-flex"
          >
            <Gift className="h-3 w-3 shrink-0" />
            <span>+300</span>
          </button>
          <button
            type="button"
            onClick={() => setBuyCreditsOpen(true)}
            title={
              effectiveUser.role === "ADMIN"
                ? "Admin Unlimited Credits"
                : "Studio Credits — Tap to Top Up"
            }
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
              effectiveUser.role === "ADMIN"
                ? "border-amber-300/40 bg-gradient-to-r from-amber-500/20 to-amber-300/10 text-amber-200 hover:brightness-110"
                : (effectiveUser.creditBalance ?? 0) < 350
                ? "border-rose-400/55 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                : (effectiveUser.creditBalance ?? 0) < 800
                ? "border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : "border-amber-300/30 bg-amber-400/10 text-amber-100 hover:border-amber-300/55 hover:bg-amber-400/15"
            }`}
          >
            <Zap className="h-3 w-3 shrink-0 text-amber-300" />
            <span>
              {effectiveUser.role === "ADMIN"
                ? "Unlimited"
                : `${(effectiveUser.creditBalance ?? 0).toLocaleString()} cr`}
            </span>
          </button>
          {isChatsTab && (
            <button
              onClick={() => setChatRefresh((n) => n + 1)}
              title="Refresh studio"
              className="rounded-full border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-400 transition hover:border-white/20 hover:bg-white/[0.07] hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          <ThemeToggle compact />
          <button
            onClick={handleLogout}
            title="Sign out"
            className="rounded-full border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-400 transition hover:border-white/20 hover:bg-white/[0.07] hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Global Admin "Viewing as User" Banner Across ALL Tabs (Chats, Videos, Social, Admin) */}
      {isPreviewingOtherOrUserUi && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/30 bg-gradient-to-r from-amber-500/15 via-indigo-500/10 to-zinc-900 px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Eye className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span className="truncate font-semibold text-amber-100">
              {viewingUser
                ? `Viewing ${viewingUser.channelName || viewingUser.username} (@${viewingUser.username})`
                : "Previewing User View"}
            </span>
            <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-black/35 px-1.5 py-0.5 text-[9px] font-bold text-amber-200 min-[420px]:inline">
              {viewAsUserMode ? "USER VIEW" : "ADMIN TOOLS"}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewAsUserMode((v) => !v)}
              title="Switch between exact User view and Admin tools for this user"
              className="whitespace-nowrap rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-100 transition hover:bg-amber-500/25"
            >
              {viewAsUserMode ? "Admin Tools" : "User View"}
            </button>
            <button
              type="button"
              onClick={handleExitViewAs}
              title="Exit View as User and return to Admin account"
              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 transition hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-3 w-3 shrink-0" />
              <span>Exit</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main
        className={
          isChatsTab
            ? "flex min-h-0 flex-1 flex-col overflow-hidden px-2 pb-[calc(56px+env(safe-area-inset-bottom))] pt-1.5"
            : "flex-1 overflow-x-clip px-3 pb-[calc(84px+env(safe-area-inset-bottom))] pt-3 sm:px-4 sm:pt-4"
        }
      >
        {tab === "chats" && (
          <ChatsPanel
            isAdmin={isRealAdmin}
            viewAsUserMode={isRealAdmin && viewAsUserMode}
            controlledViewingUserId={viewingUser?.id || user.id}
            onViewingUserChange={(uid) => {
              if (!uid || uid === user.id) {
                setViewingUserId(null);
              } else {
                setViewingUserId(uid);
              }
            }}
            isViewAsActive={isPreviewingOtherOrUserUi}
            onOpenViewAsModal={() => setViewAsMenuOpen(true)}
            user={user}
            onUserUpdated={setUser}
            onOpenBuyCredits={() => setBuyCreditsOpen(true)}
            onNavigateTab={(nextTab) => setTab(nextTab)}
            trainingProgress={trainingProgress}
            connectorStatus={connectorStatus}
            gpuRuntime={gpuRuntime}
            lastSseMessage={lastSseMessage}
            streamsByConv={streamsByConv}
            flowProgressByBaseId={flowProgressByBaseId}
            sseConnected={sseConnected}
            refreshSignal={chatRefresh}
            onStudioScopeChange={(nextScope) => setSocialStudio(nextScope)}
          />
        )}

        {tab === "videos" && (
          <VideosPanel
            refreshSignal={mediaRefresh}
            isAdmin={isRealAdmin && !viewAsUserMode}
            targetUserId={activeTargetUserId}
            viewingUserLabel={
              viewingUser
                ? `${viewingUser.channelName || viewingUser.username} (@${viewingUser.username})`
                : undefined
            }
            metaPublishingEnabled={metaPublishingEnabled}
            preferDirectPublish={isMetaReviewer}
            flowStudioEnabled={effectiveFlowStudioEnabled}
            initialStudio={socialStudio}
            onStudioChange={setSocialStudio}
          />
        )}

        {tab === "social" && (
          <SocialPanel
            isAdmin={isRealAdmin && !viewAsUserMode}
            targetUserId={activeTargetUserId}
            canConnectForTarget={isRealAdmin}
            viewingUserLabel={
              viewingUser
                ? `${viewingUser.channelName || viewingUser.username} (@${viewingUser.username})`
                : undefined
            }
            metaPublishingEnabled={metaPublishingEnabled}
            flowStudioEnabled={effectiveFlowStudioEnabled}
            initialStudio={socialStudio}
            onStudioChange={setSocialStudio}
            oauthNotice={oauthNotice}
            pendingPickId={pendingPickId}
            onPickComplete={(connectedName) => {
              setPendingPickId(null);
              if (connectedName) {
                setOauthNotice({
                  type: "success",
                  text: `Connected "${connectedName}"! Your encrypted OAuth token has been saved securely.`,
                });
              }
            }}
          />
        )}

        {tab === "team" && isRealAdmin && (
          <TeamPanel
            currentUserId={user.id}
            viewingUserId={viewingUser?.id || null}
            onViewAsUser={(targetUser, asUserUi = true) =>
              handleSelectViewAsUser(targetUser, asUserUi, true)
            }
            connectorStatus={connectorStatus}
            liveRefreshSignal={adminRefresh}
          />
        )}
      </main>

      {/* 1-Time Mandatory Post-Google-Auth Onboarding (Channel Name, Mobile, Username, Niche) */}
      {user.onboardingCompleted === false && (
        <OnboardingModal
          user={user}
          onCompleted={(updated) => setUser(updated)}
          onLogout={handleLogout}
        />
      )}

      {/* Profile Management Modal */}
      {profileOpen && (
        <ProfileModal
          user={user}
          onClose={() => setProfileOpen(false)}
          onUpdated={(updated) => {
            const tok = getToken();
            if (tok) saveAuth(tok, updated);
            setUser(updated);
          }}
          onOpenBuyCredits={() => setBuyCreditsOpen(true)}
          onLogout={handleLogout}
        />
      )}

      {/* Prepaid Studio Credits Top-Up Modal */}
      {buyCreditsOpen && (
        <BuyCreditsModal
          user={user}
          onClose={() => setBuyCreditsOpen(false)}
          onPurchased={(updated) => {
            const tok = getToken();
            if (tok) saveAuth(tok, updated);
            setUser(updated);
            setBuyCreditsOpen(false);
            setTab("chats");
            setChatRefresh((n) => n + 1);
          }}
        />
      )}

      {/* Right-Side Vertical Floating Eye Button (Matches People/Channel Rail Icon on Videos, Social, Admin & User View) */}
      {showStandaloneRightEye && (
        <div className="pointer-events-none fixed bottom-[184px] right-1.5 z-30 flex flex-col items-center gap-1.5 opacity-90 transition-opacity hover:opacity-100">
          <button
            type="button"
            onClick={() => setViewAsMenuOpen(true)}
            title="View all tabs (Chats, Videos, Social) as any user"
            className="pointer-events-auto flex flex-col items-center gap-0.5"
          >
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full border shadow-md backdrop-blur-md transition ${
                isPreviewingOtherOrUserUi
                  ? "border-amber-400/75 bg-amber-600/90 text-white"
                  : "border-zinc-700/70 bg-zinc-900/75 text-amber-300 hover:bg-zinc-800/90"
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
            </span>
            <span className="max-w-[44px] truncate rounded bg-black/60 px-1 text-[8px] font-semibold text-amber-200">
              {viewingUser ? viewingUser.username : "View"}
            </span>
          </button>
        </div>
      )}

      {/* Mobile-Safe Bottom-Sheet / Center Modal for Admin "View All Tabs as User" */}
      {isRealAdmin && viewAsMenuOpen && (
        <div
          onClick={() => setViewAsMenuOpen(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="studio-modal flex max-h-[82dvh] w-full max-w-sm flex-col overflow-hidden rounded-3xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
                  <Eye className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-white">
                    View All Tabs as User
                  </h3>
                  <p className="truncate text-[10px] text-zinc-400">
                    Inspect Chats, Videos &amp; Social and download MP4s
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewAsMenuOpen(false)}
                className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setViewAsUserMode((v) => !v)}
              className="mb-2.5 flex w-full items-center justify-between gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/90 px-3 py-2 text-left text-xs transition hover:border-amber-500/40"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium text-zinc-100">
                {viewAsUserMode ? (
                  <Eye className="h-4 w-4 shrink-0 text-amber-300" />
                ) : (
                  <Shield className="h-4 w-4 shrink-0 text-indigo-300" />
                )}
                <span className="truncate">
                  {viewAsUserMode ? "Exact User UI (Hide Admin Rail)" : "Admin Tools UI (Show Rail)"}
                </span>
              </span>
              <span
                className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  viewAsUserMode
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-indigo-500/20 text-indigo-300"
                }`}
              >
                {viewAsUserMode ? "USER" : "ADMIN"}
              </span>
            </button>

            <div className="relative mb-2.5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={viewAsSearch}
                onChange={(e) => setViewAsSearch(e.target.value)}
                placeholder="Search channel or @username..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 py-2 pl-8 pr-3 text-xs text-white placeholder-zinc-500 focus:border-amber-500/60 focus:outline-none"
              />
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {filteredViewAsUsers.length === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No matching user found.
                </div>
              ) : (
                filteredViewAsUsers.map((u) => {
                  const isSelf = u.id === user.id;
                  const active = isSelf ? !viewingUser : viewingUser?.id === u.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => handleSelectViewAsUser(u, isSelf ? false : true, false)}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition ${
                        active
                          ? "border-indigo-400/60 bg-indigo-600/90 font-semibold text-white"
                          : "border-zinc-800/80 bg-zinc-900/60 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800/90"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate">
                            {u.channelName || u.username}
                            {isSelf ? " (You)" : ""}
                          </span>
                          {u.flowStudioEnabled && (
                            <span className="shrink-0 whitespace-nowrap rounded bg-fuchsia-500/25 px-1.5 py-0.5 text-[9px] font-bold text-fuchsia-200">
                              Flow
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[10px] opacity-75">
                          @{u.username}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="whitespace-nowrap font-mono text-[10px] opacity-85">
                          {u.role === "ADMIN"
                            ? "ADMIN"
                            : `${(u.creditBalance ?? 0).toLocaleString()} cr`}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-white" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {isPreviewingOtherOrUserUi && (
              <button
                type="button"
                onClick={handleExitViewAs}
                className="mt-3 w-full rounded-xl border border-zinc-700 bg-zinc-900 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-800 hover:text-white"
              >
                Exit View as User (Return to Admin)
              </button>
            )}
          </div>
        </div>
      )}

      {/* Ultra-Premium Frosted Bottom Lifecycle Dock (Create -> Videos -> Publish) */}
      <nav className="fixed bottom-0 left-0 right-0 z-20 border-t border-white/[0.08] bg-[#070911]/94 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
        <div className="mx-auto flex h-[54px] max-w-2xl items-center justify-around px-2">
          <TabButton
            active={tab === "chats"}
            onClick={() => setTab("chats")}
            icon={<Sparkles className="h-4 w-4" />}
            label="Create"
          />
          <TabButton
            active={tab === "videos"}
            onClick={() => setTab("videos")}
            icon={<Film className="h-4 w-4" />}
            label="Videos"
          />
          <TabButton
            active={tab === "social"}
            onClick={() => setTab("social")}
            icon={<Share2 className="h-4 w-4" />}
            label="Publish"
          />
          {user.role === "ADMIN" && (
            <TabButton
              active={tab === "team"}
              onClick={() => setTab("team")}
              icon={<Users className="h-4 w-4" />}
              label="Admin"
            />
          )}
        </div>
      </nav>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`relative flex min-w-[68px] flex-col items-center justify-center gap-0.5 rounded-2xl px-4 py-1.5 text-[10px] font-semibold tracking-wide transition active:scale-95 ${
        active
          ? "bg-gradient-to-b from-amber-400/18 to-violet-500/12 text-amber-200 shadow-xs"
          : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200"
      }`}
    >
      {active && (
        <span className="absolute -top-[1px] left-1/2 h-[2.5px] w-8 -translate-x-1/2 rounded-full bg-gradient-to-r from-amber-400 via-amber-300 to-violet-500" />
      )}
      {icon}
      <span>{label}</span>
    </button>
  );
}
