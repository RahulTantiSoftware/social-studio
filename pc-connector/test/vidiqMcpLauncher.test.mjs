import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractJsonRpcMessages } from "../src/vidiqMcpLauncher.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const launcherPath = path.resolve(__dirname, "../src/vidiqMcpLauncher.mjs");

test("extractJsonRpcMessages parses SSE event-stream payloads and plain JSON", () => {
  const sse = [
    "event: message",
    'data: {"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"vidiq-mcp"}}}',
    "",
    "data: [DONE]",
  ].join("\n");
  const parsedSse = extractJsonRpcMessages(sse);
  assert.equal(parsedSse.length, 1);
  assert.equal(parsedSse[0].id, 1);
  assert.equal(parsedSse[0].result.serverInfo.name, "vidiq-mcp");

  const plain = '{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}';
  const parsedPlain = extractJsonRpcMessages(plain);
  assert.equal(parsedPlain.length, 1);
  assert.equal(parsedPlain[0].id, 2);
});

test("vidiqMcpLauncher serves 0-tool stub cleanly when SOCIAL_STUDIO_VIDIQ_API_KEY is unset", async () => {
  const cleanEnv = { ...process.env };
  delete cleanEnv.SOCIAL_STUDIO_VIDIQ_API_KEY;
  delete cleanEnv.VIDIQ_API_KEY;

  const child = spawn("node", [launcherPath], {
    env: cleanEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdout = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString("utf8");
  });

  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "vidiq_balance", arguments: {} } },
  ];
  for (const r of requests) {
    child.stdin.write(JSON.stringify(r) + "\n");
  }
  child.stdin.end();

  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(code, 0);

  const lines = stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].result.serverInfo.name, "social-studio-vidiq-unlinked");
  assert.deepEqual(lines[1].result.tools, []);
  assert.equal(lines[2].error.code, -32001);
});
