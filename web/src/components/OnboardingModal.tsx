"use client";

import { useState } from "react";
import { authApi, saveAuth, UserDto } from "@/lib/api";
import { trackMetaEvent } from "@/lib/metaPixel";
import {
  Tv,
  Phone,
  AtSign,
  Loader2,
  CheckCircle2,
  LogOut,
} from "lucide-react";

const NICHE_OPTIONS = [
  "Education & Exams",
  "Facts & GK",
  "Tech & AI",
  "Finance & Business",
  "Motivation",
  "Entertainment",
  "Other",
];

export function OnboardingModal({
  user,
  onCompleted,
  onLogout,
}: {
  user: UserDto;
  onCompleted: (updated: UserDto) => void;
  onLogout: () => void;
}) {
  const initialChannel =
    user.channelName &&
    user.channelName !== user.fullName &&
    user.channelName !== user.username
      ? user.channelName
      : "";
  const [channelName, setChannelName] = useState(initialChannel);
  const [mobileNumber, setMobileNumber] = useState(user.mobileNumber || "");
  const [username, setUsername] = useState(user.username || "");
  const [contentNiche, setContentNiche] = useState(
    user.contentNiche || "Education & Exams"
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (channelName.trim().length < 2) {
      setError("Please enter your Channel / Brand Name.");
      return;
    }
    if (mobileNumber.replace(/[^0-9]/g, "").length < 7) {
      setError("Please enter a valid Mobile / WhatsApp number.");
      return;
    }
    setSaving(true);
    try {
      const res = await authApi.completeOnboarding({
        channelName: channelName.trim(),
        mobileNumber: mobileNumber.trim(),
        username: username.trim().toLowerCase() || undefined,
        contentNiche: contentNiche || undefined,
      });
      saveAuth(res.token, res.user);
      trackMetaEvent("CompleteRegistration", {
        content_name: contentNiche || "Creator",
        status: true,
      });
      onCompleted(res.user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save your details."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-3 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="studio-modal flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl">
        <div className="shrink-0 border-b border-white/[0.08] bg-gradient-to-r from-amber-400/10 via-violet-500/10 to-transparent px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center gap-3">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.fullName || user.username}
                className="h-11 w-11 shrink-0 rounded-2xl border border-amber-300/40 object-cover"
              />
            ) : (
              <img
                src="/logo-192.png"
                alt="Rivaansh Studio"
                className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-amber-300/40"
              />
            )}
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-bold text-white">
                Welcome{user.fullName ? `, ${user.fullName.split(" ")[0]}` : ""}!
              </h2>
              <p className="truncate text-[11px] text-zinc-400">
                {user.email || "Complete your 1-time studio setup"}
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Channel / Brand Name *
            </label>
            <div className="relative">
              <Tv className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
                placeholder="e.g. Rivaansh Prep / My Hindi Reels"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Mobile / WhatsApp Number *
            </label>
            <div className="relative">
              <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="tel"
                required
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="e.g. +91 9876543210"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-300">
              Studio Username
            </label>
            <div className="relative">
              <AtSign className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                required
                minLength={3}
                maxLength={64}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. rahul_studio"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              Content Niche
            </label>
            <div className="flex flex-wrap gap-1.5">
              {NICHE_OPTIONS.map((niche) => {
                const active = contentNiche === niche;
                return (
                  <button
                    key={niche}
                    type="button"
                    onClick={() => setContentNiche(niche)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {niche}
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-2.5 text-xs font-bold text-white shadow-lg shadow-indigo-950/40 transition hover:brightness-110 disabled:opacity-50"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Saving your studio...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" />
                <span>Save &amp; Continue to Rivaansh Studio</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center justify-center gap-1.5 pt-1 text-[11px] font-medium text-zinc-500 transition hover:text-zinc-300"
          >
            <LogOut className="h-3 w-3" />
            <span>Sign out &amp; use a different Google account</span>
          </button>
        </form>
      </div>
    </div>
  );
}
