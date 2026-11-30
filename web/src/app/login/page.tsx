"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { authApi, saveAuth, StudioCapacityDto } from "@/lib/api";
import { Sparkles, Lock, User as UserIcon, Tv, Phone } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [channelName, setChannelName] = useState("");
  const [contactInfo, setContactInfo] = useState("");
  const [capacity, setCapacity] = useState<StudioCapacityDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    authApi
      .capacity()
      .then((c) => setCapacity(c))
      .catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === "login"
          ? await authApi.login(username.trim(), password)
          : await authApi.register({
              username: username.trim().toLowerCase(),
              password,
              channelName: channelName.trim() || username.trim(),
              contactInfo: contactInfo.trim() || undefined,
            });
      saveAuth(res.token, res.user);
      router.replace("/");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : mode === "login"
          ? "Login failed"
          : "Registration failed"
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900/80 p-6 shadow-2xl">
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            Social Studio
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            {mode === "login"
              ? "Sign in with your channel username & password"
              : capacity?.waitlistOpen
              ? "All 50 Founding Creator spots are full — join the Priority Waiting List"
              : "₹2,999/month • 4 Priority AI Videos/day • Limited to 50 Creators"}
          </p>
          {mode === "register" && capacity && (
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

        {/* Sign In / Register Mode Switch */}
        <div className="mb-5 grid grid-cols-2 rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`rounded-lg py-1.5 transition ${
              mode === "login"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setError(null);
            }}
            className={`rounded-lg py-1.5 transition ${
              mode === "register"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Register
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              Username
            </label>
            <div className="relative">
              <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                autoComplete="username"
                required
                minLength={3}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={
                  mode === "login" ? "e.g. admin or channel1" : "e.g. rahul_studio"
                }
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-3 text-sm text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {mode === "register" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  Channel / Brand Name
                </label>
                <div className="relative">
                  <Tv className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={channelName}
                    onChange={(e) => setChannelName(e.target.value)}
                    placeholder="e.g. My Hindi Reels Studio"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-3 text-sm text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                  WhatsApp or Email (optional)
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={contactInfo}
                    onChange={(e) => setContactInfo(e.target.value)}
                    placeholder="e.g. +91 9876543210"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-3 text-sm text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                required
                minLength={mode === "register" ? 8 : 6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === "register"
                    ? "Min 8 chars (letters + numbers)"
                    : "Enter your password"
                }
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-3 text-sm text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            {loading
              ? mode === "login"
                ? "Signing in..."
                : capacity?.waitlistOpen
                ? "Joining waitlist..."
                : "Creating account..."
              : mode === "login"
              ? "Sign In"
              : capacity?.waitlistOpen
              ? "Join Waiting List"
              : "Create Account (₹2,999/mo)"}
          </button>
        </form>
      </div>
    </main>
  );
}
