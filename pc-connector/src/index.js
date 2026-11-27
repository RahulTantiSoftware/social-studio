import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import {
  discoverLocalConversations,
  readTranscriptDelta,
} from "./transcript.js";
import { runAgyTurn } from "./agyRunner.js";
import {
  isDesktopApiAvailable,
  runDesktopConversationTurn,
} from "./desktopRunner.js";
import { scanLinkedMedia, uploadMediaToR2 } from "./mediaWatcher.js";

const SERVER_WS_URL =
  process.env.SERVER_WS_URL || "ws://localhost:8080/ws/connector";
const CONNECTOR_TOKEN =
  process.env.CONNECTOR_TOKEN || "dev-pc-connector-token-change-in-prod";
const PC_NAME = process.env.PC_NAME || os.hostname() || "Main-PC";
const BRAIN_DIR =
  process.env.AGY_BRAIN_DIR ||
  path.join(os.homedir(), ".gemini", "antigravity", "brain");

/** Map<agyConversationId, number (byte offset)> */
const linkedOffsets = new Map();

let ws = null;
let heartbeatTimer = null;
let syncTimer = null;
let reconnectDelayMs = 2000;

function sendJson(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function syncAllLinkedTranscripts() {
  for (const [convId, offset] of linkedOffsets.entries()) {
    try {
      const { offset: newOffset, messages } = readTranscriptDelta(
        BRAIN_DIR,
        convId,
        offset
      );
      if (newOffset > offset) {
        linkedOffsets.set(convId, newOffset);
        if (messages.length > 0) {
          console.log(
            `[sync] Sending ${messages.length} message(s) for ${convId} (offset=${newOffset})`
          );
          sendJson({
            type: "transcript.delta",
            conversationId: convId,
            offset: newOffset,
            messages,
          });
        }
      }
    } catch (err) {
      console.warn(`[sync] Error reading ${convId}:`, err.message);
    }
  }
}

function connect() {
  const url = `${SERVER_WS_URL}?token=${encodeURIComponent(CONNECTOR_TOKEN)}`;
  console.log(`[connector] Connecting to ${SERVER_WS_URL} as ${PC_NAME}...`);
  ws = new WebSocket(url, {
    headers: { Authorization: `Bearer ${CONNECTOR_TOKEN}` },
  });

  ws.on("open", () => {
    console.log("[connector] Connected to Cloud Server!");
    reconnectDelayMs = 2000;

    const allConversations = discoverLocalConversations(BRAIN_DIR);
    const recentConversations = allConversations.slice(0, 100);
    console.log(
      `[connector] Discovered ${allConversations.length} local Antigravity conversation(s) in ${BRAIN_DIR} (sending latest ${recentConversations.length})`
    );

    sendJson({
      type: "connector.hello",
      pcName: PC_NAME,
      conversations: recentConversations,
    });

    heartbeatTimer = setInterval(() => {
      sendJson({ type: "heartbeat" });
    }, 15000);

    // Poll linked transcripts & videos every 3s (reliable across Windows NTFS)
    syncTimer = setInterval(() => {
      syncAllLinkedTranscripts();
      scanLinkedMedia(BRAIN_DIR, linkedOffsets.keys(), sendJson).catch(() => {});
    }, 3000);
  });

  ws.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString("utf8"));
    } catch {
      return;
    }

    if (msg.type === "sync.config" && Array.isArray(msg.linkedConversations)) {
      const nextIds = new Set();
      for (const item of msg.linkedConversations) {
        const id = item.agyConversationId;
        nextIds.add(id);
        if (!linkedOffsets.has(id)) {
          linkedOffsets.set(id, Number(item.lastSyncedOffset || 0));
        }
      }
      for (const existing of linkedOffsets.keys()) {
        if (!nextIds.has(existing)) linkedOffsets.delete(existing);
      }
      console.log(
        `[connector] Watching ${linkedOffsets.size} linked conversation(s)`
      );
      // Unstick any conversation left in RUNNING state from a previous connector restart
      for (const id of linkedOffsets.keys()) {
        sendJson({
          type: "chat.done",
          requestId: `reset-${Date.now()}`,
          conversationId: id,
          finalText: "",
        });
      }
      syncAllLinkedTranscripts();
      scanLinkedMedia(BRAIN_DIR, linkedOffsets.keys(), sendJson).catch(() => {});
    }

    if (msg.type === "media.upload_url") {
      uploadMediaToR2(msg, sendJson);
    }

    if (msg.type === "chat.send" && msg.conversationId && msg.prompt) {
      const { requestId, conversationId, prompt } = msg;
      // Default: always reuse the single persistent CLI conversation (never creates a new chat per prompt).
      // Set USE_DESKTOP_NEW_CHAT=true in .env only if you want a new Desktop App chat per prompt.
      const useDesktop =
        process.env.USE_DESKTOP_NEW_CHAT === "true" && isDesktopApiAvailable();
      if (useDesktop) {
        runDesktopConversationTurn({
          brainDir: BRAIN_DIR,
          conversationId,
          prompt,
          requestId,
          onDone: (finalText) => {
            sendJson({
              type: "chat.done",
              requestId,
              conversationId,
              finalText,
            });
            setTimeout(() => {
              syncAllLinkedTranscripts();
              scanLinkedMedia(BRAIN_DIR, linkedOffsets.keys(), sendJson).catch(() => {});
            }, 1000);
          },
          onError: (error) => {
            sendJson({
              type: "chat.error",
              requestId,
              conversationId,
              error,
            });
          },
        });
      } else {
        runAgyTurn({
          brainDir: BRAIN_DIR,
          conversationId,
          prompt,
          requestId,
          onChunk: (delta) => {
            sendJson({
              type: "chat.chunk",
              requestId,
              conversationId,
              delta,
            });
          },
          onDone: (finalText) => {
            sendJson({
              type: "chat.done",
              requestId,
              conversationId,
              finalText,
            });
            setTimeout(syncAllLinkedTranscripts, 1000);
          },
          onError: (error) => {
            sendJson({
              type: "chat.error",
              requestId,
              conversationId,
              error,
            });
          },
        });
      }
    }
  });

  ws.on("close", (code, reason) => {
    console.log(
      `[connector] Disconnected (code=${code}, reason=${reason.toString()}). Reconnecting in ${reconnectDelayMs / 1000}s...`
    );
    cleanupTimers();
    setTimeout(connect, reconnectDelayMs);
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, 30000);
  });

  ws.on("error", (err) => {
    console.warn(`[connector] WebSocket error: ${err.message}`);
  });
}

function cleanupTimers() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (syncTimer) clearInterval(syncTimer);
  heartbeatTimer = null;
  syncTimer = null;
}

if (!fs.existsSync(BRAIN_DIR)) {
  console.warn(`[connector] Warning: Brain directory not found yet: ${BRAIN_DIR}`);
}

connect();
