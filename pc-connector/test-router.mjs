import {
  buildTrainingGuide,
  heuristicRouteForPrompt,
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
  ["Create a punchy 30-second 9:16 Hindi Reel on 2.2M views without camera", "VIDEO"],
  ["Ok perfect, make this video", "VIDEO"],
  ["Haan ab iska video bana do", "VIDEO"],
  ["Scene 2 ka color aur text fix kar do, voice wahi rakhna", "VIDEO"],
  ["Improve visual animations and font size keeping same voiceover (0 credits)", "VIDEO"],
  ["UPLOAD VIDEO TASK: Media ID 123", "VIDEO"],
  ["Topic: SSC Maths HCF short", "VIDEO"],
];

let failed = 0;
for (const [input, expected] of cases) {
  const got = heuristicRouteForPrompt(input);
  if (got !== expected) {
    console.error(`FAIL [heuristic]: "${input}" expected=${expected} got=${got}`);
    failed++;
  }
}

const p1 = parseAutoRouteOutput("```\n**ROUTE: ANALYZE**\nInspect URL via yt-dlp\n```", "fallback");
const p2 = parseAutoRouteOutput("ROUTE: VIDEO\n[OBJECTIVE] Render 30s Reel", "fallback");
const p3 = parseAutoRouteOutput("Just a raw rewritten prompt without route header", "Sirf script likh do, video mat banana");
const guide = buildTrainingGuide();

if (p1.routedTarget !== "ANALYZE" || !p1.upgradedBody.includes("Inspect URL") || !p1.parsedExplicitRoute) {
  console.error("FAIL [parser p1]:", p1);
  failed++;
}
if (p2.routedTarget !== "VIDEO" || !p2.upgradedBody.includes("Render 30s Reel") || !p2.parsedExplicitRoute) {
  console.error("FAIL [parser p2]:", p2);
  failed++;
}
if (p3.routedTarget !== "ANALYZE" || p3.parsedExplicitRoute !== false) {
  console.error("FAIL [parser p3]:", p3);
  failed++;
}
if (!guide.includes("MUTUALLY EXCLUSIVE ROUTING MATRIX") || !guide.includes("ROUTE: ANALYZE")) {
  console.error("FAIL [guide]: missing v2 sections");
  failed++;
}

if (failed > 0) {
  console.error("GOLDEN_SUITE_FAILED:", failed);
  process.exit(1);
}
console.log(`GOLDEN_ROUTER_SUITE_PASSED (19/19 checks, version=${PROMPT_ENGINEER_VERSION})`);
