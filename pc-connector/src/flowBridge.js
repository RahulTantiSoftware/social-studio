import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  clickFirstMatchingText,
  detectAuthOrVerificationGate,
  findFirstVisible,
  FLOW_MODE_LABELS,
  FLOW_MODEL_LABELS,
  FLOW_URL,
  SELECTORS,
} from "./flowSelectors.js";

/**
 * Windows Local Google Flow Bridge (`http://127.0.0.1:4646` / WSL `http://host.docker.internal:4646`).
 *
 * Connects via Chrome DevTools Protocol (CDP) to a persistent, VISIBLE Chrome window on Windows
 * signed into your Google AI Pro/Ultra account at `https://labs.google/fx/tools/flow`.
 *
 * Security & Safety Invariants:
 *   - Protected by bearer token `FLOW_BRIDGE_SECRET` (never exposed to child `agy` agents).
 *   - Strictly sandboxes all file reads/writes inside `HOST_WORKSPACES_DIR` (`D:\Social Studio`).
 *   - Serializes all Flow UI interactions via an async mutex (1 active Flow operation at a time).
 *   - NEVER bypasses Google login, 2FA, or CAPTCHA challenges — immediately pauses and returns
 *     `ACTION_NEEDED` so you can complete verification in the visible Chrome window.
 */

const PORT = Number.parseInt(process.env.FLOW_BRIDGE_PORT || "4646", 10) || 4646;
const HOST = process.env.FLOW_BRIDGE_HOST || "0.0.0.0";
const BRIDGE_SECRET = (process.env.FLOW_BRIDGE_SECRET || "").trim();
const CDP_URL = (process.env.FLOW_CHROME_CDP_URL || "http://127.0.0.1:9222").trim();
const HOST_WORKSPACES_DIR = path.resolve(process.env.HOST_WORKSPACES_DIR || "D:\\Social Studio");

let opChain = Promise.resolve();
let cachedPlaywright = null;

function runSerialized(fn) {
  const next = opChain.then(fn, fn);
  opChain = next.catch(() => {});
  return next;
}

/**
 * Maps container `/workspace/<rel>` or Windows workspace paths strictly inside HOST_WORKSPACES_DIR.
 * Throws if a path attempts to escape the studio workspace root.
 */
export function resolveSandboxedWorkspacePath(rawPath, hostRoot = HOST_WORKSPACES_DIR) {
  const cleanRoot = path.resolve(hostRoot);
  const input = String(rawPath || "").trim();
  if (!input) {
    throw new Error("Missing workspace file path");
  }
  let candidate;
  if (input.startsWith("/workspace/")) {
    const rel = input.slice("/workspace/".length).replace(/\//g, path.sep);
    candidate = path.resolve(cleanRoot, rel);
  } else if (path.isAbsolute(input)) {
    candidate = path.resolve(input);
  } else {
    candidate = path.resolve(cleanRoot, input);
  }
  const relCheck = path.relative(cleanRoot, candidate);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    throw new Error(`Path outside allowed studio workspace root: ${input}`);
  }
  return candidate;
}

async function loadPlaywright() {
  if (cachedPlaywright) return cachedPlaywright;
  for (const modName of ["playwright-core", "playwright"]) {
    try {
      const mod = await import(modName);
      cachedPlaywright = mod.default || mod;
      return cachedPlaywright;
    } catch {
      // try next package name
    }
  }
  throw new Error(
    "Playwright is not installed in pc-connector. Run `npm install playwright-core` inside pc-connector."
  );
}

async function getFlowPage() {
  const pw = await loadPlaywright();
  const browser = await pw.chromium.connectOverCDP(CDP_URL, { timeout: 8000 });
  const contexts = browser.contexts();
  const ctx = contexts[0] || (await browser.newContext({ acceptDownloads: true }));

  let flowPage = null;
  for (const p of ctx.pages()) {
    if (String(p.url() || "").includes("labs.google/fx/tools/flow")) {
      flowPage = p;
      break;
    }
  }
  if (!flowPage) {
    flowPage = ctx.pages()[0] || (await ctx.newPage());
    await flowPage.goto(FLOW_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
  }
  await flowPage.bringToFront().catch(() => {});
  return { browser, page: flowPage };
}

async function selectFlowModelAndMode(page, { model = "VEO_3_1_LITE", generationMode = "IMAGE_TO_VIDEO", aspectRatio = "9:16" }) {
  // 1. Switch generation mode (Image/Frames to Video vs Ingredients to Video vs Create Image)
  const modeLabels = FLOW_MODE_LABELS[generationMode] || FLOW_MODE_LABELS.IMAGE_TO_VIDEO;
  await clickFirstMatchingText(page, modeLabels, 1500);

  // 2. Open model/settings picker if present and pick requested model
  const modelLabels = FLOW_MODEL_LABELS[model] || FLOW_MODEL_LABELS.VEO_3_1_LITE;
  let picked = await clickFirstMatchingText(page, modelLabels, 1200);
  if (!picked) {
    await clickFirstMatchingText(page, ["Settings", "Model", "Veo", "Omni"], 1200);
    picked = await clickFirstMatchingText(page, modelLabels, 1800);
  }

  // 3. Select 9:16 vertical Reels aspect ratio
  if (aspectRatio === "9:16") {
    const portraitBtn = await findFirstVisible(page, SELECTORS.aspectPortrait, 1200);
    if (portraitBtn) {
      await portraitBtn.click().catch(() => {});
    }
  }
  return picked || modelLabels[0];
}

async function uploadReferenceImages(page, hostImagePaths = []) {
  const validFiles = hostImagePaths.filter((p) => p && fs.existsSync(p));
  if (validFiles.length === 0) return 0;

  const fileInput = page.locator(SELECTORS.fileInput).first();
  if ((await fileInput.count()) > 0) {
    await fileInput.setInputFiles(validFiles);
    await page.waitForTimeout(1800);
    return validFiles.length;
  }
  // Fallback: trigger OS-free filechooser via "+" / Upload frame button
  const addBtn = await findFirstVisible(
    page,
    ['button[aria-label*="Add" i]', 'button:has-text("Add frame")', 'button:has-text("Upload")', 'button:has-text("+")'],
    1500
  );
  if (addBtn) {
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null),
      addBtn.click().catch(() => {}),
    ]);
    if (chooser) {
      await chooser.setFiles(validFiles);
      await page.waitForTimeout(1800);
      return validFiles.length;
    }
  }
  return 0;
}

async function fillPromptAndGenerate(page, promptText) {
  const input = await findFirstVisible(page, SELECTORS.promptInput, 4000);
  if (!input) {
    throw new Error("Could not locate Google Flow prompt input box — ensure a Flow project is open in Chrome.");
  }
  await input.click();
  await page.keyboard.press("Control+A").catch(() => {});
  await input.fill(promptText).catch(async () => {
    await page.keyboard.type(promptText, { delay: 5 });
  });

  const genBtn = await findFirstVisible(page, SELECTORS.generateButton, 3000);
  if (!genBtn) {
    throw new Error("Could not locate Google Flow Generate button.");
  }
  await genBtn.click();
}

async function waitAndDownloadLatestAsset(page, { kind = "video", outputHostPath, priorUrls = new Set(), timeoutMs = 300_000 }) {
  const deadline = Date.now() + timeoutMs;
  fs.mkdirSync(path.dirname(outputHostPath), { recursive: true });

  while (Date.now() < deadline) {
    const gate = await detectAuthOrVerificationGate(page);
    if (gate.blocked) return { ok: false, ...gate };

    // Look for a newly rendered media URL inside the Flow project canvas
    const mediaUrls = await page
      .evaluate((targetKind) => {
        const els = Array.from(document.querySelectorAll(targetKind === "video" ? "video, video source" : "img"));
        return els
          .map((el) => el.getAttribute("src") || el.currentSrc || "")
          .filter((u) => u && (u.startsWith("http") || u.startsWith("blob:")));
      }, kind)
      .catch(() => []);

    const freshUrl = mediaUrls.find((u) => !priorUrls.has(u));
    if (freshUrl) {
      // Prefer direct in-page fetch (carries authenticated Google session & blob URLs cleanly)
      const b64 = await page
        .evaluate(async (u) => {
          const r = await fetch(u);
          if (!r.ok) return null;
          const buf = await r.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = "";
          for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          return btoa(bin);
        }, freshUrl)
        .catch(() => null);

      if (b64) {
        const buf = Buffer.from(b64, "base64");
        const minBytes = kind === "video" ? 50_000 : 10_000;
        if (buf.length >= minBytes) {
          fs.writeFileSync(outputHostPath, buf);
          return { ok: true, sizeBytes: buf.length, sourceUrl: freshUrl };
        }
      }
    }

    await page.waitForTimeout(3000);
  }

  return {
    ok: false,
    code: "GENERATION_TIMEOUT",
    error: `Timed out waiting ${Math.round(timeoutMs / 1000)}s for Google Flow ${kind} output.`,
  };
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const txt = Buffer.concat(chunks).toString("utf8").trim();
        resolve(txt ? JSON.parse(txt) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function isAuthorized(req) {
  if (!BRIDGE_SECRET) return true;
  const auth = String(req.headers.authorization || "");
  return auth === `Bearer ${BRIDGE_SECRET}`;
}

export function startFlowBridgeServer() {
  const server = http.createServer(async (req, res) => {
    try {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized Flow Bridge token" });
        return;
      }
      const urlObj = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = urlObj.pathname;

      if (req.method === "GET" && pathname === "/api/flow/health") {
        try {
          const { page } = await getFlowPage();
          const gate = await detectAuthOrVerificationGate(page);
          sendJson(res, 200, {
            ok: !gate.blocked,
            online: true,
            cdpUrl: CDP_URL,
            flowUrl: page.url(),
            status: gate.blocked ? gate.reason : "READY",
            message: gate.blocked ? gate.message : "Google Flow Chrome tab is open and ready.",
          });
        } catch (err) {
          sendJson(res, 200, {
            ok: false,
            online: false,
            cdpUrl: CDP_URL,
            status: "CHROME_CDP_OFFLINE",
            message: `Visible Chrome CDP not reachable at ${CDP_URL}: ${err.message}`,
          });
        }
        return;
      }

      if (req.method === "POST" && pathname === "/api/flow/generate-image") {
        const body = await readJsonBody(req);
        const promptText = String(body.prompt || "").trim();
        if (!promptText) {
          sendJson(res, 400, { ok: false, error: "prompt is required" });
          return;
        }
        const outputHostPath = resolveSandboxedWorkspacePath(body.outputPath);
        const refPaths = Array.isArray(body.referenceImagePaths)
          ? body.referenceImagePaths.map((p) => resolveSandboxedWorkspacePath(p))
          : [];

        const result = await runSerialized(async () => {
          const { page } = await getFlowPage();
          const gate = await detectAuthOrVerificationGate(page);
          if (gate.blocked) return { ok: false, ...gate };

          const priorUrls = new Set(
            await page.evaluate(() => Array.from(document.querySelectorAll("img")).map((el) => el.src).filter(Boolean)).catch(() => [])
          );

          await selectFlowModelAndMode(page, {
            model: "VEO_3_1_LITE",
            generationMode: "CREATE_IMAGE",
            aspectRatio: body.aspectRatio || "9:16",
          });
          if (refPaths.length > 0) {
            await uploadReferenceImages(page, refPaths);
          }
          await fillPromptAndGenerate(page, promptText);
          const dl = await waitAndDownloadLatestAsset(page, {
            kind: "image",
            outputHostPath,
            priorUrls,
            timeoutMs: 120_000,
          });
          return dl.ok
            ? { ok: true, outputPath: body.outputPath, hostPath: outputHostPath, sizeBytes: dl.sizeBytes, creditsCharged: 0 }
            : dl;
        });

        sendJson(res, result.ok ? 200 : result.code === "ACTION_NEEDED" ? 428 : 502, result);
        return;
      }

      if (req.method === "POST" && pathname === "/api/flow/generate-scene") {
        const body = await readJsonBody(req);
        const promptText = String(body.prompt || "").trim();
        if (!promptText) {
          sendJson(res, 400, { ok: false, error: "prompt is required" });
          return;
        }
        const outputHostPath = resolveSandboxedWorkspacePath(body.outputPath);
        const uploadFiles = [];
        if (body.startFramePath) {
          uploadFiles.push(resolveSandboxedWorkspacePath(body.startFramePath));
        }
        if (Array.isArray(body.ingredientImagePaths)) {
          for (const p of body.ingredientImagePaths) {
            const resolved = resolveSandboxedWorkspacePath(p);
            if (!uploadFiles.includes(resolved)) uploadFiles.push(resolved);
          }
        }

        const result = await runSerialized(async () => {
          const { page } = await getFlowPage();
          const gate = await detectAuthOrVerificationGate(page);
          if (gate.blocked) return { ok: false, ...gate };

          const priorUrls = new Set(
            await page
              .evaluate(() => Array.from(document.querySelectorAll("video, video source")).map((el) => el.getAttribute("src") || el.currentSrc || "").filter(Boolean))
              .catch(() => [])
          );

          const chosenModel = await selectFlowModelAndMode(page, {
            model: body.model || "VEO_3_1_LITE",
            generationMode: body.generationMode || "IMAGE_TO_VIDEO",
            aspectRatio: body.aspectRatio || "9:16",
          });
          const uploadedCount = await uploadReferenceImages(page, uploadFiles);
          await fillPromptAndGenerate(page, promptText);
          const dl = await waitAndDownloadLatestAsset(page, {
            kind: "video",
            outputHostPath,
            priorUrls,
            timeoutMs: 360_000,
          });
          return dl.ok
            ? {
                ok: true,
                outputPath: body.outputPath,
                hostPath: outputHostPath,
                sizeBytes: dl.sizeBytes,
                modelUsed: chosenModel,
                uploadedRefs: uploadedCount,
              }
            : dl;
        });

        sendJson(res, result.ok ? 200 : result.code === "ACTION_NEEDED" ? 428 : 502, result);
        return;
      }

      sendJson(res, 404, { ok: false, error: "Unknown route" });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message || "Bad request" });
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`[flow-bridge] Google Flow Bridge listening on http://${HOST}:${PORT}`);
    console.log(`[flow-bridge] Chrome CDP: ${CDP_URL} | Workspace root: ${HOST_WORKSPACES_DIR}`);
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  startFlowBridgeServer();
}
