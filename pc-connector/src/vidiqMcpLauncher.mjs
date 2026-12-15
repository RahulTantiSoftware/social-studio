#!/usr/bin/env node
/**
 * Per-Turn Gated & Isolated MCP Stdio Bridge for vidIQ (`vidiq`).
 *
 * Security Invariant:
 * - Registered once in ~/.gemini/config/mcp_config.json inside `social-studio-worker`.
 * - Reads `SOCIAL_STUDIO_VIDIQ_API_KEY` from the spawned `agy` child environment.
 * - If `SOCIAL_STUDIO_VIDIQ_API_KEY` is UNSET (e.g. Prompt Engineer router, or a creator
 *   who has not linked a vidIQ key), serves a 0-tool stub (<5ms, zero network calls, zero cross-user leak).
 * - If set for the active conversation owner's turn (Motion OR Google Flow Analyze/Video),
 *   forwards JSON-RPC 2.0 MCP calls over Streamable HTTP to `https://mcp.vidiq.com/mcp`.
 */
import readline from "node:readline";
import path from "node:path";
import { pathToFileURL } from "node:url";

const API_KEY = String(process.env.SOCIAL_STUDIO_VIDIQ_API_KEY || "").trim();
const MCP_URL = String(process.env.SOCIAL_STUDIO_VIDIQ_MCP_URL || "https://mcp.vidiq.com/mcp").trim();

function sendJsonRpc(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function runUnlinkedStubMcp() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg.id === undefined || msg.id === null) return;
    const method = String(msg.method || "");
    if (method === "initialize") {
      sendJsonRpc({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: msg.params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "social-studio-vidiq-unlinked", version: "1.0.0" },
        },
      });
    } else if (method === "tools/list") {
      sendJsonRpc({ jsonrpc: "2.0", id: msg.id, result: { tools: [] } });
    } else if (method === "resources/list") {
      sendJsonRpc({ jsonrpc: "2.0", id: msg.id, result: { resources: [] } });
    } else if (method === "prompts/list") {
      sendJsonRpc({ jsonrpc: "2.0", id: msg.id, result: { prompts: [] } });
    } else if (method === "ping") {
      sendJsonRpc({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (method === "tools/call") {
      sendJsonRpc({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32001,
          message: "vidIQ is not linked for this channel. Link your vidIQ API key in the Social Studio UI first.",
        },
      });
    } else {
      sendJsonRpc({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  });
  rl.on("close", () => process.exit(0));
}

export function extractJsonRpcMessages(rawBody) {
  const trimmed = String(rawBody || "").trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("{")) {
    try {
      return [JSON.parse(trimmed)];
    } catch {
      return [];
    }
  }
  const messages = [];
  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      messages.push(JSON.parse(payload));
    } catch {
      // ignore non-JSON keepalives
    }
  }
  return messages;
}

function runRemoteVidiqBridge() {
  let mcpSessionId = null;
  let pendingRequests = 0;
  let inputClosed = false;

  const maybeExit = () => {
    if (inputClosed && pendingRequests <= 0) {
      process.exit(0);
    }
  };

  async function forwardRequest(msg) {
    const isNotification = msg.id === undefined || msg.id === null;
    try {
      const headers = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${API_KEY}`,
      };
      if (mcpSessionId) {
        headers["mcp-session-id"] = mcpSessionId;
      }
      const res = await fetch(MCP_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(msg),
        signal: AbortSignal.timeout(45000),
      });
      const returnedSid = res.headers.get("mcp-session-id");
      if (returnedSid) {
        mcpSessionId = returnedSid;
      }
      if (isNotification) return;

      const text = await res.text();
      if (!res.ok) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id: msg.id,
          error: {
            code: -32002,
            message: `vidIQ MCP HTTP ${res.status}: ${text.slice(0, 200) || res.statusText}`,
          },
        });
        return;
      }
      const rpcMsgs = extractJsonRpcMessages(text);
      if (rpcMsgs.length === 0) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id: msg.id,
          error: {
            code: -32003,
            message: "vidIQ MCP returned an empty or unreadable payload.",
          },
        });
        return;
      }
      for (const out of rpcMsgs) {
        if (out && typeof out === "object") {
          if (out.id === undefined || out.id === null) {
            out.id = msg.id;
          }
          sendJsonRpc(out);
        }
      }
    } catch (err) {
      if (isNotification) return;
      sendJsonRpc({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32004,
          message: `vidIQ MCP request failed: ${err?.message || String(err)}`,
        },
      });
    }
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    const isNotification = msg.id === undefined || msg.id === null;
    if (msg.method === "ping" && !isNotification) {
      sendJsonRpc({ jsonrpc: "2.0", id: msg.id, result: {} });
      return;
    }
    pendingRequests += 1;
    forwardRequest(msg).finally(() => {
      pendingRequests -= 1;
      maybeExit();
    });
  });

  rl.on("close", () => {
    inputClosed = true;
    maybeExit();
  });
}

// Only start stdio server when executed directly (allows unit-testing extractJsonRpcMessages cleanly)
const isDirectMain =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectMain) {
  if (!API_KEY) {
    runUnlinkedStubMcp();
  } else {
    runRemoteVidiqBridge();
  }
}
