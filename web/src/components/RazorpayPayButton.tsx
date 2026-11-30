"use client";

import { useEffect, useRef, useState } from "react";
import { getToken, paymentsApi, PaymentConfigDto, saveAuth, UserDto } from "@/lib/api";
import {
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Sparkles,
  Zap,
  Lock,
} from "lucide-react";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: unknown) => void) => void;
    };
  }
}

let razorpaySdkPromise: Promise<boolean> | null = null;

function loadRazorpaySdk(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  if (!razorpaySdkPromise) {
    razorpaySdkPromise = new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => {
        razorpaySdkPromise = null;
        resolve(false);
      };
      document.body.appendChild(script);
    });
  }
  return razorpaySdkPromise;
}

export function RazorpayPayButton({
  user,
  onActivated,
  compact = false,
}: {
  user: UserDto;
  onActivated: (updatedUser: UserDto) => void;
  compact?: boolean;
}) {
  const [config, setConfig] = useState<PaymentConfigDto | null>(null);
  const [stage, setStage] = useState<
    "idle" | "creating" | "verifying" | "success"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  const paymentHandledRef = useRef(false);

  useEffect(() => {
    paymentsApi
      .config()
      .then((c) => setConfig(c))
      .catch(() => {});
  }, []);

  const isWaitlist =
    user.subscriptionStatus === "WAITLIST" && Boolean(config?.waitlistOpen);
  const amountInr = config?.amountInr ?? 2999;

  async function handleDirectPay() {
    setError(null);
    setStage("creating");
    try {
      const [sdkOk, order] = await Promise.all([
        loadRazorpaySdk(),
        paymentsApi.createOrder(),
      ]);

      if (!sdkOk || !window.Razorpay) {
        throw new Error(
          "Could not load Razorpay Checkout. Please check your internet connection."
        );
      }

      paymentHandledRef.current = false;
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: order.name,
        description: order.description,
        order_id: order.orderId,
        prefill: {
          name: order.prefillName || undefined,
          email: order.prefillEmail || undefined,
          contact: order.prefillContact || undefined,
        },
        theme: {
          color: "#4f46e5",
          backdrop_color: "rgba(9, 9, 11, 0.85)",
        },
        modal: {
          ondismiss: () => {
            if (!paymentHandledRef.current) {
              setStage("idle");
            }
          },
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          paymentHandledRef.current = true;
          setStage("verifying");
          setError(null);
          try {
            const res = await paymentsApi.verifyPayment({
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
            });
            const existingToken = getToken();
            if (existingToken) {
              saveAuth(existingToken, res.user);
            }
            setStage("success");
            // Brief confirmation flash then immediately enter/redirect to live Video Studio Chat
            setTimeout(() => {
              onActivated(res.user);
            }, 350);
          } catch (verifyErr) {
            paymentHandledRef.current = false;
            setStage("idle");
            setError(
              verifyErr instanceof Error
                ? verifyErr.message
                : "Payment verification failed. Please tap Refresh or contact support."
            );
          }
        },
      });

      rzp.on("payment.failed", (resp: unknown) => {
        const msg =
          (resp as { error?: { description?: string } })?.error?.description ||
          "Payment was not completed. Please try again.";
        setStage("idle");
        setError(msg);
      });

      rzp.open();
    } catch (err) {
      setStage("idle");
      setError(
        err instanceof Error ? err.message : "Failed to start Razorpay checkout"
      );
    }
  }

  if (stage === "success") {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-200">
        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
        <span>Payment successful! Studio unlocked for 30 days.</span>
      </div>
    );
  }

  if (isWaitlist) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-center text-xs text-amber-200">
        <div className="font-semibold">Priority Waiting List</div>
        <div className="mt-0.5 text-[11px] text-amber-300/80">
          All 50 Founding Creator spots are currently full. You&apos;ll be
          notified as soon as a slot opens!
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {!compact && (
        <div className="rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-950/60 via-zinc-900 to-violet-950/40 p-3.5 shadow-lg shadow-indigo-950/30">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                <Sparkles className="h-2.5 w-2.5" />
                <span>Founding Creator Pro</span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-2xl font-extrabold tracking-tight text-white">
                  ₹{amountInr.toLocaleString("en-IN")}
                </span>
                <span className="text-xs text-zinc-400">/ month</span>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              {config?.testMode && (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-300">
                  Test Mode
                </span>
              )}
              {config && !config.waitlistOpen && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                  {config.spotsRemaining} spots left
                </span>
              )}
            </div>
          </div>

          <ul className="mt-3 space-y-1.5 text-[11px] text-zinc-300">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>AI 3D / Manim Reels + Studio-Quality Hindi Voiceover</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>Viral Script &amp; Reel Analyzer AI to boost views</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>1-Click &amp; Scheduled Publish to YouTube, FB &amp; Instagram</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>Auto Google Drive Sync • Zero Video Editing Needed</span>
            </li>
          </ul>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
          {error}
        </div>
      )}

      <button
        type="button"
        disabled={stage !== "idle" || (config !== null && !config.enabled)}
        onClick={handleDirectPay}
        className="group relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 px-4 py-3 text-xs font-bold text-white shadow-lg shadow-indigo-900/40 transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {stage === "creating" ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Opening Razorpay Checkout...</span>
          </>
        ) : stage === "verifying" ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Verifying Payment &amp; Unlocking...</span>
          </>
        ) : (
          <>
            <Zap className="h-4 w-4 fill-white/90" />
            <span>
              {user.subscribed
                ? `Renew +30 Days • ₹${amountInr.toLocaleString("en-IN")}`
                : `Pay ₹${amountInr.toLocaleString("en-IN")} & Unlock Now`}
            </span>
          </>
        )}
      </button>

      <div className="flex items-center justify-center gap-3 text-[10px] text-zinc-500">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="h-3 w-3 text-emerald-500/80" />
          <span>Secured by Razorpay</span>
        </span>
        <span>•</span>
        <span className="inline-flex items-center gap-1">
          <Lock className="h-2.5 w-2.5" />
          <span>UPI • Cards • NetBanking</span>
        </span>
      </div>
    </div>
  );
}
