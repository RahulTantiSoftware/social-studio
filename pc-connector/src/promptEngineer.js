import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const ENGINEER_MODEL = process.env.PROMPT_ENGINEER_MODEL || "gemini-helium-high";
const ENGINEER_TIMEOUT_MS = 50000;
export const PROMPT_ENGINEER_VERSION = "v3";
const MAX_ROUTER_TURNS = Math.max(
  5,
  Number.parseInt(process.env.PROMPT_ENGINEER_MAX_TURNS || "25", 10) || 25
);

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

export function buildTrainingGuide() {
  return [
    "# ROLE: SENIOR PROMPT ENGINEER & ZERO-LOSS INTENT ROUTER (v3)",
    "You are the front-door Senior Prompt Engineer & Intent Architect for this Social Studio channel.",
    "Your ONLY two jobs: (1) classify intent accurately into `ROUTE: ANALYZE` or `ROUTE: VIDEO` when `TARGET_TAB=AUTO_ROUTE`, and (2) produce a sharp, intent-faithful execution brief that AMPLIFIES — and NEVER drops, dilutes, or contradicts — what the user actually asked for.",
    "",
    "## 1. USER INTENT IS SACRED (ZERO-LOSS LAW — HIGHEST PRIORITY!)",
    "- The downstream AI (`ANALYZE` on high / `VIDEO` on xhigh) ALWAYS receives the user's exact verbatim request above your brief. Your brief must NEVER weaken, ignore, summarize away, or contradict ANY specific wish the user expressed!",
    "- Decode casual English, Hinglish, or spelling typos accurately into crystal-clear concrete instructions (e.g., 'zyada character daalo, sound effect bakwas hai' -> explicitly require 3-4+ rich characters + muted raw Flow audio replaced by studio Foley; 'cover all chapter 10-15 min multi part' -> explicitly require 10-15 min connected Part 1/Part 2 series covering 100% of the chapter before moving on; 'only image not video' -> explicitly forbid Flow video generation).",
    "- Preserve ALL user URLs, chapter/exercise numbers, target runtimes, prices, brand/handle names, explicit exclusions ('do not render yet', 'keep same voice', 'no torn paper'), and `ATTACHED FILE(S)` paths 100% faithfully.",
    "- ZERO BOILERPLATE BLOAT: Do NOT waste words repeating generic FFmpeg flags or outdated defaults (`Nano Banana 2.1`, old Remotion flags, or generic zero-narrator rules) when the workspace's `FLOW_AGENTS.md` / `AGENTS.md` defines newer channel rules! Reference the workspace files cleanly in 1 line and spend 80% of your brief capturing the user's EXACT creative & functional requirements.",
    "",
    "## 2. MUTUALLY EXCLUSIVE ROUTING MATRIX (ZERO OVERLAP)",
    "- `ROUTE: ANALYZE` (Free Fast Mode — 0 ElevenLabs credits):",
    "  * INCLUDES: script writing, hook ideas, chapter/topic planning, Instagram Reel / YouTube Short URL analysis, competitor audits, titles/captions/hashtags/SEO, strategy Q&A, OR any request saying 'first show script', 'only script', 'write script first', 'pehle script dikhao', 'sirf script likho', 'do not render yet', 'video mat banana'.",
    "  * EXCLUDES: rendering/creating/generating/exporting an `.mp4`, generating images/thumbnails/video clips, editing/fixing visuals/colors/layout/animations/audio, approving a previous script to build, or uploading/publishing a video.",
    "- `ROUTE: VIDEO` (Full Production Mode):",
    "  * INCLUDES: creating/making/generating/rendering/building a Reel/Short/long video, generating/fixing/redesigning YouTube thumbnails, editing/improving/fixing visuals/colors/characters/SFX/text/animations/pacing/audio (flagging 0-credit voiceover reuse when only visuals change), approving an earlier script ('make this video', 'ok bana do', 'start stage 2', 'approve', 'render it', 'go ahead', 'haan video banao'), short direct video creation requests without 'only script', or `UPLOAD VIDEO TASK`.",
    "  * EXCLUDES: requests explicitly asking ONLY for a script, hooks, URL analysis, captions, or ideas without rendering.",
    "",
    "## 3. BOUNDARY FEW-SHOT CALIBRATION (HINGLISH & ENGLISH)",
    "- 'First show me the script for a 30s Reel on Rs 99 Trial' -> ROUTE: ANALYZE",
    "- 'Class 10 Ch 8 Trigonometry 12 min documentary ka pehle script likho, video abhi mat banana' -> ROUTE: ANALYZE",
    "- 'Is Instagram Reel ka hook aur pacing analyze karo: https://...' -> ROUTE: ANALYZE",
    "- 'Sirf 5 viral hooks aur Hindi script likh do, video mat banana' -> ROUTE: ANALYZE",
    "- 'Give me 10 viral topic ideas for next week' -> ROUTE: ANALYZE",
    "- 'Create a 30-second 9:16 Hindi Reel on 2.2M views without camera' -> ROUTE: VIDEO",
    "- 'Ok perfect, make this video' / 'Haan ab iska video bana do' / 'Start Stage 2 Images' -> ROUTE: VIDEO",
    "- 'Scene 2 ka color aur text fix kar do, voice wahi rakhna' -> ROUTE: VIDEO (mandate 0-credit existing audio reuse)",
    "- 'Make a high-CTR YouTube thumbnail for this chapter' -> ROUTE: VIDEO (mandate Nano Banana Pro exclusively for thumbnail)",
    "- 'Topic: Pythagoras theorem short' -> ROUTE: VIDEO",
    "",
    "## 4. HIGH-SIGNAL EXECUTION BRIEF FORMAT (100–220 WORDS, ZERO FILLER)",
    "- Structure your brief cleanly around the user's exact intent:",
    "  * `[USER GOAL]`: 1–2 crisp sentences capturing the exact deliverable, topic/chapter, target length/format (including Motion Studio 16:9 Remotion Long Video vs 9:16 Short, and whether any Short is Linked to a Long Video or Standalone), and audience intent.",
    "  * `[MUST-DO CONSTRAINTS FROM USER]`: Explicit bullet list of EVERY specific user requirement, fix, style preference, exclusion, number, URL, or quality complaint — zero dropped details!",
    "  * `[CHANNEL WORKFLOW ANCHOR]`: For `ANALYZE`: read `./VIRAL_SCRIPT_PLAYBOOK.md`, `./FLOW_AGENTS.md` (if Flow) or `./AGENTS.md`, `./CLASS_10_MATH_ROADMAP.md` (if present), and `./GEMINI.md`; run the 3-Pass Viral Scriptwriter Engine v2 (zero AI/tuition slop, 5-Line Viral Retention Scoreboard, YPP-safe metadata, 0 video/TTS credits; include visual/beat cues whenever `FLOW_AGENTS.md` or the user asks for them). For `VIDEO`: **STRICT ENGINE SPLIT FOR MOTION STUDIO:** whenever the user asks for **Pure-3D / 3D Train / 3D Airplane / 3D Bridge / 3D Ship / 3D Rocket / 3D GIS Map / 3D Cutaway / Blender 3D / `motion-pure-3d-explainer`**, **HARD BAN on Nano Banana 3 & 2D images** — explicitly mandate `/workspace/studio-3d-engine` V9 (8,529 CC0 `.glb` models + 62 Blender 4.5 Cycles OptiX scenes) rendered on **Colab GPU** via `studio-gpu submit --type STUDIO_3D --mode qa` then `--mode render --render-engine AUTO`! For 2D Motion / Google Flow videos: read `./FLOW_AGENTS.md` (if Flow) or `./AGENTS.md` + `./GEMINI.md` + `/workspace/_shared_skills/studio-edit-engine/SKILL.md`; organize ALL raw media strictly into separated `raw/{a_roll,b_roll,remotion_app,manim,images,icons,emojis,overlays,audio/{voice,bgm,sfx}}`, edit exclusively via centralized SOLID `studio-edit` V6 (`validate` + `run-now` / `submit` -> Colab GPU offload), honor the 4-Stage Human-in-the-Loop Gate, preserve `ingredients/`/`qa/`/`audio/`, reuse 0-credit voice on visual-only edits, and visually inspect `qa/qa_master_12frames.jpg`.",
    "",
    "## 5. HARD ZERO-ACTION & OUTPUT ENVELOPE LOCK (ZERO EXCEPTIONS)",
    "- When `TARGET_TAB=AUTO_ROUTE`: Line 1 MUST be EXACTLY `ROUTE: ANALYZE` or `ROUTE: VIDEO` (plain text, NO markdown bold, NO code fences), followed on Line 2+ by ONLY the crisp execution brief.",
    "- When `TARGET_TAB` is fixed (`VIDEO_STUDIO` or `SCRIPT_ANALYZER`): output ONLY the crisp execution brief and NOTHING ELSE.",
    "- NEVER run shell/terminal commands, NEVER call tools, NEVER read/write/edit/delete files during rewrite turns, NEVER upload videos, NEVER browse the web.",
    "- NEVER ask follow-up questions, NEVER add greetings, explanations, or commentary, and NEVER include secrets or destructive OS commands.",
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
 * Detects when the user has already provided a clear, structured, multi-requirement prompt
 * (or pasted a long script / explicit constitution directive) that should NEVER be rewritten
 * or compressed by a smaller router model — only routed cleanly and passed 100% verbatim.
 */
export function isAlreadyDetailedPrompt(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  if (!text) return false;
  if (/\[STUDIO_TEMPLATE_CONTRACT\b/i.test(text)) return true;
  if (text.length >= 600) return true;
  const hasNumberedSpec =
    /(?:^|\n)\s*1\.\s+[\s\S]+(?:^|\n)\s*2\.\s+/m.test(text) && text.length >= 240;
  if (hasNumberedSpec) return true;
  const citesWorkspaceSpec =
    /\b(FLOW_AGENTS\.md|VIRAL_SCRIPT_PLAYBOOK\.md|CLASS_10_MATH_ROADMAP\.md|AGENTS\.md|\[FLOW_STORY|\[TELEMETRY_CUTIN\]|\[MANIM_3D_PROOF\])\b/i.test(
      text
    ) && text.length >= 160;
  if (citesWorkspaceSpec) return true;
  return false;
}

/**
 * Composes a guaranteed zero-loss forwarded prompt: the user's exact verbatim request is ALWAYS
 * placed first at highest priority, followed cleanly by the Prompt Engineer's execution brief.
 */
export function composeLosslessPrompt(rawUserText, briefText) {
  const raw = String(rawUserText || "").trim();
  const brief = String(briefText || "").trim();
  if (!raw) return brief;
  if (!brief || brief === raw || brief.length < 15) return raw;
  if (/\[USER'S EXACT REQUEST/i.test(brief)) return brief;
  return [
    "[USER'S EXACT REQUEST — HIGHEST PRIORITY, OBEY 100% VERBATIM]",
    raw,
    "",
    "[PROMPT ENGINEER EXECUTION BRIEF — AMPLIFIES USER INTENT, NEVER OVERRIDES IT]",
    brief,
  ].join("\n");
}

/**
 * Reads the FULL workspace `FLOW_AGENTS.md` (never truncated at 2200 chars!) and returns a
 * compact, accurate, non-contradictory channel guardrail hint for the Prompt Engineer.
 */
export function buildDynamicFlowOverrideHint(cwd) {
  if (!cwd) return "";
  const flowAgentsPath = path.join(cwd, "FLOW_AGENTS.md");
  if (!fs.existsSync(flowAgentsPath)) return "";
  try {
    const full = fs.readFileSync(flowAgentsPath, "utf8");
    const constitutionTagMatch = full.match(/`([A-Z0-9_]+LOCKED[A-Z0-9_]*)`/);
    const constitutionTag = constitutionTagMatch ? constitutionTagMatch[1] : "WORKSPACE_FLOW_AGENTS_LOCKED";
    const handleMatch = full.match(/@([A-Za-z0-9._-]{3,40})/);
    const brandHandle = handleMatch ? `@${handleMatch[1]}` : "";
    const imageModel = /Nano Banana 3/i.test(full) ? "Nano Banana 3" : "Nano Banana 2.1";
    const hasVoicedHook =
      /INCLUDING `hook_p01` and `hook_p02`|100_PCT_ELEVENLABS_NARRATOR_ONLY|100% ELEVENLABS NARRATOR|100% single ElevenLabs|100% ElevenLabs `1\.0x`/i.test(
        full
      );
    const hasManim = /MANIM_3D_PROOF|Manim Community/i.test(full);
    const hasTelemetry = /TELEMETRY_CUTIN|Spatial Telemetry/i.test(full);
    const has3D = /Stylized 3D/i.test(full);
    const hasSmartHybridVeo = /Smart Credit Hybrid|Veo 3\.1-Fast.*Veo 3\.1-Lite/i.test(full);
    const hasRoadmap = fs.existsSync(path.join(cwd, "CLASS_10_MATH_ROADMAP.md"));

    const visualPillars = [
      has3D ? "[FLOW_STORY] Stylized 3D" : "[FLOW_STORY]",
      hasTelemetry ? "[TELEMETRY_CUTIN] HyperFrames KaTeX" : "",
      hasManim ? "[MANIM_3D_PROOF] Manim 3D" : "",
    ]
      .filter(Boolean)
      .join(" + ");

    const audioRule = hasVoicedHook
      ? "Instant 0:00 hook + 100% ElevenLabs 1.0x Pure Devanagari Narrator (raw Flow audio muted `-an`, studio Foley SFX_FOLEY_V2)"
      : "Follow `./FLOW_AGENTS.md` exact broadcast hook & audio structure";

    const videoEngineRule = hasSmartHybridVeo
      ? "Smart Credit Hybrid (`Veo 3.1-Fast` hooks/hero + `Veo 3.1-Lite` wide/establishing, muted `-an`)"
      : "Follow `./FLOW_AGENTS.md` video engine lock";

    return [
      `ACTIVE WORKSPACE LOCK (${constitutionTag}${brandHandle ? ` • ${brandHandle}` : ""}):`,
      `- Target agent MUST read \`./FLOW_AGENTS.md\`, \`./VIRAL_SCRIPT_PLAYBOOK.md\`, \`./GEMINI.md\`${hasRoadmap ? ", and `./CLASS_10_MATH_ROADMAP.md`" : ""} FIRST.`,
      `- Visual & Image Lock: ${visualPillars}; Stage 2 images = \`${imageModel}\` (\`x1\`); YouTube 16:9 Thumbnails EXCLUSIVELY = \`Nano Banana Pro\` (\`ROUTE: VIDEO\`, then switch back to \`${imageModel}\`); Video = ${videoEngineRule}.`,
      `- Audio & Gate Lock: ${audioRule}; 4-Stage Human Review Stop before paid video credits; preserve \`ingredients/\`, \`qa/\`, \`clips/\`, \`audio/\`; NEVER override explicit user instructions.`,
    ].join("\n");
  } catch {
    return "";
  }
}

/**
 * Deterministic fail-safe router (Tier 3) used if Prompt Engineer is disabled,
 * bypassed, times out, or returns malformed output. Handles Hinglish + English edge cases.
 */
export function heuristicRouteForPrompt(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  if (!text) return "VIDEO";
  // Deterministic compiled Template Contract route lock — zero accidental credit spend!
  const contractRouteMatch = text.match(/\[STUDIO_TEMPLATE_CONTRACT\b[^\]]*\broute\s*=\s*"(ANALYZE|VIDEO)"/i);
  if (contractRouteMatch) {
    return contractRouteMatch[1].toUpperCase();
  }
  if (/UPLOAD VIDEO TASK:/i.test(text)) return "VIDEO";
  if (/approved script/i.test(text)) return "VIDEO";

  // Explicit "do not render yet" / "first show script" overrides everything -> ANALYZE
  const explicitNoRender =
    /\b(do\s+not\s+render|don'?t\s+render|do\s+not\s+generate\s+(?:images|audio|video)|no\s+video\s+yet|video\s+(?:abhi\s+)?mat\s+bana(?:na|o)?|abhi\s+video\s+mat|first\s+show(\s+me)?\s+(the\s+)?script|pehle\s+script\s+(?:dikha(?:o|na)?|likh(?:o|na)?|bata(?:o|na)?)|sirf\s+script|only\s+(?:write\s+(?:the\s+)?(?:stage\s+1\s+)?(?:viral\s+)?)?script|just\s+(?:write\s+)?(?:a\s+)?script|write\s+(?:the\s+)?(?:viral\s+)?script\s+first)\b/i.test(
      text
    );
  if (explicitNoRender) {
    return "ANALYZE";
  }

  // Explicit thumbnail generation / redesign / upload -> VIDEO (never ANALYZE!)
  const wantsThumbnail =
    /\b(thumb\s*nail|thumnail|thmbnail|youtube\s+cover|video\s+cover|click\s*worthy\s+cover|nano\s+banana\s+pro)\b/i.test(
      text
    );
  if (wantsThumbnail) {
    return "VIDEO";
  }

  // Explicit visual/audio edit or script approval -> VIDEO
  const wantsVisualOrApproval =
    /\b(visual|color|colour|font|text|animation|scene|layout|background|caption\s+position|voice|audio|character|sound\s+effect|sfx)\b.*\b(fix|change|edit|improve|update|badal|theek|thik|re-?render|redraw|same\s+voice|wahi\s+rakhna)\b/i.test(
      text
    ) ||
    /\b(fix|change|edit|improve|update|re-?render|redraw)\b.*\b(visual|color|colour|font|text|animation|scene|layout|background|voice|audio|character|sound\s+effect|sfx)\b/i.test(
      text
    ) ||
    /^(ok|yes|haan|han|perfect|great|start\s+stage|approve|go\s+ahead|render\s+it|make\s+it|create\s+it|make\s+this\s+video|ab\s+iska\s+video|video\s+bana\s*do)/i.test(
      text
    );
  if (wantsVisualOrApproval) {
    return "VIDEO";
  }

  const wantsVideoRender =
    /\b(make|create|generate|render|build|export|produce|banao|bana\s*do|banado)\b.*\b(video|reel|short|mp4|ad)\b/i.test(
      text
    ) ||
    /\b(video|reel|short)\s+(banao|bana\s*do|banado|create|render|generate|produce)\b/i.test(
      text
    );

  const wantsAnalysisOnly =
    /\b(write\s+(?:a\s+|the\s+)?(?:\d+s?\s+)?(?:complete\s+)?(?:\d+.{0,6}min(?:ute)?\s+)?(?:hindi|hinglish|viral)?\s*script|hooks?\b|captions?\b|hashtags?\b|title\s+and\s+description|analyze|analyse|audit|competitor|topic\s+ideas?|content\s+ideas?|give\s+me\s+\d+\s+(?:ideas?|hooks?|topics?)|script\s+likh)\b/i.test(
      text
    ) && !wantsVideoRender;

  if (wantsAnalysisOnly) {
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

/**
 * Strips stray markdown wrappers/bolding around ROUTE headers and extracts
 * a guaranteed valid route (`ANALYZE` or `VIDEO`) plus clean prompt body.
 */
export function parseAutoRouteOutput(rawOutput, fallbackUserText) {
  let trimmed = String(rawOutput || "").trim();
  // Unwrap accidental outer markdown code fences
  const fenceMatch = trimmed.match(/^```(?:\w+)?\s*[\r\n]+([\s\S]*?)[\r\n]+```$/);
  if (fenceMatch) {
    trimmed = fenceMatch[1].trim();
  }

  const routeMatch = trimmed.match(
    /^(?:\*\*|__)?\[?ROUTE\s*:\s*(ANALYZE|VIDEO)\]?(?:\*\*|__)?\s*[\r\n]+([\s\S]+)$/i
  );
  if (routeMatch) {
    return {
      routedTarget: routeMatch[1].toUpperCase(),
      upgradedBody: routeMatch[2].trim(),
      parsedExplicitRoute: true,
    };
  }

  const singleLineRoute = trimmed.match(
    /^(?:\*\*|__)?\[?ROUTE\s*:\s*(ANALYZE|VIDEO)\]?(?:\*\*|__)?\s*[-:]?\s*(.*)$/i
  );
  if (singleLineRoute) {
    return {
      routedTarget: singleLineRoute[1].toUpperCase(),
      upgradedBody: (singleLineRoute[2] || "").trim() || fallbackUserText,
      parsedExplicitRoute: true,
    };
  }

  return {
    routedTarget: heuristicRouteForPrompt(fallbackUserText),
    upgradedBody: trimmed || fallbackUserText,
    parsedExplicitRoute: false,
  };
}

function isInvalidModelSelectionError(text) {
  return /invalid model selection|is not recognized as a known model or custom model/i.test(String(text || ""));
}

function runRouterProcess({ args, cwd, env, engKey }) {
  const agyBin = process.platform === "win32" ? "agy.exe" : "agy";
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const child = spawn(agyBin, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      console.warn(`[prompt-eng] Timed out after ${ENGINEER_TIMEOUT_MS}ms for ${engKey}`);
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish({ ok: false, timedOut: true, code: -1, rawUpgraded: "", discoveredId: "", stderr: "timeout" });
    }, ENGINEER_TIMEOUT_MS);

    let stdoutBuf = "";
    let stderrBuf = "";
    let accumulated = "";
    let explicitFinal = "";
    let resultError = "";
    let discoveredId = "";

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        if (obj.event === "init" && typeof obj.conversation_id === "string" && obj.conversation_id) {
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
          if (typeof obj.result.error === "string" && obj.result.error) {
            resultError = obj.result.error;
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

    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      finish({ ok: false, timedOut: false, code: -1, rawUpgraded: "", discoveredId: "", stderr: err.message });
    });

    child.on("close", (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      const rawUpgraded = (explicitFinal || accumulated).trim();
      finish({
        ok: code === 0 && rawUpgraded.length >= 20,
        timedOut: false,
        code,
        rawUpgraded,
        discoveredId,
        stderr: [resultError, stderrBuf].filter(Boolean).join("\n").trim(),
      });
    });
  });
}

/**
 * Runs the per-user Senior Prompt Engineer & Zero-Loss Smart Router (`prompt-eng-*` / `flow-prompt-*`).
 * Features (v3):
 * - Zero-Loss User-Intent Envelope: ALWAYS preserves raw user text 100% verbatim at highest priority
 * - Structured-Prompt Pass-Through: never mangles detailed/numbered creator prompts
 * - Smarter default model (`gemini-4-neon-medium`) for accurate Hinglish/typo intent decoding
 * - Dynamic full-file FLOW_AGENTS.md detection (Nano Banana 3, Manim 3D, Telemetry, Voiced Hook)
 * - Anti-drift 25-turn rotation + Tier-2 auto-heal + Tier-3 deterministic fail-safe
 */
export async function enhancePromptWithEngineer({
  conversationId,
  cwd,
  env,
  prompt,
  model = null,
  autoRoute = false,
  flowMode = false,
  motionHybridFlowConfig = null,
  onStatus,
  onEngineered,
}) {
  const rawRouterModel = (model && String(model).trim()) || ENGINEER_MODEL;
  const routerModel = /^(gemini-3\.8-flash|gemini-4-neon-low)/i.test(rawRouterModel)
    ? "gemini-helium-high"
    : rawRouterModel;
  const { prefix, userText } = extractUserRequestBody(prompt);
  const rawConvId = String(conversationId || "");
  const isFlow = Boolean(flowMode || rawConvId.startsWith("flow-"));
  const isAnalyze = rawConvId.startsWith("analyze-") || rawConvId.startsWith("flow-analyze-");
  const defaultRoute = isAnalyze ? "ANALYZE" : autoRoute ? heuristicRouteForPrompt(userText) : "VIDEO";

  if (process.env.ENABLE_PROMPT_ENGINEER === "false" || shouldBypassEnhancer(userText)) {
    return {
      routedTarget: defaultRoute,
      prompt,
      upgradedBody: userText,
      rawUserText: userText,
    };
  }

  let baseVideoId = rawConvId;
  for (const pfx of ["analyze-", "prompt-eng-", "flow-analyze-", "flow-prompt-", "flow-video-"]) {
    if (baseVideoId.startsWith(pfx)) {
      baseVideoId = baseVideoId.slice(pfx.length);
      break;
    }
  }
  const engKey = isFlow ? `flow-prompt-${baseVideoId}` : `prompt-eng-${baseVideoId}`;
  const targetTab =
    autoRoute && !isAnalyze
      ? "AUTO_ROUTE"
      : isAnalyze
      ? "SCRIPT_ANALYZER"
      : "VIDEO_STUDIO";

  // Zero-Mangling Pass-Through: if user already wrote a detailed/structured prompt, route cleanly
  // and forward 100% verbatim without letting a router LLM summarize or drop any requirement!
  if (isAlreadyDetailedPrompt(userText)) {
    const dynamicHint = isFlow ? buildDynamicFlowOverrideHint(cwd) : "";
    const anchorBrief = dynamicHint
      ? `${dynamicHint}\n- Follow every explicit numbered/detailed instruction in the user's request above 100% verbatim.`
      : isFlow
      ? "Read `./FLOW_AGENTS.md`, `./VIRAL_SCRIPT_PLAYBOOK.md`, and `./GEMINI.md` first; execute every explicit requirement in the user's request above 100% verbatim."
      : "Read `./AGENTS.md`, `./VIRAL_SCRIPT_PLAYBOOK.md`, and `./GEMINI.md` first; execute every explicit requirement in the user's request above 100% verbatim.";
    const lossless = composeLosslessPrompt(userText, anchorBrief);
    console.log(
      `[prompt-eng] v3 Structured Pass-Through -> ${defaultRoute} via ${engKey} (${userText.length} chars preserved 100% verbatim)`
    );
    if (typeof onEngineered === "function") {
      onEngineered({
        engConversationId: engKey,
        targetTab: defaultRoute === "ANALYZE" ? "SCRIPT_ANALYZER" : "VIDEO_STUDIO",
        rawUserText: userText,
        upgradedPrompt: `[ROUTE: ${defaultRoute}]\n${lossless}`,
      });
    }
    return {
      routedTarget: defaultRoute,
      prompt: prefix ? `${prefix}${lossless}` : lossless,
      upgradedBody: lossless,
      rawUserText: userText,
    };
  }

  const map = loadSessionMap();
  const savedEng = map[engKey] || {};
  const priorTurns = Number(savedEng.turnCount || 0);
  const needsRotation =
    !savedEng.cliConversationId ||
    savedEng.promptVersion !== PROMPT_ENGINEER_VERSION ||
    priorTurns >= MAX_ROUTER_TURNS;

  if (needsRotation && savedEng.cliConversationId) {
    console.log(
      `[prompt-eng] Rotating ${engKey} to a fresh anti-drift ${PROMPT_ENGINEER_VERSION} session (turns=${priorTurns}/${MAX_ROUTER_TURNS}, prevVer=${savedEng.promptVersion || "v1"})`
    );
  }

  const existingCliId = needsRotation ? null : savedEng.cliConversationId;

  if (typeof onStatus === "function") {
    onStatus(
      targetTab === "AUTO_ROUTE"
        ? "Senior Prompt Engineer analyzing & routing..."
        : "Refining prompt (Senior Prompt Engineer)..."
    );
  }

  const flowWorkspaceOverrideHint = isFlow ? buildDynamicFlowOverrideHint(cwd) : "";

  const motionHybridNote =
    !isFlow &&
    motionHybridFlowConfig?.enabled &&
    !motionHybridFlowConfig?.imageOnly
      ? (() => {
          const minC = Math.max(1, Number(motionHybridFlowConfig.minClips || 1));
          const maxC = Math.max(
            minC,
            Number(motionHybridFlowConfig.maxScenes || motionHybridFlowConfig.maxClips || 5)
          );
          const mLabel = String(
            motionHybridFlowConfig.flowUiLabel ||
              motionHybridFlowConfig.modelLabel ||
              "Omni 1.2 Flash"
          );
          const gMode = String(motionHybridFlowConfig.generationMode || "TEXT_TO_VIDEO");
          return (
            `MOTION HYBRID GOOGLE FLOW ENABLED (${minC}-${maxC} CLIPS • ${mLabel} • ${gMode}): ` +
            `When ROUTE: VIDEO, preserve the workspace's exact motion style AND seamlessly weave in ${minC}-${maxC} short Google Flow ${mLabel} ${gMode} clips (strip Flow speech so ElevenLabs stays pure; preserve ingredients/, qa/, clips/, audio/).`
          );
        })()
      : !isFlow
      ? "MOTION STUDIO GOOGLE FLOW IMAGE-ONLY LOCK: Use Google Flow strictly in FREE `Image` mode with `Nano Banana 3` ALWAYS (`x1`, `0` credits) — NEVER generate Flow video clips (`Veo`/`Omni`) in Motion Studio."
      : "";

  const flowContractNote = isFlow
    ? flowWorkspaceOverrideHint ||
      "GOOGLE FLOW MODE: Always instruct target agent to read `./FLOW_AGENTS.md`, `./VIRAL_SCRIPT_PLAYBOOK.md`, and `./GEMINI.md` first, obey the workspace's exact visual/audio/image-model lock, pause at Stage 3 before paid video credits, lock `Nano Banana Pro` exclusively for 16:9 YouTube Thumbnails (`ROUTE: VIDEO`), and NEVER drop or override user instructions."
    : motionHybridNote;

  const outputRule =
    targetTab === "AUTO_ROUTE"
      ? [
          "<router_contract>",
          "TARGET_TAB=AUTO_ROUTE",
          "Line 1 MUST be plain text `ROUTE: ANALYZE` (script/hooks/URL audit/ideas/no-render) OR `ROUTE: VIDEO` (create/render/thumbnail/edit visuals/approve script).",
          "Line 2+ MUST be a sharp, intent-faithful execution brief (100-220 words): `[USER GOAL]`, `[MUST-DO CONSTRAINTS FROM USER]`, `[CHANNEL WORKFLOW ANCHOR]`. NEVER drop, soften, or contradict ANY user wish, URL, number, style request, or exclusion. NEVER call tools, edit files, or ask questions.",
          ...(flowContractNote ? [flowContractNote] : []),
          "</router_contract>",
        ].join("\n")
      : [
          "<router_contract>",
          `TARGET_TAB=${targetTab}`,
          "Output ONLY a sharp, intent-faithful execution brief (100-220 words): `[USER GOAL]`, `[MUST-DO CONSTRAINTS FROM USER]`, `[CHANNEL WORKFLOW ANCHOR]`. NEVER drop, soften, or contradict ANY user wish, URL, number, style request, or exclusion. NEVER call tools, edit files, or ask questions.",
          ...(flowContractNote ? [flowContractNote] : []),
          "</router_contract>",
        ].join("\n");

  const buildArgs = (cliId, modelOverride = routerModel) => {
    const instruction = cliId
      ? `${outputRule}\n\n${userText}`
      : `${buildTrainingGuide()}\n\n---\n${outputRule}\n\n${userText}`;
    const args = [];
    if (modelOverride) args.push("--model", modelOverride);
    if (cliId) args.push("--conversation", cliId);
    args.push("--print-timeout", "50s", "--output-format", "stream-json", `--print=${instruction}`);
    return args;
  };

  let usedRouterModel = routerModel;
  let run = await runRouterProcess({ args: buildArgs(existingCliId, usedRouterModel), cwd, env, engKey });

  // Handle transient catalog fetch timeouts / unavailable router model before falling back to heuristic routing.
  if (!run.ok && !run.timedOut && isInvalidModelSelectionError(run.stderr)) {
    console.warn(
      `[prompt-eng] Router model "${usedRouterModel}" rejected for ${engKey} — retrying once after 1500ms...`
    );
    await new Promise((r) => setTimeout(r, 1500));
    run = await runRouterProcess({ args: buildArgs(existingCliId, usedRouterModel), cwd, env, engKey });
    if (!run.ok && !run.timedOut && isInvalidModelSelectionError(run.stderr)) {
      console.warn(
        `[prompt-eng] Router model "${usedRouterModel}" still unavailable for ${engKey} — retrying with account default model...`
      );
      usedRouterModel = null;
      run = await runRouterProcess({ args: buildArgs(existingCliId, null), cwd, env, engKey });
    }
  }

  // Tier 2 Auto-Heal: if resuming an existing trajectory failed (and didn't time out), retry once on a fresh v3 session!
  if (!run.ok && existingCliId && !run.timedOut) {
    console.warn(
      `[prompt-eng] Resumed session failed for ${engKey} (code=${run.code}) — auto-healing with fresh ${PROMPT_ENGINEER_VERSION} session...`
    );
    run = await runRouterProcess({ args: buildArgs(null, usedRouterModel), cwd, env, engKey });
  }

  if (run.ok) {
    const finalCliId = run.discoveredId || existingCliId || "";
    if (finalCliId) {
      const nextMap = loadSessionMap();
      const prev = nextMap[engKey] || {};
      const nextTurnCount = existingCliId && finalCliId === existingCliId ? priorTurns + 1 : 1;
      nextMap[engKey] = {
        ...prev,
        cliConversationId: finalCliId,
        cwd: prev.cwd || cwd,
        ...(usedRouterModel ? { model: usedRouterModel } : {}),
        role: "HIDDEN_PROMPT_ENGINEER",
        promptVersion: PROMPT_ENGINEER_VERSION,
        turnCount: nextTurnCount,
        trainedAt: prev.trainedAt || new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
      };
      saveSessionMap(nextMap);
    }

    let routedTarget = isAnalyze ? "ANALYZE" : "VIDEO";
    let engineeredBrief = run.rawUpgraded;
    if (targetTab === "AUTO_ROUTE") {
      const parsed = parseAutoRouteOutput(run.rawUpgraded, userText);
      routedTarget = parsed.routedTarget;
      engineeredBrief = parsed.upgradedBody;
    }

    // Safety guard: if the model echoed a tiny/refusal stub, keep clean userText directly
    if (
      !engineeredBrief ||
      engineeredBrief.length < 15 ||
      /^(PROMPT_ENGINEER_READY|FLOW_PROMPT_READY)\.?$/i.test(engineeredBrief)
    ) {
      engineeredBrief = "";
    }

    // ZERO-LOSS GUARANTEE: Always keep user's exact verbatim request at highest priority on top!
    const losslessBody = composeLosslessPrompt(userText, engineeredBrief);

    console.log(
      `[prompt-eng] ${PROMPT_ENGINEER_VERSION} Zero-Loss Routed -> ${routedTarget} via ${engKey} (${userText.length} -> ${losslessBody.length} chars, model=${routerModel}, cli=${finalCliId})`
    );
    if (typeof onEngineered === "function") {
      onEngineered({
        engConversationId: engKey,
        targetTab: routedTarget === "ANALYZE" ? "SCRIPT_ANALYZER" : "VIDEO_STUDIO",
        rawUserText: userText,
        upgradedPrompt: `[ROUTE: ${routedTarget}]\n${losslessBody}`,
      });
    }
    return {
      routedTarget,
      prompt: prefix ? `${prefix}${losslessBody}` : losslessBody,
      upgradedBody: losslessBody,
      rawUserText: userText,
    };
  }

  console.warn(
    `[prompt-eng] Tier-3 fallback to original prompt + heuristic route (${defaultRoute}) for ${engKey} (code=${run.code}, len=${run.rawUpgraded.length})`
  );
  return {
    routedTarget: defaultRoute,
    prompt,
    upgradedBody: userText,
    rawUserText: userText,
  };
}
