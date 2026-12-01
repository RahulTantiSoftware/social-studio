"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { authApi, clearAuth, saveAuth, StudioCapacityDto } from "@/lib/api";
import { initMetaPixel, trackMetaEvent } from "@/lib/metaPixel";
import {
  Sparkles,
  Lock,
  User as UserIcon,
  Loader2,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Play,
  Zap,
  Mic,
  RefreshCw,
} from "lucide-react";

const PROOF_REELS = [
  {
    src: "/proof/proof_2_2m.jpg",
    views: "2.2M",
    label: "3D Classroom",
  },
  {
    src: "/proof/proof_665k.jpg",
    views: "665K",
    label: "Super Hexagon",
  },
  {
    src: "/proof/proof_91k.jpg",
    views: "91K",
    label: "3D Solids",
  },
] as const;

export default function LoginPage() {
  const router = useRouter();
  const callbackHandledRef = useRef(false);
  const [capacity, setCapacity] = useState<StudioCapacityDto | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);

  // Subtle collapsible password login strictly for Admin / existing team accounts
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const ua = navigator.userAgent || "";
      if (/FBAN|FBAV|Instagram|Line\/|MicroMessenger|; wv\)/i.test(ua)) {
        setIsInAppBrowser(true);
      }

      if (!callbackHandledRef.current) {
        const params = new URLSearchParams(window.location.search);
        const googleToken = params.get("google_token");
        const googleError = params.get("google_error");
        if (googleError) {
          callbackHandledRef.current = true;
          setError(googleError);
          window.history.replaceState({}, "", "/login");
        } else if (googleToken) {
          callbackHandledRef.current = true;
          setGoogleLoading(true);
          localStorage.setItem("social_studio_token", googleToken);
          authApi
            .me()
            .then((me) => {
              saveAuth(googleToken, me);
              window.history.replaceState({}, "", "/login");
              router.replace("/");
            })
            .catch((err) => {
              clearAuth();
              window.history.replaceState({}, "", "/login");
              setError(
                err instanceof Error ? err.message : "Google sign-in failed"
              );
              setGoogleLoading(false);
            });
          return;
        }
      }
    }

    authApi
      .capacity()
      .then((c) => {
        setCapacity(c);
        if (c.metaPixelId) {
          initMetaPixel(c.metaPixelId);
          trackMetaEvent("ViewContent", {
            content_name: "Social Studio Landing",
          });
        }
      })
      .catch(() => {});
  }, [router]);

  async function handleGoogleContinue() {
    setError(null);
    setGoogleLoading(true);
    try {
      clearAuth();
      const { authUrl } = await authApi.googleStart();
      window.location.href = authUrl;
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not start Google sign-in. Please try again."
      );
      setGoogleLoading(false);
    }
  }

  async function handleAdminPasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await authApi.login(username.trim(), password);
      saveAuth(res.token, res.user);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-4 py-6">
      {/* Ambient luxury glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full bg-indigo-600/20 blur-3xl"
      />

      <div className="relative w-full max-w-md rounded-3xl border border-zinc-800/90 bg-zinc-900/90 p-5 shadow-2xl backdrop-blur-md sm:p-6">
        {/* Compact Brand + Hero Headline */}
        <div className="flex flex-col items-center text-center">
          <div className="mb-2.5 flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/30 to-violet-500/30 text-indigo-300 ring-1 ring-indigo-500/40">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="text-base font-extrabold tracking-tight text-white">
              Social Studio
            </span>
          </div>

          <h1 className="text-lg font-extrabold leading-snug tracking-tight text-white sm:text-xl">
            Make Viral 3D Hindi Reels in Minutes —{" "}
            <span className="bg-gradient-to-r from-indigo-300 via-sky-300 to-emerald-300 bg-clip-text text-transparent">
              No Camera or Editor
            </span>
          </h1>

          {/* Live Offer / Capacity Pill */}
          <div
            className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${
              capacity?.waitlistOpen
                ? "border border-amber-500/30 bg-amber-500/10 text-amber-300"
                : "border border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
            }`}
          >
            <Zap className="h-3 w-3 shrink-0" />
            <span>
              {capacity?.waitlistOpen
                ? `Waitlist Open (${capacity.maxUsers}/${capacity.maxUsers} spots filled)`
                : "Try 1st Complete Reel for ₹99 • No Monthly Subscription"}
            </span>
          </div>
        </div>

        {/* Real Viral Reels Proof Strip */}
        <div className="mt-4">
          <div className="grid grid-cols-3 gap-2">
            {PROOF_REELS.map((reel) => (
              <div
                key={reel.views}
                className="group relative aspect-[9/14] overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-md"
              >
                <img
                  src={reel.src}
                  alt={`${reel.views} views Reel — ${reel.label}`}
                  loading="eager"
                  className="h-full w-full object-cover object-top transition duration-300 group-hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />
                <div className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-extrabold text-white ring-1 ring-white/15 backdrop-blur-sm">
                  <Play className="h-2.5 w-2.5 fill-emerald-400 text-emerald-400" />
                  <span>{reel.views}</span>
                </div>
                <div className="absolute inset-x-1.5 bottom-1.5 truncate text-center text-[10px] font-semibold text-zinc-200">
                  {reel.label}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-center text-[10px] text-zinc-400">
            Real viral Reels created 100% by{" "}
            <span className="font-semibold text-zinc-200">@rivaanshprep</span>{" "}
            using Social Studio AI
          </p>
        </div>

        {/* 3 Crisp Creator Benefits */}
        <div className="mt-3.5 grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 px-2 py-2">
            <Mic className="mx-auto mb-1 h-3.5 w-3.5 text-indigo-400" />
            <div className="text-[10px] font-bold text-zinc-100">
              Studio Hindi VO
            </div>
            <div className="text-[9px] text-zinc-500">AI Script + 3D</div>
          </div>
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 px-2 py-2">
            <RefreshCw className="mx-auto mb-1 h-3.5 w-3.5 text-emerald-400" />
            <div className="text-[10px] font-bold text-zinc-100">
              Free Re-Edits
            </div>
            <div className="text-[9px] text-zinc-500">0 cr visual tweaks</div>
          </div>
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 px-2 py-2">
            <Zap className="mx-auto mb-1 h-3.5 w-3.5 text-amber-400" />
            <div className="text-[10px] font-bold text-zinc-100">
              Starts ₹99
            </div>
            <div className="text-[9px] text-zinc-500">UPI • Never expires</div>
          </div>
        </div>

        {/* Pure Google-Only Sign In & Sign Up */}
        <div className="mt-4 space-y-3">
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          {isInAppBrowser && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
              <strong>Opened inside Instagram / Facebook?</strong> Google blocks
              sign-in inside in-app browsers — tap the top-right menu (
              <strong>⋮</strong> or <strong>•••</strong>) and choose{" "}
              <strong>Open in Chrome / Safari</strong>.
            </div>
          )}

          {/* Primary Google Sign In & Sign Up CTA */}
          <button
            type="button"
            disabled={googleLoading}
            onClick={handleGoogleContinue}
            className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-white px-4 py-3 text-sm font-bold text-zinc-900 shadow-lg shadow-indigo-950/40 transition hover:bg-zinc-100 active:scale-[0.99] disabled:opacity-60"
          >
            {googleLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                <span>Signing in with Google...</span>
              </>
            ) : (
              <>
                <svg
                  className="h-4 w-4 shrink-0"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                  />
                </svg>
                <span>
                  {capacity?.waitlistOpen
                    ? "Join Waiting List with Google"
                    : "Continue with Google"}
                </span>
              </>
            )}
          </button>

          <div className="flex items-center justify-center gap-1.5 text-[10px] text-zinc-400">
            <ShieldCheck className="h-3 w-3 text-emerald-400" />
            <span>
              1-Tap Google Sign-In • Instant UPI Credits •{" "}
              {capacity && !capacity.waitlistOpen
                ? `${capacity.spotsRemaining} Spots Left`
                : "Pay As You Go"}
            </span>
          </div>
        </div>

        {/* Collapsible Team / Admin Password Sign-In */}
        <div className="mt-4 border-t border-zinc-800/80 pt-3">
          <button
            type="button"
            onClick={() => {
              setShowAdminLogin((v) => !v);
              setError(null);
            }}
            className="flex w-full items-center justify-center gap-1 text-[11px] font-medium text-zinc-500 transition hover:text-zinc-300"
          >
            <span>Admin / Team password login</span>
            {showAdminLogin ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {showAdminLogin && (
            <form
              onSubmit={handleAdminPasswordLogin}
              className="mt-3 space-y-2.5"
            >
              <div className="relative">
                <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Username"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-zinc-800 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50"
              >
                {loading ? "Signing in..." : "Sign In with Password"}
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
