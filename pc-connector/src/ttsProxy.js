import http from "node:http";

/**
 * Per-turn ElevenLabs TTS duration budgets keyed by turnToken.
 * Enforces Admin-configured maxVideoMinutes (e.g. 3 = 0-3 min only, 0 = unlimited)
 * BOTH before calling ElevenLabs (saving credits) AND on actual returned audio length!
 */
const turnBudgets = new Map();

const DURATION_TOLERANCE_SEC = 15; // allows ~3m15s max for a 3-min plan without false blocks

function buildBlockMessage(maxVideoMinutes) {
  return `You can't generate long video. Your account is currently allowed for 0-${maxVideoMinutes} min videos only. Please contact Admin to enable longer videos.`;
}

function estimateTextDurationSeconds(text) {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  const chars = clean.length;
  const words = clean.split(/\s+/).filter(Boolean).length;
  // ElevenLabs multilingual_v2 (Hindi Devanagari & English at 1.0x natural speed):
  // ~2.4-2.7 words/sec (~145-160 words/min) and ~13.5-15.5 chars/sec.
  // Conservative lower bound avoids false positives on valid 3-min scripts while reliably catching >3.25 min.
  return Math.max(words / 2.75, chars / 16.0);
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

export function registerTtsTurnBudget(turnToken, { maxVideoMinutes = 0, conversationId = "" } = {}) {
  if (!turnToken) return;
  const mins = Math.max(0, Number(maxVideoMinutes) || 0);
  turnBudgets.set(turnToken, {
    turnToken,
    conversationId,
    maxVideoMinutes: mins,
    maxAllowedSeconds: mins > 0 ? mins * 60 + DURATION_TOLERANCE_SEC : 0,
    actualSeconds: 0,
    totalChars: 0,
    totalWords: 0,
    calls: 0,
    blocked: false,
    blockMessage: null,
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

function resolveBudget(turnToken) {
  if (turnToken && turnBudgets.has(turnToken)) {
    return turnBudgets.get(turnToken);
  }
  // Fallback if a legacy script hardcoded http://127.0.0.1:4545/v1/text-to-speech/... without /session/<token>
  if (!turnToken && turnBudgets.size === 1) {
    return turnBudgets.values().next().value || null;
  }
  return null;
}

function sendLimitBlockedResponse(res, budget, estSeconds) {
  const msg = budget.blockMessage || buildBlockMessage(budget.maxVideoMinutes);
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

/**
 * Lightweight loopback-only ElevenLabs TTS proxy with per-turn duration enforcement.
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
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);

      // Parse incoming TTS payload for pre-call duration validation (saves ElevenLabs credits!)
      let ttsText = "";
      try {
        const parsed = JSON.parse(body.toString("utf8"));
        if (typeof parsed?.text === "string") ttsText = parsed.text.trim();
      } catch {
        // non-JSON body, let upstream handle
      }

      const budget = resolveBudget(turnToken);
      const estSeconds = estimateTextDurationSeconds(ttsText);

      if (budget && budget.maxVideoMinutes > 0) {
        if (budget.blocked || budget.actualSeconds + estSeconds > budget.maxAllowedSeconds) {
          console.warn(
            `[tts-proxy] BLOCKED pre-call for ${budget.conversationId || turnToken}: limit=0-${budget.maxVideoMinutes}m (${budget.maxAllowedSeconds}s), used=${budget.actualSeconds.toFixed(1)}s + est=${estSeconds.toFixed(1)}s`
          );
          sendLimitBlockedResponse(res, budget, estSeconds);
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
        const creditsUsed = Number.isFinite(headerCost) && headerCost > 0 ? headerCost : ttsText.length;

        if (typeof onUsage === "function" && creditsUsed > 0) {
          try {
            onUsage({
              conversationId: budget?.conversationId || "",
              turnToken,
              credits: creditsUsed,
              characters: ttsText.length,
              audioSeconds: Math.round(actualSec * 10) / 10,
            });
          } catch (usageErr) {
            console.warn(`[tts-proxy] Usage callback error: ${usageErr.message}`);
          }
        }

        if (budget) {
          budget.actualSeconds += actualSec;
          budget.calls += 1;
          budget.totalChars += ttsText.length;
          budget.totalWords += ttsText ? ttsText.split(/\s+/).filter(Boolean).length : 0;

          if (budget.maxVideoMinutes > 0) {
            console.log(
              `[tts-proxy] TTS #${budget.calls} for ${budget.conversationId || turnToken}: +${actualSec.toFixed(1)}s, +${creditsUsed} credits (total=${budget.actualSeconds.toFixed(1)}s / max=${budget.maxAllowedSeconds}s)`
            );
            if (budget.actualSeconds > budget.maxAllowedSeconds) {
              console.warn(
                `[tts-proxy] BLOCKED post-call for ${budget.conversationId || turnToken}: actual total ${budget.actualSeconds.toFixed(1)}s > ${budget.maxAllowedSeconds}s`
              );
              sendLimitBlockedResponse(res, budget, actualSec);
              return;
            }
          } else {
            console.log(
              `[tts-proxy] TTS #${budget.calls} for ${budget.conversationId || turnToken}: +${actualSec.toFixed(1)}s, +${creditsUsed} credits (unlimited)`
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
