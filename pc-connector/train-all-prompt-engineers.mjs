#!/usr/bin/env node
/**
 * Trains (or freshly upgrades) EVERY user workspace's Prompt Engineer (`prompt-eng-*`)
 * session in `.cli-sessions.json` to Senior Prompt Engineer v2 (anti-drift, mutually exclusive
 * routing matrix, Hinglish/English boundary exemplars, concise <260-word rewrite budget).
 *
 * Safe to run while other workspaces' VIDEO renders are active (never touches VIDEO/ANALYZE sessions).
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { buildTrainingGuide, PROMPT_ENGINEER_VERSION } from "./src/promptEngineer.js";

const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const MODEL = process.env.PROMPT_ENGINEER_MODEL || "gemini-4-neon-low";

function loadMap() {
  return JSON.parse(fs.readFileSync(SESSION_MAP_PATH, "utf8"));
}

function saveMap(map) {
  fs.writeFileSync(SESSION_MAP_PATH, JSON.stringify(map, null, 2), "utf8");
}

function runOneTraining({ brand, cwd, prompt }) {
  return new Promise((resolve) => {
    const args = [
      "--model",
      MODEL,
      "--dangerously-skip-permissions",
      "--print-timeout",
      "150s",
      "--output-format",
      "stream-json",
      `--print=${prompt}`,
    ];
    const child = spawn("agy", args, {
      cwd,
      env: process.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    let cliId = "";
    let reply = "";

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        if (obj.event === "init" && obj.conversation_id) cliId = obj.conversation_id;
        if (obj.event === "result" && obj.result) {
          if (obj.result.conversation_id) cliId = obj.result.conversation_id;
          if (obj.result.response) reply = obj.result.response;
        }
      } catch {
        // ignore non-json
      }
    };

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        handleLine(stdoutBuf.slice(0, nl));
        stdoutBuf = stdoutBuf.slice(nl + 1);
      }
    });
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      resolve({
        ok: code === 0 && Boolean(cliId),
        code,
        cliId,
        reply: reply.trim(),
        stderr: stderrBuf.trim(),
        brand,
      });
    });
  });
}

async function main() {
  const map = loadMap();
  const baseWorkspaces = [];
  for (const [key, entry] of Object.entries(map)) {
    if (key.startsWith("prompt-eng-") || key.startsWith("analyze-") || key.endsWith(":REMOTE")) {
      continue;
    }
    if (!entry?.cwd || !fs.existsSync(entry.cwd)) {
      console.warn(`[skip] Missing workspace dir for ${key}: ${entry?.cwd}`);
      continue;
    }
    baseWorkspaces.push({
      baseKey: key,
      engKey: `prompt-eng-${key}`,
      cwd: entry.cwd,
      brand: path.basename(entry.cwd),
    });
  }

  console.log(`Found ${baseWorkspaces.length} workspace(s) to train to Senior Prompt Engineer ${PROMPT_ENGINEER_VERSION}...`);
  const guide = buildTrainingGuide();
  let passed = 0;

  for (const ws of baseWorkspaces) {
    const hasAgents = fs.existsSync(path.join(ws.cwd, "AGENTS.md"));
    const hasGemini = fs.existsSync(path.join(ws.cwd, "GEMINI.md"));
    const hasRefAssets = fs.existsSync(path.join(ws.cwd, "_ref_assets"));
    const readList = [
      ...(hasAgents ? ["AGENTS.md"] : []),
      ...(hasGemini ? ["GEMINI.md"] : []),
    ].join(" and ");

    const prompt = [
      `SYSTEM TRAINING - ${ws.brand} PROMPT ENGINEER (${PROMPT_ENGINEER_VERSION}):`,
      `Workspace: ${ws.cwd} (${ws.brand}).`,
      readList
        ? `Read ${readList} in your current workspace right now (output NO preamble text while reading)${hasRefAssets ? " and note verified assets exist in ./_ref_assets/" : ""} to lock in this channel's exact brand, visual style, voiceover rules, and audience.`
        : `Lock in ${ws.brand}'s workspace context.`,
      "",
      guide,
      "",
      "After locking in all rules above, reply ONLY with: PROMPT_ENGINEER_READY.",
    ].join("\n");

    console.log(`\n=== [${passed + 1}/${baseWorkspaces.length}] Training ${ws.engKey} (${ws.brand}, cwd=${ws.cwd}) ===`);
    const res = await runOneTraining({ brand: ws.brand, cwd: ws.cwd, prompt });
    console.log(`EXIT=${res.code} CLI=${res.cliId || "none"} REPLY=${res.reply.slice(0, 160)}`);

    if (!res.ok) {
      console.error(`FAILED ${ws.engKey}:`, res.stderr.slice(0, 400));
      process.exitCode = 1;
      continue;
    }

    // Re-read map right before saving so concurrent turns in other chats are never clobbered
    const latestMap = loadMap();
    const prev = latestMap[ws.engKey] || {};
    latestMap[ws.engKey] = {
      ...prev,
      cliConversationId: res.cliId,
      cwd: ws.cwd,
      model: MODEL,
      role: "HIDDEN_PROMPT_ENGINEER",
      promptVersion: PROMPT_ENGINEER_VERSION,
      turnCount: 0,
      trainedAt: new Date().toISOString(),
    };
    saveMap(latestMap);
    passed++;
  }

  console.log(`\nTRAIN_ALL_PROMPT_ENGINEERS_DONE: ${passed}/${baseWorkspaces.length} upgraded to ${PROMPT_ENGINEER_VERSION}`);
  if (passed !== baseWorkspaces.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
