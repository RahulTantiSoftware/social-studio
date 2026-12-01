import fs from "node:fs";
import path from "node:path";

const USER_REQ_REGEX = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i;

/**
 * Discovers all Antigravity conversation folders in the local brain directory
 * that have a transcript.jsonl file.
 */
export function discoverLocalConversations(brainDir) {
  if (!fs.existsSync(brainDir)) return [];
  const entries = fs.readdirSync(brainDir, { withFileTypes: true });
  const results = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const convId = entry.name;
    const transcriptPath = path.join(
      brainDir,
      convId,
      ".system_generated",
      "logs",
      "transcript.jsonl"
    );
    if (!fs.existsSync(transcriptPath)) continue;

    const stat = fs.statSync(transcriptPath);
    let title = convId.slice(0, 8);
    try {
      // Read first 4KB to extract the first user prompt as a friendly title
      const fd = fs.openSync(transcriptPath, "r");
      const buf = Buffer.alloc(4096);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const firstLine = buf.toString("utf8", 0, bytesRead).split(/\r?\n/)[0];
      if (firstLine) {
        const parsed = parseTranscriptLine(firstLine);
        if (parsed?.content) {
          title = parsed.content.replace(/\s+/g, " ").trim().slice(0, 60);
        }
      }
    } catch {
      // fallback to short ID
    }

    results.push({
      id: convId,
      title,
      updatedAt: stat.mtime.toISOString(),
    });
  }

  results.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return results;
}

/**
 * Parses a single JSONL line from Antigravity's transcript.jsonl into a clean
 * chat message (USER or ASSISTANT), or null if it's an internal tool/system step.
 */
export function parseTranscriptLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let obj;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const stepIndex = obj.step_index ?? "";
  const sourceTurnId = stepIndex !== "" ? `step-${stepIndex}` : null;
  const createdAt = obj.created_at || new Date().toISOString();

  if (obj.type === "USER_INPUT" && obj.source === "USER_EXPLICIT" && typeof obj.content === "string") {
    const match = obj.content.match(USER_REQ_REGEX);
    const clean = (match ? match[1] : obj.content).trim();
    if (!clean) return null;
    return { sourceTurnId, role: "USER", content: clean, createdAt };
  }

  if (obj.type === "PLANNER_RESPONSE" && obj.source === "MODEL" && typeof obj.content === "string") {
    const clean = obj.content.trim();
    if (!clean) return null;
    return { sourceTurnId, role: "ASSISTANT", content: clean, createdAt };
  }

  return null;
}

/**
 * Cleans system-injected wrapper prefixes from USER transcript entries so restored
 * chat bubbles show the human-readable prompt instead of internal system instructions.
 * Returns null for purely internal bootstrap/training prompts.
 */
export function cleanTranscriptUserContent(rawContent, { isPromptEngineer = false } = {}) {
  let text = String(rawContent || "").trim();
  if (!text) return null;

  // Skip internal bootstrap / system training / Drive-linking instructions
  if (/^(?:SYSTEM TRAINING|GOOGLE DRIVE LINKED FOR|YOU ARE THE HIDDEN SENIOR PROMPT ENGINEER)/i.test(text)) {
    return null;
  }

  // Unwrap Social Studio safe/director/analyzer wrappers to get the user's real request
  if (/^\[SOCIAL_STUDIO_/i.test(text)) {
    const marker = "\nUser request:";
    const idx = text.lastIndexOf(marker);
    if (idx !== -1) {
      text = text.slice(idx + marker.length).trim();
    } else {
      const peMarker = "\nRaw input to rewrite as a prompt:";
      const peIdx = text.lastIndexOf(peMarker);
      if (peIdx !== -1) {
        text = text.slice(peIdx + peMarker.length).trim();
      }
    }
  }

  // Unwrap Prompt Engineer target-tab wrapper
  if (isPromptEngineer && /TARGET_TAB=/i.test(text)) {
    const parts = text.split(/\n\n/);
    const lastPart = parts[parts.length - 1]?.trim();
    if (lastPart && !/STRICT RULE:|YOU ARE THE HIDDEN/i.test(lastPart)) {
      text = lastPart;
    }
  }

  return text || null;
}

/**
 * Reads an entire transcript.jsonl from byte 0 for clean history restoration.
 * Filters out internal bootstrap/training turns and cleans user wrappers.
 */
export function readCleanTranscriptHistory(brainDir, conversationId, { isPromptEngineer = false } = {}) {
  const transcriptPath = path.join(
    brainDir,
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  );
  if (!fs.existsSync(transcriptPath)) {
    return { size: 0, messages: [] };
  }

  const stat = fs.statSync(transcriptPath);
  const raw = fs.readFileSync(transcriptPath, "utf8");
  const messages = [];
  let skipNextAssistantAck = false;

  for (const line of raw.split(/\r?\n/)) {
    const parsed = parseTranscriptLine(line);
    if (!parsed) continue;

    if (parsed.role === "USER") {
      const cleaned = cleanTranscriptUserContent(parsed.content, { isPromptEngineer });
      if (!cleaned) {
        skipNextAssistantAck = true;
        continue;
      }
      skipNextAssistantAck = false;
      messages.push({
        sourceTurnId: parsed.sourceTurnId ? `replay-${parsed.sourceTurnId}` : null,
        role: "USER",
        content: cleaned,
        createdAt: parsed.createdAt,
      });
    } else if (parsed.role === "ASSISTANT") {
      if (skipNextAssistantAck) {
        // Skip the 1-line "memorized and ready" ack right after a SYSTEM TRAINING / DRIVE LINKED turn
        skipNextAssistantAck = false;
        if (/locked in|memorized|ready to go|drive is linked|prompt_engineer_ready/i.test(parsed.content) && parsed.content.length < 400) {
          continue;
        }
      }
      messages.push({
        sourceTurnId: parsed.sourceTurnId ? `replay-${parsed.sourceTurnId}` : null,
        role: "ASSISTANT",
        content: parsed.content,
        createdAt: parsed.createdAt,
      });
    }
  }

  return { size: stat.size, messages };
}

/**
 * Reads new complete lines appended after `fromOffset` in transcript.jsonl.
 */
export function readTranscriptDelta(brainDir, conversationId, fromOffset = 0) {
  const transcriptPath = path.join(
    brainDir,
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  );
  if (!fs.existsSync(transcriptPath)) {
    return { offset: fromOffset, messages: [] };
  }

  const stat = fs.statSync(transcriptPath);
  if (stat.size <= fromOffset) {
    return { offset: fromOffset, messages: [] };
  }

  const fd = fs.openSync(transcriptPath, "r");
  const length = stat.size - fromOffset;
  const buf = Buffer.alloc(length);
  fs.readSync(fd, buf, 0, length, fromOffset);
  fs.closeSync(fd);

  const text = buf.toString("utf8");
  const lastNewline = text.lastIndexOf("\n");
  if (lastNewline === -1) {
    return { offset: fromOffset, messages: [] };
  }

  const completeChunk = text.slice(0, lastNewline + 1);
  const newOffset = fromOffset + Buffer.byteLength(completeChunk, "utf8");
  const messages = [];

  for (const line of completeChunk.split(/\r?\n/)) {
    const parsed = parseTranscriptLine(line);
    if (parsed) messages.push(parsed);
  }

  return { offset: newOffset, messages };
}
