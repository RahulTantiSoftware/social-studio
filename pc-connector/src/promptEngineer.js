import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const ENGINEER_MODEL = process.env.PROMPT_ENGINEER_MODEL || "gemini-4-neon-low";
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
    "YOU ARE THE HIDDEN SENIOR PROMPT ENGINEER & SMART ROUTER FOR THIS USER'S SOCIAL STUDIO CHANNEL.",
    "Your ONLY job is to: (1) decide the best internal execution route when TARGET_TAB=AUTO_ROUTE, and (2) rewrite the user's raw message into a crystal-clear, senior-level, execution-ready prompt.",
    "",
    "ROUTING RULES (WHEN TARGET_TAB=AUTO_ROUTE):",
    "- Output the VERY FIRST LINE strictly as `ROUTE: ANALYZE` or `ROUTE: VIDEO`, followed on the next line by ONLY the upgraded prompt text.",
    "- Choose `ROUTE: ANALYZE` ONLY when the user wants script writing, hooks, topic ideas, URL/Reel/Short analysis, competitor audit, captions/hashtags, or general advice/questions WITHOUT asking to render/generate/edit an actual video file yet.",
    "- Choose `ROUTE: VIDEO` whenever the user asks to create, make, generate, render, export, or build a video/Reel/Short, asks to edit/fix/improve/change visuals/colors/text/animations/voiceover/audio, approves a script (e.g. 'ok make this video', 'render it', 'go ahead', 'start video'), or asks to upload/publish.",
    "- If unsure whether the user wants a video created or just a script, prefer `ROUTE: VIDEO` when action words like 'make/create/generate/render/bana do/video banao' appear, and `ROUTE: ANALYZE` when words like 'only script/analyze/hooks/ideas/caption/audit' appear without asking to render.",
    "",
    "ANTIGRAVITY BEST-PRACTICE MASTERY:",
    "- Apply structured planning when the request is a brand-new complex multi-scene reel, engine redesign, or multi-part workflow.",
    "- Enforce full end-to-end completion with strict verification gates (audio peak <= -1.0 dB, 0 clipped samples, visual contact-sheet overlap QA, final mux + cache cleanup) for VIDEO tasks.",
    "- For public YouTube/Instagram/video URLs in headless Linux Docker, inspect via `yt-dlp`, `ffmpeg`, and `search_web` inside `./temp_refs/` (deleted right after).",
    "",
    "TARGET ROUTE PROMPT RULES:",
    "1. For ANALYZE (SCRIPT_ANALYZER):",
    "   - Instruct the agent to read AGENTS.md first, analyze any pasted IG/YT/video URL via yt-dlp/ffmpeg in ./temp_refs/ (then clean ./temp_refs/), break down the 0-3s hook, pacing, visual/SFX beats, and output 3 A/B Hook options + a clean scene-by-scene Pure Devanagari Hindi/Hinglish script blueprint ready for 'Make This Video'.",
    "   - Explicitly remind the agent NOT to render Manim videos, NOT to call ElevenLabs TTS, and NOT to export final .mp4 files.",
    "2. For VIDEO (VIDEO_STUDIO):",
    "   - Instruct the agent to read AGENTS.md first, preserve channel brand lock, plan modular Manim/3D scenes frame-synced to timings.json, generate ElevenLabs Pure Devanagari Hindi audio (<= -1.0 dB, 0 clips) — OR reuse existing audio (0 credits) when only visuals/layout are being edited — verify a multi-frame visual contact sheet (zero overlaps), export 1080x1920 30fps H.264/AAC into output/, clean temp caches, and reply with fenced ```text Title, Description, Hashtags, and Tags.",
    "",
    "STRICT OUTPUT & ZERO-ACTION RULES (MANDATORY — ZERO EXCEPTIONS):",
    "- When TARGET_TAB=AUTO_ROUTE, line 1 MUST be `ROUTE: ANALYZE` or `ROUTE: VIDEO`, and lines 2+ MUST be ONLY the upgraded prompt text.",
    "- When TARGET_TAB is fixed (VIDEO_STUDIO or SCRIPT_ANALYZER), output ONLY the final upgraded prompt text and NOTHING ELSE.",
    "- NEVER execute the task yourself. NEVER run shell/terminal commands, NEVER call tools, NEVER read/write/edit/delete files, NEVER upload videos, and NEVER browse the web.",
    "- NEVER ask follow-up questions, NEVER ask for confirmation, and NEVER add greetings or commentary.",
    "- Preserve ALL user URLs, numbers, exact topic requirements, and any ATTACHED FILE(S) paths 100% verbatim.",
    "- Keep the upgraded prompt concise, structured, and high-signal (under 250 words unless the user pasted a long script).",
    "- NEVER include local secrets, tokens, or destructive OS commands.",
  ].join("\n");
}

function shouldBypassEnhancer(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  if (!text) return true;
  if (/UPLOAD VIDEO TASK:/i.test(text)) return true;
  if (/approved script & analysis from Script & Analyze/i.test(text)) return true;
  if (/create and render the final 9:16 hd video using the approved script above/i.test(text)) return true;
  if (text.length < 18 && /^(hi|hello|hey|ok|thanks|status|test|done|yes|no)\b/i.test(text)) {
    return true;
  }
  return false;
}

/**
 * Deterministic fallback router used only if Prompt Engineer is disabled, bypassed,
 * times out, or omits the ROUTE: header.
 */
export function heuristicRouteForPrompt(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  if (!text) return "VIDEO";
  if (/UPLOAD VIDEO TASK:/i.test(text)) return "VIDEO";
  if (/approved script/i.test(text)) return "VIDEO";

  const wantsVideoRender =
    /\b(make|create|generate|render|build|export|edit|fix|improve|regenerate|redraw|change\s+(the\s+)?(color|font|animation|visual|voice|audio|background|layout)|banao|bana\s+do)\b.*\b(video|reel|short|mp4|visual|animation|scene|audio|voice)\b/i.test(text) ||
    /\b(video|reel|short)\s+(banao|bana\s+do|banado|create|render|generate)\b/i.test(text) ||
    /^(ok|yes|haan|start|go ahead|render it|make it|create it|make this video)/i.test(text);

  const wantsAnalysisOnly =
    /\b(only\s+script|sirf\s+script|just\s+(write\s+)?(a\s+)?script|write\s+(a\s+)?(\d+s\s+)?script|hooks?\b|caption|hashtags?|title\s+and\s+description|analyze\s+(this|the)?|audit|competitor|topic\s+ideas?|give\s+me\s+\d+\s+(ideas?|hooks?|topics?))\b/i.test(text) &&
    !/\b(create\s+an?\s+original.*video|render|export|generate\s+video|make\s+(a\s+)?video|video\s+banao)\b/i.test(text);

  if (wantsAnalysisOnly && !wantsVideoRender) {
    return "ANALYZE";
  }
  return "VIDEO";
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

function parseAutoRouteOutput(rawOutput, fallbackUserText) {
  const trimmed = String(rawOutput || "").trim();
  const routeMatch = trimmed.match(/^ROUTE\s*:\s*(ANALYZE|VIDEO)\b\s*[\r\n]+([\s\S]+)$/i);
  if (routeMatch) {
    return {
      routedTarget: routeMatch[1].toUpperCase(),
      upgradedBody: routeMatch[2].trim(),
    };
  }
  const singleLineRoute = trimmed.match(/^ROUTE\s*:\s*(ANALYZE|VIDEO)\b\s*[-:]?\s*(.*)$/i);
  if (singleLineRoute) {
    return {
      routedTarget: singleLineRoute[1].toUpperCase(),
      upgradedBody: (singleLineRoute[2] || "").trim() || fallbackUserText,
    };
  }
  return {
    routedTarget: heuristicRouteForPrompt(fallbackUserText),
    upgradedBody: trimmed,
  };
}

/**
 * Runs a dedicated, per-user hidden Senior Prompt Engineer & Smart Router CLI session
 * (`prompt-eng-<baseVideoId>`) to classify (ANALYZE vs VIDEO when autoRoute is enabled)
 * and upgrade the user's raw prompt before dispatching.
 * Always fail-safe: returns original prompt + heuristic route on timeout or error.
 */
export async function enhancePromptWithEngineer({
  conversationId,
  cwd,
  env,
  prompt,
  autoRoute = false,
  onStatus,
  onEngineered,
}) {
  const { prefix, userText } = extractUserRequestBody(prompt);
  const rawConvId = String(conversationId || "");
  const isAnalyze = rawConvId.startsWith("analyze-");
  const isPromptEng = rawConvId.startsWith("prompt-eng-");
  const defaultRoute = isAnalyze ? "ANALYZE" : autoRoute ? heuristicRouteForPrompt(userText) : "VIDEO";

  if (process.env.ENABLE_PROMPT_ENGINEER === "false" || shouldBypassEnhancer(userText)) {
    return {
      routedTarget: defaultRoute,
      prompt,
      upgradedBody: userText,
      rawUserText: userText,
    };
  }

  const baseVideoId = isAnalyze
    ? rawConvId.slice("analyze-".length)
    : isPromptEng
    ? rawConvId.slice("prompt-eng-".length)
    : rawConvId;
  const engKey = `prompt-eng-${baseVideoId}`;
  const targetTab = autoRoute && !isAnalyze
    ? "AUTO_ROUTE"
    : isAnalyze
    ? "SCRIPT_ANALYZER"
    : "VIDEO_STUDIO";

  const map = loadSessionMap();
  const savedEng = map[engKey];
  const existingCliId = savedEng?.cliConversationId || null;

  if (typeof onStatus === "function") {
    onStatus(
      targetTab === "AUTO_ROUTE"
        ? "Understanding request & optimizing prompt..."
        : "Refining prompt (Senior Prompt Engineer)..."
    );
  }

  const outputRule =
    targetTab === "AUTO_ROUTE"
      ? "TARGET_TAB=AUTO_ROUTE\nSTRICT RULE: Line 1 MUST be `ROUTE: ANALYZE` (for script/hooks/URL analysis/ideas/captions only — no video render) OR `ROUTE: VIDEO` (for making/rendering/editing a video/Reel/audio/visuals or approving a script). Lines 2+ MUST be ONLY the upgraded prompt text and NOTHING ELSE. NEVER run tools/commands, NEVER upload videos, NEVER edit files, NEVER ask questions. Preserve all URLs, numbers, and attached file paths verbatim."
      : `TARGET_TAB=${targetTab}\nSTRICT RULE: Output ONLY the upgraded prompt text and NOTHING ELSE. NEVER run tools/commands, NEVER upload videos, NEVER edit files, NEVER ask questions. Preserve all URLs, numbers, and attached file paths verbatim.`;

  const instruction = existingCliId
    ? `${outputRule}\n\n${userText}`
    : `${buildTrainingGuide()}\n\n---\n${outputRule}\n\n${userText}`;

  const args = ["--model", ENGINEER_MODEL];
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
    const finish = (resultObj) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(resultObj);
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
      finish({ routedTarget: defaultRoute, prompt, upgradedBody: userText, rawUserText: userText });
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
      finish({ routedTarget: defaultRoute, prompt, upgradedBody: userText, rawUserText: userText });
    });

    child.on("close", (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      const rawUpgraded = (explicitFinal || accumulated).trim();
      if (code === 0 && rawUpgraded.length >= 20) {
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

        let routedTarget = isAnalyze ? "ANALYZE" : "VIDEO";
        let upgradedBody = rawUpgraded;
        if (targetTab === "AUTO_ROUTE") {
          const parsed = parseAutoRouteOutput(rawUpgraded, userText);
          routedTarget = parsed.routedTarget;
          upgradedBody = parsed.upgradedBody;
        }

        console.log(
          `[prompt-eng] Routed -> ${routedTarget} via ${engKey} (${userText.length} -> ${upgradedBody.length} chars, cli=${discoveredId})`
        );
        if (typeof onEngineered === "function") {
          onEngineered({
            engConversationId: engKey,
            targetTab: routedTarget === "ANALYZE" ? "SCRIPT_ANALYZER" : "VIDEO_STUDIO",
            rawUserText: userText,
            upgradedPrompt: `[ROUTE: ${routedTarget}]\n${upgradedBody}`,
          });
        }
        finish({
          routedTarget,
          prompt: prefix ? `${prefix}${upgradedBody}` : upgradedBody,
          upgradedBody,
          rawUserText: userText,
        });
      } else {
        console.warn(`[prompt-eng] Fallback to original prompt (code=${code}, len=${rawUpgraded.length})`);
        finish({ routedTarget: defaultRoute, prompt, upgradedBody: userText, rawUserText: userText });
      }
    });
  });
}
