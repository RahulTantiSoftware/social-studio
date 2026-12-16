import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildDynamicFlowOverrideHint,
  buildTrainingGuide,
  composeLosslessPrompt,
  heuristicRouteForPrompt,
  isAlreadyDetailedPrompt,
  parseAutoRouteOutput,
  PROMPT_ENGINEER_VERSION,
} from "./src/promptEngineer.js";

const cases = [
  ["First show me the script for a 30s Reel on Rs 99 Trial", "ANALYZE"],
  ["Pehle script dikhao Pythagoras theorem par", "ANALYZE"],
  ["Sirf 5 viral hooks aur Hindi script likh do, video mat banana", "ANALYZE"],
  ["Analyze this Instagram Reel URL: https://www.instagram.com/reel/abc123/", "ANALYZE"],
  ["Give me 10 viral topic ideas for next week", "ANALYZE"],
  ["Write a 60s Hindi script on Army salary ladder", "ANALYZE"],
  ["Competitor audit of https://youtube.com/shorts/xyz", "ANALYZE"],
  ["Create a 30s Reel script only, do not render yet", "ANALYZE"],
  ["ONLY write the Stage 1 viral script first — DO NOT generate images, audio, or video yet.", "ANALYZE"],
  ["Create a punchy 30-second 9:16 Hindi Reel on 2.2M views without camera", "VIDEO"],
  ["Ok perfect, make this video", "VIDEO"],
  ["Haan ab iska video bana do", "VIDEO"],
  ["Scene 2 ka color aur text fix kar do, voice wahi rakhna", "VIDEO"],
  ["Improve visual animations and font size keeping same voiceover (0 credits)", "VIDEO"],
  ["UPLOAD VIDEO TASK: Media ID 123", "VIDEO"],
  ["Topic: SSC Maths HCF short", "VIDEO"],
  ["Start Stage 2 Images for Chapter 8", "VIDEO"],
  ["Make a bright high-CTR YouTube thumbnail with Nano Banana Pro", "VIDEO"],
];

let failed = 0;
let total = 0;
const assert = (label, cond, details = "") => {
  total++;
  if (!cond) {
    console.error(`FAIL [${label}]:`, details);
    failed++;
  }
};

for (const [input, expected] of cases) {
  const got = heuristicRouteForPrompt(input);
  assert(`heuristic: ${input.slice(0, 40)}`, got === expected, `expected=${expected} got=${got}`);
}

const p1 = parseAutoRouteOutput("```\n**ROUTE: ANALYZE**\nInspect URL via yt-dlp\n```", "fallback");
const p2 = parseAutoRouteOutput("ROUTE: VIDEO\n[USER GOAL] Render 30s Reel", "fallback");
const p3 = parseAutoRouteOutput("Just a raw rewritten prompt without route header", "Sirf script likh do, video mat banana");
const guide = buildTrainingGuide();

assert("parser p1", p1.routedTarget === "ANALYZE" && p1.upgradedBody.includes("Inspect URL") && p1.parsedExplicitRoute, p1);
assert("parser p2", p2.routedTarget === "VIDEO" && p2.upgradedBody.includes("Render 30s Reel") && p2.parsedExplicitRoute, p2);
assert("parser p3", p3.routedTarget === "ANALYZE" && p3.parsedExplicitRoute === false, p3);
assert(
  "guide v3 sections",
  guide.includes("MUTUALLY EXCLUSIVE ROUTING MATRIX") &&
    guide.includes("ROUTE: ANALYZE") &&
    guide.includes("USER INTENT IS SACRED"),
  "missing v3 sections"
);

// Zero-loss composition check: exact user text MUST appear verbatim above the execution brief
const rawReq = "Class 10 Ch 8 trig 12 min video, zyada character daalo, Nano Banana 3 only, mute Veo SFX";
const brief = "[USER GOAL]\nProduce Ch 8 Trigonometry documentary.";
const composed = composeLosslessPrompt(rawReq, brief);
assert(
  "composeLosslessPrompt verbatim preservation",
  composed.includes("[USER'S EXACT REQUEST") &&
    composed.indexOf(rawReq) !== -1 &&
    composed.indexOf(rawReq) < composed.indexOf(brief),
  composed
);

// Structured prompt pass-through detection
const detailedPrompt = [
  "ONLY write the Stage 1 viral script first — DO NOT generate images yet.",
  "Read ./VIRAL_SCRIPT_PLAYBOOK.md and ./FLOW_AGENTS.md first.",
  "1. Cover 100% of Chapter 8 Trigonometry with 1852 Mt. Everest mystery hook.",
  "2. Tag every 8s beat as [FLOW_STORY | FAST], [TELEMETRY_CUTIN], or [MANIM_3D_PROOF].",
].join("\n");
assert("isAlreadyDetailedPrompt true on structured prompt", isAlreadyDetailedPrompt(detailedPrompt) === true);
assert("isAlreadyDetailedPrompt false on casual short prompt", isAlreadyDetailedPrompt("make class 10 trig script") === false);

// Full-file dynamic FLOW_AGENTS.md parsing (even when voiced hook appears past char 2200!)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-v3-test-"));
try {
  const filler = "x".repeat(3000);
  fs.writeFileSync(
    path.join(tmpDir, "FLOW_AGENTS.md"),
    `# Test (` + "`TEST_3D_MANIM_V12_LOCKED`" + `)\nHandle: @RivaanshPrepMaths\nNano Banana 3\nStylized 3D\nSpatial Telemetry\nManim Community\nSmart Credit Hybrid\n${filler}\n100% single ElevenLabs Narrator\n`,
    "utf8"
  );
  fs.writeFileSync(path.join(tmpDir, "CLASS_10_MATH_ROADMAP.md"), "# Roadmap\n", "utf8");
  const hint = buildDynamicFlowOverrideHint(tmpDir);
  assert(
    "buildDynamicFlowOverrideHint reads full file accurately",
    hint.includes("TEST_3D_MANIM_V12_LOCKED") &&
      hint.includes("@RivaanshPrepMaths") &&
      hint.includes("Nano Banana 3") &&
      !hint.includes("Nano Banana 2.1") &&
      hint.includes("MANIM_3D_PROOF") &&
      hint.includes("100% ElevenLabs 1.0x") &&
      hint.includes("CLASS_10_MATH_ROADMAP.md"),
    hint
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`GOLDEN_SUITE_FAILED: ${failed}/${total}`);
  process.exit(1);
}
console.log(`GOLDEN_ROUTER_SUITE_PASSED (${total}/${total} checks, version=${PROMPT_ENGINEER_VERSION})`);
