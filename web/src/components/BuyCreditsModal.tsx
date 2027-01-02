"use client";

import { useEffect, useRef, useState } from "react";
import {
  X,
  Zap,
  Sparkles,
  CheckCircle2,
  Tag,
  Loader2,
  ShieldCheck,
  Infinity as InfinityIcon,
  MessageCircle,
  RefreshCw,
  Gift,
  Crown,
} from "lucide-react";
import {
  clearPendingCoupon,
  creditsApi,
  readOrganicContext,
  type CreditPackDto,
  type PackQuoteDto,
  type UserDto,
} from "@/lib/api";
import { trackMetaEvent } from "@/lib/metaPixel";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: unknown) => void) => void;
    };
  }
}

async function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (window.Razorpay) return true;
  return new Promise((resolve) => {
    const existing = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener("error", () => resolve(false));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function BuyCreditsModal({
  user,
  onClose,
  onPurchased,
  inline = false,
}: {
  user: UserDto;
  onClose?: () => void;
  onPurchased: (updatedUser: UserDto, creditsGranted: number) => void;
  inline?: boolean;
}) {
  const [packs, setPacks] = useState<CreditPackDto[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>("CREATOR_11K");
  const [razorpayEnabled, setRazorpayEnabled] = useState(true);
  const [testMode, setTestMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);

  const [showCouponBox, setShowCouponBox] = useState(false);
  const [couponInput, setCouponInput] = useState("");
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [quote, setQuote] = useState<PackQuoteDto | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);
  const [syncingPending, setSyncingPending] = useState(false);
  const initialPurchasedRef = useRef(user.totalCreditsPurchased ?? 0);
  const pendingPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pendingPollRef.current) {
        clearInterval(pendingPollRef.current);
        pendingPollRef.current = null;
      }
    };
  }, []);

  async function runSyncPendingOrders(silent = false) {
    if (!silent) {
      setSyncingPending(true);
      setError(null);
    }
    try {
      const synced = await creditsApi.syncPendingOrders();
      if (synced.reconciledCount > 0) {
        if (pendingPollRef.current) {
          clearInterval(pendingPollRef.current);
          pendingPollRef.current = null;
        }
        clearPendingCoupon();
        setPendingNotice(null);
        setSuccessMsg(
          `Payment confirmed! Added +${synced.creditsGranted.toLocaleString()} Studio Credits!`
        );
        onPurchased(synced.user, synced.creditsGranted);
        return true;
      }
      if (synced.pendingCount > 0) {
        setPendingNotice(
          "Your bank/UPI is still confirming the payment. Credits will auto-add as soon as Razorpay confirms."
        );
      } else if (!silent) {
        setPendingNotice("No completed pending UPI payment found yet. If money was debited, tap Check again in 10 sec.");
      }
      return false;
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : "Could not check payment status right now");
      }
      return false;
    } finally {
      if (!silent) setSyncingPending(false);
    }
  }

  function startPendingPaymentPoll() {
    if (pendingPollRef.current) {
      clearInterval(pendingPollRef.current);
    }
    let ticks = 0;
    pendingPollRef.current = setInterval(async () => {
      ticks += 1;
      const done = await runSyncPendingOrders(true);
      if (done || ticks >= 10) {
        if (pendingPollRef.current) {
          clearInterval(pendingPollRef.current);
          pendingPollRef.current = null;
        }
      }
    }, 3500);
  }

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await creditsApi.packs();
        if (!active) return;
        setPacks(res.packs || []);
        setRazorpayEnabled(res.enabled);
        setTestMode(Boolean(res.testMode));
        const isFirstTimeBuyer = initialPurchasedRef.current === 0;
        const trialPack = res.packs.find((p) => p.code === "TRIAL_1200");
        const popular = res.packs.find((p) => p.popular) || res.packs[0];
        const initialPack = isFirstTimeBuyer && trialPack ? trialPack : popular;
        if (initialPack) {
          setSelectedCode(initialPack.code);
          const savedCoupon = readOrganicContext().coupon;
          if (savedCoupon) {
            setCouponInput(savedCoupon);
            setShowCouponBox(true);
            try {
              const autoQuote = await creditsApi.previewCoupon(
                initialPack.code,
                savedCoupon
              );
              if (active) setQuote(autoQuote);
            } catch {
              // Ignore expired/ineligible saved URL coupon silently so checkout stays clean
            }
          }
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load credit packs"
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const selectedPack = packs.find((p) => p.code === selectedCode) || packs[0] || null;

  function handleSelectPack(code: string) {
    setSelectedCode(code);
    setError(null);
    const activeCoupon = quote?.appliedCouponCode || readOrganicContext().coupon;
    if (activeCoupon) {
      setQuote(null);
      setApplyingCoupon(true);
      creditsApi
        .previewCoupon(code, activeCoupon)
        .then((q) => setQuote(q))
        .catch(() => setQuote(null))
        .finally(() => setApplyingCoupon(false));
    } else {
      setQuote(null);
    }
  }

  async function handleApplyCoupon() {
    if (!selectedPack || !couponInput.trim()) return;
    setApplyingCoupon(true);
    setError(null);
    try {
      const q = await creditsApi.previewCoupon(selectedPack.code, couponInput.trim());
      setQuote(q);
    } catch (err) {
      setQuote(null);
      setError(err instanceof Error ? err.message : "Invalid promo code");
    } finally {
      setApplyingCoupon(false);
    }
  }

  async function handleCheckout() {
    if (!selectedPack) return;
    setPaying(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        throw new Error("Could not load Razorpay checkout. Please check your internet connection.");
      }

      const appliedCode = quote?.appliedCouponCode || undefined;
      const order = await creditsApi.createOrder(selectedPack.code, appliedCode);

      trackMetaEvent("InitiateCheckout", {
        value: order.amountInr,
        currency: order.currency || "INR",
        content_name: order.packName,
        content_ids: [order.packCode],
        content_type: "product",
      });

      await new Promise<void>((resolve, reject) => {
        let handlerInvoked = false;
        const rzp = new window.Razorpay!({
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency || "INR",
          name: "Rivaansh Studio",
          image: `${window.location.origin}/logo-192.png`,
          description: `${order.packName} (${order.creditsToGrant.toLocaleString()} Studio Credits)`,
          order_id: order.orderId,
          prefill: {
            name: order.prefillName || user.channelName || user.username,
            email: order.prefillEmail || user.email || "",
            contact: order.prefillContact || user.mobileNumber || "",
          },
          theme: { color: "#4f46e5" },
          modal: {
            ondismiss: () => {
              if (!handlerInvoked) {
                // If user paid in UPI app and closed/returned, silently check Razorpay once
                void runSyncPendingOrders(true);
              }
              resolve();
            },
          },
          handler: async (response: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            handlerInvoked = true;
            try {
              const verified = await creditsApi.verify({
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              });
              if (verified.status === "PENDING") {
                setPendingNotice(
                  verified.message ||
                    "Bank is confirming your UPI payment. Checking automatically every few seconds..."
                );
                startPendingPaymentPoll();
                resolve();
                return;
              }
              clearPendingCoupon();
              setPendingNotice(null);
              setSuccessMsg(
                `Added +${(verified.creditsGranted || order.creditsToGrant).toLocaleString()} Studio Credits!`
              );
              trackMetaEvent("Purchase", {
                value: order.amountInr,
                currency: order.currency || "INR",
                content_name: order.packName,
                content_ids: [order.packCode],
                content_type: "product",
              });
              onPurchased(verified.user, verified.creditsGranted || order.creditsToGrant);
              resolve();
            } catch (verErr) {
              reject(verErr);
            }
          },
        });
        rzp.on("payment.failed", (resp: unknown) => {
          const errObj = (resp as { error?: { description?: string; reason?: string } })?.error;
          const desc =
            errObj?.description ||
            errObj?.reason ||
            "Payment failed. No credits were added.";
          reject(new Error(desc));
        });
        rzp.open();
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally {
      setPaying(false);
    }
  }

  const finalPriceInr = quote?.finalPriceInr ?? selectedPack?.effectivePriceInr ?? 0;
  const finalCredits = quote?.totalCredits ?? selectedPack?.effectiveCredits ?? 0;

  const content = (
    <div
      className={`studio-modal flex flex-col overflow-hidden rounded-3xl ${
        inline ? "" : "max-h-[92dvh]"
      }`}
    >
      {/* Header — Obsidian & Champagne Gold */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-gradient-to-r from-amber-500/12 via-violet-950/45 to-transparent px-4 py-3.5 sm:px-5 sm:py-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/35">
            <Zap className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-extrabold text-white">
                Studio Credits
              </h2>
              {testMode && (
                <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-500/20 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                  Test Mode
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-zinc-400">
              Balance:{" "}
              <strong className="text-amber-200">
                {user.role === "ADMIN"
                  ? "Unlimited"
                  : `${(user.creditBalance ?? 0).toLocaleString()} cr`}
              </strong>{" "}
              • Never expires
            </p>
          </div>
        </div>
        {onClose && !inline && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-white/[0.1] bg-white/[0.04] p-2 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">
        {/* Transparent ElevenLabs-style credit rate strip */}
        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 text-[11px] text-zinc-300">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
              <Sparkles className="h-3 w-3" />
              ~400 credits = 1 complete HD Short
            </span>
            <span className="text-zinc-500">•</span>
            <span className="text-emerald-300 font-medium">Visual edits (same voice): FREE</span>
            <span className="text-zinc-500">•</span>
            <span className="text-emerald-300">Analyze, Drive &amp; Publish: FREE</span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[10px] text-zinc-400">
            <InfinityIcon className="h-3 w-3 text-emerald-400" />
            <span>
              ₹99 (1,200 cr) = 3 complete HD Shorts · Edit visuals unlimited times with same voice for 0 cr · Credits never expire
            </span>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
        {pendingNotice && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
              <span className="min-w-0 flex-1">{pendingNotice}</span>
            </div>
            <button
              type="button"
              disabled={syncingPending}
              onClick={() => runSyncPendingOrders(false)}
              className="shrink-0 whitespace-nowrap rounded-lg bg-amber-500/20 px-2.5 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
            >
              {syncingPending ? "Checking..." : "Check Now"}
            </button>
          </div>
        )}
        {successMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-8 text-xs text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
            Loading credit packs...
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {packs.map((pack) => {
              const isSelected = selectedPack?.code === pack.code;
              const isHeroTrial = pack.code === "TRIAL_1200" && packs.length % 2 === 1;
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => handleSelectPack(pack.code)}
                  className={`relative flex flex-col justify-between rounded-2xl border p-3.5 text-left transition ${
                    isHeroTrial ? "sm:col-span-2" : ""
                  } ${
                    isSelected
                      ? isHeroTrial
                        ? "border-amber-300/75 bg-gradient-to-r from-amber-400/18 via-emerald-500/12 to-amber-300/10 ring-1 ring-amber-300/40"
                        : "border-amber-300/65 bg-gradient-to-br from-violet-600/20 to-amber-400/10 ring-1 ring-amber-300/35"
                      : isHeroTrial
                      ? "border-emerald-400/35 bg-emerald-950/20 hover:border-amber-300/50"
                      : "border-white/[0.08] bg-white/[0.03] hover:border-white/20"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">
                        {pack.name}
                      </span>
                      {pack.offerActive && pack.offerBadge ? (
                        <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
                          {pack.offerBadge}
                        </span>
                      ) : pack.code === "TRIAL_1200" ? (
                        <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
                          3 Shorts Trial
                        </span>
                      ) : pack.popular ? (
                        <span className="rounded-full bg-indigo-500/25 px-2 py-0.5 text-[9px] font-bold text-indigo-200">
                          Popular
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-1.5 flex items-baseline gap-1.5">
                      <span className="text-lg font-extrabold text-indigo-300">
                        {pack.effectiveCredits.toLocaleString()}
                      </span>
                      <span className="text-[10px] font-medium text-zinc-400">
                        credits
                      </span>
                    </div>
                    {pack.tagline && (
                      <p className="mt-0.5 text-[10px] text-zinc-400">
                        {pack.tagline}
                      </p>
                    )}
                  </div>

                  <div className="mt-3 flex items-baseline justify-between border-t border-zinc-800/70 pt-2">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-base font-extrabold text-white">
                        ₹{pack.effectivePriceInr.toLocaleString()}
                      </span>
                      {pack.offerActive && pack.regularPriceInr > pack.effectivePriceInr && (
                        <span className="text-[11px] text-zinc-500 line-through">
                          ₹{pack.regularPriceInr.toLocaleString()}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-zinc-500">
                      ₹{Math.round((pack.effectivePriceInr / pack.effectiveCredits) * 1000)}/1k
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Collapsible Promo Coupon Box */}
        {selectedPack && (
          <div className="space-y-2">
            {!showCouponBox && !quote?.appliedCouponCode ? (
              <button
                type="button"
                onClick={() => setShowCouponBox(true)}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
              >
                <Tag className="h-3 w-3" />
                <span>Have a promo code?</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Enter promo code (e.g. LAUNCH20)"
                  className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs uppercase text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={applyingCoupon || !couponInput.trim()}
                  onClick={handleApplyCoupon}
                  className="rounded-xl bg-zinc-800 px-3 py-2 text-xs font-semibold text-white hover:bg-zinc-700 disabled:opacity-50"
                >
                  {applyingCoupon ? "..." : "Apply"}
                </button>
              </div>
            )}

            {quote?.appliedCouponCode && (
              <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-300">
                <span>
                  Code <strong>{quote.appliedCouponCode}</strong> applied:{" "}
                  {quote.couponSummary}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQuote(null);
                    setCouponInput("");
                  }}
                  className="text-[10px] text-zinc-400 hover:text-white"
                >
                  Remove
                </button>
              </div>
            )}
          </div>
        )}

        {/* Pay Button */}
        {selectedPack && (
          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={paying || !razorpayEnabled}
              onClick={handleCheckout}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 py-3 text-xs font-bold text-white shadow-lg shadow-indigo-950/50 transition hover:bg-indigo-500 disabled:opacity-50"
            >
              {paying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Opening Secure Checkout...</span>
                </>
              ) : !razorpayEnabled ? (
                <span>Checkout Temporarily Unavailable — Contact Admin</span>
              ) : (
                <>
                  <Zap className="h-4 w-4" />
                  <span>
                    Pay ₹{finalPriceInr.toLocaleString()} for{" "}
                    {finalCredits.toLocaleString()} Credits
                  </span>
                </>
              )}
            </button>
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[10px] text-zinc-500">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                <span>Instant UPI / Card via Razorpay • Auto-refunds on crash</span>
              </span>
              <button
                type="button"
                disabled={syncingPending || paying}
                onClick={() => runSyncPendingOrders(false)}
                className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-amber-300 hover:text-amber-200 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 shrink-0 ${syncingPending ? "animate-spin" : ""}`} />
                <span>{syncingPending ? "Checking UPI..." : "Already Paid? Check Status"}</span>
              </button>
              <a
                href={`https://wa.me/917463954350?text=${encodeURIComponent(
                  "Hi Rivaansh Studio! I need quick help with Studio Credits / UPI checkout."
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-emerald-300 hover:text-emerald-200"
              >
                <MessageCircle className="h-3 w-3 shrink-0" />
                <span>WhatsApp Support</span>
              </a>
              <a
                href="https://ig.me/m/rivaansh.studio"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-indigo-300 hover:text-indigo-200"
              >
                <span>DM @rivaansh.studio</span>
              </a>
            </div>
          </div>
        )}

        {/* Viral +300 Credits 1-Tap Referral Booster (Non-Admin Creators) */}
        {user.role !== "ADMIN" && (
          <div className="flex flex-col items-stretch justify-between gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <Gift className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold leading-snug text-emerald-200">
                  Invite 1 Creator Friend = +300 FREE Credits Each!
                </div>
                <div className="mt-0.5 text-[10px] leading-snug text-emerald-300/80">
                  Unlocked automatically when your friend buys any ₹99+ pack
                </div>
              </div>
            </div>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(
                `Main apne AI videos (animation, explainer, cartoon, 3D & real AI human) Rivaansh Studio se bana raha hoon! Sirf ₹99 mein 3 HD videos trial + mere link se join karne par hum dono ko +300 FREE bonus credits milenge:\n${
                  typeof window !== "undefined" ? window.location.origin : "https://studio.rivaanshprep.com"
                }/login?ref=${encodeURIComponent(user.username)}`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white shadow hover:bg-emerald-500 sm:w-auto sm:py-1.5"
            >
              <MessageCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Share on WA</span>
            </a>
          </div>
        )}

        {/* VIP Google Flow Studio Upgrade Card — Obsidian & Champagne Gold */}
        {user.role !== "ADMIN" && !user.flowStudioEnabled && (
          <div className="flex flex-col items-stretch justify-between gap-2.5 rounded-2xl border border-amber-300/35 bg-gradient-to-r from-amber-400/10 via-violet-500/10 to-transparent px-3.5 py-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-300/35 bg-amber-400/15 text-amber-300">
                <Crown className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-extrabold text-white">
                    Upgrade to Google Flow
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-300 px-1.5 py-0.5 text-[9px] font-extrabold text-zinc-950">
                    PRO
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] leading-snug text-zinc-300">
                  10–15 Min Cinema Stories (Veo/Omni) + FREE Images + 4K Thumbnail
                </p>
              </div>
            </div>
            <a
              href={`https://wa.me/917463954350?text=${encodeURIComponent(
                `Hi Rivaansh Studio! I want to upgrade to Google Flow Studio (Realistic AI Human & Cinema Long-Video Access) for my channel "${
                  user.channelName || user.username
                }" (@${user.username}).`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="studio-gold-glow inline-flex w-full shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-3 py-2 text-[11px] font-extrabold text-zinc-950 transition hover:brightness-105 sm:w-auto sm:py-1.5"
            >
              <span>Upgrade Now</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );

  if (inline) return content;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg"
      >
        {content}
      </div>
    </div>
  );
}
