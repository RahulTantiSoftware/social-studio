/**
 * Lightweight, zero-bloat Meta Ads Pixel helper.
 * Reads numeric pixelId dynamically from /api/auth/capacity (configured via META_PIXEL_ID env var on GCP),
 * so enabling or changing the Meta Pixel never requires rebuilding the JAR.
 */
declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: unknown;
  }
}

let initializedPixelId: string | null = null;

export function initMetaPixel(pixelId?: string | null): void {
  if (typeof window === "undefined") return;
  const clean = String(pixelId || "").replace(/[^0-9]/g, "");
  if (!/^\d{5,25}$/.test(clean)) return;
  if (initializedPixelId === clean) return;
  initializedPixelId = clean;

  if (!window.fbq) {
    const queue: unknown[][] = [];
    const fbqFn = (...args: unknown[]) => {
      if ((fbqFn as unknown as { callMethod?: (...a: unknown[]) => void }).callMethod) {
        (fbqFn as unknown as { callMethod: (...a: unknown[]) => void }).callMethod(...args);
      } else {
        queue.push(args);
      }
    };
    (fbqFn as unknown as { queue: unknown[][] }).queue = queue;
    (fbqFn as unknown as { push: typeof fbqFn }).push = fbqFn;
    (fbqFn as unknown as { loaded: boolean }).loaded = true;
    (fbqFn as unknown as { version: string }).version = "2.0";
    window.fbq = fbqFn;
    window._fbq = fbqFn;

    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(script);
  }

  try {
    window.fbq("init", clean);
    window.fbq("track", "PageView");
  } catch {
    // ignore ad-blocker errors cleanly
  }
}

export function trackMetaEvent(
  eventName: "ViewContent" | "CompleteRegistration" | "InitiateCheckout" | "Purchase",
  params?: Record<string, unknown>
): void {
  if (typeof window === "undefined" || !window.fbq || !initializedPixelId) return;
  try {
    if (params) {
      window.fbq("track", eventName, params);
    } else {
      window.fbq("track", eventName);
    }
  } catch {
    // ignore ad-blocker errors cleanly
  }
}
