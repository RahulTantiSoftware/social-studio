import { spawn } from "node:child_process";

const activeTurns = new Map();

/**
 * Extracts visible assistant text from a single NDJSON line emitted by
 * `agy --print --output-format stream-json`.
 */
function extractStreamText(line) {
  const trimmed = line.trim();
  if (!trimmed) return { delta: "", finalText: "" };
  try {
    const obj = JSON.parse(trimmed);
    // Verified agy.exe stream-json format: {"event":"result","result":{"response":"...","error":"..."}}
    if (obj.event === "result" && obj.result && typeof obj.result.response === "string") {
      return { delta: "", finalText: obj.result.response };
    }
    if (typeof obj.delta === "string") return { delta: obj.delta, finalText: "" };
    if (obj.type === "text" && typeof obj.text === "string") {
      return { delta: obj.text, finalText: "" };
    }
    if (obj.type === "assistant" && obj.message && typeof obj.message.content === "string") {
      return { delta: "", finalText: obj.message.content };
    }
    if (typeof obj.result === "string") {
      return { delta: "", finalText: obj.result };
    }
    if (typeof obj.content === "string" && obj.role !== "user") {
      return { delta: obj.content, finalText: "" };
    }
    return { delta: "", finalText: "" };
  } catch {
    // Plain text fallback if CLI prints non-JSON output
    return { delta: trimmed + "\n", finalText: "" };
  }
}

/**
 * Executes a single turn on an existing Antigravity conversationId using `agy.exe`
 * and streams chunks via callbacks.
 */
export function runAgyTurn({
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

  const args = [
    "--conversation",
    conversationId,
    "--output-format",
    "stream-json",
    `--print=${prompt}`,
  ];

  console.log(`[agy] Running turn ${requestId} on conversation ${conversationId}`);
  const agyBin = process.platform === "win32" ? "agy.exe" : "agy";
  const child = spawn(agyBin, args, {
    shell: false,
    windowsHide: true,
  });

  activeTurns.set(conversationId, child);

  let stdoutBuf = "";
  let accumulated = "";
  let explicitFinal = "";
  let stderrBuf = "";

  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, nl);
      stdoutBuf = stdoutBuf.slice(nl + 1);
      const { delta, finalText } = extractStreamText(line);
      if (delta) {
        accumulated += delta;
        onChunk(delta);
      }
      if (finalText) {
        explicitFinal = finalText;
      }
    }
  });

  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString("utf8");
  });

  child.on("error", (err) => {
    activeTurns.delete(conversationId);
    onError(`Failed to spawn agy CLI: ${err.message}`);
  });

  child.on("close", (code) => {
    activeTurns.delete(conversationId);
    if (stdoutBuf.trim()) {
      const { delta, finalText } = extractStreamText(stdoutBuf);
      if (delta) {
        accumulated += delta;
        onChunk(delta);
      }
      if (finalText) explicitFinal = finalText;
    }

    if (code === 0) {
      const finalReply = (explicitFinal || accumulated).trim();
      console.log(
        `[agy] Turn ${requestId} finished cleanly (${finalReply.length} chars)`
      );
      onDone(finalReply);
    } else {
      const errMsg = stderrBuf.trim() || `agy exited with code ${code}`;
      console.warn(`[agy] Turn ${requestId} failed: ${errMsg}`);
      onError(errMsg);
    }
  });
}
