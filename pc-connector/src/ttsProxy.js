import http from "node:http";

/**
 * Per-turn ElevenLabs TTS budgets keyed by cryptographic turnToken.
 * Enforces BOTH:
 *   1. Prepaid Studio Credit balance (HTTP 402 BEFORE calling ElevenLabs -> zero wasted spend!)
 *   2. Admin-configured maxVideoMinutes duration cap (HTTP 403)
 * And reports exact `character-cost` credit usage with an idempotent `callId`.
 */
const turnBudgets = new Map();

const DURATION_TOLERANCE_SEC = 15; // allows ~3m15s max for a 3-min plan without false blocks
const MAX_BODY_BYTES = 256 * 1024; // 256 KB safety cap against loopback memory abuse
const BUDGET_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours max sweep TTL

function sweepStaleBudgets() {
  const cutoff = Date.now() - BUDGET_TTL_MS;
  for (const [key, b] of turnBudgets.entries()) {
    if (b.createdAt < cutoff) turnBudgets.delete(key);
  }
}

function buildDurationBlockMessage(maxVideoMinutes) {
  return `You can't generate long video. Your account is currently allowed for 0-${maxVideoMinutes} min videos only. Please contact Admin to enable longer videos.`;
}

function buildCreditBlockMessage(remaining, needed) {
  return `Insufficient Studio Credits (remaining: ${Math.max(0, Math.floor(remaining))}, needed: ~${Math.ceil(needed)}). Please top up Studio Credits to generate this video.`;
}

function estimateTextDurationSeconds(text) {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  const chars = clean.length;
  const words = clean.split(/\s+/).filter(Boolean).length;
  return Math.max(words / 2.75, chars / 16.0);
}

function estimateCreditsForPayload(text, modelId) {
  const len = String(text || "").trim().length;
  if (len <= 0) return 0;
  const m = String(modelId || "").toLowerCase();
  if (m.includes("flash") || m.includes("turbo")) {
    return Math.max(1, Math.ceil(len * 0.5));
  }
  return len;
}

function bytesPerSecondForFormat(upstreamPath) {
  try {
    const u = new URL(upstreamPath, "https://api.elevenlabs.io");
    const fmt = (u.searchParams.get("output_format") || "").toLowerCase();
    if (fmt.includes("192")) return 24000;
    if (fmt.includes("128")) return 16000;
    if (fmt.includes("96")) return 12000;
    if (fmt.includes("64")) return 8000;
    if (fmt.includes("32")) return 4000;
    if (fmt === "pcm_44100") return 88200;
    if (fmt === "pcm_24000") return 48000;
    if (fmt === "pcm_22050") return 44100;
    if (fmt === "pcm_16000") return 32000;
  } catch {
    // fallback to ElevenLabs default 128kbps mp3
  }
  return 16000;
}

function measureReturnedAudioSeconds(responseBuf, contentType, upstreamPath) {
  const bps = bytesPerSecondForFormat(upstreamPath);
  if (contentType && contentType.toLowerCase().includes("application/json")) {
    try {
      const json = JSON.parse(responseBuf.toString("utf8"));
      const ends = json?.alignment?.character_end_times_seconds;
      if (Array.isArray(ends) && ends.length > 0) {
        const last = Number(ends[ends.length - 1]);
        if (Number.isFinite(last) && last > 0) return last;
      }
      if (typeof json?.audio_base64 === "string" && json.audio_base64.length > 0) {
        return Buffer.from(json.audio_base64, "base64").length / bps;
      }
    } catch {
      return 0;
    }
    return 0;
  }
  return responseBuf.length / bps;
}

export function registerTtsTurnBudget(
  turnToken,
  {
    maxVideoMinutes = 0,
    remainingCredits = 0,
    unlimitedCredits = false,
    conversationId = "",
    requestId = "",
  } = {}
) {
  if (!turnToken) return;
  sweepStaleBudgets();
  const mins = Math.max(0, Number(maxVideoMinutes) || 0);
  const credits = unlimitedCredits
    ? Number.MAX_SAFE_INTEGER
    : Math.max(0, Number(remainingCredits) || 0);
  turnBudgets.set(turnToken, {
    turnToken,
    conversationId,
    requestId,
    maxVideoMinutes: mins,
    maxAllowedSeconds: mins > 0 ? mins * 60 + DURATION_TOLERANCE_SEC : 0,
    remainingCredits: credits,
    unlimitedCredits: Boolean(unlimitedCredits),
    actualSeconds: 0,
    totalChars: 0,
    totalWords: 0,
    calls: 0,
    blocked: false,
    blockMessage: null,
    creditBlocked: false,
    creditBlockMessage: null,
    createdAt: Date.now(),
  });
}

export function getTtsTurnStatus(turnToken) {
  if (!turnToken) return null;
  return turnBudgets.get(turnToken) || null;
}

export function clearTtsTurnBudget(turnToken) {
  if (!turnToken) return;
  turnBudgets.delete(turnToken);
}

/**
 * Fetches live account quota directly from ElevenLabs (/v1/user/subscription) using the
 * worker-only ELEVENLABS_API_KEY. Returns strictly sanitized numeric/tier fields (never secrets/PII).
 */
export async function fetchElevenLabsQuota() {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  const fetchedAt = new Date().toISOString();
  if (!apiKey) {
    return {
      ok: false,
      connected: false,
      tier: "",
      status: "unconfigured",
      usedCredits: 0,
      limitCredits: 0,
      remainingCredits: 0,
      nextResetUnix: 0,
      currency: "",
      fetchedAt,
      error: "ELEVENLABS_API_KEY not configured on worker",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch("https://api.elevenlabs.io/v1/user/subscription", {
      method: "GET",
      headers: { "xi-api-key": apiKey },
      signal: controller.signal,
    });
    if (!resp.ok) {
      return {
        ok: false,
        connected: false,
        tier: "",
        status: "error",
        usedCredits: 0,
        limitCredits: 0,
        remainingCredits: 0,
        nextResetUnix: 0,
        currency: "",
        fetchedAt,
        error: `ElevenLabs API returned HTTP ${resp.status}`,
      };
    }
    const j = await resp.json();
    const used = Math.max(0, Number(j.character_count || 0));
    const limit = Math.max(0, Number(j.character_limit || 0));
    const remaining = Math.max(0, limit - used);
    return {
      ok: true,
      connected: true,
      tier: String(j.tier || ""),
      status: String(j.status || "active"),
      usedCredits: used,
      limitCredits: limit,
      remainingCredits: remaining,
      nextResetUnix: Number(j.next_character_count_reset_unix || 0),
      currency: String(j.currency || "usd"),
      fetchedAt,
      error: "",
    };
  } catch (err) {
    return {
      ok: false,
      connected: false,
      tier: "",
      status: "error",
      usedCredits: 0,
      limitCredits: 0,
      remainingCredits: 0,
      nextResetUnix: 0,
      currency: "",
      fetchedAt,
      error: err?.message || "Failed to reach ElevenLabs",
    };
  } finally {
    clearTimeout(timer);
  }
}

function resolveBudget(turnToken) {
  if (turnToken && turnBudgets.has(turnToken)) {
    return turnBudgets.get(turnToken);
  }
  // Security fallback: if a legacy script omits /session/<token>, apply the strictest
  // active non-unlimited turn budget so restricted creators can never bypass metering.
  if (!turnToken && turnBudgets.size > 0) {
    let strictest = null;
    for (const b of turnBudgets.values()) {
      if (!b.unlimitedCredits) {
        if (!strictest || b.remainingCredits < strictest.remainingCredits) {
          strictest = b;
        }
      }
    }
    if (strictest) return strictest;
    if (turnBudgets.size === 1) return turnBudgets.values().next().value || null;
  }
  return null;
}

function sendDurationBlockedResponse(res, budget, estSeconds) {
  const msg = budget.blockMessage || buildDurationBlockMessage(budget.maxVideoMinutes);
  budget.blocked = true;
  budget.blockMessage = msg;
  res.writeHead(403, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      error: "VIDEO_DURATION_LIMIT_EXCEEDED",
      message: msg,
      detail: {
        status: "video_duration_limit_exceeded",
        message: msg,
      },
      maxVideoMinutes: budget.maxVideoMinutes,
      usedSeconds: Math.round(budget.actualSeconds * 10) / 10,
      estimatedCallSeconds: Math.round(estSeconds * 10) / 10,
    })
  );
}

function sendCreditsBlockedResponse(res, budget, estCredits) {
  const msg = budget.creditBlockMessage || buildCreditBlockMessage(budget.remainingCredits, estCredits);
  budget.creditBlocked = true;
  budget.creditBlockMessage = msg;
  res.writeHead(402, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      error: "INSUFFICIENT_CREDITS",
      message: msg,
      detail: {
        status: "insufficient_credits",
        message: msg,
      },
      remainingCredits: Math.max(0, Math.floor(budget.remainingCredits)),
      estimatedCreditsNeeded: Math.ceil(estCredits),
    })
  );
}

/**
 * Lightweight loopback-only ElevenLabs TTS proxy with real-time credit & duration enforcement.
 * Supports:
 *   POST /session/<turnToken>/v1/text-to-speech/<voiceId>[?...]
 *   POST /v1/text-to-speech/<voiceId>[?...]
 */
export function startTtsProxy({ port = 4545, host = "127.0.0.1", onUsage = null } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const normalizedUrl = String(req.url || "").replace(/\/{2,}/g, "/");

      if (req.method === "GET" && normalizedUrl === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            hasKey: Boolean(process.env.ELEVENLABS_API_KEY),
            activeBudgets: turnBudgets.size,
          })
        );
        return;
      }

      let turnToken = null;
      let upstreamPath = normalizedUrl;
      const sessionMatch = normalizedUrl.match(/^\/session\/([a-zA-Z0-9_-]+)(\/v1\/text-to-speech\/.*)$/);
      if (sessionMatch) {
        turnToken = sessionMatch[1];
        upstreamPath = sessionMatch[2];
      }

      if (req.method !== "POST" || !upstreamPath.startsWith("/v1/text-to-speech/")) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
        return;
      }

      const apiKey = process.env.ELEVENLABS_API_KEY;
      if (!apiKey) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "ELEVENLABS_API_KEY not configured on connector" }));
        return;
      }

      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        totalBytes += chunk.length;
        if (totalBytes > MAX_BODY_BYTES) {
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "TTS request payload too large" }));
          return;
        }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);

      // Parse incoming TTS payload for pre-call credit & duration validation (zero wasted ElevenLabs spend!)
      let ttsText = "";
      let modelId = "";
      try {
        const parsed = JSON.parse(body.toString("utf8"));
        if (typeof parsed?.text === "string") ttsText = parsed.text.trim();
        if (typeof parsed?.model_id === "string") modelId = parsed.model_id.trim();
      } catch {
        // non-JSON body
      }

      const budget = resolveBudget(turnToken);
      const estSeconds = estimateTextDurationSeconds(ttsText);
      const estCredits = estimateCreditsForPayload(ttsText, modelId);

      // 1. Pre-call Studio Credit balance gate (HTTP 402 — zero ElevenLabs cost!)
      if (budget && !budget.unlimitedCredits) {
        if (budget.creditBlocked || budget.remainingCredits < estCredits) {
          console.warn(
            `[tts-proxy] BLOCKED (402 credits) for ${budget.conversationId || turnToken}: remaining=${budget.remainingCredits}, needed=~${estCredits}`
          );
          sendCreditsBlockedResponse(res, budget, estCredits);
          return;
        }
      }

      // 2. Pre-call maxVideoMinutes duration gate (HTTP 403 — zero ElevenLabs cost!)
      if (budget && budget.maxVideoMinutes > 0) {
        if (budget.blocked || budget.actualSeconds + estSeconds > budget.maxAllowedSeconds) {
          console.warn(
            `[tts-proxy] BLOCKED (403 duration) for ${budget.conversationId || turnToken}: limit=0-${budget.maxVideoMinutes}m (${budget.maxAllowedSeconds}s), used=${budget.actualSeconds.toFixed(1)}s + est=${estSeconds.toFixed(1)}s`
          );
          sendDurationBlockedResponse(res, budget, estSeconds);
          return;
        }
      }

      const upstreamUrl = `https://api.elevenlabs.io${upstreamPath}`;
      const upstream = await fetch(upstreamUrl, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": req.headers["content-type"] || "application/json",
          Accept: req.headers["accept"] || "audio/mpeg",
        },
        body,
      });

      const responseBuf = Buffer.from(await upstream.arrayBuffer());
      const contentType = upstream.headers.get("content-type") || "audio/mpeg";

      if (upstream.ok) {
        const actualSec = measureReturnedAudioSeconds(responseBuf, contentType, upstreamPath) || estSeconds;
        const headerCost = Number.parseInt(upstream.headers.get("character-cost") || "", 10);
        const creditsUsed = Number.isFinite(headerCost) && headerCost > 0 ? headerCost : estCredits;

        let callSeq = 1;
        if (budget) {
          budget.actualSeconds += actualSec;
          budget.calls += 1;
          callSeq = budget.calls;
          budget.totalChars += ttsText.length;
          budget.totalWords += ttsText ? ttsText.split(/\s+/).filter(Boolean).length : 0;
          if (!budget.unlimitedCredits) {
            budget.remainingCredits = Math.max(0, budget.remainingCredits - creditsUsed);
          }
        }

        const callId = `tts-${budget?.turnToken || turnToken || "anon"}-${callSeq}`;

        if (typeof onUsage === "function" && creditsUsed > 0) {
          try {
            onUsage({
              conversationId: budget?.conversationId || "",
              requestId: budget?.requestId || "",
              callId,
              turnToken: budget?.turnToken || turnToken,
              credits: creditsUsed,
              characters: ttsText.length,
              audioSeconds: Math.round(actualSec * 10) / 10,
            });
          } catch (usageErr) {
            console.warn(`[tts-proxy] Usage callback error: ${usageErr.message}`);
          }
        }

        if (budget) {
          if (budget.maxVideoMinutes > 0) {
            console.log(
              `[tts-proxy] TTS #${budget.calls} for ${budget.conversationId || turnToken}: +${actualSec.toFixed(1)}s, -${creditsUsed} cr (left=${budget.unlimitedCredits ? "INF" : budget.remainingCredits}, dur=${budget.actualSeconds.toFixed(1)}s/${budget.maxAllowedSeconds}s)`
            );
            if (budget.actualSeconds > budget.maxAllowedSeconds) {
              console.warn(
                `[tts-proxy] BLOCKED post-call for ${budget.conversationId || turnToken}: actual total ${budget.actualSeconds.toFixed(1)}s > ${budget.maxAllowedSeconds}s`
              );
              sendDurationBlockedResponse(res, budget, actualSec);
              return;
            }
          } else {
            console.log(
              `[tts-proxy] TTS #${budget.calls} for ${budget.conversationId || turnToken}: +${actualSec.toFixed(1)}s, -${creditsUsed} cr (left=${budget.unlimitedCredits ? "INF" : budget.remainingCredits})`
            );
          }
        }
      }

      res.writeHead(upstream.status, { "Content-Type": contentType });
      res.end(responseBuf);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: `TTS proxy error: ${err.message}` }));
    }
  });

  server.on("error", (err) => {
    console.warn(`[tts-proxy] Could not bind ${host}:${port} (${err.message}) — skipping proxy.`);
  });

  server.listen(port, host, () => {
    console.log(`[tts-proxy] Loopback TTS proxy listening on http://${host}:${port}`);
  });

  return server;
}
