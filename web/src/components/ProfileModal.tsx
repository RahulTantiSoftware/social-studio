"use client";

import { useEffect, useState } from "react";
import {
  authApi,
  creditsApi,
  type CreditTransactionDto,
  type UserDto,
} from "@/lib/api";
import {
  X,
  User as UserIcon,
  Zap,
  Lock,
  Phone,
  Tv,
  LogOut,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  RefreshCw,
  ExternalLink,
  History,
  ArrowDownLeft,
  ArrowUpRight,
  AudioLines,
  Gift,
  Copy,
  Share2,
  TrendingUp,
} from "lucide-react";
import { VoiceConfigModal } from "./VoiceConfigModal";
import { VidiqConfigModal } from "./VidiqConfigModal";

type ProfileTab = "profile" | "credits" | "security";

export function ProfileModal({
  user,
  onClose,
  onUpdated,
  onOpenBuyCredits,
  onLogout,
}: {
  user: UserDto;
  onClose: () => void;
  onUpdated: (updated: UserDto) => void;
  onOpenBuyCredits?: () => void;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<ProfileTab>("profile");
  const [channelName, setChannelName] = useState(user.channelName || "");
  const [contactInfo, setContactInfo] = useState(user.contactInfo || "");

  // Credits & Usage History
  const [transactions, setTransactions] = useState<CreditTransactionDto[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [refreshingCredits, setRefreshingCredits] = useState(false);

  // Security / Password
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [vidiqModalOpen, setVidiqModalOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const isAdmin = user.role === "ADMIN";
  const creditBalance = user.creditBalance ?? 0;
  const referralCount = user.referralCount ?? 0;
  const referralLink =
    typeof window !== "undefined"
      ? `${window.location.origin}/login?ref=${encodeURIComponent(user.username)}`
      : `https://studio.rivaanshprep.com/login?ref=${encodeURIComponent(user.username)}`;

  async function handleCopyReferralLink() {
    clearAlerts();
    try {
      await navigator.clipboard.writeText(referralLink);
      setCopiedInvite(true);
      setSavedMsg("Invite link copied! Share it to earn +300 FREE credits each.");
      setTimeout(() => setCopiedInvite(false), 2500);
    } catch {
      setError("Could not copy link automatically. Please select and copy it.");
    }
  }

  function handleShareReferralWhatsApp() {
    const text = `Main apne AI videos (animation, explainer, cartoon, 3D & real AI human) Rivaansh Studio se bana raha hoon! Sirf ₹99 mein 3 HD videos trial + mere link se join karne par hum dono ko +300 FREE bonus credits milenge:\n${referralLink}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  }

  function renderInviteCard() {
    return (
      <div className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/35 via-zinc-900/80 to-indigo-950/35 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30">
              <Gift className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-white">
                Invite Creators • Earn +300 Credits
              </div>
              <div className="text-[10px] leading-snug text-zinc-400">
                Both you &amp; your friend get <strong className="text-emerald-300">+300 FREE credits</strong> on their 1st ₹99+ pack.
              </div>
            </div>
          </div>
          {referralCount > 0 && (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              {referralCount} joined
            </span>
          )}
        </div>

        <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/85 px-2.5 py-1.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-indigo-200">
            {referralLink}
          </span>
          <button
            type="button"
            onClick={handleCopyReferralLink}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-zinc-800 px-2 py-1 text-[10px] font-semibold text-white transition hover:bg-zinc-700"
          >
            <Copy className="h-3 w-3 shrink-0" />
            <span>{copiedInvite ? "Copied!" : "Copy"}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleShareReferralWhatsApp}
          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-1.5 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
        >
          <Share2 className="h-3.5 w-3.5 shrink-0" />
          <span>Share Invite on WhatsApp</span>
        </button>
      </div>
    );
  }
  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : null;

  const initials = (user.channelName || user.username || "U")
    .trim()
    .slice(0, 2)
    .toUpperCase();

  function clearAlerts() {
    setError(null);
    setSavedMsg(null);
  }

  async function loadCreditHistory() {
    setLoadingHistory(true);
    try {
      const res = await creditsApi.history(50);
      setTransactions(res.transactions || []);
    } catch {
      // ignore transient error
    } finally {
      setLoadingHistory(false);
    }
  }

  useEffect(() => {
    if (tab === "credits") {
      loadCreditHistory();
    }
  }, [tab]);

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

  async function handleRefreshStatus() {
    clearAlerts();
    setRefreshingCredits(true);
    try {
      const me = await authApi.me();
      onUpdated(me);
      await loadCreditHistory();
      setSavedMsg("Credit balance refreshed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh status");
    } finally {
      setRefreshingCredits(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl"
      >
        {/* Top User Banner */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-gradient-to-r from-amber-400/10 via-violet-500/10 to-transparent px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 text-sm font-bold text-white shadow-md">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-sm font-bold text-white">
                  {user.channelName || user.username}
                </h2>
                <span
                  className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isAdmin
                      ? "bg-amber-400/20 text-amber-200"
                      : creditBalance > 0
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-white/[0.08] text-zinc-400"
                  }`}
                >
                  {isAdmin
                    ? "ADMIN"
                    : `${creditBalance.toLocaleString()} CR`}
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
            className="shrink-0 rounded-xl border border-white/[0.1] bg-white/[0.04] p-2 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3-Tab Switcher (Mobile-Safe: Never Overflows 375px!) */}
        <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-white/[0.08] bg-white/[0.02] p-2 text-xs font-medium">
          {(
            [
              { id: "profile", label: "Profile", shortLabel: "Profile", icon: UserIcon },
              { id: "credits", label: "Credits & Ledger", shortLabel: "Credits", icon: Zap },
              { id: "security", label: "Security", shortLabel: "Security", icon: ShieldCheck },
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
                className={`inline-flex min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1.5 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-2 ${
                  active
                    ? "studio-violet-glow bg-gradient-to-r from-violet-600 to-indigo-600 text-white"
                    : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate sm:hidden">{item.shortLabel}</span>
                <span className="hidden truncate sm:inline">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Modal Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">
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
              {renderInviteCard()}

              {/* Studio Credit Wallet & Duration Tier */}
              <div className="grid grid-cols-2 gap-2 rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-3 text-[11px]">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    Studio Credit Balance
                  </div>
                  <div className="mt-0.5 font-bold text-indigo-300">
                    {isAdmin
                      ? "Unlimited"
                      : `${creditBalance.toLocaleString()} credits`}
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    {(user.elevenLabsCreditsUsed ?? 0).toLocaleString()} VO chars •{" "}
                    {((user.elevenLabsAudioSeconds ?? 0) / 60).toFixed(1)}m audio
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

              {!isAdmin && onOpenBuyCredits && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBuyCredits();
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 py-2 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25"
                >
                  <Zap className="h-3.5 w-3.5 text-indigo-300" />
                  <span>Top Up Studio Credits</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setVoiceModalOpen(true)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
              >
                <AudioLines className="h-3.5 w-3.5 text-cyan-300" />
                <span>ElevenLabs Voice ID &amp; Config</span>
              </button>

              <button
                type="button"
                onClick={() => setVidiqModalOpen(true)}
                className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold transition ${
                  user.vidiqLinked
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                    : "border-sky-500/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
                }`}
              >
                <TrendingUp
                  className={`h-3.5 w-3.5 ${
                    user.vidiqLinked ? "text-emerald-300" : "text-sky-300"
                  }`}
                />
                <span>
                  {user.vidiqLinked
                    ? `vidIQ Connected (${user.vidiqKeyHint || "Linked"})`
                    : "Link vidIQ API Key (YouTube Coach)"}
                </span>
              </button>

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

          {/* TAB 2: CREDITS & USAGE LEDGER (ElevenLabs-style) */}
          {tab === "credits" && (
            <div className="space-y-3.5">
              <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/10 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300/90">
                      Available Studio Credits
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-lg font-extrabold text-white">
                      <Zap className="h-4 w-4 text-indigo-400" />
                      <span>
                        {isAdmin
                          ? "Unlimited (Admin)"
                          : `${creditBalance.toLocaleString()} credits`}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-zinc-400">
                      Used: {(user.totalCreditsUsed ?? 0).toLocaleString()} cr •
                      Purchased: {(user.totalCreditsPurchased ?? 0).toLocaleString()} cr
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={refreshingCredits}
                    onClick={handleRefreshStatus}
                    title="Refresh balance & ledger"
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-2 text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        refreshingCredits ? "animate-spin" : ""
                      }`}
                    />
                  </button>
                </div>

                {!isAdmin && onOpenBuyCredits && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBuyCredits();
                    }}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white transition hover:bg-indigo-500"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    <span>Buy More Credits (Starts ₹99)</span>
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 px-3 py-2 text-[10px] text-zinc-400">
                <strong className="text-zinc-200">Credit Rates:</strong> 1 cr = 1
                ElevenLabs voiceover char • Visual re-edits with same voice = FREE
                (0 cr) • Script &amp; Analyze = FREE
              </div>

              {renderInviteCard()}

              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <History className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Usage &amp; Top-Up History</span>
                </div>
                {loadingHistory ? (
                  <div className="flex items-center justify-center py-6 text-xs text-zinc-400">
                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                    Loading ledger...
                  </div>
                ) : transactions.length === 0 ? (
                  <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 text-center text-[11px] text-zinc-500">
                    No credit transactions yet.
                  </div>
                ) : (
                  <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                    {transactions.map((tx) => {
                      const isPositive = tx.delta > 0;
                      return (
                        <div
                          key={tx.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-3 py-2 text-[11px]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                                isPositive
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : "bg-zinc-800 text-zinc-400"
                              }`}
                            >
                              {isPositive ? (
                                <ArrowDownLeft className="h-3.5 w-3.5" />
                              ) : (
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-medium text-zinc-200">
                                {tx.description || tx.type}
                              </div>
                              <div className="text-[10px] text-zinc-500">
                                {new Date(tx.createdAt).toLocaleString()}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div
                              className={`font-bold ${
                                isPositive ? "text-emerald-400" : "text-zinc-200"
                              }`}
                            >
                              {isPositive ? "+" : ""}
                              {tx.delta.toLocaleString()}
                            </div>
                            {!isAdmin && (
                              <div className="text-[9px] text-zinc-500">
                                Bal: {tx.balanceAfter.toLocaleString()}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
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
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 8 characters)"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-2.5 text-base text-white placeholder-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-2.5 text-base text-white placeholder-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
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

      {voiceModalOpen && (
        <VoiceConfigModal
          mode="user"
          onClose={() => setVoiceModalOpen(false)}
          onSaved={(effective) => {
            onUpdated({
              ...user,
              elevenLabsVoiceId: effective.voiceId,
              elevenLabsModelId: effective.modelId,
            });
            setSavedMsg(`Saved ElevenLabs Voice (${effective.voiceId})!`);
          }}
        />
      )}

      {vidiqModalOpen && (
        <VidiqConfigModal
          channelLabel={user.channelName || user.username}
          onClose={() => setVidiqModalOpen(false)}
          onSaved={(updated) => {
            onUpdated({
              ...user,
              vidiqLinked: updated.linked,
              vidiqKeyHint: updated.keyHint,
              vidiqLinkedAt: updated.linkedAt,
            });
            setSavedMsg(
              updated.linked
                ? `vidIQ connected (${updated.keyHint || "verified"})!`
                : "vidIQ API key unlinked."
            );
          }}
        />
      )}
    </div>
  );
}
