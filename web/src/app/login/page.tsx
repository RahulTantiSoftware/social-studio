"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  authApi,
  clearAuth,
  readOrganicContext,
  saveAuth,
  saveOrganicContext,
  StudioCapacityDto,
  type OrganicAttributionContext,
} from "@/lib/api";
import { initMetaPixel, trackMetaEvent } from "@/lib/metaPixel";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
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
  CheckCircle2,
  AudioLines,
  HardDrive,
  Infinity as InfinityIcon,
  Film,
  Layers,
  BadgeCheck,
  HelpCircle,
  ArrowRight,
  Smartphone,
  X,
  Gift,
  MessageCircle,
} from "lucide-react";

const INSTAGRAM_DM_URL = "https://ig.me/m/rivaansh.studio";
const WHATSAPP_SUPPORT_URL =
  "https://wa.me/917463954350?text=" +
  encodeURIComponent(
    "Hi Rivaansh Studio! I want to try the ₹99 1st 3D Reel Trial and have a quick question."
  );

const PROOF_REELS = [
  {
    src: "/proof/proof_2_2m.jpg",
    videoSrc: "/proof/proof_2_2m.mp4",
    views: "2.3M",
    label: "3D Classroom",
    tag: "Hindi Storytelling",
  },
  {
    src: "/proof/proof_665k.jpg",
    videoSrc: "/proof/proof_665k.mp4",
    views: "782K",
    label: "Super Hexagon",
    tag: "Animated Diagram",
  },
  {
    src: "/proof/proof_91k.jpg",
    videoSrc: "/proof/proof_91k.mp4",
    views: "103K",
    label: "3D Solids",
    tag: "Visual Concept",
  },
] as const;

type ProofReel = (typeof PROOF_REELS)[number];

const HOW_IT_WORKS = [
  {
    step: "01",
    title: "1-Tap Google Sign-In & Channel Setup",
    desc: "Sign in securely with Google and enter your Channel Name & Niche (takes 30 seconds). Your private AI Studio workspace is ready immediately.",
    badge: "30 sec setup",
  },
  {
    step: "02",
    title: "Pick Your Voice & Unlock ₹99 Trial",
    desc: "Choose from 20+ Studio Hindi/Indian ElevenLabs voices (with live audio preview) or paste your own Voice ID. Start with the ₹99 1st-Reel Trial via UPI.",
    badge: "No subscription",
  },
  {
    step: "03",
    title: "Type a Topic or Paste Any Reel Link",
    desc: "Use Script & Analyze (FREE) to craft viral hooks, or message Video Studio directly. AI creates Pure Hindi voiceover + 1080×1920 3D animations.",
    badge: "No camera / editor",
  },
  {
    step: "04",
    title: "Free Visual Re-Edits & Auto-Publish",
    desc: "Want different colors, text, or layout? Ask in chat — visual re-edits with the same voice cost ₹0 (0 credits). Final HD video saves to your Google Drive.",
    badge: "0 cr visual tweaks",
  },
] as const;

const TRUST_FEATURES = [
  {
    icon: InfinityIcon,
    color: "text-emerald-400",
    bg: "bg-emerald-500/15",
    title: "No Monthly Subscription",
    desc: "100% prepaid Studio Credits that never expire. Zero auto-debit, ever.",
  },
  {
    icon: RefreshCw,
    color: "text-cyan-400",
    bg: "bg-cyan-500/15",
    title: "Unlimited FREE Visual Re-Edits",
    desc: "Credits deduct 1:1 ONLY for ElevenLabs voiceover chars. Visual tweaks, Analyze & Publishing cost 0 cr.",
  },
  {
    icon: AudioLines,
    color: "text-indigo-400",
    bg: "bg-indigo-500/15",
    title: "Custom ElevenLabs Voice ID",
    desc: "Switch male/female Hindi voices or paste your own cloned Voice ID right inside the chat bar.",
  },
  {
    icon: HardDrive,
    color: "text-amber-400",
    bg: "bg-amber-500/15",
    title: "Saved Straight to Your Drive",
    desc: "Every watermark-free 1080×1920 30fps HD Reel uploads directly to your Google Drive.",
  },
  {
    icon: Smartphone,
    color: "text-violet-400",
    bg: "bg-violet-500/15",
    title: "100% Mobile-First Studio",
    desc: "No laptop, heavy PC, After Effects, or ₹20,000/mo video editor needed — create from your phone.",
  },
  {
    icon: ShieldCheck,
    color: "text-emerald-400",
    bg: "bg-emerald-500/15",
    title: "Razorpay UPI + Auto-Refund",
    desc: "Verified Indian UPI / Card checkout. System crashes automatically refund your credits.",
  },
] as const;

const PRICING_PREVIEW = [
  {
    name: "1st Reel Trial",
    badge: "Best for First Video",
    credits: "1,200 credits",
    price: "₹99",
    reels: "1 complete 1-min HD Reel",
    highlight: true,
  },
  {
    name: "Starter Pack",
    badge: "Pay As You Go",
    credits: "5,000 credits",
    price: "₹449",
    reels: "~4–5 HD Reels (1-min)",
    highlight: false,
  },
  {
    name: "Creator Pack",
    badge: "Most Popular",
    credits: "11,000 credits",
    price: "₹899",
    reels: "~10 HD Reels (1-min)",
    highlight: false,
  },
  {
    name: "Pro Pack",
    badge: "High Volume",
    credits: "24,000 credits",
    price: "₹1,799",
    reels: "~22–23 HD Reels (1-min)",
    highlight: false,
  },
] as const;

const CREATOR_NICHES = [
  "Coaching & School Teachers",
  "Faceless Reels Creators",
  "Facts & GK Channels",
  "Tech & AI Explainers",
  "Finance & Business",
  "Exam Prep (CBSE/SSC/UPSC)",
] as const;

const FAQS = [
  {
    q: "Do I need a laptop, camera, or video editing skills?",
    a: "Not at all! Rivaansh Studio runs completely in your mobile or desktop browser. Just type your topic in Hindi, Hinglish, or English — AI handles script, Studio Hindi voiceover, 3D/Manim animations, and captions.",
  },
  {
    q: "What if I want to change colors, text, or animations after the video renders?",
    a: "Just reply in the chat with what you want changed! Re-rendering visuals while reusing the same voiceover costs 0 credits (100% FREE). Credits are only used when generating new ElevenLabs voiceover audio.",
  },
  {
    q: "Can I choose a male/female Hindi voice or use my own cloned voice?",
    a: "Yes! Right inside the chat input bar, tap Voice / Config to preview 20+ ElevenLabs voices, switch to Flash v2.5 (which uses HALF credits = 2x more Reels!), or paste any custom ElevenLabs Voice ID with our built-in 30-second guide.",
  },
  {
    q: "Do my credits expire? Is there any monthly auto-debit?",
    a: "Never! Rivaansh Studio has ZERO monthly subscription and ZERO auto-debit. Buy ₹99 or any credit pack once via UPI/Card and use your credits whenever you want.",
  },
  {
    q: "Are videos safe for YouTube Shorts & Instagram monetization?",
    a: "Yes — every video is generated with 100% original scripts, custom 3D/Manim animations, zero watermarks, and crisp 1080×1920 @ 30fps HD output uploaded straight to your Google Drive.",
  },
] as const;

export default function LoginPage() {
  const router = useRouter();
  const callbackHandledRef = useRef(false);
  const [capacity, setCapacity] = useState<StudioCapacityDto | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [activeProofReel, setActiveProofReel] = useState<ProofReel | null>(null);
  const [organicCtx, setOrganicCtx] = useState<OrganicAttributionContext>({
    coupon: "",
    ref: "",
    utmSource: "",
  });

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

      const params = new URLSearchParams(window.location.search);
      const urlCoupon = params.get("coupon") || params.get("code") || "";
      const urlRef = params.get("ref") || "";
      const rawUtmSource = params.get("utm_source") || params.get("src") || "";
      const rawUtmCampaign = params.get("utm_campaign") || "";
      const combinedUtm =
        rawUtmSource && rawUtmCampaign
          ? `${rawUtmSource}:${rawUtmCampaign}`
          : rawUtmSource || rawUtmCampaign;

      const updatedCtx = saveOrganicContext({
        ...(urlCoupon ? { coupon: urlCoupon } : {}),
        ...(urlRef ? { ref: urlRef } : {}),
        ...(combinedUtm ? { utmSource: combinedUtm } : {}),
      });
      setOrganicCtx(updatedCtx);

      if (!callbackHandledRef.current) {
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
            content_name: "Rivaansh Studio Landing",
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
      const ctx = readOrganicContext();
      const { authUrl } = await authApi.googleStart({
        ref: ctx.ref || undefined,
        utmSource: ctx.utmSource || undefined,
      });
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

  function GoogleButton({
    label,
    compact = false,
  }: {
    label?: string;
    compact?: boolean;
  }) {
    return (
      <button
        type="button"
        disabled={googleLoading}
        onClick={handleGoogleContinue}
        className={`flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-white font-bold text-zinc-950 shadow-lg shadow-black/40 transition hover:bg-zinc-100 active:scale-[0.99] disabled:opacity-60 ${
          compact ? "px-3.5 py-2 text-xs" : "w-full px-3.5 py-3.5 text-xs sm:text-sm"
        }`}
      >
        {googleLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
            <span>Signing in...</span>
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
              {label ||
                (capacity?.waitlistOpen
                  ? "Join Waiting List with Google"
                  : "Continue with Google")}
            </span>
          </>
        )}
      </button>
    );
  }

  return (
    <div className="studio-ambient-bg relative min-h-dvh overflow-x-hidden text-zinc-100">
      {/* Sticky Top Header — Obsidian Glass */}
      <header className="studio-glass sticky top-0 z-30 border-b border-white/[0.08]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src="/logo-192.png"
              alt="Rivaansh Studio"
              className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-white/20 shadow-md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-extrabold tracking-tight text-white">
                  Rivaansh Studio
                </span>
                <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline">
                  Starts ₹99
                </span>
              </div>
              <div className="truncate text-[10px] text-zinc-400">
                By @rivaanshprep • 42.2K+
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <a
              href="#how-it-works"
              className="hidden rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:text-white md:inline"
            >
              How It Works
            </a>
            <a
              href="#pricing"
              className="hidden rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:text-white md:inline"
            >
              Pricing
            </a>
            <a
              href="#faq"
              className="hidden rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:text-white md:inline"
            >
              FAQ
            </a>
            <ThemeToggle compact />
            <GoogleButton compact label="Sign In" />
          </div>
        </div>
      </header>

      <main className="relative mx-auto max-w-5xl space-y-12 px-4 pb-16 pt-6 sm:pt-10">
        {/* HERO: Instant Sign-In + Real Viral Proof (2-column on desktop, mobile-first stack) */}
        <section className="grid grid-cols-1 items-center gap-7 lg:grid-cols-12">
          {/* Left Column: Value Prop + Instant Sign-In Box */}
          <div className="space-y-4 lg:col-span-6">
            <div
              className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-semibold ${
                capacity?.waitlistOpen
                  ? "border border-amber-500/35 bg-amber-500/10 text-amber-300"
                  : "border border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
              }`}
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {capacity?.waitlistOpen
                  ? `Waitlist Open (${capacity.maxUsers}/${capacity.maxUsers} filled)`
                  : "Try 3 HD AI Videos for ₹99 • No Subscription"}
              </span>
            </div>

            <h1 className="text-2xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
              Create Viral 3D Hindi Reels in Minutes —{" "}
              <span className="bg-gradient-to-r from-amber-200 via-amber-300 to-violet-300 bg-clip-text text-transparent">
                No Camera, Mic, or Editor
              </span>
            </h1>

            <p className="text-xs leading-relaxed text-zinc-300 sm:text-sm">
              Just type a topic or paste a reference Reel link. Rivaansh Studio
              writes the viral Hindi script, records{" "}
              <strong className="text-white">
                Studio ElevenLabs voiceover
              </strong>
              , renders{" "}
              <strong className="text-white">1080×1920 3D animations</strong>,
              and saves directly to your Google Drive — ready for Instagram,
              YouTube Shorts &amp; Facebook.
            </p>

            {/* Primary Sign-In Card — Obsidian & Champagne Gold */}
            <div className="studio-card rounded-3xl p-4 sm:p-5">
              {error && (
                <div className="mb-3 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {error}
                </div>
              )}

              {isInAppBrowser && (
                <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[11px] leading-relaxed text-amber-200">
                  <strong>Opened inside Instagram / Facebook?</strong> Google
                  blocks sign-in inside in-app browsers — tap the top-right menu
                  (<strong>⋮</strong> or <strong>•••</strong>) and choose{" "}
                  <strong>Open in Chrome / Safari</strong>.
                </div>
              )}

              {(organicCtx.coupon || organicCtx.ref) && (
                <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                  <Gift className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="min-w-0 flex-1 leading-snug">
                    {organicCtx.coupon ? (
                      <>
                        Promo{" "}
                        <strong className="font-mono text-white">
                          {organicCtx.coupon}
                        </strong>{" "}
                        auto-unlocked for checkout
                      </>
                    ) : (
                      <>
                        Invited by{" "}
                        <strong className="text-white">@{organicCtx.ref}</strong>{" "}
                        —{" "}
                        <strong className="text-emerald-300">
                          +300 FREE Credits
                        </strong>{" "}
                        on 1st ₹99+ pack!
                      </>
                    )}
                    {organicCtx.coupon && organicCtx.ref && (
                      <span className="text-emerald-300">
                        {" "}
                        + @{organicCtx.ref} +300 cr invite bonus!
                      </span>
                    )}
                  </div>
                </div>
              )}

              <GoogleButton />

              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Free 1-Tap Sign-In</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Starts ₹99 UPI</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    {capacity && !capacity.waitlistOpen
                      ? `${capacity.spotsRemaining} Creator Spots Left`
                      : "Credits Never Expire"}
                  </span>
                </span>
              </div>

              {/* 3 Quick Highlight Chips inside Sign-In Card */}
              <div className="mt-3.5 grid grid-cols-3 gap-1.5 border-t border-white/[0.08] pt-3.5 text-center">
                <div className="flex flex-col justify-center rounded-xl bg-black/35 px-1.5 py-2">
                  <Mic className="mx-auto mb-1 h-3.5 w-3.5 text-amber-300" />
                  <div className="text-[10px] font-bold leading-tight text-white">
                    Custom Voice
                  </div>
                  <div className="mt-0.5 text-[9px] text-zinc-500">20+ Voices</div>
                </div>
                <div className="flex flex-col justify-center rounded-xl bg-black/35 px-1.5 py-2">
                  <RefreshCw className="mx-auto mb-1 h-3.5 w-3.5 text-emerald-400" />
                  <div className="text-[10px] font-bold leading-tight text-white">
                    Free Re-Edits
                  </div>
                  <div className="mt-0.5 text-[9px] text-zinc-500">0 cr fix</div>
                </div>
                <div className="flex flex-col justify-center rounded-xl bg-black/35 px-1.5 py-2">
                  <ShieldCheck className="mx-auto mb-1 h-3.5 w-3.5 text-violet-300" />
                  <div className="text-[10px] font-bold leading-tight text-white">
                    Zero Auto-Pay
                  </div>
                  <div className="mt-0.5 text-[9px] text-zinc-500">Prepaid UPI</div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-t border-zinc-800/70 pt-2.5 text-[11px] text-zinc-400">
                <a
                  href={WHATSAPP_SUPPORT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                >
                  <MessageCircle className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Chat on WhatsApp</span>
                </a>
                <a
                  href={INSTAGRAM_DM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-indigo-300 transition hover:text-indigo-200"
                >
                  <span>or DM @rivaansh.studio</span>
                </a>
              </div>
            </div>
          </div>

          {/* Right Column: Real Verified Viral Proof Showcase */}
          <div className="studio-card rounded-3xl p-4 lg:col-span-6 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <BadgeCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="truncate text-xs font-bold text-white">
                  100% AI-Made Reels
                </span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-300/30 bg-amber-400/10 py-0.5 pl-1 pr-2.5 text-[10px] font-bold text-amber-200">
                <img
                  src="/logo-64.png"
                  alt="RivaanshPrep"
                  className="h-4 w-4 shrink-0 rounded-full object-cover"
                />
                <span>@rivaanshprep</span>
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
              {PROOF_REELS.map((reel) => (
                <button
                  key={reel.views}
                  type="button"
                  onClick={() => setActiveProofReel(reel)}
                  aria-label={`Play ${reel.views} views sample Reel — ${reel.label}`}
                  className="group relative aspect-[9/15] overflow-hidden rounded-2xl border border-white/[0.1] bg-black text-left shadow-lg transition hover:border-amber-300/50 focus:outline-none focus:ring-2 focus:ring-amber-300/60"
                >
                  <img
                    src={reel.src}
                    alt={`${reel.views} views Reel — ${reel.label}`}
                    loading="eager"
                    className="h-full w-full object-cover object-top transition duration-300 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/95 via-black/55 to-transparent" />
                  <div className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-black/80 px-1.5 py-0.5 text-[9px] font-extrabold text-white ring-1 ring-white/15 backdrop-blur-sm sm:px-2 sm:text-[10px]">
                    <Play className="h-2.5 w-2.5 fill-emerald-400 text-emerald-400" />
                    <span>{reel.views}</span>
                  </div>
                  {/* Crisp Center Play Overlay Button */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-black/60 text-white shadow-xl backdrop-blur-sm transition duration-200 group-hover:scale-110 group-hover:bg-amber-400/90 group-hover:text-zinc-950 sm:h-10 sm:w-10">
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current sm:h-4 sm:w-4" />
                    </span>
                  </div>
                  <div className="absolute inset-x-1.5 bottom-1.5 text-center">
                    <div className="truncate text-[10px] font-bold text-white">
                      {reel.label}
                    </div>
                    <div className="truncate text-[9px] text-zinc-300">
                      Tap to Play
                    </div>
                  </div>
                </button>
              ))}
            </div>

            {/* Verified Creator Stats Bar */}
            <div className="mt-3.5 grid grid-cols-3 gap-2 rounded-2xl border border-zinc-800/90 bg-zinc-950/80 p-3 text-center">
              <div>
                <div className="text-base font-extrabold text-white sm:text-lg">
                  42.2K+
                </div>
                <div className="text-[10px] text-zinc-400">
                  Real IG Followers
                </div>
              </div>
              <div className="border-x border-zinc-800/80">
                <div className="text-base font-extrabold text-emerald-300 sm:text-lg">
                  3.2M+
                </div>
                <div className="text-[10px] text-zinc-400">
                  Organic Reel Views
                </div>
              </div>
              <div>
                <div className="text-base font-extrabold text-cyan-300 sm:text-lg">
                  49 Posts
                </div>
                <div className="text-[10px] text-zinc-400">
                  Zero Camera Used
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: FULL STEP-BY-STEP INSTRUCTIONS (HOW IT WORKS) */}
        <section id="how-it-works" className="space-y-4 scroll-mt-20">
          <div className="text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-300">
              <Layers className="h-3 w-3" />
              <span>Step-by-Step Guide</span>
            </span>
            <h2 className="mt-2 text-xl font-extrabold text-white sm:text-2xl">
              How Rivaansh Studio Works (From Idea to Viral Reel)
            </h2>
            <p className="mx-auto mt-1 max-w-xl text-xs text-zinc-400 sm:text-sm">
              Zero technical setup. Follow these 4 simple steps right from your
              phone browser.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS.map((item) => (
              <div
                key={item.step}
                className="flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-zinc-900/70 p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 font-mono text-xs font-extrabold text-indigo-300 ring-1 ring-indigo-500/30">
                      {item.step}
                    </span>
                    <span className="rounded-full bg-zinc-800/90 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      {item.badge}
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-white">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {item.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 3: BUILT FOR INDIAN CREATORS & TRUST GUARANTEES */}
        <section className="space-y-4">
          <div className="flex flex-col items-center justify-between gap-3 text-center sm:flex-row sm:text-left">
            <div>
              <h2 className="text-xl font-extrabold text-white sm:text-2xl">
                Why Creators &amp; Teachers Trust Rivaansh Studio
              </h2>
              <p className="mt-1 text-xs text-zinc-400 sm:text-sm">
                Transparent pay-as-you-go billing with full control over your
                voice, visuals, and Google Drive files.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5 sm:justify-end">
              {CREATOR_NICHES.map((niche) => (
                <span
                  key={niche}
                  className="rounded-full border border-zinc-800 bg-zinc-900/90 px-2.5 py-1 text-[10px] font-medium text-zinc-300"
                >
                  {niche}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TRUST_FEATURES.map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-4 transition hover:border-zinc-700"
                >
                  <div
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${feat.bg} ${feat.color}`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-white">
                    {feat.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    {feat.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* SECTION 4: TRANSPARENT PRICING PREVIEW */}
        <section
          id="pricing"
          className="scroll-mt-20 rounded-3xl border border-zinc-800/90 bg-zinc-900/60 p-5 sm:p-6"
        >
          <div className="flex flex-col items-center justify-between gap-2 text-center sm:flex-row sm:text-left">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                <Film className="h-3 w-3" />
                <span>100% Transparent Pricing • No Subscriptions</span>
              </span>
              <h2 className="mt-1.5 text-xl font-extrabold text-white">
                Start With ₹99 — Upgrade Only When You Love It
              </h2>
            </div>
            <div className="text-xs text-zinc-400">
              1 cr = 1 voice char •{" "}
              <strong className="whitespace-nowrap text-emerald-300">
                Visual edits FREE
              </strong>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PRICING_PREVIEW.map((pack) => (
              <div
                key={pack.name}
                className={`flex flex-col justify-between rounded-2xl border p-4 ${
                  pack.highlight
                    ? "border-emerald-500/60 bg-gradient-to-b from-emerald-950/35 to-zinc-950 ring-1 ring-emerald-500/30"
                    : "border-zinc-800 bg-zinc-950/80"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">
                      {pack.name}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${
                        pack.highlight
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-indigo-500/20 text-indigo-200"
                      }`}
                    >
                      {pack.badge}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-baseline gap-1.5">
                    <span className="text-2xl font-extrabold text-white">
                      {pack.price}
                    </span>
                    <span className="text-[11px] text-zinc-400">one-time</span>
                  </div>
                  <div className="mt-1 text-xs font-semibold text-indigo-300">
                    {pack.credits}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    {pack.reels}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={googleLoading}
                  onClick={handleGoogleContinue}
                  className={`mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                    pack.highlight
                      ? "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
                      : "border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                  }`}
                >
                  <span>{pack.highlight ? "Try 1st Reel ₹99" : "Get Started"}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <p className="mt-3 text-center text-[11px] text-zinc-400">
            Pro tip: Switch to{" "}
            <strong className="text-cyan-300">ElevenLabs Flash v2.5</strong>{" "}
            inside the chat Voice picker to cut credit usage in HALF (make 2x
            more Reels per pack!).
          </p>
        </section>

        {/* SECTION 5: TRUST & COMMON QUESTIONS (FAQ) */}
        <section id="faq" className="mx-auto max-w-3xl space-y-3 scroll-mt-20">
          <div className="text-center">
            <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
              <HelpCircle className="h-3 w-3 text-cyan-400" />
              <span>Common Questions</span>
            </span>
            <h2 className="mt-2 text-xl font-extrabold text-white">
              Everything You Need to Know Before Signing In
            </h2>
          </div>

          <div className="space-y-2">
            {FAQS.map((item, idx) => {
              const open = openFaqIdx === idx;
              return (
                <div
                  key={item.q}
                  className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/70"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaqIdx(open ? null : idx)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left text-xs font-bold text-white hover:bg-zinc-900 sm:text-sm"
                  >
                    <span>{item.q}</span>
                    {open ? (
                      <ChevronUp className="h-4 w-4 shrink-0 text-indigo-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-zinc-500" />
                    )}
                  </button>
                  {open && (
                    <div className="border-t border-zinc-800/70 px-4 py-3 text-xs leading-relaxed text-zinc-300">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* FINAL CTA BANNER */}
        <section className="mx-auto max-w-2xl rounded-3xl border border-indigo-500/35 bg-gradient-to-br from-indigo-950/60 via-zinc-900 to-zinc-950 p-6 text-center shadow-2xl">
          <h2 className="text-lg font-extrabold text-white sm:text-2xl">
            Ready to Make Your First 3D Viral Reel for ₹99?
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-zinc-300 sm:text-sm">
            Sign in with Google in 1 tap, pick your Hindi voice, and watch
            Rivaansh Studio build your next Reel end-to-end.
          </p>
          <div className="mx-auto mt-4 max-w-sm">
            <GoogleButton
              label={
                capacity?.waitlistOpen
                  ? "Join Waiting List with Google"
                  : "Continue with Google — Try ₹99"
              }
            />
          </div>
          <p className="mt-2.5 text-[10px] text-zinc-400">
            Secure Google Sign-In • Instant Razorpay UPI • Credits Never Expire
          </p>
        </section>

        {/* FOOTER + COLLAPSIBLE ADMIN / TEAM PASSWORD SIGN-IN */}
        <footer className="mx-auto max-w-md space-y-4 border-t border-zinc-800/80 pt-6 text-center">
          <div className="flex items-center justify-center gap-2">
            <img
              src="/logo-64.png"
              alt="RivaanshPrep"
              className="h-6 w-6 rounded-full object-cover ring-1 ring-white/15"
            />
            <span className="text-xs font-bold text-zinc-200">
              Rivaansh Studio by RivaanshPrep
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] text-zinc-400">
            <a href="/privacy" className="hover:text-white">
              Privacy Policy
            </a>
            <a href="/terms" className="hover:text-white">
              Terms of Service
            </a>
            <a href="/data-deletion" className="hover:text-white">
              Data Deletion
            </a>
          </div>
          <p className="text-[10px] text-zinc-500">
            © {new Date().getFullYear()} Rivaansh Studio • Powered by @rivaanshprep
          </p>

          {/* Subtle Collapsible Admin / Team Password Login */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => {
                setShowAdminLogin((v) => !v);
                setError(null);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition hover:text-zinc-300"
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
                className="studio-card mt-3 space-y-2.5 rounded-2xl p-4 text-left"
              >
                {error && (
                  <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {error}
                  </div>
                )}
                <div className="relative">
                  <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Username"
                    className="w-full rounded-xl border border-white/[0.1] bg-black/40 py-2 pl-9 pr-3 text-base text-white placeholder-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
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
                    className="w-full rounded-xl border border-white/[0.1] bg-black/40 py-2 pl-9 pr-3 text-base text-white placeholder-zinc-500 focus:border-amber-300/60 focus:outline-none sm:text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl border border-white/[0.1] bg-white/[0.08] py-2 text-xs font-semibold text-white transition hover:bg-white/[0.14] disabled:opacity-50"
                >
                  {loading ? "Signing in..." : "Sign In with Password"}
                </button>
              </form>
            )}
          </div>
        </footer>
      </main>

      {/* Interactive 9:16 Sample Reel Video Player Modal */}
      {activeProofReel && (
        <div
          onClick={() => setActiveProofReel(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 px-4 py-5 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800/90 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <img
                  src="/logo-64.png"
                  alt="RivaanshPrep"
                  className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-white/15"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-white">
                      {activeProofReel.label}
                    </span>
                    <span className="shrink-0 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                      ▶ {activeProofReel.views} Views
                    </span>
                  </div>
                  <div className="truncate text-[10px] text-zinc-400">
                    Made 100% by @rivaanshprep on Rivaansh Studio AI
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveProofReel(null)}
                className="rounded-xl border border-zinc-800 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black">
              <video
                key={activeProofReel.videoSrc}
                src={activeProofReel.videoSrc}
                poster={activeProofReel.src}
                controls
                autoPlay
                playsInline
                controlsList="nodownload"
                className="max-h-[62dvh] w-full object-contain"
              />
            </div>

            <div className="space-y-2 border-t border-zinc-800/90 bg-zinc-900/80 p-3.5">
              <GoogleButton label="Make Reels Like This — Try ₹99" />
              <div className="flex items-center justify-center gap-2 text-[10px] text-zinc-400">
                <span>Switch sample:</span>
                {PROOF_REELS.map((r) => (
                  <button
                    key={r.views}
                    type="button"
                    onClick={() => setActiveProofReel(r)}
                    className={`rounded-full px-2 py-0.5 font-semibold transition ${
                      activeProofReel.views === r.views
                        ? "bg-indigo-600 text-white"
                        : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                    }`}
                  >
                    {r.views}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
