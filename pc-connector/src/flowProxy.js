import crypto from "node:crypto";
import http from "node:http";

/**
 * Hard Gate #3 — Loopback Google Flow Studio Proxy (127.0.0.1:4546).
 *
 * Security & Billing Invariants:
 *   1. Child `agy` processes NEVER receive FLOW_BRIDGE_SECRET — every Google Flow call MUST pass here.
 *   2. Requires a server-authorized per-turn cryptographic token (`X-Flow-Session`) issued ONLY when
 *      `user.flowStudioEnabled === true` on the backend.
 *   3. Character & Start-Frame Images (`/api/flow/generate-image`) are ALWAYS 0 credits (FREE).
 *   4. Video scenes (`/api/flow/generate-scene`) enforce locked model (`VEO_3_1_LITE`, `OMNI_1_1`,
 *      `OMNI_1_2`), remaining Studio Credit balance (`>= creditsPerScene`), and `maxScenes` BEFORE
 *      calling the Windows Flow Bridge (`FLOW_BRIDGE_URL`).
 *   5. Only upon verified scene `.mp4` completion, emits `onFlowSceneUsed` with an idempotent `callId`
 *      so Spring Boot atomically deducts the exact server-side model credit cost.
 */

const flowTurnBudgets = new Map();

export function registerFlowTurnBudget(
  token,
  {
    enabled = false,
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
  } = {}
) {
  if (!token) return;
  flowTurnBudgets.set(token, {
    enabled: Boolean(enabled),
    model: String(model || "VEO_3_1_LITE").toUpperCase(),
    modelLabel: String(modelLabel || "Veo 3.1-Lite"),
    audioMode: String(audioMode || "ELEVENLABS_VO").toUpperCase(),
    generationMode: String(generationMode || "IMAGE_TO_VIDEO").toUpperCase(),
    creditsPerScene: Math.max(50, Number(creditsPerScene) || 500),
    remainingCredits: Math.max(0, Number(remainingCredits) || 0),
    unlimited: Boolean(unlimited),
    maxScenes: Math.max(0, Number(maxScenes) || 0),
    scenesGenerated: 0,
    imagesGenerated: 0,
    creditsCharged: 0,
    creditBlocked: false,
    creditBlockMessage: "",
    conversationId: String(conversationId || ""),
    requestId: String(requestId || ""),
    createdAt: Date.now(),
  });
}

export function clearFlowTurnBudget(token) {
  if (!token) return;
  flowTurnBudgets.delete(token);
}

export function getFlowTurnStatus(token) {
  if (!token) return null;
  return flowTurnBudgets.get(token) || null;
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

export function startFlowProxy({
  port = Number(process.env.FLOW_PROXY_PORT || 4546),
  bridgeUrl = (process.env.FLOW_BRIDGE_URL || "http://host.docker.internal:4646").replace(/\/+$/, ""),
  bridgeSecret = (process.env.FLOW_BRIDGE_SECRET || "").trim(),
  onFlowSceneUsed = null,
} = {}) {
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

      // 1. Health & active budget status
      if (req.method === "GET" && pathname === "/api/flow/health") {
        let bridgeHealth = { online: false, status: "BRIDGE_OFFLINE", message: "Windows Flow Bridge is not running" };
        try {
          const r = await fetch(`${bridgeUrl}/api/flow/health`, {
            headers: bridgeSecret ? { Authorization: `Bearer ${bridgeSecret}` } : {},
            signal: AbortSignal.timeout(5000),
          });
          if (r.ok) {
            bridgeHealth = await r.json();
          } else {
            bridgeHealth = { online: false, status: "BRIDGE_ERROR", httpStatus: r.status };
          }
        } catch (err) {
          bridgeHealth = { online: false, status: "BRIDGE_OFFLINE", message: err.message };
        }
        sendJsonRes(res, 200, {
          ok: true,
          bridge: bridgeHealth,
          config: {
            model: budget.model,
            modelLabel: budget.modelLabel,
            audioMode: budget.audioMode,
            generationMode: budget.generationMode,
            creditsPerScene: budget.creditsPerScene,
            imageCredits: 0,
            remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
            scenesGenerated: budget.scenesGenerated,
            maxScenes: budget.maxScenes,
          },
        });
        return;
      }

      // 2. FREE Character Sheet / Start-Frame Keyframe Image Generation (0 credits!)
      if (req.method === "POST" && pathname === "/api/flow/generate-image") {
        const body = await readJsonBody(req);
        try {
          const r = await fetch(`${bridgeUrl}/api/flow/generate-image`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(bridgeSecret ? { Authorization: `Bearer ${bridgeSecret}` } : {}),
            },
            body: JSON.stringify({
              ...body,
              billable: false,
              imageCredits: 0,
              conversationId: budget.conversationId,
            }),
            signal: AbortSignal.timeout(180_000),
          });
          const data = await r.json().catch(() => ({ ok: false, error: `Bridge HTTP ${r.status}` }));
          if (r.ok && data?.ok) {
            budget.imagesGenerated += 1;
          }
          sendJsonRes(res, r.status, { ...data, creditsCharged: 0 });
        } catch (err) {
          sendJsonRes(res, 503, {
            ok: false,
            code: "BRIDGE_OFFLINE",
            creditsCharged: 0,
            error: `Windows Google Flow Bridge unreachable (${err.message}). Start start_flow_bridge.ps1 on Windows with your signed-in Chrome Flow window.`,
          });
        }
        return;
      }

      // 3. HIGH-CREDIT GATED 6-8s Video Scene Generation (model locked by server!)
      if (req.method === "POST" && pathname === "/api/flow/generate-scene") {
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
        const sceneIndex = Math.max(1, Number(body.sceneIndex || budget.scenesGenerated + 1));
        const durationSec = Math.max(4, Math.min(8, Number(body.durationSec || 8)));
        const callId = `flow-${budget.requestId || "turn"}-s${sceneIndex}-${crypto.randomUUID().slice(0, 8)}`;

        try {
          const r = await fetch(`${bridgeUrl}/api/flow/generate-scene`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(bridgeSecret ? { Authorization: `Bearer ${bridgeSecret}` } : {}),
            },
            body: JSON.stringify({
              ...body,
              // Enforce server-locked model, generation mode, and audio mode (never overridable by child prompt)
              model: budget.model,
              modelLabel: budget.modelLabel,
              generationMode: budget.generationMode,
              audioMode: budget.audioMode,
              sceneIndex,
              durationSec,
              callId,
            }),
            signal: AbortSignal.timeout(420_000),
          });
          const data = await r.json().catch(() => ({ ok: false, error: `Bridge HTTP ${r.status}` }));

          // Deduct credits ONLY when Flow actually generated & downloaded a valid video clip!
          if (r.ok && data?.ok && data?.outputPath) {
            budget.scenesGenerated += 1;
            budget.creditsCharged += budget.creditsPerScene;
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
              `[flow-proxy] Scene #${sceneIndex} complete (${budget.model}, ${durationSec}s) -> charged ${budget.creditsPerScene} cr (remaining=${budget.unlimited ? "UNLIMITED" : budget.remainingCredits})`
            );
            sendJsonRes(res, 200, {
              ...data,
              model: budget.model,
              creditsCharged: budget.creditsPerScene,
              remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
              callId,
            });
            return;
          }

          sendJsonRes(res, r.status >= 400 ? r.status : 502, {
            ...data,
            creditsCharged: 0,
            remainingCredits: budget.unlimited ? "UNLIMITED" : budget.remainingCredits,
          });
        } catch (err) {
          sendJsonRes(res, 503, {
            ok: false,
            code: "BRIDGE_OFFLINE",
            creditsCharged: 0,
            error: `Windows Google Flow Bridge unreachable (${err.message}). Start start_flow_bridge.ps1 on Windows with your signed-in Chrome Flow window.`,
          });
        }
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
    console.log(`[flow-proxy] Loopback Google Flow Gate listening on http://127.0.0.1:${port} -> bridge=${bridgeUrl}`);
  });

  return server;
}
