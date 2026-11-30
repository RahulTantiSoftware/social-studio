import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import {
  discoverLocalConversations,
  readTranscriptDelta,
} from "./transcript.js";
import {
  getMappedCliSession,
  isTurnActive,
  provisionWorkspaceForUser,
  runAgyTurn,
} from "./agyRunner.js";
import {
  isDesktopApiAvailable,
  runDesktopConversationTurn,
} from "./desktopRunner.js";
import {
  resetReportedMedia,
  scanLinkedMedia,
  uploadMediaToR2,
} from "./mediaWatcher.js";
import { startTtsProxy } from "./ttsProxy.js";

const SERVER_WS_URL =
  process.env.SERVER_WS_URL || "ws://localhost:8080/ws/connector";
const CONNECTOR_TOKEN =
  process.env.CONNECTOR_TOKEN || "dev-pc-connector-token-change-in-prod";
const PC_NAME = process.env.PC_NAME || os.hostname() || "Main-PC";
const BRAIN_DIR =
  process.env.AGY_BRAIN_DIR ||
  path.join(os.homedir(), ".gemini", "antigravity", "brain");
const CLI_BRAIN_DIR =
  process.env.AGY_CLI_BRAIN_DIR ||
  path.join(os.homedir(), ".gemini", "antigravity-cli", "brain");

/** Map<agyConversationId, number (byte offset)> */
const linkedOffsets = new Map();
/** Map<cliConversationId, number (byte offset)> for 2-way PC CLI -> Web App sync */
const cliOffsets = new Map();

let ws = null;
let heartbeatTimer = null;
let syncTimer = null;
let reconnectDelayMs = 2000;
/** Outbound delivery buffer for critical events (chat.done, chat.error, media.uploaded, transcript.delta) while reconnecting */
const pendingOutbound = [];
const MAX_PENDING_OUTBOUND = 200;

function sendJson(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  return false;
}

function sendReliable(obj) {
  if (sendJson(obj)) return true;
  if (pendingOutbound.length >= MAX_PENDING_OUTBOUND) {
    pendingOutbound.shift();
  }
  pendingOutbound.push(obj);
  console.log(`[connector] Buffered ${obj.type} while reconnecting (queue=${pendingOutbound.length})`);
  return false;
}

function flushPendingOutbound() {
  if (pendingOutbound.length === 0) return;
  console.log(`[connector] Flushing ${pendingOutbound.length} buffered outbound event(s)...`);
  while (pendingOutbound.length > 0 && ws && ws.readyState === WebSocket.OPEN) {
    const next = pendingOutbound.shift();
    if (next) sendJson(next);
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

    // Also sync 2-way from the mapped PC `agy` CLI transcript (skip while web turn is running to avoid duplicates)
    try {
      const cliSession = getMappedCliSession(convId);
      const cliId = cliSession?.cliConversationId;
      if (cliId && !isTurnActive(convId)) {
        const cliTranscriptPath = path.join(
          CLI_BRAIN_DIR,
          cliId,
          ".system_generated",
          "logs",
          "transcript.jsonl"
        );
        if (fs.existsSync(cliTranscriptPath)) {
          if (!cliOffsets.has(cliId)) {
            // Start tailing from current EOF on connector startup so old training turns aren't replayed
            cliOffsets.set(cliId, fs.statSync(cliTranscriptPath).size);
          } else {
            const curCliOffset = cliOffsets.get(cliId);
            const { offset: nextCliOffset, messages: cliMsgs } =
              readTranscriptDelta(CLI_BRAIN_DIR, cliId, curCliOffset);
            if (nextCliOffset > curCliOffset) {
              cliOffsets.set(cliId, nextCliOffset);
              const filtered = cliMsgs
                .filter(
                  (m) =>
                    !(
                      m.role === "USER" &&
                      /SYSTEM TRAINING|\[SOCIAL STUDIO/i.test(m.content)
                    )
                )
                .map((m) => ({
                  ...m,
                  sourceTurnId: m.sourceTurnId ? `cli-${m.sourceTurnId}` : null,
                }));
              if (filtered.length > 0) {
                console.log(
                  `[sync-cli] Sending ${filtered.length} PC CLI message(s) from ${cliId} -> ${convId}`
                );
                sendJson({
                  type: "transcript.delta",
                  conversationId: convId,
                  offset: linkedOffsets.get(convId) || 0,
                  messages: filtered,
                });
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn(`[sync-cli] Error reading CLI transcript:`, err.message);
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
    // Reconcile all latest videos with server after any disconnect/restart
    resetReportedMedia();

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

    flushPendingOutbound();

    heartbeatTimer = setInterval(() => {
      sendJson({ type: "heartbeat" });
    }, 15000);

    // Poll linked transcripts & videos every 3s (reliable across Windows NTFS)
    syncTimer = setInterval(() => {
      syncAllLinkedTranscripts();
      scanLinkedMedia(
        BRAIN_DIR,
        linkedOffsets.keys(),
        sendJson,
        CLI_BRAIN_DIR,
        getMappedCliSession
      ).catch(() => {});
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
      // Unstick ONLY conversations that are truly idle on this worker — NEVER kill/reset an actively running turn!
      for (const id of linkedOffsets.keys()) {
        if (isTurnActive(id)) {
          sendJson({
            type: "chat.status",
            requestId: `resume-${Date.now()}`,
            conversationId: id,
            status: "Still working on your video...",
          });
        } else {
          sendJson({
            type: "chat.done",
            requestId: `reset-${Date.now()}`,
            conversationId: id,
            finalText: "",
          });
        }
      }
      syncAllLinkedTranscripts();
      scanLinkedMedia(
        BRAIN_DIR,
        linkedOffsets.keys(),
        sendJson,
        CLI_BRAIN_DIR,
        getMappedCliSession
      ).catch(() => {});
    }

    if (msg.type === "media.upload_url") {
      uploadMediaToR2(msg, sendReliable);
    }

    if (msg.type === "workspace.provision") {
      provisionWorkspaceForUser({
        conversationId: msg.conversationId,
        folderName: msg.folderName,
        channelName: msg.channelName,
        username: msg.username,
        contentNiche: msg.contentNiche,
      });
    }

    if (msg.type === "chat.send" && msg.conversationId && msg.prompt) {
      const {
        requestId,
        conversationId,
        prompt,
        attachments = [],
        executionMode = "LOCAL",
        model = "",
        priority = "NORMAL",
      } = msg;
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
          attachments,
          executionMode,
          model: model || null,
          priority,
          requestId,
          onStatus: (status) => {
            sendJson({
              type: "chat.status",
              requestId,
              conversationId,
              status,
            });
          },
          onPromptEngineered: ({ engConversationId, targetTab, rawUserText, upgradedPrompt }) => {
            const ts = new Date().toISOString();
            sendReliable({
              type: "transcript.delta",
              conversationId: engConversationId,
              offset: linkedOffsets.get(engConversationId) || 0,
              messages: [
                {
                  role: "USER",
                  content: `[Auto-Rewrite for ${targetTab}]\n${rawUserText}`,
                  sourceTurnId: `pe-in-${requestId}`,
                  createdAt: ts,
                },
                {
                  role: "ASSISTANT",
                  content: upgradedPrompt,
                  sourceTurnId: `pe-out-${requestId}`,
                  createdAt: ts,
                },
              ],
            });
          },
          onChunk: (delta) => {
            sendJson({
              type: "chat.chunk",
              requestId,
              conversationId,
              delta,
            });
          },
          onDone: (finalText) => {
            // Advance CLI offset past this web-originated turn so CLI tailer doesn't duplicate it
            const cliSession = getMappedCliSession(conversationId);
            if (cliSession?.cliConversationId) {
              const p = path.join(
                CLI_BRAIN_DIR,
                cliSession.cliConversationId,
                ".system_generated",
                "logs",
                "transcript.jsonl"
              );
              if (fs.existsSync(p)) {
                cliOffsets.set(cliSession.cliConversationId, fs.statSync(p).size);
              }
            }
            sendReliable({
              type: "chat.done",
              requestId,
              conversationId,
              finalText,
            });
            setTimeout(() => {
              syncAllLinkedTranscripts();
              scanLinkedMedia(
                BRAIN_DIR,
                linkedOffsets.keys(),
                sendJson,
                CLI_BRAIN_DIR,
                getMappedCliSession
              ).catch(() => {});
            }, 1000);
          },
          onError: (error) => {
            sendReliable({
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

if (process.env.ENABLE_TTS_PROXY !== "false") {
  startTtsProxy({
    port: Number.parseInt(process.env.TTS_PROXY_PORT || "4545", 10) || 4545,
  });
}

connect();
