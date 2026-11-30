"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { authApi, saveAuth, StudioCapacityDto } from "@/lib/api";
import {
  Sparkles,
  Lock,
  User as UserIcon,
  Tv,
  Loader2,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [channelName, setChannelName] = useState("");
  const [capacity, setCapacity] = useState<StudioCapacityDto | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Subtle collapsible password login strictly for Admin / existing team accounts
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // Handle Google OAuth redirect back with ?google_token=... or ?google_error=...
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const googleToken = params.get("google_token");
      const googleError = params.get("google_error");
      if (googleError) {
        setError(googleError);
        window.history.replaceState({}, "", "/login");
      } else if (googleToken) {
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
            localStorage.removeItem("social_studio_token");
            setError(
              err instanceof Error ? err.message : "Google sign-in failed"
            );
            setGoogleLoading(false);
          });
        return;
      }
    }

    authApi
      .capacity()
      .then((c) => setCapacity(c))
      .catch(() => {});
  }, [router]);

  async function handleGoogleContinue() {
    setError(null);
    setGoogleLoading(true);
    try {
      const { authUrl } = await authApi.googleStart(channelName.trim() || undefined);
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
    <main className="flex min-h-dvh flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900/85 p-6 shadow-2xl">
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/25 to-violet-500/25 text-indigo-300 ring-1 ring-indigo-500/30">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            Social Studio
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Create Viral AI Reels &amp; Auto-Publish to YouTube, FB &amp; Instagram
          </p>
          {capacity && (
            <div
              className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium ${
                capacity.waitlistOpen
                  ? "border border-amber-500/30 bg-amber-500/10 text-amber-300"
                  : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              }`}
            >
              {capacity.waitlistOpen
                ? `Waitlist Open (${capacity.maxUsers}/${capacity.maxUsers} spots filled)`
                : `${capacity.spotsRemaining} of ${capacity.maxUsers} Founding Spots Left • ₹${capacity.monthlyPriceInr.toLocaleString("en-IN")}/mo`}
            </div>
          )}
        </div>

        {/* Channel / Brand Name (optional pre-fill for new creators) */}
        <div className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              Channel / Brand Name{" "}
              <span className="font-normal text-zinc-500">(for new accounts)</span>
            </label>
            <div className="relative">
              <Tv className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                maxLength={120}
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
                placeholder="e.g. My Hindi Reels Studio"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-3 text-sm text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* Primary Google-Only Sign In & Sign Up CTA */}
          <button
            type="button"
            disabled={googleLoading}
            onClick={handleGoogleContinue}
            className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-zinc-900 shadow-lg shadow-black/30 transition hover:bg-zinc-100 active:scale-[0.99] disabled:opacity-60"
          >
            {googleLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                <span>Signing in with Google...</span>
              </>
            ) : (
              <>
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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

          <div className="flex items-center justify-center gap-1.5 text-[10px] text-zinc-500">
            <ShieldCheck className="h-3 w-3 text-emerald-500/80" />
            <span>1-Tap Secure Google Sign-In &amp; Sign-Up</span>
          </div>
        </div>

        {/* Collapsible Team / Admin Password Sign-In */}
        <div className="mt-5 border-t border-zinc-800/80 pt-3.5">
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
            <form onSubmit={handleAdminPasswordLogin} className="mt-3 space-y-2.5">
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
