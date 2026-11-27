import { readTranscriptDelta } from "./transcript.js";

const activeTurns = new Set();

export function isDesktopApiAvailable() {
  return Boolean(
    process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN
  );
}

async function callConversationService(method, body) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const res = await fetch(
    `http://${addr}/product.v1.ConversationService/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrf,
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`ConversationService/${method} failed (${res.status}): ${txt}`);
  }
  return res.json();
}

function makeShortTitle(prompt) {
  const clean = String(prompt || "")
    .replace(/\[SOCIAL STUDIO[^\]]*\][\s\S]*?User message:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const snippet = clean.slice(0, 48) || "Prompt";
  return `Social Studio: ${snippet}${clean.length > 48 ? "..." : ""}`;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Option 2: Creates a real Antigravity Desktop App conversation in the same project
 * as `linkedConversationId` via the official ConversationService/CreateConversation API,
 * waits for it to finish, and streams the reply back to Social Studio.
 */
export async function runDesktopConversationTurn({
  brainDir,
  conversationId,
  prompt,
  requestId,
  onDone,
  onError,
  onCreated,
}) {
  if (activeTurns.has(conversationId)) {
    onError("Another turn is already running for this conversation on the PC.");
    return;
  }
  activeTurns.add(conversationId);

  try {
    // 1. Resolve the Desktop projectId of the linked conversation (e.g. "Short video")
    let projectId = process.env.ANTIGRAVITY_PROJECT_ID || "";
    try {
      const existing = await callConversationService("GetConversation", {
        conversationId,
      });
      if (existing?.metadata?.projectId) {
        projectId = existing.metadata.projectId;
      }
    } catch (err) {
      console.warn(
        `[desktop] Could not read projectId for ${conversationId}:`,
        err.message
      );
    }

    // 2. Create a new Desktop App conversation in that project with the user's prompt
    const createPayload = {
      title: makeShortTitle(prompt),
      tags: ["social-studio"],
      prompt: [{ text: prompt }],
    };
    if (projectId) {
      createPayload.projectId = projectId;
    }

    console.log(
      `[desktop] Creating Antigravity Desktop conversation in project ${projectId || "(default)"} for turn ${requestId}...`
    );
    const created = await callConversationService(
      "CreateConversation",
      createPayload
    );
    const newConvId = created?.conversation?.id;
    if (!newConvId) {
      throw new Error("CreateConversation did not return a conversation ID");
    }

    console.log(
      `[desktop] Created Desktop conversation ${newConvId} (linked=${conversationId})`
    );
    if (typeof onCreated === "function") {
      onCreated(newConvId);
    }

    // 3. Poll GetConversation until RUN_STATE_IDLE (up to 30 min for video renders)
    const maxWaitMs = 30 * 60 * 1000;
    const start = Date.now();
    let seenRunning = false;
    while (Date.now() - start < maxWaitMs) {
      await sleep(2000);
      const info = await callConversationService("GetConversation", {
        conversationId: newConvId,
      });
      const runState = info?.state?.runState || "";
      if (runState === "RUN_STATE_RUNNING") {
        seenRunning = true;
      }
      if (
        runState === "RUN_STATE_IDLE" &&
        (seenRunning || Date.now() - start >= 4000)
      ) {
        break;
      }
      if (runState === "RUN_STATE_CANCELLING") {
        break;
      }
    }

    // 4. Read the assistant's final reply from the new Desktop conversation's transcript.jsonl
    let finalReply = "";
    for (let attempt = 0; attempt < 5; attempt++) {
      const { messages } = readTranscriptDelta(brainDir, newConvId, 0);
      const assistantMsgs = messages.filter((m) => m.role === "ASSISTANT");
      if (assistantMsgs.length > 0) {
        finalReply = assistantMsgs[assistantMsgs.length - 1].content;
        break;
      }
      await sleep(1000);
    }

    console.log(
      `[desktop] Turn ${requestId} finished in Desktop conversation ${newConvId} (${finalReply.length} chars)`
    );
    onDone(
      finalReply ||
        `Sent to Antigravity Desktop App (conversation ${newConvId.slice(0, 8)}).`
    );
  } catch (err) {
    console.warn(`[desktop] Turn ${requestId} failed:`, err.message);
    onError(err.message);
  } finally {
    activeTurns.delete(conversationId);
  }
}
