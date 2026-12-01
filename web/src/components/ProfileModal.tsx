"use client";

import { useState } from "react";
import { authApi, UserDto } from "@/lib/api";
import { RazorpayPayButton } from "./RazorpayPayButton";
import {
  X,
  User as UserIcon,
  Crown,
  Lock,
  Phone,
  Tv,
  LogOut,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Sparkles,
  RefreshCw,
  Calendar,
  ExternalLink,
  Check,
} from "lucide-react";

type ProfileTab = "profile" | "plan" | "security";

const PLANS: {
  id: "PRO_2999";
  name: string;
  price: string;
  badge?: string;
  features: string[];
}[] = [
  {
    id: "PRO_2999",
    name: "Founding Creator Pro",
    price: "₹2,999/mo",
    badge: "Limited 50 Creators",
    features: [
      "AI 3D / Manim Reels + Studio-Quality Hindi Voiceover",
      "Viral Script & Reel Analyzer AI to boost views",
      "1-Click & Scheduled Publish to YouTube, FB & Instagram",
      "Auto Google Drive Sync • Zero Video Editing Needed",
    ],
  },
];

export function ProfileModal({
  user,
  onClose,
  onUpdated,
  onSubscriptionActivated,
  onLogout,
}: {
  user: UserDto;
  onClose: () => void;
  onUpdated: (updated: UserDto) => void;
  onSubscriptionActivated?: (updated: UserDto) => void;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<ProfileTab>("profile");
  const [channelName, setChannelName] = useState(user.channelName || "");
  const [contactInfo, setContactInfo] = useState(user.contactInfo || "");

  // Plan & Upgrade
  const [selectedPlan, setSelectedPlan] = useState<"PRO_2999">("PRO_2999");
  const [requestingPlan, setRequestingPlan] = useState(false);
  const [refreshingPlan, setRefreshingPlan] = useState(false);

  // Security / Password
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const isAdmin = user.role === "ADMIN";
  const isSub = isAdmin || user.subscribed !== false;
  const isPending = user.subscriptionStatus === "PENDING";
  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : null;
  const expiryDate = user.subscriptionExpiresAt
    ? new Date(user.subscriptionExpiresAt)
    : null;
  const daysLeft = expiryDate
    ? Math.max(
        0,
        Math.ceil((expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      )
    : null;

  const initials = (user.channelName || user.username || "U")
    .trim()
    .slice(0, 2)
    .toUpperCase();

  function clearAlerts() {
    setError(null);
    setSavedMsg(null);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    clearAlerts();
    setSaving(true);
    try {
      const updated = await authApi.updateProfile({
        channelName: channelName.trim() || undefined,
        contactInfo: contactInfo.trim(),
      });
      onUpdated(updated);
      setSavedMsg("Profile details saved!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    clearAlerts();
    if (!currentPassword) {
      setError("Please enter your current password.");
      return;
    }
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters (letters + numbers).");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New password and confirm password do not match.");
      return;
    }
    setSaving(true);
    try {
      const updated = await authApi.updateProfile({
        currentPassword,
        newPassword,
      });
      onUpdated(updated);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSavedMsg("Password updated successfully!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change password");
    } finally {
      setSaving(false);
    }
  }

  async function handleUpgradeRequest() {
    clearAlerts();
    setRequestingPlan(true);
    try {
      const updated = await authApi.requestSubscription(
        selectedPlan,
        contactInfo.trim() || undefined
      );
      onUpdated(updated);
      setSavedMsg(
        `Upgrade / plan request for ${selectedPlan} sent! Admin will activate it shortly.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to request plan");
    } finally {
      setRequestingPlan(false);
    }
  }

  async function handleRefreshStatus() {
    clearAlerts();
    setRefreshingPlan(true);
    try {
      const me = await authApi.me();
      onUpdated(me);
      setSavedMsg("Account status refreshed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh status");
    } finally {
      setRefreshingPlan(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl"
      >
        {/* Top User Banner */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-gradient-to-r from-zinc-900 via-zinc-900 to-indigo-950/50 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-sm font-bold text-white shadow-md shadow-indigo-950/50">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-sm font-bold text-white">
                  {user.channelName || user.username}
                </h2>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isAdmin
                      ? "bg-amber-500/20 text-amber-300"
                      : isSub
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-zinc-800 text-zinc-400"
                  }`}
                >
                  {isAdmin ? "ADMIN" : isSub ? user.subscriptionPlan || "PRO" : "FREE"}
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                @{user.username}
                {memberSince ? ` • Joined ${memberSince}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-zinc-800 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3-Tab Switcher */}
        <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-zinc-800 bg-zinc-900/50 p-2 text-xs font-medium">
          {(
            [
              { id: "profile", label: "Profile", icon: UserIcon },
              { id: "plan", label: "Plan & Upgrade", icon: Crown },
              { id: "security", label: "Security", icon: ShieldCheck },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  clearAlerts();
                }}
                className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] transition ${
                  active
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {error && (
            <div className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}
          {savedMsg && (
            <div className="mb-3 flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>{savedMsg}</span>
            </div>
          )}

          {/* TAB 1: PROFILE */}
          {tab === "profile" && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              {/* Studio Usage & Video Duration Tier */}
              <div className="grid grid-cols-2 gap-2 rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-3 text-[11px]">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    ElevenLabs Credits Used
                  </div>
                  <div className="mt-0.5 font-bold text-indigo-300">
                    {(user.elevenLabsCreditsUsed ?? 0).toLocaleString()} credits
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    {((user.elevenLabsAudioSeconds ?? 0) / 60).toFixed(1)} min audio
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    Max Video Length
                  </div>
                  <div
                    className={`mt-0.5 font-bold ${
                      isAdmin || (user.maxVideoMinutes ?? 3) === 0
                        ? "text-emerald-300"
                        : "text-amber-300"
                    }`}
                  >
                    {isAdmin || (user.maxVideoMinutes ?? 3) === 0
                      ? "Unlimited"
                      : `0–${user.maxVideoMinutes ?? 3} min`}
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    {isAdmin || (user.maxVideoMinutes ?? 3) === 0
                      ? "Long videos enabled"
                      : "Shorts/Reels tier"}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                  Channel / Brand Name
                </label>
                <div className="relative">
                  <Tv className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={channelName}
                    onChange={(e) => setChannelName(e.target.value)}
                    placeholder="Your channel name"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 py-2.5 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-300">
                  WhatsApp / Email Contact
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={contactInfo}
                    onChange={(e) => setContactInfo(e.target.value)}
                    placeholder="e.g. +91 9876543210 or you@gmail.com"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 py-2.5 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{saving ? "Saving..." : "Save Profile"}</span>
              </button>

              <div className="flex items-center justify-between border-t border-zinc-800/80 pt-3 text-[11px] text-zinc-500">
                <div className="flex items-center gap-3">
                  <a
                    href="/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-zinc-300"
                  >
                    <span>Privacy</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                  <a
                    href="/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-zinc-300"
                  >
                    <span>Terms</span>
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-1 font-medium text-red-400 hover:text-red-300"
                >
                  <LogOut className="h-3 w-3" />
                  <span>Sign Out</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: PLAN & UPGRADE */}
          {tab === "plan" && (
            <div className="space-y-3.5">
              {/* Current Plan Status Card */}
              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] text-zinc-400">Current Plan</div>
                    <div className="mt-0.5 flex items-center gap-2 text-sm font-bold text-white">
                      <Sparkles className="h-4 w-4 text-indigo-400" />
                      <span>
                        {isAdmin
                          ? "Admin Unlimited"
                          : isSub
                          ? `${user.subscriptionPlan || "PRO"} Plan`
                          : isPending
                          ? `${user.subscriptionPlan || "PRO"} (Pending)`
                          : "Free Plan (Chat Locked)"}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={refreshingPlan}
                    onClick={handleRefreshStatus}
                    title="Refresh subscription status"
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-2 text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        refreshingPlan ? "animate-spin" : ""
                      }`}
                    />
                  </button>
                </div>
                {!isAdmin && (
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <Calendar className="h-3 w-3 text-indigo-400" />
                    <span>
                      {isSub
                        ? expiryDate
                          ? `Renews / expires ${expiryDate.toLocaleDateString()} (${daysLeft}d left)`
                          : "Active • Unlimited access"
                        : isPending
                        ? "Upgrade request sent — waiting for Admin activation"
                        : "Select a plan below to unlock AI Video Studio Chat"}
                    </span>
                  </div>
                )}
              </div>

              {/* Plan Cards */}
              <div className="space-y-2">
                {PLANS.map((p) => {
                  const selected = selectedPlan === p.id;
                  const isCurrent =
                    !isAdmin &&
                    isSub &&
                    (user.subscriptionPlan || "PRO").toUpperCase() === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedPlan(p.id)}
                      className={`w-full rounded-2xl border p-3 text-left transition ${
                        selected
                          ? "border-indigo-400 bg-indigo-500/15 ring-1 ring-indigo-400/40"
                          : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-700"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white">
                            {p.name}
                          </span>
                          {p.badge && (
                            <span className="rounded-full bg-indigo-500/25 px-2 py-0.5 text-[9px] font-semibold text-indigo-200">
                              {p.badge}
                            </span>
                          )}
                          {isCurrent && (
                            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[9px] font-semibold text-emerald-300">
                              Current
                            </span>
                          )}
                        </div>
                        <span className="whitespace-nowrap text-xs font-bold text-indigo-300">
                          {p.price}
                        </span>
                      </div>
                      <ul className="mt-2 space-y-1">
                        {p.features.map((f) => (
                          <li
                            key={f}
                            className="flex items-center gap-1.5 text-[11px] text-zinc-300"
                          >
                            <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </button>
                  );
                })}
              </div>

              {!isAdmin && (
                <RazorpayPayButton
                  user={user}
                  compact
                  onActivated={(updated) => {
                    onUpdated(updated);
                    if (onSubscriptionActivated) {
                      onSubscriptionActivated(updated);
                    } else {
                      setSavedMsg("Payment verified! Your Founding Creator Pro plan is now active.");
                    }
                  }}
                />
              )}
            </div>
          )}

          {/* TAB 3: SECURITY */}
          {tab === "security" && (
            <div className="space-y-4">
              <form onSubmit={handleChangePassword} className="space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Lock className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Change Password</span>
                </div>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 6 characters)"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{saving ? "Updating..." : "Update Password"}</span>
                </button>
              </form>

              <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3.5">
                <div className="text-xs font-semibold text-zinc-200">
                  Account Session
                </div>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Signed in as <span className="text-white">@{user.username}</span>{" "}
                  ({user.role}). Sign out to switch accounts on this device.
                </p>
                <button
                  type="button"
                  onClick={onLogout}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
