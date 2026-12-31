import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import dns from "node:dns/promises";
import { execFileSync, execFile } from "node:child_process";

/**
 * Per-turn ElevenLabs TTS budgets keyed by cryptographic turnToken.
 * Enforces:
 *   1. Prepaid Studio Credit balance (HTTP 402 BEFORE calling ElevenLabs -> zero wasted spend!)
 *   2. Admin-configured maxVideoMinutes duration cap (HTTP 403)
 *   3. Per-creator / Studio-default ElevenLabs Voice ID & synthesis config override
 * And reports exact `character-cost` credit usage with an idempotent `callId`.
 */
const turnBudgets = new Map();

const VOICE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const MODEL_ID_RE = /^[a-zA-Z0-9_.-]{4,64}$/;
const ALLOWED_FORMATS = new Set([
  "mp3_44100_192",
  "mp3_44100_128",
  "mp3_44100_96",
  "mp3_22050_32",
]);
const ALLOWED_VOICE_ENERGIES = new Set([
  "HIGH_ENERGY",
  "BALANCED",
  "CALM",
  "CUSTOM",
]);
const LEADING_AUDIO_TAG_RE = /^\s*\[[^\]]{1,40}\]\s*/;
const LEADING_ENERGY_TAG_RE = /^\s*\[(excited|energetic|calm)\]\s*/i;

export function isV4ElevenLabsModel(modelId) {
  const m = String(modelId || "").trim().toLowerCase();
  return m.startsWith("eleven_v4") || m === "eleven_v3";
}

const RUNTIME_KEY_FILE = path.join(os.homedir(), ".social-studio-tts-key.json");
let runtimeApiKeyOverride = null;
/** Auto-enabled if active ElevenLabs key returns HTTP 403 for Creator-only mp3_44100_192 */
let downgrade192To128 = false;

function loadRuntimeApiKeyFromDisk() {
  try {
    if (fs.existsSync(RUNTIME_KEY_FILE)) {
      const raw = JSON.parse(fs.readFileSync(RUNTIME_KEY_FILE, "utf8"));
      if (typeof raw?.apiKey === "string" && raw.apiKey.trim().length >= 16) {
        runtimeApiKeyOverride = raw.apiKey.trim();
        console.log("[tts-proxy] Loaded custom ElevenLabs API key override from private config.");
      }
    }
  } catch {
    // ignore corrupt/missing file
  }
}
loadRuntimeApiKeyFromDisk();

export function getActiveElevenLabsApiKey() {
  return (runtimeApiKeyOverride || process.env.ELEVENLABS_API_KEY || "").trim();
}

export function setRuntimeElevenLabsApiKey(apiKey, clearCustom = false) {
  downgrade192To128 = false;
  if (clearCustom) {
    runtimeApiKeyOverride = null;
    try {
      if (fs.existsSync(RUNTIME_KEY_FILE)) fs.unlinkSync(RUNTIME_KEY_FILE);
    } catch {
      // ignore
    }
    console.log("[tts-proxy] Cleared custom ElevenLabs API key override — reverted to worker env key.");
    return;
  }
  const clean = typeof apiKey === "string" ? apiKey.trim() : "";
  if (clean.length >= 16 && !/\s/.test(clean)) {
    runtimeApiKeyOverride = clean;
    try {
      fs.writeFileSync(
        RUNTIME_KEY_FILE,
        JSON.stringify({ apiKey: clean, updatedAt: new Date().toISOString() }),
        { encoding: "utf8", mode: 0o600 }
      );
    } catch (err) {
      console.warn(`[tts-proxy] Could not persist runtime API key override: ${err.message}`);
    }
    const masked = `${clean.startsWith("sk_") ? "sk_" : clean.slice(0, 3)}...${clean.slice(-4)}`;
    console.log(`[tts-proxy] Applied custom ElevenLabs API key override in memory (${masked}).`);
  }
}

function sanitizeElevenLabsConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return null;
  const out = {};
  if (typeof cfg.voiceId === "string" && VOICE_ID_RE.test(cfg.voiceId.trim())) {
    out.voiceId = cfg.voiceId.trim();
  }
  if (typeof cfg.modelId === "string" && MODEL_ID_RE.test(cfg.modelId.trim())) {
    out.modelId = cfg.modelId.trim();
  }
  const numClamp = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
  };
  if (cfg.stability !== undefined && cfg.stability !== null) {
    const n = numClamp(cfg.stability);
    if (n !== null) out.stability = n;
  }
  if (cfg.similarityBoost !== undefined && cfg.similarityBoost !== null) {
    const n = numClamp(cfg.similarityBoost);
    if (n !== null) out.similarityBoost = n;
  }
  if (cfg.style !== undefined && cfg.style !== null) {
    const n = numClamp(cfg.style);
    if (n !== null) out.style = n;
  }
  if (typeof cfg.useSpeakerBoost === "boolean") {
    out.useSpeakerBoost = cfg.useSpeakerBoost;
  }
  if (typeof cfg.outputFormat === "string" && ALLOWED_FORMATS.has(cfg.outputFormat.trim())) {
    out.outputFormat = cfg.outputFormat.trim();
  }
  if (typeof cfg.voiceEnergy === "string") {
    const normalized = cfg.voiceEnergy.trim().toUpperCase();
    if (ALLOWED_VOICE_ENERGIES.has(normalized)) {
      out.voiceEnergy = normalized;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Applies active ElevenLabs model, voice_settings, and Voice Energy preset safely.
 * - On Eleven v4 / v3: keeps ONLY stability & similarity_boost (strips deprecated style/use_speaker_boost/speed)
 *   and prepends 0-credit inline audio tags ([excited] / [calm]) unless text already starts with a tag.
 * - On legacy v2 / v2.5: strips leading energy audio tags (v2 would speak them aloud) and preserves style/speaker boost.
 */
export function applyElevenLabsModelAndEnergy(parsed, activeCfg) {
  if (!parsed || typeof parsed !== "object") {
    return { modelId: "", ttsText: "" };
  }

  let modelId = typeof parsed.model_id === "string" ? parsed.model_id.trim() : "";
  if (activeCfg?.modelId) {
    parsed.model_id = activeCfg.modelId;
    modelId = activeCfg.modelId;
  }

  const isV4 = isV4ElevenLabsModel(modelId);
  const energy = String(activeCfg?.voiceEnergy || "").trim().toUpperCase();

  const vs =
    parsed.voice_settings && typeof parsed.voice_settings === "object"
      ? { ...parsed.voice_settings }
      : {};

  if (activeCfg?.stability !== undefined) vs.stability = activeCfg.stability;
  if (activeCfg?.similarityBoost !== undefined) vs.similarity_boost = activeCfg.similarityBoost;

  if (isV4) {
    delete vs.style;
    delete vs.use_speaker_boost;
    delete vs.speed;
    if (Object.keys(vs).length > 0) {
      parsed.voice_settings = vs;
    }
    if (typeof parsed.text === "string" && parsed.text.trim().length > 0) {
      const trimmed = parsed.text.trim();
      if (!LEADING_AUDIO_TAG_RE.test(trimmed)) {
        if (energy === "HIGH_ENERGY") {
          parsed.text = `[excited] ${trimmed}`;
        } else if (energy === "CALM") {
          parsed.text = `[calm] ${trimmed}`;
        }
      }
    }
  } else {
    if (activeCfg?.style !== undefined) vs.style = activeCfg.style;
    if (energy === "HIGH_ENERGY") {
      const currentStyle = Number(vs.style);
      vs.style = Number.isFinite(currentStyle) ? Math.max(currentStyle, 0.35) : 0.35;
    }
    if (activeCfg?.useSpeakerBoost !== undefined) vs.use_speaker_boost = activeCfg.useSpeakerBoost;
    if (Object.keys(vs).length > 0) {
      parsed.voice_settings = vs;
    }
    if (typeof parsed.text === "string" && LEADING_ENERGY_TAG_RE.test(parsed.text)) {
      parsed.text = parsed.text.replace(LEADING_ENERGY_TAG_RE, "").trimStart();
    }
  }

  const rawText = typeof parsed.text === "string" ? parsed.text.trim() : "";
  const spokenText = isV4 ? rawText.replace(LEADING_AUDIO_TAG_RE, "").trim() : rawText;
  return { modelId, ttsText: spokenText };
}

const DURATION_TOLERANCE_SEC = 15; // allows ~3m15s max for a 3-min plan without false blocks
const MAX_BODY_BYTES = 256 * 1024; // 256 KB safety cap against loopback memory abuse
const BUDGET_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours max sweep TTL
/**
 * Per-video Motion Studio AI + Render base charge applied ONCE on the first successful TTS call
 * of a new Motion Studio video (~100 base + ~300 ElevenLabs v4 TTS = ~400 cr/Short => 3 Shorts in 1,200 cr ₹99 trial).
 * Visual-only re-edits (0 TTS calls) stay 100% FREE (0 cr), and Google Flow (`flow-*`) skips this base fee.
 */
const MOTION_VIDEO_BASE_CREDITS = Math.max(
  0,
  Number.parseInt(process.env.MOTION_VIDEO_BASE_CREDITS || "100", 10) || 100
);

export function calculateMotionTurnCharge({
  ttsCredits = 0,
  isFlowConversation = false,
  baseFeeAlreadyCharged = false,
  baseFee = MOTION_VIDEO_BASE_CREDITS,
} = {}) {
  const safeTts = Math.max(0, Math.floor(Number(ttsCredits) || 0));
  const safeBase = Math.max(0, Math.floor(Number(baseFee) || 0));
  const appliedBaseFee = !isFlowConversation && !baseFeeAlreadyCharged && safeTts > 0 ? safeBase : 0;
  return {
    ttsCredits: safeTts,
    appliedBaseFee,
    totalCredits: safeTts + appliedBaseFee,
  };
}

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

export function estimateCreditsForPayload(text, modelId) {
  const len = String(text || "").trim().length;
  if (len <= 0) return 0;
  const m = String(modelId || "").toLowerCase();
  if (m.includes("flash") || m.includes("turbo") || m.startsWith("eleven_v4")) {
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
    elevenLabsConfig = null,
    cwd = "",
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
    cwd: cwd ? path.resolve(cwd) : "",
    maxVideoMinutes: mins,
    maxAllowedSeconds: mins > 0 ? mins * 60 + DURATION_TOLERANCE_SEC : 0,
    remainingCredits: credits,
    unlimitedCredits: Boolean(unlimitedCredits),
    elevenLabsConfig: sanitizeElevenLabsConfig(elevenLabsConfig),
    actualSeconds: 0,
    totalChars: 0,
    totalWords: 0,
    calls: 0,
    baseFeeCharged: false,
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
  const apiKey = getActiveElevenLabsApiKey();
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

/**
 * Fetches available voices from ElevenLabs (/v1/voices) using the active worker API key.
 * Returns strictly sanitized public voice metadata + preview URLs (never exposes API key).
 */
export async function fetchElevenLabsVoices() {
  const apiKey = getActiveElevenLabsApiKey();
  const fetchedAt = new Date().toISOString();
  if (!apiKey) {
    return { ok: false, voices: [], fetchedAt, error: "ELEVENLABS_API_KEY not configured on worker" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch("https://api.elevenlabs.io/v1/voices", {
      method: "GET",
      headers: { "xi-api-key": apiKey },
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { ok: false, voices: [], fetchedAt, error: `ElevenLabs /v1/voices returned HTTP ${resp.status}` };
    }
    const j = await resp.json();
    const rawList = Array.isArray(j?.voices) ? j.voices : [];
    const voices = rawList
      .map((v) => {
        const labels = v?.labels && typeof v.labels === "object" ? v.labels : {};
        return {
          voiceId: String(v?.voice_id || "").trim(),
          name: String(v?.name || "").trim(),
          category: String(v?.category || "").trim(),
          accent: String(labels.accent || labels.language || "").trim(),
          gender: String(labels.gender || "").trim(),
          description: String(labels.description || v?.description || "").trim().slice(0, 120),
          previewUrl: String(v?.preview_url || "").trim(),
        };
      })
      .filter((v) => v.voiceId && v.name);

    // Put user's custom/cloned/generated voices & Indian/Hindi accents first!
    const rank = (v) => {
      let score = 0;
      if (v.category === "cloned" || v.category === "generated" || v.category === "professional") score += 20;
      if (/hindi|indian/i.test(`${v.name} ${v.accent} ${v.description}`)) score += 10;
      return score;
    };
    voices.sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));

    return { ok: true, voices: voices.slice(0, 100), fetchedAt, error: "" };
  } catch (err) {
    return { ok: false, voices: [], fetchedAt, error: err?.message || "Failed to fetch ElevenLabs voices" };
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

function isPathStrictlyInsideDir(childPath, parentDir) {
  if (!childPath || !parentDir) return false;
  const resolvedChild = path.resolve(String(childPath));
  const resolvedParent = path.resolve(String(parentDir));
  const rel = path.relative(resolvedParent, resolvedChild);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function deriveServerHttpBase(explicitUrl) {
  if (explicitUrl && /^https?:\/\//i.test(explicitUrl)) {
    return explicitUrl.replace(/\/+$/, "");
  }
  const ws = String(process.env.SERVER_WS_URL || "ws://localhost:8080/ws/connector").trim();
  return ws
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://")
    .replace(/\/ws\/connector\/?$/i, "")
    .replace(/\/+$/, "");
}

function prepareYouTubeThumbnailBytes(resolvedPath) {
  const ext = path.extname(resolvedPath).toLowerCase();
  if (![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
    throw new Error("Thumbnail must be a .jpg, .jpeg, .png, or .webp image");
  }
  const MAX_YT_BYTES = 2 * 1024 * 1024;
  const rawBuf = fs.readFileSync(resolvedPath);
  if (rawBuf.length === 0) {
    throw new Error("Thumbnail image file is empty");
  }
  if ((ext === ".jpg" || ext === ".jpeg" || ext === ".png") && rawBuf.length <= MAX_YT_BYTES) {
    return {
      bytes: rawBuf,
      contentType: ext === ".png" ? "image/png" : "image/jpeg",
    };
  }
  // Auto-convert .webp or compress >2 MB image cleanly to <=2 MB JPEG via ffmpeg
  const tmpOut = path.join(os.tmpdir(), `ss-yt-thumb-${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`);
  try {
    for (const q of ["3", "5", "8", "12"]) {
      execFileSync(
        "ffmpeg",
        ["-y", "-i", resolvedPath, "-vf", "scale='min(1920,iw)':-2", "-q:v", q, "-frames:v", "1", tmpOut],
        { stdio: "ignore", timeout: 20_000 }
      );
      if (fs.existsSync(tmpOut)) {
        const compressed = fs.readFileSync(tmpOut);
        if (compressed.length > 0 && compressed.length <= MAX_YT_BYTES) {
          return { bytes: compressed, contentType: "image/jpeg" };
        }
      }
    }
    throw new Error("Thumbnail exceeds YouTube's 2 MB limit even after JPEG compression");
  } finally {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {}
  }
}

function extractYouTubeVideoId(rawInput) {
  const s = String(rawInput || "").trim();
  if (!s) return "";
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    const host = u.hostname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) {
      const seg = u.pathname.replace(/^\/+/, "").split("/")[0] || "";
      if (/^[a-zA-Z0-9_-]{11}$/.test(seg)) return seg;
    }
    if (host.includes("youtube.com") || host.includes("youtube-nocookie.com")) {
      const v = u.searchParams.get("v") || "";
      if (/^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (m) return m[1];
    }
  } catch {
    // fallback regex below
  }
  const m = s.match(/(?:v=|youtu\.be\/|\/shorts\/|\/live\/|\/embed\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : "";
}

function formatTranscriptTimestamp(totalSec) {
  const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function runPythonTranscriptApi(videoId) {
  return new Promise((resolve) => {
    const pyBin = fs.existsSync("/opt/venv/bin/python") ? "/opt/venv/bin/python" : "python3";
    const pyCode = [
      "import json, sys",
      "vid = sys.argv[1]",
      "try:",
      "    from youtube_transcript_api import YouTubeTranscriptApi",
      "    api = YouTubeTranscriptApi()",
      "    tlist = api.list(vid)",
      "    chosen = None",
      "    for langs in (['hi','en','hi-IN','en-IN','en-US'],):",
      "        try:",
      "            chosen = tlist.find_manually_created_transcript(langs)",
      "            break",
      "        except Exception:",
      "            pass",
      "    if chosen is None:",
      "        try:",
      "            chosen = tlist.find_generated_transcript(['hi','en','hi-IN','en-IN','en-US'])",
      "        except Exception:",
      "            for t in tlist:",
      "                chosen = t; break",
      "    if chosen is None:",
      "        print(json.dumps({'ok': False, 'reason': 'NO_CAPTIONS'}))",
      "    else:",
      "        fetched = chosen.fetch()",
      "        items = [{'start': getattr(x, 'start', x.get('start', 0) if isinstance(x, dict) else 0), 'text': getattr(x, 'text', x.get('text', '') if isinstance(x, dict) else '')} for x in fetched]",
      "        print(json.dumps({'ok': True, 'language': getattr(chosen, 'language_code', ''), 'isGenerated': bool(getattr(chosen, 'is_generated', False)), 'items': items}))",
      "except Exception as e:",
      "    print(json.dumps({'ok': False, 'reason': str(e)[:280]}))",
    ].join("\n");

    execFile(pyBin, ["-c", pyCode, videoId], { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) {
        resolve({ ok: false, reason: err.message });
        return;
      }
      try {
        resolve(JSON.parse(String(stdout || "").trim()));
      } catch {
        resolve({ ok: false, reason: "parse_error" });
      }
    });
  });
}

async function resolveCdpIpOrigin(cdpUrl) {
  const u = new URL(cdpUrl);
  const host = u.hostname;
  const port = u.port || (u.protocol === "https:" ? "443" : "80");
  if (/^(?:127\.0\.0\.1|localhost|\d+\.\d+\.\d+\.\d+)$/i.test(host)) {
    return `${u.protocol}//${host}:${port}`;
  }
  const looked = await dns.lookup(host, { family: 4 });
  return `${u.protocol}//${looked.address}:${port}`;
}

/**
 * Sanctioned read-only transcript reader via the user's OWN signed-in Chrome (`flow-browser:9222`).
 * - NEVER touches existing Google Flow tabs (opens & always closes a temporary YouTube tab).
 * - NEVER bypasses CAPTCHA or sign-in walls: if YouTube shows a challenge/login wall, stops immediately.
 */
async function fetchYouTubeTranscriptViaSignedInChrome(videoId) {
  const cdpRaw = (process.env.FLOW_BROWSER_CDP_URL || "http://flow-browser:9222").trim();
  if (!cdpRaw || typeof WebSocket !== "function") {
    return { ok: false, status: "CDP_UNAVAILABLE", note: "Signed-in Chrome CDP not configured" };
  }

  let cdpOrigin = "";
  let targetId = "";
  let ws = null;
  try {
    cdpOrigin = await resolveCdpIpOrigin(cdpRaw);
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    // Create a clean temporary tab (PUT /json/new?...)
    let createRes = await fetch(`${cdpOrigin}/json/new?${encodeURIComponent(watchUrl)}`, {
      method: "PUT",
      signal: AbortSignal.timeout(8_000),
    });
    if (!createRes.ok) {
      createRes = await fetch(`${cdpOrigin}/json/new?${encodeURIComponent(watchUrl)}`, {
        method: "GET",
        signal: AbortSignal.timeout(8_000),
      });
    }
    if (!createRes.ok) {
      return { ok: false, status: "CDP_UNAVAILABLE", note: `Chrome CDP HTTP ${createRes.status}` };
    }
    const target = await createRes.json();
    targetId = target?.id || "";
    const wsUrlRaw = target?.webSocketDebuggerUrl || "";
    if (!wsUrlRaw) {
      return { ok: false, status: "CDP_UNAVAILABLE", note: "Missing CDP webSocketDebuggerUrl" };
    }
    const cdpParsed = new URL(cdpOrigin);
    const wsParsed = new URL(wsUrlRaw);
    wsParsed.hostname = cdpParsed.hostname;
    wsParsed.port = cdpParsed.port;

    ws = new WebSocket(wsParsed.toString());
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("CDP WebSocket open timeout")), 8_000);
      ws.addEventListener("open", () => {
        clearTimeout(t);
        resolve();
      });
      ws.addEventListener("error", (e) => {
        clearTimeout(t);
        reject(new Error(e?.message || "CDP WebSocket error"));
      });
    });

    let msgSeq = 1;
    const sendCdp = (method, params = {}, timeoutMs = 18_000) =>
      new Promise((resolve, reject) => {
        const id = msgSeq++;
        const timer = setTimeout(() => {
          ws.removeEventListener("message", onMsg);
          reject(new Error(`CDP timeout: ${method}`));
        }, timeoutMs);
        const onMsg = (ev) => {
          try {
            const data = JSON.parse(String(ev.data || ""));
            if (data.id === id) {
              clearTimeout(timer);
              ws.removeEventListener("message", onMsg);
              if (data.error) reject(new Error(data.error.message || JSON.stringify(data.error)));
              else resolve(data.result || {});
            }
          } catch {}
        };
        ws.addEventListener("message", onMsg);
        ws.send(JSON.stringify({ id, method, params }));
      });

    // Wait up to 8s for YouTube page & ytInitialPlayerResponse to hydrate
    let evalResult = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise((r) => setTimeout(r, 1000));
      const res = await sendCdp("Runtime.evaluate", {
        expression: `(async () => {
          const href = location.href || '';
          const bodyText = (document.body && document.body.innerText || '').slice(0, 1500);
          if (/sorry\\/index|recaptcha|confirm you.?re not a bot|verify it.?s you/i.test(href + ' ' + bodyText)) {
            return { ready: true, blocked: true, reason: 'CHALLENGE_OR_SIGNIN_REQUIRED' };
          }
          const pr = window.ytInitialPlayerResponse;
          if (!pr || !pr.videoDetails) return { ready: false };
          const playStatus = pr.playabilityStatus && pr.playabilityStatus.status || '';
          const playReason = pr.playabilityStatus && pr.playabilityStatus.reason || '';
          if (/LOGIN_REQUIRED/i.test(playStatus) || /confirm you.?re not a bot/i.test(playReason)) {
            return { ready: true, blocked: true, reason: playReason || playStatus };
          }
          const tracks = (pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
          const pick = (fn) => tracks.find(fn);
          const chosen =
            pick((t) => t.kind !== 'asr' && /^hi\\b/i.test(t.languageCode || '')) ||
            pick((t) => t.kind !== 'asr' && /^en\\b/i.test(t.languageCode || '')) ||
            pick((t) => /^hi\\b/i.test(t.languageCode || '')) ||
            pick((t) => /^en\\b/i.test(t.languageCode || '')) ||
            tracks[0] || null;
          let items = [];
          if (chosen && chosen.baseUrl) {
            try {
              const u = new URL(chosen.baseUrl);
              u.searchParams.set('fmt', 'json3');
              const r = await fetch(u.toString(), { credentials: 'include' });
              if (r.ok) {
                const j = await r.json();
                for (const ev of (j.events || [])) {
                  if (!ev.segs) continue;
                  const txt = ev.segs.map((s) => s.utf8 || '').join('').replace(/\\s+/g, ' ').trim();
                  if (txt) items.push({ start: Math.round((ev.tStartMs || 0) / 1000), text: txt });
                }
              }
            } catch {}
          }
          return {
            ready: true,
            blocked: false,
            title: pr.videoDetails.title || '',
            author: pr.videoDetails.author || '',
            lengthSeconds: pr.videoDetails.lengthSeconds || '',
            shortDescription: pr.videoDetails.shortDescription || '',
            language: chosen ? (chosen.languageCode || '') : '',
            isGenerated: chosen ? (chosen.kind === 'asr') : false,
            trackCount: tracks.length,
            items
          };
        })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      const val = res?.result?.value;
      if (val && val.ready) {
        evalResult = val;
        break;
      }
    }

    if (!evalResult) {
      return { ok: false, status: "TIMEOUT", note: "YouTube page timed out while loading captions" };
    }
    if (evalResult.blocked) {
      return {
        ok: false,
        status: "CHALLENGE_OR_SIGNIN_REQUIRED",
        note: `YouTube requires sign-in or human check in VNC Chrome (${evalResult.reason || "LOGIN_REQUIRED"}). Never bypassed.`,
      };
    }
    return {
      ok: Array.isArray(evalResult.items) && evalResult.items.length > 0,
      status: Array.isArray(evalResult.items) && evalResult.items.length > 0 ? "OK" : "NO_CAPTIONS",
      language: evalResult.language || "",
      isGenerated: Boolean(evalResult.isGenerated),
      items: evalResult.items || [],
      pageDetails: {
        title: evalResult.title || "",
        channelTitle: evalResult.author || "",
        description: evalResult.shortDescription || "",
        lengthSeconds: evalResult.lengthSeconds || "",
      },
      note:
        Array.isArray(evalResult.items) && evalResult.items.length > 0
          ? ""
          : evalResult.trackCount === 0
          ? "This YouTube video has no public captions/transcript enabled."
          : "Caption track returned empty payload.",
    };
  } catch (err) {
    return { ok: false, status: "CDP_ERROR", note: err.message };
  } finally {
    try {
      if (ws && ws.readyState === 1) ws.close();
    } catch {}
    if (cdpOrigin && targetId) {
      try {
        await fetch(`${cdpOrigin}/json/close/${encodeURIComponent(targetId)}`, {
          method: "GET",
          signal: AbortSignal.timeout(4_000),
        });
      } catch {}
    }
  }
}

/**
 * Lightweight loopback-only ElevenLabs TTS + Sanctioned YouTube Thumbnail & Inspector proxy
 * with per-turn cryptographic session isolation & workspace jail.
 * Supports:
 *   POST /session/<turnToken>/v1/text-to-speech/<voiceId>[?...]
 *   GET  /session/<turnToken>/api/youtube/jobs
 *   POST /session/<turnToken>/api/youtube/thumbnail
 *   GET  /session/<turnToken>/api/youtube/inspect?url=<ytUrl>
 */
export function startTtsProxy({
  port = 4545,
  host = "127.0.0.1",
  onUsage = null,
  serverHttpUrl = "",
  connectorToken = "",
} = {}) {
  const apiBase = deriveServerHttpBase(serverHttpUrl);
  const effectiveConnectorToken = (connectorToken || process.env.CONNECTOR_TOKEN || "").trim();

  const server = http.createServer(async (req, res) => {
    try {
      const normalizedUrl = String(req.url || "").replace(/\/{2,}/g, "/");

      if (req.method === "GET" && normalizedUrl === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            hasKey: Boolean(getActiveElevenLabsApiKey()),
            activeBudgets: turnBudgets.size,
            youtubeThumbnailProxy: Boolean(apiBase && effectiveConnectorToken),
          })
        );
        return;
      }

      let turnToken = null;
      let upstreamPath = normalizedUrl;
      const sessionMatch = normalizedUrl.match(/^\/session\/([a-zA-Z0-9_-]+)(\/.*)$/);
      if (sessionMatch) {
        turnToken = sessionMatch[1];
        upstreamPath = sessionMatch[2];
      }

      // Sanctioned Read-Only YouTube Video Metadata, Chapters & Transcript Inspector (0 credits)
      if (upstreamPath.startsWith("/api/youtube/inspect") && req.method === "GET") {
        const budget = turnToken ? turnBudgets.get(turnToken) : null;
        if (!budget?.conversationId) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Valid session token required for YouTube inspect" }));
          return;
        }
        const parsedReqUrl = new URL(upstreamPath, "http://127.0.0.1");
        const rawTarget = parsedReqUrl.searchParams.get("url") || parsedReqUrl.searchParams.get("videoId") || "";
        const videoId = extractYouTubeVideoId(rawTarget);
        if (!videoId) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Could not extract a valid 11-character YouTube video ID from URL" }));
          return;
        }

        // 1. Official YouTube Data API v3 + oEmbed metadata via social-studio-server
        let meta = {
          ok: true,
          videoId,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          title: "",
          channelTitle: "",
          description: "",
          chapters: [],
          tags: [],
          source: "oembed",
        };
        if (apiBase && effectiveConnectorToken) {
          try {
            const infoRes = await fetch(
              `${apiBase}/api/youtube/video-info?videoId=${encodeURIComponent(videoId)}&conversationId=${encodeURIComponent(budget.conversationId)}`,
              {
                method: "GET",
                headers: { "X-Connector-Token": effectiveConnectorToken },
                signal: AbortSignal.timeout(18_000),
              }
            );
            if (infoRes.ok) {
              const j = await infoRes.json();
              meta = { ...meta, ...j };
            }
          } catch {}
        }
        if (!meta.title) {
          try {
            const oe = await fetch(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
              { signal: AbortSignal.timeout(10_000) }
            );
            if (oe.ok) {
              const j = await oe.json();
              meta.title = j.title || meta.title;
              meta.channelTitle = j.author_name || meta.channelTitle;
            }
          } catch {}
        }

        // 2. Spoken Transcript: try youtube-transcript-api first, then user's signed-in Chrome tab (read-only, zero bypass)
        let transcriptStatus = "UNAVAILABLE";
        let transcriptSource = "";
        let transcriptLanguage = "";
        let transcriptNote = "";
        let transcriptText = "";

        const pyRes = await runPythonTranscriptApi(videoId);
        if (pyRes?.ok && Array.isArray(pyRes.items) && pyRes.items.length > 0) {
          transcriptStatus = "OK";
          transcriptSource = "youtube_transcript_api";
          transcriptLanguage = pyRes.language || "";
          transcriptText = pyRes.items
            .map((it) => `[${formatTranscriptTimestamp(it.start)}] ${String(it.text || "").replace(/\s+/g, " ").trim()}`)
            .filter(Boolean)
            .join("\n");
        } else {
          const cdpRes = await fetchYouTubeTranscriptViaSignedInChrome(videoId);
          if (cdpRes?.pageDetails) {
            if (!meta.title && cdpRes.pageDetails.title) meta.title = cdpRes.pageDetails.title;
            if (!meta.channelTitle && cdpRes.pageDetails.channelTitle) meta.channelTitle = cdpRes.pageDetails.channelTitle;
            if (!meta.description && cdpRes.pageDetails.description) {
              meta.description = cdpRes.pageDetails.description;
              const chMatches = [...meta.description.matchAll(/^\s*((?:\d{1,2}:)?\d{1,2}:\d{2})\s+[-–—:|]?\s*(.+?)\s*$/gm)];
              if ((!meta.chapters || meta.chapters.length === 0) && chMatches.length > 0) {
                meta.chapters = chMatches.map((m) => ({ timestamp: m[1].trim(), title: m[2].trim() }));
              }
            }
          }
          if (cdpRes?.ok && Array.isArray(cdpRes.items) && cdpRes.items.length > 0) {
            transcriptStatus = "OK";
            transcriptSource = "signed_in_studio_chrome";
            transcriptLanguage = cdpRes.language || "";
            transcriptText = cdpRes.items
              .map((it) => `[${formatTranscriptTimestamp(it.start)}] ${String(it.text || "").replace(/\s+/g, " ").trim()}`)
              .filter(Boolean)
              .join("\n");
          } else {
            transcriptStatus = cdpRes?.status || "UNAVAILABLE";
            transcriptNote = cdpRes?.note || pyRes?.reason || "Transcript unavailable";
          }
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ...meta,
            transcriptStatus,
            transcriptSource,
            transcriptLanguage,
            transcriptNote,
            transcript: transcriptText,
          })
        );
        return;
      }

      // Sanctioned per-user YouTube Jobs & Custom Thumbnail Proxy (workspace-jailed, 0 credits)
      if (upstreamPath === "/api/youtube/jobs" && req.method === "GET") {
        const budget = turnToken ? turnBudgets.get(turnToken) : null;
        if (!budget?.conversationId) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Valid session token required for YouTube jobs" }));
          return;
        }
        const upstream = await fetch(
          `${apiBase}/api/publish-jobs?conversationId=${encodeURIComponent(budget.conversationId)}`,
          {
            method: "GET",
            headers: { "X-Connector-Token": effectiveConnectorToken },
            signal: AbortSignal.timeout(20_000),
          }
        );
        const text = await upstream.text();
        if (!upstream.ok) {
          res.writeHead(upstream.status, { "Content-Type": "application/json" });
          res.end(text || JSON.stringify({ ok: false, error: `Upstream HTTP ${upstream.status}` }));
          return;
        }
        let allJobs = [];
        try {
          allJobs = JSON.parse(text);
        } catch {}
        const ytJobs = (Array.isArray(allJobs) ? allJobs : [])
          .filter((j) => j?.platform === "YOUTUBE")
          .slice(0, 15)
          .map((j) => ({
            publishJobId: j.id,
            mediaAssetId: j.mediaAssetId,
            youtubeVideoId: j.platformPostId,
            accountName: j.accountName,
            title: j.title,
            status: j.status,
            scheduledAt: j.scheduledAt || null,
            publishedAt: j.publishedAt || null,
            platformPostUrl: j.platformPostUrl || null,
          }));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            studioScope: String(budget.conversationId).startsWith("flow-") ? "FLOW" : "MOTION",
            jobs: ytJobs,
          })
        );
        return;
      }

      if (upstreamPath === "/api/youtube/thumbnail" && req.method === "POST") {
        const budget = turnToken ? turnBudgets.get(turnToken) : null;
        if (!budget?.conversationId || !budget?.cwd) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Valid session token & workspace required for YouTube thumbnail upload" }));
          return;
        }
        const chunks = [];
        let total = 0;
        for await (const c of req) {
          total += c.length;
          if (total > MAX_BODY_BYTES) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Request JSON too large (pass workspace filePath, not raw bytes)" }));
            return;
          }
          chunks.push(c);
        }
        let payload;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Invalid JSON body" }));
          return;
        }
        const rawPath = String(payload?.filePath || payload?.thumbnailPath || "").trim();
        if (!rawPath) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "filePath is required (path to JPG/PNG thumbnail inside your workspace)" }));
          return;
        }
        const resolvedThumb = path.isAbsolute(rawPath)
          ? path.resolve(rawPath)
          : path.resolve(budget.cwd, rawPath);
        if (!isPathStrictlyInsideDir(resolvedThumb, budget.cwd)) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Thumbnail filePath must be inside your current studio workspace" }));
          return;
        }
        if (!fs.existsSync(resolvedThumb) || !fs.statSync(resolvedThumb).isFile()) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: `Thumbnail file not found in workspace: ${rawPath}` }));
          return;
        }

        let prepared;
        try {
          prepared = prepareYouTubeThumbnailBytes(resolvedThumb);
        } catch (prepErr) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: prepErr.message }));
          return;
        }

        const studioScope = String(budget.conversationId).startsWith("flow-") ? "FLOW" : "MOTION";
        const upstream = await fetch(`${apiBase}/api/youtube/thumbnail`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Connector-Token": effectiveConnectorToken,
          },
          body: JSON.stringify({
            conversationId: budget.conversationId,
            studioScope,
            publishJobId: payload?.publishJobId || null,
            youtubeVideoId: payload?.youtubeVideoId || payload?.videoId || null,
            imageBase64: prepared.bytes.toString("base64"),
            contentType: prepared.contentType,
          }),
          signal: AbortSignal.timeout(60_000),
        });
        const respText = await upstream.text();
        console.log(
          `[yt-thumb-proxy] ${upstream.ok ? "Updated" : "Failed (" + upstream.status + ")"} YouTube thumbnail for ${budget.conversationId} (${path.basename(resolvedThumb)}, ${(prepared.bytes.length / 1024).toFixed(0)} KB)`
        );
        res.writeHead(upstream.status, { "Content-Type": "application/json" });
        res.end(respText || JSON.stringify({ ok: upstream.ok }));
        return;
      }

      // Dynamic Per-Video ElevenLabs Sound Effects v2 Proxy (POST /v1/sound-generation)
      if (req.method === "POST" && upstreamPath.startsWith("/v1/sound-generation")) {
        const apiKey = getActiveElevenLabsApiKey();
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
            res.end(JSON.stringify({ error: "SFX request payload too large" }));
            return;
          }
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        let parsedSfx = {};
        try {
          parsedSfx = JSON.parse(body.toString("utf8"));
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid JSON body for sound-generation" }));
          return;
        }
        const sfxText = String(parsedSfx?.text || "").trim();
        if (!sfxText) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "text prompt is required for sound-generation" }));
          return;
        }
        const rawDur = Number(parsedSfx?.duration_seconds);
        const safeDur = Number.isFinite(rawDur) ? Math.max(0.5, Math.min(22, rawDur)) : 2.5;
        const estSfxCredits = Math.max(40, Math.ceil(safeDur * 40));
        const budget = resolveBudget(turnToken);
        if (budget && !budget.unlimitedCredits) {
          if (budget.creditBlocked || budget.remainingCredits < estSfxCredits) {
            sendCreditsBlockedResponse(res, budget, estSfxCredits);
            return;
          }
        }
        const upstreamUrl = `https://api.elevenlabs.io${upstreamPath}`;
        const upstream = await fetch(upstreamUrl, {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
            Accept: req.headers["accept"] || "audio/mpeg",
          },
          body: JSON.stringify({
            text: sfxText,
            duration_seconds: safeDur,
            prompt_influence:
              Number.isFinite(Number(parsedSfx?.prompt_influence))
                ? Math.max(0, Math.min(1, Number(parsedSfx.prompt_influence)))
                : 0.35,
          }),
          signal: AbortSignal.timeout(60_000),
        });
        const responseBuf = Buffer.from(await upstream.arrayBuffer());
        const contentType = upstream.headers.get("content-type") || "audio/mpeg";
        if (upstream.ok) {
          const headerCost = Number.parseInt(upstream.headers.get("character-cost") || "", 10);
          const creditsUsed = Number.isFinite(headerCost) && headerCost > 0 ? headerCost : estSfxCredits;
          let callSeq = 1;
          if (budget) {
            budget.calls += 1;
            callSeq = budget.calls;
            if (!budget.unlimitedCredits) {
              budget.remainingCredits = Math.max(0, budget.remainingCredits - creditsUsed);
            }
          }
          const callId = `sfx-${budget?.turnToken || turnToken || "anon"}-${callSeq}`;
          if (typeof onUsage === "function" && creditsUsed > 0) {
            try {
              onUsage({
                conversationId: budget?.conversationId || "",
                requestId: budget?.requestId || "",
                callId,
                turnToken: budget?.turnToken || turnToken,
                credits: creditsUsed,
                characters: sfxText.length,
                audioSeconds: Math.round(safeDur * 10) / 10,
              });
            } catch {}
          }
          console.log(
            `[tts-proxy] SFX #${callSeq} for ${budget?.conversationId || turnToken || "direct"}: "${sfxText.slice(0, 48)}" (${safeDur}s, -${creditsUsed} cr)`
          );
        }
        res.writeHead(upstream.status, { "Content-Type": contentType });
        res.end(responseBuf);
        return;
      }

      if (req.method !== "POST" || !upstreamPath.startsWith("/v1/text-to-speech/")) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
        return;
      }

      const apiKey = getActiveElevenLabsApiKey();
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

      const budget = resolveBudget(turnToken);
      const activeCfg = budget?.elevenLabsConfig || null;

      // Apply per-creator / studio-default ElevenLabs Voice ID, model, voice_settings & output_format
      // automatically so voice changes work IMMEDIATELY even on existing workspaces & templates!
      let effectiveUpstreamPath = upstreamPath;
      let forwardBody = body;
      let ttsText = "";
      let modelId = "";

      if (activeCfg) {
        try {
          const u = new URL(upstreamPath, "https://api.elevenlabs.io");
          if (activeCfg.voiceId) {
            const m = u.pathname.match(/^\/v1\/text-to-speech\/([^/]+)(\/.*)?$/);
            if (m) {
              u.pathname = `/v1/text-to-speech/${activeCfg.voiceId}${m[2] || ""}`;
            }
          }
          if (activeCfg.outputFormat) {
            const fmt =
              downgrade192To128 && activeCfg.outputFormat === "mp3_44100_192"
                ? "mp3_44100_128"
                : activeCfg.outputFormat;
            u.searchParams.set("output_format", fmt);
          } else if (downgrade192To128 && u.searchParams.get("output_format") === "mp3_44100_192") {
            u.searchParams.set("output_format", "mp3_44100_128");
          }
          effectiveUpstreamPath = `${u.pathname}${u.search}`;
        } catch {
          // keep original path on parse failure
        }
      } else if (downgrade192To128 && effectiveUpstreamPath.includes("mp3_44100_192")) {
        effectiveUpstreamPath = effectiveUpstreamPath.replace(/mp3_44100_192/g, "mp3_44100_128");
      }

      try {
        const parsed = JSON.parse(body.toString("utf8"));
        if (typeof parsed?.text === "string") ttsText = parsed.text.trim();
        if (typeof parsed?.model_id === "string") modelId = parsed.model_id.trim();

        if (parsed && typeof parsed === "object" && (activeCfg || isV4ElevenLabsModel(modelId))) {
          const applied = applyElevenLabsModelAndEnergy(parsed, activeCfg);
          modelId = applied.modelId || modelId;
          ttsText = applied.ttsText || ttsText;
          forwardBody = Buffer.from(JSON.stringify(parsed), "utf8");
        }
      } catch {
        // non-JSON body
      }

      const estSeconds = estimateTextDurationSeconds(ttsText);
      const estCredits = estimateCreditsForPayload(ttsText, modelId);
      const isFlowConv = String(budget?.conversationId || "").startsWith("flow-");
      const pendingBaseFee =
        budget && !isFlowConv && !budget.baseFeeCharged && estCredits > 0
          ? MOTION_VIDEO_BASE_CREDITS
          : 0;
      const neededForCall = estCredits + pendingBaseFee;

      // 1. Pre-call Studio Credit balance gate (HTTP 402 — zero ElevenLabs cost!)
      if (budget && !budget.unlimitedCredits) {
        if (budget.creditBlocked || budget.remainingCredits < neededForCall) {
          console.warn(
            `[tts-proxy] BLOCKED (402 credits) for ${budget.conversationId || turnToken}: remaining=${budget.remainingCredits}, needed=~${neededForCall} (tts=${estCredits}, base=${pendingBaseFee})`
          );
          sendCreditsBlockedResponse(res, budget, neededForCall);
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

      const upstreamUrl = `https://api.elevenlabs.io${effectiveUpstreamPath}`;
      let upstream = await fetch(upstreamUrl, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": req.headers["content-type"] || "application/json",
          Accept: req.headers["accept"] || "audio/mpeg",
        },
        body: forwardBody,
      });

      let responseBuf = Buffer.from(await upstream.arrayBuffer());
      let contentType = upstream.headers.get("content-type") || "audio/mpeg";

      // Automatic tier fallback: if ElevenLabs returns 403 for Creator-only mp3_44100_192,
      // transparently downgrade to mp3_44100_128 and retry once so TTS NEVER fails on PayG/Starter keys!
      if (upstream.status === 403 && effectiveUpstreamPath.includes("mp3_44100_192")) {
        const errSnippet = responseBuf.toString("utf8").slice(0, 400);
        if (/output_format|192|tier|creator|subscription|allowed/i.test(errSnippet)) {
          downgrade192To128 = true;
          effectiveUpstreamPath = effectiveUpstreamPath.replace(/mp3_44100_192/g, "mp3_44100_128");
          console.warn(
            `[tts-proxy] ElevenLabs 403 on mp3_44100_192 — auto-downgrading to mp3_44100_128 and retrying cleanly.`
          );
          upstream = await fetch(`https://api.elevenlabs.io${effectiveUpstreamPath}`, {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "Content-Type": req.headers["content-type"] || "application/json",
              Accept: req.headers["accept"] || "audio/mpeg",
            },
            body: forwardBody,
          });
          responseBuf = Buffer.from(await upstream.arrayBuffer());
          contentType = upstream.headers.get("content-type") || "audio/mpeg";
        }
      }

      if (upstream.ok) {
        const actualSec = measureReturnedAudioSeconds(responseBuf, contentType, effectiveUpstreamPath) || estSeconds;
        const headerCost = Number.parseInt(upstream.headers.get("character-cost") || "", 10);
        const rawTtsCredits = Number.isFinite(headerCost) && headerCost > 0 ? headerCost : estCredits;
        const charge = calculateMotionTurnCharge({
          ttsCredits: rawTtsCredits,
          isFlowConversation: isFlowConv,
          baseFeeAlreadyCharged: Boolean(budget?.baseFeeCharged),
        });
        const creditsUsed = charge.totalCredits;

        let callSeq = 1;
        if (budget) {
          budget.actualSeconds += actualSec;
          budget.calls += 1;
          callSeq = budget.calls;
          budget.totalChars += ttsText.length;
          budget.totalWords += ttsText ? ttsText.split(/\s+/).filter(Boolean).length : 0;
          if (charge.appliedBaseFee > 0) {
            budget.baseFeeCharged = true;
          }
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
          const feeDetail =
            charge.appliedBaseFee > 0 ? ` [tts=${charge.ttsCredits}+base=${charge.appliedBaseFee}]` : "";
          if (budget.maxVideoMinutes > 0) {
            console.log(
              `[tts-proxy] TTS #${budget.calls} for ${budget.conversationId || turnToken}: +${actualSec.toFixed(1)}s, -${creditsUsed} cr${feeDetail} (left=${budget.unlimitedCredits ? "INF" : budget.remainingCredits}, dur=${budget.actualSeconds.toFixed(1)}s/${budget.maxAllowedSeconds}s)`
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
              `[tts-proxy] TTS #${budget.calls} for ${budget.conversationId || turnToken}: +${actualSec.toFixed(1)}s, -${creditsUsed} cr${feeDetail} (left=${budget.unlimitedCredits ? "INF" : budget.remainingCredits})`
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
