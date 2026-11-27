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

/**
 * Extracts visible assistant text & init conversation_id from a single NDJSON line
 * emitted by `agy --print --output-format stream-json`.
 */
function extractStreamEvent(line) {
  const trimmed = line.trim();
  if (!trimmed) return { delta: "", finalText: "", initConvId: "", resultError: "" };
  try {
    const obj = JSON.parse(trimmed);
    if (obj.event === "init" && typeof obj.conversation_id === "string") {
      return { delta: "", finalText: "", initConvId: obj.conversation_id, resultError: "" };
    }
    if (
      obj.event === "step_update" &&
      obj.step_update &&
      obj.step_update.step_type === "agent_response" &&
      typeof obj.step_update.text_delta === "string"
    ) {
      return { delta: obj.step_update.text_delta, finalText: "", initConvId: "", resultError: "" };
    }
    if (obj.event === "result" && obj.result) {
      return {
        delta: "",
        finalText: typeof obj.result.response === "string" ? obj.result.response : "",
        initConvId: typeof obj.result.conversation_id === "string" ? obj.result.conversation_id : "",
        resultError: typeof obj.result.error === "string" ? obj.result.error : "",
      };
    }
    if (typeof obj.delta === "string") {
      return { delta: obj.delta, finalText: "", initConvId: "", resultError: "" };
    }
    if (obj.type === "text" && typeof obj.text === "string") {
      return { delta: obj.text, finalText: "", initConvId: "", resultError: "" };
    }
    if (obj.type === "assistant" && obj.message && typeof obj.message.content === "string") {
      return { delta: "", finalText: obj.message.content, initConvId: "", resultError: "" };
    }
    if (typeof obj.result === "string") {
      return { delta: "", finalText: obj.result, initConvId: "", resultError: "" };
    }
    if (typeof obj.content === "string" && obj.role !== "user") {
      return { delta: obj.content, finalText: "", initConvId: "", resultError: "" };
    }
    return { delta: "", finalText: "", initConvId: "", resultError: "" };
  } catch {
    return { delta: trimmed + "\n", finalText: "", initConvId: "", resultError: "" };
  }
}

function spawnAgyProcess({
  linkedConversationId,
  cliConversationId,
  cwd,
  prompt,
  requestId,
  allowFallback,
  onChunk,
  onDone,
  onError,
}) {
  const args = [];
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
    `[agy] Running turn ${requestId} on ${cliConversationId ? `cli=${cliConversationId}` : "new CLI session"} (linked=${linkedConversationId}, cwd=${cwd})`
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

  function processLine(line) {
    const ev = extractStreamEvent(line);
    if (ev.initConvId) discoveredCliId = ev.initConvId;
    if (ev.resultError) resultError = ev.resultError;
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
        cliConversationId: null,
        cwd,
        prompt,
        requestId,
        allowFallback: false,
        onChunk,
        onDone,
        onError,
      });
      return;
    }

    if (code === 0) {
      if (discoveredCliId) {
        const map = loadSessionMap();
        map[linkedConversationId] = { cliConversationId: discoveredCliId, cwd };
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

/**
 * Executes a single turn for a linked Antigravity conversationId using `agy.exe`
 * and streams chunks via callbacks.
 */
export function runAgyTurn({
  brainDir,
  conversationId,
  prompt,
  requestId,
  onChunk,
  onDone,
  onError,
}) {
  if (activeTurns.has(conversationId)) {
    onError("Another turn is already running for this conversation on the PC.");
    return;
  }

  const map = loadSessionMap();
  const saved = map[conversationId];
  const cwd = saved?.cwd && fs.existsSync(saved.cwd)
    ? saved.cwd
    : inferWorkspaceCwd(brainDir, conversationId);
  const targetCliId = saved?.cliConversationId || conversationId;

  spawnAgyProcess({
    linkedConversationId: conversationId,
    cliConversationId: targetCliId,
    cwd,
    prompt,
    requestId,
    allowFallback: true,
    onChunk,
    onDone,
    onError,
  });
}
