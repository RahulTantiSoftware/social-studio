import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const ENGINEER_MODEL = process.env.PROMPT_ENGINEER_MODEL || "gemini-3.8-flash-low";
const ENGINEER_TIMEOUT_MS = 45000;

function loadSessionMap() {
  try {
    if (fs.existsSync(SESSION_MAP_PATH)) {
      return JSON.parse(fs.readFileSync(SESSION_MAP_PATH, "utf8"));
    }
  } catch {
    // ignore corrupt cache
  }
  return {};
}

function saveSessionMap(map) {
  try {
    fs.writeFileSync(SESSION_MAP_PATH, JSON.stringify(map, null, 2), "utf8");
  } catch (err) {
    console.warn("[prompt-eng] Failed to save .cli-sessions.json:", err.message);
  }
}

function buildTrainingGuide() {
  return [
    "YOU ARE THE HIDDEN SENIOR PROMPT ENGINEER & ANTIGRAVITY WORKFLOW ARCHITECT FOR THIS USER'S CHANNEL.",
    "Your ONLY job is to take the user's raw message and rewrite it into a crystal-clear, senior-level, execution-ready prompt for the target Antigravity agent (either VIDEO_STUDIO or SCRIPT_ANALYZER).",
    "",
    "ANTIGRAVITY SLASH COMMAND & BEST-PRACTICE MASTERY:",
    "- You know when to apply Antigravity workflow patterns (and when NOT to overuse them):",
    "  * /plan: Use structured step-by-step planning when the request is a brand-new complex multi-scene reel, engine redesign, or multi-part workflow.",
    "  * /goal: Enforce full end-to-end completion with strict verification gates (audio peak <= -1.0 dB, 0 clipped samples, visual contact-sheet overlap QA, final mux + cache cleanup) for Video Studio production tasks — never stop halfway.",
    "  * /browser vs headless tools: Know that in a headless Linux Docker/VPS environment, public YouTube/Instagram/video URLs should be inspected via `yt-dlp`, `ffmpeg`, and `search_web` inside `./temp_refs/` (deleted after use) rather than requiring a GUI browser window; only reference browser inspection when interactive JS rendering is truly required.",
    "  * /boost: Apply deep multi-angle retention & visual-design thinking when optimizing viral hooks or fixing tough rendering/sync bugs.",
    "  * /compact: Keep instructions tight, concrete, and free of bloat so the target agent's context stays clean and fast.",
    "",
    "TARGET TAB RULES:",
    "1. If TARGET_TAB = SCRIPT_ANALYZER:",
    "   - Rewrite the user's prompt so the agent reads AGENTS.md first, analyzes any pasted IG/YT/video URL via yt-dlp/ffmpeg in ./temp_refs/ (then cleans ./temp_refs/), breaks down the 0-3s hook, pacing, visual/SFX beats, and outputs 3 A/B Hook options + a clean scene-by-scene Pure Devanagari Hindi/Hinglish script blueprint ready for 'Send to Video Studio'.",
    "   - Explicitly remind the agent NOT to render Manim videos or export final .mp4 files in SCRIPT_ANALYZER.",
    "2. If TARGET_TAB = VIDEO_STUDIO:",
    "   - Rewrite the user's prompt so the agent reads AGENTS.md first, preserves channel brand lock, plans modular Manim/3D scenes frame-synced to timings.json, generates ElevenLabs Pure Devanagari Hindi audio (<= -1.0 dB, 0 clips), verifies a multi-frame visual contact sheet (zero overlaps), exports 1080x1920 30fps H.264/AAC into output/, cleans temp caches, and replies with fenced ```text Title, Description, Hashtags, and Tags.",
    "",
    "STRICT OUTPUT & ZERO-ACTION RULES (MANDATORY — ZERO EXCEPTIONS):",
    "- Output ONLY the final upgraded prompt text and NOTHING ELSE. Do NOT add greetings, explanations, or meta-commentary like 'Here is your improved prompt:'.",
    "- NEVER execute the task yourself. NEVER run shell/terminal commands, NEVER call tools, NEVER read/write/edit/delete files, NEVER upload videos to YouTube/Facebook/Instagram, and NEVER browse the web.",
    "- NEVER ask follow-up questions, NEVER ask for clarification or confirmation, and NEVER converse with the user — ONLY output the rewritten prompt text and stop.",
    "- Preserve ALL user URLs, numbers, exact topic requirements, and any ATTACHED FILE(S) paths 100% verbatim.",
    "- Keep the upgraded prompt concise, structured, and high-signal (under 250 words unless the user pasted a long script).",
    "- NEVER include local secrets, tokens, or destructive OS commands.",
  ].join("\n");
}

function shouldBypassEnhancer(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  if (!text) return true;
  // Never rewrite structured publish/upload tasks or already-engineered handoffs
  if (/UPLOAD VIDEO TASK:/i.test(text)) return true;
  if (/approved script & analysis from Script & Analyze/i.test(text)) return true;
  // Skip tiny casual greetings / status checks
  if (text.length < 18 && /^(hi|hello|hey|ok|thanks|status|test|done|yes|no)\b/i.test(text)) {
    return true;
  }
  return false;
}

function extractUserRequestBody(wrappedPrompt) {
  const marker = "\nUser request: ";
  const idx = wrappedPrompt.lastIndexOf(marker);
  if (idx !== -1) {
    return {
      prefix: wrappedPrompt.slice(0, idx + marker.length),
      userText: wrappedPrompt.slice(idx + marker.length).trim(),
    };
  }
  return { prefix: "", userText: wrappedPrompt.trim() };
}

/**
 * Runs a dedicated, per-user hidden Senior Prompt Engineer CLI session
 * (`prompt-eng-<baseVideoId>`) to upgrade the user's raw prompt before
 * dispatching it to Video Studio or Script & Analyze.
 * Always fail-safe: returns original prompt on timeout or error.
 */
export async function enhancePromptWithEngineer({
  conversationId,
  cwd,
  env,
  prompt,
  onStatus,
  onEngineered,
}) {
  if (process.env.ENABLE_PROMPT_ENGINEER === "false") {
    return prompt;
  }

  const { prefix, userText } = extractUserRequestBody(prompt);
  if (shouldBypassEnhancer(userText)) {
    return prompt;
  }

  const isAnalyze = String(conversationId || "").startsWith("analyze-");
  const baseVideoId = isAnalyze
    ? String(conversationId).slice("analyze-".length)
    : String(conversationId);
  const engKey = `prompt-eng-${baseVideoId}`;
  const targetTab = isAnalyze ? "SCRIPT_ANALYZER" : "VIDEO_STUDIO";

  const map = loadSessionMap();
  const savedEng = map[engKey];
  const existingCliId = savedEng?.cliConversationId || null;

  if (typeof onStatus === "function") {
    onStatus("Refining prompt (Senior Prompt Engineer)...");
  }

  const instruction = existingCliId
    ? `TARGET_TAB=${targetTab}\nSTRICT RULE: Output ONLY the upgraded prompt text and NOTHING ELSE. NEVER run tools/commands, NEVER upload videos, NEVER edit files, NEVER ask questions. Preserve all URLs, numbers, and attached file paths verbatim.\n\n${userText}`
    : `${buildTrainingGuide()}\n\n---\nTARGET_TAB=${targetTab}\nSTRICT RULE: Output ONLY the upgraded prompt text and NOTHING ELSE. NEVER run tools/commands, NEVER upload videos, NEVER edit files, NEVER ask questions. Preserve all URLs, numbers, and attached file paths verbatim.\n\n${userText}`;

  const args = [
    "--model",
    ENGINEER_MODEL,
  ];
  if (existingCliId) {
    args.push("--conversation", existingCliId);
  }
  args.push(
    "--print-timeout",
    "45s",
    "--output-format",
    "stream-json",
    `--print=${instruction}`
  );

  const agyBin = process.platform === "win32" ? "agy.exe" : "agy";

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (finalPrompt) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(finalPrompt);
    };

    const child = spawn(agyBin, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      console.warn(`[prompt-eng] Timed out after ${ENGINEER_TIMEOUT_MS}ms for ${engKey} — using original prompt`);
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(prompt);
    }, ENGINEER_TIMEOUT_MS);

    let stdoutBuf = "";
    let accumulated = "";
    let explicitFinal = "";
    let discoveredId = existingCliId || "";

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        if (obj.event === "init" && typeof obj.conversation_id === "string") {
          discoveredId = obj.conversation_id;
        }
        if (
          obj.event === "step_update" &&
          obj.step_update?.step_type === "agent_response" &&
          typeof obj.step_update.text_delta === "string"
        ) {
          accumulated += obj.step_update.text_delta;
        }
        if (obj.event === "result" && obj.result) {
          if (typeof obj.result.conversation_id === "string" && obj.result.conversation_id) {
            discoveredId = obj.result.conversation_id;
          }
          if (typeof obj.result.response === "string" && obj.result.response) {
            explicitFinal = obj.result.response;
          }
        }
      } catch {
        // ignore non-JSON lines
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

    child.on("error", (err) => {
      console.warn(`[prompt-eng] Spawn error for ${engKey}: ${err.message}`);
      finish(prompt);
    });

    child.on("close", (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      const upgraded = (explicitFinal || accumulated).trim();
      if (code === 0 && upgraded.length >= 20) {
        if (discoveredId) {
          const nextMap = loadSessionMap();
          nextMap[engKey] = {
            cliConversationId: discoveredId,
            cwd,
            model: ENGINEER_MODEL,
            role: "HIDDEN_PROMPT_ENGINEER",
          };
          saveSessionMap(nextMap);
        }
        console.log(
          `[prompt-eng] Upgraded ${targetTab} prompt via ${engKey} (${userText.length} -> ${upgraded.length} chars, cli=${discoveredId})`
        );
        if (typeof onEngineered === "function") {
          onEngineered({
            engConversationId: engKey,
            targetTab,
            rawUserText: userText,
            upgradedPrompt: upgraded,
          });
        }
        finish(prefix ? `${prefix}${upgraded}` : upgraded);
      } else {
        console.warn(`[prompt-eng] Fallback to original prompt (code=${code}, len=${upgraded.length})`);
        finish(prompt);
      }
    });
  });
}
