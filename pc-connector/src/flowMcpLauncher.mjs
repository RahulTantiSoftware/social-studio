#!/usr/bin/env node
/**
 * Per-Turn Gated MCP Launcher for Google Flow (`flow-browser`).
 *
 * Security Invariant:
 * - Registered once in ~/.gemini/config/mcp_config.json for `agy`.
 * - Reads `SOCIAL_STUDIO_FLOW_CDP_URL` from the spawned `agy` child environment.
 * - On Motion Studio (`VIDEO`), `ANALYZE`, `FLOW_ANALYZE`, `PROMPT_ENGINEER`, `FLOW_PROMPT`,
 *   or ANY locked user (`flowStudioEnabled = false`), `SOCIAL_STUDIO_FLOW_CDP_URL` is UNSET:
 *   this script serves an instant 0-tool MCP stub (<5ms, zero Chrome connection, zero leak!).
 * - ONLY on an Admin-enabled `FLOW_VIDEO` turn with verified credits does `agyRunner.js`
 *   open an ephemeral CDP Firewall port and inject `SOCIAL_STUDIO_FLOW_CDP_URL=http://127.0.0.1:<port>`:
 *   then this script execs Google's official `chrome-devtools-mcp` pointed strictly at that firewall.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";

const cdpUrl = String(process.env.SOCIAL_STUDIO_FLOW_CDP_URL || "").trim();

function runLockedStubMcp() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (obj) => {
    process.stdout.write(JSON.stringify(obj) + "\n");
  };

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg.id === undefined || msg.id === null) {
      // Notification (e.g. notifications/initialized) — no reply required
      return;
    }
    const method = String(msg.method || "");
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: msg.params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "social-studio-flow-locked", version: "1.0.0" },
        },
      });
    } else if (method === "tools/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { tools: [] } });
    } else if (method === "resources/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { resources: [] } });
    } else if (method === "prompts/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { prompts: [] } });
    } else if (method === "ping") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (method === "tools/call") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32001,
          message: "Google Flow Browser MCP is locked for this conversation.",
        },
      });
    } else {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  });

  rl.on("close", () => process.exit(0));
}

function findCachedChromeDevToolsMcpBin() {
  // 1. Explicit global/pre-installed path (baked into Docker image)
  const candidates = [
    process.env.CHROME_DEVTOOLS_MCP_BIN || "",
    "/usr/local/bin/chrome-devtools-mcp",
    "/opt/flow-mcp/node_modules/.bin/chrome-devtools-mcp",
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }

  // 2. Cached npx install under ~/.npm/_npx/*/node_modules/.bin/chrome-devtools-mcp
  const npxRoot = path.join(os.homedir(), ".npm", "_npx");
  try {
    if (fs.existsSync(npxRoot)) {
      for (const entry of fs.readdirSync(npxRoot)) {
        const bin = path.join(npxRoot, entry, "node_modules", ".bin", "chrome-devtools-mcp");
        if (fs.existsSync(bin)) return bin;
      }
    }
  } catch {}
  return null;
}

if (!cdpUrl || !/^http:\/\/127\.0\.0\.1:\d+$/i.test(cdpUrl)) {
  runLockedStubMcp();
} else {
  const mcpArgs = [
    `--browserUrl=${cdpUrl}`,
    "--no-usage-statistics",
    "--no-performance-crux",
    "--no-source-maps",
    "--no-category-performance",
    "--no-category-emulation",
    "--no-category-memory",
  ];
  const cachedBin = findCachedChromeDevToolsMcpBin();
  const cmd = cachedBin || (process.platform === "win32" ? "npx.cmd" : "npx");
  const args = cachedBin ? mcpArgs : ["-y", "chrome-devtools-mcp@latest", ...mcpArgs];

  const child = spawn(cmd, args, {
    stdio: "inherit",
    env: process.env,
    shell: false,
  });

  child.on("error", (err) => {
    console.error(`[flow-mcp-launcher] Failed to launch chrome-devtools-mcp: ${err.message}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}
