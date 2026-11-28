import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const activeTurns = new Map();
const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");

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

export function isTurnActive(linkedConversationId) {
  return activeTurns.has(linkedConversationId);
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
    "1800s",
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
  });

  child.on("close", (code) => {
    activeTurns.delete(linkedConversationId);
    if (stdoutBuf.trim()) {
      processLine(stdoutBuf);
    }

    const combinedErr = (resultError || stderrBuf || "").trim();
    const isNotFound = /trajectory not found|not_found/i.test(combinedErr);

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
  requestId,
  onStatus,
  onChunk,
  onDone,
  onError,
}) {
  if (activeTurns.has(conversationId)) {
    onError("Another turn is already running for this conversation on the PC.");
    return;
  }

  const isRemote = executionMode === "REMOTE";
  const sessionKey = isRemote ? `${conversationId}:REMOTE` : conversationId;
  const map = loadSessionMap();
  const saved = map[sessionKey];
  const localSaved = map[conversationId];
  const cwd = (saved?.cwd && fs.existsSync(saved.cwd))
    ? saved.cwd
    : (localSaved?.cwd && fs.existsSync(localSaved.cwd))
    ? localSaved.cwd
    : inferWorkspaceCwd(brainDir, conversationId);
  const targetCliId = saved?.cliConversationId || (isRemote ? null : conversationId);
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
}
