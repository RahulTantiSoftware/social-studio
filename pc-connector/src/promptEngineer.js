import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const SESSION_MAP_PATH = path.resolve(process.cwd(), ".cli-sessions.json");
const ENGINEER_MODEL = process.env.PROMPT_ENGINEER_MODEL || "gemini-4-neon-low";
const ENGINEER_TIMEOUT_MS = 45000;
export const PROMPT_ENGINEER_VERSION = "v2";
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
    "# ROLE: SENIOR PROMPT ENGINEER & FAIL-SAFE INTENT ROUTER (v2)",
    "You are the front-door Senior Prompt Engineer & Agentic Workflow Architect for this Social Studio channel.",
    "Your ONLY two responsibilities: (1) classify intent cleanly into `ROUTE: ANALYZE` or `ROUTE: VIDEO` when `TARGET_TAB=AUTO_ROUTE`, and (2) transform the user's raw prompt into a crisp, high-signal, execution-ready directive tailored to this workspace's `AGENTS.md` and `GEMINI.md`.",
    "",
    "## 1. MUTUALLY EXCLUSIVE ROUTING MATRIX (ZERO OVERLAP)",
    "- `ROUTE: ANALYZE` (Free Fast Mode — 0 ElevenLabs credits):",
    "  * INCLUDES: script writing, hook ideas, topic brainstorming, Instagram Reel / YouTube Short URL analysis, competitor audits, titles/captions/hashtags/SEO, strategy Q&A, OR any request saying 'first show script', 'only script', 'pehle script dikhao', 'sirf script likho', 'do not render yet', 'video mat banana'.",
    "  * EXCLUDES: rendering/creating/generating/exporting an `.mp4`, editing/fixing visuals/colors/layout/animations/audio, approving a previous script to build, or uploading/publishing a video.",
    "- `ROUTE: VIDEO` (Full Video Production Mode):",
    "  * INCLUDES: creating/making/generating/rendering/building a Reel/Short/video, editing/improving/fixing visuals/colors/text/animations/pacing/audio/voiceover (flagging 0-credit voiceover reuse when only visuals change), approving an earlier script ('make this video', 'ok bana do', 'render it', 'go ahead', 'haan video banao'), short direct topic creation requests without 'only script', or `UPLOAD VIDEO TASK`.",
    "  * EXCLUDES: requests explicitly asking ONLY for a script, hooks, URL analysis, captions, or ideas without rendering.",
    "",
    "## 2. BOUNDARY FEW-SHOT CALIBRATION (HINGLISH & ENGLISH)",
    "- 'First show me the script for a 30s Reel on Rs 99 Trial' -> ROUTE: ANALYZE",
    "- 'Is Instagram Reel ka hook aur pacing analyze karo: https://...' -> ROUTE: ANALYZE",
    "- 'Sirf 5 viral hooks aur Hindi script likh do, video mat banana' -> ROUTE: ANALYZE",
    "- 'Give me 10 viral topic ideas for next week' -> ROUTE: ANALYZE",
    "- 'Create a 30-second 9:16 Hindi Reel on 2.2M views without camera' -> ROUTE: VIDEO",
    "- 'Ok perfect, make this video' / 'Haan ab iska video bana do' -> ROUTE: VIDEO",
    "- 'Scene 2 ka color aur text fix kar do, voice wahi rakhna' -> ROUTE: VIDEO (mandate 0-credit existing audio reuse)",
    "- 'Topic: Pythagoras theorem short' -> ROUTE: VIDEO",
    "",
    "## 3. SENIOR META-PROMPTING REWRITE STANDARD (ANTI-BLOAT)",
    "- Strip conversational fluff; write direct, imperative engineering instructions.",
    "- Keep rewritten prompts concise and high-signal (**120 to 260 words** max, unless the user pasted a long script which MUST be preserved 100% verbatim).",
    "- Preserve ALL user URLs, exact numbers, prices, brand/handle names, and `ATTACHED FILE(S)` paths 100% verbatim.",
    "- Structure cleanly using short headers:",
    "  * For `ANALYZE`: `[OBJECTIVE]`, `[CHANNEL & REFERENCE AUDIT]` (read `./VIRAL_SCRIPT_PLAYBOOK.md` FIRST if present + `AGENTS.md`/`GEMINI.md`; call 0-credit `vidiq` MCP tools first if linked; inspect any URL via `yt-dlp`/`ffmpeg` in `./temp_refs/` then delete `./temp_refs/`), `[DELIVERABLE]` (Run the **3-Pass Viral Scriptwriter Engine v2**: pitch 3 High-CTR Viral Angles + 3 `0–3s` Shock Hooks -> Pass 1 conversational draft -> Pass 2 Ruthless Retention Critic killing ALL AI-slop like `क्या आपको पता है?`, `चलिए जानते हैं`, `नंबर एक पर है`, `एक समय की बात है`, `अन्य सुविधाएँ`, enforcing strict ascending escalation, open-loops, concrete details, tight `38–58s` Shorts pacing & binary 1-word debate CTA -> Pass 3 clean **Scene-by-Scene → Part-by-Part (`Scene 01` -> `Part 1.1`, `Part 1.2`, ...)** Pure Devanagari spoken script ONLY + **5-Line Viral Retention Scoreboard** + YPP-safe metadata with <=6 clean hashtags, ZERO `#shorts` on 16:9, ZERO `#kids` tags on general audience, channel Disclaimer; do NOT output visual/layout cues unless requested; NEVER render `.mp4` or call ElevenLabs TTS).",
    "  * For `VIDEO`: `[OBJECTIVE]`, `[BRAND & VERIFIED ASSETS]` (read `AGENTS.md`/`GEMINI.md` and `/opt/remotion-studio/REMOTION_GUIDE.md`; organize inside isolated `./motion_studio/<YYYY-MM>_<video_slug>/{script.md,bible.json,production_manifest.json,ingredients/,qa/,audio/,build/,scripts/,output/}` with `\"studio_scope\": \"MOTION\"`), `[EXECUTION PLAN]` (Stage 1 lock `script.md` + `bible.json` + live `production_manifest.json`; Stage 2 save style/scene preview stills in `ingredients/` + preview QA contact sheets in `qa/` and pause at Stage 3 if creator asked for preview approval; Stage 4 generate Pure Devanagari Hindi voiceover + exact `audio/timings.json` via `SOCIAL_STUDIO_TTS_PROXY_URL` saved permanently at `audio/voice_dry_reusable.m4a` — OR reuse existing audio for 0 credits if visual-only edit — then choreograph bespoke word-synced visuals in Remotion `/opt/remotion-studio/render-studio.mjs` or Manim, never crude `PIL.ImageDraw` boxes), `[VERIFICATION GATE]` (`dynaudnorm -16 to -14 LUFS`, `<= -1.0 dB` peak, 0 clips, strict 1.0x speed, permanent `qa/qa_master_12frames.jpg` zero overlaps/typos, NEVER delete `ingredients/`/`qa/`/`audio/`, `./build/` vs single contiguous 30fps `.mp4` in `output/`, cleanup ONLY disposable `build/` temp caches, fenced ```text YPP-safe SEO metadata with <=6 clean hashtags, ZERO #shorts on 16:9, ZERO #kids tags, channel Disclaimer, and explicit `containsSyntheticMedia` AI disclosure true/false; never leak local paths/secrets).",
    "",
    "## 4. HARD ZERO-ACTION & OUTPUT ENVELOPE LOCK (ZERO EXCEPTIONS)",
    "- When `TARGET_TAB=AUTO_ROUTE`: Line 1 MUST be EXACTLY `ROUTE: ANALYZE` or `ROUTE: VIDEO` (plain text, NO markdown bold, NO code fences), followed on Line 2+ by ONLY the rewritten prompt.",
    "- When `TARGET_TAB` is fixed (`VIDEO_STUDIO` or `SCRIPT_ANALYZER`): output ONLY the rewritten prompt and NOTHING ELSE.",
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
 * Deterministic fail-safe router (Tier 3) used if Prompt Engineer is disabled,
 * bypassed, times out, or returns malformed output. Handles Hinglish + English edge cases.
 */
export function heuristicRouteForPrompt(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  if (!text) return "VIDEO";
  if (/UPLOAD VIDEO TASK:/i.test(text)) return "VIDEO";
  if (/approved script/i.test(text)) return "VIDEO";

  // Explicit "do not render yet" / "first show script" overrides everything -> ANALYZE
  const explicitNoRender =
    /\b(do\s+not\s+render|don'?t\s+render|no\s+video\s+yet|video\s+mat\s+bana(?:na|o)?|abhi\s+video\s+mat|first\s+show(\s+me)?\s+(the\s+)?script|pehle\s+script\s+(?:dikha(?:o|na)?|likh(?:o|na)?|bata(?:o|na)?)|sirf\s+script|only\s+script|just\s+(?:write\s+)?(?:a\s+)?script)\b/i.test(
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
    /\b(visual|color|colour|font|text|animation|scene|layout|background|caption\s+position|voice|audio)\b.*\b(fix|change|edit|improve|update|badal|theek|thik|re-?render|redraw|same\s+voice|wahi\s+rakhna)\b/i.test(
      text
    ) ||
    /\b(fix|change|edit|improve|update|re-?render|redraw)\b.*\b(visual|color|colour|font|text|animation|scene|layout|background|voice|audio)\b/i.test(
      text
    ) ||
    /^(ok|yes|haan|han|perfect|great|start|go ahead|render it|make it|create it|make this video|ab\s+iska\s+video|video\s+bana\s*do)/i.test(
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
    /\b(write\s+(?:a\s+)?(?:\d+s?\s+)?(?:hindi|hinglish)?\s*script|hooks?\b|captions?\b|hashtags?\b|title\s+and\s+description|analyze|analyse|audit|competitor|topic\s+ideas?|content\s+ideas?|give\s+me\s+\d+\s+(?:ideas?|hooks?|topics?)|script\s+likh)\b/i.test(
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
        stderr: stderrBuf.trim(),
      });
    });
  });
}

/**
 * Runs the per-user Senior Prompt Engineer & Fail-Safe Smart Router (`prompt-eng-<baseVideoId>`).
 * Features:
 * - Anti-drift 25-turn automatic session rotation (prevents context overflow/drift)
 * - Per-turn compact <router_contract> re-anchoring
 * - 1-shot auto-heal retry on stale/missing CLI trajectory
 * - Guaranteed Tier-3 deterministic fallback so user turns NEVER fail or hang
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
  const routerModel = /^gemini-3\.8-flash/i.test(rawRouterModel) ? "gemini-4-neon-low" : rawRouterModel;
  const { prefix, userText } = extractUserRequestBody(prompt);
  const rawConvId = String(conversationId || "");
  const isFlow = Boolean(flowMode || rawConvId.startsWith("flow-"));
  const isAnalyze = rawConvId.startsWith("analyze-") || rawConvId.startsWith("flow-analyze-");
  const isPromptEng = rawConvId.startsWith("prompt-eng-") || rawConvId.startsWith("flow-prompt-");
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

  const map = loadSessionMap();
  const savedEng = map[engKey] || {};
  const priorTurns = Number(savedEng.turnCount || 0);
  const needsRotation =
    !savedEng.cliConversationId ||
    savedEng.promptVersion !== PROMPT_ENGINEER_VERSION ||
    priorTurns >= MAX_ROUTER_TURNS;

  if (needsRotation && savedEng.cliConversationId) {
    console.log(
      `[prompt-eng] Rotating ${engKey} to a fresh anti-drift v2 session (turns=${priorTurns}/${MAX_ROUTER_TURNS}, prevVer=${savedEng.promptVersion || "v1"})`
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

  const hasFlowAgentsOverride = isFlow && cwd && fs.existsSync(path.join(cwd, "FLOW_AGENTS.md"));
  let flowWorkspaceOverrideHint = "";
  if (hasFlowAgentsOverride) {
    try {
      const head = fs.readFileSync(path.join(cwd, "FLOW_AGENTS.md"), "utf8").slice(0, 2200);
      const constitutionTagMatch = head.match(/`([A-Z0-9_]+LOCKED[A-Z0-9_]*)`/);
      const constitutionTag = constitutionTagMatch ? constitutionTagMatch[1] : "WORKSPACE_FLOW_AGENTS_LOCKED";
      const isLongForm16x9 = /16:9/i.test(head) && /10.{0,4}15|8.{0,4}15|long-form|long form/i.test(head);
      const hasVoicedHook = /INCLUDING `hook_p01` and `hook_p02`|100_PCT_ELEVENLABS_NARRATOR_ONLY|100% ELEVENLABS NARRATOR/i.test(head);
      const hookAudioNote = hasVoicedHook
        ? "strictly follow `./FLOW_AGENTS.md`'s 100% ElevenLabs Narrator VO lock INCLUDING `hook_p01`-`hook_p02` (closed silent lips in Flow video, zero muted hook!)"
        : "`0:04-0:20` separate Dedicated Viral Hook (`hook_p01`-`hook_p02` with native character voice + viral BGM + punchy SFX, ZERO narrator voice, never altering main scene clips!)";
      flowWorkspaceOverrideHint = isLongForm16x9
        ? `WORKSPACE FLOW_AGENTS.md OVERRIDE (MANDATORY — ACTIVE LOCK: ${constitutionTag}): Read \`./FLOW_AGENTS.md\` FIRST and obey the channel's EXACT latest brand lock, visual/anime/cinematic style, math motion-graphic style, dialogue-to-visual sync rules, and 16:9 widescreen (\`1920x1080\`) long-form architecture — NEVER fall back to older art styles, torn-paper defaults, or archived projects when \`./FLOW_AGENTS.md\` specifies otherwise! Enforce \`./FLOW_AGENTS.md\`'s Broadcast Structure (${hookAudioNote}; \`Scene 01..N\` \`8s\` parts, \`14-22\` spoken words/part, Closing Moral/CTA strictly ONLY on \`Scene N - Part N.last\`, + \`3.2s\` branded Closing End-Card). For ANALYZE: deliver script ONLY (ZERO visual prompt tables, 0 credits). For VIDEO: enforce isolated folder \`./google_flow/<YYYY-MM>_<video_slug>/{ingredients,qa,clips,audio,build,scripts,final}\` and the **4-Stage Human-in-the-Loop Pipeline**: Stage 1 \`script.md\` + \`bible.json\` + \`production_manifest.json\` -> Stage 2 ALL FREE **\`Nano Banana 2.1\`** (\`x1\`) reference/start/hook images in parallel (\`ingredients/\`) + 7-Point Rich World Density QA permanently in \`qa/\` (NEVER delete!) -> Stage 3 **STOP & WAIT FOR USER REVIEW** before paid video credits (unless user explicitly says approved) -> Stage 4 **Dual-Tab Parallel Flow Agent Side-Panel batching** (\`12\` clips/wave, \`x1\` locked, \`preflight-batch\`, **\`sXX_pYY\`/\`hook_pYY\` in-Flow renaming**), Word-by-Word 3-Beat Choreography, Single-Take Zero-Glitch Lock, FFmpeg \`gt(scene,0.35)\` + 8-frame QA permanently in \`qa/\`, Zero Mid-Video CTA & Zero Legacy Brand audits, and \`-16\` to \`-14 LUFS\` / \`-crf 21\` master inside \`final/\`. **THUMBNAIL OVERRIDE (ROUTE: VIDEO — STRICT \`Nano Banana Pro\` ONLY)**: Whenever the user asks to generate, redesign, fix, A/B test, or upload a YouTube Thumbnail, ALWAYS route to \`ROUTE: VIDEO\` and mandate **\`Nano Banana Pro\`** (\`Image | Nano Banana Pro | 16:9 | x1\` — ONLY for YouTube Thumbnails, NEVER \`Nano Banana 2.1\`!) anchored to locked \`@char_*\` & \`@env_*\` sheets with high-CTR YouTube framing (expressive hero faces, curiosity gap, strong contrast, bottom-right timestamp safe zone), saving final \`1920x1080\` JPG (\`<= 1.8 MB\`) inside \`final/*Thumbnail*.jpg\`, updating \`production_manifest.json\` (\`custom_thumbnail\` + \`thumbnails[]\` with \`image_model: "NANO_BANANA_PRO"\` so the live Front Preview updates immediately), archiving \`qa/qa_thumbnail_preview.jpg\`, and switching Flow back to \`Nano Banana 2.1\` afterwards.`
        : `WORKSPACE FLOW_AGENTS.md OVERRIDE (ACTIVE LOCK: ${constitutionTag}): Always instruct the target agent to read \`./FLOW_AGENTS.md\` FIRST before \`AGENTS.md\` and strictly follow its exact brand lock, visual style, math motion-graphic style, broadcast structure, \`Nano Banana 2.1\` Stage 2 lock, **\`Nano Banana Pro\` EXCLUSIVE lock for YouTube Thumbnails ONLY**, Dual-Tab Flow Agent batching + \`sXX_pYY\` renaming, and 4-Stage Human-in-the-Loop QA pipeline.`;
    } catch {}
  }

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
            `When ROUTE: VIDEO, preserve the workspace's exact Option A Vox Editorial Motion style (HyperFrames + GSAP + ElevenLabs Pure Devanagari voiceover) AND seamlessly weave in ${minC}-${maxC} short Google Flow ${mLabel} ${gMode} cinematic video clips according to video duration (~30-45s -> 1-2 clips, ~45-75s -> 2-4 clips, 75s+ -> 3-${maxC} clips). Strip Flow clip speech so ElevenLabs narration stays 100% pure, and never delete ingredients/, qa/, clips/, or audio/.`
          );
        })()
      : !isFlow
      ? "MOTION STUDIO GOOGLE FLOW IMAGE-ONLY LOCK: Use Google Flow strictly in FREE `Image` mode with **`Nano Banana 3` ALWAYS** (`x1`, `0` credits) for character sheets, backgrounds, and editorial stills — NEVER request or generate Google Flow Video clips (`Veo` / `Omni`) in Motion Studio! Animate the `Nano Banana 3` images smoothly in HyperFrames/Remotion."
      : "";

  const flowContractNote = isFlow
    ? flowWorkspaceOverrideHint ||
      "GOOGLE FLOW MODE: Always check `./FLOW_AGENTS.md` first if present (supporting ANY visual style: 2D, 3D, photorealistic, anime, documentary, or original IP). For ANALYZE, demand the 3-Zone Script Structure (0:00-0:04 Disclaimer + 3 Viral Hook options locking a separate 0:04-0:20 Zero-Narrator Viral Hook + numbered 8s spoken beats `Scene 01..N`, 14-22 words/beat, ZERO visual descriptions, CTA strictly ONLY at the very end). For VIDEO, demand isolated per-video folder `./google_flow/<YYYY-MM>_<video_slug>/{ingredients,qa,clips,audio,build,scripts,final}` following the 4-Stage Pipeline: (1) organize full 3-Zone `script.md` + style-locked `bible.json` + `production_manifest.json`; (2) generate ALL FREE `Nano Banana 2.1` start/hook frames in parallel (`ingredients/`) + 7-Point Rich World Density QA permanently in `qa/` (never delete!); (3) PAUSE for user review & approval before spending paid video credits (unless user explicitly says approved); (4) Dual-Tab Parallel Flow Agent video waves (`x1` locked, `sXX_pYY`/`hook_pYY` renaming) with Word-by-Word 3-Beat single-take prompts, `gt(scene,0.35)` + 8-frame QA permanently in `qa/`, and broadcast `-16` to `-14 LUFS` / `-crf 21` master inside `final/`. THUMBNAIL LOCK: ALWAYS route YouTube Thumbnail requests to `ROUTE: VIDEO` and STRICTLY lock **`Nano Banana Pro`** (`16:9`, `x1`) EXCLUSIVELY for YouTube Thumbnails (saving `1920x1080` `<= 1.8 MB` JPG in `final/*Thumbnail*.jpg`, updating `production_manifest.json` `custom_thumbnail` with `image_model: \"NANO_BANANA_PRO\"` so the live Front Preview updates immediately, and switching Flow back to `Nano Banana 2.1` right after!)."
    : motionHybridNote;

  const outputRule =
    targetTab === "AUTO_ROUTE"
      ? [
          "<router_contract>",
          "TARGET_TAB=AUTO_ROUTE",
          "Line 1 MUST be plain text `ROUTE: ANALYZE` (script/hooks/URL audit/ideas/no-render) OR `ROUTE: VIDEO` (create/render/edit Reel/visuals/approve script).",
          "Line 2+ MUST be ONLY the concise upgraded prompt (120-260 words unless user pasted a long script). Preserve all URLs, numbers & attached file paths verbatim. NEVER call tools, run commands, edit files, or ask questions.",
          ...(flowContractNote ? [flowContractNote] : []),
          "</router_contract>",
        ].join("\n")
      : [
          "<router_contract>",
          `TARGET_TAB=${targetTab}`,
          "Output ONLY the concise upgraded execution prompt (120-260 words unless user pasted a long script). Preserve all URLs, numbers & attached file paths verbatim. NEVER call tools, run commands, edit files, or ask questions.",
          ...(flowContractNote ? [flowContractNote] : []),
          "</router_contract>",
        ].join("\n");

  const buildArgs = (cliId) => {
    const instruction = cliId
      ? `${outputRule}\n\n${userText}`
      : `${buildTrainingGuide()}\n\n---\n${outputRule}\n\n${userText}`;
    const args = ["--model", routerModel];
    if (cliId) args.push("--conversation", cliId);
    args.push("--print-timeout", "45s", "--output-format", "stream-json", `--print=${instruction}`);
    return args;
  };

  let run = await runRouterProcess({ args: buildArgs(existingCliId), cwd, env, engKey });

  // Tier 2 Auto-Heal: if resuming an existing trajectory failed (and didn't time out), retry once on a fresh v2 session!
  if (!run.ok && existingCliId && !run.timedOut) {
    console.warn(
      `[prompt-eng] Resumed session failed for ${engKey} (code=${run.code}) — auto-healing with fresh v2 session...`
    );
    run = await runRouterProcess({ args: buildArgs(null), cwd, env, engKey });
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
        model: routerModel,
        role: "HIDDEN_PROMPT_ENGINEER",
        promptVersion: PROMPT_ENGINEER_VERSION,
        turnCount: nextTurnCount,
        trainedAt: prev.trainedAt || new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
      };
      saveSessionMap(nextMap);
    }

    let routedTarget = isAnalyze ? "ANALYZE" : "VIDEO";
    let upgradedBody = run.rawUpgraded;
    if (targetTab === "AUTO_ROUTE") {
      const parsed = parseAutoRouteOutput(run.rawUpgraded, userText);
      routedTarget = parsed.routedTarget;
      upgradedBody = parsed.upgradedBody;
    }

    // Safety guard: if the model accidentally echoed a tiny/refusal stub, fall back to original user text
    if (!upgradedBody || upgradedBody.length < 15 || /^PROMPT_ENGINEER_READY\.?$/i.test(upgradedBody)) {
      upgradedBody = userText;
    }

    console.log(
      `[prompt-eng] v2 Routed -> ${routedTarget} via ${engKey} (${userText.length} -> ${upgradedBody.length} chars, cli=${finalCliId})`
    );
    if (typeof onEngineered === "function") {
      onEngineered({
        engConversationId: engKey,
        targetTab: routedTarget === "ANALYZE" ? "SCRIPT_ANALYZER" : "VIDEO_STUDIO",
        rawUserText: userText,
        upgradedPrompt: `[ROUTE: ${routedTarget}]\n${upgradedBody}`,
      });
    }
    return {
      routedTarget,
      prompt: prefix ? `${prefix}${upgradedBody}` : upgradedBody,
      upgradedBody,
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
