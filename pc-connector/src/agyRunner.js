import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import {
  buildTrainingGuide,
  enhancePromptWithEngineer,
  PROMPT_ENGINEER_VERSION,
} from "./promptEngineer.js";
import {
  clearTtsTurnBudget,
  getTtsTurnStatus,
  registerTtsTurnBudget,
} from "./ttsProxy.js";
import {
  clearFlowTurnBudget,
  getFlowTurnStatus,
  openFlowCdpGate,
  registerFlowTurnBudget,
} from "./flowProxy.js";

const activeTurns = new Map();
const activeTurnLanes = new Map();
const pendingQueue = [];
/** Per-conversation follow-up prompts added while a turn is already running (Antigravity-style queue) */
const perConvFollowUpQueue = new Map();
/** Pending headless auto-continue timers keyed by linkedConversationId (cancelled immediately on Stop!) */
const activeAutoContinueTimers = new Map();
/** Conversations explicitly stopped by user (covers in-flight Prompt Engineer / low-priority delay before spawn) */
const cancelledTurns = new Set();

const MAX_HEADLESS_AUTO_CONTINUES = Math.max(
  0,
  Number.parseInt(process.env.AGY_MAX_AUTO_CONTINUES || "12", 10) || 12
);

/**
 * Detects when a headless `agy --print` agent accidentally ended its turn mid-work
 * (e.g. after calling `schedule` or writing "Checking back in ~40s..." while Flow images/videos
 * or renders are still generating). Never triggers on real Stage 3 human approval stops,
 * login/CAPTCHA gates, credit blocks, or completed deliverables!
 */
export function detectPrematureMidWorkPause(replyText) {
  const full = String(replyText || "").trim();
  if (full.length < 25) {
    return { shouldContinue: false, delaySec: 0, reason: "" };
  }

  // Hard DO-NOT-CONTINUE guards (human approval / Stage 3 presented / login / credits / completed output)
  const hardStopRe =
    /(?:video\s+ready|uploaded\s+to\s+google\s+drive|drive\.google\.com\/file\/|final\s+(?:16:9|9:16|hd)?\s*master\s+(?:is\s+)?(?:ready|exported|complete)|insufficient\s+(?:studio\s+)?credits|please\s+(?:review|approve|confirm|sign\s*in|log\s*in|reply)|reply\s+["'`]?(?:approve|yes|ok|go|proceed|render)|waiting\s+for\s+(?:your\s+)?(?:approval|confirmation|review|reply|input|go-ahead)|awaiting\s+(?:your\s+)?(?:approval|confirmation|review)|sign\s*in\s+via|127\.0\.0\.1:6080|captcha|verify\s+you\s+are\s+human|stage\s*3\s*(?:review|checkpoint|pause)?\s*(?:is\s+)?ready\b|stop(?:ping|ped)?\s+(?:here\s+)?(?:at\s+)?stage\s*3\s+for\s+(?:your\s+)?(?:review|approval))/i;
  if (hardStopRe.test(full)) {
    return { shouldContinue: false, delaySec: 0, reason: "" };
  }

  // Inspect the tail (last 550 chars) so earlier progress logs inside a final report never false-trigger
  const tail = full.slice(-550);

  // 1. Explicit "checking back in ~40s" / "polling in 30s" / "waiting ~50s"
  const timerMatch = tail.match(
    /\b(?:checking\s+back\s+in|check\s+back\s+in|will\s+check\s+(?:back\s+)?in|polling\s+(?:again\s+)?in|re-?checking\s+in|resuming\s+in|continuing\s+in|waiting\s+(?:about\s+)?)\s*~?(\d{1,3})\s*(s|sec|secs|seconds|m|min|mins)?\b/i
  );
  if (timerMatch) {
    const rawNum = Number.parseInt(timerMatch[1], 10) || 30;
    const unit = String(timerMatch[2] || "s").toLowerCase();
    const sec = unit.startsWith("m") ? rawNum * 60 : rawNum;
    const clamped = Math.max(15, Math.min(60, sec));
    return {
      shouldContinue: true,
      delaySec: clamped,
      reason: `timer pause (${timerMatch[0].trim()})`,
    };
  }

  // 2. Explicit ongoing async wave / render wait with promise to verify when done
  const asyncWaitMatch = tail.match(
    /\b(?:are\s+generating\s+in\s+parallel\s+now|are\s+regenerating\s+(?:cleanly\s+)?(?:in|now)|render\s+(?:is\s+)?running\b|(?:i'?ll|will)\s+(?:check|verify|collect|update|report)\s+(?:the\s+)?(?:output|results?|replacements?|wave|batch|frames?|qa).{0,50}(?:when|once|as\s+soon\s+as)\s+it\s+finishes|waiting\s+for\s+(?:wave|batch|render|clips?|images?|replacements?|subagent|background\s+task).{0,60}to\s+(?:finish|complete))\b/i
  );
  if (asyncWaitMatch) {
    return {
      shouldContinue: true,
      delaySec: 30,
      reason: `in-progress wait (${asyncWaitMatch[0].trim().slice(0, 48)})`,
    };
  }

  return { shouldContinue: false, delaySec: 0, reason: "" };
}

function killProcessTree(rootPid) {
  if (!rootPid || !Number.isFinite(Number(rootPid))) return;
  const pid = Number(rootPid);
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } catch {}
    return;
  }
  try {
    const out = spawnSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" });
    const childrenMap = new Map();
    for (const line of String(out.stdout || "").split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length === 2) {
        const p = Number(parts[0]);
        const pp = Number(parts[1]);
        if (Number.isFinite(p) && Number.isFinite(pp)) {
          if (!childrenMap.has(pp)) childrenMap.set(pp, []);
          childrenMap.get(pp).push(p);
        }
      }
    }
    const order = [];
    const visit = (p) => {
      for (const c of childrenMap.get(p) || []) visit(c);
      order.push(p);
    };
    visit(pid);
    for (const p of order) {
      try { process.kill(p, "SIGTERM"); } catch {}
    }
    setTimeout(() => {
      for (const p of order) {
        try { process.kill(p, "SIGKILL"); } catch {}
      }
    }, 1500);
  } catch {
    try { process.kill(pid, "SIGTERM"); } catch {}
  }
}

export function stopAgyTurn(linkedConversationId) {
  const convId = String(linkedConversationId || "").trim();
  if (!convId) return { stopped: false, clearedQueue: 0 };

  cancelledTurns.add(convId);
  setTimeout(() => cancelledTurns.delete(convId), 20000);

  let clearedQueue = 0;
  const followUps = perConvFollowUpQueue.get(convId);
  if (followUps && followUps.length > 0) {
    clearedQueue += followUps.length;
    perConvFollowUpQueue.delete(convId);
  }

  for (let i = pendingQueue.length - 1; i >= 0; i--) {
    if (pendingQueue[i]?.linkedConversationId === convId) {
      pendingQueue.splice(i, 1);
      clearedQueue++;
    }
  }

  const pendingAuto = activeAutoContinueTimers.get(convId);
  if (pendingAuto) {
    clearTimeout(pendingAuto.timer);
    activeAutoContinueTimers.delete(convId);
    console.log(`[agy] User requested STOP during auto-continue wait for ${convId}`);
    try {
      pendingAuto.onStopped?.();
    } catch {}
    return { stopped: true, clearedQueue };
  }

  const child = activeTurns.get(convId);
  if (child) {
    child._stoppedByUser = true;
    activeTurns.delete(convId);
    activeTurnLanes.delete(convId);
    console.log(`[agy] User requested STOP for ${convId} (pid=${child.pid}, clearedQueue=${clearedQueue})`);
    killProcessTree(child.pid);
    return { stopped: true, clearedQueue };
  }

  console.log(`[agy] User requested STOP for ${convId} (no spawned child yet; marked cancelled, clearedQueue=${clearedQueue})`);
  return { stopped: clearedQueue > 0, clearedQueue };
}
const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const MAX_CONCURRENT_TURNS = Math.max(1, Number.parseInt(process.env.MAX_CONCURRENT_TURNS || "4", 10) || 4);
const MAX_CONCURRENT_FAST_TURNS = Math.max(2, Number.parseInt(process.env.MAX_CONCURRENT_FAST_TURNS || "8", 10) || 8);
const MAX_CONCURRENT_FLOW_TURNS = Math.max(1, Number.parseInt(process.env.MAX_CONCURRENT_FLOW_TURNS || "3", 10) || 3);
const MAX_CONCURRENT_VIDEO_TURNS = Math.max(
  1,
  Number.parseInt(process.env.MAX_CONCURRENT_VIDEO_TURNS || String(MAX_CONCURRENT_TURNS), 10) || MAX_CONCURRENT_TURNS
);
const MAX_TOTAL_CONCURRENT_TURNS = Math.max(
  MAX_CONCURRENT_FAST_TURNS,
  Number.parseInt(process.env.MAX_TOTAL_CONCURRENT_TURNS || "12", 10) || 12
);
const LOW_PRIORITY_BUSY_DELAY_MS = Math.max(0, Number.parseInt(process.env.LOW_PRIORITY_BUSY_DELAY_MS || "25000", 10) || 25000);

export function classifyTurnLane({ isVideoExecutionTurn = true, effectiveFlowMode = false } = {}) {
  if (!isVideoExecutionTurn) return "FAST";
  if (effectiveFlowMode) return "FLOW";
  return "VIDEO";
}

export function getLaneLimit(lane) {
  if (lane === "FAST") return MAX_CONCURRENT_FAST_TURNS;
  if (lane === "FLOW") return MAX_CONCURRENT_FLOW_TURNS;
  return MAX_CONCURRENT_VIDEO_TURNS;
}

function countActiveInLane(lane) {
  let count = 0;
  for (const l of activeTurnLanes.values()) {
    if (l === lane) count++;
  }
  return count;
}

function canAdmitLane(lane) {
  if (activeTurns.size >= MAX_TOTAL_CONCURRENT_TURNS) return false;
  return countActiveInLane(lane) < getLaneLimit(lane);
}

function buildEncoderEnforcementNote(isFlow = false) {
  const gpuEncoder = String(process.env.SOCIAL_STUDIO_GPU_ENCODER || "h264_nvenc").trim().toLowerCase();
  if (gpuEncoder === "libx264") {
    return isFlow
      ? "3. MANDATORY GOOGLE COLAB GPU-FIRST LAW (FIRST PRIORITY — NEVER RENDER ON CLOUD VM CPU WHEN GPU IS ONLINE!): Check `studio-gpu status` FIRST. When Colab GPU (`NVIDIA L4`/`T4`) is online, **HARD BAN on hand-writing custom CPU `render_*.mjs`, `render_vox*.mjs`, `npx remotion render`, or ad-hoc CPU `ffmpeg` loops!** ALWAYS put ALL Remotion `[VOX_CUTIN]` scenes in `edit_blueprint.json` (`kind: \"remotion_scene\"`) and run `studio-edit run-now --blueprint edit_blueprint.json` (which AUTOMATICALLY offloads 100% of Remotion batches AND final `h264_nvenc` mastering to Colab GPU!). Local Cloud VM CPU (`libx264 -preset veryfast`) is ONLY a fallback when `studio-gpu status` reports `online: false`."
      : "3. MANDATORY GOOGLE COLAB GPU-FIRST LAW (FIRST PRIORITY — NEVER RENDER ON CLOUD VM CPU WHEN GPU IS ONLINE!): Check `studio-gpu status` FIRST. **HARD BAN on hand-writing custom CPU `render_*.mjs`, `npx remotion render`, or local CPU Blender/FFmpeg loops when Colab GPU is online!** ALWAYS run `studio-edit run-now --blueprint edit_blueprint.json` (automatically offloads EVERY Remotion scene via `REMOTION_BATCH` AND final `h264_nvenc` mastering to Colab L4/T4 GPU!) or `studio-gpu submit --type STUDIO_3D` for Pure-3D Blender scenes! Fall back to Cloud VM CPU ONLY if `studio-gpu status` reports `online: false`. SPEED LOCK: NEVER use heavy CSS `backdrop-filter: blur()` or large `filter: blur()`, and keep mobile fonts >= 28px.";
  }
  return isFlow
    ? "3. MULTI-TRACK V2 WORD-SYNCED CUTAWAYS, COLOR UNITY, DYNAMIC BGM/SFX & NVIDIA GPU 0: Keep Track V1+A1 unbroken (15ms audio crossfades) and layer Track V2 cutaways ABOVE V1 via `studio-multitrack-edit render --edl build/edit_timeline.json` with unified `color_grade` + subtle `film_grain` on **GPU 0 (`h264_nvenc -gpu 0`)**, dynamic per-scene BGM/SFX (`studio-audio-fetch`), and single-line cut-to-cut Roman Hinglish `.srt` (`studio-srt-gen`)."
    : "3. NVIDIA GPU 0 HARDWARE ENCODING (`h264_nvenc`): ALWAYS encode FFmpeg video edits/masters on **GPU 0** using `-c:v h264_nvenc -gpu 0 -preset p5 -rc vbr -cq 21 -b:v 0 -pix_fmt yuv420p -movflags +faststart` (fall back to `libx264 -crf 21` ONLY if NVENC fails).";
}

// Anti-drift context-rot protection for VIDEO and ANALYZE CLI sessions
// Note: A single VIDEO turn with visual QA screenshots embeds ~15-30 MB in SQLite, so keep DB caps realistic (45MB/90MB)
const VIDEO_SOFT_ROTATE_TURNS = Math.max(2, Number.parseInt(process.env.VIDEO_SOFT_ROTATE_TURNS || "6", 10) || 6);
const VIDEO_HARD_ROTATE_TURNS = Math.max(VIDEO_SOFT_ROTATE_TURNS + 2, Number.parseInt(process.env.VIDEO_HARD_ROTATE_TURNS || "12", 10) || 12);
const VIDEO_SOFT_ROTATE_DB_BYTES = Math.max(5_000_000, Number.parseInt(process.env.VIDEO_SOFT_ROTATE_DB_BYTES || String(45_000_000), 10) || 45_000_000);
const VIDEO_HARD_ROTATE_DB_BYTES = Math.max(VIDEO_SOFT_ROTATE_DB_BYTES + 10_000_000, Number.parseInt(process.env.VIDEO_HARD_ROTATE_DB_BYTES || String(90_000_000), 10) || 90_000_000);
const ANALYZE_MAX_TURNS = Math.max(4, Number.parseInt(process.env.ANALYZE_MAX_TURNS || "12", 10) || 12);

const VISUAL_EDIT_OR_FOLLOWUP_RE =
  /\b(continue|resume|fix|edit|change|improve|undo|upgrade|re-?render|remux|re-?encode|character|visuals?|animation|sound effect|sfx|bgm|music|voice|hindi text|remove text|text hatao|upload|drive|play|same video|this video|previous|above|current|isko|isme|upar wala|sudhar|hata kar|thoda|wahi|pura karo|0 credit|scene\s*\d+|scenes?\s*\d+|part\s*\d+|next\s+scene|remaining|batch|chapter|episode|agla|baki|aage)\b/i;

export function isLikelyVisualEditOrFollowUp(rawUserText = "") {
  const clean = String(rawUserText || "").trim();
  if (!clean) return false;
  // A pasted reference URL or brand-new multi-scene script title signals a NEW video, not a follow-up edit
  if (/https?:\/\/\S+/i.test(clean) && !/\b(continue|resume|pending|upar wala)\b/i.test(clean)) {
    return false;
  }
  if (/^\s*VIDEO\s+TITLE\s*:/im.test(clean) || /\bnew\s+(video|reel|short|topic)\b/i.test(clean)) {
    return false;
  }
  return VISUAL_EDIT_OR_FOLLOWUP_RE.test(clean);
}

export function getCliConversationDbSize(cliId) {
  if (!cliId) return 0;
  try {
    const dbPath = path.join(os.homedir(), ".gemini", "antigravity-cli", "conversations", `${cliId}.db`);
    if (fs.existsSync(dbPath)) {
      return fs.statSync(dbPath).size || 0;
    }
  } catch {
    // ignore stat errors
  }
  return 0;
}

export function shouldRotateWorkSession({
  kind = "VIDEO",
  sessionEntry = null,
  cliId = null,
  rawUserText = "",
  dbBytesOverride = null,
} = {}) {
  if (!cliId) return { rotate: false, reason: "already_fresh", turnCount: 0, dbBytes: 0 };
  const turnCount = Number(sessionEntry?.turnCount || 0);
  const dbBytes = dbBytesOverride !== null ? Number(dbBytesOverride) || 0 : getCliConversationDbSize(cliId);

  if (kind === "ANALYZE") {
    if (turnCount >= ANALYZE_MAX_TURNS || dbBytes >= VIDEO_SOFT_ROTATE_DB_BYTES) {
      return { rotate: true, reason: "analyze_cap", turnCount, dbBytes };
    }
    return { rotate: false, reason: "healthy", turnCount, dbBytes };
  }

  // VIDEO session: never let context bloat past hard cap; on new videos rotate cleanly at soft cap
  if (turnCount >= VIDEO_HARD_ROTATE_TURNS || dbBytes >= VIDEO_HARD_ROTATE_DB_BYTES) {
    return { rotate: true, reason: "video_hard_cap", turnCount, dbBytes };
  }
  const isEdit = isLikelyVisualEditOrFollowUp(rawUserText);
  if (!isEdit && (turnCount >= VIDEO_SOFT_ROTATE_TURNS || dbBytes >= VIDEO_SOFT_ROTATE_DB_BYTES)) {
    return { rotate: true, reason: "video_new_topic_refresh", turnCount, dbBytes };
  }
  return { rotate: false, reason: isEdit ? "active_edit_preserved" : "healthy", turnCount, dbBytes };
}

function listRecentProjectDirs(cwd, limit = 3) {
  try {
    return fs
      .readdirSync(cwd, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !/^(_?ref|_attachments|scripts|images|reference_templates|motion_graphics_engine|node_modules)$/i.test(d.name))
      .map((d) => {
        let mtime = 0;
        try {
          mtime = fs.statSync(path.join(cwd, d.name)).mtimeMs;
        } catch {}
        return { name: d.name, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit)
      .map((d) => d.name);
  } catch {
    return [];
  }
}

const FORBIDDEN_CWD_FRAGMENTS = [
  "\\windows\\",
  "\\program files",
  "\\pc-connector",
  "/etc/",
  "/root",
];

function isPathInsideRoot(childPath, rootPath) {
  const rel = path.relative(path.resolve(rootPath), path.resolve(childPath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function validateWorkspaceCwd(cwd) {
  const resolved = path.resolve(cwd);
  const lower = resolved.toLowerCase() + (resolved.endsWith(path.sep) ? "" : path.sep);
  for (const frag of FORBIDDEN_CWD_FRAGMENTS) {
    if (lower.includes(frag)) {
      return `Blocked unsafe workspace directory: ${resolved}`;
    }
  }
  const allowedRoot = (process.env.ALLOWED_WORKSPACE_ROOT || "").trim();
  if (allowedRoot && !isPathInsideRoot(resolved, allowedRoot)) {
    return `Workspace ${resolved} is outside ALLOWED_WORKSPACE_ROOT (${allowedRoot})`;
  }
  return null;
}

function buildChildEnv({
  ttsSessionToken = null,
  flowSessionToken = null,
  flowCdpUrl = "",
  flowConfig = null,
  maxVideoMinutes = 0,
  remainingCredits = 0,
  unlimitedCredits = false,
  elevenLabsConfig = null,
  vidiqConfig = null,
} = {}) {
  const env = { ...process.env };
  const proxyPort = process.env.TTS_PROXY_PORT || "4545";
  const safeMaxMins = Math.max(0, Number(maxVideoMinutes) || 0);
  env.SOCIAL_STUDIO_TTS_PROXY_URL = ttsSessionToken
    ? `http://127.0.0.1:${proxyPort}/session/${ttsSessionToken}`
    : `http://127.0.0.1:${proxyPort}`;
  const flowProxyPort = process.env.FLOW_PROXY_PORT || "4546";
  if (flowSessionToken && flowConfig?.enabled) {
    const strictImageOnly = Boolean(flowConfig.imageOnly);
    env.SOCIAL_STUDIO_FLOW_PROXY_URL = `http://127.0.0.1:${flowProxyPort}`;
    env.SOCIAL_STUDIO_FLOW_SESSION_TOKEN = flowSessionToken;
    env.SOCIAL_STUDIO_FLOW_IMAGE_ONLY = strictImageOnly ? "true" : "false";
    env.SOCIAL_STUDIO_FLOW_MODEL = strictImageOnly
      ? "NANO_BANANA_3_IMAGE_ONLY"
      : String(flowConfig.model || "VEO_3_1_LITE");
    env.SOCIAL_STUDIO_FLOW_MODEL_LABEL = strictImageOnly
      ? "Nano Banana 3 (Free Image Mode)"
      : String(flowConfig.modelLabel || "Veo 3.1-Lite");
    env.SOCIAL_STUDIO_FLOW_AUDIO_MODE = String(flowConfig.audioMode || "ELEVENLABS_VO");
    env.SOCIAL_STUDIO_FLOW_GEN_MODE = strictImageOnly
      ? "IMAGE_ONLY"
      : String(flowConfig.generationMode || "IMAGE_TO_VIDEO");
    env.SOCIAL_STUDIO_FLOW_DOWNLOAD_QUALITY =
      String(flowConfig.downloadQuality || "720P").toUpperCase() === "1080P" ? "1080P" : "720P";
    env.SOCIAL_STUDIO_FLOW_CREDITS_PER_SCENE = strictImageOnly
      ? "0"
      : String(flowConfig.creditsPerScene || 500);
    if (flowCdpUrl) {
      env.SOCIAL_STUDIO_FLOW_CDP_URL = flowCdpUrl;
    } else {
      delete env.SOCIAL_STUDIO_FLOW_CDP_URL;
    }
  } else {
    delete env.SOCIAL_STUDIO_FLOW_PROXY_URL;
    delete env.SOCIAL_STUDIO_FLOW_SESSION_TOKEN;
    delete env.SOCIAL_STUDIO_FLOW_IMAGE_ONLY;
    delete env.SOCIAL_STUDIO_FLOW_CDP_URL;
  }
  delete env.FLOW_BRIDGE_SECRET;
  delete env.FLOW_BRIDGE_URL;
  delete env.FLOW_BROWSER_CDP_URL;
  delete env.VIDIQ_API_KEY;
  delete env.SOCIAL_STUDIO_VIDIQ_API_KEY;
  delete env.SOCIAL_STUDIO_VIDIQ_MCP_URL;
  if (vidiqConfig && typeof vidiqConfig.apiKey === "string" && vidiqConfig.apiKey.trim()) {
    env.SOCIAL_STUDIO_VIDIQ_API_KEY = vidiqConfig.apiKey.trim();
  }
  env.SOCIAL_STUDIO_MAX_VIDEO_MINUTES = String(safeMaxMins);
  env.SOCIAL_STUDIO_REMAINING_CREDITS = unlimitedCredits
    ? "UNLIMITED"
    : String(Math.max(0, Math.floor(Number(remainingCredits) || 0)));
  const el = elevenLabsConfig && typeof elevenLabsConfig === "object" ? elevenLabsConfig : {};
  env.SOCIAL_STUDIO_ELEVENLABS_VOICE_ID = String(el.voiceId || "FZkK3TvQ0pjyDmT8fzIW");
  env.SOCIAL_STUDIO_ELEVENLABS_MODEL_ID = String(el.modelId || "eleven_v4");
  env.SOCIAL_STUDIO_ELEVENLABS_STABILITY = String(el.stability ?? 0.50);
  env.SOCIAL_STUDIO_ELEVENLABS_SIMILARITY_BOOST = String(el.similarityBoost ?? 0.85);
  env.SOCIAL_STUDIO_ELEVENLABS_STYLE = String(el.style ?? 0.30);
  env.SOCIAL_STUDIO_ELEVENLABS_SPEAKER_BOOST = el.useSpeakerBoost === false ? "false" : "true";
  env.SOCIAL_STUDIO_ELEVENLABS_OUTPUT_FORMAT = String(el.outputFormat || "mp3_44100_192");
  env.SOCIAL_STUDIO_ELEVENLABS_ENERGY = String(el.voiceEnergy || "HIGH_ENERGY");
  delete env.SERVER_WS_URL;
  if (process.env.STRIP_CONNECTOR_TOKEN === "true") {
    delete env.CONNECTOR_TOKEN;
  }
  // Always strip raw ELEVENLABS_API_KEY when TTS proxy is active, credits are metered, or duration cap is set,
  // forcing every ElevenLabs call through our validating loopback proxy.
  if (
    process.env.ENABLE_TTS_PROXY === "true" ||
    process.env.STRIP_ELEVENLABS_KEY === "true" ||
    !unlimitedCredits ||
    safeMaxMins > 0
  ) {
    delete env.ELEVENLABS_API_KEY;
  }
  return env;
}

function dispatchQueuedFollowUps(linkedConversationId) {
  const list = perConvFollowUpQueue.get(linkedConversationId);
  if (!list || list.length === 0) return;
  perConvFollowUpQueue.delete(linkedConversationId);

  const last = list[list.length - 1];
  const mergedAttachments = list.flatMap((item) =>
    Array.isArray(item.attachments) ? item.attachments : []
  );
  let mergedPrompt = last.prompt;
  if (list.length > 1) {
    // Preserve the wrapper prefix from the first prompt and combine all user requests cleanly
    const marker = "\nUser request: ";
    const firstPrefixIdx = list[0].prompt.lastIndexOf(marker);
    const prefix = firstPrefixIdx !== -1 ? list[0].prompt.slice(0, firstPrefixIdx + marker.length) : "";
    const bodies = list.map((item, idx) => {
      const mIdx = item.prompt.lastIndexOf(marker);
      const body = mIdx !== -1 ? item.prompt.slice(mIdx + marker.length).trim() : item.prompt.trim();
      return `${idx + 1}. ${body}`;
    });
    mergedPrompt = `${prefix}Follow-up instructions added while you were working:\n${bodies.join("\n")}`;
  }

  console.log(
    `[queue] Running ${list.length} queued follow-up prompt(s) for ${linkedConversationId} (requestId=${last.requestId})`
  );
  if (typeof last.onStatus === "function") {
    last.onStatus("Starting your queued follow-up...");
  }
  setTimeout(() => {
    runAgyTurn({
      ...last,
      prompt: mergedPrompt,
      attachments: mergedAttachments,
    }).catch((err) => {
      console.warn(`[queue] Failed to start queued follow-up for ${linkedConversationId}: ${err.message}`);
    });
  }, 500);
}

function drainQueue() {
  let startedAny = true;
  while (startedAny && pendingQueue.length > 0 && activeTurns.size < MAX_TOTAL_CONCURRENT_TURNS) {
    startedAny = false;
    const idx = pendingQueue.findIndex((item) => canAdmitLane(item.lane || "VIDEO"));
    if (idx === -1) break;
    const [next] = pendingQueue.splice(idx, 1);
    if (!next) break;
    startedAny = true;
    const lane = next.lane || "VIDEO";
    console.log(
      `[queue] Starting queued [${lane}] turn ${next.requestId} for ${next.linkedConversationId} (lane=${countActiveInLane(lane) + 1}/${getLaneLimit(lane)}, total=${activeTurns.size + 1}/${MAX_TOTAL_CONCURRENT_TURNS}, remaining=${pendingQueue.length})`
    );
    // Notify remaining queued jobs in the same lane of their updated position
    const sameLanePending = pendingQueue.filter((item) => (item.lane || "VIDEO") === lane);
    sameLanePending.forEach((item, pos) => {
      if (typeof item.onStatus === "function") {
        item.onStatus(`Queued (${lane} position #${pos + 1}) — waiting for studio slot...`);
      }
    });
    next.start();
  }
}

function loadSessionMap() {
  try {
    if (fs.existsSync(SESSION_MAP_PATH)) {
      return JSON.parse(fs.readFileSync(SESSION_MAP_PATH, "utf8"));
    }
  } catch {
    // ignore corrupt cache
  }
  return {};
}

function saveSessionMap(map) {
  try {
    fs.writeFileSync(SESSION_MAP_PATH, JSON.stringify(map, null, 2), "utf8");
  } catch (err) {
    console.warn("[agy] Failed to save .cli-sessions.json:", err.message);
  }
}

export function getMappedCliSession(linkedConversationId) {
  const map = loadSessionMap();
  return map[linkedConversationId] || null;
}

const trainingInFlight = new Set();
const activeTrainingKeys = new Set();

export function isTrainingActive(linkedConversationId) {
  return activeTrainingKeys.has(linkedConversationId);
}

export function isPure3dMotionTurn(promptText) {
  const text = String(promptText || "");
  if (!text.trim()) return false;
  // Explicit user override requesting 2D / Nano Banana / cartoon stills
  const explicit2d =
    /\b(2d\s+only|strict\s+2d|2d\s+cartoon|use\s+nano\s+banana|nano\s+banana\s+3\s+stills|luminous\s+editorial\s+2d|flow-2d-vox-documentary|flow-strict-2d-short|motion-simple-cartoon)\b/i.test(
      text
    );
  const explicitPure3dTemplate =
    /\b(motion-pure-3d-explainer|STUDIO_3D|studio-3d-engine|blender-cinema-photorealism|procedural-3d-explainer|V9\s+Universal\s+AAA\s+Pure-3D|universal_airport_runway|universal_aerial_flight|universal_water_crossing|universal_hero_showcase|universal_world_gis_map|vivek_s\d+|himsagar_|alp_s\d+|hudProfile.*universal_doc|L4_TURBO|T4_TURBO)\b/i.test(
      text
    );
  if (explicitPure3dTemplate) return true;
  if (explicit2d) return false;
  return /\b(pure[\s-]?3d|blender\s*4\.?5?|cycles\s+optix|logic[\s-]?lab\s+3d|3d\s+(train|locomotive|wap-?7|vande\s*bharat|bullet\s*train|maglev|railway|bridge|viaduct|airplane|aircraft|airport|flight|jet|rocket|spacecraft|ship|port|vessel|submarine|highway|expressway|dam|stadium|megastructure|engine|motor|cutaway|gis|satellite\s+map|route\s+map|explainer|documentary|cinema|blender|showcase|short|video|reel)|real\s+3d\s+glb|\.glb\s+3d)\b/i.test(
    text
  );
}

export function buildProductionAgentsMd({ brand, username, contentNiche, targetDir }) {
  const safeHandle = username || brand;
  const safeFilePrefix = (brand || safeHandle || "Studio").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Studio";
  const nicheLine = contentNiche ? `- **Content Niche**: ${contentNiche}\n` : "";
  return [
    `# ${brand} — Social Studio Motion Studio Production Constitution (\`AGENTS.md\`)`,
    "",
    "## 1. Brand Lock, Workspace Isolation & Per-Video Folder Structure (`./motion_studio/`)",
    `- **Channel**: **${brand}** (\`@${safeHandle}\`)`,
    ...(nicheLine ? [nicheLine.trimEnd()] : []),
    "- Brand 100% as **" + brand + "** everywhere (intro, badge, CTA, descriptions). Never leave placeholder or another channel's name anywhere.",
    `- **Locked Workspace Root**: Operate **strictly** inside your current studio directory (\`./\`, i.e. \`${targetDir}\`). NEVER read, modify, or delete files outside this workspace.`,
    "- Use **HyperFrames + GSAP** (PRIMARY viral editorial motion engine — read `.agents/skills/hyperframes/SKILL.md`, `gsap-core`, `motion-doctrine`, `cut-the-curve`, `seam-craft`, `vox-explainer`; run `hyperframes lint --json` + `hyperframes snapshot --no-browser-gpu` with `export NODE_OPTIONS=\"--dns-result-order=ipv4first\"` and `export HYPERFRAMES_BROWSER_PATH=\"/opt/remotion-studio/node_modules/.remotion/chrome-headless-shell/158.0.8127.2-remotion-v3/linux64/chrome-headless-shell-linux64/chrome-headless-shell\"`), **Remotion** (`node /opt/remotion-studio/render-studio.mjs`, read `/opt/remotion-studio/REMOTION_GUIDE.md`), **Manim** (for 3D Maths/Science/Geometry), `python3`, `ffmpeg`, and `ffprobe` directly from `PATH` (never hardcode Windows `C:\\` or `D:\\` paths, and NEVER draw crude `PIL.ImageDraw` boxes or static PowerPoint slides!).",
    "- **Scalable Per-Video Folder Structure (`./motion_studio/` — Same Step-by-Step & Preview Standard as Google Flow!)**:",
    "  Create ONE self-contained dated folder **`./motion_studio/<YYYY-MM>_<video_slug>/`** for EVERY new Motion Studio video (reusable brand overlays/BGM live in `./motion_studio/_shared_assets/`):",
    "  ```text",
    "  ./motion_studio/",
    "    ├── _shared_assets/                   # Channel-wide reusable BGM, intros, logos (never auto-uploaded)",
    "    └── <YYYY-MM>_<video_slug>/           # One isolated folder per Motion video",
    "        ├── script.md                     # Stage 1: Approved Scene -> Part spoken script (disk-locked!)",
    "        ├── bible.json                    # Stage 1: Visual theme palette, style/character sheets & backgrounds",
    "        ├── production_manifest.json      # Live 4-Stage & Scene -> Part tracker (studio_scope: \"MOTION\" — auto-read by Studio UI!)",
    "        ├── ingredients/                  # Stage 2: Style/character sheets (char_*.jpg, env_*.jpg) & scene preview stills (sXX_pYY_start.jpg) — NEVER DELETE!",
    "        ├── qa/                           # Stage 2 & 4: Preview & final 12-frame QA contact sheets (qa_characters_env.jpg, qa_sXX_starts.jpg, qa_master_12frames.jpg) — NEVER DELETE!",
    "        ├── audio/                        # Reusable ElevenLabs voice_dry_reusable.m4a + timings.json + BGM/SFX (0 credits on visual edits!) — NEVER DELETE!",
    "        ├── shorts/                       # Optional 2–4 Linked 9:16 Shorts (for 16:9 Long Videos -> Related Video Funnel; omit for Standalone Shorts!)",
    "        ├── thumbnails/                   # Optional 16:9 YouTube Thumbnail (for 16:9 Remotion Long Videos -> Front Preview + Drive sync!)",
    "        ├── build/                        # Temp scene clips & silent renders (cleaned after verified master; NEVER put QA sheets here!)",
    "        ├── scripts/                      # Reusable Remotion/Manim/FFmpeg Python/JS build scripts",
    "        └── output/                       # ONLY folder auto-uploaded to Motion Google Drive! e.g. " + safeFilePrefix + "_<Video_Title>_16x9.mp4 or _9x16.mp4",
    "  ```",
    "- **FULL REMOTION 4 LONG (`16:9`) + SHORT (`9:16`) SUPPORT (LINKED OR STANDALONE!)**:",
    "  - **16:9 Remotion Long Video (`1920x1080`, `30fps`, `8–15 min` default)**: Create `./motion_studio/<YYYY-MM>_<video_slug>/` with `\"studio_scope\": \"MOTION\"`, `\"video_kind\": \"LONG\"`, `\"aspect_ratio\": \"16:9\"`, `\"engine\": \"REMOTION\"`, `\"linked_long_project\": null` in `production_manifest.json`. Build Rich Remotion 4 editorial scenes (`raw/remotion_app/`) + `studio-edit` V6 GPU 0 mastering + optional 16:9 YouTube Thumbnail in `thumbnails/` or `final/`!",
    "  - **Linked 9:16 Short (Attached to a 16:9 Long Video)**: Save strictly inside `./motion_studio/<parent_long_slug>/shorts/short_01..04/` (and set `\"video_kind\": \"SHORT\"`, `\"aspect_ratio\": \"9:16\"`, `\"linked_long_project\": \"<parent_long_slug>\"` in its manifest) so it stays grouped under its parent Long Video in the Studio UI & `07_Linked_Shorts/` on Drive!",
    "  - **Standalone 9:16 Short (Independent — NOT linked to any Long Video)**: Save as its own top-level folder `./motion_studio/<YYYY-MM>_<short_slug>/` with `\"studio_scope\": \"MOTION\"`, `\"video_kind\": \"SHORT\"`, `\"aspect_ratio\": \"9:16\"`, `\"linked_long_project\": null` in `production_manifest.json`!",
    "- **PERMANENT PRESERVATION RULE**: **NEVER delete `ingredients/`, `qa/`, or `audio/`** (and keep `subtitles/` permanently too)! Keeping them powers instant **Sheets / QA / Drive Folder** previews in Social Studio UI AND enables **0-ElevenLabs-credit visual re-edits**.",
    "- **MASTER CONTINUITY v4 & DYNAMIC AUDIO LOCK**: Read `.agents/skills/master-continuity-production/SKILL.md`! When recurring characters or rooms appear, lock **2-Tier Sheets** (`CH01..N` full-body portraits → `CH00` `100-180cm` height-scale lineup + `CH01..N` 5-angle turnarounds + `LOC01..N` empty location plates inside `_shared_assets/` for series reuse) + per-scene `sXX_master_ref01.png` anchor + `_AR`/`_BR`/`_MG` shot tags + non-destructive Safe Area Grid QC (`studio-qc-grid check ingredients/ --out qa/qa_grid_safe_area.jpg`). NEVER repeat one constant BGM or constant SFX across videos — fetch fresh mood-matched BGM & bespoke per-scene SFX via `studio-audio-fetch bgm` / `studio-audio-fetch sfx` (powered by CC0 Openverse/FreePD + ElevenLabs `/v1/sound-generation`)! Generate validated single-line cut-to-cut Roman Hinglish `.srt` (`<= 30` chars, `₹` Indian commas, `0` gaps) in `subtitles/` via `studio-srt-gen` (and clean translucent dark-pill burn-in on `9:16` Shorts/Episodes by default).",
    "",
    "## 2. Mandatory 4-Stage Step-by-Step Pipeline (Live Progress Bar & Same Preview Style)",
    "- **STAGE 1 — Script, Visual Theme Bible & Live Manifest (`0` Credits)**:",
    "  - Create `./motion_studio/<YYYY-MM>_<video_slug>/{ingredients,qa,audio,build,scripts,output}`.",
    "  - Disk-lock `script.md` organized cleanly as `Scene 01..N` -> `Part X.Y` (matching the Studio UI Scene -> Part hierarchy), lock `bible.json` (visual theme, palette, typography, recurring characters/icons/backgrounds), and write **`production_manifest.json`** with `\"studio_scope\": \"MOTION\"`, `\"video_kind\": \"LONG\"` (for 16:9 Remotion Long Videos) or `\"SHORT\"` (for 9:16 Shorts), `\"linked_long_project\": \"<parent_slug>\"` (for linked Shorts) or `null` (for standalone Shorts & Long Videos), `\"engine\": \"REMOTION\"`, `title_hi`, `story_slug`, `format` (`16:9 (1920x1080, 30fps)` or `9:16 (1080x1920, 30fps)`), `total_scenes_planned`, `total_parts_planned`, `characters`, `environments`, `scenes`, and `parts`.",
    "- **STAGE 2 — Visual Engine Selection (STRICT SEPARATION — NEVER USE 2D NANO BANANA FOR PURE-3D VIDEOS!)**:",
    "  - **ENGINE A — PURE-3D BLENDER 4.5 CINEMA (`studio-3d-engine` V9 on Colab GPU — MANDATORY FOR ALL 3D / TRAIN / PLANE / SHIP / ROCKET / BRIDGE / GIS MAP / CUTAWAY VIDEOS!):** **HARD BAN on `Nano Banana 3`, `image-generator` 2D stills, `flow-browser`, or flat Remotion slideshows!** Read `/workspace/_shared_skills/blender-cinema-photorealism/SKILL.md` + `/workspace/_shared_skills/procedural-3d-explainer/SKILL.md`, inspect `/workspace/studio-3d-engine/templates/blueprint_airport_aviation_example.json`, search 8,529 offline CC0 `.glb` models (`python3 /workspace/studio-3d-engine/cli.py search-assets --query \"<topic>\"` & `--presets`) + verified 225k-poly WAP-7 locomotive/LHB coaches + 62 built-in scene plugins (`universal_*`, `vivek_*`, `loco_pilot_*`, `himsagar_*`), write `blueprint.json`, run Stage 2/3 QA on Colab GPU via **`studio-gpu submit --type STUDIO_3D --project <dir> --blueprint blueprint.json --mode qa --render-engine AUTO`**, visually verify `qa/qa_*_cinema_grid.jpg`, then render the full 3D video via **`studio-gpu submit --type STUDIO_3D --project <dir> --blueprint blueprint.json --mode render --render-engine AUTO`** into `output/`!",
    "  - **ENGINE B — 2D Editorial Motion Graphics ONLY (Full-Bleed Colorful `Nano Banana 3` AI Visuals + Remotion 4 / HyperFrames — `0` Credits, HARD BAN ON SVG STICK FIGURES & Static SaaS Boxes!):** Use ONLY for 2D/editorial/cartoon explainers (NEVER Pure-3D!): generate genuine AI-illustrated full-bleed `9:16` / `16:9` colorful scene plates & character cutouts (`ingredients/char_*.png`/`*.jpg`, `ingredients/env_*.jpg`, `ingredients/sXX_pYY_start.jpg`) using Google Flow Web (`flow-browser` MCP at `https://flow.google.com/` strictly in **FREE Image mode: `Image` | `Nano Banana 3` ALWAYS | matching `9:16` or `16:9` | `x1` | `0` credits** — NEVER `Nano Banana 2.1`, NEVER paid Video/Veo/Omni!) or `image-generator` (1–2 at a time), stitch permanent contact sheets into `qa/qa_characters_env.jpg` & `qa/qa_sXX_starts.jpg`, and update `production_manifest.json`.",
    "  - **HARD PROHIBITIONS & `@polityinmotion` EVERY-WORD / EVERY-SECOND KINETIC MOTION LAW (ZERO `> 1.5s` STATIC HOLDS!):** NEVER hand-code human characters as crude React/SVG `<circle>`/`<rect>`/`<path>` stick figures or puppets, NEVER build flat static SaaS/PowerPoint boxes, and NEVER hold a plain photo/card still for `3–5s` while voiceover plays! Treat `Nano Banana 3` visuals & cutouts strictly as the living base layer inside **HyperFrames + GSAP** / Remotion and choreograph a **distinct word-synced kinetic motion-graphic event every `0.6s–1.2s` (`>= 0.85` timed visual beats/sec = `40–55+` kinetic events per 50s Short!)** directly anchored to `audio/timings.json` `words[]` timestamps: kinetic 1–3 word punch badges popping on the exact spoken keyword, animated SVG arrows/curves drawing via `stroke-dashoffset`/`evolvePath`, yellow/accent felt highlighter sweeps, dead-center hand-drawn crimson circles, live count-up numbers, animated comparison bars/donut charts, floating icon/pill callouts, slamming rubber stamps with 2-frame recoil, continuous camera zoom/parallax + character breathing, and velocity-matched **LEFT whip cuts** (`power4.in`/`power4.out`) — programmatically audit max visual gap `<= 1.3s` BEFORE rendering!",
    "- **STAGE 3 — Review Gate (Pause When Requested or Long-Form)**:",
    "  - If the creator asked for previews first / step-by-step approval, or for multi-scene long-form Motion projects (`> 2 min` without explicit direct-render instruction), PAUSE after Stage 2 previews & QA sheets so the creator can inspect & click **Approve Sheets** before spending ElevenLabs TTS credits. For standard direct-render Reels/Shorts, mark Stage 3 approved and proceed straight to Stage 4 while still preserving all `ingredients/` & `qa/` previews!",
    "- **STAGE 4 — Reusable Voiceover, Word-Synced Motion Render, Broadcast Master & 12-Frame QA**:",
    "  - Update `production_manifest.json` continuously (`in_progress` -> `completed`, `qa_passed: true`) as each scene/part completes so the Studio UI progress bar tracks live progress.",
    "",
    "## 3. ElevenLabs Voiceover & Zero-Clipping Audio Lock (Mandatory)",
    "- Always generate Hindi/Hinglish voiceovers via **ElevenLabs** reading active creator settings from `os.environ.get(\"SOCIAL_STUDIO_ELEVENLABS_VOICE_ID\", \"FZkK3TvQ0pjyDmT8fzIW\")`, `SOCIAL_STUDIO_ELEVENLABS_MODEL_ID` (default `eleven_v4`), `SOCIAL_STUDIO_ELEVENLABS_STABILITY` (default `0.50` / `50%`), `SOCIAL_STUDIO_ELEVENLABS_SIMILARITY_BOOST` (default `0.85` / `85%`), `SOCIAL_STUDIO_ELEVENLABS_ENERGY` (default `HIGH_ENERGY`), and `SOCIAL_STUDIO_ELEVENLABS_OUTPUT_FORMAT` (`mp3_44100_192`). On `eleven_v4*` models send ONLY `stability` & `similarity_boost` in `voice_settings` (omit deprecated `style`/`use_speaker_boost`); the proxy enforces creator overrides & Voice Energy (`HIGH_ENERGY` auto-applies `[excited]` on v4; never put bracketed tags on legacy v2/v2.5 models).",
    "- **MANDATORY TTS Proxy & Video Duration Validation**: Always call `os.environ[\"SOCIAL_STUDIO_TTS_PROXY_URL\"]` (`POST {SOCIAL_STUDIO_TTS_PROXY_URL}/v1/text-to-speech/<voice_id>?output_format=mp3_44100_192`) — NEVER hardcode API keys or bypass the proxy. Check `os.environ.get(\"SOCIAL_STUDIO_MAX_VIDEO_MINUTES\", \"0\")`: if `> 0` (e.g. `3` for `0-3 min` accounts), NEVER generate scripts/audio longer than that cap; if ElevenLabs returns HTTP `403` (`VIDEO_DURATION_LIMIT_EXCEEDED`), STOP immediately and reply: `You can't generate long video. Your account is currently allowed for 0-<N> min videos only. Please contact Admin to enable longer videos.`",
    "- **VOICEOVER REUSE FOR VISUAL EDITS (0 CREDITS)**: Studio Credits deduct 1:1 ONLY when ElevenLabs TTS is called. Always save reusable voiceover in `audio/voice_dry_reusable.m4a` + `audio/timings.json`. Whenever the creator asks to improve, fix, or redesign visuals/animations/colors/text/layout WITHOUT changing the spoken voiceover script, ALWAYS reuse `audio/voice_dry_reusable.m4a` (or extract from the previous `output/*.mp4`) — NEVER re-call ElevenLabs TTS for visual-only edits!",
    "- Write TTS voiceover scripts in **100% Pure Devanagari Hindi** (follow `GEMINI.md` strictly: transliterate acronyms, English words, and numbers phonetically in Devanagari).",
    "- **MANDATORY ZERO-DEAD-PAUSE VOICEOVER CUTTING (`studio-pause-cut` / `auto-editor` — `@polityinmotion` Ultra-Tight Pacing!):** ElevenLabs `eleven_v4` naturally inserts sluggish `0.15s–0.90s` dead silences & quiet breaths at punctuation and clip ends that hurt Shorts retention. Before rendering animations, ALWAYS run `studio-pause-cut audio <raw_clip> <tight_clip.wav> --remap-json <remap.json>` (defaults: adaptive `p85 - 17.5 dB` breath-reject threshold, `--min-pause 0.08 --max-pause 0.0 --pre-margin 0.018 --post-margin 0.022 --xfade 0.010` true overlap-add crossfade!) on every voiceover clip + `studio-pause-cut timings` to remap `audio/timings.json`, and keep inter-scene gaps ultra-tight at **`0.02s–0.05s`** (`0` gaps `>= 0.14s`, zero clicks, zero clipped consonants; `auto-editor` is also installed in PATH for tightening finished/Flow video clips!). Master audio with `dynaudnorm` / two-pass `loudnorm` (never single-pass clipping limiters), verifying integrated loudness **`-16` to `-14 LUFS`**, `max_volume <= -1.0 dB`, and `0` samples at `0 dB`.",
    "- **REAL `CC0` STEREO FOLEY (`SFX_FOLEY_V2` — HARD BAN ON SYNTHETIC PYTHON `np.sin()` BEEPS/NOISE!):** Layer the real `CC0` stereo Foley WAVs from `./motion_studio/_shared_assets/sfx_foley_v2/` (`sfx_whip.wav`, `sfx_marker.wav`, `sfx_stamp.wav`, `sfx_card.wav`, `sfx_circle.wav`, `sfx_shutter.wav`, `sfx_type.wav`) synced 1 frame after each visual impact + subtle ducked `CC0`/licensed BGM (`-24` to `-26 dB` under voice) — NEVER generate harsh numpy sine beeps or white-noise static!",
    "",
    "## 4. Strict 1.0x Natural Speed, Build Isolation & Permanent 12-Frame Visual QA",
    "- **NEVER apply speed-up or pitch-warping filters** (`atempo`, non-1.0 `setpts`, or crude FFmpeg `silenceremove` that clips consonants are forbidden). Keep spoken words at **100% authentic 1.0x speed**, and remove ALL dead pauses cleanly using **`studio-pause-cut`** (pre-render audio + `timings.json` remap) or **`auto-editor`** (post-render video clips) so ZERO `> 0.14s` dead silences survive!",
    "- Preserve ElevenLabs Devanagari Hindi voiceovers at **100% authentic 1.0x conversational tempo** (`44100 Hz` stereo, zero pitch shift).",
    "- Programmatically verify via `ffprobe` on every final `.mp4` that video FPS is strictly `30/1`, audio stream is present (AAC `44100/48000 Hz`), resolution is `1080x1920` (9:16) or `1920x1080` (16:9), `0` decode errors, and `abs(video_dur - audio_dur) <= 0.10s`.",
    "- **NEVER save intermediate or silent `.mp4` files** (like `video_silent.mp4`, scene clips, or Manim renders) inside `output/`! Put ALL intermediate files, Manim media, raw audio, and `video_silent.mp4` strictly inside `build/`.",
    "- Render modular scenes frame-synced to `audio/timings.json` with crisp `9:16` Shorts safe margins (`x = 64..940`, `y = 190..1540` — 100% clear of Shorts/Reels top, right, and bottom HUDs) and punchy minimal English/Hinglish on-screen headers (keep long Hindi narration strictly in voiceover).",
    "- Before writing the final muxed `.mp4` to `output/`, extract and visually inspect a **12-frame Master QA contact sheet saved permanently at `qa/qa_master_12frames.jpg`** to confirm zero text overlaps, clean typography, and smooth layout.",
    "- **NVIDIA GPU 0 (`h264_nvenc`) HARDWARE VIDEO EDITING LOCK**: ALWAYS use **GPU 0 (`NVIDIA GeForce RTX 3050 6GB`)** hardware NVENC encoding (`-c:v h264_nvenc -gpu 0 -preset p5 -rc vbr -cq 21 -b:v 0 -pix_fmt yuv420p -movflags +faststart`) for ALL FFmpeg video assembly, scaling, subtitle burn-in, and final mastering (5–10x faster than CPU `libx264`! Fall back to `-c:v libx264 -crf 21` ONLY if `h264_nvenc` probe fails).",
    "- **CENTRALIZED SOLID VIDEO EDITING ENGINE (`studio-edit` V6 — MANDATORY):** NEVER hand-write ad-hoc FFmpeg stitching, overlay, audio-mix, or color-grade scripts per video. Always organize EVERY project via `studio-edit init` into separated `raw/` folders (`raw/a_roll/`, `raw/b_roll/`, `raw/remotion_app/` [prefer Rich Remotion 4 over plain Manim!], `raw/manim/`, `raw/images/` [`cutouts/`, `illus/`, `frames/`], `raw/icons/`, `raw/emojis/`, `raw/overlays/`, `raw/audio/{voice,bgm,sfx}/`), reuse shared `/workspace/_shared_assets/{emojis_3d,icons_editorial,overlays_broadcast}` + `/workspace/_shared_audio/{sfx_movement_v4,bgm_library}`, build `edit_blueprint.json` (7 pillars + 2x `top_overlay`, `keyframes[]`, `icon_emoji_pop`, `cutout_callout`, `auto_track`, `parallax_25d`, zero-drift dry-voice 3-Act `bgm_acts` + 1:1 `sfx_template` `movement_sfx_v4`, `-14.6 LUFS`), run `studio-edit validate` (check `watch_speed` score!) -> `studio-edit submit --priority normal`, and visually inspect `qa/qa_master_12frames.jpg`! Read `/workspace/_shared_skills/studio-edit-engine/SKILL.md`.",
    "- Write **ONLY** the final audio-muxed, verified `.mp4` into `./motion_studio/<YYYY-MM>_<video_slug>/output/" + safeFilePrefix + "_<Descriptive_Title>.mp4`.",
    "",
    "## 5. Google Drive Storage, Local Cleanup & Clean Replies",
    "- **Google Drive is Primary (Never mention Cloudflare R2):** Once the final audio-muxed `.mp4` lands in `./motion_studio/<YYYY-MM>_<video_slug>/output/`, Social Studio automatically uploads it to the creator's connected Motion Google Drive (`Social Studio/<YYYY-MM>_<video_slug>/06_Final_Video/`) alongside synced `qa/` sheets, `ingredients/` previews, `script.md`, and `bible.json`, and cleans up the local `.mp4` copy.",
    "- After final render verification, delete ONLY heavy disposable temp caches (`build/`, `media/`, `partial_movie_files/`, `__pycache__/`, `temp_refs/`) while **permanently keeping `script.md`, `bible.json`, `production_manifest.json`, `ingredients/`, `qa/`, `audio/`, `scripts/`, `AGENTS.md`, and `GEMINI.md`**.",
    "- Reply in clear, friendly Hinglish/English with a concise summary + ready-to-copy **Title**, **Description**, **Hashtags**, and **Tags** inside fenced ```text code blocks (no `<` or `>` in YouTube metadata). NEVER reveal local file paths, `.env` values, API keys, tokens, or raw logs.",
    "",
    "## 6. STRICT 2025–2026 YouTube, Facebook & Instagram YPP Monetization & Policy Guardrails",
    "- **July 15, 2025 Inauthentic & Reused Content Shield:** Every video must deliver original analytical/creative value, varied motion layouts across scenes, and custom visuals — never repetitive templated dumps or unedited copied clips/audio/watermarks. Permanently preserve `script.md`, `bible.json`, `production_manifest.json`, `ingredients/`, `qa/`, and `audio/` as YPP human-authorship proof.",
    "- **COPPA & Audience Lock (`Not Made for Kids` for 13+/General Channels):** Set `madeForKids: false` for general/education/career/family channels and ban `#kids`/`#cartoonforkids` spam tags.",
    "- **Metadata Hygiene & Explicit Policy Card:** Use punchy Green `$` advertiser-safe Titles (`#shorts` ONLY on `9:16` Shorts `<60s`; strictly **ZERO `#shorts`** on `16:9` long-form; zero `<`/`>`), Description with relevant Disclaimer + `4–6` hashtags max, `12–15` Tags, AND output/pass all 4 explicit YouTube policy fields (`categoryId`, `defaultLanguage`, `madeForKids`, `containsSyntheticMedia` — `false` for stylized 2D/editorial motion graphics, `true` whenever photorealistic AI humans/events appear). Call `vidiq` MCP SEO tools if linked.",
    "- **No Engagement-Bait Spam & Natural Cadence:** Use genuine binary debate/quiz/homework CTAs and space uploads naturally (`1–3` high-quality Shorts/Reels/day); never self-watch your own uploads.",
    "",
    "## 7. Dedicated Tab Roles (3-Chat Architecture)",
    "- **Video Studio (`VIDEO`)**: Full 4-Stage Motion Studio production inside `./motion_studio/<YYYY-MM>_<video_slug>/` (`script.md`, `bible.json`, live `production_manifest.json` with `\"studio_scope\": \"MOTION\"`, permanent `ingredients/` + `qa/` + `audio/`) + **HyperFrames + GSAP** (primary), Remotion (`/opt/remotion-studio/render-studio.mjs`), or Manim word-synced visuals matched to `audio/timings.json` + `SFX_FOLEY_V2` real `CC0` Foley + permanent `qa/qa_master_12frames.jpg` + single contiguous `30fps` `.mp4` into `output/` + YPP-safe SEO metadata & Policy Upload Card.",
    "- **Script & Analyze (`ANALYZE`)**: Inspect reference YouTube URLs FIRST via **`studio-yt-inspect \"<youtube_url>\"`** (`0` credits — official YouTube Data API v3 + signed-in caption transcript reader; never fail on local `browser` / `DevToolsActivePort`!), and non-YouTube Reels via `yt-dlp` / `ffmpeg` inside `./temp_refs/` (delete `./temp_refs/` right after), audit 0–3s hook/pacing, and deliver **3 Viral A/B Hooks + a clean Scene-by-Scene → Part-by-Part (`Scene 01` -> `Part 1.1`, `Part 1.2`, ...) Pure Devanagari spoken script ONLY** (do NOT write visual/animation/layout cues unless explicitly requested — Video Studio designs line-by-line word-synced visuals after script approval). NEVER render `.mp4` or call ElevenLabs TTS in Analyze (0 credits).",
    "- **Prompt Engineer (`PROMPT_ENGINEER`)**: Strictly prompt-rewriting ONLY — output ONLY the upgraded prompt text, NEVER run commands, edit files, upload videos, or ask questions.",
    "",
  ].join("\n");
}

function buildProductionViralScriptPlaybookMd({ brand, contentNiche }) {
  const nicheLine = contentNiche ? `- **Channel Niche:** ${contentNiche}\n` : "";
  return [
    `# ${brand} — Viral Scriptwriter Engine v2 Playbook (\`VIRAL_SCRIPT_PLAYBOOK.md\`)`,
    "",
    `> **MANDATORY FOR \`ANALYZE\` & \`FLOW_ANALYZE\` (${brand}):** Read this playbook BEFORE drafting ANY Short or Long-Form script.`,
    ...(nicheLine ? [nicheLine.trimEnd()] : []),
    "",
    "## 1. Packaging & 3 Viral Angles Gate FIRST",
    "- Pitch **3 High-CTR Angles** (Myth-Bust / Shocking Truth, Hidden Rule / Trap, Ascending Showdown / Mystery — using 0-credit `vidiq` MCP tools first if linked) and lock the strongest Click + Curiosity Gap + `0–3s` Hook BEFORE Scene 1.",
    "",
    "## 2. Mandatory 3-Pass Internal Script Pipeline (NEVER Ship Pass 1!)",
    "- **Pass 1 (Human Conversational Draft):** Short `6–12` word spoken sentences, natural Indian rhythm, vivid specifics.",
    "- **Pass 2 (Ruthless Retention Critic Self-Rewrite):**",
    "  1. **Hard AI-Slop Blacklist:** ZERO `\"क्या आपको पता है?\"`, `\"चलिए जानते हैं\"`, `\"दोस्तों आज हम जानेंगे\"`, `\"नंबर एक पर है...\"`, `\"एक समय की बात है\"`, `\"शानदार\"`, `\"प्रतिष्ठित\"`, `\"अन्य सुविधाएँ\"`, `\"तो दोस्तों\"`, or `\"स्वागत है हमारे चैनल में\"`.",
    "  2. **Open Loop + Strict Ascending Escalation:** Create an unresolved curiosity gap in `0:00–0:07`, climb strictly LOWEST -> HIGHEST / SETUP -> TWIST (NEVER spoil #1 early!), and inject a real micro-loop or contrast every `8–12s` (Shorts) or `60–90s` (Long-Form).",
    "  3. **Concrete Detail Rule:** Replace every vague adjective with 1 real verified number, trap, perk, or sensory image.",
    "  4. **Tight Shorts Runtime:** Keep `9:16` Shorts strictly `38–58s` (`90–138` spoken words MAX) and end with a **Binary 1-Word Debate / Challenge CTA** (`\"पावर या पैसा?\"`, `\"हाँ या ना?\"`).",
    "- **Pass 3 (Pure Devanagari ElevenLabs Polish):** Convert English words, acronyms, and numbers into natural Pure Devanagari (`GEMINI.md`) ONLY AFTER Pass 2 passes every retention gate.",
    "",
    "## 3. Mandatory 5-Line Viral Retention Scoreboard",
    "Print after every script: `0–3s Hook Shock /10`, `Open-Loop & Escalation /10`, `Zero AI-Slop Audit: PASS`, `Concrete Proof Density`, and `Debate CTA & Est. Runtime`.",
    "",
  ].join("\n");
}

function buildProductionGeminiMd() {
  return [
    "# Hindi Voiceover & ElevenLabs Transliteration Rules (Strict)",
    "",
    "## 1. 100% Pure Devanagari Hindi for ElevenLabs TTS",
    "- Whenever generating Hindi/Hinglish voiceovers via **ElevenLabs** (default `eleven_v4` with `stability=0.50`, `similarity_boost=0.85`, `HIGH_ENERGY`, or the creator's configured model), write **100% of the spoken payload in Pure Devanagari Hindi script** — never leave English words, numbers, brand names, or acronyms in Latin letters inside the TTS payload.",
    "- Transliterate acronyms and common English words phonetically in Devanagari with clear spacing for natural Indian pronunciation:",
    "  - `CBSE` -> `सी बी एस ई` | `NCERT` -> `एन सी ई आर टी` | `SSC` -> `एस एस सी`",
    "  - `RRB` -> `आर आर बी` | `UPSC` -> `यू पी एस सी` | `NDA` -> `एन डी ए` | `IIT` -> `आई आई टी`",
    "  - `BPT` -> `बी पी टी` | `LHS` -> `एल एच एस` | `RHS` -> `आर एच एस` | `AI` -> `ए आई`",
    "  - `Board Exam` -> `बोर्ड एग्जाम` | `Maths` -> `मैथ्स` | `Marks` -> `मार्क्स` | `Repeat` -> `रिपीट`",
    "  - `Short` / `Reel` -> `शॉर्ट` / `रील` | `Follow` -> `फॉलो` | `Save` -> `सेव`",
    "- Spell numbers in natural spoken Hindi Devanagari (`25` -> `पच्चीस`, `28` -> `अट्ठाईस`, `10` -> `दस`, `100%` -> `सौ परसेंट`).",
    "- Use commas (`,`), Devanagari purna viram (`।`), and short natural clauses to keep pacing crisp and expressive at **1.0x natural speed** (zero `atempo` speed-up).",
    "",
    "## 2. On-Screen Text vs Voiceover Split",
    "- Keep **on-screen visuals & titles** crisp, minimal English/numbers (bold geometric fonts, safe margins) while keeping **voiceover** 100% Pure Devanagari Hindi.",
    "",
  ].join("\n");
}

/**
 * Generates a universal, style-agnostic (2D, 3D Pixar/CGI, Photorealistic Cinematic, Anime,
 * Documentary, Original IP) Google Flow Studio Constitution (`FLOW_AGENTS.md`) distilled from
 * Social Studio's battle-tested 12-minute broadcast production pipeline.
 * Works seamlessly for BOTH 16:9 Long-Form YouTube films (default) and 9:16 Vertical Shorts/Reels.
 */
export function buildProductionFlowAgentsMd({ brand, username, contentNiche, targetDir }) {
  const safeBrand = (brand || username || "Creator Studio").trim();
  const safeHandle = (username || safeBrand).trim();
  const safeDir = targetDir || "./";
  const safeFilePrefix = safeBrand.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Studio";
  const nicheLine = contentNiche ? `- **Channel Niche / Theme**: ${contentNiche}` : "- **Channel Niche / Theme**: Universal multi-genre storytelling & creator videos";

  return [
    `# ${safeBrand} — Universal Google Flow Production Constitution (\`FLOW_AGENTS.md\`)`,
    "",
    `> **SCOPE OVERRIDE (GOOGLE FLOW CHATS ONLY):** This constitution governs ONLY **${safeBrand}**'s 3 Google Flow Studio chats (\`FLOW_PROMPT\`, \`FLOW_ANALYZE\`, \`FLOW_VIDEO\`). Motion Studio chats continue to follow \`AGENTS.md\` untouched.`,
    "",
    "---",
    "",
    "## 1. Universal Brand Lock, Flexible Format & Style-Agnostic Art Direction",
    `- **Channel Brand (STRICT BRAND LOCK)**: **${safeBrand}** (\`@${safeHandle}\`). Brand 100% as **${safeBrand}** everywhere (Opening Disclaimer, closing Subscribe CTA, Closing End-Card, output filenames \`${safeFilePrefix}_<Video_Title>_16x9.mp4\`, and YouTube/social metadata). **NEVER leak placeholder names or any other channel's brand** anywhere in video, audio, filenames, or metadata!`,
    nicheLine,
    `- **Locked Workspace Root**: Operate strictly inside \`${safeDir}\`. Isolate ALL Google Flow projects inside \`./google_flow/\` — NEVER mix into Motion Studio's \`./output/\`.`,
    "- **Flexible Aspect Ratio & High-APV Growth Runtime (Adapts Automatically to User Request)**:",
    "  - **Long-Form YouTube Default (`16:9` Widescreen — `1920x1080`, `30 fps`, H.264 + AAC `+faststart`)**: Target **`10 to 14 minutes`** (`12–17` Scenes × `6` sequential 8s Parts = `72–102` clips, plus `2` separate Instant-`0:00` Viral Hook clips `hook_p01`–`hook_p02`!) — crosses YouTube's `8:00` mid-roll gate while maximizing Average Percentage Viewed (APV) and 4,000h watch time! *(Stretch to `15–25 min` ONLY when explicitly requested.)*",
    "  - **Linked vs Standalone `9:16` Shorts (`1080x1920`, `30fps`)**:",
    "    - **Linked Shorts Funnel (`2–4` Hero Shorts MAX attached to a `16:9` parent episode):** Save strictly inside `./google_flow/<parent_long_slug>/shorts/short_XX/` with `\"video_kind\": \"SHORT\"` and `\"linked_long_project\": \"<parent_long_slug>\"`, using the **EXACT SAME unified visual palette** as the `16:9` master and linked via YouTube Studio's **`Related Video`** field!",
    "    - **Standalone `9:16` Short (Independent — NOT linked to any Long Video):** When the creator wants a standalone 9:16 Short/Reel, create its own clean folder `./google_flow/<YYYY-MM>_<short_slug>/` with `\"video_kind\": \"SHORT\"`, `\"aspect_ratio\": \"9:16\"`, and `\"linked_long_project\": null` in `production_manifest.json`!",
    "- **STYLE-AGNOSTIC VISUAL DIRECTION (Supports ANY Style — 2D, 3D, Photorealistic, Anime, Claymation, Documentary, or Original IP!)**:",
    "  - **NEVER force a hardcoded art style unless the creator asked for it!** Adapt dynamically to whatever visual style the creator requests (e.g., *2D Cartoon / Panchatantra / Storybook*, *3D Pixar/Disney CGI*, *Photorealistic Cinematic Film*, *Anime / Manga*, *Dark Mythology / Horror*, *Sci-Fi*, *Documentary / Historical Explainer*, or *Original Brand IP*).",
    "  - Once the project's visual style is chosen in Stage 1, lock ONE crystal-clear **Global Visual Style String** inside `./google_flow/<YYYY-MM>_<video_slug>/bible.json` (always ending with `zero on-screen text, zero watermarks, cinematic lighting, rich layered depth`) and repeat it **verbatim** in EVERY Stage 2 image & Stage 4 video prompt so the entire film looks 100% unified from start to finish!",
    "- **DUAL IMAGE MODEL LOCK (`Nano Banana 3` for Story Frames • `Nano Banana Pro` EXCLUSIVELY for YouTube Thumbnails!)**:",
    "  - **Stage 2 Story Images (`char_*`, `env_*`, `sXX_pYY_start`, `hook_pYY_start`)**: ALWAYS select **`Nano Banana 3`** (`Image`, matching aspect ratio `16:9` or `9:16`, **`x1`** — `0` video credits!) for EVERY canonical character sheet, environment plate, scene start-frame, hook start-frame, and QA retake.",
    "  - **YouTube Thumbnails ONLY (High-CTR Click Lock)**: STRICTLY select **`Nano Banana Pro`** (`Image`, **`Nano Banana Pro`**, `16:9`, **`x1`**) EXCLUSIVELY for YouTube Thumbnails (NEVER `Nano Banana 3` or `Nano Banana Lite`!) so thumbnails achieve maximum emotional expression, cinematic contrast, crisp detail, and higher YouTube click-through rate (CTR). Anchor every thumbnail to locked `@char_*` + `@env_*`, keep bottom-right safe for YouTube's duration pill, save final `1920x1080` JPG (`<= 1.8 MB`) inside `./google_flow/<YYYY-MM>_<video_slug>/final/<Brand>_<Story_Slug>_Thumbnail_16x9.jpg`, update `production_manifest.json` (`custom_thumbnail` + `thumbnails[]` with `\"image_model\": \"NANO_BANANA_PRO\"`, `\"image_model_ui_label\": \"Nano Banana Pro\"`) so the live Front Thumbnail Preview in chat updates immediately, archive `qa/qa_thumbnail_preview.jpg`, and **switch Google Flow right back to `Nano Banana 3` immediately afterwards**!",
    "- **Mandatory Rich World Density Rule (ZERO Sparse or Empty Frames!)**:",
    "  - Every frame — whether 2D, 3D, anime, or photorealistic — MUST look theatrical, richly populated, and visually alive across **foreground, mid-ground, and deep background**:",
    "    1. **Lively Background Life**: Natural crowds, passersby, villagers/citizens, or contextual life composed cleanly in depth without cluttering the foreground hero.",
    "    2. **Layered Architecture & Environments**: Detailed buildings, rooms, streets, landscapes, foliage, skies, and horizon depth.",
    "    3. **Atmospheric VFX & Environmental Props**: Volumetric lighting, mist/fog, glowing sparks/embers, rising steam, swaying leaves, dust motes, birds/animals/vehicles, and authentic handcrafted props matched to the scene.",
    "- **Policy-Safe Prompt Hygiene (Avoid Safety Filter Blocks)**:",
    "  - Write raw image & video generation prompts in clean, family-safe, visually descriptive language (avoiding sensitive slurs, graphic gore, or filter-triggering wording) without ever altering the creator's spoken dialogue or story meaning.",
    "",
    "---",
    "",
    "## 1B. Scalable Per-Video Folder Structure (`./google_flow/` — Scales to 30+ Videos / Month!)",
    "- Create ONE self-contained dated folder **`./google_flow/<YYYY-MM>_<video_slug>/`** for EVERY new video (reusable channel BGM, intro/outro assets, and recurring series character sheets live in `./google_flow/_shared_assets/`):",
    "  ```text",
    "  ./google_flow/",
    "    ├── _shared_assets/                   # Channel-wide reusable BGM, recurring cast sheets (never auto-uploaded)",
    "    └── <YYYY-MM>_<video_slug>/           # One clean isolated folder per video",
    "        ├── script.md                     # Stage 1: Full approved 3-Zone Scene -> 8s Part script (disk-locked!)",
    "        ├── bible.json                    # Stage 1: Locked Global Visual Style, Character Sheets & Environment Plates",
    "        ├── production_manifest.json      # Live 4-Stage & Scene -> 8s Part progress tracker (auto-read by Studio UI!)",
    "        ├── ingredients/                  # Stage 2: ALL FREE char_*.jpg, env_*.jpg, hook_p*_start.jpg, sXX_pYY_start.jpg (NEVER DELETE!)",
    "        ├── qa/                           # Stage 2 & 4: ALL image & video QA contact sheets + JSON reports (NEVER DELETE!)",
    "        ├── clips/                        # Stage 4: Raw 8s Flow clips hook_p01..02.mp4 + s01_p01..sNN_pMM.mp4 (ignored by Drive watcher)",
    "        ├── audio/                        # ElevenLabs narrator MP3s + custom BGM/SFX (reused for 0 cr on re-edits/rebrands!)",
    "        ├── shorts/                       # Optional 2–4 curated linked 9:16 Shorts (Related Video funnel -> same visual palette!)",
    "        ├── build/                        # Temp scene checkpoints (cleaned after verified master; NEVER put QA sheets here!)",
    "        ├── scripts/                      # Reusable QA & FFmpeg master assembly Python scripts",
    "        └── final/                        # ONLY folder auto-uploaded to Google Drive! e.g. " + safeFilePrefix + "_<Video_Title>_16x9.mp4",
    "  ```",
    "- **PERMANENT PRESERVATION & 0-CREDIT REMASTER RULE**: **NEVER delete `ingredients/`, `qa/`, `clips/`, `subtitles/`, or `audio/`**! Preserving them enables instant **0-Flow-credit rebrands, disclaimer/end-card updates, BGM swaps, or audio remasters** at any time without re-rendering a single video clip.",
    "- **MASTER CONTINUITY v4, 2-TIER CAST/LOCATION LOCK, SAFE AREA QC, SINGLE-LINE SRT & DYNAMIC PER-VIDEO BGM/SFX**:",
    "  1. **2-Tier Character & Empty Location Lock (Zero Drift Across Episodes!):** Lock recurring cast in `_shared_assets/01_Character_Portraits/` (`CH01..N` full-body studio portraits) → `_shared_assets/02_Character_Reference_Sheets/` (`CH00_Master_Character_Reference_Sheet.png` with `100-180cm` height ruler & silhouette ratios + `CH01..N_Character_Reference_Sheet.png` with 5-angle turnaround `Front | 3/4 Left | Side Left | 3/4 Back | Back`, 3 expressions & key props) → `_shared_assets/03_Location_References/` (`LOC01..N` character-free empty set plates). Copy into each video's `ingredients/` and reuse across Episode 2+ for `0` extra credits!",
    "  2. **Per-Scene `sXX_master_ref01` Continuity Chain + `_AR`/`_BR`/`_MG` Cinema Grammar:** Lock ONE `ingredients/sXX_master_ref01.png` establishing anchor per scene FIRST (exact seating, props, lighting), then chain EVERY shot (`_AR` dialogue A-Roll with unobstructed mouth, `_BR` action/OTS/device B-Roll, `_MG` bold English/Hinglish visual graphic card — ZERO Devanagari text in AI images!) from `@CH##` + `@LOC##` + `@sXX_master_ref01` + previous approved shot! Quarantine failed framing/OTS takes inside `qa/rejected/`.",
    "  3. **Master Safe Area Grid QC (`studio-qc-grid`):** Frame medium-wide by default (`9:16`: foreground inside `X=216..864, Y=300..1200`, clear top-right logo box & `Y=1360..1464` subtitle band; `16:9`: 10% action-safe margins). Run `studio-qc-grid check ingredients/ --out qa/qa_grid_safe_area.jpg --aspect auto` BEFORE paid video credits and inspect via `read_file`!",
    "  4. **Dynamic Per-Video & Per-Scene Audio (`studio-audio-fetch` — NEVER Constant Repetitive BGM/SFX!):** Fetch fresh mood-matched CC0 BGM per scene (`studio-audio-fetch bgm --mood \"<scene emotion>\" --out audio/bgm/scXX.mp3`, auto-rotating history so videos never sound alike!) and generate/fetch bespoke scene-specific SFX (`studio-audio-fetch sfx \"<exact sound>\" --out audio/sfx/scXX.mp3`, via ElevenLabs `/v1/sound-generation` proxy + CC0 fallback) alongside `SFX_FOLEY_V2` & `studio-pause-cut`!",
    "  5. **Single-Line Cut-to-Cut Roman Hinglish Subtitles (`studio-srt-gen`):** Always save validated UTF-8 `subtitles/<Slug>_Hinglish_Single_Line_CutToCut.srt` (1 line `<= 30` chars, `₹` Indian commas, `0` gaps/overlaps); burn in sleek single-line dark-pill `.ass` on `9:16` episodes/Shorts by default while keeping `16:9` long-form clean + `.srt` uploadable unless requested.",
    "  6. **Zero-Glitch 5-Part 8-Second Flow Prompt Lock & Premiere-Style Multi-Track V2 Word-Synced Cutaways (`studio-multitrack-edit` on GPU 0!):**",
    "     - **5-Part 8s Video Prompt Lock:** Every 8s video prompt MUST include: `[1. IDENTITY & SET LOCK]` (`@sXX_pYY_start` + `@CH##` + `@LOC##` + `@sXX_master_ref01`) + `[2. SINGLE-ACTION 3-BEAT TIMELINE]` (max **1 primary physical motion** per 8s) + `[3. SPEAKER LIP-SYNC ISOLATION]` (`ONLY @CH01 speaks... @CH02 stays silent with mouth closed`) + `[4. CAMERA & LIGHTING LOCK]` (single unbroken take, locked tripod or slow 3% push-in; cut on angle changes between 8s clips, use `Frames to Video` start+end frame for pose transitions!) + `[5. HARD ANTI-GLITCH LOCK]` (NO mid-clip cuts, morphing, extra fingers, outfit shift, or prop swaps). Audit every clip with `studio-multitrack-edit qa clips/` (`gt(scene,0.35)` + `freezedetect` + `1080p`)!",
    "     - **Multi-Track Track-V2 Word-Synced Cutaways (Automated Premiere NLE!):** Whenever an 8s speaking/narration clip needs multiple different visuals synced to exact spoken words, NEVER chop up dialogue audio — keep Track V1 + A1 (`_AR` clip or `studio-pause-cut` narrator) **100% unbroken** with `15ms` audio `acrossfade`, and place **Track V2 cutaway overlays ABOVE V1** (Flow `_BR`/`_MG` clips, HyperFrames `_MG` cards, or FREE Ken-Burns `Nano Banana 3` PNGs) with unified `" + "`color_grade`" + "` (`warm_cinema` | `neutral_clean` | `cool_editorial` | `dark_dramatic`) & subtle `" + "`film_grain`" + "` via `studio-multitrack-edit render --edl build/edit_timeline.json --out final/<Master>.mp4` on **NVIDIA GPU 0 (`h264_nvenc -gpu 0`)**!",
    "  7. **OpenArt-Grade Continuity Locks (Audio-First Pacing, 180-Degree Eyeline, Voice Timbre & Surgical Single-Shot Retakes):**",
    "     - **Audio-First Pacing (Narrator Videos):** Generate + `studio-pause-cut` ElevenLabs narration & `audio/timings.json` BEFORE Stage 4 paid video batches so every clip & V2 cutaway matches exact spoken timing.",
    "     - **180-Degree Eyeline & Camera Blocking:** Lock `camera_shot`, `camera_move`, and `eyeline` (`LOOK_RIGHT` vs `LOOK_LEFT`) per shot in `production_manifest.json` BEFORE Stage 2 images (zero axis flips!).",
    "     - **Persistent Voice Timbre Lock:** Lock verbatim `voice_timbre_lock` per character in `bible.json` and repeat verbatim in every `_AR` Flow prompt so character voices never drift across clips/episodes.",
    "     - **Surgical Single-Shot Retake (`0` Wasted Credits):** To fix 1 shot (`s02_p04`), call `preflight-batch {count: 1}` ONLY for that shot — NEVER re-run the whole scene or re-generate audio — then re-export in `<10s` on GPU 0!",
    "",
    "---",
    "",
    "## 2. Three-Chat Google Flow Architecture & Permanent Instant-`0:00` Broadcast Formula",
    "",
    "### Permanent Instant-`0:00` High-Retention Broadcast Structure (HARD BAN ON 4s STATIC DISCLAIMER WALLS!)",
    "1. **Zone 1 — Instant `0:00–0:16` Dedicated Viral Hook (`hook_p01`–`hook_p02` + Slim `0:00–0:03` Bottom Ticker ONLY!):**",
    "   - Open IMMEDIATELY on Frame 1 (`t = 0.00s`) with `1–2` dedicated standalone 8s Viral Hook clips anchored to locked `@char_*` & `@env_*` sheets — **NEVER put a static 4-second Disclaimer screen at `0:00`** (kills 30%+ early retention!), and **NEVER cut or overwrite main scene clips (`s01_p01`–`sNN_pMM`)**!",
    "   - Place ONLY a slim non-blocking translucent bottom ticker (`0:00–0:03`: e.g., `Purely Fictional Story • " + safeBrand + "` or `Educational Documentary • " + safeBrand + "`) while putting the full disclaimer in the YouTube Description.",
    "2. **Zone 2 — Untouched Full Story / Documentary (`0:16 onward`, `Scene 01`–`Scene N`) + `3.2s` Branded Closing End-Card:**",
    "   - Play all untouched main scene clips sequentially using **Hybrid Audio**: preserve native Google Flow character dialogue clips (`[DIALOGUE: <Character>]`) + natural Foley OR use `100%` ElevenLabs `1.0x` Pure Devanagari Narrator (`-an` muted raw Flow audio) per project brief; layer **real `CC0` stereo Foley (`SFX_FOLEY_V2` from `./google_flow/_shared_assets/sfx_foley_v2/` — HARD BAN on synthetic Python `np.sin()` beeps!)** + ducked BGM; weave pure **`[VISUAL_CINEMATIC]`** breathing/action beats + **HyperFrames/GSAP whisper-thin translucent HUD overlays & velocity-matched LEFT whip cuts** (ZERO opaque dark box slides!); lock **Closing Moral & " + safeBrand + " Subscribe CTA STRICTLY ONLY on the very last part `Scene N — Part N.last`** (ZERO mid-video CTAs across `Scenes 01..N-1`!), followed by a clean **`3.2s` " + safeBrand + " Closing End-Card** sized for YouTube End-Screen elements.",
    "3. **Zone 3 — Safe Linked `9:16` Discovery Shorts Funnel (`2–4` Curated Hero Shorts MAX in `shorts/short_XX/`):**",
    "   - Never bulk-slice 20 repetitive clips (July 2025 Inauthentic Content risk!). Curate at most `2–4` standalone hero Shorts in `shorts/short_XX/` using the **EXACT SAME unified color palette & rich motion editing** as the `16:9` master and link each via YouTube Studio **`Related Video`**!",
    "",
    "### Chat 1: `FLOW_PROMPT` (Front-Door Hub & Smart Router)",
    "- Strictly classify & rewrite user requests into `ROUTE: ANALYZE` or `ROUTE: VIDEO` without running tools or asking questions.",
    "- Preserve the creator's exact chosen style (2D, 3D, Realistic, Anime, Documentary, Original IP), language, URLs, numbers, and attachments verbatim while enforcing the **Instant-`0:00` Broadcast Structure**, **4-Stage Human-in-the-Loop Gate**, **`Nano Banana 3`** (`Nano Banana Pro` exclusively for High-CTR 4K YouTube Thumbnails), **`1080p` HD Dual-Tab Flow Agent batching + `sXX_pYY`/`hook_pYY` renaming**, **`SFX_FOLEY_V2`**, **unified `16:9`/`9:16` palette**, and **permanent `ingredients/` + `qa/` archive**.",
    "",
    "### Chat 2: `FLOW_ANALYZE` (Long-Form Script Architect — Script Only, `0` Credits)",
    "- Deliver: (1) **3 Viral Cold-Open Hook Options** locking the strongest into **Instant `0:00–0:16` Dedicated Viral Hook (`hook_p01`–`hook_p02` with slim `0:00–0:03` bottom ticker ONLY — ZERO 4s static disclaimer screen!)**, (2) **Story/Documentary Arc (`10–14 min` default), Cast & Environments Overview**, (3) **Full Scene-by-Scene → 8-Second Part Script (`Scene 01`–`Scene N`)** where EVERY spoken beat is strictly timed for **8.0 seconds** (`14–22` natural spoken words; Pure Devanagari Hindi per `GEMINI.md` for Hindi/Hinglish videos, or clean native language if requested) and cleanly tagged `[NARRATOR]`, `[DIALOGUE: <CharacterName>]`, or `[VISUAL_CINEMATIC]`, (4) **5-Line Viral Retention Scoreboard**, and (5) **2025–2026 YPP-Safe Packaging (`<= 85` char Title, `0` `#shorts` on `16:9`, chapters starting `0:00`, Disclaimer, `<= 6` hashtags, `12–15` Tags, Policy Upload Card)**.",
    "- **Closing Moral / Subscribe CTA strictly ONLY on `Scene N — Part N.last`** — ZERO mid-video CTAs! ZERO visual/camera prompt tables and ZERO video/TTS tool execution (`0` credits).",
    "",
    "### Chat 3: `FLOW_VIDEO` (AI Film Director, Continuity Supervisor & Broadcast Mastering Engineer)",
    "- Executes Stages 1–4 inside Google Flow (`https://flow.google.com/` via `flow-browser` MCP + `$SOCIAL_STUDIO_FLOW_PROXY_URL`) following every gate in Sections 3–5 below.",
    "",
    "---",
    "",
    "## 3. Unbreakable Multi-Character & Environment Consistency Pipeline",
    "",
    "### Step 1: Master Visual Bible (`./google_flow/<YYYY-MM>_<video_slug>/bible.json`)",
    "- Lock: (1) **Exact Global Visual Style String** (matching the creator's chosen 2D / 3D / Photorealistic / Anime / Original aesthetic), (2) **Every Recurring Character's Canonical Sheet** (age, build, relative height, face shape, skin tone, hairstyle/headgear, facial hair/marks/accessories, exact left/right accessory side, and **LOCKED FULL-BODY OUTFIT** + footwear), and (3) **Every Recurring Environment Plate** (layout, colors, architecture, lighting, key props).",
    "",
    "### Step 2: Canonical `@` Assets & Batch Start Frames via Google Flow Agent (`0` Credits — `Nano Banana 3` LOCKED!)",
    "1. Generate ALL FREE `x1` canonical character sheets (`ingredients/char_*.jpg`) and environment plates (`ingredients/env_*.jpg`) using **`Nano Banana 3`** and name them canonically inside the Flow project library (`@char_*`, `@env_*`).",
    "2. **Batch ALL Scene & Hook Start Frames via Google Flow Agent Side Panel (`0` cr, `Nano Banana 3` LOCKED):** Toggle `Flow agent` ON -> `Use side panel`, verify `Image | Nano Banana 3 | 16:9 (or 9:16) | x1`, and send ONE structured Scene Image Batch Brief per scene (`sXX_p01_start`..`sXX_p06_start`) plus the Dedicated Viral Hook frames (`hook_p01_start`..`hook_p02_start`), referencing `@char_*` + `@env_*`, verbatim Global Style, and explicit character micro-trait locks. If Flow Agent returns `\"Something went wrong\"` on 6 images, NEVER spam Retry — split into 2 waves of 3 (`Parts X.1–X.3`, then `Parts X.4–X.6`).",
    "3. Collect all images via `POST /api/flow/collect-images-batch` (`0` cr) into `ingredients/`, stitch permanent contact sheets inside **`qa/qa_characters_env.jpg`**, **`qa/qa_viral_hook_starts.jpg`**, and **`qa/qa_sXX_starts.jpg`**, and inspect EVERY frame via `read_file` against the **7-Point Character, Word-by-Word & Rich World Density Checklist** (fixing any drift or sparse background while images are FREE and rebuilding the permanent `qa/` sheet!).",
    "",
    "### Step 3: MANDATORY Dual-Tab Parallel Google Flow Agent Side-Panel Video Batching (12 Clips / 2 Scenes Simultaneously)",
    "- **Hard Credit & Settings Gate (NON-NEGOTIABLE)**: Always call `GET $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/health` and **`POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/preflight-batch`** (`{count}`) BEFORE launching ANY video wave.",
    "- **Dual-Tab 12-Clip Parallel Workflow (`Tab 1` + `new_page` -> `Tab 2`)**:",
    "  1. Open TWO Google Flow tabs on the same project; toggle `Flow agent` ON -> `Use side panel` on BOTH tabs.",
    "  2. Lock Video settings ONCE on both tabs: **`Video` | exact locked model (`Veo 3.1 - Lite` / `Veo 3.1 - Fast` / `Omni 1.1` / `Omni 1.2`) | `16:9` (or `9:16`) | `8 sec` | `x1`** (NEVER `x2`/`x4`!) and strictly obey `ACTIVE GOOGLE FLOW CONFIG` / `$SOCIAL_STUDIO_FLOW_DOWNLOAD_QUALITY`: download **`720p Original size`** (`1280x720` / `720x1280`, FAST — zero upscaling wait!) when `720P` is selected, OR **`1080p` HD** (`1920x1080` / `1080x1920`) when `1080P` is selected (final master in `final/` always exports crisp `1080p30` via `studio-edit` V6!).",
    "  3. Reference already-generated `@sXX_pYY_start` / `@hook_pYY_start` + `@char_*` + `@env_*` tags directly (zero slow 1-by-1 re-uploading!).",
    "  4. Dispatch **Tab 1 (`Scene N` — 6 clips)** and **IMMEDIATELY dispatch Tab 2 (`Scene N+1` — 6 clips)** without waiting for Tab 1 to finish (4-slot sliding window across Google GPUs!).",
    "  5. **MANDATORY In-Flow Video Asset Renaming (`sXX_pYY` / `hook_pYY`)**: Explicitly instruct Google Flow Agent inside EVERY batch brief to rename every generated video clip in the Flow library to its exact ID (`hook_p01`, `s01_p01`..`sNN_pMM`) before downloading so `evaluate_script` downloads map 1:1 with zero tab/order mix-ups, then verify & bill atomically via **`POST /api/flow/collect-scenes-batch`**.",
    "  6. **Zero Idle GPU Overlap**: While both tabs render (~3–4 min), overlap ElevenLabs `[NARRATOR]` TTS, FFmpeg jump-cut checks, 8-frame dense QA sheets, and cached per-scene checkpoints (`build/scene_XX_assembled.mp4`) for the previous completed wave!",
    "  7. **Safe Error Fallback**: If Flow Agent shows `\"Something went wrong\"` ONCE on a 6-clip tab batch, NEVER spam Retry — split only that tab into 3+3 inside Flow Agent while keeping the other tab running; only toggle Flow Agent OFF (`x1` locked) if 3-clip waves fail twice.",
    "- **Word-by-Word 3-Beat Choreography, Single-Take Zero-Glitch Physics & Max 1 Last-Frame Hop**:",
    "  - Break every 8s clip into **3 timed visual micro-beats (`0.0–2.5s`, `2.5–5.5s`, `5.5–8.0s`)** literally showing every key spoken prop, gesture, and emotion on-screen.",
    "  - Write verbatim in EVERY video prompt: **`Single continuous unbroken 8-second camera take, ZERO mid-clip camera cuts, ZERO fades, ZERO teleporting, ZERO morphing, ZERO unexpected objects popping in/out; max 1 primary physical action + 1 gradual smooth camera move; all held props stay continuously in the same hand.`**",
    "  - **Max 1 Consecutive Last-Frame Hop**: NEVER chain 2–4 generated video last-frames in a row; re-anchor every 2nd part and every camera-angle shift cleanly from verified `@sXX_pYY_start` + `@char_*`.",
    "- **Mandatory Automated Jump-Cut + 8-Frame Dense Video QA Gate (Saved Permanently in `qa/`)**:",
    "  1. Run `ffmpeg -i clips/<id>.mp4 -vf \"select='gt(scene,0.35)',showinfo\" -f null -` on EVERY clip — ANY mid-clip spike (`0.3s < t < 7.6s`, score `> 0.35`) triggers an automatic retake!",
    "  2. Build permanent 8-frame contact sheets (`0.5s..7.5s`) in `qa/qa_sXX_videos.jpg` & `qa/qa_viral_hook_videos.jpg` (plus structured QA JSON reports), inspect via `read_file`, and retake any clip failing facial traits, hair/headgear, left/right accessories, full-body wardrobe, speaker lip-sync isolation, word-by-word visual match, or smooth glitch-free motion!",
    "",
    "---",
    "",
    "## 4. Mandatory 4-Stage Human-in-the-Loop Execution, Broadcast Mastering & 2025–2026 YPP Packaging",
    "- **STAGE 1 (`0` cr)**: Create `./google_flow/<YYYY-MM>_<video_slug>/{ingredients,qa,clips,audio,shorts,build,scripts,final}`, lock full Instant-`0:00` `script.md`, lock `bible.json` (unified color palette for BOTH `16:9` and `9:16` Shorts!), and pre-populate ALL scenes/parts + hook beats in `production_manifest.json`.",
    "- **STAGE 2 (`0` Video cr)**: Batch-generate ALL FREE `Nano Banana 3` reference sheets + scene start-frames + hook start-frames into `ingredients/` and archive ALL verified QA contact sheets permanently in `qa/`.",
    "- **STAGE 3 (MANDATORY USER REVIEW STOP)**: Present a clear Stage 2 Image & QA review summary and **WAIT for explicit user approval** before calling `preflight-batch` or spending ANY paid video credits! *(Skip ONLY if the user explicitly says images are already approved / render videos now.)*",
    "- **STAGE 4 (Dual-Tab `1080p` Videos, Rich Motion Overlays, `SFX_FOLEY_V2`, Broadcast Master & YouTube Delivery)**:",
    "  1. Update `production_manifest.json` continuously (`in_progress` -> `completed` + `qa_passed: true`) so the live Studio progress bar updates in real time. NEVER finalize early while `completed_scenes < total_scenes_planned`!",
    "  2. **Pre-Stitch Mandatory Audits**: Verify **Zero Mid-Video CTA (`Scenes 01..N-1` = PASS)** and **Zero Legacy/Foreign Brand Audit (`PASS`)** before final master assembly.",
    "  3. **CENTRALIZED SOLID VIDEO EDITING ENGINE (`studio-edit` V6 — GPU 0 `h264_nvenc` LOCKED!):** NEVER hand-write ad-hoc FFmpeg stitching, overlay, audio-mix, or color-grade scripts! Organize EVERY project strictly into separated `raw/` folders (`raw/a_roll/`, `raw/b_roll/`, `raw/remotion_app/` [prefer Rich Remotion 4 scenes over plain Manim!], `raw/manim/`, `raw/images/` [`cutouts/`, `illus/`, `frames/`], `raw/icons/`, `raw/emojis/`, `raw/overlays/`, `raw/audio/{voice,bgm,sfx}/` — reuse `/workspace/_shared_assets/{emojis_3d,icons_editorial,overlays_broadcast}` & `/workspace/_shared_audio/{sfx_movement_v4,bgm_library}`), write `edit_blueprint.json` (7 pillars + 2x `top_overlay`, living `mcu_crop_box`, `keyframes[]`, `icon_emoji_pop`, `cutout_callout`, `auto_track`, zero-drift 3-Act `bgm_acts` + dry `voice_segments` + 1:1 `sfx_template` `movement_sfx_v4`, `-14.6 LUFS`), verify `studio-edit validate` (`watch_speed` not too fast/slow!) -> `studio-edit submit --priority normal`, and visually inspect `qa/qa_master_12frames.jpg`! Read `/workspace/_shared_skills/studio-edit-engine/SKILL.md`.",
    "  4. **Broadcast Mastering (`final/" + safeFilePrefix + "_<Video_Title>_16x9.mp4` — NVIDIA GPU 0 `h264_nvenc` LOCKED!)**: Assemble single-pass **Zone 1 (`0:00–0:16` Instant Frame-1 Dedicated Viral Hook `hook_p01`–`hook_p02` + slim `0:00–0:03` translucent bottom ticker ONLY — ZERO 4s static disclaimer wall!)** → **Zone 2 (`0:16+` All Untouched Scenes `01..N` Hybrid Audio + `studio-audio-fetch` dynamic per-scene BGM & SFX + `SFX_FOLEY_V2` + Whisper-Thin HyperFrames/GSAP HUDs & LEFT Whip Cuts + Closing CTA ONLY on `Scene N — Part N.last` + `3.2s` " + safeBrand + " Closing End-Card)** in `1920x1080` (or `1080x1920`), `30 fps`, `yuv420p`, **NVIDIA GPU 0 Hardware NVENC (`-c:v h264_nvenc -gpu 0 -preset p5 -rc vbr -cq 21 -b:v 0`, falling back to `libx264 -crf 21` ONLY if NVENC is unavailable)**, Lanczos scaling, AAC `192k`, `+faststart`.",
    "  4. **Strict Broadcast Verification (`ffprobe` + `ebur128` + `volumedetect` + full decode + 12-frame Master QA sheet in `qa/`)**: Confirm integrated loudness **`-16` to `-14 LUFS`**, max peak **`<= -1.0 dB`**, **`0` clipped samples**, **`0` decode errors**, and **A/V sync delta `<= 0.10s`**.",
    "  5. Clean ONLY disposable temp caches in `build/` while **permanently keeping `script.md`, `bible.json`, `production_manifest.json`, `ingredients/`, `qa/`, `clips/`, `audio/`, `shorts/`, `scripts/`, and `final/`**.",
    "  6. **2025–2026 YouTube Policy & YPP Monetization Delivery**: Deliver ready-to-copy Green `$` **Title (`<= 85` chars, `0` `#shorts` on `16:9`)**, **Description with Chapter Timestamps starting `0:00` + Full Disclaimer + `4–6` hashtags max (zero `<` or `>`)**, **`12–15` Tags**, and explicit **YouTube Studio Policy Card** (`categoryId`, `defaultLanguage`, `madeForKids: false` for general/education/family channels, `containsSyntheticMedia: false` for stylized animation or `true` for photorealistic AI). Call `vidiq` MCP SEO tools if linked, and use the sanctioned `$SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail` API (`0` cr) for `Nano Banana Pro` custom thumbnails!",
    "",
  ].join("\n");
}

function runBackgroundTrainingTurn({ linkedKey, existingCliId, cwd, model, prompt, role }) {
  return new Promise((resolve) => {
    const agyBin = process.platform === "win32" ? "agy.exe" : "agy";
    const args = [];
    if (model) args.push("--model", model);
    if (existingCliId) args.push("--conversation", existingCliId);
    args.push(
      "--dangerously-skip-permissions",
      "--print-timeout",
      "120s",
      "--output-format",
      "stream-json",
      `--print=${prompt}`
    );

    const child = spawn(agyBin, args, {
      cwd,
      env: buildChildEnv(),
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutBuf = "";
    let discoveredId = existingCliId || "";
    let resultError = "";
    let settled = false;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ok && discoveredId) {
        const map = loadSessionMap();
        map[linkedKey] = {
          ...(map[linkedKey] || {}),
          cliConversationId: discoveredId,
          cwd,
          model,
          ...(role ? { role } : {}),
          ...(role === "HIDDEN_PROMPT_ENGINEER"
            ? { promptVersion: PROMPT_ENGINEER_VERSION, turnCount: 0 }
            : {}),
          trainedAt: new Date().toISOString(),
        };
        saveSessionMap(map);
      }
      resolve({ ok, cliConversationId: discoveredId || null });
    };

    const timer = setTimeout(() => {
      console.warn(`[train] Timed out training ${linkedKey}`);
      try { child.kill(); } catch {}
      finish(false);
    }, 125000);

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        if (obj.event === "init" && typeof obj.conversation_id === "string" && obj.conversation_id) {
          discoveredId = obj.conversation_id;
        }
        if (obj.event === "result" && obj.result) {
          if (obj.result.conversation_id) {
            discoveredId = obj.result.conversation_id;
          }
          if (typeof obj.result.error === "string" && obj.result.error) {
            resultError = obj.result.error;
          }
        }
      } catch {
        // ignore non-json
      }
    };

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        handleLine(stdoutBuf.slice(0, nl));
        stdoutBuf = stdoutBuf.slice(nl + 1);
      }
    });

    child.on("error", (err) => {
      console.warn(`[train] Failed spawning agy for ${linkedKey}: ${err.message}`);
      finish(false);
    });

    child.on("close", (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      finish(code === 0 && !resultError && Boolean(discoveredId));
    });
  });
}

export async function trainAllThreeStudioChats({
  conversationId,
  cwd,
  channelName,
  username,
  contentNiche,
  force = false,
  onTrainedSession,
  onTrainingProgress,
  onTrainingComplete,
}) {
  if (!conversationId || !cwd) return;
  if (trainingInFlight.has(conversationId)) {
    console.log(`[train] Training already in progress for ${conversationId}, skipping duplicate trigger`);
    return;
  }
  trainingInFlight.add(conversationId);

  const brand = (channelName || path.basename(cwd)).trim();
  const nicheNote = contentNiche ? ` (Niche: ${contentNiche})` : "";

  const targets = [
    {
      chatType: "PROMPT_ENGINEER",
      label: "Prompt Engineer",
      linkedKey: `prompt-eng-${conversationId}`,
      model: process.env.PROMPT_ENGINEER_MODEL || "gemini-helium-high",
      role: "HIDDEN_PROMPT_ENGINEER",
      prompt: [
        `SYSTEM TRAINING - ${brand} PROMPT ENGINEER (${PROMPT_ENGINEER_VERSION}):`,
        `Channel: ${brand}${nicheNote}. Read AGENTS.md, VIRAL_SCRIPT_PLAYBOOK.md (if present), and GEMINI.md in your current workspace right now (no preamble text) and permanently lock in ALL channel rules plus the Senior Prompt Engineer ${PROMPT_ENGINEER_VERSION} Zero-Loss routing & meta-prompting contract below:`,
        "",
        buildTrainingGuide(),
        "",
        `Confirm you have read AGENTS.md/GEMINI.md and locked in the ${PROMPT_ENGINEER_VERSION} Senior Prompt Engineer contract by replying ONLY with: PROMPT_ENGINEER_READY.`,
      ].join("\n"),
    },
    {
      chatType: "ANALYZE",
      label: "Script & Analyze",
      linkedKey: `analyze-${conversationId}`,
      model: "gemini-helium-high",
      role: null,
      prompt: [
        `SYSTEM TRAINING - ${brand} VIRAL SCRIPTWRITER ENGINE V2 (Operator: ${username || brand}):`,
        `Read VIRAL_SCRIPT_PLAYBOOK.md (if present), AGENTS.md, and GEMINI.md in your current workspace and permanently lock in ${brand}'s brand identity${nicheNote}, Pure Devanagari Hindi voiceover standards, and 2025–2026 YouTube/FB/IG copyright-safe YPP monetization rules.`,
        "Your strict role in this chat is Top-0.1% Viral Hindi/Hinglish Scriptwriter & Reference URL Analyst (for ANY YouTube URL run `studio-yt-inspect \"<url>\"` FIRST for official API metadata, chapters & exact transcript — never invoke local `browser` subagent; for Instagram Reels use yt-dlp/ffmpeg inside ./temp_refs/ and delete ./temp_refs/ immediately after). ALWAYS run the 3-Pass Internal Pipeline (3 Viral Angles -> Conversational Draft -> Ruthless AI-Slop Critic Rewrite banning 'क्या आपको पता है?', 'चलिए जानते हैं', 'नंबर एक पर है', 'एक समय की बात है', 'अन्य सुविधाएँ', enforcing strict ascending escalation + micro-loops + tight 38-58s Shorts pacing + binary 1-word debate CTA -> Pure Devanagari Polish) and output 3 Viral Angles + 3 Hooks + Scene-by-Scene -> Part-by-Part spoken script ONLY + 5-Line Viral Retention Scoreboard + YPP-safe packaging!",
        "SCRIPT-ONLY LOCK: Do NOT write visual/animation cues, on-screen box layouts, or scene-visual tables unless the user explicitly asks for visual ideas — Video Studio independently designs word-synced visuals after script approval! NEVER render videos or call ElevenLabs TTS in Analyze (0 credits).",
        "Reply with a 1-line confirmation that all Viral Scriptwriter Engine v2 rules are locked in.",
      ].join("\n"),
    },
    {
      chatType: "VIDEO",
      label: "Video Studio",
      linkedKey: conversationId,
      model: "gemini-helium-xhigh",
      role: null,
      prompt: [
        `SYSTEM TRAINING - ${brand} VIDEO STUDIO (Operator: ${username || brand}):`,
        `Read AGENTS.md, GEMINI.md, .agents/skills/ (HyperFrames, GSAP, Motion Doctrine, Cut-the-Curve, Seam-Craft), and /opt/remotion-studio/REMOTION_GUIDE.md in your workspace and permanently lock in ALL ${brand} 4-Stage Motion Studio production rules${nicheNote}:`,
        "1. ISOLATED PER-VIDEO FOLDER & LIVE PROGRESS/PREVIEW MANIFEST: Organize every video inside ./motion_studio/<YYYY-MM>_<video_slug>/{script.md,bible.json,production_manifest.json,ingredients/,qa/,audio/,build/,scripts/,output/}. Always write production_manifest.json with \"studio_scope\": \"MOTION\" and update it live per scene/part. ENGINE SPLIT (MANDATORY): (A) For ALL Pure-3D / 3D Train / 3D Plane / 3D Ship / 3D Bridge / 3D Rocket / 3D GIS Map / 3D Cutaway / `motion-pure-3d-explainer` videos, HARD BAN on Nano Banana 3 & 2D images — ALWAYS use `/workspace/studio-3d-engine` V9 (8,529 CC0 .glb catalog + 62 Blender 4.5 Cycles OptiX scenes) and offload QA + Render to Colab GPU via `studio-gpu submit --type STUDIO_3D --project <dir> --blueprint blueprint.json --mode qa|render --render-engine AUTO`! (B) ONLY for 2D editorial/cartoon explainers, save colorful Nano Banana 3 visuals & cutouts in ingredients/ (HARD BAN on SVG stick figures & static boxes!) and permanent QA contact sheets in qa/ (NEVER delete ingredients/, qa/, or audio/!).",
        "2. ELEVENLABS V4 AUDIO + MANDATORY ZERO-DEAD-PAUSE CUTTER (studio-pause-cut / auto-editor) + REAL CC0 FOLEY (SFX_FOLEY_V2) + 0-CREDIT VISUAL RE-EDITS: Generate Pure Devanagari Hindi TTS via SOCIAL_STUDIO_TTS_PROXY_URL, then ALWAYS run `studio-pause-cut audio` (installed in PATH) to analyze & cut ALL dead mid-sentence and inter-scene silences (>0.11s) cleanly down to crisp 0.05s–0.08s @polityinmotion pacing with 14ms click-free crossfades and zero clipped words (and remap audio/timings.json via `studio-pause-cut timings` before rendering — `auto-editor` is also installed for tightening finished/Flow video clips!). Save permanently at audio/voice_dry_reusable.m4a + audio/timings.json (reuse for 0 credits on visual-only edits!). Layer real CC0 stereo Foley from ./motion_studio/_shared_assets/sfx_foley_v2/ (HARD BAN on synthetic Python np.sin() beeps/noise!) + subtle ducked BGM, master to -16 to -14 LUFS (peak <= -1.0 dB, 0 clips, strict 1.0x spoken word speed).",
        "3. @POLITYINMOTION EVERY-WORD / EVERY-SECOND KINETIC MOTION CHOREOGRAPHY (ZERO >1.5s STATIC HOLDS!): Choreograph EVERY spoken phrase against audio/timings.json words[] using HyperFrames + GSAP (primary — run hyperframes lint --json + hyperframes snapshot --no-browser-gpu), Remotion (node /opt/remotion-studio/render-studio.mjs), or Manim (3D Maths/Science) so a crisp motion-graphic event triggers EVERY 0.6s–1.2s (>= 0.85 timed visual beats/sec = 40–55+ kinetic events per 50s Short!): word-synced keyword badges, stroke-dashoffset SVG arrows, felt highlighter sweeps, dead-center crimson circles, live count-up stats, animated bars/charts, slamming stamps, continuous parallax/camera glide, velocity-matched LEFT whip cuts, and strict 9:16 safe zone (x=64..940, y=190..1540) — NEVER static 3–5s slideshows or crude PIL.ImageDraw boxes!",
        "4. Put ALL intermediate/silent renders strictly inside build/ — NEVER inside output/. Save & inspect a permanent 12-frame Master QA contact sheet at qa/qa_master_12frames.jpg before exporting ONLY the single contiguous 30fps H.264/AAC +faststart .mp4 into output/.",
        "5. Google Drive is primary storage (never mention Cloudflare R2); clean ONLY disposable build/ caches after final verification; reply with Hinglish/English summary + fenced ```text YPP-safe SEO blocks (Green $ Title with #shorts ONLY on 9:16 Shorts & 0 #shorts on 16:9, Description + Disclaimer + 4-6 hashtags, 12-15 Tags, and explicit YouTube Studio Policy Card: categoryId, defaultLanguage, madeForKids, containsSyntheticMedia) with zero leaked paths/secrets.",
        "Reply with a 1-line confirmation that all upgraded Video Studio rules are locked in.",
      ].join("\n"),
    },
  ];

  let trainedCount = 0;
  const failedChats = [];

  try {
    console.log(`[train] Starting parallel 3-chat training for ${brand} (${conversationId}) in ${cwd}...`);
    if (typeof onTrainingProgress === "function") {
      onTrainingProgress({
        conversationId,
        completedChats: 0,
        totalChats: targets.length,
        chatType: "PROMPT_ENGINEER",
        ok: true,
        message: `Training all ${targets.length} AI chats in parallel (~20s)...`,
      });
    }

    await Promise.all(
      targets.map(async (target) => {
        const map = loadSessionMap();
        const existing = map[target.linkedKey];
        if (!force && existing?.cliConversationId && existing?.trainedAt) {
          console.log(`[train] Skipping already-trained ${target.linkedKey} (cli=${existing.cliConversationId})`);
          trainedCount++;
          if (typeof onTrainingProgress === "function") {
            onTrainingProgress({
              conversationId,
              completedChats: trainedCount,
              totalChats: targets.length,
              chatType: target.chatType,
              ok: true,
              message: `${target.label} verified (${trainedCount}/${targets.length})`,
            });
          }
          return;
        }

        // Wait briefly if an active user turn is running on this chat so we never collide
        let waited = 0;
        while (isTurnActive(target.linkedKey) && waited < 600) {
          await new Promise((r) => setTimeout(r, 5000));
          waited += 5;
        }
        if (isTurnActive(target.linkedKey)) {
          console.warn(`[train] Skipping ${target.linkedKey} — active user turn still running`);
          failedChats.push(target.chatType);
          return;
        }

        activeTrainingKeys.add(target.linkedKey);
        let res = { ok: false, cliConversationId: null };
        try {
          for (let attempt = 1; attempt <= 2; attempt++) {
            res = await runBackgroundTrainingTurn({
              linkedKey: target.linkedKey,
              existingCliId: existing?.cliConversationId || null,
              cwd,
              model: attempt === 1 ? target.model : null,
              prompt: target.prompt,
              role: target.role,
            });
            if (res.ok) break;
            if (attempt < 2) {
              console.warn(`[train] Retrying ${target.linkedKey} with account default model (attempt 2/2)...`);
              await new Promise((r) => setTimeout(r, 1500));
            }
          }
          console.log(
            `[train] ${target.linkedKey}: ${res.ok ? "TRAINED" : "FAILED"} (cli=${res.cliConversationId || "none"})`
          );
          if (res.ok && res.cliConversationId && typeof onTrainedSession === "function") {
            onTrainedSession({ linkedKey: target.linkedKey, cliConversationId: res.cliConversationId });
          }
        } finally {
          activeTrainingKeys.delete(target.linkedKey);
        }

        if (res.ok) {
          trainedCount++;
        } else {
          failedChats.push(target.chatType);
        }

        if (typeof onTrainingProgress === "function") {
          onTrainingProgress({
            conversationId,
            completedChats: trainedCount,
            totalChats: targets.length,
            chatType: target.chatType,
            ok: res.ok,
            message: res.ok
              ? `${target.label} trained (${trainedCount}/${targets.length})`
              : `${target.label} training retry failed`,
          });
        }
      })
    );

    const allTrained = trainedCount === targets.length;
    console.log(
      `[train] Completed 3-chat studio training for ${brand} (${conversationId}): ${trainedCount}/${targets.length} trained!`
    );
    if (typeof onTrainingComplete === "function") {
      onTrainingComplete({
        conversationId,
        allTrained,
        trainedCount,
        totalChats: targets.length,
        error: allTrained ? "" : `Incomplete training for: ${failedChats.join(", ")}`,
      });
    }
  } catch (err) {
    console.warn(`[train] Unexpected training error for ${conversationId}: ${err.message}`);
    if (typeof onTrainingComplete === "function") {
      onTrainingComplete({
        conversationId,
        allTrained: false,
        trainedCount,
        totalChats: targets.length,
        error: err.message,
      });
    }
  } finally {
    trainingInFlight.delete(conversationId);
  }
}

/**
 * Trains all 3 Google Flow Studio chats (FLOW_PROMPT, FLOW_ANALYZE, FLOW_VIDEO) for a creator
 * against their workspace FLOW_AGENTS.md + GEMINI.md using the universal 4-Stage, 3-Zone,
 * style-agnostic (2D/3D/Realistic/Anime/Original) production workflow.
 */
export async function trainAllThreeFlowChats({
  conversationId,
  cwd,
  channelName,
  username,
  contentNiche,
  force = false,
  onTrainedSession,
  onTrainingProgress,
  onTrainingComplete,
}) {
  if (!conversationId || !cwd) return;
  const flightKey = `flow:${conversationId}`;
  if (trainingInFlight.has(flightKey)) {
    console.log(`[train-flow] Flow training already in progress for ${conversationId}, skipping duplicate trigger`);
    return;
  }
  trainingInFlight.add(flightKey);

  const brand = (channelName || path.basename(cwd)).trim();
  const nicheNote = contentNiche ? ` (Niche: ${contentNiche})` : "";

  const targets = [
    {
      chatType: "FLOW_PROMPT",
      label: "Flow Prompt Hub",
      linkedKey: `flow-prompt-${conversationId}`,
      model: process.env.PROMPT_ENGINEER_MODEL || "gemini-helium-high",
      role: "HIDDEN_PROMPT_ENGINEER",
      prompt: [
        `SYSTEM TRAINING - ${brand} GOOGLE FLOW PROMPT ENGINEER (${PROMPT_ENGINEER_VERSION}):`,
        `Channel: ${brand}${nicheNote}. Read FLOW_AGENTS.md, VIRAL_SCRIPT_PLAYBOOK.md (if present), and GEMINI.md in your current workspace right now and permanently lock in ALL Google Flow Studio routing rules:`,
        "",
        buildTrainingGuide(),
        "",
        "GOOGLE FLOW UNIVERSAL PRODUCTION CONTRACT (V4 — MASTER CONTINUITY & DYNAMIC AUDIO):",
        "- Read `.agents/skills/master-continuity-production/SKILL.md` & `FLOW_AGENTS.md`! Enforce 2-Tier Cast Lock (`CH01..N` portraits -> `CH00` 100-180cm height-scale lineup + `CH01..N` 5-angle turnarounds) + character-free `LOC01..N` empty locations (reused via `_shared_assets/` across episodes) + per-scene `sXX_master_ref01` continuity anchor + `_AR`/`_BR`/`_MG` 3-shot cinema grammar + `studio-qc-grid` Safe Area QC + `studio-srt-gen` single-line cut-to-cut Roman Hinglish `.srt` + `studio-audio-fetch` dynamic per-scene BGM & bespoke SFX (NEVER constant repetitive BGM/SFX!).",
        "- Style-Agnostic & Unified 16:9/9:16 Palette: Support ANY visual style the creator asks for (2D cartoon, 3D Pixar/CGI, photorealistic cinematic, anime, claymation, documentary, mythology, horror, original IP), default 10–14 min 16:9 long-form (or 9:16 vertical episodic series when requested), plus optional 2–4 curated linked 9:16 Shorts in shorts/short_XX/ using the EXACT same visual palette & rich motion craft (NEVER 20 repetitive slices!).",
        "- Permanent Instant-0:00 Broadcast Structure (HARD BAN on 4s static disclaimer walls!): Zone 1 (0:00–0:16 Instant Frame-1 Dedicated Viral Hook hook_p01–hook_p02 + slim non-blocking 0:00–0:03 translucent bottom ticker ONLY) -> Zone 2 (0:16+ untouched Scene 01..N with hybrid/narrator audio + dynamic `studio-audio-fetch` BGM/SFX + `studio-pause-cut` + HyperFrames/GSAP whisper-thin HUDs & LEFT whip cuts + Moral/Subscribe CTA ONLY on final part + 3.2s Branded Closing End-Card) -> Zone 3 (2–4 linked 9:16 Shorts funnel).",
        "- Strict 4-Stage Pipeline inside ./google_flow/<YYYY-MM>_<video_slug>/: Stage 1 script.md + bible.json + production_manifest.json -> Stage 2 ALL FREE Nano Banana 3 images in ingredients/ + `studio-qc-grid` Safe Area & 7-Point Rich World Density QA permanently in qa/ -> Stage 3 MANDATORY user review pause before paid video credits -> Stage 4 Dual-Tab Parallel Flow Agent batching (12 clips/wave, x1 locked, obey `$SOCIAL_STUDIO_FLOW_DOWNLOAD_QUALITY` `720p` Original Fast OR `1080p` HD) with 1:1 PNG<->MP4 naming, jump-cut gt(scene,0.35) + 8-frame QA, single-line cut-to-cut SRT in subtitles/, broadcast LUFS mastering (-16 to -14 LUFS, <= -1.0 dB peak, 0 clips) into final/.",
        "- YouTube Thumbnails ONLY (ROUTE: VIDEO — STRICT Nano Banana Pro Lock): Always route thumbnail generation/redesign/upload requests to ROUTE: VIDEO and lock Nano Banana Pro (16:9, x1) EXCLUSIVELY for High-CTR 4K Glossy YouTube Thumbnails (never Nano Banana 3), saving final 1920x1080 JPG <= 1.8 MB in final/*Thumbnail*.jpg and updating production_manifest.json custom_thumbnail with image_model NANO_BANANA_PRO so the Front Preview updates immediately, then switching Flow back to Nano Banana 3.",
        "Confirm you have read FLOW_AGENTS.md and locked all Google Flow V4 Master Continuity rules by replying ONLY with: FLOW_PROMPT_READY.",
      ].join("\n"),
    },
    {
      chatType: "FLOW_ANALYZE",
      label: "Flow Script Architect",
      linkedKey: `flow-analyze-${conversationId}`,
      model: "gemini-helium-high",
      role: "FLOW_ANALYZE",
      prompt: [
        `SYSTEM TRAINING - ${brand} VIRAL FLOW SCRIPT ARCHITECT V4 (Operator: ${username || brand}):`,
        `Read VIRAL_SCRIPT_PLAYBOOK.md (if present), FLOW_AGENTS.md, .agents/skills/master-continuity-production/SKILL.md, and GEMINI.md in your workspace and permanently lock in ${brand}'s Viral Long-Form & Episodic Storytelling Architecture${nicheNote}:`,
        "1. LAYER 1 PACKAGING + 3-PASS VIRAL PIPELINE: Pitch 3 High-CTR Viral Angles first, then run Pass 1 Draft -> Pass 2 Ruthless Retention Critic (ZERO 'क्या आपको पता है?', 'एक समय की बात है', 'नंबर एक पर है', 'अन्य सुविधाएँ'; strict Instant-0:00 in-media-res hook with ZERO 4s static disclaimer screen, 60-90s re-hooks, escalating clues/stakes, climax twist!) -> Pass 3 Pure Devanagari Polish.",
        "2. 8.0-SECOND BEAT RHYTHM + _AR/_BR/_MG SHOT CLASSIFICATION: Split the entire script cleanly into sequential 8.0s Parts (default 12–17 Scenes x 6 Parts for 16:9 long-form, or crisp episodic scenes for 9:16 series, strictly 14–22 natural spoken words/part) tagged with BOTH audio mode ([NARRATOR], [DIALOGUE: <Character>], or [VISUAL_CINEMATIC]) AND shot type ([AR] Dialogue A-Roll, [BR] Action/OTS B-Roll, or [MG] Motion Graphic Card), plus scene mood hints for dynamic per-scene BGM/SFX! Include 5-Line Viral Retention Scoreboard + 2025–2026 YPP-Safe Packaging (0 #shorts on 16:9, chapters from 0:00, Policy Card).",
        "3. ZERO MID-VIDEO CTA & SCRIPT-ONLY LOCK: Place Moral/Subscribe CTA STRICTLY ONLY on the very last part (Scene N — Part N.last) branded strictly as " + brand + ". Never write camera/visual prompt tables, never call ElevenLabs TTS, and never generate images/videos here (0 credits).",
        "Reply ONLY with: FLOW_ANALYZE_READY.",
      ].join("\n"),
    },
    {
      chatType: "FLOW_VIDEO",
      label: "Flow Video Director",
      linkedKey: `flow-video-${conversationId}`,
      model: "gemini-helium-xhigh",
      role: "FLOW_VIDEO",
      prompt: [
        `SYSTEM TRAINING - ${brand} GOOGLE FLOW VIDEO DIRECTOR V4 — MASTER CONTINUITY & DYNAMIC AUDIO (Operator: ${username || brand}):`,
        `Read FLOW_AGENTS.md, GEMINI.md, and .agents/skills/ (master-continuity-production, google-flow-agent-batch, hyperframes, gsap-core, motion-doctrine, cut-the-curve, seam-craft) in your workspace and permanently lock in ALL ${brand} Master Continuity v4 Production Rules${nicheNote}:`,
        "1. 2-TIER CHARACTER & EMPTY LOCATION LOCK (ZERO DRIFT ACROSS EPISODES!): Lock one Global Visual Style String + unified color palette in ./google_flow/<YYYY-MM>_<video_slug>/bible.json, then generate & store in ./google_flow/_shared_assets/ (reused across Episode 2+ for 0 credits!) AND copy to ingredients/: (a) 01_Character_Portraits/CH01..N full-body studio portraits -> (b) 02_Character_Reference_Sheets/CH00_Master_Character_Reference_Sheet.png (100-180cm height scale lineup!) + CH01..N 5-angle turnarounds (Front, 3/4 Left, Side Left, 3/4 Back, Back + 3 expressions + key props) -> (c) 03_Location_References/LOC01..N character-free empty set plates.",
        "2. STAGE 2 SCENE CONTINUITY CHAIN, _AR/_BR/_MG GRAMMAR & SAFE AREA GRID QC (0 VIDEO CREDITS) + STAGE 3 HUMAN REVIEW GATE: Lock ONE ingredients/sXX_master_ref01.png establishing anchor per scene FIRST, then batch ALL FREE Nano Banana 3 (x1) _AR/_BR/_MG shot start-frames anchored to @CH## + @LOC## + @sXX_master_ref01 + previous approved shot (medium-wide safe-area framing; quarantine failed framing/OTS takes in qa/rejected/). Run `studio-qc-grid check ingredients/ --out qa/qa_grid_safe_area.jpg --aspect auto` + inspect permanent qa/ sheets via read_file, and STOP at Stage 3 for explicit user approval BEFORE spending ANY paid video credits!",
        "3. STAGE 4 DUAL-TAB FLOW AGENT BATCHING, 5-PART ANTI-GLITCH PROMPT LOCK & MULTI-TRACK V2 CUTAWAYS: Run Dual-Tab Google Flow Agent Side-Panel parallel batches (12 clips / 2 scenes simultaneously, preflight-batch, x1 locked, obey `$SOCIAL_STUDIO_FLOW_DOWNLOAD_QUALITY`: `720p` Original Fast OR `1080p` HD verified via ffprobe), ALWAYS rename clips inside Flow to match their 1:1 PNG shot ID before downloading, and structure EVERY 8s video prompt with the 5-Part Zero-Glitch Lock (Identity/Set Anchor + Max 1 Primary Motion across 3 beats + Speaker Lip-Sync Isolation [non-speaker strictly silent, mouth closed] + Single-Take Camera/Light Lock + Hard Anti-Glitch Negative Lock; use Start+End Frames for pose shifts; cut on camera angles & max 1 last-frame hop!). Audit ALL clips via `studio-multitrack-edit qa clips/` (respects `720P`/`1080P` + gt(scene,0.35) + freezedetect) + 8-frame dense QA sheets in qa/. When an 8s dialogue/narration beat needs multiple word-synced visuals, NEVER chop audio — assemble Track V1+A1 (unbroken audio + 15ms crossfades) with Track V2 cutaway overlays ABOVE V1 (Flow _BR/_MG clips, HyperFrames _MG cards, or FREE Ken-Burns Nano Banana 3 PNGs) using `studio-multitrack-edit render --edl build/edit_timeline.json` on GPU 0!",
        "4. DYNAMIC PER-VIDEO BGM/SFX (NEVER CONSTANT!), CUT-TO-CUT SINGLE-LINE SRT, GPU 0 NVENC BROADCAST MASTER & NANO BANANA PRO THUMBNAILS: Source fresh scene-specific mood BGM & bespoke SFX per video via `studio-audio-fetch bgm` / `studio-audio-fetch sfx` (CC0 Openverse/FreePD rotation + ElevenLabs /v1/sound-generation via proxy + SFX_FOLEY_V2 — NEVER constant repetitive tracks or harsh numpy beeps!), apply `studio-pause-cut` on narrator audio, generate validated single-line cut-to-cut Roman Hinglish `.srt` (`<= 30` chars, `₹` Indian commas, `0` gaps) in subtitles/ via `studio-srt-gen` (burn in clean single-line dark-pill `.ass` on 9:16 episodes/Shorts by default; keep 16:9 clean + uploadable `.srt` unless requested), and assemble single-pass Zone 1 (0:00–0:16 Instant Frame-1 Dedicated Viral Hook + slim 0:00–0:03 ticker ONLY) -> Zone 2 (0:16+ Untouched Scenes 01..N + HyperFrames/GSAP whisper-thin HUDs & LEFT whip cuts + optional subtle film grain/light leak VFX + " + brand + " Closing CTA ONLY on final part + 3.2s Closing End-Card) into final/ using **NVIDIA GPU 0 hardware encoding (`-c:v h264_nvenc -gpu 0 -preset p5 -rc vbr -cq 21 -b:v 0 -pix_fmt yuv420p`, fallback `libx264 -crf 21` only if NVENC unavailable)** (1080p30 AAC 192k +faststart; -16 to -14 LUFS, <= -1.0 dB peak, 0 clips, 0 decode errors). For YouTube Thumbnails ONLY, ALWAYS use Nano Banana Pro (16:9, x1), save 1920x1080 JPG <= 1.8 MB in final/*Thumbnail*.jpg, update production_manifest.json custom_thumbnail (image_model: NANO_BANANA_PRO), and switch Flow back to Nano Banana 3 after. Keep clips/audio/ingredients/qa/subtitles/shorts permanently!",
        "Reply ONLY with: FLOW_VIDEO_READY.",
      ].join("\n"),
    },
  ];

  let trainedCount = 0;
  const failedChats = [];

  try {
    console.log(`[train-flow] Starting parallel 3-chat Google Flow training for ${brand} (${conversationId}) in ${cwd}...`);
    await Promise.all(
      targets.map(async (target) => {
        const map = loadSessionMap();
        const existing = map[target.linkedKey];
        if (!force && existing?.cliConversationId && existing?.trainedAt && existing?.flowProfile === "UNIVERSAL_FLOW_STUDIO_V4") {
          console.log(`[train-flow] Skipping already-trained ${target.linkedKey} (cli=${existing.cliConversationId})`);
          trainedCount++;
          if (typeof onTrainingProgress === "function") {
            onTrainingProgress({
              conversationId: `flow-video-${conversationId}`,
              completedChats: trainedCount,
              totalChats: targets.length,
              chatType: target.chatType,
              ok: true,
              message: `${target.label} verified (${trainedCount}/${targets.length})`,
            });
          }
          return;
        }

        let waited = 0;
        while (isTurnActive(target.linkedKey) && waited < 600) {
          await new Promise((r) => setTimeout(r, 5000));
          waited += 5;
        }
        if (isTurnActive(target.linkedKey)) {
          console.warn(`[train-flow] Skipping ${target.linkedKey} — active user turn still running`);
          failedChats.push(target.chatType);
          return;
        }

        activeTrainingKeys.add(target.linkedKey);
        let res = { ok: false, cliConversationId: null };
        try {
          for (let attempt = 1; attempt <= 2; attempt++) {
            res = await runBackgroundTrainingTurn({
              linkedKey: target.linkedKey,
              existingCliId: existing?.cliConversationId || null,
              cwd,
              model: attempt === 1 ? target.model : null,
              prompt: target.prompt,
              role: target.role,
            });
            if (res.ok) break;
            if (attempt < 2) {
              console.warn(`[train-flow] Retrying ${target.linkedKey} with account default model (attempt 2/2)...`);
              await new Promise((r) => setTimeout(r, 1500));
            }
          }
          if (res.ok && res.cliConversationId) {
            const updatedMap = loadSessionMap();
            updatedMap[target.linkedKey] = {
              ...(updatedMap[target.linkedKey] || {}),
              flowProfile: "UNIVERSAL_FLOW_STUDIO_V4",
            };
            saveSessionMap(updatedMap);
            if (typeof onTrainedSession === "function") {
              onTrainedSession({ linkedKey: target.linkedKey, cliConversationId: res.cliConversationId });
            }
          }
          console.log(
            `[train-flow] ${target.linkedKey}: ${res.ok ? "TRAINED" : "FAILED"} (cli=${res.cliConversationId || "none"})`
          );
        } finally {
          activeTrainingKeys.delete(target.linkedKey);
        }

        if (res.ok) {
          trainedCount++;
        } else {
          failedChats.push(target.chatType);
        }

        if (typeof onTrainingProgress === "function") {
          onTrainingProgress({
            conversationId: `flow-video-${conversationId}`,
            completedChats: trainedCount,
            totalChats: targets.length,
            chatType: target.chatType,
            ok: res.ok,
            message: res.ok
              ? `${target.label} trained (${trainedCount}/${targets.length})`
              : `${target.label} training retry failed`,
          });
        }
      })
    );

    const allTrained = trainedCount === targets.length;
    console.log(
      `[train-flow] Completed 3-chat Google Flow training for ${brand} (${conversationId}): ${trainedCount}/${targets.length} trained!`
    );
    if (typeof onTrainingComplete === "function") {
      onTrainingComplete({
        conversationId: `flow-video-${conversationId}`,
        allTrained,
        trainedCount,
        totalChats: targets.length,
        error: allTrained ? "" : `Incomplete Flow training for: ${failedChats.join(", ")}`,
      });
    }
  } catch (err) {
    console.warn(`[train-flow] Unexpected Flow training error for ${conversationId}: ${err.message}`);
    if (typeof onTrainingComplete === "function") {
      onTrainingComplete({
        conversationId: `flow-video-${conversationId}`,
        allTrained: false,
        trainedCount,
        totalChats: targets.length,
        error: err.message,
      });
    }
  } finally {
    trainingInFlight.delete(flightKey);
  }
}

const CHANNEL_SPECIFIC_SKILLS = new Set([
  "polity-in-motion-director",
  "class10-ncert-math-director",
]);

/**
 * Seeds universal HyperFrames, GSAP, Motion Craft, Editing, Packaging, and Google Flow Batch
 * skills into `<targetDir>/.agents/skills/` without overwriting existing custom skills.
 */
function seedUniversalSkills(targetDir) {
  try {
    const root = (process.env.ALLOWED_WORKSPACE_ROOT || "/workspace").trim();
    const candidateSources = [
      path.resolve(root, "_shared_skills"),
      path.resolve(root, "Brainora", ".agents", "skills"),
      path.resolve(root, "RivaanshPrep", ".agents", "skills"),
    ];
    const destRoot = path.join(targetDir, ".agents", "skills");
    fs.mkdirSync(destRoot, { recursive: true });
    let copied = 0;
    for (const srcRoot of candidateSources) {
      if (!fs.existsSync(srcRoot)) continue;
      for (const entry of fs.readdirSync(srcRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || CHANNEL_SPECIFIC_SKILLS.has(entry.name)) continue;
        const destSkill = path.join(destRoot, entry.name);
        if (fs.existsSync(destSkill)) continue;
        const srcSkill = path.join(srcRoot, entry.name);
        try {
          fs.cpSync(srcSkill, destSkill, { recursive: true, force: false });
          copied++;
        } catch {
          // skip unreadable individual skill
        }
      }
    }
    if (copied > 0) {
      console.log(`[workspace] Seeded ${copied} universal skill(s) into ${destRoot}`);
    }
  } catch (err) {
    console.warn(`[workspace] Skill seeding notice for ${targetDir}: ${err.message}`);
  }
}

/**
 * Seeds the 7 real CC0 stereo studio Foley WAVs (`SFX_FOLEY_V2`) into `<targetDir>/<studioSubdir>/_shared_assets/sfx_foley_v2/`
 * so every new creator workspace has clean broadcast Foley on Day 1 (zero synthetic numpy beeps!).
 */
function seedSharedFoleyPack(targetDir, studioSubdir = "motion_studio") {
  try {
    const root = (process.env.ALLOWED_WORKSPACE_ROOT || "/workspace").trim();
    const candidateSources = [
      path.resolve(root, "_shared_sfx_foley_v2"),
      path.resolve(root, "Brainora", "motion_studio", "_shared_assets", "option_a_vox_kit", "assets"),
      path.resolve(root, "RivaanshPrep", "google_flow", "_shared_assets", "option_a_vox_kit", "assets"),
    ];
    const srcDir = candidateSources.find((d) => fs.existsSync(d));
    if (!srcDir) return;
    const destDir = path.join(targetDir, studioSubdir, "_shared_assets", "sfx_foley_v2");
    fs.mkdirSync(destDir, { recursive: true });
    let copied = 0;
    for (const name of fs.readdirSync(srcDir)) {
      if (!/^sfx_.*\.wav$/i.test(name)) continue;
      const destFile = path.join(destDir, name);
      if (fs.existsSync(destFile)) continue;
      try {
        fs.copyFileSync(path.join(srcDir, name), destFile);
        copied++;
      } catch {
        // ignore individual copy error
      }
    }
    if (copied > 0) {
      console.log(`[workspace] Seeded ${copied} CC0 SFX_FOLEY_V2 WAV(s) into ${destDir}`);
    }
  } catch (err) {
    console.warn(`[workspace] Foley seeding notice for ${targetDir}: ${err.message}`);
  }
}

/**
 * Day-1 Master Continuity v4 Pre-Provisioning Kit:
 * Automatically scaffolds organized shared folders (`00_Production_Assets`, `01_Character_Portraits`,
 * `02_Character_Reference_Sheets`, `03_Location_References`), Master Safe Area Grid templates
 * (`9:16` + `16:9`), and the quick-reference checklist whenever ANY new user or Flow chat is created.
 */
export function seedMasterContinuityKit(targetDir, studioSubdir = "google_flow") {
  try {
    const sharedRoot = path.join(targetDir, studioSubdir, "_shared_assets");
    const prodAssetsDir = path.join(sharedRoot, "00_Production_Assets");
    const subdirs = [
      prodAssetsDir,
      path.join(sharedRoot, "01_Character_Portraits"),
      path.join(sharedRoot, "02_Character_Reference_Sheets"),
      path.join(sharedRoot, "03_Location_References"),
    ];
    for (const d of subdirs) {
      fs.mkdirSync(d, { recursive: true });
    }

    const root = (process.env.ALLOWED_WORKSPACE_ROOT || "/workspace").trim();
    const sharedGridSources = [
      path.resolve(root, "_shared_assets", "00_Production_Assets"),
      path.resolve(root, "_shared_tools", "grids"),
    ];
    for (const [aspect, fname] of [
      ["9:16", "Master_Grid_Safe_Area_9x16.png"],
      ["16:9", "Master_Grid_Safe_Area_16x9.png"],
    ]) {
      const destFile = path.join(prodAssetsDir, fname);
      if (fs.existsSync(destFile)) continue;
      let copied = false;
      for (const sDir of sharedGridSources) {
        const candidate = path.join(sDir, fname);
        if (fs.existsSync(candidate)) {
          try {
            fs.copyFileSync(candidate, destFile);
            copied = true;
            break;
          } catch {}
        }
      }
      if (!copied) {
        try {
          spawnSync("studio-qc-grid", ["template", "--aspect", aspect, "--out", destFile], {
            stdio: "ignore",
            timeout: 15_000,
          });
        } catch {}
      }
    }

    const checklistPath = path.join(prodAssetsDir, "MASTER_CONTINUITY_CHECKLIST.md");
    if (!fs.existsSync(checklistPath)) {
      fs.writeFileSync(
        checklistPath,
        [
          "# Master Continuity & Dynamic Audio Checklist (v4)",
          "",
          "1. **2-Tier Characters (`01_Character_Portraits/` -> `02_Character_Reference_Sheets/`):**",
          "   - `CH01..N_<Name>.png` full-body studio portrait -> `CH00_Master_Character_Reference_Sheet.png` (100-180cm height scale!) + `CH01..N_Character_Reference_Sheet.png` (5-angle turnaround + 3 expressions + key props).",
          "2. **Empty Locations (`03_Location_References/`):** `LOC01..N_<Location>_<Time>.png` character-free set plates.",
          "3. **Per-Scene Anchor & 3-Shot Grammar:** Lock `sXX_master_ref01.png` FIRST per scene; tag shots `_AR` (Dialogue), `_BR` (Action/OTS), `_MG` (Clean English/Hinglish Graphic Card); quarantine rejects in `qa/rejected/`.",
          "4. **Safe Area QC (`studio-qc-grid`):** Run `studio-qc-grid check ingredients/ --out qa/qa_grid_safe_area.jpg --aspect auto` BEFORE paid video credits.",
          "5. **Dynamic Per-Video BGM & SFX (`studio-audio-fetch`):** NEVER reuse one constant track! Run `studio-audio-fetch bgm --mood \"<scene mood>\"` & `studio-audio-fetch sfx \"<action sound>\"` per scene + `studio-pause-cut` on voiceover.",
          "6. **Single-Line Cut-to-Cut Hinglish SRT (`studio-srt-gen`):** Save `subtitles/<Slug>_Hinglish_Single_Line_CutToCut.srt` (`<= 30` chars, `₹` commas, `0` gaps) + clean 1-line dark-pill burn-in on `9:16` by default.",
          "7. **5-Part Zero-Glitch 8s Prompt + Multi-Track V2 Word-Synced Cutaways (`studio-multitrack-edit` on GPU 0):** Max 1 primary motion per 8s clip, explicit Speaker Lip-Sync Isolation, Start+End Frames for pose shifts, `studio-multitrack-edit qa clips/`, and Track-V2 word-synced B-Roll/MG/Ken-Burns overlays ABOVE unbroken V1+A1 with 15ms audio crossfades on NVIDIA GPU 0 (`h264_nvenc -gpu 0`).",
          "",
        ].join("\n"),
        "utf8"
      );
    }
  } catch (err) {
    console.warn(`[workspace] Master Continuity Kit seeding notice for ${targetDir}: ${err.message}`);
  }
}

/**
 * Provisions a creator's Google Flow Studio workspace (`./google_flow/_shared_assets/` +
 * universal `FLOW_AGENTS.md` if missing or upgraded) and pre-trains all 3 Flow chats
 * (FLOW_PROMPT, FLOW_ANALYZE, FLOW_VIDEO) automatically without overwriting customized rules
 * unless `upgradeRules` is explicitly true.
 */
export function provisionFlowStudioForUser({
  conversationId,
  folderName,
  channelName,
  username,
  contentNiche,
  trainChats = true,
  upgradeRules = false,
  onTrainedSession,
  onTrainingProgress,
  onTrainingComplete,
}) {
  if (!conversationId) return null;
  const map = loadSessionMap();
  const baseExisting = map[conversationId] || {};
  let targetDir = baseExisting.cwd || "";

  if (!targetDir) {
    const safeFolder = String(folderName || channelName || username || conversationId)
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!safeFolder) return null;
    const root = (process.env.ALLOWED_WORKSPACE_ROOT || "/workspace").trim();
    targetDir = path.resolve(root, safeFolder);
  }

  const cwdError = validateWorkspaceCwd(targetDir);
  if (cwdError) {
    console.warn(`[workspace-flow] Refused unsafe Flow provision path: ${cwdError}`);
    return null;
  }

  try {
    fs.mkdirSync(path.join(targetDir, "google_flow", "_shared_assets"), { recursive: true });
    const brand = (channelName || path.basename(targetDir)).trim();

    const flowAgentsPath = path.join(targetDir, "FLOW_AGENTS.md");
    const shouldWriteFlowAgents =
      upgradeRules ||
      !fs.existsSync(flowAgentsPath) ||
      fs.statSync(flowAgentsPath).size < 2500;
    if (shouldWriteFlowAgents) {
      fs.writeFileSync(
        flowAgentsPath,
        buildProductionFlowAgentsMd({ brand, username, contentNiche, targetDir }),
        "utf8"
      );
      console.log(`[workspace-flow] Wrote universal FLOW_AGENTS.md for ${brand} at ${flowAgentsPath}`);
    } else {
      console.log(`[workspace-flow] Preserved existing customized FLOW_AGENTS.md for ${brand} at ${flowAgentsPath}`);
    }

    const geminiPath = path.join(targetDir, "GEMINI.md");
    if (!fs.existsSync(geminiPath)) {
      fs.writeFileSync(geminiPath, buildProductionGeminiMd(), "utf8");
    }

    const playbookPath = path.join(targetDir, "VIRAL_SCRIPT_PLAYBOOK.md");
    if (!fs.existsSync(playbookPath)) {
      fs.writeFileSync(playbookPath, buildProductionViralScriptPlaybookMd({ brand, contentNiche }), "utf8");
    }

    seedUniversalSkills(targetDir);
    seedSharedFoleyPack(targetDir, "google_flow");
    seedMasterContinuityKit(targetDir, "google_flow");

    const freshMap = loadSessionMap();
    if (!freshMap[conversationId]?.cwd) {
      freshMap[conversationId] = {
        ...(freshMap[conversationId] || {}),
        cwd: targetDir,
        model: freshMap[conversationId]?.model || "gemini-helium-xhigh",
      };
      saveSessionMap(freshMap);
    }

    if (trainChats) {
      trainAllThreeFlowChats({
        conversationId,
        cwd: targetDir,
        channelName: brand,
        username,
        contentNiche,
        force: Boolean(upgradeRules),
        onTrainedSession,
        onTrainingProgress,
        onTrainingComplete,
      }).catch((err) => {
        console.warn(`[train-flow] Background Flow training failed for ${conversationId}: ${err.message}`);
      });
    }
    return targetDir;
  } catch (err) {
    console.warn(`[workspace-flow] Flow provisioning failed for ${conversationId}: ${err.message}`);
    return null;
  }
}

/**
 * Safely creates an isolated studio workspace directory + output/ & build/ folders +
 * production-grade AGENTS.md & GEMINI.md for a subscribed creator, maps their base
 * VIDEO conversationId in .cli-sessions.json, and automatically pre-trains all 3 chats
 * (PROMPT_ENGINEER, ANALYZE, VIDEO) — plus all 3 Google Flow chats when flowStudioEnabled is true!
 */
export function provisionWorkspaceForUser({
  conversationId,
  folderName,
  channelName,
  username,
  contentNiche,
  trainChats = true,
  upgradeRules = false,
  flowStudioEnabled = false,
  upgradeFlowRules = false,
  onTrainedSession,
  onTrainingProgress,
  onTrainingComplete,
}) {
  if (!conversationId || !folderName) return null;
  const safeFolder = String(folderName).replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  if (!safeFolder) return null;

  const root = (process.env.ALLOWED_WORKSPACE_ROOT || "/workspace").trim();
  const targetDir = path.resolve(root, safeFolder);
  const cwdError = validateWorkspaceCwd(targetDir);
  if (cwdError) {
    console.warn(`[workspace] Refused unsafe provision path: ${cwdError}`);
    return null;
  }

  try {
    fs.mkdirSync(path.join(targetDir, "output"), { recursive: true });
    fs.mkdirSync(path.join(targetDir, "build"), { recursive: true });
    const brand = (channelName || safeFolder).trim();

    const agentsPath = path.join(targetDir, "AGENTS.md");
    const shouldWriteAgents =
      upgradeRules ||
      !fs.existsSync(agentsPath) ||
      fs.statSync(agentsPath).size < 2500;
    if (shouldWriteAgents) {
      fs.writeFileSync(
        agentsPath,
        buildProductionAgentsMd({ brand, username, contentNiche, targetDir }),
        "utf8"
      );
      console.log(`[workspace] Wrote production AGENTS.md for ${brand} at ${agentsPath}`);
    }

    const geminiPath = path.join(targetDir, "GEMINI.md");
    if (upgradeRules || !fs.existsSync(geminiPath)) {
      fs.writeFileSync(geminiPath, buildProductionGeminiMd(), "utf8");
      console.log(`[workspace] Wrote production GEMINI.md for ${brand} at ${geminiPath}`);
    }

    const playbookPath = path.join(targetDir, "VIRAL_SCRIPT_PLAYBOOK.md");
    if (!fs.existsSync(playbookPath)) {
      fs.writeFileSync(playbookPath, buildProductionViralScriptPlaybookMd({ brand, contentNiche }), "utf8");
      console.log(`[workspace] Wrote VIRAL_SCRIPT_PLAYBOOK.md for ${brand} at ${playbookPath}`);
    }

    fs.mkdirSync(path.join(targetDir, "motion_studio", "_shared_assets"), { recursive: true });
    seedUniversalSkills(targetDir);
    seedSharedFoleyPack(targetDir, "motion_studio");
    seedMasterContinuityKit(targetDir, "motion_studio");

    const map = loadSessionMap();
    const existing = map[conversationId] || {};
    map[conversationId] = {
      ...existing,
      cwd: targetDir,
      model: existing.model || "gemini-helium-xhigh",
    };
    saveSessionMap(map);
    console.log(`[workspace] Provisioned ${targetDir} for conversation ${conversationId}`);

    if (trainChats) {
      trainAllThreeStudioChats({
        conversationId,
        cwd: targetDir,
        channelName: brand,
        username,
        contentNiche,
        force: Boolean(upgradeRules),
        onTrainedSession,
        onTrainingProgress,
        onTrainingComplete,
      })
        .then(() => {
          if (flowStudioEnabled) {
            provisionFlowStudioForUser({
              conversationId,
              folderName: safeFolder,
              channelName: brand,
              username,
              contentNiche,
              trainChats: true,
              upgradeRules: Boolean(upgradeFlowRules),
              onTrainedSession,
            });
          }
        })
        .catch((err) => {
          console.warn(`[train] Background training failed for ${conversationId}: ${err.message}`);
        });
    } else if (flowStudioEnabled) {
      provisionFlowStudioForUser({
        conversationId,
        folderName: safeFolder,
        channelName: brand,
        username,
        contentNiche,
        trainChats: false,
        upgradeRules: Boolean(upgradeFlowRules),
      });
    }
    return targetDir;
  } catch (err) {
    console.warn(`[workspace] Provisioning failed for ${conversationId}: ${err.message}`);
    return null;
  }
}

export function isTurnActive(linkedConversationId) {
  return (
    activeTurns.has(linkedConversationId) ||
    activeAutoContinueTimers.has(linkedConversationId) ||
    pendingQueue.some((item) => item.linkedConversationId === linkedConversationId)
  );
}

export function getQueueStats() {
  return {
    active: activeTurns.size,
    queued: pendingQueue.length,
    maxConcurrent: MAX_TOTAL_CONCURRENT_TURNS,
    lanes: {
      FAST: { active: countActiveInLane("FAST"), max: MAX_CONCURRENT_FAST_TURNS },
      FLOW: { active: countActiveInLane("FLOW"), max: MAX_CONCURRENT_FLOW_TURNS },
      VIDEO: { active: countActiveInLane("VIDEO"), max: MAX_CONCURRENT_VIDEO_TURNS },
    },
  };
}

/**
 * Infers the workspace directory for a linked conversation by scanning its
 * transcript.jsonl for video or workspace paths (e.g. D:\rivaanshprep\...).
 */
function inferWorkspaceCwd(brainDir, conversationId) {
  if (!brainDir || !conversationId) return process.cwd();
  const transcriptPath = path.join(
    brainDir,
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  );
  if (!fs.existsSync(transcriptPath)) return process.cwd();

  try {
    const raw = fs.readFileSync(transcriptPath, "utf8");
    const matches = raw.match(/[A-Za-z]:(?:\\\\|\\|\/)[^"'\r\n<>|*?\]]+\.(?:mp4|mov|webm)/gi) || [];
    for (const m of matches) {
      let normalized = m.replace(/\\\\/g, "\\").replace(/\//g, "\\").replace(/[),.;]+$/, "");
      try {
        normalized = decodeURIComponent(normalized);
      } catch {
        // keep as-is
      }
      if (!fs.existsSync(normalized)) continue;
      let dir = path.dirname(path.normalize(normalized));
      // Walk up out of a per-reel subfolder (e.g. ...\reels\01_...) to the studio root if present
      if (path.basename(path.dirname(dir)).toLowerCase() === "reels") {
        dir = path.dirname(path.dirname(dir));
      }
      if (fs.existsSync(dir)) return path.normalize(dir);
    }
  } catch {
    // fallback to cwd
  }
  return process.cwd();
}

function friendlyToolStatus(toolName) {
  const t = String(toolName || "").toLowerCase();
  if (!t) return "";
  if (t.includes("browser") || t.includes("search_web") || t.includes("url")) {
    return "Browsing web reference...";
  }
  if (t.includes("image")) {
    return "Generating 3D visuals...";
  }
  if (t.includes("run_command")) {
    return "Rendering video & audio...";
  }
  if (t.includes("write") || t.includes("edit") || t.includes("replace")) {
    return "Preparing scene & script...";
  }
  if (t.includes("read") || t.includes("view") || t.includes("list") || t.includes("find")) {
    return "Reviewing studio assets...";
  }
  return "Working on your request...";
}

/**
 * Extracts visible assistant text, safe live status, & init conversation_id
 * from a single NDJSON line emitted by `agy --print --output-format stream-json`.
 */
function extractStreamEvent(line) {
  const trimmed = line.trim();
  if (!trimmed) {
    return { delta: "", finalText: "", initConvId: "", resultError: "", status: "" };
  }
  try {
    const obj = JSON.parse(trimmed);
    if (obj.event === "init" && typeof obj.conversation_id === "string") {
      return {
        delta: "",
        finalText: "",
        initConvId: obj.conversation_id,
        resultError: "",
        status: "Thinking...",
      };
    }
    if (obj.event === "step_update" && obj.step_update) {
      const su = obj.step_update;
      if (su.step_type === "tool" && su.state === "ACTIVE") {
        return {
          delta: "",
          finalText: "",
          initConvId: "",
          resultError: "",
          status: friendlyToolStatus(su.tool_name),
        };
      }
      if (su.step_type === "agent_response" && typeof su.text_delta === "string") {
        return {
          delta: su.text_delta,
          finalText: "",
          initConvId: "",
          resultError: "",
          status: "Writing response...",
        };
      }
    }
    if (obj.event === "result" && obj.result) {
      return {
        delta: "",
        finalText: typeof obj.result.response === "string" ? obj.result.response : "",
        initConvId: typeof obj.result.conversation_id === "string" ? obj.result.conversation_id : "",
        resultError: typeof obj.result.error === "string" ? obj.result.error : "",
        status: "",
      };
    }
    if (typeof obj.delta === "string") {
      return { delta: obj.delta, finalText: "", initConvId: "", resultError: "", status: "" };
    }
    if (obj.type === "text" && typeof obj.text === "string") {
      return { delta: obj.text, finalText: "", initConvId: "", resultError: "", status: "" };
    }
    if (obj.type === "assistant" && obj.message && typeof obj.message.content === "string") {
      return { delta: "", finalText: obj.message.content, initConvId: "", resultError: "", status: "" };
    }
    if (typeof obj.result === "string") {
      return { delta: "", finalText: obj.result, initConvId: "", resultError: "", status: "" };
    }
    if (typeof obj.content === "string" && obj.role !== "user") {
      return { delta: obj.content, finalText: "", initConvId: "", resultError: "", status: "" };
    }
    return { delta: "", finalText: "", initConvId: "", resultError: "", status: "" };
  } catch {
    return { delta: trimmed + "\n", finalText: "", initConvId: "", resultError: "", status: "" };
  }
}

function isInvalidModelSelectionError(text) {
  return /invalid model selection|is not recognized as a known model or custom model/i.test(String(text || ""));
}

async function spawnAgyProcess({
  linkedConversationId,
  ttsConversationId = null,
  sessionKey,
  cliConversationId,
  cwd,
  model = null,
  prompt,
  executionMode = "LOCAL",
  maxVideoMinutes = 0,
  remainingCredits = 0,
  unlimitedCredits = false,
  elevenLabsConfig = null,
  flowMode = false,
  flowConfig = null,
  vidiqConfig = null,
  lane = "VIDEO",
  requestId,
  allowFallback,
  modelFallbackStage = 0,
  autoContinueCount = 0,
  priorReplyPrefix = "",
  onStatus,
  onChunk,
  onDone,
  onError,
}) {
  const isRemote = executionMode === "REMOTE";
  const args = [];
  if (isRemote) {
    args.push("--remote-agent");
  }
  if (model) {
    args.push("--model", model);
  }
  if (cliConversationId) {
    args.push("--conversation", cliConversationId);
  }
  const defaultTurnTimeoutSec = Math.max(
    1800,
    Number.parseInt(process.env.AGY_TURN_TIMEOUT_SEC || "7200", 10) || 7200
  );
  const flowTurnTimeoutSec = Math.max(
    defaultTurnTimeoutSec,
    Number.parseInt(process.env.FLOW_TURN_TIMEOUT_SEC || "14400", 10) || 14400
  );
  const turnTimeoutArg = `${flowMode ? flowTurnTimeoutSec : defaultTurnTimeoutSec}s`;
  const headlessNoStopRule =
    "4. HEADLESS CONTINUOUS TURN RULE (CRITICAL — NEVER STOP MID-BATCH!): You are running in headless CLI mode (`agy --print`). Calling `schedule` or ending your turn with 'Checking back in ~40s / ~50s' IMMEDIATELY TERMINATES the turn and forces the creator to manually type 'continue'! NEVER end your turn while Flow images, Flow videos, or FFmpeg/Remotion renders are still running — wait synchronously inside `run_command` (e.g. `sleep 25` polling loop) or `evaluate_script` until every wave completes, collect & QA all assets, and ONLY end your turn when the full requested stage is 100% DONE (Stage 3 Human Review presented with QA sheets, or Final Master MP4 delivered) or blocked on login/credits.";
  const effectivePrompt =
    !flowMode && /\[SOCIAL_STUDIO_VIDEO_DIRECTOR_MODE\]/.test(String(prompt || ""))
      ? `${prompt}\n\n[LIVE WORKER QUALITY ENFORCEMENT — MANDATORY ON EVERY TURN]\n1. ZERO-DEAD-PAUSE AUDIO & DYNAMIC BGM/SFX: ALWAYS run \`studio-pause-cut audio <raw_clip> <tight.wav> --remap-json <remap.json>\` (pre-installed in PATH — adaptive p85-17.5dB breath-reject + 0ms overlap-add crossfade!) on EVERY ElevenLabs clip BEFORE rendering (and remap word timings with \`remap.json\` or \`studio-pause-cut timings\`), keeping inter-scene gaps strictly \`0.02s-0.05s\` (NEVER copy legacy \`trim_silence()\` or \`0.20s\` gaps!). Source fresh per-video/per-scene mood BGM & bespoke SFX via \`studio-audio-fetch\` (NEVER repeat one constant track across videos!).\n2. @polityinmotion EVERY-SECOND MOTION GRAPHICS & MASTER CONTINUITY v4: Trigger a fresh word-synced kinetic visual beat every \`0.6s-1.2s\` (\`>= 0.85\` visual events/sec = 40-55+ animations per 50s Short, ZERO \`>1.5s\` static holds!). For recurring characters/rooms lock 2-tier \`CH00\`/\`CH01..N\` + \`LOC01..N\` sheets, verify framing with \`studio-qc-grid check\`, and save cut-to-cut single-line Roman Hinglish \`.srt\` in \`subtitles/\` via \`studio-srt-gen\`.\n${buildEncoderEnforcementNote(false)}\n${headlessNoStopRule}`
      : flowMode && /\[SOCIAL_STUDIO_FLOW_VIDEO_DIRECTOR_MODE\]|FLOW_VIDEO|Stage 2|Stage 4/i.test(String(prompt || ""))
      ? `${prompt}\n\n[LIVE FLOW WORKER MASTER CONTINUITY v4 ENFORCEMENT — MANDATORY]\n1. 2-TIER CAST & EMPTY LOCATION LOCK: Lock \`CH01..N\` full-body portraits -> \`CH00\` 100-180cm height-scale lineup + \`CH01..N\` 5-angle turnarounds + \`LOC01..N\` empty rooms (reuse from \`_shared_assets/\` on Episode 2+!) + per-scene \`sXX_master_ref01.png\` anchor + \`_AR\`/\`_BR\`/\`_MG\` 1:1 PNG<->MP4 pairing + 180-degree \`eyeline\`/camera blocking in manifest + \`studio-qc-grid check\` Safe Area QC (quarantine rejects in \`qa/rejected/\`).\n2. 5-PART ZERO-GLITCH 8s FLOW PROMPT, VOICE TIMBRE & SURGICAL RETAKES: For narrator videos run Audio-First (\`studio-pause-cut\` + \`timings.json\` BEFORE video batches). Always animate verified Start Frames (Start+End Frames for bigger pose shifts; cut on angle changes; max 1 last-frame hop), max 1 primary motion per 8s clip, explicit Speaker Lip-Sync Isolation + verbatim \`voice_timbre_lock\` from \`bible.json\`, and audit clips with \`studio-multitrack-edit qa clips/\`. When fixing 1 shot, do a SURGICAL single-shot retake (\`preflight-batch {count: 1}\`, 0 wasted credits on other clips/audio!).\n${buildEncoderEnforcementNote(true)}\n${headlessNoStopRule}`
      : prompt;
  args.push(
    "--dangerously-skip-permissions",
    "--print-timeout",
    turnTimeoutArg,
    "--output-format",
    "stream-json",
    `--print=${effectivePrompt}`
  );

  const ttsSessionToken = crypto.randomUUID().replace(/-/g, "");
  const safeMaxMins = Math.max(0, Number(maxVideoMinutes) || 0);
  const safeRemainingCredits = Math.max(0, Number(remainingCredits) || 0);
  registerTtsTurnBudget(ttsSessionToken, {
    maxVideoMinutes: safeMaxMins,
    remainingCredits: safeRemainingCredits,
    unlimitedCredits: Boolean(unlimitedCredits),
    conversationId: ttsConversationId || linkedConversationId,
    requestId,
    elevenLabsConfig,
    cwd,
  });

  const isHybridMotionFlow = Boolean(!flowMode && flowConfig?.enabled && !flowConfig?.imageOnly);
  const isFlowImageOnly = Boolean(!flowMode && flowConfig?.enabled && flowConfig?.imageOnly);
  const flowSessionToken =
    (flowMode || isHybridMotionFlow || isFlowImageOnly) && flowConfig?.enabled
      ? crypto.randomUUID().replace(/-/g, "")
      : "";
  let flowCdpUrl = "";
  if (flowSessionToken) {
    registerFlowTurnBudget(flowSessionToken, {
      ...flowConfig,
      hybridMotion: isHybridMotionFlow || Boolean(flowConfig?.hybridMotion),
      imageOnly: isFlowImageOnly || Boolean(flowConfig?.imageOnly),
      conversationId: ttsConversationId || linkedConversationId,
      requestId,
      cwd,
    });
    const activeFlowBudget = getFlowTurnStatus(flowSessionToken);
    if (activeFlowBudget?.stagingInDir) {
      try {
        fs.mkdirSync(activeFlowBudget.stagingInDir, { recursive: true });
      } catch {}
      // Allow agy's MCP upload_file tool strictly inside THIS turn's private staging folder (never downloads or other users)
      args.unshift("--add-dir", activeFlowBudget.stagingInDir);
    }
    try {
      const gate = await openFlowCdpGate(flowSessionToken);
      flowCdpUrl = gate.url;
    } catch (err) {
      console.warn(`[agy] Failed to open ephemeral Flow CDP gate: ${err.message}`);
    }
  }

  console.log(
    `[agy] Running turn ${requestId} [${isRemote ? "REMOTE" : "LOCAL"}]${flowMode ? ` [FLOW:${flowConfig?.model || "VEO_3_1_LITE"} dl=${flowConfig?.downloadQuality || "720P"}${flowCdpUrl ? " cdp=GATED" : ""}]` : isHybridMotionFlow ? ` [MOTION_FLOW:${flowConfig?.model || "OMNI_1_2_FLASH"}:${flowConfig?.generationMode || "TEXT_TO_VIDEO"} max=${flowConfig?.maxScenes || 5}${flowCdpUrl ? " cdp=GATED" : ""}]` : isFlowImageOnly ? ` [FLOW_IMAGE_ONLY${flowCdpUrl ? " cdp=GATED" : ""}]` : ""}${vidiqConfig?.apiKey ? " [vidiq=LINKED]" : ""}${model ? ` [model=${model}]` : ""}${safeMaxMins > 0 ? ` [max=${safeMaxMins}m]` : ""}[credits=${unlimitedCredits ? "UNLIMITED" : safeRemainingCredits}]${elevenLabsConfig?.voiceId ? `[voice=${elevenLabsConfig.voiceId}]` : ""} on ${cliConversationId ? `cli=${cliConversationId}` : "new session"} (linked=${linkedConversationId}, cwd=${cwd})`
  );
  const agyBin = process.platform === "win32" ? "agy.exe" : "agy";
  const child = spawn(agyBin, args, {
    cwd,
    env: buildChildEnv({
      ttsSessionToken,
      flowSessionToken,
      flowCdpUrl,
      flowConfig: flowSessionToken ? flowConfig : null,
      maxVideoMinutes: safeMaxMins,
      remainingCredits: safeRemainingCredits,
      unlimitedCredits: Boolean(unlimitedCredits),
      elevenLabsConfig,
      vidiqConfig,
    }),
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  activeTurns.set(linkedConversationId, child);
  activeTurnLanes.set(linkedConversationId, lane);

  let stdoutBuf = "";
  let accumulated = "";
  let explicitFinal = "";
  let discoveredCliId = cliConversationId || "";
  let resultError = "";
  let stderrBuf = "";

  let lastStatus = "";
  function processLine(line) {
    const ev = extractStreamEvent(line);
    if (ev.initConvId) discoveredCliId = ev.initConvId;
    if (ev.resultError) resultError = ev.resultError;
    if (ev.status && ev.status !== lastStatus && typeof onStatus === "function") {
      lastStatus = ev.status;
      onStatus(ev.status);
    }
    if (ev.delta) {
      accumulated += ev.delta;
      onChunk(ev.delta);
    }
    if (ev.finalText) {
      explicitFinal = ev.finalText;
    }
  }

  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, nl);
      stdoutBuf = stdoutBuf.slice(nl + 1);
      processLine(line);
    }
  });

  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString("utf8");
  });

  child.on("error", (err) => {
    activeTurns.delete(linkedConversationId);
    activeTurnLanes.delete(linkedConversationId);
    const ttsStatus = getTtsTurnStatus(ttsSessionToken);
    clearTtsTurnBudget(ttsSessionToken);
    clearFlowTurnBudget(flowSessionToken);
    onError(`Failed to spawn agy CLI: ${err.message}`, { ttsCalls: ttsStatus?.calls || 0 });
    drainQueue();
    dispatchQueuedFollowUps(linkedConversationId);
  });

  child.on("close", (code) => {
    activeTurns.delete(linkedConversationId);
    activeTurnLanes.delete(linkedConversationId);
    const ttsStatus = getTtsTurnStatus(ttsSessionToken);
    const flowStatus = getFlowTurnStatus(flowSessionToken);
    clearTtsTurnBudget(ttsSessionToken);
    clearFlowTurnBudget(flowSessionToken);
    if (child._stoppedByUser) {
      cancelledTurns.delete(linkedConversationId);
      console.log(`[agy] Turn ${requestId} stopped cleanly by user (${linkedConversationId})`);
      onDone("", {
        stoppedByUser: true,
        creditBlockedZeroSpend:
          (ttsStatus?.calls || 0) === 0 && (flowStatus?.scenesGenerated || 0) === 0,
      });
      drainQueue();
      return;
    }
    if (stdoutBuf.trim()) {
      processLine(stdoutBuf);
    }

    const combinedErr = (resultError || stderrBuf || "").trim();
    const hasResultFailure = Boolean(resultError) && !accumulated.trim() && !explicitFinal.trim();
    const failed = code !== 0 || hasResultFailure;
    const isNotFound = /trajectory not found|not_found|conversation\s+.*not found/i.test(combinedErr);
    const isInvalidModel = isInvalidModelSelectionError([resultError, stderrBuf].filter(Boolean).join("\n"));

    // Desktop IDE conversations aren't in the CLI trajectory store — auto-create a
    // persistent CLI session mapped to this linkedConversationId and retry once!
    if (failed && isNotFound && allowFallback) {
      console.warn(
        `[agy] Conversation ${cliConversationId} is not in CLI store (Desktop IDE trajectory). Creating persistent CLI session in ${cwd}...`
      );
      spawnAgyProcess({
        linkedConversationId,
        ttsConversationId,
        sessionKey,
        cliConversationId: null,
        cwd,
        model,
        prompt,
        executionMode,
        maxVideoMinutes: safeMaxMins,
        remainingCredits: ttsStatus ? ttsStatus.remainingCredits : safeRemainingCredits,
        unlimitedCredits: Boolean(unlimitedCredits),
        elevenLabsConfig,
        flowMode,
        flowConfig,
        vidiqConfig,
        requestId,
        allowFallback: false,
        modelFallbackStage,
        onStatus,
        onChunk,
        onDone,
        onError,
      });
      return;
    }

    // Transient DNS/fetchUserInfo timeouts can leave agy's remote model catalog empty at startup,
    // or an account tier may not expose the selected model. Note: `agy --output-format stream-json`
    // exits with code 0 even when result.status === "ERROR", so check `failed` (not `code !== 0`).
    // Retry once with the same model after a short backoff, then fall back once to the CLI default model.
    if (failed && isInvalidModel && !accumulated.trim() && !explicitFinal.trim() && model && modelFallbackStage < 2) {
      const retrySameModel = modelFallbackStage === 0;
      const nextModel = retrySameModel ? model : null;
      const delayMs = retrySameModel ? 2500 : 500;
      console.warn(
        retrySameModel
          ? `[agy] Model "${model}" unrecognized on startup (possible catalog timeout) — retrying in ${delayMs}ms...`
          : `[agy] Model "${model}" still unavailable for this account — falling back to account default model (omitting --model)...`
      );
      if (typeof onStatus === "function") {
        onStatus(
          retrySameModel
            ? `Model ${model} not loaded yet — retrying...`
            : `Model ${model} unavailable on this account — using default model...`
        );
      }
      setTimeout(() => {
        spawnAgyProcess({
          linkedConversationId,
          ttsConversationId,
          sessionKey,
          cliConversationId,
          cwd,
          model: nextModel,
          prompt,
          executionMode,
          maxVideoMinutes: safeMaxMins,
          remainingCredits: ttsStatus ? ttsStatus.remainingCredits : safeRemainingCredits,
          unlimitedCredits: Boolean(unlimitedCredits),
          elevenLabsConfig,
          flowMode,
          flowConfig,
          vidiqConfig,
          requestId,
          allowFallback,
          modelFallbackStage: modelFallbackStage + 1,
          onStatus,
          onChunk,
          onDone,
          onError,
        });
      }, delayMs);
      return;
    }

    if (!failed) {
      if (discoveredCliId) {
        const map = loadSessionMap();
        const key = sessionKey || linkedConversationId;
        const prev = map[key] || {};
        const rotatedNow = Boolean(prev.cliConversationId && prev.cliConversationId !== discoveredCliId);
        const nextTurns = rotatedNow ? 1 : Number(prev.turnCount || 0) + 1;
        map[key] = {
          ...prev,
          cliConversationId: discoveredCliId,
          cwd,
          ...(model ? { model } : {}),
          turnCount: nextTurns,
          lastUsedAt: new Date().toISOString(),
          ...(rotatedNow ? { rotatedAt: new Date().toISOString() } : {}),
        };
        saveSessionMap(map);
      }
      let finalReply = (explicitFinal || accumulated).trim();
      const zeroSpendCreditBlock = Boolean(
        (ttsStatus?.creditBlocked && (ttsStatus?.calls || 0) === 0) ||
          (flowStatus?.creditBlocked && (flowStatus?.scenesGenerated || 0) === 0)
      );
      if (flowStatus?.creditBlocked && flowStatus.creditBlockMessage) {
        if (!/insufficient studio credits/i.test(finalReply)) {
          finalReply = flowStatus.creditBlockMessage;
        }
      } else if (ttsStatus?.creditBlocked && ttsStatus.creditBlockMessage) {
        if (!/insufficient studio credits/i.test(finalReply)) {
          finalReply = ttsStatus.creditBlockMessage;
        }
      } else if (ttsStatus?.blocked && ttsStatus.blockMessage) {
        if (!/can't generate long video/i.test(finalReply)) {
          finalReply = ttsStatus.blockMessage;
        }
      }

      // Headless Auto-Continue Safety Net: if the agent accidentally ended a VIDEO/FLOW turn mid-wave
      // (e.g. "Checking back in ~40s..." after invoking `schedule`), wait cleanly and auto-resume the
      // same CLI session so creators NEVER have to keep typing "continue"!
      const canAutoContinue =
        !cancelledTurns.has(linkedConversationId) &&
        !flowStatus?.creditBlocked &&
        !ttsStatus?.creditBlocked &&
        !ttsStatus?.blocked &&
        autoContinueCount < MAX_HEADLESS_AUTO_CONTINUES &&
        (flowMode || lane === "VIDEO" || lane === "FLOW");
      const pauseCheck = canAutoContinue
        ? detectPrematureMidWorkPause(finalReply)
        : { shouldContinue: false, delaySec: 0, reason: "" };

      if (pauseCheck.shouldContinue && (discoveredCliId || cliConversationId)) {
        const nextCount = autoContinueCount + 1;
        const resumeCliId = discoveredCliId || cliConversationId;
        const nextCredits = ttsStatus
          ? Math.max(0, Number(ttsStatus.remainingCredits ?? safeRemainingCredits))
          : safeRemainingCredits;
        const mergedPrefix = priorReplyPrefix
          ? `${priorReplyPrefix}\n\n---\n\n${finalReply}`
          : finalReply;
        console.log(
          `[agy] Auto-continuing premature mid-work pause (${nextCount}/${MAX_HEADLESS_AUTO_CONTINUES}, wait=${pauseCheck.delaySec}s, ${pauseCheck.reason}) on cli=${resumeCliId}`
        );
        if (typeof onStatus === "function") {
          onStatus(
            `Auto-continuing in ${pauseCheck.delaySec}s (${nextCount}/${MAX_HEADLESS_AUTO_CONTINUES}) — waiting for active wave to finish...`
          );
        }
        if (typeof onChunk === "function") {
          onChunk(`\n\n⏳ *Auto-continuing in ${pauseCheck.delaySec}s to check completed wave (${nextCount}/${MAX_HEADLESS_AUTO_CONTINUES})...*\n\n`);
        }
        const timer = setTimeout(() => {
          activeAutoContinueTimers.delete(linkedConversationId);
          if (cancelledTurns.has(linkedConversationId)) {
            cancelledTurns.delete(linkedConversationId);
            onDone(mergedPrefix, {
              stoppedByUser: true,
              creditBlockedZeroSpend: zeroSpendCreditBlock,
              executedCliId: resumeCliId,
            });
            drainQueue();
            return;
          }
          const resumePrompt = [
            `[AUTO_CONTINUE_HEADLESS #${nextCount} — DO NOT STOP WHILE GENERATION/RENDER IS IN PROGRESS]`,
            `The ~${pauseCheck.delaySec}s wait has elapsed. Immediately inspect, download, verify QA, and finish the active wave/stage you started in the previous message.`,
            `CRITICAL HEADLESS RULE: NEVER call \`schedule\` timers and NEVER end your turn with "Checking back in ~40s" — wait synchronously via \`run_command\` (\`sleep 25\`) or \`evaluate_script\` polling until the wave finishes, and ONLY end your turn when the full requested stage is DONE (Stage 3 Review ready with QA sheets, or Final Master MP4 delivered) or requires explicit user sign-in/approval!`,
          ].join("\n");
          spawnAgyProcess({
            linkedConversationId,
            ttsConversationId,
            sessionKey,
            cliConversationId: resumeCliId,
            cwd,
            model,
            prompt: resumePrompt,
            executionMode,
            maxVideoMinutes: safeMaxMins,
            remainingCredits: nextCredits,
            unlimitedCredits: Boolean(unlimitedCredits),
            elevenLabsConfig,
            flowMode,
            flowConfig,
            vidiqConfig,
            lane,
            requestId,
            allowFallback: false,
            modelFallbackStage: 0,
            autoContinueCount: nextCount,
            priorReplyPrefix: mergedPrefix,
            onStatus,
            onChunk,
            onDone,
            onError,
          });
        }, pauseCheck.delaySec * 1000);

        activeAutoContinueTimers.set(linkedConversationId, {
          timer,
          onStopped: () => {
            onDone(mergedPrefix, {
              stoppedByUser: true,
              creditBlockedZeroSpend: zeroSpendCreditBlock,
              executedCliId: resumeCliId,
            });
            drainQueue();
          },
        });
        return;
      }

      const fullReply = priorReplyPrefix
        ? `${priorReplyPrefix}\n\n---\n\n${finalReply}`
        : finalReply;
      console.log(
        `[agy] Turn ${requestId} finished cleanly (${fullReply.length} chars, cli=${discoveredCliId}${autoContinueCount > 0 ? `, autoContinues=${autoContinueCount}` : ""})`
      );
      onDone(fullReply, {
        creditBlockedZeroSpend: zeroSpendCreditBlock,
        executedCliId: discoveredCliId || cliConversationId || "",
      });
    } else if (flowStatus?.creditBlocked && flowStatus.creditBlockMessage) {
      console.warn(`[agy] Turn ${requestId} stopped by Google Flow Studio Credit gate`);
      onDone(flowStatus.creditBlockMessage, {
        creditBlockedZeroSpend: (flowStatus?.scenesGenerated || 0) === 0,
      });
    } else if (ttsStatus?.creditBlocked && ttsStatus.creditBlockMessage) {
      console.warn(`[agy] Turn ${requestId} stopped by Studio Credit balance gate`);
      onDone(ttsStatus.creditBlockMessage, { creditBlockedZeroSpend: (ttsStatus?.calls || 0) === 0 });
    } else if (ttsStatus?.blocked && ttsStatus.blockMessage) {
      console.warn(`[agy] Turn ${requestId} stopped by ElevenLabs video duration limit (${safeMaxMins}m)`);
      onDone(ttsStatus.blockMessage, { creditBlockedZeroSpend: false });
    } else {
      const errMsg = combinedErr || `agy exited with code ${code}`;
      console.warn(`[agy] Turn ${requestId} failed: ${errMsg}`);
      onError(errMsg, { ttsCalls: ttsStatus?.calls || 0 });
    }
    drainQueue();
    dispatchQueuedFollowUps(linkedConversationId);
  });
}

async function downloadAttachments(attachments, cwd) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const attachDir = path.join(cwd, "_attachments");
  fs.mkdirSync(attachDir, { recursive: true });
  const savedPaths = [];
  for (const att of attachments) {
    if (!att?.downloadUrl) continue;
    try {
      const safeName = String(att.fileName || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
      const dest = path.join(attachDir, `${Date.now()}_${safeName}`);
      const res = await fetch(att.downloadUrl);
      if (!res.ok) {
        console.warn(`[agy] Failed to download attachment ${safeName}: ${res.status}`);
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest, buf);
      savedPaths.push({ fileName: att.fileName || safeName, localPath: dest });
      console.log(`[agy] Saved attachment to ${dest}`);
    } catch (err) {
      console.warn("[agy] Error downloading attachment:", err.message);
    }
  }
  return savedPaths;
}

/**
 * Executes a single turn for a linked Antigravity conversationId using `agy.exe`
 * and streams chunks via callbacks.
 */
export async function runAgyTurn({
  brainDir,
  conversationId,
  prompt,
  attachments = [],
  executionMode = "LOCAL",
  model = null,
  promptEngineerModel = null,
  priority = "NORMAL",
  maxVideoMinutes = 0,
  remainingCredits = 0,
  unlimitedCredits = false,
  elevenLabsConfig = null,
  flowMode = false,
  flowConfig = null,
  vidiqConfig = null,
  workspaceBaseId = null,
  promptHubMode = false,
  autoRoute = false,
  baseVideoConversationId = null,
  videoModel = "gemini-helium-xhigh",
  analyzeConversationId = null,
  analyzeModel = "gemini-helium-high",
  analyzePromptPrefix = "",
  recentAssistantContext = "",
  requestId,
  onStatus,
  onPromptEngineered,
  onRoutedTurnStart,
  onRoutedTurnDone,
  onChunk,
  onDone,
  onError,
}) {
  if (isTurnActive(conversationId)) {
    const existing = perConvFollowUpQueue.get(conversationId) || [];
    existing.push({
      brainDir,
      conversationId,
      prompt,
      attachments,
      executionMode,
      model,
      promptEngineerModel,
      priority,
      maxVideoMinutes,
      remainingCredits,
      unlimitedCredits,
      elevenLabsConfig,
      flowMode,
      flowConfig,
      vidiqConfig,
      promptHubMode,
      autoRoute,
      baseVideoConversationId,
      videoModel,
      analyzeConversationId,
      analyzeModel,
      analyzePromptPrefix,
      recentAssistantContext,
      requestId,
      onStatus,
      onPromptEngineered,
      onRoutedTurnStart,
      onRoutedTurnDone,
      onChunk,
      onDone,
      onError,
    });
    perConvFollowUpQueue.set(conversationId, existing);
    console.log(
      `[queue] Queued follow-up #${existing.length} for ${conversationId} while active turn is running (requestId=${requestId})`
    );
    if (typeof onStatus === "function") {
      onStatus(
        `Follow-up queued (#${existing.length}) — will run right after current step finishes...`
      );
    }
    return;
  }

  const isRemote = executionMode === "REMOTE";
  const convStr = String(conversationId || "");
  const isFlow = Boolean(flowMode || convStr.startsWith("flow-"));
  const isAnalyze = convStr.startsWith("analyze-") || convStr.startsWith("flow-analyze-");
  const isPromptEng = convStr.startsWith("prompt-eng-") || convStr.startsWith("flow-prompt-");
  const isHub = Boolean(promptHubMode || (isPromptEng && autoRoute));
  let strippedRootId = convStr;
  for (const pfx of ["analyze-", "prompt-eng-", "flow-analyze-", "flow-prompt-", "flow-video-"]) {
    if (strippedRootId.startsWith(pfx)) {
      strippedRootId = strippedRootId.slice(pfx.length);
      break;
    }
  }
  const resolvedWorkspaceBaseId = workspaceBaseId || strippedRootId;
  const resolvedBaseVideoId =
    baseVideoConversationId || (isFlow ? `flow-video-${resolvedWorkspaceBaseId}` : resolvedWorkspaceBaseId);
  const trainingKey = resolvedWorkspaceBaseId;
  if (trainingInFlight.has(trainingKey)) {
    if (typeof onStatus === "function") {
      onStatus("Finishing initial 3-chat AI Studio training...");
    }
    let waited = 0;
    while (trainingInFlight.has(trainingKey) && waited < 180) {
      await new Promise((r) => setTimeout(r, 2000));
      waited += 2;
    }
  }
  const sessionKey = isRemote ? `${conversationId}:REMOTE` : conversationId;
  const map = loadSessionMap();
  const saved = map[sessionKey];
  const localSaved = map[conversationId];
  const pairedVideoSaved = resolvedBaseVideoId ? map[resolvedBaseVideoId] : null;
  const rootWorkspaceSaved = resolvedWorkspaceBaseId ? map[resolvedWorkspaceBaseId] : null;
  const cwd = (saved?.cwd && fs.existsSync(saved.cwd))
    ? saved.cwd
    : (localSaved?.cwd && fs.existsSync(localSaved.cwd))
    ? localSaved.cwd
    : (pairedVideoSaved?.cwd && fs.existsSync(pairedVideoSaved.cwd))
    ? pairedVideoSaved.cwd
    : (rootWorkspaceSaved?.cwd && fs.existsSync(rootWorkspaceSaved.cwd))
    ? rootWorkspaceSaved.cwd
    : inferWorkspaceCwd(brainDir, resolvedWorkspaceBaseId);

  const cwdError = validateWorkspaceCwd(cwd);
  if (cwdError) {
    console.warn(`[agy] ${cwdError}`);
    onError(cwdError);
    return;
  }

  const targetCliId = saved?.cliConversationId || (isRemote || isAnalyze || isPromptEng ? null : conversationId);
  const rawModel = (model && String(model).trim()) || saved?.model || localSaved?.model || null;
  const targetModel = rawModel && /^gemini-3\.8-flash/i.test(rawModel) ? "gemini-helium-high" : rawModel;

  let effectivePrompt = prompt;
  if (Array.isArray(attachments) && attachments.length > 0) {
    if (typeof onStatus === "function") onStatus("Downloading attached file...");
    const savedFiles = await downloadAttachments(attachments, cwd);
    if (savedFiles.length > 0) {
      const list = savedFiles
        .map((f) => `- ${f.fileName}: ${f.localPath}`)
        .join("\n");
      effectivePrompt =
        `ATTACHED FILE(S) (inspect them using view_file/read_file before answering):\n${list}\n\n` +
        prompt;
    }
  }

  // Run the per-user Senior Prompt Engineer & Smart Router before dispatching
  let effectiveSessionKey = sessionKey;
  let effectiveTargetCliId = targetCliId;
  let effectiveTargetModel = targetModel;
  let effectiveRemainingCredits = remainingCredits;
  let effectiveUnlimitedCredits = unlimitedCredits;
  let effectiveTtsConvId = isHub ? resolvedBaseVideoId : conversationId;
  let routedConvId = null;
  let routedTargetChoice = isAnalyze ? "ANALYZE" : "VIDEO";

  if (isHub || !isPromptEng) {
    try {
      const engResult = await enhancePromptWithEngineer({
        conversationId: isHub ? resolvedBaseVideoId : conversationId,
        cwd,
        env: buildChildEnv(),
        prompt: effectivePrompt,
        model: (promptEngineerModel && String(promptEngineerModel).trim()) || (isPromptEng ? targetModel : null),
        autoRoute: Boolean((isHub || autoRoute) && !isAnalyze),
        flowMode: isFlow,
        motionHybridFlowConfig: !isFlow && flowConfig?.enabled && !flowConfig?.imageOnly ? flowConfig : null,
        onStatus,
        // Never pollute the user-facing Prompt Hub chat with legacy [Auto-Rewrite] debug bubbles
        onEngineered: isHub ? undefined : onPromptEngineered,
      });

      if (engResult && typeof engResult === "object") {
        effectivePrompt = engResult.prompt || effectivePrompt;
        const routedTarget = engResult.routedTarget || (isAnalyze ? "ANALYZE" : "VIDEO");
        routedTargetChoice = routedTarget;

        if ((isHub || autoRoute) && !isAnalyze && routedTarget === "ANALYZE") {
          // Route internally to the dedicated lightweight Analyze CLI session (0 ElevenLabs spend!)
          const analyzeKey = analyzeConversationId || `analyze-${resolvedBaseVideoId}`;
          const analyzeSaved = map[analyzeKey];
          routedConvId = analyzeKey;
          effectiveSessionKey = isRemote ? `${analyzeKey}:REMOTE` : analyzeKey;
          effectiveTargetCliId = analyzeSaved?.cliConversationId || null;
          effectiveTargetModel =
            (analyzeModel && String(analyzeModel).trim()) ||
            analyzeSaved?.model ||
            "gemini-helium-high";
          effectiveRemainingCredits = 0;
          effectiveUnlimitedCredits = false;
          if (analyzePromptPrefix && engResult.upgradedBody) {
            effectivePrompt = `${analyzePromptPrefix}${engResult.upgradedBody}`;
          }
          if (typeof onStatus === "function") {
            onStatus("Prompt Engineer → Script & Analyze (Free)...");
          }
          console.log(
            `[router] Prompt Hub routed ${conversationId} -> ANALYZE (${analyzeKey}, model=${effectiveTargetModel})`
          );
          if (isHub && typeof onRoutedTurnStart === "function") {
            onRoutedTurnStart({
              targetConvId: analyzeKey,
              routedTarget: "ANALYZE",
              rawUserText: engResult.rawUserText || "",
              upgradedBody: engResult.upgradedBody || "",
            });
          }
        } else if ((isHub || autoRoute) && !isAnalyze && routedTarget === "VIDEO") {
          // Route to Video Studio session (with approved script context bridged if present!)
          const videoKey = resolvedBaseVideoId;
          const videoSaved = map[videoKey];
          routedConvId = isHub ? videoKey : null;
          if (isHub) {
            effectiveSessionKey = isRemote ? `${videoKey}:REMOTE` : videoKey;
            effectiveTargetCliId = videoSaved?.cliConversationId || (isRemote ? null : videoKey);
            effectiveTargetModel =
              (videoModel && String(videoModel).trim()) ||
              videoSaved?.model ||
              "gemini-helium-xhigh";
            effectiveRemainingCredits = remainingCredits;
            effectiveUnlimitedCredits = unlimitedCredits;
          }
          if (recentAssistantContext && String(recentAssistantContext).trim().length >= 80) {
            const marker = "\nUser request: ";
            const idx = effectivePrompt.lastIndexOf(marker);
            const ctxBlock =
              "PREVIOUS SCRIPT / ANALYSIS IN THIS CHAT (use if the user is approving or referring to it):\n" +
              String(recentAssistantContext).trim() +
              "\n\n";
            if (idx !== -1) {
              effectivePrompt =
                effectivePrompt.slice(0, idx + marker.length) +
                ctxBlock +
                effectivePrompt.slice(idx + marker.length);
            } else {
              effectivePrompt = ctxBlock + effectivePrompt;
            }
          }
          if (typeof onStatus === "function") {
            onStatus("Prompt Engineer → Video Studio...");
          }
          console.log(
            `[router] Prompt Hub routed ${conversationId} -> VIDEO (${videoKey}, model=${effectiveTargetModel})`
          );
          if (isHub && typeof onRoutedTurnStart === "function") {
            onRoutedTurnStart({
              targetConvId: videoKey,
              routedTarget: "VIDEO",
              rawUserText: engResult.rawUserText || "",
              upgradedBody: engResult.upgradedBody || "",
            });
          }
        }
      }
    } catch (err) {
      console.warn(`[prompt-eng] Unexpected error, falling back to original prompt: ${err.message}`);
      if (isHub) {
        const videoKey = resolvedBaseVideoId;
        const videoSaved = map[videoKey];
        routedConvId = videoKey;
        effectiveSessionKey = isRemote ? `${videoKey}:REMOTE` : videoKey;
        effectiveTargetCliId = videoSaved?.cliConversationId || (isRemote ? null : videoKey);
        effectiveTargetModel = (videoModel && String(videoModel).trim()) || videoSaved?.model || "gemini-helium-xhigh";
      }
    }
  }

  // Anti-drift auto-rotation for VIDEO & ANALYZE sessions (prevents multi-thousand-step context rot!)
  if (!isRemote && (!isPromptEng || isHub)) {
    const rawUserForRotate = (() => {
      const m = "\nUser request: ";
      const i = String(prompt || "").lastIndexOf(m);
      return i !== -1 ? String(prompt).slice(i + m.length).trim() : String(prompt || "").trim();
    })();
    const activeEntry = map[effectiveSessionKey] || null;
    const activeKind = routedTargetChoice === "ANALYZE" || isAnalyze ? "ANALYZE" : "VIDEO";
    const rot = shouldRotateWorkSession({
      kind: activeKind,
      sessionEntry: activeEntry,
      cliId: effectiveTargetCliId,
      rawUserText: rawUserForRotate,
    });
    if (rot.rotate) {
      console.log(
        `[agy] Auto-rotating ${activeKind} session ${effectiveSessionKey} (oldCli=${effectiveTargetCliId}, reason=${rot.reason}, turns=${rot.turnCount}, dbMB=${(rot.dbBytes / 1_048_576).toFixed(2)}) -> fresh context!`
      );
      effectiveTargetCliId = null;
      const recentDirs = listRecentProjectDirs(cwd, 3);
      const dirHint = recentDirs.length > 0 ? ` Recent workspace project folders: ${recentDirs.join(", ")}.` : "";
      const anchor = isFlow
        ? `[FRESH_SESSION_ANCHOR] Fresh anti-drift Google Flow ${activeKind} session started so context stays razor-sharp. ` +
          `ALWAYS read ./VIRAL_SCRIPT_PLAYBOOK.md (if present), ./FLOW_AGENTS.md (first!), ./GEMINI.md, and the active project's ./google_flow/<YYYY-MM>_<video_slug>/{script.md,bible.json,production_manifest.json} BEFORE generating or planning any scene.${dirHint} ` +
          `CRITICAL: Check total_scenes_planned & total_parts_planned in production_manifest.json — NEVER invent an early ending or export *_Full_Story*.mp4 while completed_scenes < total_scenes_planned! Reuse all existing ingredients/ character/environment/start-frame sheets, completed clips/*.mp4, and audio/* tracks for 0 wasted credits (and NEVER delete ingredients/ or qa/!). For final editing ALWAYS use \`studio-edit\` V6 + separated \`raw/{a_roll,b_roll,remotion_app,images,icons,emojis,overlays,audio/{voice,bgm,sfx}}\` (see \`/workspace/_shared_skills/studio-edit-engine/SKILL.md\`).\n\n`
        : `[FRESH_SESSION_ANCHOR] Fresh anti-drift ${activeKind} session started so context stays razor-sharp. ` +
          `ALWAYS read ./VIRAL_SCRIPT_PLAYBOOK.md (if present), AGENTS.md, and GEMINI.md in your workspace FIRST before acting.${dirHint} ` +
          `If editing or fixing a recent video without changing spoken words, inspect the latest project folder on disk and reuse audio/voice_dry_reusable.m4a + audio/timings.json for 0 ElevenLabs credits. For final editing ALWAYS use \`studio-edit\` V6 + separated \`raw/{a_roll,b_roll,remotion_app,images,icons,emojis,overlays,audio/{voice,bgm,sfx}}\` (see \`/workspace/_shared_skills/studio-edit-engine/SKILL.md\`).\n\n`;
      const marker = "\nUser request: ";
      const idx = effectivePrompt.lastIndexOf(marker);
      if (idx !== -1) {
        effectivePrompt =
          effectivePrompt.slice(0, idx + marker.length) +
          anchor +
          effectivePrompt.slice(idx + marker.length);
      } else {
        effectivePrompt = anchor + effectivePrompt;
      }
    }
  }

  const wrappedOnDone = (finalText, meta = {}) => {
    if (isHub && routedConvId && typeof onRoutedTurnDone === "function") {
      try {
        onRoutedTurnDone({
          targetConvId: routedConvId,
          routedTarget: routedTargetChoice,
          finalText,
          executedCliId: meta?.executedCliId || "",
        });
      } catch (err) {
        console.warn(`[router] onRoutedTurnDone error: ${err.message}`);
      }
    }
    onDone(finalText, meta);
  };

  const isVideoExecutionTurn = (!isPromptEng || isHub) && routedTargetChoice !== "ANALYZE" && !isAnalyze;
  const effectiveFlowMode = isFlow && isVideoExecutionTurn;
  const isPure3dTurn = !isFlow && isVideoExecutionTurn && isPure3dMotionTurn(effectivePrompt);
  const motionHybridFlowEnabled = Boolean(
    !isFlow && !isPure3dTurn && isVideoExecutionTurn && flowConfig?.enabled && !flowConfig?.imageOnly
  );
  const motionImageFallbackEnabled =
    !isFlow &&
    !isPure3dTurn &&
    !motionHybridFlowEnabled &&
    isVideoExecutionTurn &&
    process.env.ENABLE_MOTION_FLOW_IMAGE_FALLBACK !== "false";
  let effectiveFlowConfig =
    effectiveFlowMode || motionHybridFlowEnabled
      ? flowConfig
      : motionImageFallbackEnabled
      ? {
          enabled: true,
          imageOnly: true,
          model: "NANO_BANANA_3_IMAGE_ONLY",
          modelLabel: "Nano Banana 3 (Free Image Mode)",
          audioMode: "ELEVENLABS_VO",
          generationMode: "IMAGE_ONLY",
          creditsPerScene: 0,
          remainingCredits: effectiveRemainingCredits,
          unlimited: effectiveUnlimitedCredits,
          maxScenes: 0,
        }
      : null;

  // Lift legacy 20-scene server cap in both flowConfig and prompt text when real credit balance affords long-form stories
  if (effectiveFlowMode && effectiveFlowConfig && effectiveFlowConfig.enabled && !effectiveFlowConfig.imageOnly) {
    const longFormCap = Math.max(20, Number.parseInt(process.env.FLOW_MAX_SCENES_PER_TURN || "250", 10) || 250);
    const rate = Math.max(50, Number(effectiveFlowConfig.creditsPerScene) || 500);
    const bal = Math.max(0, Number(effectiveRemainingCredits) || 0);
    const realAffordable = effectiveUnlimitedCredits ? longFormCap : Math.min(longFormCap, Math.floor(bal / rate));
    if (realAffordable > (Number(effectiveFlowConfig.maxScenes) || 0)) {
      effectiveFlowConfig = { ...effectiveFlowConfig, maxScenes: realAffordable };
      effectivePrompt = effectivePrompt.replace(
        /\(max\s+20\s+scenes\s+affordable\s+right\s+now\)/gi,
        `(max ${realAffordable} scenes affordable right now)`
      );
    }
  }

  if (isPure3dTurn) {
    const pure3dLock =
      "\n\n[PURE_3D_BLENDER_V9_ENGINE_LOCK — MANDATORY REAL 3D ON COLAB NVIDIA L4/T4 GPU (ZERO NANO BANANA 3 / ZERO 2D IMAGES!)]:\n" +
      "1. **ABSOLUTE HARD BAN ON 2D IMAGES & NANO BANANA 3:** `flow-browser` is intentionally DISABLED for this Pure-3D turn! NEVER generate Nano Banana 3 / `image-generator` 2D images, NEVER build a Remotion/HyperFrames Ken Burns slideshow over static JPGs, and NEVER box-model vehicles with primitive cubes! If an older folder in this workspace used 2D Nano Banana JPGs for this 3D topic, IGNORE those 2D JPGs and build a true 3D Blender `blueprint.json`.\n" +
      "2. **MANDATORY V9 ENGINE (`/workspace/studio-3d-engine` — Blender 4.5 Cycles OptiX + 8,529 Real CC0 `.glb` Models + 62 Built-In Cinema Scenes):**\n" +
      "   - Read `/workspace/_shared_skills/blender-cinema-photorealism/SKILL.md`, `/workspace/_shared_skills/procedural-3d-explainer/SKILL.md`, and the reference blueprint `/workspace/studio-3d-engine/templates/blueprint_airport_aviation_example.json` FIRST.\n" +
      "   - Search real CC0 19k-tri PBR `.glb` assets BEFORE choosing meshes: `python3 /workspace/studio-3d-engine/cli.py search-assets --query \"<topic>\"` and `--presets` (plus verified 225k-poly WAP-7 locomotive + 24m LHB/ICF coaches already cached in `_cache/railway_glb/`!).\n" +
      "   - **ZERO REPEATED SCENES / ZERO TOY SLABS RULE (MANDATORY YPP ANTI-REUSE LOCK):**\n" +
      "     * BEFORE building `blueprint.json`, inspect existing `./motion_studio/*/blueprint.json` in this workspace and **NEVER reuse the same built-in `scene_type`s** from earlier videos on the same channel! Every video MUST look visually fresh and original.\n" +
      "     * **Custom Per-Video 3D Worlds (NOW AUTO-LOADED ON COLAB L4/T4 GPUs!):** Drop clean custom `@SceneRegistry.register(\"<unique_scene_id>\")` plugins inside `./motion_studio/<slug>/scenes/<slug>_scenes.py` (`blender_worker.py` automatically discovers & imports `<project>/scenes/*_scenes.py` on Colab GPUs!) using `build_indian_rail_track`, `build_khet_countryside`, `build_golden_sunrise_ocean`, `spawn_universal_asset`, `CameraDirector`, and real MPFB2 prefabs (`indian_loco_pilot_seated`, `indian_alp_seated`, `indian_chaiwala_posed`).\n" +
      "     * **HARD BAN ON FLAT TOY SLABS:** NEVER drop low-poly Mint humans or outdoor vehicles onto bare `universal_hero_showcase` `\"stage\": \"tarmac\"` or `\"dark_studio\"` slabs! Always use rich AAA cinema stages (`\"railway_corridor\"`, `\"mountain_valley\"`, `\"control_room\"`, `\"countryside\"`, `\"ocean\"`), `universal_airport_runway`, `universal_aerial_flight`, `universal_water_crossing`, `universal_world_gis_map`, or a custom `<project>/scenes/*_scenes.py` scene.\n" +
      "     * **TOP 5 ROTATING RAW CTA RULE (MANDATORY — NEVER SAME CTA TWICE IN A ROW!):** Before writing the outro (`6.0–7.2s`), read `/workspace/_shared_assets/cta_templates/top5_cta_catalog.json` OR run `python3 /workspace/studio-3d-engine/cli.py next-cta --workspace <workspace_root> --project <slug> --record`. Pick a **DIFFERENT** CTA than the previous video (`1. app_demo_3step` -> `2. before_after_split` -> `3. speed_timer_challenge` -> `4. price_shock_receipt` -> `5. poll_duel_showcase`), **EDIT the raw fields** (`demoPrompt`, `pollLeft`/`pollRight`, `cta`, Hindi VO, subtitles) specifically for THIS video's topic, and set `outro.ctaStyle` in `blueprint.json` (ZERO pre-baked static CTA videos/images!).\n" +
      "   - Compose `blueprint.json` using unique custom project scenes or unused V9 built-in scenes:\n" +
      "     * **Universal Any-Topic (`universal_scenes.py`):** `universal_airport_runway`, `universal_aerial_flight`, `universal_water_crossing`, `universal_hero_showcase` (`stage`: `railway_corridor` | `mountain_valley` | `control_room` | `countryside` | `ocean`), `universal_world_gis_map` (real ESRI Satellite + NASA SRTM 3D relief + 3D route/flight arcs!), `universal_studio_outro` (`\"hudProfile\": \"universal_doc\"`).\n" +
      "     * **Verified Indian Railways AAA Cinema (use ONLY scenes NOT already used in earlier channel videos!):** `alp_s01a_express_intro`, `alp_s01b_cab_two_crew`, `alp_s02a_pilot_closeup`, `alp_s02b_cab_telemetry`, `alp_s03a_alp_watch`, `alp_s03b_signal_aspects`, `alp_s04a_track_hazard`, `alp_s04c_emergency_braking`, `alp_s05a_viaduct_finale`, `vivek_s02_scurve_22coaches`, `vivek_s07_brahmaputra_bridge`, `vivek_s09_farakka_night`, `vivek_s10_chilika_lagoon`, `vivek_s12_godavari_sunset`, `vivek_s13_window_chai`, `vivek_s16_kerala_backwaters`, `himsagar_jammu_sleeper`, `himsagar_window_pov`, `himsagar_narmada_bridge`, `himsagar_delhi_platform`, etc.\n" +
      "   - Always set `\"outputDir\": \"output\"` in `blueprint.json` so the final rendered `.mp4` lands cleanly inside `./motion_studio/<slug>/output/` for instant Google Drive upload!\n" +
      "3. **MANDATORY COLAB GPU-FIRST EXECUTION (`studio-gpu submit --type STUDIO_3D` — NEVER LOCAL CPU BLENDER!):**\n" +
      "   - Check `studio-gpu status` first. Ensure `./motion_studio/<YYYY-MM>_<slug>/{script.md,production_manifest.json,blueprint.json,audio/,qa/,output/}` exists with `\"studio_scope\": \"MOTION\"` and `\"engine\": \"STUDIO_3D_V9\"`.\n" +
      "   - **Stage 2/3 Real 3D QA Grid (0 Veo cr, fast ~60–90s on Colab L4):** Run `studio-gpu submit --type STUDIO_3D --project ./motion_studio/<slug> --blueprint blueprint.json --mode qa --render-engine AUTO --priority HIGH`. Visually inspect the returned cinema-graded 3D QA contact sheet (`qa/qa_*_cinema_grid.jpg`) via `read_file` BEFORE full render!\n" +
      "   - **Stage 4 Full 3D Render + Filmic LUT + Spring HUD + Audio:** Generate 1.0x ElevenLabs Pure Devanagari voiceover (`audio/voice_dry_reusable.m4a`) via `SOCIAL_STUDIO_TTS_PROXY_URL` + `studio-pause-cut`, set `\"audioFile\": \"voice_dry_reusable.m4a\"` (and `\"outputDir\": \"output\"`, `\"outputFilename\": \"...mp4\"`, `\"finalQaFilename\": \"qa_master_final.jpg\"`) in `blueprint.json`, and run `studio-gpu submit --type STUDIO_3D --project ./motion_studio/<slug> --blueprint blueprint.json --mode render --render-engine AUTO --priority HIGH`. Verify the final `.mp4` in `./motion_studio/<slug>/output/` with `ffprobe` (`30fps`, `0` decode errors, audio synced).";
    effectivePrompt = `${effectivePrompt}${pure3dLock}`;
  } else if (motionImageFallbackEnabled) {
    const flowImgHint =
      "\n\n[FREE GOOGLE FLOW IMAGE-ONLY BRIDGE ACTIVE (0 CREDITS — IMAGE MODE WITH NANO BANANA 3 ALWAYS, ZERO VIDEO!)]: " +
      "Your `flow-browser` MCP bridge is live and gated to `https://flow.google.com/` strictly for FREE **Image** generation (`Image` mode | **`Nano Banana 3` ALWAYS** | `x1` | `0` credits — NEVER `Nano Banana 2.1` and NEVER Video/Veo/Omni, which is hard-blocked with HTTP 403!). " +
      "Use `Nano Banana 3` images ONLY for 2D/editorial Remotion stills, character cutouts, and backgrounds — **IMPORTANT EXCEPTION:** whenever the user asks for **Pure-3D / Blender 3D / Logic-Lab 3D / `motion-pure-3d-explainer` / real 3D `.glb`**, DO NOT use static Nano Banana 2D images; instead build `blueprint.json` using `/workspace/studio-3d-engine/cli.py` (8,529 CC0 `.glb` catalog) and render on **Colab GPU** via `studio-gpu submit --type STUDIO_3D --project <dir> --blueprint blueprint.json --mode qa` then `--mode render --render-engine AUTO`! " +
      "When downloading 2D editorial images from Chrome, move them into your workspace via `POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/collect-image` (or `/api/flow/collect-images-batch`) with header `X-Flow-Session: $SOCIAL_STUDIO_FLOW_SESSION_TOKEN` and JSON `{\"targetPath\":\"motion_studio/<slug>/ingredients/<filename>.png\"}`.";
    effectivePrompt = `${effectivePrompt}${flowImgHint}`;
  }

  const hasVidiqLinked = Boolean(
    (!isPromptEng || isHub) &&
      vidiqConfig &&
      typeof vidiqConfig.apiKey === "string" &&
      vidiqConfig.apiKey.trim()
  );
  if (hasVidiqLinked) {
    const vidiqHint =
      "\n\n[VIDIQ_MCP_CONNECTED — CHANNEL GROWTH & PACKAGING DATA LIVE]: " +
      "Your `vidiq` MCP server is connected and authenticated specifically for this creator's YouTube channel. " +
      "When brainstorming viral video ideas, scripting hooks/retention beats, researching keywords/outliers, auditing the channel, or scoring Titles & Thumbnails, call your `vidiq_*` MCP tools directly! " +
      "Credit discipline: `vidiq_balance`, `vidiq_user_channels`, `vidiq_youtube_video_idea`, `vidiq_trend_categories`, `vidiq_list_competitors`, `vidiq_bookmarks_list`, `vidiq_before_scripts_outlines_and_edits`, and `vidiq_before_stating_script_length` cost 0 vidIQ credits (call freely first!). " +
      "`vidiq_outliers`, `vidiq_keyword_research`, `vidiq_trending_videos`, `vidiq_title_thumbnail_wins`, `vidiq_channel_stats`, `vidiq_channel_analytics`, `vidiq_youtube_channel_audit`, `vidiq_score_title`, `vidiq_score_thumbnail`, `vidiq_view_forecast`, `vidiq_generate_titles`, and `vidiq_comment_insights` cost vidIQ credits per call (~5 cr) — use only the exact targeted calls needed and avoid redundant repeat queries. Never expose any API key or token in replies.";
    effectivePrompt = `${effectivePrompt}${vidiqHint}`;
  }

  if (isVideoExecutionTurn && !isPure3dTurn && !effectivePrompt.includes("[STUDIO_EDIT_V6_REMINDER]")) {
    const studioEditReminder =
      "\n\n[STUDIO_EDIT_V6_REMINDER — ALWAYS OBEY ON EVERY VIDEO EDIT (DOCKER ANTI-DRIFT)]:\n" +
      "0. **MANDATORY COLAB GPU-FIRST LAW (HIGHEST PRIORITY — ZERO LOCAL CPU RENDERING WHEN GPU IS ONLINE!)**:\n" +
      "   - ALWAYS check `studio-gpu status` BEFORE rendering anything! First priority is ALWAYS **Google Colab Ultra GPU (`NVIDIA L4` / `T4`)** — NEVER waste Cloud VM CPU when Colab GPU is online!\n" +
      "   - **HARD BAN:** NEVER hand-write custom local CPU `render_*.mjs`, `render_vox*.mjs`, `npx remotion render`, or ad-hoc CPU `ffmpeg` / `blender` rendering loops! That bypasses GPU offload and slows videos down by 4x–6x!\n" +
      "   - For ALL Remotion scenes (`[VOX_CUTIN]` cards, Motion Shorts, 16:9 Remotion Longs): declare EVERY Remotion scene inside `edit_blueprint.json` as `kind: \"remotion_scene\"` and run **`studio-edit run-now --blueprint edit_blueprint.json`** (which AUTOMATICALLY splits large batches into 18-scene shared-bundle GPU chunks with `URGENT` QA/Short preemption and parallel multi-GPU fan-out, AND offloads final `h264_nvenc` mastering to Colab GPU!).\n" +
      "   - **SURGICAL REMOTION CACHE RULE (ZERO WASTED RE-RENDERS):** NEVER rename, move, or wipe the entire `build/remotion_cache/` folder during v2/v3/v4 edits! Delete ONLY the exact modified `<scene_id>.mp4` file(s) inside `build/remotion_cache/` so unchanged scenes reuse cache in `0s`!\n" +
      "   - For ALL Pure-3D / Blender 3D / `motion-pure-3d-explainer` videos: NEVER substitute static Nano Banana 2D images — ALWAYS use `/workspace/studio-3d-engine/cli.py` + **`studio-gpu submit --type STUDIO_3D --project <dir> --blueprint blueprint.json --mode qa`** (verify QA grid first) then **`--mode render --render-engine AUTO`** on Colab GPU!\n" +
      "1. NEVER hand-write ad-hoc FFmpeg stitching/overlay/audio/color scripts! Use centralized SOLID `studio-edit` V6 (`studio-edit init` -> `studio-edit validate` -> `studio-edit run-now --blueprint edit_blueprint.json`) — full spec: `/workspace/_shared_skills/studio-edit-engine/SKILL.md`.\n" +
      "2. STRICT SEPARATED `raw/` STRUCTURE (populate & use ALL relevant folders, NEVER mix A-Roll & B-Roll!): " +
      "`raw/a_roll/` (main story/host Flow clips), `raw/b_roll/` (Track-V2 cutaways/proofs/screen recordings), `raw/remotion_app/` (prefer Rich Remotion 4 scenes over plain Manim!), `raw/manim/` (optional 3D proofs), `raw/images/` (`cutouts/`, `illus/`, `frames/`), `raw/icons/`, `raw/emojis/`, `raw/overlays/`, `raw/audio/{voice,bgm,sfx}/`. " +
      "Reuse shared assets in `/workspace/_shared_assets/{emojis_3d,icons_editorial,overlays_broadcast}` + `/workspace/_shared_audio/{sfx_movement_v4,bgm_library}`!\n" +
      "3. BROADCAST V6 QUALITY LOCK: Use `neutral_clean` true-color (ZERO red/pink tint!), 2x `top_overlay` on A-Roll, living `mcu_crop_box`, `keyframes[]`, `icon_emoji_pop` & `cutout_callout` in safe corners (`studio-edit cutout`), `auto_track` callouts, zero-drift dry `voice_segments` + 3-Act `bgm_acts` + 1:1 `sfx_template` `movement_sfx_v4` (`-14.6 LUFS`, NEVER double-BGM!), check `watch_speed` score on `studio-edit validate` (not too fast/slow!), and visually inspect `qa/qa_master_12frames.jpg` before delivering.\n" +
      "4. LONG vs SHORT & LINKED vs STANDALONE MANIFEST LOCK: Motion Studio supports BOTH 16:9 Remotion 4 Long Videos (`video_kind: \"LONG\"`, `aspect_ratio: \"16:9\"`, `engine: \"REMOTION\"`) AND 9:16 Shorts (`video_kind: \"SHORT\"`, `aspect_ratio: \"9:16\"`). In BOTH Motion Studio and Google Flow, set `linked_long_project: \"<parent_long_slug>\"` (and store inside `<parent_long_slug>/shorts/short_XX/`) ONLY when the Short is linked to a Long Video, and set `linked_long_project: null` (top-level folder) for Standalone Shorts!\n" +
      "5. OLD-VIDEO DRIVE ARCHIVE AUTO-RESTORE (ZERO DATA LOSS): NEVER delete raw Motion/Flow project data manually! If you are editing an older video whose raw/clips/build folders were offloaded to rivaanshprep Google Drive (indicated by `.archived_to_drive.json` or missing `raw/`/`clips/`/`build/`), run `/workspace/_shared_tools/studio-drive-archive restore-dir <project_dir>` FIRST to pull all original raw clips, voiceover, and source files straight back from Drive before re-editing (0 wasted credits!).\n" +
      "6. TOP 5 ROTATING RAW CTA RULE FOR MOTION STUDIO (NEVER REPEAT THE SAME CTA!): For every Motion Studio video, read `/workspace/_shared_assets/cta_templates/top5_cta_catalog.json` (or run `python3 /workspace/studio-3d-engine/cli.py next-cta --workspace <workspace_root> --project <slug> --record`) to pick a **DIFFERENT** CTA style from the last video (`app_demo_3step` | `before_after_split` | `speed_timer_challenge` | `price_shock_receipt` | `poll_duel_showcase`), **EDIT the raw CTA fields/copy** for this video's topic (`6.0–7.2s` compact length), and render natively — NEVER reuse pre-baked static CTA videos or repeat the same CTA across consecutive videos!";
    effectivePrompt = `${effectivePrompt}${studioEditReminder}`;
  }

  const turnLane = classifyTurnLane({ isVideoExecutionTurn, effectiveFlowMode });

  const startTurn = () => {
    if (cancelledTurns.has(conversationId)) {
      cancelledTurns.delete(conversationId);
      console.log(`[agy] Turn ${requestId} cancelled before spawn (${conversationId})`);
      onDone("", { stoppedByUser: true, creditBlockedZeroSpend: true });
      drainQueue();
      return;
    }
    spawnAgyProcess({
      linkedConversationId: conversationId,
      ttsConversationId: effectiveTtsConvId,
      sessionKey: effectiveSessionKey,
      cliConversationId: effectiveTargetCliId,
      cwd,
      model: effectiveTargetModel,
      prompt: effectivePrompt,
      executionMode,
      maxVideoMinutes,
      remainingCredits: effectiveRemainingCredits,
      unlimitedCredits: effectiveUnlimitedCredits,
      elevenLabsConfig,
      flowMode: effectiveFlowMode,
      flowConfig: effectiveFlowConfig,
      vidiqConfig: hasVidiqLinked ? vidiqConfig : null,
      lane: turnLane,
      requestId,
      allowFallback: true,
      onStatus,
      onChunk,
      onDone: wrappedOnDone,
      onError,
    });
  };

  const isLowPriority = String(priority || "NORMAL").toUpperCase() === "LOW";

  if (!canAdmitLane(turnLane)) {
    const queueItem = {
      linkedConversationId: conversationId,
      requestId,
      lane: turnLane,
      priority: isLowPriority ? "LOW" : "NORMAL",
      onStatus,
      start: startTurn,
    };
    // Priority-fair insert: NORMAL turns jump ahead of LOW (fair-use) turns; FIFO within same priority
    if (!isLowPriority) {
      const firstLowIdx = pendingQueue.findIndex((item) => item.priority === "LOW");
      if (firstLowIdx !== -1) {
        pendingQueue.splice(firstLowIdx, 0, queueItem);
      } else {
        pendingQueue.push(queueItem);
      }
    } else {
      pendingQueue.push(queueItem);
    }
    const position = pendingQueue.filter((item) => (item.lane || "VIDEO") === turnLane).indexOf(queueItem) + 1;
    console.log(
      `[queue] Queued ${queueItem.priority} [${turnLane}] turn ${requestId} for ${conversationId} at position #${position} (lane=${countActiveInLane(turnLane)}/${getLaneLimit(turnLane)}, total=${activeTurns.size}/${MAX_TOTAL_CONCURRENT_TURNS})`
    );
    if (typeof onStatus === "function") {
      onStatus(
        isLowPriority
          ? `Standard queue (${turnLane} #${position}) — processing as soon as studio is free...`
          : `Queued (${turnLane} #${position}) — waiting for studio slot...`
      );
    }
    return;
  }

  // Fair-use soft pacing: if user is beyond daily priority videos AND another user is active in this lane,
  // yield briefly so priority turns stay fast; if lane is completely free, start immediately!
  if (isLowPriority && countActiveInLane(turnLane) > 0 && LOW_PRIORITY_BUSY_DELAY_MS > 0) {
    console.log(
      `[queue] Soft fair-use pacing (${LOW_PRIORITY_BUSY_DELAY_MS}ms) for LOW [${turnLane}] turn ${requestId} (${conversationId}, laneActive=${countActiveInLane(turnLane)})`
    );
    if (typeof onStatus === "function") {
      onStatus("Standard queue — processing as soon as studio is free...");
    }
    await new Promise((resolve) => setTimeout(resolve, LOW_PRIORITY_BUSY_DELAY_MS));
    if (!canAdmitLane(turnLane)) {
      pendingQueue.push({
        linkedConversationId: conversationId,
        requestId,
        lane: turnLane,
        priority: "LOW",
        onStatus,
        start: startTurn,
      });
      return;
    }
  }

  startTurn();
}
