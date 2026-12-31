import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import WebSocket from "ws";
import {
  cleanTranscriptUserContent,
  discoverLocalConversations,
  readCleanTranscriptHistory,
  readTranscriptDelta,
} from "./transcript.js";
import {
  getMappedCliSession,
  isTrainingActive,
  isTurnActive,
  provisionFlowStudioForUser,
  provisionWorkspaceForUser,
  runAgyTurn,
  stopAgyTurn,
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
import {
  fetchElevenLabsQuota,
  fetchElevenLabsVoices,
  setRuntimeElevenLabsApiKey,
  startTtsProxy,
} from "./ttsProxy.js";
import { startFlowProxy } from "./flowProxy.js";
import {
  resetReportedFlowProgress,
  scanLinkedFlowProgress,
} from "./flowProgressWatcher.js";
import { scanLinkedFlowDriveSync } from "./flowDriveSync.js";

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
/** Tracks conversations already auto-backfilled in this session to avoid redundant scans */
const autoReplayedThisSession = new Set();

/**
 * Studio-isolated busy check:
 * - Google Flow chats (`flow-*`) check ONLY Flow turns + initial training.
 * - Motion Studio chats check ONLY Motion turns + initial training.
 * Prevents Motion Studio and Google Flow Studio from blocking each other's Drive uploads.
 */
function isChannelBusy(convId) {
  if (!convId) return false;
  const raw = String(convId);
  const isFlow = raw.startsWith("flow-");
  let root = raw;
  for (const pfx of ["flow-video-", "flow-prompt-", "flow-analyze-", "prompt-eng-", "analyze-"]) {
    if (root.startsWith(pfx)) {
      root = root.slice(pfx.length);
      break;
    }
  }
  if (isFlow) {
    return (
      isTurnActive(`flow-video-${root}`) ||
      isTurnActive(`flow-prompt-${root}`) ||
      isTurnActive(`flow-analyze-${root}`) ||
      isTrainingActive(`flow-video-${root}`) ||
      isTrainingActive(`flow-prompt-${root}`) ||
      isTrainingActive(`flow-analyze-${root}`) ||
      isTrainingActive(root)
    );
  }
  return (
    isTurnActive(root) ||
    isTurnActive(`prompt-eng-${root}`) ||
    isTurnActive(`analyze-${root}`) ||
    isTrainingActive(root)
  );
}

function replayConversationTranscript(convId) {
  if (!convId) return 0;
  const isPromptEngineer =
    String(convId).startsWith("prompt-eng-") || String(convId).startsWith("flow-prompt-");
  // Prompt Engineer CLI transcript stores internal TARGET_TAB/ROUTE rewrites; never dump those raw into user-facing Prompt Hub chat
  if (isPromptEngineer) {
    return 0;
  }
  const cliSession = getMappedCliSession(convId);
  const cliId = cliSession?.cliConversationId || convId;

  // Prefer CLI_BRAIN_DIR (Docker/CLI sessions), fall back to BRAIN_DIR (Desktop app sessions)
  let sourceDir = CLI_BRAIN_DIR;
  let sourceId = cliId;
  let { size, messages } = readCleanTranscriptHistory(CLI_BRAIN_DIR, cliId, { isPromptEngineer });
  if (messages.length === 0) {
    const desktop = readCleanTranscriptHistory(BRAIN_DIR, convId, { isPromptEngineer });
    if (desktop.messages.length > 0) {
      sourceDir = BRAIN_DIR;
      sourceId = convId;
      size = desktop.size;
      messages = desktop.messages;
    }
  }

  if (messages.length === 0) {
    console.log(`[replay] No saved transcript messages found for ${convId} (cli=${cliId})`);
    return 0;
  }

  console.log(
    `[replay] Restoring ${messages.length} saved message(s) for ${convId} from ${path.basename(sourceDir)}/${sourceId} (${size} bytes)...`
  );

  // Send in clean chunks of 25 messages so each WebSocket frame stays well under limits
  const BATCH_SIZE = 25;
  for (let i = 0; i < messages.length; i += BATCH_SIZE) {
    const batch = messages.slice(i, i + BATCH_SIZE);
    const isLast = i + BATCH_SIZE >= messages.length;
    sendReliable({
      type: "transcript.delta",
      conversationId: convId,
      offset: isLast ? size : 0,
      messages: batch,
    });
  }

  if (sourceDir === CLI_BRAIN_DIR) {
    cliOffsets.set(sourceId, size);
  } else {
    linkedOffsets.set(convId, size);
  }
  return messages.length;
}

function discoverAllAvailableConversations() {
  const byId = new Map();
  // First add mapped main VIDEO sessions with clean folder names so Admin can spot them instantly
  for (const dir of [BRAIN_DIR, CLI_BRAIN_DIR]) {
    for (const c of discoverLocalConversations(dir)) {
      if (!byId.has(c.id)) {
        const mapped = getMappedCliSession(c.id);
        const labelPrefix = mapped?.cwd ? `[${path.basename(mapped.cwd)}] ` : "";
        byId.set(c.id, {
          ...c,
          title: `${labelPrefix}${c.title}`.slice(0, 72),
        });
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

let ws = null;
let heartbeatTimer = null;
let syncTimer = null;
let quotaTimer = null;
let pendingQuotaDebounce = null;
let lastQuotaFetchAt = 0;
let quotaFetchInFlight = false;
let lastVoicesFetchAt = 0;
let voicesFetchInFlight = false;
let reconnectDelayMs = 2000;
/** Outbound delivery buffer for critical events (chat.done, chat.error, media.uploaded, transcript.delta) while reconnecting */
const pendingOutbound = [];
const MAX_PENDING_OUTBOUND = 200;

async function pushElevenLabsQuota(force = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (quotaFetchInFlight) return;
  const now = Date.now();
  if (!force && now - lastQuotaFetchAt < 4000) return;

  quotaFetchInFlight = true;
  try {
    const q = await fetchElevenLabsQuota();
    lastQuotaFetchAt = Date.now();
    sendJson({
      type: "tts.quota",
      ...q,
    });
    if (q.connected) {
      console.log(
        `[connector] ElevenLabs quota synced: ${q.usedCredits.toLocaleString()} / ${q.limitCredits.toLocaleString()} used (${q.remainingCredits.toLocaleString()} remaining, tier=${q.tier || "unknown"})`
      );
    } else if (q.error) {
      console.warn(`[connector] ElevenLabs quota sync notice: ${q.error}`);
    }
  } catch (err) {
    console.warn(`[connector] Failed to push ElevenLabs quota: ${err.message}`);
  } finally {
    quotaFetchInFlight = false;
  }
}

async function pushElevenLabsVoices(force = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (voicesFetchInFlight) return;
  const now = Date.now();
  if (!force && now - lastVoicesFetchAt < 5000) return;

  voicesFetchInFlight = true;
  try {
    const res = await fetchElevenLabsVoices();
    lastVoicesFetchAt = Date.now();
    sendJson({
      type: "tts.voices",
      ok: Boolean(res.ok),
      voices: res.voices || [],
      fetchedAt: res.fetchedAt,
      error: res.error || "",
    });
    if (res.ok) {
      console.log(`[connector] ElevenLabs voices synced: ${(res.voices || []).length} voice(s)`);
    } else if (res.error) {
      console.warn(`[connector] ElevenLabs voices sync notice: ${res.error}`);
    }
  } catch (err) {
    console.warn(`[connector] Failed to push ElevenLabs voices: ${err.message}`);
  } finally {
    voicesFetchInFlight = false;
  }
}

function scheduleQuotaRefreshAfterTts() {
  if (pendingQuotaDebounce) clearTimeout(pendingQuotaDebounce);
  pendingQuotaDebounce = setTimeout(() => {
    pendingQuotaDebounce = null;
    pushElevenLabsQuota(false).catch(() => {});
  }, 5000);
}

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

    // Also sync 2-way from the mapped PC `agy` CLI transcript (skip while web turn is running to avoid duplicates,
    // and NEVER dump internal Prompt Engineer CLI rewrites into user-facing prompt-eng-* / flow-prompt-* hub chats!)
    try {
      if (String(convId).startsWith("prompt-eng-") || String(convId).startsWith("flow-prompt-")) {
        const peCli = getMappedCliSession(convId)?.cliConversationId;
        if (peCli) {
          const pePath = path.join(CLI_BRAIN_DIR, peCli, ".system_generated", "logs", "transcript.jsonl");
          if (fs.existsSync(pePath)) {
            cliOffsets.set(peCli, fs.statSync(pePath).size);
          }
        }
        continue;
      }
      const cliSession = getMappedCliSession(convId);
      const cliId = cliSession?.cliConversationId;
      if (cliId && !isTurnActive(convId) && !isTrainingActive(convId)) {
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
              const isPe = String(convId).startsWith("prompt-eng-");
              const filtered = [];
              let skipNextAssistantAck = false;
              for (const m of cliMsgs) {
                if (m.role === "USER") {
                  const cleaned = cleanTranscriptUserContent(m.content, { isPromptEngineer: isPe });
                  if (!cleaned) {
                    skipNextAssistantAck = true;
                    continue;
                  }
                  skipNextAssistantAck = false;
                  filtered.push({
                    ...m,
                    content: cleaned,
                    sourceTurnId: m.sourceTurnId ? `cli-${m.sourceTurnId}` : null,
                  });
                } else {
                  if (skipNextAssistantAck) {
                    skipNextAssistantAck = false;
                    if (
                      /locked in|memorized|ready to go|drive is linked|prompt_engineer_ready/i.test(m.content || "") &&
                      String(m.content || "").length < 400
                    ) {
                      continue;
                    }
                  }
                  filtered.push({
                    ...m,
                    sourceTurnId: m.sourceTurnId ? `cli-${m.sourceTurnId}` : null,
                  });
                }
              }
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

function getServerHttpBase() {
  return SERVER_WS_URL
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://")
    .replace(/\/ws\/connector\/?$/i, "")
    .replace(/\/+$/, "");
}

const flowProgressPushInFlight = new Set();
const lastFlowProgressPushAt = new Map();

function sendFlowProgressPayload(payload) {
  if (!payload || payload.type !== "flow.progress") return sendJson(payload);
  const scope = payload.studioScope || (String(payload.conversationId || "").startsWith("flow-") ? "FLOW" : "MOTION");
  const baseKey = `${scope}:${String(payload.baseConversationId || payload.conversationId || "default")}`;
  const reqTag = payload.requestId ? `:${payload.requestId}` : payload.projectRelDir ? `:${payload.projectRelDir}` : "";
  const key = `${baseKey}${reqTag}`;
  if (flowProgressPushInFlight.has(key)) return true;
  flowProgressPushInFlight.add(key);
  const url = `${getServerHttpBase()}/api/connector/flow-progress`;
  const body = JSON.stringify(payload);
  fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Connector-Token": CONNECTOR_TOKEN,
    },
    body,
    signal: AbortSignal.timeout(15_000),
  })
    .then((res) => {
      if (res.ok) {
        if (!reqTag) lastFlowProgressPushAt.set(baseKey, Date.now());
        const p = payload.progress || {};
        console.log(
          `[studio-progress] Synced [${scope}] ${p.storySlug || key} (${(p.characters || []).length} chars, ${(p.environments || []).length} envs, ${(p.qaSheets || []).length} QA, ${p.startFramesDone || 0} frames, ${(p.availableVideos || []).length} videos, ${Math.round(Buffer.byteLength(body, "utf8") / 1024)} KB)`
        );
      } else {
        console.warn(`[flow-progress] HTTP push returned ${res.status} — falling back to WS`);
        sendJson(payload);
      }
    })
    .catch((err) => {
      console.warn(`[flow-progress] HTTP push error (${err?.message || "err"}) — falling back to WS`);
      sendJson(payload);
    })
    .finally(() => {
      flowProgressPushInFlight.delete(key);
    });
  return true;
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
    // Reconcile all latest videos & Flow progress manifests with server after any disconnect/restart
    resetReportedMedia();
    resetReportedFlowProgress();

    const allConversations = discoverAllAvailableConversations();
    const recentConversations = allConversations.slice(0, 100);
    console.log(
      `[connector] Discovered ${allConversations.length} local Antigravity conversation(s) (sending latest ${recentConversations.length})`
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

    // Non-overlapping sync loop: keeps Node's event loop responsive for flowProxy/ttsProxy/WS
    // on WSL2 9p mounts (fast local transcript sync every 3s; Flow progress every 8s; full media scan every 20s; organized Drive asset sync every 30s).
    let lastFlowScanAt = 0;
    let lastMediaScanAt = 0;
    let lastFlowDriveSyncAt = 0;
    let syncLoopStopped = false;
    const runSyncTick = async () => {
      if (syncLoopStopped || !ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        syncAllLinkedTranscripts();
      } catch (err) {
        console.warn("[sync] Transcript tick error:", err?.message || err);
      }
      const now = Date.now();
      if (now - lastFlowScanAt >= 8000) {
        lastFlowScanAt = now;
        try {
          scanLinkedFlowProgress(
            linkedOffsets.keys(),
            getMappedCliSession,
            isChannelBusy,
            sendFlowProgressPayload
          );
        } catch (err) {
          console.warn("[flow-progress] Scan error:", err?.message || err);
        }
      }
      if (now - lastMediaScanAt >= 20000) {
        lastMediaScanAt = now;
        await new Promise((r) => setImmediate(r));
        try {
          await scanLinkedMedia(
            BRAIN_DIR,
            linkedOffsets.keys(),
            sendJson,
            CLI_BRAIN_DIR,
            getMappedCliSession,
            isChannelBusy
          );
        } catch {
          // ignore
        }
      }
      if (now - lastFlowDriveSyncAt >= 30000) {
        lastFlowDriveSyncAt = now;
        // Fire-and-forget async background upload (internally single-flight guarded per channel)
        scanLinkedFlowDriveSync({
          linkedConvIds: linkedOffsets.keys(),
          getMappedCliSession,
          serverHttpBase: getServerHttpBase(),
          connectorToken: CONNECTOR_TOKEN,
          force: false,
        }).catch(() => {});
      }
      if (!syncLoopStopped && ws && ws.readyState === WebSocket.OPEN) {
        syncTimer = setTimeout(runSyncTick, 3000);
      }
    };
    syncTimer = setTimeout(runSyncTick, 3000);
    ws.once("close", () => {
      syncLoopStopped = true;
    });

    // Push live ElevenLabs remaining quota + voice catalog immediately on connect + refresh quota every 5 min
    pushElevenLabsQuota(true).catch(() => {});
    pushElevenLabsVoices(true).catch(() => {});
    quotaTimer = setInterval(() => {
      pushElevenLabsQuota(false).catch(() => {});
    }, 5 * 60 * 1000);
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
      const emptyIdsToBackfill = [];
      for (const item of msg.linkedConversations) {
        const id = item.agyConversationId;
        nextIds.add(id);
        if (!linkedOffsets.has(id)) {
          linkedOffsets.set(id, Number(item.lastSyncedOffset || 0));
        }
        // If this linked chat has 0 messages on server (e.g. newly re-linked/restored), auto-replay saved history!
        if (
          typeof item.messageCount === "number" &&
          item.messageCount === 0 &&
          !autoReplayedThisSession.has(id)
        ) {
          emptyIdsToBackfill.push(id);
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
      for (const emptyId of emptyIdsToBackfill) {
        autoReplayedThisSession.add(emptyId);
        replayConversationTranscript(emptyId);
      }
      syncAllLinkedTranscripts();
      // Yield off the WS message handler before running 9p workspace scans so heartbeats & proxies stay instant
      setImmediate(() => {
        try {
          resetReportedFlowProgress();
          scanLinkedFlowProgress(linkedOffsets.keys(), getMappedCliSession, isChannelBusy, sendFlowProgressPayload);
        } catch (err) {
          console.warn("[flow-progress] Initial sync error:", err?.message || err);
        }
        setTimeout(() => {
          scanLinkedMedia(
            BRAIN_DIR,
            linkedOffsets.keys(),
            sendJson,
            CLI_BRAIN_DIR,
            getMappedCliSession,
            isChannelBusy
          ).catch(() => {});
        }, 250);
        setTimeout(() => {
          scanLinkedFlowDriveSync({
            linkedConvIds: linkedOffsets.keys(),
            getMappedCliSession,
            serverHttpBase: getServerHttpBase(),
            connectorToken: CONNECTOR_TOKEN,
            force: false,
          }).catch(() => {});
        }, 1500);
      });
    }

    if (msg.type === "flow.drive_sync") {
      console.log(`[flow-drive] Manual Drive sync requested for ${msg.conversationId || "all"}`);
      setImmediate(() => {
        scanLinkedFlowDriveSync({
          linkedConvIds: linkedOffsets.keys(),
          getMappedCliSession,
          serverHttpBase: getServerHttpBase(),
          connectorToken: CONNECTOR_TOKEN,
          onlyConversationId: msg.conversationId || null,
          force: Boolean(msg.force),
        }).catch(() => {});
      });
    }

    if (msg.type === "flow.progress.request") {
      const rawReq = msg.conversationId ? String(msg.conversationId).trim() : "";
      const reqScope = rawReq ? (rawReq.startsWith("flow-") ? "FLOW" : "MOTION") : null;
      const targetBaseId = rawReq
        ? rawReq.replace(/^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/, "")
        : null;
      const requestedProjectRelDir = msg.projectRelDir ? String(msg.projectRelDir).trim() : "";
      const requestId = msg.requestId ? String(msg.requestId).trim() : "";
      const throttleKey = targetBaseId ? `${reqScope || "FLOW"}:${targetBaseId}` : null;
      const lastPush = throttleKey ? lastFlowProgressPushAt.get(throttleKey) || 0 : 0;
      if (requestedProjectRelDir || requestId || !throttleKey || Date.now() - lastPush >= 2000) {
        setImmediate(() => {
          try {
            if (!requestedProjectRelDir) {
              resetReportedFlowProgress(targetBaseId, reqScope);
            }
            scanLinkedFlowProgress(
              linkedOffsets.keys(),
              getMappedCliSession,
              isChannelBusy,
              sendFlowProgressPayload,
              {
                onlyConversationId: rawReq || null,
                projectRelDir: requestedProjectRelDir || null,
                requestId: requestId || null,
                forceRefresh: Boolean(requestedProjectRelDir || requestId),
              }
            );
          } catch (err) {
            console.warn("[flow-progress] On-demand sync error:", err?.message || err);
          }
        });
      }
    }

    if (msg.type === "transcript.replay" && msg.conversationId) {
      replayConversationTranscript(msg.conversationId);
    }

    if (msg.type === "media.rescan") {
      console.log("[media] Server requested immediate media rescan (e.g. new Google Drive connected)");
      resetReportedMedia();
      setImmediate(() => {
        scanLinkedMedia(
          BRAIN_DIR,
          linkedOffsets.keys(),
          sendJson,
          CLI_BRAIN_DIR,
          getMappedCliSession,
          isChannelBusy
        ).catch(() => {});
        try {
          resetReportedFlowProgress();
          scanLinkedFlowProgress(linkedOffsets.keys(), getMappedCliSession, isChannelBusy, sendFlowProgressPayload);
        } catch (err) {
          console.warn("[flow-progress] Rescan sync error:", err?.message || err);
        }
        scanLinkedFlowDriveSync({
          linkedConvIds: linkedOffsets.keys(),
          getMappedCliSession,
          serverHttpBase: getServerHttpBase(),
          connectorToken: CONNECTOR_TOKEN,
          force: true,
        }).catch(() => {});
      });
    }

    if (msg.type === "tts.quota_request") {
      pushElevenLabsQuota(true).catch(() => {});
    }

    if (msg.type === "tts.voices_request") {
      pushElevenLabsVoices(true).catch(() => {});
    }

    if (msg.type === "tts.config_update") {
      if (msg.clearCustomApiKey) {
        setRuntimeElevenLabsApiKey(null, true);
      } else if (typeof msg.apiKey === "string" && msg.apiKey.trim()) {
        setRuntimeElevenLabsApiKey(msg.apiKey.trim(), false);
      }
      pushElevenLabsQuota(true).catch(() => {});
      pushElevenLabsVoices(true).catch(() => {});
    }

    if (msg.type === "flow.asset.read" && msg.requestId && msg.conversationId && msg.relPath) {
      const serverHttpBase = SERVER_WS_URL
        .replace(/^wss:\/\//i, "https://")
        .replace(/^ws:\/\//i, "http://")
        .replace(/\/ws\/connector\/?$/i, "")
        .replace(/\/+$/, "");

      const replyError = (errMsg) => {
        sendJson({
          type: "flow.asset.data",
          requestId: msg.requestId,
          ok: false,
          error: errMsg || "Workspace image unavailable",
        });
      };

      (async () => {
        try {
          const rawConv = String(msg.conversationId || "").trim();
          const isFlowReq = rawConv.startsWith("flow-");
          const baseId = rawConv.replace(/^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/, "");
          const session = isFlowReq
            ? getMappedCliSession(`flow-video-${baseId}`) ||
              getMappedCliSession(`flow-prompt-${baseId}`) ||
              getMappedCliSession(baseId) ||
              getMappedCliSession(rawConv)
            : getMappedCliSession(baseId) ||
              getMappedCliSession(`prompt-eng-${baseId}`) ||
              getMappedCliSession(`analyze-${baseId}`) ||
              getMappedCliSession(rawConv) ||
              getMappedCliSession(`flow-video-${baseId}`);
          const cwd = session?.cwd ? path.resolve(session.cwd) : "";
          const relClean = String(msg.relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
          if (!cwd || !relClean || relClean.includes("..")) {
            replyError("Invalid asset path");
            return;
          }
          const absPath = path.resolve(cwd, relClean);
          const relCheck = path.relative(cwd, absPath);
          const ext = path.extname(absPath).toLowerCase();
          if (
            !relCheck ||
            relCheck.startsWith("..") ||
            path.isAbsolute(relCheck) ||
            ![".jpg", ".jpeg", ".png", ".webp"].includes(ext)
          ) {
            replyError("Blocked outside workspace or unsupported image format");
            return;
          }
          if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
            replyError("Image not found");
            return;
          }
          let buf = fs.readFileSync(absPath);
          let contentType =
            ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
          // Downscale huge (>4 MB) QA contact sheets cleanly so mobile preview stays fast
          if (buf.length > 4 * 1024 * 1024) {
            const tmpJpg = path.join(os.tmpdir(), `ss-flow-asset-${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`);
            try {
              execFileSync(
                "ffmpeg",
                ["-y", "-i", absPath, "-vf", "scale='min(1920,iw)':-2", "-q:v", "4", "-frames:v", "1", tmpJpg],
                { stdio: "ignore", timeout: 15_000 }
              );
              if (fs.existsSync(tmpJpg)) {
                buf = fs.readFileSync(tmpJpg);
                contentType = "image/jpeg";
              }
            } catch {
              // keep original
            } finally {
              try {
                if (fs.existsSync(tmpJpg)) fs.unlinkSync(tmpJpg);
              } catch {}
            }
          }
          // Deliver raw binary image over HTTPS (never sends large frames over the WebSocket!)
          const postRes = await fetch(
            `${serverHttpBase}/api/connector/flow-asset/${encodeURIComponent(msg.requestId)}`,
            {
              method: "POST",
              headers: {
                "X-Connector-Token": CONNECTOR_TOKEN,
                "Content-Type": contentType,
              },
              body: buf,
              signal: AbortSignal.timeout(15_000),
            }
          );
          if (!postRes.ok) {
            replyError(`Image upload callback HTTP ${postRes.status}`);
          }
        } catch (err) {
          replyError(err?.message || "Failed to read workspace image");
        }
      })();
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
        trainChats: msg.trainChats !== false,
        upgradeRules: Boolean(msg.upgradeRules),
        flowStudioEnabled: Boolean(msg.flowStudioEnabled),
        upgradeFlowRules: Boolean(msg.upgradeFlowRules),
        onTrainedSession: ({ cliConversationId }) => {
          // Advance CLI tailer past silent SYSTEM TRAINING turn so training acks never clutter user chat bubbles
          if (cliConversationId) {
            const p = path.join(
              CLI_BRAIN_DIR,
              cliConversationId,
              ".system_generated",
              "logs",
              "transcript.jsonl"
            );
            if (fs.existsSync(p)) {
              cliOffsets.set(cliConversationId, fs.statSync(p).size);
            }
          }
        },
        onTrainingProgress: ({ conversationId, completedChats, totalChats, chatType, ok, message }) => {
          sendReliable({
            type: "workspace.training_progress",
            conversationId,
            completedChats,
            totalChats,
            chatType,
            ok,
            message,
          });
        },
        onTrainingComplete: ({ conversationId, allTrained, trainedCount, totalChats, error }) => {
          sendReliable({
            type: "workspace.training_done",
            conversationId,
            allTrained,
            trainedCount,
            totalChats,
            error: error || "",
          });
        },
      });
    }

    if (msg.type === "workspace.provision_flow") {
      provisionFlowStudioForUser({
        conversationId: msg.conversationId,
        folderName: msg.folderName,
        channelName: msg.channelName,
        username: msg.username,
        contentNiche: msg.contentNiche,
        trainChats: msg.trainChats !== false,
        upgradeRules: Boolean(msg.upgradeRules),
        onTrainedSession: ({ cliConversationId }) => {
          // Advance CLI tailer past silent SYSTEM TRAINING turn so Flow training acks never clutter user chats
          if (cliConversationId) {
            const p = path.join(
              CLI_BRAIN_DIR,
              cliConversationId,
              ".system_generated",
              "logs",
              "transcript.jsonl"
            );
            if (fs.existsSync(p)) {
              cliOffsets.set(cliConversationId, fs.statSync(p).size);
            }
          }
        },
      });
    }

    if (msg.type === "chat.stop" && msg.conversationId) {
      // Stop across ALL sibling tabs in the same studio group (e.g. prompt-eng-<base>, <base>, analyze-<base>
      // OR flow-prompt-<base>, flow-video-<base>, flow-analyze-<base>) so clicking Stop from ANY tab kills the active turn!
      const cid = String(msg.conversationId).trim();
      const isFlowCid = /^flow-(?:prompt|analyze|video)-/.test(cid);
      const rawBase = cid.replace(/^(?:flow-prompt-|flow-analyze-|flow-video-|prompt-eng-|analyze-)/, "");
      const targets = new Set([cid]);
      if (rawBase) {
        if (isFlowCid) {
          targets.add(`flow-prompt-${rawBase}`);
          targets.add(`flow-video-${rawBase}`);
          targets.add(`flow-analyze-${rawBase}`);
        } else {
          targets.add(`prompt-eng-${rawBase}`);
          targets.add(rawBase);
          targets.add(`analyze-${rawBase}`);
        }
      }
      let anyStopped = false;
      let totalCleared = 0;
      for (const t of targets) {
        const res = stopAgyTurn(t);
        if (res.stopped) anyStopped = true;
        totalCleared += Number(res.clearedQueue || 0);
      }
      sendReliable({
        type: "chat.stopped",
        conversationId: msg.conversationId,
        requestId: msg.requestId || "",
        stopped: anyStopped,
        clearedQueue: totalCleared,
      });
      return;
    }

    if (msg.type === "chat.send" && msg.conversationId && msg.prompt) {
      const {
        requestId,
        conversationId,
        prompt,
        attachments = [],
        executionMode = "LOCAL",
        model = "",
        promptEngineerModel = "",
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
        videoModel = "gemini-helium-xhigh",
        analyzeConversationId = null,
        analyzeModel = "gemini-helium-high",
        analyzePromptPrefix = "",
        recentAssistantContext = "",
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
          promptEngineerModel: promptEngineerModel || null,
          priority,
          maxVideoMinutes: Number(maxVideoMinutes || 0),
          remainingCredits: Number(remainingCredits || 0),
          unlimitedCredits: Boolean(unlimitedCredits),
          elevenLabsConfig: elevenLabsConfig && typeof elevenLabsConfig === "object" ? elevenLabsConfig : null,
          flowMode: Boolean(flowMode),
          flowConfig: flowConfig && typeof flowConfig === "object" ? flowConfig : null,
          vidiqConfig: vidiqConfig && typeof vidiqConfig === "object" ? vidiqConfig : null,
          workspaceBaseId: workspaceBaseId || null,
          promptHubMode: Boolean(promptHubMode),
          autoRoute: Boolean(autoRoute),
          baseVideoConversationId: baseVideoConversationId || null,
          videoModel: videoModel || "gemini-helium-xhigh",
          analyzeConversationId: analyzeConversationId || null,
          analyzeModel: analyzeModel || "gemini-helium-high",
          analyzePromptPrefix: analyzePromptPrefix || "",
          recentAssistantContext: recentAssistantContext || "",
          requestId,
          onStatus: (status) => {
            sendJson({
              type: "chat.status",
              requestId,
              conversationId,
              status,
            });
          },
          onRoutedTurnStart: ({ targetConvId, routedTarget, upgradedBody }) => {
            if (!targetConvId || !upgradedBody) return;
            const ts = new Date().toISOString();
            sendReliable({
              type: "transcript.delta",
              conversationId: targetConvId,
              offset: linkedOffsets.get(targetConvId) || 0,
              messages: [
                {
                  role: "USER",
                  content: `[Routed from Prompt Engineer → ${routedTarget}]\n${upgradedBody}`,
                  sourceTurnId: `hub-in-${requestId}`,
                  createdAt: ts,
                },
              ],
            });
          },
          onRoutedTurnDone: ({ targetConvId, finalText, executedCliId }) => {
            if (executedCliId) {
              const ep = path.join(CLI_BRAIN_DIR, executedCliId, ".system_generated", "logs", "transcript.jsonl");
              if (fs.existsSync(ep)) {
                cliOffsets.set(executedCliId, fs.statSync(ep).size);
              }
            }
            if (!targetConvId || !finalText) return;
            const ts = new Date().toISOString();
            sendReliable({
              type: "transcript.delta",
              conversationId: targetConvId,
              offset: linkedOffsets.get(targetConvId) || 0,
              messages: [
                {
                  role: "ASSISTANT",
                  content: finalText,
                  sourceTurnId: `hub-out-${requestId}`,
                  createdAt: ts,
                },
              ],
            });
          },
          onPromptEngineered: ({ engConversationId, targetTab, rawUserText, upgradedPrompt }) => {
            // Only log legacy [Auto-Rewrite] when Admin talks directly inside Video/Analyze (never in Prompt Hub mode)
            if (promptHubMode) return;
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
          onDone: (finalText, meta = {}) => {
            // Advance CLI offset past this web-originated turn (including auto-routed Analyze sessions!)
            const cliSession = getMappedCliSession(conversationId);
            const cliIdsToAdvance = new Set(
              [cliSession?.cliConversationId, meta?.executedCliId].filter(Boolean)
            );
            for (const cid of cliIdsToAdvance) {
              const p = path.join(
                CLI_BRAIN_DIR,
                cid,
                ".system_generated",
                "logs",
                "transcript.jsonl"
              );
              if (fs.existsSync(p)) {
                cliOffsets.set(cid, fs.statSync(p).size);
              }
            }
            sendReliable({
              type: "chat.done",
              requestId,
              conversationId,
              finalText,
              creditBlockedZeroSpend: Boolean(meta?.creditBlockedZeroSpend),
            });
            // Wait 6s (> FILE_SETTLE_MS=5s) so newly exported final/*.mp4 files are settled and upload immediately!
            setTimeout(() => {
              syncAllLinkedTranscripts();
              try {
                scanLinkedFlowProgress(
                  linkedOffsets.keys(),
                  getMappedCliSession,
                  isChannelBusy,
                  sendFlowProgressPayload,
                  { onlyConversationId: conversationId }
                );
              } catch {}
              scanLinkedMedia(
                BRAIN_DIR,
                linkedOffsets.keys(),
                sendJson,
                CLI_BRAIN_DIR,
                getMappedCliSession,
                isChannelBusy
              ).catch(() => {});
              scanLinkedFlowDriveSync({
                linkedConvIds: linkedOffsets.keys(),
                getMappedCliSession,
                serverHttpBase: getServerHttpBase(),
                connectorToken: CONNECTOR_TOKEN,
                onlyConversationId: conversationId,
                force: false,
              }).catch(() => {});
            }, 6000);
          },
          onError: (error, meta = {}) => {
            sendReliable({
              type: "chat.error",
              requestId,
              conversationId,
              error,
              ttsCalls: Number(meta?.ttsCalls || 0),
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
  if (syncTimer) clearTimeout(syncTimer);
  if (quotaTimer) clearInterval(quotaTimer);
  if (pendingQuotaDebounce) clearTimeout(pendingQuotaDebounce);
  heartbeatTimer = null;
  syncTimer = null;
  quotaTimer = null;
  pendingQuotaDebounce = null;
}

if (!fs.existsSync(BRAIN_DIR)) {
  console.warn(`[connector] Warning: Brain directory not found yet: ${BRAIN_DIR}`);
}

if (process.env.ENABLE_TTS_PROXY !== "false") {
  const serverHttpUrl = SERVER_WS_URL
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://")
    .replace(/\/ws\/connector\/?$/i, "");
  startTtsProxy({
    port: Number.parseInt(process.env.TTS_PROXY_PORT || "4545", 10) || 4545,
    serverHttpUrl,
    connectorToken: CONNECTOR_TOKEN,
    onUsage: (usage) => {
      if (usage?.conversationId && usage.credits > 0) {
        sendReliable({
          type: "tts.usage",
          conversationId: usage.conversationId,
          requestId: usage.requestId || "",
          callId: usage.callId || "",
          credits: usage.credits,
          characters: usage.characters || usage.credits,
          audioSeconds: usage.audioSeconds || 0,
        });
        scheduleQuotaRefreshAfterTts();
      }
    },
  });
}

if (process.env.ENABLE_FLOW_PROXY !== "false") {
  startFlowProxy({
    port: Number.parseInt(process.env.FLOW_PROXY_PORT || "4546", 10) || 4546,
    cdpUpstreamUrl: process.env.FLOW_BROWSER_CDP_URL || "http://flow-browser:9222",
    onFlowSceneUsed: (ev) => {
      if (ev?.conversationId) {
        sendReliable({
          type: "flow.scene_used",
          conversationId: ev.conversationId,
          model: ev.model || "VEO_3_1_LITE",
          sceneIndex: ev.sceneIndex || 1,
          durationSec: ev.durationSec || 8,
          callId: ev.callId || "",
        });
      }
    },
  });
}

connect();
