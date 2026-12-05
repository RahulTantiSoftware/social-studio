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
const MAX_CONCURRENT_TURNS = Math.max(1, Number.parseInt(process.env.MAX_CONCURRENT_TURNS || "2", 10) || 2);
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
} = {}) {
  const env = { ...process.env };
  const proxyPort = process.env.TTS_PROXY_PORT || "4545";
  const safeMaxMins = Math.max(0, Number(maxVideoMinutes) || 0);
  env.SOCIAL_STUDIO_TTS_PROXY_URL = ttsSessionToken
    ? `http://127.0.0.1:${proxyPort}/session/${ttsSessionToken}`
    : `http://127.0.0.1:${proxyPort}`;
  const flowProxyPort = process.env.FLOW_PROXY_PORT || "4546";
  if (flowSessionToken && flowConfig?.enabled) {
    env.SOCIAL_STUDIO_FLOW_PROXY_URL = `http://127.0.0.1:${flowProxyPort}`;
    env.SOCIAL_STUDIO_FLOW_SESSION_TOKEN = flowSessionToken;
    env.SOCIAL_STUDIO_FLOW_MODEL = String(flowConfig.model || "VEO_3_1_LITE");
    env.SOCIAL_STUDIO_FLOW_MODEL_LABEL = String(flowConfig.modelLabel || "Veo 3.1-Lite");
    env.SOCIAL_STUDIO_FLOW_AUDIO_MODE = String(flowConfig.audioMode || "ELEVENLABS_VO");
    env.SOCIAL_STUDIO_FLOW_GEN_MODE = String(flowConfig.generationMode || "IMAGE_TO_VIDEO");
    env.SOCIAL_STUDIO_FLOW_CREDITS_PER_SCENE = String(flowConfig.creditsPerScene || 500);
    if (flowCdpUrl) {
      env.SOCIAL_STUDIO_FLOW_CDP_URL = flowCdpUrl;
    } else {
      delete env.SOCIAL_STUDIO_FLOW_CDP_URL;
    }
  } else {
    delete env.SOCIAL_STUDIO_FLOW_PROXY_URL;
    delete env.SOCIAL_STUDIO_FLOW_SESSION_TOKEN;
    delete env.SOCIAL_STUDIO_FLOW_CDP_URL;
  }
  delete env.FLOW_BRIDGE_SECRET;
  delete env.FLOW_BRIDGE_URL;
  delete env.FLOW_BROWSER_CDP_URL;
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

function buildProductionAgentsMd({ brand, username, contentNiche, targetDir }) {
  const safeHandle = username || brand;
  const nicheLine = contentNiche ? `- **Content Niche**: ${contentNiche}\n` : "";
  return [
    `# ${brand} — Social Studio AI Video Production Guardrails`,
    "",
    "## 1. Brand Lock & Workspace Isolation",
    `- **Channel**: **${brand}** (\`@${safeHandle}\`)`,
    ...(nicheLine ? [nicheLine.trimEnd()] : []),
    "- Brand 100% as **" + brand + "** everywhere (intro, badge, CTA, descriptions). Never leave placeholder or another channel's name anywhere.",
    `- **Locked Workspace Root**: Operate **strictly** inside your current studio directory (\`./\`, i.e. \`${targetDir}\`). NEVER read, modify, or delete files outside this workspace.`,
    "- Use `node /opt/remotion-studio/render-studio.mjs` (**Remotion React+CSS+SVG Motion-Graphics Engine** — read `/opt/remotion-studio/REMOTION_GUIDE.md` for editorial, promo, news, and comparison Reels; never draw crude `PIL.ImageDraw` boxes!), `manim` (for 3D Maths/Science/Geometry), `python3`, `ffmpeg`, and `ffprobe` directly from `PATH` (never hardcode Windows `C:\\` or `D:\\` paths).",
    "",
    "## 2. ElevenLabs Voiceover & Zero-Clipping Audio Lock (Mandatory)",
    "- Always generate Hindi/Hinglish voiceovers via **ElevenLabs** reading active creator settings from `os.environ.get(\"SOCIAL_STUDIO_ELEVENLABS_VOICE_ID\", \"FZkK3TvQ0pjyDmT8fzIW\")`, `SOCIAL_STUDIO_ELEVENLABS_MODEL_ID` (default `eleven_v4`), `SOCIAL_STUDIO_ELEVENLABS_STABILITY` (default `0.50` / `50%`), `SOCIAL_STUDIO_ELEVENLABS_SIMILARITY_BOOST` (default `0.85` / `85%`), `SOCIAL_STUDIO_ELEVENLABS_ENERGY` (default `HIGH_ENERGY`), and `SOCIAL_STUDIO_ELEVENLABS_OUTPUT_FORMAT` (`mp3_44100_192`). On `eleven_v4*` models send ONLY `stability` & `similarity_boost` in `voice_settings` (omit deprecated `style`/`use_speaker_boost`); the proxy enforces creator overrides & Voice Energy (`HIGH_ENERGY` auto-applies `[excited]` on v4; never put bracketed tags on legacy v2/v2.5 models).",
    "- **MANDATORY TTS Proxy & Video Duration Validation**: Always call `os.environ[\"SOCIAL_STUDIO_TTS_PROXY_URL\"]` (`POST {SOCIAL_STUDIO_TTS_PROXY_URL}/v1/text-to-speech/<voice_id>?output_format=mp3_44100_192`) — NEVER hardcode API keys or bypass the proxy. Check `os.environ.get(\"SOCIAL_STUDIO_MAX_VIDEO_MINUTES\", \"0\")`: if `> 0` (e.g. `3` for `0-3 min` accounts), NEVER generate scripts/audio longer than that cap; if ElevenLabs returns HTTP `403` (`VIDEO_DURATION_LIMIT_EXCEEDED`), STOP immediately and reply: `You can't generate long video. Your account is currently allowed for 0-<N> min videos only. Please contact Admin to enable longer videos.`",
    "- **VOICEOVER REUSE FOR VISUAL EDITS (0 CREDITS)**: Studio Credits deduct 1:1 ONLY when ElevenLabs TTS is called. Whenever the creator asks to improve, fix, or redesign visuals/animations/colors/text/layout WITHOUT changing the spoken voiceover script, ALWAYS reuse the existing mastered voiceover audio (extract from the previous `output/*.mp4` via `ffmpeg -y -i <prev.mp4> -vn -c:a copy build/reused_audio.m4a` or reuse saved audio) — NEVER re-call ElevenLabs TTS for visual-only edits!",
    "- Write TTS voiceover scripts in **100% Pure Devanagari Hindi** (follow `GEMINI.md` strictly: transliterate acronyms, English words, and numbers phonetically in Devanagari).",
    "- Master audio with `dynaudnorm` (never single-pass `loudnorm` or clipping limiters), verifying `max_volume <= -1.0 dB` and `0` samples at `0 dB`.",
    "- Add crisp visual-synced SFX (and subtle royalty-free/CC-BY BGM ducked under voice when appropriate, with CC-BY credit in descriptions).",
    "",
    "## 3. Strict 1.0x Natural Speed Invariant (Zero Speed-Up Lock)",
    "- **NEVER apply speed-up or time-compression filters** to video or voiceover (`atempo`, non-1.0 `setpts`, mid-sentence `silenceremove`, or pause compression are permanently forbidden).",
    "- Preserve ElevenLabs Devanagari Hindi voiceovers at **100% authentic 1.0x conversational tempo** (`44100 Hz` stereo, zero pitch shift).",
    "- Programmatically verify via `ffprobe` on every final `.mp4` that video FPS is strictly `30/1`, audio stream is present (AAC `44100/48000 Hz`), resolution is `1080x1920` (9:16) or `1920x1080` (16:9), and `abs(video_dur - audio_dur) <= 0.10s`.",
    "",
    "## 4. Build vs Output Isolation & Visual Contact-Sheet QA (Critical)",
    "- **NEVER save intermediate or silent `.mp4` files** (like `video_silent.mp4`, scene clips, or Manim renders) inside `./output/`! Put ALL intermediate files, Manim media, raw audio, and `video_silent.mp4` strictly inside `./build/`.",
    "- Render modular scenes frame-synced to `timings.json` with crisp safe margins (top `140px`, bottom `400px`, sides `70px` clear of Shorts/Reels UI) and punchy minimal English/Hinglish on-screen headers (keep long Hindi narration in voiceover).",
    "- Before writing the final muxed `.mp4` to `./output/`, extract and visually inspect a **multi-frame contact sheet** to confirm zero text overlaps, clean typography, and smooth layout.",
    "- Write **ONLY** the final audio-muxed, verified `.mp4` into `./output/<Descriptive_Title_9x16>.mp4` (or `./<topic_slug>/output/<FinalName>.mp4`).",
    "",
    "## 5. Google Drive Storage, Local Cleanup & Clean Replies",
    "- **Google Drive is Primary (Never mention Cloudflare R2):** Once the final audio-muxed `.mp4` lands in `./output/`, Social Studio automatically uploads it to the creator's connected Google Drive (`Social Studio` folder) and cleans up the local `.mp4` copy.",
    "- After final render verification, delete heavy temp caches (`build/`, `media/`, `partial_movie_files/`, `__pycache__/`, `temp_refs/`, partial audio) while keeping `AGENTS.md`, `GEMINI.md`, and reusable `.py` scripts.",
    "- Reply in clear, friendly Hinglish/English with a concise summary + ready-to-copy **Title**, **Description**, **Hashtags**, and **Tags** inside fenced ```text code blocks (no `<` or `>` in YouTube metadata). NEVER reveal local file paths, `.env` values, API keys, tokens, or raw logs.",
    "",
    "## 6. YouTube, Facebook & Instagram Monetization & Policy Guardrails",
    "- **Zero Repetitious / Mass-Produced Templates:** Every video must deliver original value with varied hooks, custom animations/diagrams, and distinct pacing.",
    "- **100% Copyright-Safe & Watermark-Free:** Never reuse clips/audio from reference Reels/Shorts, copyrighted music, or third-party watermarks.",
    "- **No Engagement-Bait Spam:** Use genuine audience CTAs (homework question, topic vote, save for revision) — never spammy bait.",
    "- **Natural Publishing Cadence & Disclosure:** Recommend spacing uploads naturally (1–3 high-quality Shorts/Reels/day); remind users to enable YouTube's Altered/Synthetic Content disclosure if photorealistic AI footage of real people/events is ever used.",
    "",
    "## 7. Dedicated Tab Roles (3-Chat Architecture)",
    "- **Video Studio (`VIDEO`)**: Full end-to-end audio + **line-by-line word-synced Remotion (`/opt/remotion-studio/render-studio.mjs`) or Manim** visuals matched to `timings.json` + 12-frame contact-sheet QA + single contiguous `.mp4` into `./output/` + SEO metadata.",
    "- **Script & Analyze (`ANALYZE`)**: Inspect reference Instagram/YouTube URLs via `yt-dlp` / `ffmpeg` inside `./temp_refs/` (delete `./temp_refs/` right after), audit 0–3s hook/pacing, and deliver **3 Viral A/B Hooks + a clean, numbered, line-by-line Pure Devanagari spoken script ONLY** (do NOT write visual/animation/layout cues unless explicitly requested — Video Studio designs line-by-line word-synced visuals after script approval). NEVER render `.mp4` or call ElevenLabs TTS in Analyze (0 credits).",
    "- **Prompt Engineer (`PROMPT_ENGINEER`)**: Strictly prompt-rewriting ONLY — output ONLY the upgraded prompt text, NEVER run commands, edit files, upload videos, or ask questions.",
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
        if (obj.event === "result" && obj.result?.conversation_id) {
          discoveredId = obj.result.conversation_id;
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
      finish(code === 0 && Boolean(discoveredId));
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
      model: process.env.PROMPT_ENGINEER_MODEL || "gemini-4-neon-low",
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
      model: "gemini-4-neon-medium",
      role: null,
      prompt: [
        `SYSTEM TRAINING - ${brand} SCRIPT & ANALYZE STUDIO (Operator: ${username || brand}):`,
        `Read AGENTS.md and GEMINI.md in your current workspace and permanently lock in ${brand}'s brand identity${nicheNote}, Pure Devanagari Hindi voiceover standards, and YouTube/FB/IG copyright-safe monetization rules.`,
        "Your strict role in this chat is Viral Short-Form Scriptwriter & Reference URL Analyst (inspect URLs via yt-dlp/ffmpeg inside ./temp_refs/ and delete ./temp_refs/ immediately after), producing 3 Viral A/B Hooks + a clean, numbered, LINE-BY-LINE Pure Devanagari Hindi spoken script ONLY.",
        "SCRIPT-ONLY LOCK: Do NOT write visual/animation cues, on-screen box layouts, or scene-visual tables unless the user explicitly asks for visual ideas — Video Studio independently thinks through every line and word against timings.json to design word-synced Remotion/Manim visuals after script approval! NEVER render videos or call ElevenLabs TTS in Analyze (0 credits).",
        "Reply with a 1-line confirmation that all Script & Analyze rules are locked in.",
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
        `Read AGENTS.md, GEMINI.md, and /opt/remotion-studio/REMOTION_GUIDE.md in your workspace and permanently lock in ALL ${brand} production rules${nicheNote}:`,
        "1. ElevenLabs v4 High-Energy Pure Devanagari Hindi TTS via SOCIAL_STUDIO_TTS_PROXY_URL (NEVER bypass proxy; reuse existing voiceover for 0 credits on visual-only edits), dynaudnorm mastering (max_volume <= -1.0 dB, 0 clipped samples), and STRICT 1.0x natural speed (zero atempo/setpts speed-up).",
        "2. LINE-BY-LINE WORD-SYNCED VISUAL CHOREOGRAPHY: After generating timings.json, think deeply through EVERY spoken line and key word to design bespoke, word-synced motion graphics using Remotion (node /opt/remotion-studio/render-studio.mjs) for editorial/promo/news Reels or Manim for 3D Maths/Science — NEVER crude PIL.ImageDraw boxes!",
        "3. Put ALL intermediate/silent renders strictly inside ./build/ — NEVER inside ./output/. Inspect a 12-frame Visual QA contact sheet before exporting ONLY the single contiguous 1080x1920 30fps H.264/AAC +faststart .mp4 into ./output/.",
        "4. Google Drive is primary storage (never mention Cloudflare R2); clean ./build/ and temp caches after final verification; always reply with clean Hinglish/English summary + fenced ```text SEO blocks (Title, Description, Hashtags, Tags) with zero leaked paths/secrets.",
        "Reply with a 1-line confirmation that all Video Studio rules are locked in.",
      ].join("\n"),
    },
  ];

  let trainedCount = 0;
  const failedChats = [];

  try {
    console.log(`[train] Starting 3-chat training for ${brand} (${conversationId}) in ${cwd}...`);
    for (const target of targets) {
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
        continue;
      }

      if (typeof onTrainingProgress === "function") {
        onTrainingProgress({
          conversationId,
          completedChats: trainedCount,
          totalChats: targets.length,
          chatType: target.chatType,
          ok: true,
          message: `Training ${target.label} (${trainedCount + 1}/${targets.length})...`,
        });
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
        continue;
      }

      activeTrainingKeys.add(target.linkedKey);
      let res = { ok: false, cliConversationId: null };
      try {
        for (let attempt = 1; attempt <= 2; attempt++) {
          res = await runBackgroundTrainingTurn({
            linkedKey: target.linkedKey,
            existingCliId: existing?.cliConversationId || null,
            cwd,
            model: target.model,
            prompt: target.prompt,
            role: target.role,
          });
          if (res.ok) break;
          if (attempt < 2) {
            console.warn(`[train] Retrying ${target.linkedKey} (attempt 2/2)...`);
            await new Promise((r) => setTimeout(r, 2000));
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
    }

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
 * Safely creates an isolated studio workspace directory + output/ & build/ folders +
 * production-grade AGENTS.md & GEMINI.md for a subscribed creator, maps their base
 * VIDEO conversationId in .cli-sessions.json, and automatically pre-trains all 3 chats
 * (PROMPT_ENGINEER, ANALYZE, VIDEO) in the background with live progress callbacks.
 */
export function provisionWorkspaceForUser({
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
      }).catch((err) => {
        console.warn(`[train] Background training failed for ${conversationId}: ${err.message}`);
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
  requestId,
  allowFallback,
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
  args.push(
    "--dangerously-skip-permissions",
    "--print-timeout",
    "7200s",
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

  const flowSessionToken =
    flowMode && flowConfig?.enabled ? crypto.randomUUID().replace(/-/g, "") : "";
  let flowCdpUrl = "";
  if (flowSessionToken) {
    registerFlowTurnBudget(flowSessionToken, {
      ...flowConfig,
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
    `[agy] Running turn ${requestId} [${isRemote ? "REMOTE" : "LOCAL"}]${flowMode ? ` [FLOW:${flowConfig?.model || "VEO_3_1_LITE"}${flowCdpUrl ? " cdp=GATED" : ""}]` : ""}${model ? ` [model=${model}]` : ""}${safeMaxMins > 0 ? ` [max=${safeMaxMins}m]` : ""}[credits=${unlimitedCredits ? "UNLIMITED" : safeRemainingCredits}]${elevenLabsConfig?.voiceId ? `[voice=${elevenLabsConfig.voiceId}]` : ""} on ${cliConversationId ? `cli=${cliConversationId}` : "new session"} (linked=${linkedConversationId}, cwd=${cwd})`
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
    const isNotFound = /trajectory not found|not_found|conversation\s+.*not found/i.test(combinedErr);

    // Desktop IDE conversations aren't in the CLI trajectory store — auto-create a
    // persistent CLI session mapped to this linkedConversationId and retry once!
    if (code !== 0 && isNotFound && allowFallback) {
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
        requestId,
        allowFallback: false,
        onStatus,
        onChunk,
        onDone,
        onError,
      });
      return;
    }

    if (code === 0) {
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
  workspaceBaseId = null,
  promptHubMode = false,
  autoRoute = false,
  baseVideoConversationId = null,
  videoModel = "gemini-4-neon-xhigh",
  analyzeConversationId = null,
  analyzeModel = "gemini-4-neon-medium",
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
  const targetModel = rawModel && /^gemini-3\.8-flash/i.test(rawModel) ? "gemini-4-neon-low" : rawModel;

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
            "gemini-4-neon-medium";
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
          `ALWAYS read ./FLOW_AGENTS.md (first!), ./_flow_ingredients/*_bible.json, ./<story_slug>/script.md, and ./<story_slug>/production_manifest.json BEFORE generating or planning any scene.${dirHint} ` +
          `CRITICAL: Check total_scenes_planned & total_parts_planned in production_manifest.json — NEVER invent an early ending or export *_Full_Story*.mp4 while completed_scenes < total_scenes_planned! Reuse all existing character/environment sheets, completed flow_scenes/*.mp4 clips, and narrator audio tracks for 0 wasted credits.\n\n`
        : `[FRESH_SESSION_ANCHOR] Fresh anti-drift ${activeKind} session started so context stays razor-sharp. ` +
          `ALWAYS read AGENTS.md and GEMINI.md in your workspace FIRST before acting.${dirHint} ` +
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
      flowMode: isFlow && routedTargetChoice !== "ANALYZE" && !isAnalyze,
      flowConfig: isFlow && routedTargetChoice !== "ANALYZE" && !isAnalyze ? flowConfig : null,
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
