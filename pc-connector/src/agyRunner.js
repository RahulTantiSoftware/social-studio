import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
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
const pendingQueue = [];
/** Per-conversation follow-up prompts added while a turn is already running (Antigravity-style queue) */
const perConvFollowUpQueue = new Map();
const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const MAX_CONCURRENT_TURNS = Math.max(1, Number.parseInt(process.env.MAX_CONCURRENT_TURNS || "4", 10) || 4);
const LOW_PRIORITY_BUSY_DELAY_MS = Math.max(0, Number.parseInt(process.env.LOW_PRIORITY_BUSY_DELAY_MS || "25000", 10) || 25000);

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
  while (activeTurns.size < MAX_CONCURRENT_TURNS && pendingQueue.length > 0) {
    const next = pendingQueue.shift();
    if (!next) break;
    console.log(
      `[queue] Starting queued turn ${next.requestId} for ${next.linkedConversationId} (active=${activeTurns.size + 1}/${MAX_CONCURRENT_TURNS}, remaining=${pendingQueue.length})`
    );
    // Notify remaining queued jobs of their updated position
    pendingQueue.forEach((item, idx) => {
      if (typeof item.onStatus === "function") {
        item.onStatus(`Queued (position #${idx + 1}) — waiting for studio slot...`);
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
    "- Use `node /opt/remotion-studio/render-studio.mjs` (**Remotion React+CSS+SVG Motion-Graphics Engine** — read `/opt/remotion-studio/REMOTION_GUIDE.md` for editorial, promo, news, and comparison Reels; never draw crude `PIL.ImageDraw` boxes!), `manim` (for 3D Maths/Science/Geometry), `python3`, `ffmpeg`, and `ffprobe` directly from `PATH` (never hardcode Windows `C:\\` or `D:\\` paths).",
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
    "        ├── build/                        # Temp scene clips & silent renders (cleaned after verified master; NEVER put QA sheets here!)",
    "        ├── scripts/                      # Reusable Remotion/Manim/FFmpeg Python/JS build scripts",
    "        └── output/                       # ONLY folder auto-uploaded to Motion Google Drive! e.g. " + safeFilePrefix + "_<Video_Title>_9x16.mp4",
    "  ```",
    "- **PERMANENT PRESERVATION RULE**: **NEVER delete `ingredients/`, `qa/`, or `audio/`**! Keeping them powers instant **Sheets / QA / Drive Folder** previews in Social Studio UI AND enables **0-ElevenLabs-credit visual re-edits**.",
    "",
    "## 2. Mandatory 4-Stage Step-by-Step Pipeline (Live Progress Bar & Same Preview Style)",
    "- **STAGE 1 — Script, Visual Theme Bible & Live Manifest (`0` Credits)**:",
    "  - Create `./motion_studio/<YYYY-MM>_<video_slug>/{ingredients,qa,audio,build,scripts,output}`.",
    "  - Disk-lock `script.md` organized cleanly as `Scene 01..N` -> `Part X.Y` (matching the Studio UI Scene -> Part hierarchy), lock `bible.json` (visual theme, palette, typography, recurring characters/icons/backgrounds), and write **`production_manifest.json`** with `\"studio_scope\": \"MOTION\"`, `title_hi`, `story_slug`, `format` (`9:16 (1080x1920, 30fps)` or `16:9 (1920x1080, 30fps)`), `total_scenes_planned`, `total_parts_planned`, `characters`, `environments`, `scenes`, and `parts`.",
    "- **STAGE 2 — Visual Style Sheets, Scene Preview Stills & QA Contact Sheets (`0` Credits — HARD BAN ON SVG STICK FIGURES!)**:",
    "  - Generate genuine AI-illustrated character/style/environment sheets (`ingredients/char_*.png`/`*.jpg`, `ingredients/env_*.jpg`) using `image-generator` in small waves of 1–2 (avoiding HTTP 503 capacity errors) and clean scene preview stills (`ingredients/sXX_pYY_start.jpg`), stitch contact sheets into `qa/qa_characters_env.jpg` & `qa/qa_sXX_starts.jpg`, and update `production_manifest.json` so the creator immediately sees visual previews inside the **Sheets**, **QA**, and **Drive Folder** viewer.",
    "  - **HARD ZERO-STICK-FIGURE BAN & GOOGLE FLOW `Nano Banana 3` IMAGE-ONLY MODE:** NEVER hand-code human characters as crude React/SVG `<circle>`/`<rect>`/`<path>` stick figures or puppets — even when asked for animated characters, ALWAYS animate genuine AI-generated PNG cutouts/stills in HyperFrames/Remotion (Ken Burns, breathing, sway, spring pop-in, zoom, glow). Use `flow-browser` MCP at `https://flow.google.com/` strictly in **FREE Image mode (`Image` | `Nano Banana 3` ALWAYS | `x1` | `0` credits — NEVER paid Video/Veo/Omni!)** or `image-generator` (1–2 at a time) to generate crisp character sheets & scene stills directly into `ingredients/`!",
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
    "- Master audio with `dynaudnorm` (never single-pass `loudnorm` or clipping limiters), verifying integrated loudness **`-16` to `-14 LUFS`**, `max_volume <= -1.0 dB`, and `0` samples at `0 dB`.",
    "- Add crisp visual-synced SFX (and subtle royalty-free/CC-BY BGM ducked under voice when appropriate, with CC-BY credit in descriptions).",
    "",
    "## 4. Strict 1.0x Natural Speed, Build Isolation & Permanent 12-Frame Visual QA",
    "- **NEVER apply speed-up or time-compression filters** to video or voiceover (`atempo`, non-1.0 `setpts`, mid-sentence `silenceremove`, or pause compression are permanently forbidden).",
    "- Preserve ElevenLabs Devanagari Hindi voiceovers at **100% authentic 1.0x conversational tempo** (`44100 Hz` stereo, zero pitch shift).",
    "- Programmatically verify via `ffprobe` on every final `.mp4` that video FPS is strictly `30/1`, audio stream is present (AAC `44100/48000 Hz`), resolution is `1080x1920` (9:16) or `1920x1080` (16:9), `0` decode errors, and `abs(video_dur - audio_dur) <= 0.10s`.",
    "- **NEVER save intermediate or silent `.mp4` files** (like `video_silent.mp4`, scene clips, or Manim renders) inside `output/`! Put ALL intermediate files, Manim media, raw audio, and `video_silent.mp4` strictly inside `build/`.",
    "- Render modular scenes frame-synced to `audio/timings.json` with crisp safe margins (top `140px`, bottom `400px`, sides `70px` clear of Shorts/Reels UI) and punchy minimal English/Hinglish on-screen headers (keep long Hindi narration in voiceover).",
    "- Before writing the final muxed `.mp4` to `output/`, extract and visually inspect a **12-frame Master QA contact sheet saved permanently at `qa/qa_master_12frames.jpg`** to confirm zero text overlaps, clean typography, and smooth layout.",
    "- Write **ONLY** the final audio-muxed, verified `.mp4` into `./motion_studio/<YYYY-MM>_<video_slug>/output/" + safeFilePrefix + "_<Descriptive_Title>.mp4`.",
    "",
    "## 5. Google Drive Storage, Local Cleanup & Clean Replies",
    "- **Google Drive is Primary (Never mention Cloudflare R2):** Once the final audio-muxed `.mp4` lands in `./motion_studio/<YYYY-MM>_<video_slug>/output/`, Social Studio automatically uploads it to the creator's connected Motion Google Drive (`Social Studio/<YYYY-MM>_<video_slug>/06_Final_Video/`) alongside synced `qa/` sheets, `ingredients/` previews, `script.md`, and `bible.json`, and cleans up the local `.mp4` copy.",
    "- After final render verification, delete ONLY heavy disposable temp caches (`build/`, `media/`, `partial_movie_files/`, `__pycache__/`, `temp_refs/`) while **permanently keeping `script.md`, `bible.json`, `production_manifest.json`, `ingredients/`, `qa/`, `audio/`, `scripts/`, `AGENTS.md`, and `GEMINI.md`**.",
    "- Reply in clear, friendly Hinglish/English with a concise summary + ready-to-copy **Title**, **Description**, **Hashtags**, and **Tags** inside fenced ```text code blocks (no `<` or `>` in YouTube metadata). NEVER reveal local file paths, `.env` values, API keys, tokens, or raw logs.",
    "",
    "## 6. YouTube, Facebook & Instagram Monetization & Policy Guardrails",
    "- **Zero Repetitious / Mass-Produced Templates:** Every video must deliver original value with varied hooks, custom animations/diagrams, and distinct pacing.",
    "- **100% Copyright-Safe & Watermark-Free:** Never reuse clips/audio from reference Reels/Shorts, copyrighted music, or third-party watermarks.",
    "- **No Engagement-Bait Spam:** Use genuine audience CTAs (homework question, topic vote, save for revision) — never spammy bait.",
    "- **Natural Publishing Cadence & Disclosure:** Recommend spacing uploads naturally (1–3 high-quality Shorts/Reels/day); remind users to enable YouTube's Altered/Synthetic Content disclosure if photorealistic AI footage of real people/events is ever used.",
    "",
    "## 7. Dedicated Tab Roles (3-Chat Architecture)",
    "- **Video Studio (`VIDEO`)**: Full 4-Stage Motion Studio production inside `./motion_studio/<YYYY-MM>_<video_slug>/` (`script.md`, `bible.json`, live `production_manifest.json` with `\"studio_scope\": \"MOTION\"`, permanent `ingredients/` + `qa/` + `audio/`) + **line-by-line word-synced Remotion (`/opt/remotion-studio/render-studio.mjs`) or Manim** visuals matched to `audio/timings.json` + permanent `qa/qa_master_12frames.jpg` + single contiguous `.mp4` into `output/` + SEO metadata.",
    "- **Script & Analyze (`ANALYZE`)**: Inspect reference Instagram/YouTube URLs via `yt-dlp` / `ffmpeg` inside `./temp_refs/` (delete `./temp_refs/` right after), audit 0–3s hook/pacing, and deliver **3 Viral A/B Hooks + a clean Scene-by-Scene → Part-by-Part (`Scene 01` -> `Part 1.1`, `Part 1.2`, ...) Pure Devanagari spoken script ONLY** (do NOT write visual/animation/layout cues unless explicitly requested — Video Studio designs line-by-line word-synced visuals after script approval). NEVER render `.mp4` or call ElevenLabs TTS in Analyze (0 credits).",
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
    "- **Flexible Aspect Ratio & Runtime (Adapts Automatically to User Request)**:",
    "  - **Long-Form YouTube Default (`16:9` Widescreen — `1920x1080`, `30 fps`, H.264 + AAC `+faststart`)**: Target **8 to 15 minutes** (`60–112` individual 8-second Flow clips organized into `10–15` Scenes × `6` sequential 8s Parts, plus `1–2` separate Dedicated Viral Hook clips!).",
    "  - **Short-Form Vertical Option (`9:16` — `1080x1920`, `30 fps`)**: Only when the creator explicitly requests a Short/Reel/vertical video (`5–10` sequential 6–8s parts).",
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
    "        ├── build/                        # Temp scene checkpoints (cleaned after verified master; NEVER put QA sheets here!)",
    "        ├── scripts/                      # Reusable QA & FFmpeg master assembly Python scripts",
    "        └── final/                        # ONLY folder auto-uploaded to Google Drive! e.g. " + safeFilePrefix + "_<Video_Title>_16x9.mp4",
    "  ```",
    "- **PERMANENT PRESERVATION & 0-CREDIT REMASTER RULE**: **NEVER delete `ingredients/`, `qa/`, `clips/`, or `audio/`**! Preserving them enables instant **0-Flow-credit rebrands, disclaimer/end-card updates, BGM swaps, or audio remasters** at any time without re-rendering a single video clip.",
    "",
    "---",
    "",
    "## 2. Three-Chat Google Flow Architecture & Permanent 3-Zone Broadcast Formula",
    "",
    "### Permanent 3-Zone Broadcast Structure (Proven High-Retention Long-Form Formula)",
    "1. **Zone 1 — Policy-Safe Opening Disclaimer (`0:00–0:04`):** Clean, broadcast-legible English-only Opening Disclaimer card branded strictly **" + safeBrand + "** (stating characters/events are fictional & for storytelling/entertainment — or an educational disclaimer for non-fiction — compliant with YouTube Community Guidelines), paired with theme-matched BGM + atmospheric SFX.",
    "2. **Zone 2 — Dedicated Viral Hook (`0:04–0:20`, 1–2 SEPARATE NEW CLIPS `hook_p01`–`hook_p02` — STRICTLY ZERO NARRATOR VOICE!):**",
    "   - Always craft a standalone high-retention cold-open Viral Hook (`1–2` separate 8s clips, `~15–16s` total) anchored to the locked `@char_*` & `@env_*` sheets, placed cleanly between the Disclaimer and `Scene 01` — **NEVER cut, trim, or overwrite main scene clips (`s01_p01`–`sNN_pMM`)**!",
    "   - **Viral Hook Audio Lock:** Driven **100% by native character voice(s), high-energy viral BGM, expressive visual VFX, and punchy layered SFX — STRICTLY ZERO narrator voiceover!**",
    "3. **Zone 3 — Untouched Full Story (`0:20 onward`, `Scene 01`–`Scene N`) + `3.2s` Branded Closing End-Card:**",
    "   - Play all untouched main scene clips sequentially using **Hybrid Audio**: preserve ALL native Google Flow character dialogue clips (`[DIALOGUE: <Character>]`) + natural environmental Foley AS-IS; layer ElevenLabs Narrator (`[NARRATOR]`, `1.0x` natural speed, ZERO `atempo`) over ducked ambient audio (`-12` to `-16 dB`) wherever narration elevates pacing/transitions; weave pure **`[VISUAL_CINEMATIC]`** breathing/action beats (swelling BGM `-16` to `-14 dB` + rich VFX + layered Foley SFX, zero voiceover); lock **Closing Moral & " + safeBrand + " Subscribe CTA STRICTLY ONLY on the very last part `Scene N — Part N.last`** (ZERO mid-video CTAs across `Scenes 01..N-1`!), followed by a clean **`3.0s–3.2s` " + safeBrand + " Closing End-Card** sized for YouTube End-Screen elements.",
    "",
    "### Chat 1: `FLOW_PROMPT` (Front-Door Hub & Smart Router)",
    "- Strictly classify & rewrite user requests into `ROUTE: ANALYZE` or `ROUTE: VIDEO` without running tools or asking questions.",
    "- Preserve the creator's exact chosen style (2D, 3D, Realistic, Anime, Documentary, Original IP), language, URLs, numbers, and attachments verbatim while enforcing the **3-Zone Broadcast Structure**, **4-Stage Human-in-the-Loop Gate**, **`Nano Banana 3`**, **Dual-Tab Flow Agent batching + `sXX_pYY`/`hook_pYY` renaming**, and **permanent `ingredients/` + `qa/` archive**.",
    "",
    "### Chat 2: `FLOW_ANALYZE` (Long-Form Script Architect — Script Only, `0` Credits)",
    "- Deliver: (1) **Opening Disclaimer (`0:00–0:04`)** note, (2) **3 Viral Cold-Open Hook Options** locking the strongest into **Dedicated Viral Hook (`0:04–0:20`, `hook_p01`–`hook_p02` — `[VIRAL_HOOK_DIALOGUE]` / visual VFX+BGM+SFX ONLY, ZERO narrator!)**, (3) **Story Arc, Cast & Environments Overview**, and (4) **Full Scene-by-Scene → 8-Second Part Script (`Scene 01`–`Scene N`)** where EVERY spoken beat is strictly timed for **8.0 seconds** (`14–22` natural spoken words; Pure Devanagari Hindi per `GEMINI.md` for Hindi/Hinglish videos, or clean native language if requested) and cleanly tagged `[NARRATOR]`, `[DIALOGUE: <CharacterName>]`, or `[VISUAL_CINEMATIC]`.",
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
    "  2. Lock Video settings ONCE on both tabs: **`Video` | exact locked model (`Veo 3.1 - Lite` / `Omni 1.1` / `Omni 1.2`) | `16:9` (or `9:16`) | `720p` | `8 sec` | `x1`** (NEVER `x2`/`x4`!).",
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
    "## 4. Mandatory 4-Stage Human-in-the-Loop Execution, Broadcast Mastering & YPP Packaging",
    "- **STAGE 1 (`0` cr)**: Create `./google_flow/<YYYY-MM>_<video_slug>/{ingredients,qa,clips,audio,build,scripts,final}`, lock full 3-Zone `script.md`, lock `bible.json`, and pre-populate ALL scenes/parts + hook beats in `production_manifest.json`.",
    "- **STAGE 2 (`0` Video cr)**: Batch-generate ALL FREE `Nano Banana 3` reference sheets + scene start-frames + hook start-frames into `ingredients/` and archive ALL verified QA contact sheets permanently in `qa/`.",
    "- **STAGE 3 (MANDATORY USER REVIEW STOP)**: Present a clear Stage 2 Image & QA review summary and **WAIT for explicit user approval** before calling `preflight-batch` or spending ANY paid video credits! *(Skip ONLY if the user explicitly says images are already approved / render videos now.)*",
    "- **STAGE 4 (Dual-Tab Videos, Hybrid Audio, Broadcast Master & YouTube Delivery)**:",
    "  1. Update `production_manifest.json` continuously (`in_progress` -> `completed` + `qa_passed: true`) so the live Studio progress bar updates in real time. NEVER finalize early while `completed_scenes < total_scenes_planned`!",
    "  2. **Pre-Stitch Mandatory Audits**: Verify **Zero Mid-Video CTA (`Scenes 01..N-1` = PASS)** and **Zero Legacy/Foreign Brand Audit (`PASS`)** before final master assembly.",
    "  3. **Broadcast Mastering (`final/" + safeFilePrefix + "_<Video_Title>_16x9.mp4`)**: Assemble single-pass **Zone 1 (4.0s Policy-Safe Opening Disclaimer + BGM/SFX)** → **Zone 2 (Dedicated Zero-Narrator Viral Hook `hook_p01`–`hook_p02` + viral BGM/SFX)** → **Zone 3 (All Untouched Scenes `01..N` Hybrid Audio + Ducked Story BGM + `3.2s` " + safeBrand + " Closing End-Card)** in `1920x1080` (or `1080x1920`), `30 fps`, `yuv420p`, H.264 (`-crf 21`, Lanczos), AAC `192k`, `+faststart`.",
    "  4. **Strict Broadcast Verification (`ffprobe` + `ebur128` + `volumedetect` + full decode + 12-frame Master QA sheet in `qa/`)**: Confirm integrated loudness **`-16` to `-14 LUFS`**, max peak **`<= -1.0 dB`**, **`0` clipped samples**, **`0` decode errors**, and **A/V sync delta `<= 0.10s`**.",
    "  5. Clean ONLY disposable temp caches in `build/` while **permanently keeping `script.md`, `bible.json`, `production_manifest.json`, `ingredients/`, `qa/`, `clips/`, `audio/`, `scripts/`, and `final/`**.",
    "  6. Deliver clean ready-to-copy YouTube **Title**, **Description with Chapter Timestamps (`0:00`..End, zero `<` or `>`, zero `#shorts` on 16:9)**, **Hashtags**, **Tags** in fenced ```text blocks + YPP Monetization checklist (`Audience: No, not made for kids` for family stories, Mid-Roll Ads ON, End-Screen elements over the `3.2s` outro card), and use the sanctioned `$SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail` API (`0` cr) for custom thumbnails!",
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
      model: process.env.PROMPT_ENGINEER_MODEL || "gemini-4-neon-medium",
      role: "HIDDEN_PROMPT_ENGINEER",
      prompt: [
        `SYSTEM TRAINING - ${brand} PROMPT ENGINEER (${PROMPT_ENGINEER_VERSION}):`,
        `Channel: ${brand}${nicheNote}. Read AGENTS.md and GEMINI.md in your current workspace right now (no preamble text) and permanently lock in ALL channel rules plus the Senior Prompt Engineer v2 routing & meta-prompting contract below:`,
        "",
        buildTrainingGuide(),
        "",
        "Confirm you have read AGENTS.md/GEMINI.md and locked in the v2 Senior Prompt Engineer contract by replying ONLY with: PROMPT_ENGINEER_READY.",
      ].join("\n"),
    },
    {
      chatType: "ANALYZE",
      label: "Script & Analyze",
      linkedKey: `analyze-${conversationId}`,
      model: "gemini-4-neon-high",
      role: null,
      prompt: [
        `SYSTEM TRAINING - ${brand} VIRAL SCRIPTWRITER ENGINE V2 (Operator: ${username || brand}):`,
        `Read VIRAL_SCRIPT_PLAYBOOK.md (if present), AGENTS.md, and GEMINI.md in your current workspace and permanently lock in ${brand}'s brand identity${nicheNote}, Pure Devanagari Hindi voiceover standards, and YouTube/FB/IG copyright-safe monetization rules.`,
        "Your strict role in this chat is Top-0.1% Viral Hindi/Hinglish Scriptwriter & Reference URL Analyst (inspect URLs via yt-dlp/ffmpeg inside ./temp_refs/ and delete ./temp_refs/ immediately after). ALWAYS run the 3-Pass Internal Pipeline (3 Viral Angles -> Conversational Draft -> Ruthless AI-Slop Critic Rewrite banning 'क्या आपको पता है?', 'चलिए जानते हैं', 'नंबर एक पर है', 'एक समय की बात है', 'अन्य सुविधाएँ', enforcing strict ascending escalation + micro-loops + tight 38-58s Shorts pacing + binary 1-word debate CTA -> Pure Devanagari Polish) and output 3 Viral Angles + 3 Hooks + Scene-by-Scene -> Part-by-Part spoken script ONLY + 5-Line Viral Retention Scoreboard!",
        "SCRIPT-ONLY LOCK: Do NOT write visual/animation cues, on-screen box layouts, or scene-visual tables unless the user explicitly asks for visual ideas — Video Studio independently designs word-synced visuals after script approval! NEVER render videos or call ElevenLabs TTS in Analyze (0 credits).",
        "Reply with a 1-line confirmation that all Viral Scriptwriter Engine v2 rules are locked in.",
      ].join("\n"),
    },
    {
      chatType: "VIDEO",
      label: "Video Studio",
      linkedKey: conversationId,
      model: "gemini-4-neon-xhigh",
      role: null,
      prompt: [
        `SYSTEM TRAINING - ${brand} VIDEO STUDIO (Operator: ${username || brand}):`,
        `Read AGENTS.md, GEMINI.md, and /opt/remotion-studio/REMOTION_GUIDE.md in your workspace and permanently lock in ALL ${brand} 4-Stage Motion Studio production rules${nicheNote}:`,
        "1. ISOLATED PER-VIDEO FOLDER & LIVE PROGRESS/PREVIEW MANIFEST: Organize every video inside ./motion_studio/<YYYY-MM>_<video_slug>/{script.md,bible.json,production_manifest.json,ingredients/,qa/,audio/,build/,scripts/,output/}. Always write production_manifest.json with \"studio_scope\": \"MOTION\" and update it live per scene/part; save style/character/environment/scene preview stills in ingredients/ and permanent QA contact sheets in qa/ (NEVER delete ingredients/, qa/, or audio/!) so creators get the exact same step-by-step progress bar, Sheets gallery, QA viewer, and Drive Folder sync as Google Flow.",
        "2. ElevenLabs v4 High-Energy Pure Devanagari Hindi TTS via SOCIAL_STUDIO_TTS_PROXY_URL saved permanently at audio/voice_dry_reusable.m4a + audio/timings.json (NEVER bypass proxy; reuse audio/voice_dry_reusable.m4a for 0 credits on visual-only edits), dynaudnorm mastering (-16 to -14 LUFS, max_volume <= -1.0 dB, 0 clipped samples), and STRICT 1.0x natural speed (zero atempo/setpts speed-up).",
        "3. LINE-BY-LINE WORD-SYNCED VISUAL CHOREOGRAPHY: Think deeply through EVERY spoken line and key word against audio/timings.json to design bespoke, word-synced motion graphics using Remotion (node /opt/remotion-studio/render-studio.mjs) for editorial/promo/news Reels or Manim for 3D Maths/Science — NEVER crude PIL.ImageDraw boxes! Pause at Stage 3 for preview approval whenever the creator requests previews first or multi-scene long-form approval.",
        "4. Put ALL intermediate/silent renders strictly inside build/ — NEVER inside output/. Save & inspect a permanent 12-frame Master QA contact sheet at qa/qa_master_12frames.jpg before exporting ONLY the single contiguous 30fps H.264/AAC +faststart .mp4 into output/.",
        "5. Google Drive is primary storage (never mention Cloudflare R2); clean ONLY disposable build/ caches after final verification; always reply with clean Hinglish/English summary + fenced ```text SEO blocks (Title, Description, Hashtags, Tags) with zero leaked paths/secrets.",
        "Reply with a 1-line confirmation that all Video Studio rules are locked in.",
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
      model: process.env.PROMPT_ENGINEER_MODEL || "gemini-4-neon-medium",
      role: "HIDDEN_PROMPT_ENGINEER",
      prompt: [
        `SYSTEM TRAINING - ${brand} GOOGLE FLOW PROMPT ENGINEER (${PROMPT_ENGINEER_VERSION}):`,
        `Channel: ${brand}${nicheNote}. Read FLOW_AGENTS.md and GEMINI.md in your current workspace right now and permanently lock in ALL Google Flow Studio routing rules:`,
        "",
        buildTrainingGuide(),
        "",
        "GOOGLE FLOW UNIVERSAL PRODUCTION CONTRACT:",
        "- Style-Agnostic: Support ANY visual style the creator asks for (2D cartoon, 3D Pixar/CGI, photorealistic cinematic, anime, claymation, documentary, mythology, horror, original IP) and both 16:9 Long-Form (default 8–15 min) or 9:16 Vertical when requested.",
        "- Permanent 3-Zone Broadcast Structure: Zone 1 (0:00–0:04 policy-safe Opening Disclaimer + BGM/SFX) -> Zone 2 (0:04–0:20 separate Dedicated Viral Hook hook_p01–hook_p02 with native character voice + viral BGM + punchy SFX, ZERO narrator!) -> Zone 3 (0:20 onward untouched Scene 01..N with hybrid narrator/dialogue/cinematic audio + Moral/Subscribe CTA ONLY on final part + 3.2s Branded Closing End-Card).",
        "- Strict 4-Stage Pipeline inside ./google_flow/<YYYY-MM>_<video_slug>/: Stage 1 script.md + bible.json + production_manifest.json -> Stage 2 ALL FREE Nano Banana 3 images in ingredients/ + 7-Point Rich World Density QA permanently in qa/ -> Stage 3 MANDATORY user review pause before paid video credits -> Stage 4 Dual-Tab Parallel Flow Agent batching (12 clips/wave, x1 locked) with sXX_pYY/hook_pYY renaming, jump-cut gt(scene,0.35) + 8-frame QA, broadcast LUFS mastering (-16 to -14 LUFS, <= -1.0 dB peak, 0 clips) into final/.",
        "- YouTube Thumbnails ONLY (ROUTE: VIDEO — STRICT Nano Banana Pro Lock): Always route thumbnail generation/redesign/upload requests to ROUTE: VIDEO and lock Nano Banana Pro (16:9, x1) EXCLUSIVELY for YouTube Thumbnails (never Nano Banana 3), saving final 1920x1080 JPG <= 1.8 MB in final/*Thumbnail*.jpg and updating production_manifest.json custom_thumbnail with image_model NANO_BANANA_PRO so the Front Preview updates immediately, then switching Flow back to Nano Banana 3.",
        "Confirm you have read FLOW_AGENTS.md and locked all Google Flow routing rules by replying ONLY with: FLOW_PROMPT_READY.",
      ].join("\n"),
    },
    {
      chatType: "FLOW_ANALYZE",
      label: "Flow Script Architect",
      linkedKey: `flow-analyze-${conversationId}`,
      model: "gemini-4-neon-high",
      role: "FLOW_ANALYZE",
      prompt: [
        `SYSTEM TRAINING - ${brand} VIRAL FLOW SCRIPT ARCHITECT V2 (Operator: ${username || brand}):`,
        `Read VIRAL_SCRIPT_PLAYBOOK.md (if present), FLOW_AGENTS.md, and GEMINI.md in your workspace and permanently lock in ${brand}'s Viral Long-Form Storytelling & Google Flow Architecture${nicheNote}:`,
        "1. LAYER 1 PACKAGING + 3-PASS VIRAL PIPELINE: Pitch 3 High-CTR Viral Angles first, then run Pass 1 Draft -> Pass 2 Ruthless Retention Critic (ZERO 'क्या आपको पता है?', 'एक समय की बात है', 'नंबर एक पर है', 'अन्य सुविधाएँ'; strict in-media-res 0:00 hook, 60-90s re-hooks, escalating clues/stakes, climax twist!) -> Pass 3 Pure Devanagari Polish.",
        "2. 8.0-SECOND BEAT RHYTHM: Split the entire script cleanly into sequential 8.0s Parts (Scene 01..N, strictly 14–22 natural spoken words/part) tagged [NARRATOR], [DIALOGUE: <Character>], or [VISUAL_CINEMATIC], honoring FLOW_AGENTS.md's exact hook/audio lock + 5-Line Viral Retention Scoreboard.",
        "3. ZERO MID-VIDEO CTA & SCRIPT-ONLY LOCK: Place Moral/Subscribe CTA STRICTLY ONLY on the very last part (Scene N — Part N.last) branded strictly as " + brand + ". Never write camera/visual prompt tables, never call ElevenLabs TTS, and never generate images/videos here (0 credits).",
        "Reply ONLY with: FLOW_ANALYZE_READY.",
      ].join("\n"),
    },
    {
      chatType: "FLOW_VIDEO",
      label: "Flow Video Director",
      linkedKey: `flow-video-${conversationId}`,
      model: "gemini-4-neon-xhigh",
      role: "FLOW_VIDEO",
      prompt: [
        `SYSTEM TRAINING - ${brand} GOOGLE FLOW VIDEO DIRECTOR (Operator: ${username || brand}):`,
        `Read FLOW_AGENTS.md and GEMINI.md in your workspace and permanently lock in ALL ${brand} Universal Google Flow Production Rules${nicheNote}:`,
        "1. STYLE-AGNOSTIC VISUAL BIBLE & 4-STAGE ISOLATED PIPELINE: Support ANY style requested (2D, 3D, Photorealistic, Anime, Documentary, Original IP) by locking one Global Visual Style String + canonical @char_* & @env_* sheets in ./google_flow/<YYYY-MM>_<video_slug>/bible.json alongside disk-locked script.md and live production_manifest.json.",
        "2. STAGE 2 FREE NANO BANANA 3 + STAGE 3 HUMAN REVIEW GATE: Batch-generate ALL FREE Nano Banana 3 (x1) reference sheets, scene start-frames, and Dedicated Viral Hook start-frames into ingredients/, archive permanent 7-Point Rich World Density QA sheets in qa/ (NEVER delete ingredients/ or qa/!), and STOP for explicit user approval BEFORE spending ANY paid video credits.",
        "3. STAGE 4 DUAL-TAB FLOW AGENT BATCHING & ZERO-GLITCH QA: Run Dual-Tab Google Flow Agent Side-Panel parallel batches (12 clips / 2 scenes simultaneously, preflight-batch, x1 locked, policy-safe descriptive prompts), ALWAYS rename generated clips inside Flow as sXX_pYY / hook_pYY before downloading, enforce Word-by-Word 3-Beat Choreography + Single-Take Zero-Glitch Lock + Max 1 Last-Frame Hop, and run FFmpeg gt(scene,0.35) jump-cut + 8-frame dense QA (permanently archived in qa/).",
        "4. PERMANENT 3-ZONE BROADCAST MASTER, NANO BANANA PRO THUMBNAILS & 0-CREDIT REMASTER: Assemble single-pass Zone 1 (4.0s Policy-Safe English Disclaimer for " + brand + " + BGM/SFX) -> Zone 2 (Separate Zero-Narrator Viral Hook hook_p01–hook_p02 + viral BGM/SFX) -> Zone 3 (Untouched Scenes 01..N Hybrid Audio: preserved native dialogues + ElevenLabs Narrator on [NARRATOR] beats + visual-cinematic beats + ducked BGM + " + brand + " Closing CTA ONLY on final part + 3.2s Closing End-Card) into final/ (1080p30 H.264 -crf 21 AAC 192k +faststart; -16 to -14 LUFS, <= -1.0 dB peak, 0 clips, 0 decode errors, Zero Mid-Video CTA & Zero Legacy Brand audits PASS). For YouTube Thumbnails ONLY, ALWAYS use Nano Banana Pro (16:9, x1, anchored to @char_* & @env_* for maximum CTR), save 1920x1080 JPG <= 1.8 MB in final/*Thumbnail*.jpg, update production_manifest.json custom_thumbnail (image_model: NANO_BANANA_PRO) so the live Front Preview shows immediately, and switch Flow back to Nano Banana 3 after. Keep clips/audio/ingredients/qa permanently for 0-credit rebrands/remasters!",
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
        if (!force && existing?.cliConversationId && existing?.trainedAt && existing?.flowProfile === "UNIVERSAL_FLOW_STUDIO_V2") {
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
              flowProfile: "UNIVERSAL_FLOW_STUDIO_V2",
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

    const freshMap = loadSessionMap();
    if (!freshMap[conversationId]?.cwd) {
      freshMap[conversationId] = {
        ...(freshMap[conversationId] || {}),
        cwd: targetDir,
        model: freshMap[conversationId]?.model || "gemini-4-neon-xhigh",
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

    const map = loadSessionMap();
    const existing = map[conversationId] || {};
    map[conversationId] = {
      ...existing,
      cwd: targetDir,
      model: existing.model || "gemini-4-neon-xhigh",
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
    pendingQueue.some((item) => item.linkedConversationId === linkedConversationId)
  );
}

export function getQueueStats() {
  return {
    active: activeTurns.size,
    queued: pendingQueue.length,
    maxConcurrent: MAX_CONCURRENT_TURNS,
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
  requestId,
  allowFallback,
  modelFallbackStage = 0,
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
  args.push(
    "--dangerously-skip-permissions",
    "--print-timeout",
    turnTimeoutArg,
    "--output-format",
    "stream-json",
    `--print=${prompt}`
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
    `[agy] Running turn ${requestId} [${isRemote ? "REMOTE" : "LOCAL"}]${flowMode ? ` [FLOW:${flowConfig?.model || "VEO_3_1_LITE"}${flowCdpUrl ? " cdp=GATED" : ""}]` : isHybridMotionFlow ? ` [MOTION_FLOW:${flowConfig?.model || "OMNI_1_2_FLASH"}:${flowConfig?.generationMode || "TEXT_TO_VIDEO"} max=${flowConfig?.maxScenes || 5}${flowCdpUrl ? " cdp=GATED" : ""}]` : isFlowImageOnly ? ` [FLOW_IMAGE_ONLY${flowCdpUrl ? " cdp=GATED" : ""}]` : ""}${vidiqConfig?.apiKey ? " [vidiq=LINKED]" : ""}${model ? ` [model=${model}]` : ""}${safeMaxMins > 0 ? ` [max=${safeMaxMins}m]` : ""}[credits=${unlimitedCredits ? "UNLIMITED" : safeRemainingCredits}]${elevenLabsConfig?.voiceId ? `[voice=${elevenLabsConfig.voiceId}]` : ""} on ${cliConversationId ? `cli=${cliConversationId}` : "new session"} (linked=${linkedConversationId}, cwd=${cwd})`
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
    const ttsStatus = getTtsTurnStatus(ttsSessionToken);
    clearTtsTurnBudget(ttsSessionToken);
    clearFlowTurnBudget(flowSessionToken);
    onError(`Failed to spawn agy CLI: ${err.message}`, { ttsCalls: ttsStatus?.calls || 0 });
    drainQueue();
    dispatchQueuedFollowUps(linkedConversationId);
  });

  child.on("close", (code) => {
    activeTurns.delete(linkedConversationId);
    const ttsStatus = getTtsTurnStatus(ttsSessionToken);
    const flowStatus = getFlowTurnStatus(flowSessionToken);
    clearTtsTurnBudget(ttsSessionToken);
    clearFlowTurnBudget(flowSessionToken);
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
      console.log(
        `[agy] Turn ${requestId} finished cleanly (${finalReply.length} chars, cli=${discoveredCliId})`
      );
      onDone(finalReply, {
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
  videoModel = "gemini-4-neon-xhigh",
  analyzeConversationId = null,
  analyzeModel = "gemini-4-neon-high",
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
  const targetModel = rawModel && /^gemini-3\.8-flash/i.test(rawModel) ? "gemini-4-neon-medium" : rawModel;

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
            "gemini-4-neon-high";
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
              "gemini-4-neon-xhigh";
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
        effectiveTargetModel = (videoModel && String(videoModel).trim()) || videoSaved?.model || "gemini-4-neon-xhigh";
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
          `CRITICAL: Check total_scenes_planned & total_parts_planned in production_manifest.json — NEVER invent an early ending or export *_Full_Story*.mp4 while completed_scenes < total_scenes_planned! Reuse all existing ingredients/ character/environment/start-frame sheets, completed clips/*.mp4, and audio/* tracks for 0 wasted credits (and NEVER delete ingredients/ or qa/!).\n\n`
        : `[FRESH_SESSION_ANCHOR] Fresh anti-drift ${activeKind} session started so context stays razor-sharp. ` +
          `ALWAYS read ./VIRAL_SCRIPT_PLAYBOOK.md (if present), AGENTS.md, and GEMINI.md in your workspace FIRST before acting.${dirHint} ` +
          `If editing or fixing a recent video without changing spoken words, inspect the latest project folder on disk and reuse audio/voice_dry_reusable.m4a + audio/timings.json for 0 ElevenLabs credits.\n\n`;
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
  const motionHybridFlowEnabled = Boolean(
    !isFlow && isVideoExecutionTurn && flowConfig?.enabled && !flowConfig?.imageOnly
  );
  const motionImageFallbackEnabled =
    !isFlow &&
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

  if (motionImageFallbackEnabled) {
    const flowImgHint =
      "\n\n[FREE GOOGLE FLOW IMAGE-ONLY BRIDGE ACTIVE (0 CREDITS — IMAGE MODE WITH NANO BANANA 3 ALWAYS, ZERO VIDEO!)]: " +
      "Your `flow-browser` MCP bridge is live and gated to `https://flow.google.com/` strictly for FREE **Image** generation (`Image` mode | **`Nano Banana 3` ALWAYS** | `x1` | `0` credits — NEVER `Nano Banana 2.1` and NEVER Video/Veo/Omni, which is hard-blocked with HTTP 403!). " +
      "Use `Nano Banana 3` images for editorial scene stills, character cutouts, and backgrounds animated smoothly in HyperFrames/Remotion. " +
      "After downloading each generated image in Chrome, move it cleanly into your workspace via `POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/collect-image` (or `/api/flow/collect-images-batch`) with header `X-Flow-Session: $SOCIAL_STUDIO_FLOW_SESSION_TOKEN` and JSON `{\"targetPath\":\"motion_studio/<slug>/ingredients/<filename>.png\"}` (check `GET $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/health` if needed).";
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

  const startTurn = () =>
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
      requestId,
      allowFallback: true,
      onStatus,
      onChunk,
      onDone: wrappedOnDone,
      onError,
    });

  const isLowPriority = String(priority || "NORMAL").toUpperCase() === "LOW";

  if (activeTurns.size >= MAX_CONCURRENT_TURNS) {
    const queueItem = {
      linkedConversationId: conversationId,
      requestId,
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
    const position = pendingQueue.indexOf(queueItem) + 1;
    console.log(
      `[queue] Queued ${queueItem.priority} turn ${requestId} for ${conversationId} at position #${position} (active=${activeTurns.size}/${MAX_CONCURRENT_TURNS})`
    );
    if (typeof onStatus === "function") {
      onStatus(
        isLowPriority
          ? `Standard queue (position #${position}) — processing as soon as studio is free...`
          : `Queued (position #${position}) — waiting for studio slot...`
      );
    }
    return;
  }

  // Fair-use soft pacing: if user is beyond daily priority videos AND another user is active,
  // yield briefly so priority turns stay fast; if system is completely free, start immediately!
  if (isLowPriority && activeTurns.size > 0 && LOW_PRIORITY_BUSY_DELAY_MS > 0) {
    console.log(
      `[queue] Soft fair-use pacing (${LOW_PRIORITY_BUSY_DELAY_MS}ms) for LOW turn ${requestId} (${conversationId}, active=${activeTurns.size})`
    );
    if (typeof onStatus === "function") {
      onStatus("Standard queue — processing as soon as studio is free...");
    }
    await new Promise((resolve) => setTimeout(resolve, LOW_PRIORITY_BUSY_DELAY_MS));
    if (activeTurns.size >= MAX_CONCURRENT_TURNS) {
      pendingQueue.push({
        linkedConversationId: conversationId,
        requestId,
        priority: "LOW",
        onStatus,
        start: startTurn,
      });
      return;
    }
  }

  startTurn();
}
