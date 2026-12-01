"use client";

import { useEffect, useState } from "react";
import {
  adminCreditsApi,
  type CreditPackDto,
  type CreditSummaryDto,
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
} from "lucide-react";

export function AdminPricingPanel({
  refreshKey = 0,
}: {
  refreshKey?: number;
}) {
  const [summary, setSummary] = useState<CreditSummaryDto | null>(null);
  const [packs, setPacks] = useState<CreditPackDto[]>([]);
  const [coupons, setCoupons] = useState<PromoCouponDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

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

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [s, p, c] = await Promise.all([
        adminCreditsApi.summary(),
        adminCreditsApi.listPacks(),
        adminCreditsApi.listCoupons(),
      ]);
      setSummary(s);
      setPacks(p);
      setCoupons(c);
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

  return (
    <section className="space-y-3">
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
        </div>
      )}
    </section>
  );
}
