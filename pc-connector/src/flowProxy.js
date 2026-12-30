import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import WebSocket, { WebSocketServer } from "ws";

/**
 * Hard Gate #3 — Loopback Google Flow Studio Proxy & Ephemeral CDP Firewall.
 *
 * Security & Billing Invariants:
 *   1. Child `agy` processes NEVER talk directly to `flow-browser:9222`.
 *   2. Requires a server-authorized per-turn cryptographic token (`X-Flow-Session`) issued ONLY when
 *      `user.flowStudioEnabled === true` on the backend.
 *   3. Ephemeral Per-Turn CDP Firewall (`openFlowCdpGate`):
 *      - Opens on `127.0.0.1:<ephemeralPort>` ONLY while an Admin-enabled `FLOW_VIDEO` turn is active.
 *      - Rewrites `Host: 127.0.0.1:9222` so Docker `flow-browser` Chrome accepts cross-container CDP.
 *      - Enforces strict Flow URL Allowlist on `Page.navigate` & `Target.createTarget`
 *        (ONLY `https://flow.google.com/*` and `https://labs.google/*` — blocks Gmail, Drive, etc.).
 *      - Enforces strict upload path sandbox on `DOM.setFileInputFiles` (`/flow-staging/in/<turnSlug>/`).
 *      - Closes immediately when the turn finishes or credits run out.
 *   4. Character & Start-Frame Images (`stage-upload` / `collect-image`) are ALWAYS 0 credits (FREE).
 *   5. Video scenes (`preflight-scene` -> `collect-scene`) verify a real `.mp4` via `ffprobe`,
 *      move it from `/flow-staging/downloads/` into the user's `./flow_scenes/`, and emit
 *      `onFlowSceneUsed` with an idempotent `callId` so Spring Boot deducts the exact model rate.
 */

const flowTurnBudgets = new Map();
const flowCdpGates = new Map();

const DEFAULT_CDP_UPSTREAM = (process.env.FLOW_BROWSER_CDP_URL || "http://flow-browser:9222").replace(/\/+$/, "");
const DEFAULT_STAGING_DIR = path.resolve(process.env.FLOW_STAGING_DIR || "/flow-staging");
const LONG_FORM_MAX_SCENES_PER_TURN = Math.max(
  20,
  Number.parseInt(process.env.FLOW_MAX_SCENES_PER_TURN || "250", 10) || 250
);

const ALLOWED_FLOW_HOST_RE = /^(flow\.google\.com|labs\.google|.+\.labs\.google|.+\.flow\.google\.com)$/i;

export function isAllowedFlowUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return false;
  if (s === "about:blank" || s.startsWith("data:")) return true;
  if (s.startsWith("blob:")) {
    const inner = s.slice(5);
    return isAllowedFlowUrl(inner);
  }
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return false;
    return ALLOWED_FLOW_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}

export function isPathInsideDir(childPath, parentDir) {
  if (!childPath || !parentDir) return false;
  const resolvedChild = path.resolve(String(childPath));
  const resolvedParent = path.resolve(String(parentDir));
  const rel = path.relative(resolvedParent, resolvedChild);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

const TARGET_ISOLATION_METHODS = new Set([
  "Target.attachToTarget",
  "Target.closeTarget",
  "Target.activateTarget",
  "Target.sendMessageToTarget",
]);

export function filterCdpTargetsForTurn(targets, otherOwnedTargetIds = null) {
  if (!Array.isArray(targets)) return [];
  if (!otherOwnedTargetIds || otherOwnedTargetIds.size === 0) return targets;
  return targets.filter((t) => !t || !t.id || !otherOwnedTargetIds.has(String(t.id)));
}

export function getOtherTurnOwnedTargetIds(currentToken) {
  const out = new Set();
  for (const [tok, b] of flowTurnBudgets.entries()) {
    if (tok === currentToken || !b?.ownedTargetIds) continue;
    for (const tid of b.ownedTargetIds) {
      out.add(tid);
    }
  }
  return out;
}

export function inspectCdpClientCommand(msg, { budget, allowedUploadDir, otherOwnedTargetIds = null }) {
  const method = String(msg?.method || "");
  if (method === "Target.detachFromTarget") {
    return { allowed: true };
  }
  if (!budget || !budget.enabled) {
    return {
      allowed: false,
      code: -32001,
      message: "Google Flow Studio is locked for this account.",
    };
  }
  if (budget.creditBlocked) {
    return {
      allowed: false,
      code: -32002,
      message: budget.creditBlockMessage || "Insufficient Studio Credits for Google Flow.",
    };
  }
  const params = msg?.params && typeof msg.params === "object" ? msg.params : {};

  if (TARGET_ISOLATION_METHODS.has(method) && otherOwnedTargetIds && otherOwnedTargetIds.size > 0) {
    const tid = String(params.targetId || "").trim();
    if (tid && otherOwnedTargetIds.has(tid)) {
      return {
        allowed: false,
        code: -32005,
        message: "Blocked by Multi-User Flow Tab Isolation: target tab belongs to another active studio session.",
      };
    }
  }

  if (method === "Page.navigate" || method === "Target.createTarget") {
    const targetUrl = String(params.url || "").trim();
    if (targetUrl && !isAllowedFlowUrl(targetUrl)) {
      return {
        allowed: false,
        code: -32003,
        message: `Blocked by Social Studio Flow URL Firewall: only https://flow.google.com and https://labs.google are permitted (blocked: ${targetUrl.slice(0, 120)}).`,
      };
    }
  }

  if (method === "DOM.setFileInputFiles") {
    const files = Array.isArray(params.files) ? params.files : [];
    for (const f of files) {
      if (!allowedUploadDir || !isPathInsideDir(String(f), allowedUploadDir)) {
        return {
          allowed: false,
          code: -32004,
          message: `Blocked by Flow Upload Sandbox: stage workspace images first via POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/stage-upload (allowed root: ${allowedUploadDir || "/flow-staging/in"}).`,
        };
      }
    }
  }

  return { allowed: true };
}

export function registerFlowTurnBudget(
  token,
  {
    enabled = false,
    imageOnly = false,
    hybridMotion = false,
    model = "VEO_3_1_LITE",
    modelLabel = "Veo 3.1-Lite",
    audioMode = "ELEVENLABS_VO",
    generationMode = "IMAGE_TO_VIDEO",
    creditsPerScene = 500,
    remainingCredits = 0,
    unlimited = false,
    maxScenes = 0,
    conversationId = "",
    requestId = "",
    cwd = "",
  } = {}
) {
  if (!token) return;
  const turnSlug = String(token).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "turn";
  const strictImageOnly = Boolean(imageOnly);
  const isHybridMotion = Boolean(!strictImageOnly && hybridMotion);
  const safeCreditsPerScene = strictImageOnly ? 0 : Math.max(50, Number(creditsPerScene) || 500);
  const safeRemainingCredits = Math.max(0, Number(remainingCredits) || 0);
  const isUnlimited = Boolean(unlimited);
  const requestedMaxScenes = Math.max(0, Number(maxScenes) || 0);
  // Lift legacy 20-scene per-turn clamp for long-form Flow stories, while strictly honoring 1-N clip caps for Hybrid Motion!
  const effectiveMaxScenes = strictImageOnly
    ? 0
    : isHybridMotion && requestedMaxScenes > 0
    ? (isUnlimited
        ? requestedMaxScenes
        : Math.min(requestedMaxScenes, Math.floor(safeRemainingCredits / Math.max(1, safeCreditsPerScene))))
    : isUnlimited
    ? Math.max(requestedMaxScenes, LONG_FORM_MAX_SCENES_PER_TURN)
    : Math.min(LONG_FORM_MAX_SCENES_PER_TURN, Math.floor(safeRemainingCredits / Math.max(1, safeCreditsPerScene)));
  flowTurnBudgets.set(token, {
    enabled: Boolean(enabled),
    imageOnly: strictImageOnly,
    hybridMotion: isHybridMotion,
    model: strictImageOnly ? "NANO_BANANA_3_IMAGE_ONLY" : String(model || "VEO_3_1_LITE").toUpperCase(),
    modelLabel: strictImageOnly ? "Nano Banana 3 (Free Image Mode)" : String(modelLabel || "Veo 3.1-Lite"),
    audioMode: String(audioMode || "ELEVENLABS_VO").toUpperCase(),
    generationMode: strictImageOnly ? "IMAGE_ONLY" : String(generationMode || "IMAGE_TO_VIDEO").toUpperCase(),
    creditsPerScene: safeCreditsPerScene,
    remainingCredits: safeRemainingCredits,
    unlimited: isUnlimited,
    maxScenes: effectiveMaxScenes,
    scenesGenerated: 0,
    imagesGenerated: 0,
    creditsCharged: 0,
    creditBlocked: false,
    creditBlockMessage: "",
    conversationId: String(conversationId || ""),
    requestId: String(requestId || ""),
    cwd: cwd ? path.resolve(cwd) : "",
    turnSlug,
    stagingInDir: path.join(DEFAULT_STAGING_DIR, "in", turnSlug),
    sharedDownloadsDir: path.join(DEFAULT_STAGING_DIR, "downloads"),
    turnDownloadsDir: path.join(DEFAULT_STAGING_DIR, "downloads", turnSlug),
    downloadsDir: path.join(DEFAULT_STAGING_DIR, "downloads", turnSlug),
    downloadSnapshot: listFilesSnapshot(path.join(DEFAULT_STAGING_DIR, "downloads", turnSlug)),
    sharedDownloadSnapshot: listFilesSnapshot(path.join(DEFAULT_STAGING_DIR, "downloads")),
    ownedTargetIds: new Set(),
    createdAt: Date.now(),
  });
}

function closeUpstreamChromeTargetBestEffort(upstreamUrl, targetId) {
  if (!upstreamUrl || !targetId) return;
  try {
    const u = new URL(upstreamUrl);
    const port = Number(u.port || 9222);
    const req = http.request({
      hostname: u.hostname,
      port,
      path: `/json/close/${encodeURIComponent(String(targetId))}`,
      method: "GET",
      headers: { Host: `127.0.0.1:${port}` },
      timeout: 2500,
    });
    req.on("error", () => {});
    req.on("timeout", () => req.destroy());
    req.end();
  } catch {}
}

export function closeFlowCdpGate(token) {
  if (!token) return;
  const gate = flowCdpGates.get(token);
  const budget = flowTurnBudgets.get(token);
  if (budget?.ownedTargetIds?.size && gate?.upstreamUrl) {
    for (const targetId of budget.ownedTargetIds) {
      closeUpstreamChromeTargetBestEffort(gate.upstreamUrl, targetId);
    }
    budget.ownedTargetIds.clear();
  }
  if (!gate) return;
  flowCdpGates.delete(token);
  for (const sock of gate.sockets) {
    try {
      sock.terminate();
    } catch {}
  }
  gate.sockets.clear();
  try {
    gate.wss.close();
  } catch {}
  try {
    gate.server.close();
  } catch {}
}

export function clearFlowTurnBudget(token) {
  if (!token) return;
  closeFlowCdpGate(token);
  const budget = flowTurnBudgets.get(token);
  flowTurnBudgets.delete(token);
  if (budget?.stagingInDir) {
    try {
      fs.rmSync(budget.stagingInDir, { recursive: true, force: true });
    } catch {}
  }
  if (budget?.turnDownloadsDir) {
    try {
      fs.rmSync(budget.turnDownloadsDir, { recursive: true, force: true });
    } catch {}
  }
}

export function getFlowTurnStatus(token) {
  if (!token) return null;
  return flowTurnBudgets.get(token) || null;
}

/**
 * Opens an ephemeral per-turn loopback CDP Firewall (`http://127.0.0.1:<port>`)
 * forwarding strictly to `upstreamUrl` (default `http://flow-browser:9222`) with:
 *   - Host header rewrite (`127.0.0.1:9222`)
 *   - WebSocket URL rewrite back through this firewall
 *   - URL allowlist + upload path sandbox + credit gate enforcement
 */
export function openFlowCdpGate(token, { upstreamUrl = DEFAULT_CDP_UPSTREAM } = {}) {
  return new Promise((resolve, reject) => {
    const budget = flowTurnBudgets.get(token);
    if (!budget || !budget.enabled) {
      reject(new Error("FLOW_STUDIO_LOCKED"));
      return;
    }
    const existing = flowCdpGates.get(token);
    if (existing) {
      resolve({ port: existing.port, url: `http://127.0.0.1:${existing.port}` });
      return;
    }

    let upstreamParsed;
    try {
      upstreamParsed = new URL(upstreamUrl);
    } catch {
      reject(new Error(`Invalid FLOW_BROWSER_CDP_URL: ${upstreamUrl}`));
      return;
    }
    const upstreamHost = upstreamParsed.hostname;
    const upstreamPort = Number(upstreamParsed.port || 9222);

    try {
      fs.mkdirSync(budget.stagingInDir, { recursive: true });
      fs.mkdirSync(budget.sharedDownloadsDir || path.join(DEFAULT_STAGING_DIR, "downloads"), { recursive: true });
      fs.mkdirSync(budget.turnDownloadsDir || budget.downloadsDir, { recursive: true });
    } catch {}

    const wss = new WebSocketServer({ noServer: true });
    const sockets = new Set();

    const server = http.createServer((req, res) => {
      if (!budget.enabled || budget.creditBlocked) {
        const status = budget.creditBlocked ? 402 : 403;
        const body = JSON.stringify({ error: budget.creditBlockMessage || "FLOW_STUDIO_LOCKED" });
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(body);
        return;
      }

      const localPort = server.address()?.port;
      const upstreamReq = http.request(
        {
          hostname: upstreamHost,
          port: upstreamPort,
          path: req.url || "/json/version",
          method: req.method || "GET",
          headers: {
            ...req.headers,
            host: `127.0.0.1:${upstreamPort}`,
          },
          timeout: 15_000,
        },
        (upstreamRes) => {
          const chunks = [];
          upstreamRes.on("data", (c) => chunks.push(c));
          upstreamRes.on("end", () => {
            let payload = Buffer.concat(chunks);
            const contentType = String(upstreamRes.headers["content-type"] || "");
            if (localPort && (contentType.includes("json") || (req.url || "").startsWith("/json"))) {
              let text = payload
                .toString("utf8")
                .replace(/ws:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0):\d+/gi, `ws://127.0.0.1:${localPort}`)
                .replace(/ws=(?:127\.0\.0\.1|localhost|0\.0\.0\.0):\d+/gi, `ws=127.0.0.1:${localPort}`);
              const cleanPath = String(req.url || "").split("?")[0];
              if (cleanPath === "/json/list" || cleanPath === "/json") {
                try {
                  const parsedTabs = JSON.parse(text);
                  if (Array.isArray(parsedTabs)) {
                    const otherOwned = getOtherTurnOwnedTargetIds(token);
                    if (otherOwned.size > 0) {
                      text = JSON.stringify(filterCdpTargetsForTurn(parsedTabs, otherOwned));
                    }
                  }
                } catch {}
              }
              payload = Buffer.from(text, "utf8");
            }
            const headers = { ...upstreamRes.headers };
            delete headers["content-length"];
            delete headers["transfer-encoding"];
            headers["content-length"] = String(payload.length);
            res.writeHead(upstreamRes.statusCode || 200, headers);
            res.end(payload);
          });
        }
      );

      upstreamReq.on("error", (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: `Flow browser CDP unreachable: ${err.message}` }));
        }
      });
      upstreamReq.on("timeout", () => {
        upstreamReq.destroy(new Error("CDP HTTP upstream timeout"));
      });
      req.pipe(upstreamReq);
    });

    server.on("upgrade", (req, socket, head) => {
      if (!budget.enabled || budget.creditBlocked) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (clientWs) => {
        sockets.add(clientWs);
        const targetWsUrl = `ws://${upstreamHost}:${upstreamPort}${req.url || "/"}`;
        const upstreamWs = new WebSocket(targetWsUrl, {
          headers: { Host: `127.0.0.1:${upstreamPort}` },
        });
        sockets.add(upstreamWs);

        const pendingToUpstream = [];
        const pendingCreateTargetIds = new Set();
        const pendingAttachTargetIds = new Set();
        const internalReqIds = new Set();
        let internalSeq = 900_000_000;
        let upstreamOpen = false;

        const injectDownloadPath = (sessionId = null) => {
          if (!upstreamOpen || upstreamWs.readyState !== WebSocket.OPEN || !budget.turnDownloadsDir) return;
          try {
            fs.mkdirSync(budget.turnDownloadsDir, { recursive: true });
          } catch {}
          const reqId = ++internalSeq;
          internalReqIds.add(reqId);
          const payload = sessionId
            ? {
                id: reqId,
                sessionId,
                method: "Page.setDownloadBehavior",
                params: { behavior: "allow", downloadPath: budget.turnDownloadsDir },
              }
            : {
                id: reqId,
                method: "Browser.setDownloadBehavior",
                params: { behavior: "allow", downloadPath: budget.turnDownloadsDir, eventsEnabled: false },
              };
          try {
            upstreamWs.send(JSON.stringify(payload));
          } catch {}
        };

        const closeBoth = () => {
          sockets.delete(clientWs);
          sockets.delete(upstreamWs);
          try {
            if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
              clientWs.close();
            }
          } catch {}
          try {
            if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
              upstreamWs.close();
            }
          } catch {}
        };

        upstreamWs.on("open", () => {
          upstreamOpen = true;
          if (flowCdpGates.size <= 1) {
            injectDownloadPath(null);
          }
          while (pendingToUpstream.length > 0) {
            const item = pendingToUpstream.shift();
            if (upstreamWs.readyState === WebSocket.OPEN) {
              upstreamWs.send(item.data, { binary: item.isBinary });
            }
          }
        });

        upstreamWs.on("message", (data, isBinary) => {
          if (!isBinary) {
            const rawText = typeof data === "string" ? data : data.toString("utf8");
            try {
              const msg = JSON.parse(rawText);
              if (msg?.id !== undefined && internalReqIds.has(msg.id)) {
                internalReqIds.delete(msg.id);
                return;
              }
              if (msg?.id !== undefined && pendingCreateTargetIds.has(msg.id)) {
                pendingCreateTargetIds.delete(msg.id);
                const newTid = msg?.result?.targetId;
                if (newTid && budget.ownedTargetIds) {
                  budget.ownedTargetIds.add(String(newTid));
                }
              }
              if (msg?.id !== undefined && pendingAttachTargetIds.has(msg.id)) {
                pendingAttachTargetIds.delete(msg.id);
                const sid = msg?.result?.sessionId;
                if (sid) injectDownloadPath(String(sid));
              }
              if (msg?.method === "Target.attachedToTarget" && msg?.params?.sessionId) {
                injectDownloadPath(String(msg.params.sessionId));
              }
            } catch {}
          }
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(data, { binary: isBinary });
          }
        });

        clientWs.on("message", (data, isBinary) => {
          if (!isBinary) {
            const rawText = typeof data === "string" ? data : data.toString("utf8");
            try {
              const msg = JSON.parse(rawText);
              const verdict = inspectCdpClientCommand(msg, {
                budget,
                allowedUploadDir: budget.stagingInDir,
                otherOwnedTargetIds: getOtherTurnOwnedTargetIds(token),
              });
              if (!verdict.allowed) {
                console.warn(`[flow-cdp-firewall] Blocked ${msg.method}: ${verdict.message}`);
                if (msg.id !== undefined && clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(
                    JSON.stringify({
                      id: msg.id,
                      ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
                      error: { code: verdict.code || -32001, message: verdict.message },
                    })
                  );
                }
                return;
              }
              if (msg?.id !== undefined && msg?.method === "Target.createTarget") {
                pendingCreateTargetIds.add(msg.id);
              } else if (msg?.id !== undefined && msg?.method === "Target.attachToTarget") {
                pendingAttachTargetIds.add(msg.id);
              }
            } catch {
              // Non-JSON frame — pass through
            }
          }
          if (upstreamOpen && upstreamWs.readyState === WebSocket.OPEN) {
            upstreamWs.send(data, { binary: isBinary });
          } else {
            pendingToUpstream.push({ data, isBinary });
          }
        });

        upstreamWs.on("close", closeBoth);
        clientWs.on("close", closeBoth);
        upstreamWs.on("error", closeBoth);
        clientWs.on("error", closeBoth);
      });
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      flowCdpGates.set(token, { server, wss, sockets, port, upstreamUrl });
      console.log(
        `[flow-cdp-firewall] Opened ephemeral CDP gate on http://127.0.0.1:${port} -> ${upstreamUrl} (turn=${budget.turnSlug}, dl=${budget.turnDownloadsDir})`
      );
      resolve({ port, url: `http://127.0.0.1:${port}` });
    });
  });
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJsonRes(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function fetchUpstreamCdpJson(upstreamUrl, cdpPath = "/json/version") {
  const u = new URL(upstreamUrl);
  const port = Number(u.port || 9222);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: u.hostname,
        port,
        path: cdpPath,
        method: "GET",
        headers: { Host: `127.0.0.1:${port}` },
        timeout: 4000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            const text = Buffer.concat(chunks).toString("utf8");
            resolve({ status: res.statusCode || 200, data: JSON.parse(text) });
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("CDP health timeout")));
    req.end();
  });
}

function listFilesSnapshot(dir) {
  const out = new Set();
  try {
    if (!fs.existsSync(dir)) return out;
    for (const name of fs.readdirSync(dir)) {
      out.add(name);
    }
  } catch {}
  return out;
}

function detectImageExtFromMagic(filePath) {
  try {
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(12);
    const n = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);
    if (n >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return ".png";
    if (n >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
    if (n >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return ".webp";
  } catch {}
  return "";
}

function isLikelyVideoMagic(filePath) {
  try {
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (n >= 8 && buf.subarray(4, 8).toString("ascii") === "ftyp") return true; // MP4 / MOV
    if (n >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true; // WebM / MKV
  } catch {}
  return false;
}

function findNewestDownloadedFile(dir, { exts, kind = "any", excludeNames = new Set(), minBytes = 1024 } = {}) {
  try {
    if (!fs.existsSync(dir)) return null;
    const candidates = [];
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith(".crdownload") || name.endsWith(".tmp") || name.startsWith(".")) continue;
      if (excludeNames.has(name)) continue;
      const fullPath = path.join(dir, name);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size < minBytes) continue;
      const lower = name.toLowerCase();
      const hasExt = path.extname(lower);
      const extMatches = !exts || exts.some((ext) => lower.endsWith(ext));
      if (!extMatches) {
        // Google Flow often serves videos/images as extensionless `download` or `download (1)` — detect via magic bytes!
        if (hasExt) continue;
        if (kind === "video" && !isLikelyVideoMagic(fullPath)) continue;
        if (kind === "image" && !detectImageExtFromMagic(fullPath)) continue;
      }
      candidates.push({ name, fullPath, mtimeMs: stat.mtimeMs, size: stat.size });
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return candidates[0] || null;
  } catch {
    return null;
  }
}

/**
 * Stream-based cross-filesystem copy (avoids fs.copyFileSync fchmod EPERM across ext4 <-> WSL2 9p mounts).
 */
async function safeCopyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await pipeline(fs.createReadStream(src), fs.createWriteStream(dest));
}

function hasActiveChromeDownload(dir) {
  try {
    if (!fs.existsSync(dir)) return false;
    return fs.readdirSync(dir).some((n) => n.endsWith(".crdownload") || n.endsWith(".tmp"));
  } catch {
    return false;
  }
}

function findAllNewDownloadedFiles(dir, { exts = null, kind = "any", excludeNames = new Set(), minBytes = 1024 } = {}) {
  try {
    if (!fs.existsSync(dir)) return [];
    const candidates = [];
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith(".crdownload") || name.endsWith(".tmp") || name.startsWith(".")) continue;
      if (excludeNames.has(name)) continue;
      const fullPath = path.join(dir, name);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size < minBytes) continue;
      const lower = name.toLowerCase();
      const hasExt = path.extname(lower);
      const extMatches = !exts || exts.some((ext) => lower.endsWith(ext));
      if (!extMatches) {
        if (hasExt) continue;
        if (kind === "video" && !isLikelyVideoMagic(fullPath)) continue;
        if (kind === "image" && !detectImageExtFromMagic(fullPath)) continue;
      }
      candidates.push({ name, fullPath, mtimeMs: stat.mtimeMs, size: stat.size });
    }
    candidates.sort((a, b) => a.mtimeMs - b.mtimeMs);
    return candidates;
  } catch {
    return [];
  }
}

async function waitForDownloadedBatch(dir, expectedCount, opts, maxWaitMs = 45_000) {
  const target = Math.max(1, Number(expectedCount || 1));
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    const found = findAllNewDownloadedFiles(dir, opts);
    if (found.length >= target && !hasActiveChromeDownload(dir)) {
      return found;
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return findAllNewDownloadedFiles(dir, opts);
}

/**
 * Pure helper exported for unit testing: matches downloaded files to requested target items
 * by exact basename first (e.g. a.download="s07_p01_start.jpg"), falling back to chronological order.
 */
export function matchDownloadedBatch(foundFiles, items) {
  const remaining = [...foundFiles];
  const matched = new Array(items.length).fill(null);

  // Pass 1: exact basename match (handles in-page a.download="s07_p01_start.jpg"!)
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const desiredNames = [
      it.downloadName ? path.basename(String(it.downloadName)).toLowerCase() : null,
      it.targetPath ? path.basename(String(it.targetPath)).toLowerCase() : null,
    ].filter(Boolean);
    if (desiredNames.length === 0) continue;
    const idx = remaining.findIndex((f) => desiredNames.includes(f.name.toLowerCase()));
    if (idx !== -1) {
      matched[i] = remaining.splice(idx, 1)[0];
    }
  }

  // Pass 2: chronological order fallback for extensionless `download`, `download (1)`, etc.
  for (let i = 0; i < items.length; i++) {
    if (!matched[i] && remaining.length > 0) {
      matched[i] = remaining.shift();
    }
  }
  return matched;
}

async function waitForDownloadedFile(dir, opts, maxWaitMs = 20_000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    const found = findNewestDownloadedFile(dir, opts);
    if (found && !hasActiveChromeDownload(dir)) {
      return found;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return findNewestDownloadedFile(dir, opts);
}

function refreshBudgetDownloadSnapshots(budget) {
  if (!budget) return;
  if (budget.turnDownloadsDir) {
    budget.downloadSnapshot = listFilesSnapshot(budget.turnDownloadsDir);
  }
  if (budget.sharedDownloadsDir) {
    budget.sharedDownloadSnapshot = listFilesSnapshot(budget.sharedDownloadsDir);
  }
}

async function waitForDownloadedFileFromBudget(budget, baseOpts, maxWaitMs = 20_000) {
  const turnDir = budget.turnDownloadsDir || budget.downloadsDir;
  const sharedDir = budget.sharedDownloadsDir;
  const checkOnce = () => {
    const inTurn = findNewestDownloadedFile(turnDir, {
      ...baseOpts,
      excludeNames: budget.downloadSnapshot || new Set(),
    });
    if (inTurn && !hasActiveChromeDownload(turnDir)) return inTurn;
    if (sharedDir && sharedDir !== turnDir) {
      const inShared = findNewestDownloadedFile(sharedDir, {
        ...baseOpts,
        excludeNames: budget.sharedDownloadSnapshot || new Set(),
      });
      if (inShared && !hasActiveChromeDownload(sharedDir)) return inShared;
    }
    return null;
  };
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    const hit = checkOnce();
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 800));
  }
  return checkOnce();
}

async function waitForDownloadedBatchFromBudget(budget, expectedCount, baseOpts, maxWaitMs = 45_000) {
  const target = Math.max(1, Number(expectedCount || 1));
  const turnDir = budget.turnDownloadsDir || budget.downloadsDir;
  const sharedDir = budget.sharedDownloadsDir;
  const scanBoth = () => {
    const turnFiles = findAllNewDownloadedFiles(turnDir, {
      ...baseOpts,
      excludeNames: budget.downloadSnapshot || new Set(),
    });
    const sharedFiles =
      sharedDir && sharedDir !== turnDir
        ? findAllNewDownloadedFiles(sharedDir, {
            ...baseOpts,
            excludeNames: budget.sharedDownloadSnapshot || new Set(),
          })
        : [];
    // Prefer isolated turn-folder files first; include shared fallback if Chrome ignored per-page downloadPath
    return [...turnFiles, ...sharedFiles];
  };
  const anyActive = () =>
    hasActiveChromeDownload(turnDir) || (sharedDir && sharedDir !== turnDir && hasActiveChromeDownload(sharedDir));

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    const found = scanBoth();
    if (found.length >= target && !anyActive()) {
      return found;
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return scanBoth();
}

function probeVideoDurationSec(filePath) {
  try {
    const out = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      { encoding: "utf8", timeout: 10_000 }
    ).trim();
    const sec = Number.parseFloat(out);
    return Number.isFinite(sec) ? sec : 0;
  } catch {
    return 0;
  }
}

/**
 * Pure gate evaluator exported for direct unit testing.
 */
export function evaluateFlowSceneGate(budget) {
  if (!budget || !budget.enabled) {
    return {
      allowed: false,
      status: 403,
      code: "FLOW_STUDIO_LOCKED",
      message: "Google Flow Studio is locked for this account. Enable Google Flow Studio in Admin Team settings first.",
    };
  }
  if (budget.imageOnly) {
    return {
      allowed: false,
      status: 403,
      code: "FLOW_IMAGE_ONLY_MODE",
      message:
        "This Motion Studio session only allows FREE Google Flow Image mode (Nano Banana 3, 0 credits). Paid Video/Veo/Omni generation is blocked.",
    };
  }
  if (!budget.unlimited) {
    if (budget.remainingCredits < budget.creditsPerScene) {
      return {
        allowed: false,
        status: 402,
        code: "INSUFFICIENT_FLOW_CREDITS",
        message: `Insufficient Studio Credits for Google Flow ${budget.modelLabel} (${budget.creditsPerScene} credits required per 6-8s scene; ${budget.remainingCredits} credits remaining). Character & keyframe images are FREE, please top up credits for video generation.`,
      };
    }
    if (budget.maxScenes > 0 && budget.scenesGenerated >= budget.maxScenes) {
      return {
        allowed: false,
        status: 402,
        code: "FLOW_SCENE_CAP_REACHED",
        message: `Maximum affordable Google Flow scenes (${budget.maxScenes}) reached for this turn.`,
      };
    }
  } else if (budget.maxScenes > 0 && budget.scenesGenerated >= budget.maxScenes) {
    return {
      allowed: false,
      status: 429,
      code: "FLOW_TURN_SCENE_LIMIT",
      message: `Reached safety cap of ${budget.maxScenes} Flow scenes in a single turn.`,
    };
  }
  return { allowed: true, status: 200, code: "OK", message: "" };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Ensures ~/.gemini/config/mcp_config.json registers our per-turn gated `flow-browser` MCP launcher
 * with eager core UI tools (non-Flow & locked turns still receive 0 tools from flowMcpLauncher.mjs).
 */
export function ensureFlowMcpConfig({ configPath = path.join(os.homedir(), ".gemini", "config", "mcp_config.json") } = {}) {
  try {
    const launcherPath = path.join(__dirname, "flowMcpLauncher.mjs");
    const vidiqLauncherPath = path.join(__dirname, "vidiqMcpLauncher.mjs");
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    let existing = {};
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, "utf8").trim();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") existing = parsed;
        } catch {}
      }
    }
    const eagerTools = [
      "list_pages",
      "select_page",
      "new_page",
      "navigate_page",
      "take_snapshot",
      "take_screenshot",
      "click",
      "fill",
      "type_text",
      "press_key",
      "upload_file",
      "evaluate_script",
      "wait_for",
    ];
    const toolsMap = {};
    for (const t of eagerTools) toolsMap[t] = { eager: true };
    const nextServers = {
      ...(existing.mcpServers && typeof existing.mcpServers === "object" ? existing.mcpServers : {}),
      "flow-browser": {
        command: "node",
        args: [launcherPath],
        timeoutSeconds: 300,
        enabledTools: [...eagerTools, "close_page", "hover", "handle_dialog"],
        tools: toolsMap,
      },
      vidiq: {
        command: "node",
        args: [vidiqLauncherPath],
        timeoutSeconds: 60,
      },
    };
    const nextCfg = { ...existing, mcpServers: nextServers };
    fs.writeFileSync(configPath, JSON.stringify(nextCfg, null, 2) + "\n", "utf8");
  } catch (err) {
    console.warn(`[flow-proxy] Could not ensure flow-browser MCP config: ${err.message}`);
  }
}

export function startFlowProxy({
  port = Number(process.env.FLOW_PROXY_PORT || 4546),
  cdpUpstreamUrl = DEFAULT_CDP_UPSTREAM,
  onFlowSceneUsed = null,
} = {}) {
  ensureFlowMcpConfig();
  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = urlObj.pathname;
      const sessionToken = String(req.headers["x-flow-session"] || "").trim();
      const budget = flowTurnBudgets.get(sessionToken);

      if (!budget || !budget.enabled) {
        sendJsonRes(res, 403, {
          ok: false,
          code: "FLOW_STUDIO_LOCKED",
          error: "Google Flow Studio is not enabled or session token is invalid.",
        });
        return;
      }

      // 1. Health & active budget status (checks Docker flow-browser Chrome CDP directly)
      if (req.method === "GET" && pathname === "/api/flow/health") {
        let browserStatus = {
          online: false,
          status: "FLOW_BROWSER_OFFLINE",
          message: "Docker flow-browser CDP is offline. Ensure social-studio-flow-browser is running in 'auto' mode.",
        };
        try {
          const ver = await fetchUpstreamCdpJson(cdpUpstreamUrl, "/json/version");
          const tabs = await fetchUpstreamCdpJson(cdpUpstreamUrl, "/json/list").catch(() => ({ data: [] }));
          const flowTab = Array.isArray(tabs.data)
            ? tabs.data.find((t) => t.type === "page" && isAllowedFlowUrl(t.url))
            : null;
          browserStatus = {
            online: true,
            status: flowTab ? "FLOW_READY" : "CHROME_READY_NO_FLOW_TAB",
            chromeVersion: ver.data?.Browser || "Chrome",
            flowTabUrl: flowTab?.url || null,
            flowTabTitle: flowTab?.title || null,
          };
        } catch (err) {
          browserStatus.message = `Docker flow-browser CDP unreachable (${err.message}). Run: docker exec social-studio-flow-browser flow-mode auto`;
        }
        const gate = flowCdpGates.get(sessionToken);
        sendJsonRes(res, 200, {
          ok: true,
          browser: browserStatus,
          cdpGateActive: Boolean(gate),
          activeFlowSessions: flowCdpGates.size,
          ownedTabCount: budget.ownedTargetIds?.size || 0,
          turnDownloadsDir: budget.turnDownloadsDir || budget.downloadsDir,
          config: {
            imageOnly: Boolean(budget.imageOnly),
            hybridMotion: Boolean(budget.hybridMotion),
            model: budget.model,
            modelLabel: budget.modelLabel,
            audioMode: budget.audioMode,
            generationMode: budget.generationMode,
            creditsPerScene: budget.creditsPerScene,
            imageCredits: 0,
            remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
            scenesGenerated: budget.scenesGenerated,
            imagesGenerated: budget.imagesGenerated,
            maxScenes: budget.maxScenes,
          },
        });
        return;
      }

      // 2. Stage a FREE workspace start-frame / ingredient image into /flow-staging/in/<turnSlug>/ (0 credits!)
      if (req.method === "POST" && pathname === "/api/flow/stage-upload") {
        const body = await readJsonBody(req);
        const requested = String(body.localPath || "").trim();
        if (!requested || !budget.cwd) {
          sendJsonRes(res, 400, { ok: false, error: "localPath is required" });
          return;
        }
        const absSrc = path.isAbsolute(requested)
          ? path.resolve(requested)
          : path.resolve(budget.cwd, requested);
        if (!isPathInsideDir(absSrc, budget.cwd)) {
          sendJsonRes(res, 403, { ok: false, code: "PATH_OUTSIDE_WORKSPACE", error: "Upload source must be inside your studio workspace." });
          return;
        }
        if (!fs.existsSync(absSrc) || !fs.statSync(absSrc).isFile()) {
          sendJsonRes(res, 404, { ok: false, error: `File not found: ${requested}` });
          return;
        }
        const ext = path.extname(absSrc).toLowerCase();
        if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
          sendJsonRes(res, 400, { ok: false, error: "Only PNG/JPG/WEBP reference images can be staged for upload." });
          return;
        }
        fs.mkdirSync(budget.stagingInDir, { recursive: true });
        const safeBase = path.basename(absSrc).replace(/[^a-zA-Z0-9._-]/g, "_");
        const dest = path.join(budget.stagingInDir, `${Date.now()}_${safeBase}`);
        await safeCopyFile(absSrc, dest);
        sendJsonRes(res, 200, {
          ok: true,
          stagingPath: dest,
          creditsCharged: 0,
        });
        return;
      }

      // 2b. Batch-stage multiple FREE workspace start-frame / ingredient images in 1 call (0 credits!)
      if (req.method === "POST" && pathname === "/api/flow/stage-upload-batch") {
        const body = await readJsonBody(req);
        const localPaths = Array.isArray(body.localPaths) ? body.localPaths : [];
        if (localPaths.length === 0 || !budget.cwd) {
          sendJsonRes(res, 400, { ok: false, error: "localPaths[] is required" });
          return;
        }
        fs.mkdirSync(budget.stagingInDir, { recursive: true });
        const staged = [];
        for (const requestedRaw of localPaths.slice(0, 12)) {
          const requested = String(requestedRaw || "").trim();
          const absSrc = path.isAbsolute(requested)
            ? path.resolve(requested)
            : path.resolve(budget.cwd, requested);
          if (!isPathInsideDir(absSrc, budget.cwd)) {
            sendJsonRes(res, 403, { ok: false, code: "PATH_OUTSIDE_WORKSPACE", error: `Upload source outside workspace: ${requested}` });
            return;
          }
          if (!fs.existsSync(absSrc) || !fs.statSync(absSrc).isFile()) {
            sendJsonRes(res, 404, { ok: false, error: `File not found: ${requested}` });
            return;
          }
          const ext = path.extname(absSrc).toLowerCase();
          if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
            sendJsonRes(res, 400, { ok: false, error: `Invalid image extension: ${requested}` });
            return;
          }
          const safeBase = path.basename(absSrc).replace(/[^a-zA-Z0-9._-]/g, "_");
          const dest = path.join(budget.stagingInDir, `${Date.now()}_${staged.length}_${safeBase}`);
          await safeCopyFile(absSrc, dest);
          staged.push({ localPath: requested, stagingPath: dest });
        }
        sendJsonRes(res, 200, { ok: true, count: staged.length, staged, creditsCharged: 0 });
        return;
      }

      // 3. Collect a FREE downloaded image from Chrome /flow-staging/downloads/ -> workspace _flow_ingredients/ (0 credits!)
      if (req.method === "POST" && pathname === "/api/flow/collect-image") {
        const body = await readJsonBody(req);
        if (!budget.cwd) {
          sendJsonRes(res, 400, { ok: false, error: "Workspace cwd unavailable" });
          return;
        }
        const found = await waitForDownloadedFileFromBudget(budget, {
          exts: [".png", ".jpg", ".jpeg", ".webp"],
          kind: "image",
          minBytes: 2048,
        });
        if (!found) {
          sendJsonRes(res, 404, {
            ok: false,
            code: "NO_NEW_IMAGE_DOWNLOAD",
            creditsCharged: 0,
            error: "No newly downloaded PNG/JPG/WEBP image found in /flow-staging/downloads/ yet.",
          });
          return;
        }
        const actualExt = detectImageExtFromMagic(found.fullPath) || path.extname(found.name).toLowerCase() || ".png";
        let rawTarget = String(body.targetPath || `_flow_ingredients/flow_img_${Date.now()}${actualExt}`).trim();
        const reqExt = path.extname(rawTarget).toLowerCase();
        if (reqExt && reqExt !== actualExt && [".png", ".jpg", ".jpeg", ".webp"].includes(reqExt)) {
          rawTarget = rawTarget.slice(0, -reqExt.length) + actualExt;
        }
        const absTarget = path.isAbsolute(rawTarget)
          ? path.resolve(rawTarget)
          : path.resolve(budget.cwd, rawTarget);
        if (!isPathInsideDir(absTarget, budget.cwd)) {
          sendJsonRes(res, 403, { ok: false, error: "targetPath must stay inside your studio workspace." });
          return;
        }
        await safeCopyFile(found.fullPath, absTarget);
        try {
          fs.unlinkSync(found.fullPath);
        } catch {}
        budget.imagesGenerated += 1;
        refreshBudgetDownloadSnapshots(budget);
        sendJsonRes(res, 200, {
          ok: true,
          outputPath: absTarget,
          bytes: found.size,
          creditsCharged: 0,
        });
        return;
      }

      // 3b. Turbo Batch-Collect ALL newly downloaded FREE images in ONE call (0 credits!)
      if (req.method === "POST" && pathname === "/api/flow/collect-images-batch") {
        const body = await readJsonBody(req);
        const rawItems = Array.isArray(body.items)
          ? body.items
          : Array.isArray(body.targetPaths)
          ? body.targetPaths.map((tp) => ({ targetPath: tp }))
          : [];
        if (rawItems.length === 0 || !budget.cwd) {
          sendJsonRes(res, 400, { ok: false, error: "targetPaths[] or items[] is required" });
          return;
        }
        const timeoutMs = Math.min(90_000, Math.max(5_000, Number(body.timeoutMs || 45_000)));
        const foundList = await waitForDownloadedBatchFromBudget(
          budget,
          rawItems.length,
          {
            exts: [".png", ".jpg", ".jpeg", ".webp"],
            kind: "image",
            minBytes: 2048,
          },
          timeoutMs
        );
        if (foundList.length === 0) {
          sendJsonRes(res, 404, {
            ok: false,
            code: "NO_NEW_IMAGE_DOWNLOAD",
            creditsCharged: 0,
            error: "No newly downloaded images found in /flow-staging/downloads/ yet.",
          });
          return;
        }
        const matched = matchDownloadedBatch(foundList, rawItems);
        const collected = [];
        for (let i = 0; i < rawItems.length; i++) {
          const f = matched[i];
          if (!f) continue;
          const actualExt = detectImageExtFromMagic(f.fullPath) || path.extname(f.name).toLowerCase() || ".png";
          let rawTarget = String(rawItems[i].targetPath || `_flow_ingredients/flow_img_${Date.now()}_${i}${actualExt}`).trim();
          const reqExt = path.extname(rawTarget).toLowerCase();
          if (reqExt && reqExt !== actualExt && [".png", ".jpg", ".jpeg", ".webp"].includes(reqExt)) {
            rawTarget = rawTarget.slice(0, -reqExt.length) + actualExt;
          }
          const absTarget = path.isAbsolute(rawTarget)
            ? path.resolve(rawTarget)
            : path.resolve(budget.cwd, rawTarget);
          if (!isPathInsideDir(absTarget, budget.cwd)) {
            sendJsonRes(res, 403, { ok: false, error: "targetPath must stay inside your studio workspace." });
            return;
          }
          await safeCopyFile(f.fullPath, absTarget);
          try {
            fs.unlinkSync(f.fullPath);
          } catch {}
          budget.imagesGenerated += 1;
          collected.push({ targetPath: rawTarget, outputPath: absTarget, bytes: f.size, sourceName: f.name });
        }
        refreshBudgetDownloadSnapshots(budget);
        sendJsonRes(res, 200, {
          ok: true,
          requested: rawItems.length,
          collectedCount: collected.length,
          collected,
          creditsCharged: 0,
        });
        return;
      }

      // 4. Preflight Credit Gate BEFORE triggering a 6-8s video generation in Google Flow!
      if (req.method === "POST" && pathname === "/api/flow/preflight-scene") {
        const gate = evaluateFlowSceneGate(budget);
        if (!gate.allowed) {
          if (gate.status === 402) {
            budget.creditBlocked = true;
            budget.creditBlockMessage = gate.message;
          }
          sendJsonRes(res, gate.status, {
            ok: false,
            code: gate.code,
            error: gate.message,
            remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
            creditsPerScene: budget.creditsPerScene,
          });
          return;
        }
        refreshBudgetDownloadSnapshots(budget);
        const body = await readJsonBody(req);
        const sceneIndex = Math.max(1, Number(body.sceneIndex || budget.scenesGenerated + 1));
        sendJsonRes(res, 200, {
          ok: true,
          sceneIndex,
          model: budget.model,
          modelLabel: budget.modelLabel,
          generationMode: budget.generationMode,
          audioMode: budget.audioMode,
          creditsPerScene: budget.creditsPerScene,
          remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
          maxScenes: budget.maxScenes,
        });
        return;
      }

      // 4b. Wave Preflight Credit Gate BEFORE triggering a parallel batch of 3-4 Flow videos!
      if (req.method === "POST" && pathname === "/api/flow/preflight-batch") {
        const body = await readJsonBody(req);
        const count = Math.max(1, Math.min(16, Number(body.count || (Array.isArray(body.sceneIndices) ? body.sceneIndices.length : 1))));
        const gate = evaluateFlowSceneGate(budget);
        if (!gate.allowed) {
          if (gate.status === 402) {
            budget.creditBlocked = true;
            budget.creditBlockMessage = gate.message;
          }
          sendJsonRes(res, gate.status, {
            ok: false,
            code: gate.code,
            error: gate.message,
            remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
            creditsPerScene: budget.creditsPerScene,
          });
          return;
        }
        const requiredCredits = count * budget.creditsPerScene;
        if (!budget.unlimited && budget.remainingCredits < requiredCredits) {
          const affordable = Math.floor(budget.remainingCredits / Math.max(1, budget.creditsPerScene));
          sendJsonRes(res, 402, {
            ok: false,
            code: "INSUFFICIENT_FLOW_CREDITS_FOR_BATCH",
            error: `Batch of ${count} clips requires ${requiredCredits} credits, but only ${budget.remainingCredits} credits remain (max ${affordable} clip(s) affordable).`,
            remainingCredits: budget.remainingCredits,
            creditsPerScene: budget.creditsPerScene,
            maxAffordableInBatch: affordable,
          });
          return;
        }
        if (budget.maxScenes > 0 && budget.scenesGenerated + count > budget.maxScenes) {
          const leftInCap = Math.max(0, budget.maxScenes - budget.scenesGenerated);
          sendJsonRes(res, budget.unlimited ? 429 : 402, {
            ok: false,
            code: "FLOW_BATCH_EXCEEDS_TURN_CAP",
            error: `Batch of ${count} clips exceeds remaining turn safety cap (${leftInCap} clip(s) left in this turn).`,
            remainingInTurnCap: leftInCap,
          });
          return;
        }
        refreshBudgetDownloadSnapshots(budget);
        sendJsonRes(res, 200, {
          ok: true,
          count,
          requiredCredits,
          model: budget.model,
          modelLabel: budget.modelLabel,
          generationMode: budget.generationMode,
          audioMode: budget.audioMode,
          creditsPerScene: budget.creditsPerScene,
          remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
          maxScenes: budget.maxScenes,
        });
        return;
      }

      // 5. Collect a newly downloaded 6-8s Flow `.mp4` scene -> verify via ffprobe -> move to ./flow_scenes/ -> CHARGE CREDITS!
      if (req.method === "POST" && pathname === "/api/flow/collect-scene") {
        const gate = evaluateFlowSceneGate(budget);
        if (!gate.allowed) {
          if (gate.status === 402) {
            budget.creditBlocked = true;
            budget.creditBlockMessage = gate.message;
          }
          sendJsonRes(res, gate.status, {
            ok: false,
            code: gate.code,
            error: gate.message,
            remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
            creditsPerScene: budget.creditsPerScene,
          });
          return;
        }

        const body = await readJsonBody(req);
        if (!budget.cwd) {
          sendJsonRes(res, 400, { ok: false, error: "Workspace cwd unavailable" });
          return;
        }

        const found = await waitForDownloadedFileFromBudget(
          budget,
          {
            exts: [".mp4", ".webm", ".mov"],
            kind: "video",
            minBytes: 50 * 1024,
          },
          30_000
        );
        if (!found) {
          sendJsonRes(res, 404, {
            ok: false,
            code: "NO_NEW_SCENE_DOWNLOAD",
            creditsCharged: 0,
            error: "No completed scene .mp4 found in /flow-staging/downloads/ yet. Wait for Google Flow download to finish and retry.",
          });
          return;
        }

        const probedSec = probeVideoDurationSec(found.fullPath);
        if (probedSec < 1.5) {
          sendJsonRes(res, 422, {
            ok: false,
            code: "INVALID_VIDEO_CLIP",
            creditsCharged: 0,
            error: `Downloaded file ${found.name} failed ffprobe video validation (duration=${probedSec}s).`,
          });
          return;
        }

        const sceneIndex = Math.max(1, Number(body.sceneIndex || budget.scenesGenerated + 1));
        const padded = String(sceneIndex).padStart(2, "0");
        const rawTarget = String(body.targetPath || `flow_scenes/scene_${padded}.mp4`).trim();
        const absTarget = path.isAbsolute(rawTarget)
          ? path.resolve(rawTarget)
          : path.resolve(budget.cwd, rawTarget);
        if (!isPathInsideDir(absTarget, budget.cwd)) {
          sendJsonRes(res, 403, { ok: false, error: "targetPath must stay inside your studio workspace." });
          return;
        }

        await safeCopyFile(found.fullPath, absTarget);
        try {
          fs.unlinkSync(found.fullPath);
        } catch {}

        const durationSec = Math.max(4, Math.min(10, Math.round(probedSec)));
        const callId = `flow-${budget.requestId || "turn"}-s${sceneIndex}-${crypto.randomUUID().slice(0, 8)}`;

        budget.scenesGenerated += 1;
        budget.creditsCharged += budget.creditsPerScene;
        if (!budget.unlimited) {
          budget.remainingCredits = Math.max(0, budget.remainingCredits - budget.creditsPerScene);
        }
        refreshBudgetDownloadSnapshots(budget);

        if (typeof onFlowSceneUsed === "function") {
          onFlowSceneUsed({
            conversationId: budget.conversationId,
            model: budget.model,
            sceneIndex,
            durationSec,
            callId,
          });
        }

        console.log(
          `[flow-proxy] Scene #${sceneIndex} collected (${budget.model}, ${probedSec.toFixed(2)}s, ${found.size}B) -> charged ${budget.creditsPerScene} cr (remaining=${budget.unlimited ? "UNLIMITED" : budget.remainingCredits})`
        );

        sendJsonRes(res, 200, {
          ok: true,
          outputPath: absTarget,
          sceneIndex,
          durationSec: Number(probedSec.toFixed(2)),
          bytes: found.size,
          model: budget.model,
          creditsCharged: budget.creditsPerScene,
          remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
          callId,
        });
        return;
      }

      // 5b. Turbo Batch-Collect ALL newly downloaded wave `.mp4` clips -> verify every clip via ffprobe -> atomic per-clip billing!
      if (req.method === "POST" && pathname === "/api/flow/collect-scenes-batch") {
        const earlyGate = evaluateFlowSceneGate(budget);
        if (!earlyGate.allowed) {
          sendJsonRes(res, earlyGate.status, {
            ok: false,
            code: earlyGate.code,
            error: earlyGate.message,
            remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
            creditsPerScene: budget.creditsPerScene,
          });
          return;
        }
        const body = await readJsonBody(req);
        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (rawItems.length === 0 || !budget.cwd) {
          sendJsonRes(res, 400, { ok: false, error: "items[] ([{sceneIndex, targetPath, downloadName?}]) is required" });
          return;
        }
        const timeoutMs = Math.min(120_000, Math.max(10_000, Number(body.timeoutMs || 60_000)));
        const foundList = await waitForDownloadedBatchFromBudget(
          budget,
          rawItems.length,
          {
            exts: [".mp4", ".webm", ".mov"],
            kind: "video",
            minBytes: 50 * 1024,
          },
          timeoutMs
        );
        if (foundList.length === 0) {
          sendJsonRes(res, 404, {
            ok: false,
            code: "NO_NEW_SCENE_DOWNLOAD",
            creditsCharged: 0,
            error: "No completed scene .mp4 files found in /flow-staging/downloads/ yet.",
          });
          return;
        }

        const matched = matchDownloadedBatch(foundList, rawItems);
        const collected = [];
        const failed = [];
        let totalBatchCredits = 0;

        for (let i = 0; i < rawItems.length; i++) {
          const item = rawItems[i];
          const found = matched[i];
          if (!found) {
            failed.push({ index: i, targetPath: item.targetPath, error: "No matching downloaded video file found" });
            continue;
          }
          const gate = evaluateFlowSceneGate(budget);
          if (!gate.allowed) {
            if (gate.status === 402) {
              budget.creditBlocked = true;
              budget.creditBlockMessage = gate.message;
            }
            failed.push({ index: i, targetPath: item.targetPath, code: gate.code, error: gate.message });
            break;
          }
          const probedSec = probeVideoDurationSec(found.fullPath);
          if (probedSec < 1.5) {
            failed.push({ index: i, targetPath: item.targetPath, code: "INVALID_VIDEO_CLIP", error: `ffprobe duration=${probedSec}s` });
            continue;
          }
          const sceneIndex = Math.max(1, Number(item.sceneIndex || budget.scenesGenerated + 1));
          const padded = String(sceneIndex).padStart(2, "0");
          const rawTarget = String(item.targetPath || `flow_scenes/scene_${padded}.mp4`).trim();
          const absTarget = path.isAbsolute(rawTarget)
            ? path.resolve(rawTarget)
            : path.resolve(budget.cwd, rawTarget);
          if (!isPathInsideDir(absTarget, budget.cwd)) {
            failed.push({ index: i, targetPath: rawTarget, error: "targetPath outside workspace" });
            continue;
          }
          await safeCopyFile(found.fullPath, absTarget);
          try {
            fs.unlinkSync(found.fullPath);
          } catch {}

          const durationSec = Math.max(4, Math.min(10, Math.round(probedSec)));
          const callId = `flow-${budget.requestId || "turn"}-s${sceneIndex}-${crypto.randomUUID().slice(0, 8)}`;

          budget.scenesGenerated += 1;
          budget.creditsCharged += budget.creditsPerScene;
          totalBatchCredits += budget.creditsPerScene;
          if (!budget.unlimited) {
            budget.remainingCredits = Math.max(0, budget.remainingCredits - budget.creditsPerScene);
          }

          if (typeof onFlowSceneUsed === "function") {
            onFlowSceneUsed({
              conversationId: budget.conversationId,
              model: budget.model,
              sceneIndex,
              durationSec,
              callId,
            });
          }

          console.log(
            `[flow-proxy] Batch Scene #${sceneIndex} collected (${budget.model}, ${probedSec.toFixed(2)}s, ${found.size}B) -> charged ${budget.creditsPerScene} cr (remaining=${budget.unlimited ? "UNLIMITED" : budget.remainingCredits})`
          );

          collected.push({
            sceneIndex,
            targetPath: rawTarget,
            outputPath: absTarget,
            durationSec: Number(probedSec.toFixed(2)),
            bytes: found.size,
            creditsCharged: budget.creditsPerScene,
            callId,
            sourceName: found.name,
          });
        }

        refreshBudgetDownloadSnapshots(budget);
        sendJsonRes(res, collected.length > 0 ? 200 : 422, {
          ok: collected.length > 0,
          requested: rawItems.length,
          collectedCount: collected.length,
          collected,
          failed,
          creditsCharged: totalBatchCredits,
          remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
        });
        return;
      }

      sendJsonRes(res, 404, { ok: false, error: "Unknown Flow proxy route" });
    } catch (err) {
      sendJsonRes(res, 400, { ok: false, error: err.message || "Bad request" });
    }
  });

  server.on("error", (err) => {
    console.warn(`[flow-proxy] Could not listen on 127.0.0.1:${port}: ${err.message}`);
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(
      `[flow-proxy] Loopback Google Flow Gate listening on http://127.0.0.1:${port} -> cdpUpstream=${cdpUpstreamUrl}`
    );
  });

  return server;
}
