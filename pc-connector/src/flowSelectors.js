/**
 * Centralized Google Flow Web UI (`https://labs.google/fx/tools/flow`) selector & policy module.
 *
 * SAFETY INVARIANT:
 *   Never attempt to bypass Google login, 2FA, or CAPTCHA / human-verification challenges.
 *   `detectAuthOrVerificationGate(page)` detects them immediately so `flowBridge.js` pauses
 *   cleanly and prompts the user to complete verification directly in their visible Chrome window.
 */

export const FLOW_URL = "https://labs.google/fx/tools/flow";

export const FLOW_MODEL_LABELS = {
  VEO_3_1_LITE: ["Veo 3.1 - Lite", "Veo 3.1 Lite", "Veo 3.1-Lite"],
  OMNI_1_1: ["Omni 1.1", "Omni 1.1 Flash", "Gemini Omni 1.1"],
  OMNI_1_2: ["Omni 1.2", "Omni 1.2 Flash", "Gemini Omni 1.2"],
};

export const FLOW_MODE_LABELS = {
  IMAGE_TO_VIDEO: ["Frames to Video", "Image to Video", "Frame to Video"],
  INGREDIENTS_TO_VIDEO: ["Ingredients to Video", "Ingredients"],
  CREATE_IMAGE: ["Create Image", "Image", "Text to Image"],
};

export const SELECTORS = {
  promptInput: [
    'textarea[placeholder*="Generate" i]',
    'textarea[placeholder*="Describe" i]',
    'textarea[placeholder*="Prompt" i]',
    'div[contenteditable="true"][role="textbox"]',
    "textarea",
  ],
  fileInput: 'input[type="file"]',
  generateButton: [
    'button:has-text("Generate")',
    'button:has-text("Create")',
    'button[aria-label*="Generate" i]',
    'button[aria-label*="Send" i]',
    'button[type="submit"]',
  ],
  downloadButton: [
    'button[aria-label*="Download" i]',
    'a[download]',
    'button:has-text("Download")',
  ],
  aspectPortrait: [
    'button:has-text("9:16")',
    '[role="option"]:has-text("9:16")',
    '[role="menuitem"]:has-text("9:16")',
    'button[aria-label*="Portrait" i]',
  ],
};

/**
 * Checks whether the visible Chrome page is currently gated by Google sign-in, 2FA,
 * or a CAPTCHA / anti-bot verification prompt. Returns `{ blocked: false }` when ready.
 */
export async function detectAuthOrVerificationGate(page) {
  const url = String(page.url() || "");
  if (/accounts\.google\.com|signin|ServiceLogin|challenge/i.test(url)) {
    return {
      blocked: true,
      code: "ACTION_NEEDED",
      reason: "LOGIN_REQUIRED",
      message: "Please sign in to your Google AI Pro/Ultra account inside the visible Chrome window at labs.google/fx/tools/flow, then retry.",
    };
  }

  try {
    const hasCaptcha = await page
      .locator('iframe[src*="recaptcha" i], iframe[src*="turnstile" i], [class*="captcha" i], text=/verify you are human|unusual traffic|confirm you.re not a robot/i')
      .first()
      .isVisible({ timeout: 800 })
      .catch(() => false);
    if (hasCaptcha) {
      return {
        blocked: true,
        code: "ACTION_NEEDED",
        reason: "HUMAN_VERIFICATION_REQUIRED",
        message: "Google requested a human verification check in the visible Chrome window. Please complete it manually in Chrome, then retry.",
      };
    }

    const hasSignInBtn = await page
      .locator('button:has-text("Sign in"), a:has-text("Sign in"), button:has-text("Create with Flow")')
      .first()
      .isVisible({ timeout: 800 })
      .catch(() => false);
    const hasPrompt = await findFirstVisible(page, SELECTORS.promptInput, 800);
    if (hasSignInBtn && !hasPrompt) {
      return {
        blocked: true,
        code: "ACTION_NEEDED",
        reason: "FLOW_SIGNIN_REQUIRED",
        message: "Open a Google Flow project (signed into your Google AI Pro/Ultra account) in the visible Chrome window, then retry.",
      };
    }
  } catch {
    // ignore transient DOM check errors
  }

  return { blocked: false, code: "OK", reason: "", message: "" };
}

export async function findFirstVisible(page, selectors, timeoutMs = 2500) {
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: timeoutMs })) {
        return loc;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

export async function clickFirstMatchingText(page, labels, timeoutMs = 2000) {
  for (const label of labels) {
    for (const sel of [
      `button:has-text("${label}")`,
      `[role="option"]:has-text("${label}")`,
      `[role="menuitem"]:has-text("${label}")`,
      `[role="tab"]:has-text("${label}")`,
    ]) {
      try {
        const loc = page.locator(sel).first();
        if (await loc.isVisible({ timeout: timeoutMs })) {
          await loc.click();
          return label;
        }
      } catch {
        // try next
      }
    }
  }
  return null;
}
