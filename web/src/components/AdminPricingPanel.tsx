"use client";

import { useEffect, useState } from "react";
import {
  adminCreditsApi,
  type AdminElevenLabsKeysResponseDto,
  type CreditPackDto,
  type CreditSummaryDto,
  type ElevenLabsApiKeyDto,
  type PendingPaymentOrderDto,
  type PromoCouponDto,
} from "@/lib/api";
import {
  Zap,
  Tag,
  Sparkles,
  Loader2,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  Check,
  RefreshCw,
  AudioLines,
  ShieldCheck,
  AlertTriangle,
  Users,
  CalendarClock,
  Infinity as InfinityIcon,
  SlidersHorizontal,
  KeyRound,
} from "lucide-react";
import { VoiceConfigModal } from "./VoiceConfigModal";

function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

function formatSyncTime(iso?: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function AdminPricingPanel({
  refreshKey = 0,
}: {
  refreshKey?: number;
}) {
  const [summary, setSummary] = useState<CreditSummaryDto | null>(null);
  const [packs, setPacks] = useState<CreditPackDto[]>([]);
  const [coupons, setCoupons] = useState<PromoCouponDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshingQuota, setRefreshingQuota] = useState(false);
  const [adminVoiceModalOpen, setAdminVoiceModalOpen] = useState(false);
  const [studioVoiceId, setStudioVoiceId] = useState<string>("");
  const [expanded, setExpanded] = useState(false);
  const [userFilter, setUserFilter] = useState<"all" | "spenders">("all");
  const [showAllUsers, setShowAllUsers] = useState(false);

  const [savingId, setSavingId] = useState<string | null>(null);
  const [globalBadge, setGlobalBadge] = useState("Launch Offer • 33% OFF");
  const [togglingOffers, setTogglingOffers] = useState(false);

  // Per-pack inline edit drafts
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        regularPriceInr: string;
        offerPriceInr: string;
        credits: string;
        bonusCredits: string;
        offerBadge: string;
      }
    >
  >({});

  // New coupon form
  const [newCode, setNewCode] = useState("");
  const [newType, setNewType] = useState<"PERCENT" | "FLAT_INR" | "BONUS_CREDITS">("PERCENT");
  const [newValue, setNewValue] = useState("20");
  const [newMinPrice, setNewMinPrice] = useState("449");
  const [newMaxRedeem, setNewMaxRedeem] = useState("100");
  const [creatingCoupon, setCreatingCoupon] = useState(false);

  // ElevenLabs Multi-Key Vault (Add / Switch Live)
  const [apiKeys, setApiKeys] = useState<ElevenLabsApiKeyDto[]>([]);
  const [activeKeyLabel, setActiveKeyLabel] = useState("Worker Default (.env)");
  const [activeKeyHint, setActiveKeyHint] = useState("");
  const [usingWorkerDefault, setUsingWorkerDefault] = useState(true);
  const [keysExpanded, setKeysExpanded] = useState(false);
  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [activateOnAdd, setActivateOnAdd] = useState(true);
  const [keyBusyId, setKeyBusyId] = useState<string | null>(null);
  const [keyNotice, setKeyNotice] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Admin-configurable Google Flow model credit rates (per 6-8s scene; images = 0 FREE)
  const [flowVeoLiteInput, setFlowVeoLiteInput] = useState("500");
  const [flowOmni12FlashInput, setFlowOmni12FlashInput] = useState("750");
  const [flowOmni11Input, setFlowOmni11Input] = useState("900");
  const [flowOmni12Input, setFlowOmni12Input] = useState("1200");
  const [savingFlowPricing, setSavingFlowPricing] = useState(false);

  // Pending UPI / Razorpay Orders (1-click Admin reconcile)
  const [pendingOrders, setPendingOrders] = useState<PendingPaymentOrderDto[]>([]);
  const [reconcilingOrderId, setReconcilingOrderId] = useState<string | null>(null);

  function applyKeysPayload(res: AdminElevenLabsKeysResponseDto) {
    setApiKeys(res.keys || []);
    setActiveKeyLabel(res.activeKeyLabel || "Worker Default (.env)");
    setActiveKeyHint(res.activeKeyHint || "");
    setUsingWorkerDefault(Boolean(res.usingWorkerDefault));
    if (res.summary) {
      setSummary(res.summary);
    }
  }

  async function loadAll() {
    setLoading(true);
    try {
      const [s, p, c, elCfg, elKeys, flowP, pending] = await Promise.all([
        adminCreditsApi.summary(),
        adminCreditsApi.listPacks(),
        adminCreditsApi.listCoupons(),
        adminCreditsApi.getElevenLabsConfig().catch(() => null),
        adminCreditsApi.listElevenLabsKeys().catch(() => null),
        adminCreditsApi.getFlowPricing().catch(() => null),
        adminCreditsApi.listPendingOrders().catch(() => []),
      ]);
      setSummary(s);
      setPacks(p);
      setCoupons(c);
      setPendingOrders(Array.isArray(pending) ? pending : []);
      if (flowP?.pricing) {
        setFlowVeoLiteInput(String(flowP.pricing.veo31LiteCredits ?? 500));
        setFlowOmni12FlashInput(String(flowP.pricing.omni12FlashCredits ?? 750));
        setFlowOmni11Input(String(flowP.pricing.omni11Credits ?? 900));
        setFlowOmni12Input(String(flowP.pricing.omni12Credits ?? 1200));
      }
      if (elCfg?.studioDefault?.voiceId) {
        setStudioVoiceId(elCfg.studioDefault.voiceId);
      }
      if (elKeys) {
        setApiKeys(elKeys.keys || []);
        setActiveKeyLabel(elKeys.activeKeyLabel || "Worker Default (.env)");
        setActiveKeyHint(elKeys.activeKeyHint || "");
        setUsingWorkerDefault(Boolean(elKeys.usingWorkerDefault));
      }
      const nextDrafts: typeof drafts = {};
      for (const pk of p) {
        nextDrafts[pk.id] = {
          regularPriceInr: String(pk.regularPriceInr),
          offerPriceInr: pk.offerPriceInr != null ? String(pk.offerPriceInr) : "",
          credits: String(pk.credits),
          bonusCredits: String(pk.bonusCredits ?? 0),
          offerBadge: pk.offerBadge || "",
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load credit settings");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const anyOfferOn = packs.some((p) => p.offerEnabled);

  async function handleRefreshElevenLabs() {
    setRefreshingQuota(true);
    setError(null);
    try {
      const fresh = await adminCreditsApi.refreshElevenLabsQuota();
      setSummary(fresh);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to refresh ElevenLabs quota"
      );
    } finally {
      setRefreshingQuota(false);
    }
  }

  async function handleToggleAllOffers(enable: boolean) {
    setTogglingOffers(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminCreditsApi.toggleAllOffers({
        offerEnabled: enable,
        offerBadge: enable ? globalBadge.trim() || undefined : undefined,
      });
      setPacks(updated);
      setNotice(
        enable
          ? "Promotional Offer prices are now LIVE across all credit packs!"
          : "All credit packs switched back to Regular MRP."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle offers");
    } finally {
      setTogglingOffers(false);
    }
  }

  async function handleSavePack(pk: CreditPackDto) {
    const d = drafts[pk.id];
    if (!d) return;
    setSavingId(pk.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminCreditsApi.updatePack(pk.id, {
        regularPriceInr: Number(d.regularPriceInr) || pk.regularPriceInr,
        offerPriceInr: d.offerPriceInr ? Number(d.offerPriceInr) : undefined,
        credits: Number(d.credits) || pk.credits,
        bonusCredits: Number(d.bonusCredits) || 0,
        offerBadge: d.offerBadge,
      });
      setPacks((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setNotice(`Saved ${updated.name} (MRP ₹${updated.regularPriceInr}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save pack");
    } finally {
      setSavingId(null);
    }
  }

  async function handleTogglePackOffer(pk: CreditPackDto) {
    setSavingId(pk.id);
    setError(null);
    try {
      const updated = await adminCreditsApi.updatePack(pk.id, {
        offerEnabled: !pk.offerEnabled,
      });
      setPacks((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle pack offer");
    } finally {
      setSavingId(null);
    }
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    if (!newCode.trim()) return;
    setCreatingCoupon(true);
    setError(null);
    setNotice(null);
    try {
      await adminCreditsApi.createCoupon({
        code: newCode.trim().toUpperCase(),
        discountType: newType,
        discountValue: Number(newValue) || 10,
        minPackPriceInr: Number(newMinPrice) || 0,
        maxRedemptions: Number(newMaxRedeem) > 0 ? Number(newMaxRedeem) : undefined,
        active: true,
      });
      setNewCode("");
      setNotice("Promo coupon created!");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create coupon");
    } finally {
      setCreatingCoupon(false);
    }
  }

  async function handleToggleCoupon(c: PromoCouponDto) {
    try {
      const updated = await adminCreditsApi.updateCoupon(c.id, { active: !c.active });
      setCoupons((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update coupon");
    }
  }

  async function handleDeleteCoupon(c: PromoCouponDto) {
    try {
      await adminCreditsApi.deleteCoupon(c.id);
      setCoupons((prev) => prev.filter((x) => x.id !== c.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete coupon");
    }
  }

  async function handleAddApiKey(e: React.FormEvent) {
    e.preventDefault();
    if (!newKeyValue.trim()) return;
    setKeyBusyId("__add__");
    setKeyError(null);
    setKeyNotice(null);
    try {
      const res = await adminCreditsApi.addElevenLabsKey({
        label: newKeyLabel.trim() || undefined,
        apiKey: newKeyValue.trim(),
        activateNow: activateOnAdd,
      });
      applyKeysPayload(res);
      setNewKeyLabel("");
      setNewKeyValue("");
      setKeyNotice(
        activateOnAdd
          ? res.syncedToWorker
            ? `Saved & switched live to ${res.activeKeyLabel} (${res.activeKeyHint})!`
            : `Saved & activated ${res.activeKeyLabel}. Worker will sync automatically when online.`
          : "Saved ElevenLabs API key encrypted in vault!"
      );
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "Failed to add API key");
    } finally {
      setKeyBusyId(null);
    }
  }

  async function handleActivateApiKey(key: ElevenLabsApiKeyDto) {
    setKeyBusyId(key.id);
    setKeyError(null);
    setKeyNotice(null);
    try {
      const res = await adminCreditsApi.activateElevenLabsKey(key.id);
      applyKeysPayload(res);
      setKeyNotice(
        res.syncedToWorker
          ? `Switched live to ${key.label} (${key.apiKeyHint}) — quota synced!`
          : `Switched active key to ${key.label} (will sync once worker connects).`
      );
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "Failed to switch API key");
    } finally {
      setKeyBusyId(null);
    }
  }

  async function handleUseWorkerDefaultKey() {
    setKeyBusyId("__default__");
    setKeyError(null);
    setKeyNotice(null);
    try {
      const res = await adminCreditsApi.useWorkerDefaultElevenLabsKey();
      applyKeysPayload(res);
      setKeyNotice(
        res.syncedToWorker
          ? "Reverted live to Worker Default (.env) ElevenLabs key!"
          : "Set active key to Worker Default (.env)."
      );
    } catch (err) {
      setKeyError(
        err instanceof Error ? err.message : "Failed to revert to worker key"
      );
    } finally {
      setKeyBusyId(null);
    }
  }

  async function handleDeleteApiKey(key: ElevenLabsApiKeyDto) {
    setKeyBusyId(key.id);
    setKeyError(null);
    setKeyNotice(null);
    try {
      const res = await adminCreditsApi.deleteElevenLabsKey(key.id);
      applyKeysPayload(res);
      setKeyNotice(`Deleted saved key "${key.label}" (${key.apiKeyHint}).`);
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "Failed to delete API key");
    } finally {
      setKeyBusyId(null);
    }
  }

  const el = summary?.elevenLabsAccount;
  const pool = summary?.poolHealth;
  const allUserRows = summary?.userBreakdown || [];
  const filteredUserRows =
    userFilter === "spenders"
      ? allUserRows.filter(
          (u) => u.elevenLabsCreditsUsed > 0 || u.totalCreditsUsed > 0
        )
      : allUserRows;
  const visibleUserRows = showAllUsers
    ? filteredUserRows
    : filteredUserRows.slice(0, 6);
  const maxUserElUsed = Math.max(
    1,
    ...allUserRows.map((u) => u.elevenLabsCreditsUsed || 0)
  );

  const usedPct = Math.min(100, Math.max(0, el?.usedPercent ?? 0));
  const remainingPct = el?.connected
    ? Math.max(0, Math.round((100 - usedPct) * 10) / 10)
    : 0;
  const progressBarTone =
    pool?.lowAlert || usedPct >= 80
      ? "from-rose-500 to-amber-500"
      : usedPct >= 60
      ? "from-amber-400 to-orange-500"
      : "from-cyan-400 via-indigo-400 to-emerald-400";

  return (
    <section className="space-y-3">
      {error && !expanded && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}
      {/* Live ElevenLabs Remaining Quota & Pool Health Card */}
      {summary && (
        <div
          className={`rounded-2xl border p-3.5 ${
            pool?.lowAlert
              ? "border-rose-500/40 bg-gradient-to-br from-rose-950/35 via-zinc-900/95 to-zinc-950"
              : "border-cyan-500/30 bg-gradient-to-br from-cyan-950/30 via-zinc-900/95 to-zinc-950"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300">
                <AudioLines className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-white">
                    ElevenLabs Live Quota
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                      el?.connected
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                        : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                    }`}
                  >
                    {el?.connected
                      ? `${el.tier || "Active"} • ${el.status || "live"}`
                      : el?.workerOnline
                      ? "Syncing..."
                      : "Worker Offline"}
                  </span>
                </div>
                <div className="text-[10px] text-zinc-400">
                  {el?.fetchedAt
                    ? `Live from ElevenLabs • Synced ${formatSyncTime(el.fetchedAt)}`
                    : el?.error || "Connecting to ElevenLabs subscription API..."}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAdminVoiceModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>
                  Voice &amp; API Config
                  {studioVoiceId ? ` (${studioVoiceId.slice(0, 6)}…)` : ""}
                </span>
              </button>
              <button
                type="button"
                disabled={refreshingQuota}
                onClick={handleRefreshElevenLabs}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${refreshingQuota ? "animate-spin" : ""}`}
                />
                <span>{refreshingQuota ? "Syncing..." : "Refresh Live"}</span>
              </button>
            </div>
          </div>

          {el?.connected ? (
            <div className="mt-3 space-y-3">
              {/* Hero Remaining Readout + Progress Bar */}
              <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/75 p-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                      Remaining on ElevenLabs
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-2">
                      <span
                        className={`text-2xl font-extrabold tracking-tight ${
                          pool?.lowAlert ? "text-rose-300" : "text-emerald-300"
                        }`}
                      >
                        {el.remainingCredits.toLocaleString()}
                      </span>
                      <span className="text-xs font-medium text-zinc-400">
                        credits left ({remainingPct}%)
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-cyan-200/80">
                      ~{el.estAudioMinutesLeft.toFixed(1)} min Hindi voiceover • ~
                      {(pool?.estVideosLeftOnPool ?? 0).toLocaleString()} Shorts capacity
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-xs font-bold text-white">
                      {el.usedCredits.toLocaleString()}{" "}
                      <span className="font-normal text-zinc-500">
                        / {el.limitCredits.toLocaleString()}
                      </span>
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {usedPct}% used this cycle
                    </div>
                    {el.nextResetAt && (
                      <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-zinc-500">
                        <CalendarClock className="h-3 w-3" />
                        <span>Resets {formatShortDate(el.nextResetAt)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Live Quota Meter */}
                <div className="mt-2.5">
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${progressBarTone} transition-all duration-500`}
                      style={{ width: `${Math.max(usedPct > 0 ? 2 : 0, usedPct)}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[9px] text-zinc-500">
                    <span>Used: {el.usedCredits.toLocaleString()} cr ({usedPct}%)</span>
                    <span>Remaining: {el.remainingCredits.toLocaleString()} cr ({remainingPct}%)</span>
                  </div>
                </div>
              </div>

              {/* 3-Column Live Pool Solvency Boxes (2-col on 375px mobile -> 3-col on sm+) */}
              {pool && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div className="min-w-0 rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5">
                    <div className="truncate text-[9px] uppercase tracking-wide text-zinc-400">
                      App Used
                    </div>
                    <div className="mt-0.5 truncate text-sm font-bold tabular-nums text-white">
                      {pool.trackedUserElevenLabsCredits.toLocaleString()}
                    </div>
                    <div className="truncate text-[9px] text-zinc-400">
                      {(summary.totalElevenLabsAudioSeconds / 60).toFixed(1)} min audio
                    </div>
                  </div>

                  <div className="min-w-0 rounded-xl border border-amber-400/25 bg-amber-400/5 p-2.5">
                    <div className="truncate text-[9px] uppercase tracking-wide text-amber-200/80">
                      Wallets Left
                    </div>
                    <div className="mt-0.5 truncate text-sm font-bold tabular-nums text-amber-300">
                      {pool.totalCreatorWalletLiability.toLocaleString()}
                    </div>
                    <div className="truncate text-[9px] text-zinc-400">
                      unspent creator cr
                    </div>
                  </div>

                  <div
                    className={`col-span-2 min-w-0 rounded-xl border p-2.5 sm:col-span-1 ${
                      pool.surplusOrDeficit >= 0
                        ? "border-emerald-500/25 bg-emerald-500/10"
                        : "border-rose-500/35 bg-rose-500/15"
                    }`}
                  >
                    <div className="truncate text-[9px] uppercase tracking-wide text-zinc-300">
                      Pool Buffer
                    </div>
                    <div
                      className={`mt-0.5 truncate text-sm font-bold tabular-nums ${
                        pool.surplusOrDeficit >= 0
                          ? "text-emerald-300"
                          : "text-rose-300"
                      }`}
                    >
                      {pool.surplusOrDeficit >= 0 ? "+" : ""}
                      {pool.surplusOrDeficit.toLocaleString()}
                    </div>
                    <div className="truncate text-[9px] text-zinc-400">
                      {pool.surplusOrDeficit >= 0 ? "wallets covered" : "top up needed"}
                    </div>
                  </div>
                </div>
              )}

              {/* Solvency Health Alert Banner */}
              {pool && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] ${
                    pool.lowAlert
                      ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                      : "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
                  }`}
                >
                  {pool.lowAlert ? (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  ) : (
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  )}
                  <div className="space-y-0.5">
                    <div>{pool.alertMessage}</div>
                    {pool.unattributedElevenLabsCredits > 0 && (
                      <div className="text-[10px] text-zinc-400">
                        Includes{" "}
                        {pool.unattributedElevenLabsCredits.toLocaleString()} cr used
                        on ElevenLabs before per-user tracking or via direct tests.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
              {el?.error ||
                "Waiting for worker to fetch live ElevenLabs quota. Tap Refresh Live once the worker is online."}
            </div>
          )}

          {/* ElevenLabs Multi-Key Vault (Add / Instant Live Switch) */}
          <div className="mt-3 rounded-xl border border-zinc-800/90 bg-zinc-950/75 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[11px] font-semibold text-white">
                      {activeKeyLabel}
                    </span>
                    {activeKeyHint ? (
                      <span className="shrink-0 whitespace-nowrap rounded-md bg-zinc-800 px-1.5 py-0.5 font-mono text-[9px] text-amber-200">
                        {activeKeyHint}
                      </span>
                    ) : (
                      <span className="shrink-0 whitespace-nowrap rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                        Worker .env
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[9px] text-zinc-400">
                    {apiKeys.length} saved vault key{apiKeys.length === 1 ? "" : "s"} • Switch live with zero restart
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setKeysExpanded((v) => !v);
                  setKeyError(null);
                  setKeyNotice(null);
                }}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[10px] font-semibold text-amber-200 transition hover:bg-amber-500/20"
              >
                <span>{keysExpanded ? "Hide Keys" : "Switch / Add Key"}</span>
                {keysExpanded ? (
                  <ChevronUp className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                )}
              </button>
            </div>

            {keysExpanded && (
              <div className="mt-2.5 space-y-2.5 border-t border-zinc-800/80 pt-2.5">
                {keyError && (
                  <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">
                    {keyError}
                  </div>
                )}
                {keyNotice && (
                  <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                    {keyNotice}
                  </div>
                )}

                {/* Saved Key Switcher Rows */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-semibold text-zinc-100">
                        Worker Default (.env)
                      </div>
                      <div className="truncate text-[9px] text-zinc-500">
                        Uses ELEVENLABS_API_KEY configured on Docker worker
                      </div>
                    </div>
                    {usingWorkerDefault ? (
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/20 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
                        <Check className="h-2.5 w-2.5" />
                        Active
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={keyBusyId !== null}
                        onClick={handleUseWorkerDefaultKey}
                        className="shrink-0 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[10px] font-semibold text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50"
                      >
                        {keyBusyId === "__default__" ? "Switching..." : "Use Default"}
                      </button>
                    )}
                  </div>

                  {apiKeys.map((k) => (
                    <div
                      key={k.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 ${
                        k.active
                          ? "border-emerald-500/40 bg-emerald-500/10"
                          : "border-zinc-800 bg-zinc-900/70"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[11px] font-semibold text-white">
                            {k.label}
                          </span>
                          <span className="shrink-0 whitespace-nowrap rounded bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[9px] text-amber-200">
                            {k.apiKeyHint}
                          </span>
                        </div>
                        <div className="truncate text-[9px] text-zinc-500">
                          Added {formatShortDate(k.createdAt)}
                          {k.lastActivatedAt
                            ? ` • Last active ${formatShortDate(k.lastActivatedAt)}`
                            : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {k.active ? (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/20 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
                            <Check className="h-2.5 w-2.5" />
                            Active
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={keyBusyId !== null}
                            onClick={() => handleActivateApiKey(k)}
                            className="whitespace-nowrap rounded-lg bg-indigo-600 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                          >
                            {keyBusyId === k.id ? "Switching..." : "Switch"}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={keyBusyId !== null}
                          onClick={() => handleDeleteApiKey(k)}
                          title="Delete saved API key"
                          className="rounded-lg border border-zinc-800 p-1 text-zinc-400 transition hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-300 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Add New Encrypted ElevenLabs API Key Form */}
                <form
                  onSubmit={handleAddApiKey}
                  className="space-y-2 rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-2.5"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Add New ElevenLabs API Key (AES-256 Encrypted)
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      value={newKeyLabel}
                      onChange={(e) => setNewKeyLabel(e.target.value)}
                      placeholder="Label (e.g. Creator 2a47)"
                      maxLength={80}
                      className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11px] text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      value={newKeyValue}
                      onChange={(e) => setNewKeyValue(e.target.value)}
                      placeholder="Paste sk_... ElevenLabs API key"
                      autoComplete="off"
                      className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] text-zinc-300">
                      <input
                        type="checkbox"
                        checked={activateOnAdd}
                        onChange={(e) => setActivateOnAdd(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-950 accent-emerald-500"
                      />
                      <span>Switch live immediately on save</span>
                    </label>
                    <button
                      type="submit"
                      disabled={keyBusyId !== null || newKeyValue.trim().length < 16}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {keyBusyId === "__add__" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {activateOnAdd ? "Add & Switch Live" : "Save Key"}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* User-Level Credits Breakdown (How Many Used vs How Many Remain) */}
      {summary && allUserRows.length > 0 && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-cyan-400" />
              <span className="text-xs font-bold text-white">
                User-Level Credits (Used &amp; Remaining)
              </span>
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                {allUserRows.length}
              </span>
            </div>

            <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setUserFilter("all")}
                className={`rounded-lg px-2 py-0.5 font-semibold transition ${
                  userFilter === "all"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                All Users
              </button>
              <button
                type="button"
                onClick={() => setUserFilter("spenders")}
                className={`rounded-lg px-2 py-0.5 font-semibold transition ${
                  userFilter === "spenders"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Active Spenders
              </button>
            </div>
          </div>

          {visibleUserRows.length === 0 ? (
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-4 text-center text-xs text-zinc-500">
              No users have spent voiceover credits yet.
            </div>
          ) : (
            <div className="space-y-2">
              {visibleUserRows.map((u) => {
                const elBarPct =
                  u.elevenLabsCreditsUsed > 0
                    ? Math.max(
                        4,
                        Math.min(
                          100,
                          Math.round((u.elevenLabsCreditsUsed / maxUserElUsed) * 100)
                        )
                      )
                    : 0;
                const walletRemainPct = u.unlimited
                  ? 100
                  : u.totalCreditsPurchased > 0
                  ? Math.max(
                      0,
                      Math.min(
                        100,
                        Math.round(
                          (u.studioCreditBalance / u.totalCreditsPurchased) * 100
                        )
                      )
                    )
                  : u.studioCreditBalance > 0
                  ? 100
                  : 0;
                const lowBal = !u.unlimited && u.studioCreditBalance < 1050;
                const zeroBal = !u.unlimited && u.studioCreditBalance <= 0;

                return (
                  <div
                    key={u.userId}
                    className="rounded-xl border border-zinc-800/90 bg-zinc-950/75 p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-white">
                            {u.channelName || u.username}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
                            @{u.username}
                          </span>
                          {u.role === "ADMIN" ? (
                            <span className="rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[9px] font-bold text-indigo-300">
                              ADMIN
                            </span>
                          ) : u.studioTrainingStatus === "READY" ? (
                            <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                              3/3 Ready
                            </span>
                          ) : u.studioTrainingStatus === "TRAINING" ? (
                            <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                              Training
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="text-right">
                        {u.unlimited ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-bold text-indigo-200">
                            <InfinityIcon className="h-3 w-3" />
                            <span>Unlimited Wallet</span>
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
                                zeroBal
                                  ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                                  : lowBal
                                  ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              }`}
                            >
                              ⚡ {u.studioCreditBalance.toLocaleString()} left
                            </span>
                            <span className="text-[10px] text-zinc-500">
                              ~{u.estShortsRemaining} Shorts
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Dual Usage & Remaining Bars */}
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {/* Left: ElevenLabs Used */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-zinc-400">
                            ElevenLabs Used:{" "}
                            <strong className="text-cyan-200">
                              {u.elevenLabsCreditsUsed.toLocaleString()} cr
                            </strong>{" "}
                            <span className="text-zinc-500">
                              ({(u.elevenLabsAudioSeconds / 60).toFixed(1)}m)
                            </span>
                          </span>
                          <span className="font-mono text-[9px] text-cyan-300/80">
                            {u.shareOfTrackedPercent}% share
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-indigo-400"
                            style={{ width: `${elBarPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Right: User Studio Wallet Used vs Remaining */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-zinc-400">
                            Total Spent:{" "}
                            <strong className="text-white">
                              {u.totalCreditsUsed.toLocaleString()} cr
                            </strong>
                            {!u.unlimited && u.totalCreditsPurchased > 0 && (
                              <span className="text-zinc-500">
                                {" "}
                                / {u.totalCreditsPurchased.toLocaleString()}
                              </span>
                            )}
                          </span>
                          <span className="font-mono text-[9px] text-zinc-400">
                            {u.unlimited
                              ? "Admin"
                              : `${walletRemainPct}% left`}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className={`h-full rounded-full ${
                              u.unlimited
                                ? "bg-indigo-400/70"
                                : zeroBal
                                ? "bg-rose-500/70"
                                : lowBal
                                ? "bg-amber-400"
                                : "bg-emerald-400"
                            }`}
                            style={{ width: `${walletRemainPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {filteredUserRows.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllUsers((v) => !v)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 py-1.5 text-[11px] font-semibold text-zinc-300 hover:border-zinc-700 hover:text-white"
                >
                  {showAllUsers
                    ? "Show fewer users"
                    : `Show all ${filteredUserRows.length} users`}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Platform Credits & Revenue KPI Card */}
      {summary && (
        <div className="rounded-2xl border border-indigo-500/25 bg-gradient-to-br from-indigo-950/35 via-zinc-900/90 to-zinc-950 p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Zap className="h-4 w-4 text-indigo-400" />
              <span>Studio Credits &amp; Revenue Overview</span>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                anyOfferOn
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-zinc-800 text-zinc-300"
              }`}
            >
              {anyOfferOn ? "Offer Prices LIVE" : "Regular MRP Active"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5">
              <div className="text-[10px] text-emerald-200/80">Paid Revenue</div>
              <div className="text-sm font-bold text-emerald-300">
                ₹{summary.paidRevenueInr.toLocaleString()}
              </div>
              <div className="text-[9px] text-zinc-400">
                {summary.paidOrdersCount} paid order(s)
              </div>
            </div>
            <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 p-2.5">
              <div className="text-[10px] text-indigo-200/80">Credits Used</div>
              <div className="text-sm font-bold text-white">
                {summary.totalCreditsUsed.toLocaleString()}
              </div>
              <div className="text-[9px] text-zinc-400">
                of {summary.totalCreditsPurchased.toLocaleString()} granted
              </div>
            </div>
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-2.5">
              <div className="text-[10px] text-amber-200/80">User Wallet Liability</div>
              <div className="text-sm font-bold text-amber-300">
                {summary.totalCreatorBalanceLiability.toLocaleString()}
              </div>
              <div className="text-[9px] text-zinc-400">unspent creator cr</div>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
              <div className="text-[10px] text-zinc-400">ElevenLabs Vendor</div>
              <div className="text-sm font-bold text-zinc-200">
                ~₹{summary.estElevenLabsCostInr.toLocaleString()}
              </div>
              <div className="text-[9px] text-zinc-500">
                {summary.totalElevenLabsCreditsUsed.toLocaleString()} cr (
                {(summary.totalElevenLabsAudioSeconds / 60).toFixed(1)}m)
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="mt-3 flex w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-[11px] font-semibold text-indigo-200 hover:border-indigo-500/40"
          >
            <span className="inline-flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-indigo-400" />
              <span>Manage Credit Packs, Live Offers &amp; Promo Coupons</span>
            </span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      )}

      {expanded && (
        <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          {notice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {notice}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* 1-Click Global Offer Switch */}
          <div className="space-y-2 rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-white">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              <span>1-Click Offer Switch (Regular MRP vs Promotional Offer)</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={globalBadge}
                onChange={(e) => setGlobalBadge(e.target.value)}
                placeholder="Offer badge (e.g. Launch Offer • 33% OFF)"
                className="min-w-[180px] flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                disabled={togglingOffers}
                onClick={() => handleToggleAllOffers(true)}
                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Turn ALL Offers ON
              </button>
              <button
                type="button"
                disabled={togglingOffers}
                onClick={() => handleToggleAllOffers(false)}
                className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
              >
                Use Regular MRP
              </button>
            </div>
          </div>

          {/* Credit Packs Editor */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-white">Credit Packs</div>
            {loading ? (
              <div className="py-4 text-center text-xs text-zinc-500">
                <Loader2 className="mx-auto h-4 w-4 animate-spin" />
              </div>
            ) : (
              <div className="space-y-2">
                {packs.map((pk) => {
                  const d = drafts[pk.id] || {
                    regularPriceInr: String(pk.regularPriceInr),
                    offerPriceInr: pk.offerPriceInr != null ? String(pk.offerPriceInr) : "",
                    credits: String(pk.credits),
                    bonusCredits: String(pk.bonusCredits ?? 0),
                    offerBadge: pk.offerBadge || "",
                  };
                  return (
                    <div
                      key={pk.id}
                      className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-white">{pk.name}</span>{" "}
                          <span className="font-mono text-[10px] text-zinc-500">
                            ({pk.code})
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={savingId === pk.id}
                            onClick={() => handleTogglePackOffer(pk)}
                            className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold ${
                              pk.offerEnabled
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                : "bg-zinc-900 text-zinc-400 border border-zinc-800"
                            }`}
                          >
                            {pk.offerEnabled ? "Offer ON" : "Offer OFF (MRP)"}
                          </button>
                          <button
                            type="button"
                            disabled={savingId === pk.id}
                            onClick={() => handleSavePack(pk)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            <span>Save</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <label className="space-y-0.5">
                          <span className="text-[9px] text-zinc-500">Regular MRP (₹)</span>
                          <input
                            type="number"
                            value={d.regularPriceInr}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [pk.id]: { ...d, regularPriceInr: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-white"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[9px] text-zinc-500">Offer Price (₹)</span>
                          <input
                            type="number"
                            value={d.offerPriceInr}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [pk.id]: { ...d, offerPriceInr: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-white"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[9px] text-zinc-500">Base Credits</span>
                          <input
                            type="number"
                            value={d.credits}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [pk.id]: { ...d, credits: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-white"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[9px] text-zinc-500">Offer Bonus Cr</span>
                          <input
                            type="number"
                            value={d.bonusCredits}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [pk.id]: { ...d, bonusCredits: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-white"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Promo Coupons Manager */}
          <div className="space-y-2 border-t border-zinc-800 pt-3">
            <div className="text-xs font-bold text-white">Promo Coupon Codes</div>
            <form onSubmit={handleCreateCoupon} className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              <input
                type="text"
                required
                placeholder="CODE (DIWALI20)"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                className="col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs uppercase text-white"
              />
              <select
                value={newType}
                onChange={(e) =>
                  setNewType(e.target.value as "PERCENT" | "FLAT_INR" | "BONUS_CREDITS")
                }
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
              >
                <option value="PERCENT">% Off</option>
                <option value="FLAT_INR">₹ Flat Off</option>
                <option value="BONUS_CREDITS">+Bonus Cr</option>
              </select>
              <input
                type="number"
                required
                placeholder="Value"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white"
              />
              <input
                type="number"
                placeholder="Min ₹"
                value={newMinPrice}
                onChange={(e) => setNewMinPrice(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                disabled={creatingCoupon}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </form>

            {coupons.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {coupons.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-[11px]"
                  >
                    <div>
                      <strong className="font-mono text-indigo-300">{c.code}</strong>
                      <span className="ml-2 text-zinc-300">
                        {c.discountType === "PERCENT"
                          ? `${c.discountValue}% off`
                          : c.discountType === "FLAT_INR"
                          ? `₹${c.discountValue} off`
                          : `+${c.discountValue.toLocaleString()} bonus cr`}
                      </span>
                      <span className="ml-2 text-[10px] text-zinc-500">
                        Used {c.redemptionCount}
                        {c.maxRedemptions ? `/${c.maxRedemptions}` : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleCoupon(c)}
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                          c.active
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {c.active ? "Active" : "Paused"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCoupon(c)}
                        className="rounded-md p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Google Flow Video Model Credit Deduction Rates (Images = 0 cr FREE) */}
          <div className="space-y-2.5 rounded-2xl border border-fuchsia-500/30 bg-fuchsia-950/15 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" />
                  <span>Google Flow Studio Credit Rates (per 6–8s scene)</span>
                </h4>
                <p className="text-[10px] text-zinc-400">
                  Character &amp; start-frame images are always <strong className="text-emerald-300">0 cr (FREE)</strong>. Video credits deduct scene-by-scene.
                </p>
              </div>
              <button
                type="button"
                disabled={savingFlowPricing}
                onClick={async () => {
                  setSavingFlowPricing(true);
                  setError(null);
                  setNotice(null);
                  try {
                    const updated = await adminCreditsApi.updateFlowPricing({
                      veo31LiteCredits: Math.max(50, Number(flowVeoLiteInput) || 500),
                      omni12FlashCredits: Math.max(50, Number(flowOmni12FlashInput) || 750),
                      omni11Credits: Math.max(50, Number(flowOmni11Input) || 900),
                      omni12Credits: Math.max(50, Number(flowOmni12Input) || 1200),
                    });
                    setFlowVeoLiteInput(String(updated.pricing.veo31LiteCredits));
                    setFlowOmni12FlashInput(String(updated.pricing.omni12FlashCredits ?? 750));
                    setFlowOmni11Input(String(updated.pricing.omni11Credits));
                    setFlowOmni12Input(String(updated.pricing.omni12Credits));
                    setNotice("Saved Google Flow credit rates (images remain FREE).");
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to save Flow pricing");
                  } finally {
                    setSavingFlowPricing(false);
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-fuchsia-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
              >
                {savingFlowPricing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                <span>Save Rates</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2">
                <span className="block text-[10px] font-semibold text-emerald-300">
                  Veo 3.1-Lite
                </span>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={flowVeoLiteInput}
                  onChange={(e) => setFlowVeoLiteInput(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs font-bold text-white"
                />
                <span className="block text-[9px] text-zinc-500">cr / 6–8s scene</span>
              </label>
              <label className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2">
                <span className="block text-[10px] font-semibold text-sky-300">
                  Omni 1.2 Flash
                </span>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={flowOmni12FlashInput}
                  onChange={(e) => setFlowOmni12FlashInput(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs font-bold text-white"
                />
                <span className="block text-[9px] text-zinc-500">cr / 6–8s scene</span>
              </label>
              <label className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2">
                <span className="block text-[10px] font-semibold text-fuchsia-300">
                  Omni 1.1
                </span>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={flowOmni11Input}
                  onChange={(e) => setFlowOmni11Input(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs font-bold text-white"
                />
                <span className="block text-[9px] text-zinc-500">cr / 6–8s scene</span>
              </label>
              <label className="space-y-1 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2">
                <span className="block text-[10px] font-semibold text-amber-300">
                  Omni 1.2 (Flagship)
                </span>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={flowOmni12Input}
                  onChange={(e) => setFlowOmni12Input(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs font-bold text-white"
                />
                <span className="block text-[9px] text-zinc-500">cr / 6–8s scene</span>
              </label>
            </div>
          </div>

          {/* Pending UPI / Razorpay Orders (1-Click Reconcile) */}
          <div className="space-y-2 rounded-2xl border border-amber-500/25 bg-zinc-900/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-amber-200">
                  Pending UPI / Razorpay Orders ({pendingOrders.length})
                </div>
                <p className="text-[10px] text-zinc-400">
                  Verify stuck CREATED orders directly with Razorpay &amp; auto-grant credits if captured.
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadAll()}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-zinc-800"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Refresh</span>
              </button>
            </div>
            {pendingOrders.length === 0 ? (
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2.5 text-[11px] text-zinc-500">
                No pending Razorpay orders right now.
              </div>
            ) : (
              <div className="space-y-1.5">
                {pendingOrders.map((ord) => (
                  <div
                    key={ord.id}
                    className="flex flex-col items-stretch justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5 text-[11px] sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-bold text-white">
                          {ord.channelName || ord.username}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                          @{ord.username}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                          ₹{ord.amountInr} • {ord.creditsToGrant.toLocaleString()} cr
                        </span>
                      </div>
                      <div className="truncate font-mono text-[9px] text-zinc-500">
                        {ord.razorpayOrderId} • {formatShortDate(ord.createdAt)} {formatSyncTime(ord.createdAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={reconcilingOrderId === ord.razorpayOrderId}
                      onClick={async () => {
                        setReconcilingOrderId(ord.razorpayOrderId);
                        setError(null);
                        setNotice(null);
                        try {
                          const res = await adminCreditsApi.reconcilePendingOrder(ord.razorpayOrderId);
                          setNotice(res.message || `Order ${ord.razorpayOrderId}: ${res.status}`);
                          await loadAll();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "Failed to reconcile order");
                        } finally {
                          setReconcilingOrderId(null);
                        }
                      }}
                      className="shrink-0 whitespace-nowrap rounded-lg bg-amber-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-amber-500 disabled:opacity-50"
                    >
                      {reconcilingOrderId === ord.razorpayOrderId ? "Checking..." : "Verify & Credit"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {adminVoiceModalOpen && (
        <VoiceConfigModal
          mode="admin"
          onClose={() => setAdminVoiceModalOpen(false)}
          onSaved={(effective) => {
            setStudioVoiceId(effective.voiceId);
            handleRefreshElevenLabs().catch(() => {});
          }}
        />
      )}
    </section>
  );
}
