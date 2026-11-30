import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { enhancePromptWithEngineer } from "./promptEngineer.js";

const activeTurns = new Map();
const pendingQueue = [];
/** Per-conversation follow-up prompts added while a turn is already running (Antigravity-style queue) */
const perConvFollowUpQueue = new Map();
const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const MAX_CONCURRENT_TURNS = Math.max(1, Number.parseInt(process.env.MAX_CONCURRENT_TURNS || "2", 10) || 2);
const LOW_PRIORITY_BUSY_DELAY_MS = Math.max(0, Number.parseInt(process.env.LOW_PRIORITY_BUSY_DELAY_MS || "25000", 10) || 25000);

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

function buildChildEnv() {
  const env = { ...process.env };
  const proxyPort = process.env.TTS_PROXY_PORT || "4545";
  env.SOCIAL_STUDIO_TTS_PROXY_URL = `http://127.0.0.1:${proxyPort}`;
  delete env.SERVER_WS_URL;
  if (process.env.STRIP_CONNECTOR_TOKEN === "true") {
    delete env.CONNECTOR_TOKEN;
  }
  if (process.env.STRIP_ELEVENLABS_KEY === "true") {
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

/**
 * Safely creates an isolated studio workspace directory + output/ folder + trained AGENTS.md
 * for a newly subscribed creator, and maps their base VIDEO conversationId in .cli-sessions.json.
 */
export function provisionWorkspaceForUser({ conversationId, folderName, channelName, username, contentNiche }) {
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
    const agentsPath = path.join(targetDir, "AGENTS.md");
    if (!fs.existsSync(agentsPath)) {
      const brand = (channelName || safeFolder).trim();
      const trainedAgentsMd = [
        `# ${brand} — Social Studio AI Video Production Rules`,
        "",
        "## 1. Channel Brand Lock",
        `- **Channel**: ${brand} (@${username || safeFolder})`,
        ...(contentNiche ? [`- **Content Niche**: ${contentNiche}`] : []),
        "- Always keep visuals, typography, pacing, and brand identity crisp, clean, and 100% original (copyright-safe).",
        "- Operate **strictly** inside this workspace directory (`./`). Never read, modify, or delete files outside this folder.",
        "",
        "## 2. Video Production Pipeline (Video Studio Tab)",
        "1. **Script & Timings**: Write punchy, high-retention hooks (0–3s scroll-stopper). For Hindi/Hinglish voiceovers, write **Pure Devanagari Hindi** scripts and generate `timings.json` for frame-accurate sync.",
        "2. **Voiceover & Audio Mastering**: Use the local TTS proxy (`SOCIAL_STUDIO_TTS_PROXY_URL`) or configured TTS, master audio cleanly (`max_volume <= -1.0 dB`, `0` clipped samples), and verify durations programmatically with `ffprobe`.",
        "3. **Visuals & Animation**: Render modular 9:16 vertical scenes (`1080x1920`, `30fps`) with `manim` / `python3` / `ffmpeg` from `PATH`. Verify a multi-frame visual contact sheet before final export (zero overlapping text, clean safe margins).",
        "4. **Final Export & Cleanup**: Mux final `1080x1920` 30fps H.264/AAC `.mp4` into `./output/` with a descriptive filename. Delete temporary caches (`media/`, `__pycache__/`, partial audio) after verifying the final video.",
        "5. **SEO Metadata Output**: Always reply with ready-to-copy **Title**, **Description**, **Hashtags**, and **Tags** inside fenced ```text blocks (never use `<` or `>` in YouTube metadata).",
        "",
        "## 3. Script & Viral Analyzer Tab Rules",
        "- Analyze pasted Instagram/YouTube URLs via `yt-dlp` / `ffmpeg` inside `./temp_refs/` (delete `./temp_refs/` right after).",
        "- Deliver 3 A/B Hook options + scene-by-scene blueprint ready for **Send to Video Studio**. Do NOT render final `.mp4` files in the Analyze tab.",
        "",
        "## 4. Prompt Engineer Tab Rules (Strict Prompt-Only)",
        "- Output **ONLY** the upgraded prompt text — never execute commands, never edit files, never upload videos, and never ask follow-up questions.",
        "",
      ].join("\n");
      fs.writeFileSync(agentsPath, trainedAgentsMd, "utf8");
      console.log(`[workspace] Created trained AGENTS.md for ${brand} at ${agentsPath}`);
    }

    const map = loadSessionMap();
    const existing = map[conversationId] || {};
    map[conversationId] = {
      ...existing,
      cwd: targetDir,
    };
    saveSessionMap(map);
    console.log(`[workspace] Provisioned ${targetDir} for conversation ${conversationId}`);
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

function spawnAgyProcess({
  linkedConversationId,
  sessionKey,
  cliConversationId,
  cwd,
  model = null,
  prompt,
  executionMode = "LOCAL",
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

  console.log(
    `[agy] Running turn ${requestId} [${isRemote ? "REMOTE" : "LOCAL"}]${model ? ` [model=${model}]` : ""} on ${cliConversationId ? `cli=${cliConversationId}` : "new session"} (linked=${linkedConversationId}, cwd=${cwd})`
  );
  const agyBin = process.platform === "win32" ? "agy.exe" : "agy";
  const child = spawn(agyBin, args, {
    cwd,
    env: buildChildEnv(),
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
    onError(`Failed to spawn agy CLI: ${err.message}`);
    drainQueue();
    dispatchQueuedFollowUps(linkedConversationId);
  });

  child.on("close", (code) => {
    activeTurns.delete(linkedConversationId);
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
        sessionKey,
        cliConversationId: null,
        cwd,
        model,
        prompt,
        executionMode,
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
        map[key] = { ...prev, cliConversationId: discoveredCliId, cwd, ...(model ? { model } : {}) };
        saveSessionMap(map);
      }
      const finalReply = (explicitFinal || accumulated).trim();
      console.log(
        `[agy] Turn ${requestId} finished cleanly (${finalReply.length} chars, cli=${discoveredCliId})`
      );
      onDone(finalReply);
    } else {
      const errMsg = combinedErr || `agy exited with code ${code}`;
      console.warn(`[agy] Turn ${requestId} failed: ${errMsg}`);
      onError(errMsg);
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
  priority = "NORMAL",
  requestId,
  onStatus,
  onPromptEngineered,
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
      priority,
      requestId,
      onStatus,
      onPromptEngineered,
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
  const isAnalyze = String(conversationId || "").startsWith("analyze-");
  const isPromptEng = String(conversationId || "").startsWith("prompt-eng-");
  const baseVideoId = isAnalyze
    ? String(conversationId).slice("analyze-".length)
    : isPromptEng
    ? String(conversationId).slice("prompt-eng-".length)
    : null;
  const sessionKey = isRemote ? `${conversationId}:REMOTE` : conversationId;
  const map = loadSessionMap();
  const saved = map[sessionKey];
  const localSaved = map[conversationId];
  const pairedVideoSaved = baseVideoId ? map[baseVideoId] : null;
  const cwd = (saved?.cwd && fs.existsSync(saved.cwd))
    ? saved.cwd
    : (localSaved?.cwd && fs.existsSync(localSaved.cwd))
    ? localSaved.cwd
    : (pairedVideoSaved?.cwd && fs.existsSync(pairedVideoSaved.cwd))
    ? pairedVideoSaved.cwd
    : inferWorkspaceCwd(brainDir, baseVideoId || conversationId);

  const cwdError = validateWorkspaceCwd(cwd);
  if (cwdError) {
    console.warn(`[agy] ${cwdError}`);
    onError(cwdError);
    return;
  }

  const targetCliId = saved?.cliConversationId || (isRemote || isAnalyze || isPromptEng ? null : conversationId);
  const targetModel = (model && String(model).trim()) || saved?.model || localSaved?.model || null;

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

  // Run the per-user hidden Senior Prompt Engineer 3rd chat before dispatching (skip if chatting directly with Prompt Engineer)
  if (!isPromptEng) {
    try {
      effectivePrompt = await enhancePromptWithEngineer({
        conversationId,
        cwd,
        env: buildChildEnv(),
        prompt: effectivePrompt,
        onStatus,
        onEngineered: onPromptEngineered,
      });
    } catch (err) {
      console.warn(`[prompt-eng] Unexpected error, falling back to original prompt: ${err.message}`);
    }
  }

  const startTurn = () =>
    spawnAgyProcess({
      linkedConversationId: conversationId,
      sessionKey,
      cliConversationId: targetCliId,
      cwd,
      model: targetModel,
      prompt: effectivePrompt,
      executionMode,
      requestId,
      allowFallback: true,
      onStatus,
      onChunk,
      onDone,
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
