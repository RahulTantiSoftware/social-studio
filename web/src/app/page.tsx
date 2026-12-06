"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  API_BASE,
  authApi,
  ChatMessageDto,
  clearAuth,
  connectorApi,
  ConnectorStatusDto,
  type FlowProgressSnapshotDto,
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
import { initMetaPixel } from "@/lib/metaPixel";
import {
  MessageSquare,
  Film,
  Share2,
  Users,
  LogOut,
  Wifi,
  WifiOff,
  RefreshCw,
  Zap,
  Gift,
} from "lucide-react";

type Tab = "chats" | "videos" | "social" | "team";

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<UserDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("chats");
  const [connectorStatus, setConnectorStatus] =
    useState<ConnectorStatusDto | null>(null);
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

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const reqTab = params.get("tab") as Tab | null;
    const reqStudio = (params.get("studio") || "").trim().toUpperCase();
    const connected = params.get("connected");
    const oauthErr = params.get("oauth_error");
    const pick = params.get("pick");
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
        setUser(me);
        return connectorApi.status().then(setConnectorStatus).catch(() => {});
      })
      .catch(() => router.replace("/login"))
      .finally(() => setLoading(false));

    // Subscribe to live SSE events from Spring Boot
    const es = new EventSource(
      `${API_BASE}/api/events?access_token=${encodeURIComponent(token)}`
    );
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("pc.status", () => {
      connectorApi.status().then(setConnectorStatus).catch(() => {});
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

    return () => es.close();
  }, [router]);

  function handleLogout() {
    clearAuth();
    router.replace("/login");
  }

  if (loading || !user) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 text-sm text-zinc-400">
        <img
          src="/logo-192.png"
          alt="Social Studio"
          className="h-12 w-12 animate-pulse rounded-full object-cover ring-2 ring-indigo-500/40"
        />
        <span>Loading Social Studio...</span>
      </main>
    );
  }

  const pcOnline = Boolean(connectorStatus?.online);
  const isChatsTab = tab === "chats";
  const isMetaReviewer = user.username.toLowerCase() === "metareviewer";
  const metaPublishingEnabled = user.role === "ADMIN" || isMetaReviewer;

  return (
    <div
      className={`mx-auto flex max-w-2xl flex-col bg-zinc-950 ${
        isChatsTab ? "h-dvh overflow-hidden" : "min-h-dvh"
      }`}
    >
      {/* Compact Single Unified Top Header (44px) */}
      <header className="sticky top-0 z-30 flex h-11 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-950/95 px-3 backdrop-blur">
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          title="Open Profile & Account Settings"
          className="flex min-w-0 items-center gap-2 rounded-xl pr-2 text-left transition hover:bg-zinc-900/80"
        >
          <img
            src="/logo-192.png"
            alt="Social Studio"
            className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-white/20"
          />
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-white">
                {user.channelName || user.username}
              </span>
              {isChatsTab && sseConnected && (
                <span
                  title="Live SSE connected"
                  className="inline-block h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400"
                />
              )}
            </div>
            <div className="truncate text-[10px] text-zinc-400">
              @{user.username}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            title="Share Social Studio & Earn +300 Free Credits"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            <Gift className="h-3 w-3 shrink-0" />
            <span className="hidden min-[410px]:inline">Share</span>
            <span>+300</span>
          </button>
          <button
            type="button"
            onClick={() => setBuyCreditsOpen(true)}
            title={
              user.role === "ADMIN"
                ? "Admin Unlimited Credits"
                : "Studio Credits — Tap to Top Up"
            }
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
              user.role === "ADMIN"
                ? "border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                : (user.creditBalance ?? 0) < 1000
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                : "border-indigo-500/35 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25"
            }`}
          >
            <Zap className="h-3 w-3 shrink-0" />
            <span>
              {user.role === "ADMIN"
                ? "Unlimited"
                : `${(user.creditBalance ?? 0).toLocaleString()} cr`}
            </span>
          </button>
          <span
            title={pcOnline ? "Studio Online" : "Studio Offline"}
            className={`inline-flex items-center justify-center rounded-lg border p-1.5 ${
              pcOnline
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : "border-zinc-800 bg-zinc-900 text-amber-400"
            }`}
          >
            {pcOnline ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
          </span>
          {isChatsTab && (
            <button
              onClick={() => setChatRefresh((n) => n + 1)}
              title="Refresh chat"
              className="rounded-lg border border-zinc-800 p-1.5 text-zinc-400 transition hover:bg-zinc-900 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            onClick={handleLogout}
            title="Sign out"
            className="rounded-lg border border-zinc-800 p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={
          isChatsTab
            ? "flex min-h-0 flex-1 flex-col overflow-hidden px-1.5 pb-[46px] pt-1.5"
            : "flex-1 overflow-x-clip px-4 pb-20 pt-4"
        }
      >
        {tab === "chats" && (
          <ChatsPanel
            isAdmin={user.role === "ADMIN"}
            user={user}
            onUserUpdated={setUser}
            onOpenBuyCredits={() => setBuyCreditsOpen(true)}
            trainingProgress={trainingProgress}
            connectorStatus={connectorStatus}
            lastSseMessage={lastSseMessage}
            streamsByConv={streamsByConv}
            flowProgressByBaseId={flowProgressByBaseId}
            sseConnected={sseConnected}
            refreshSignal={chatRefresh}
          />
        )}

        {tab === "videos" && (
          <VideosPanel
            refreshSignal={mediaRefresh}
            isAdmin={user.role === "ADMIN"}
            metaPublishingEnabled={metaPublishingEnabled}
            preferDirectPublish={isMetaReviewer}
            flowStudioEnabled={Boolean(user.flowStudioEnabled)}
          />
        )}

        {tab === "social" && (
          <SocialPanel
            isAdmin={user.role === "ADMIN"}
            metaPublishingEnabled={metaPublishingEnabled}
            flowStudioEnabled={Boolean(user.flowStudioEnabled)}
            initialStudio={socialStudio}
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

        {tab === "team" && user.role === "ADMIN" && (
          <TeamPanel
            currentUserId={user.id}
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

      {/* Compact Mobile Bottom Tab Bar (46px) */}
      <nav className="fixed bottom-0 left-0 right-0 z-20 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur">
        <div className="mx-auto flex h-[46px] max-w-2xl items-center justify-around">
          <TabButton
            active={tab === "chats"}
            onClick={() => setTab("chats")}
            icon={<MessageSquare className="h-4 w-4" />}
            label="Chats"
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
            label="Social"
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
      className={`flex flex-col items-center gap-0.5 rounded-xl px-4 py-1 text-[10px] font-medium transition ${
        active ? "text-indigo-400" : "text-zinc-500 hover:text-zinc-300"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
