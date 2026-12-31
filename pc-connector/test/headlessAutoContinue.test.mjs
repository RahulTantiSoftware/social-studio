import test from "node:test";
import assert from "node:assert/strict";
import { detectPrematureMidWorkPause } from "../src/agyRunner.js";

test("detectPrematureMidWorkPause catches real Flow wave & QA regeneration pauses", () => {
  const realMsg1 =
    "20/40 free 2K Nano Banana 3 images are downloaded and visually passed QA. Waves 3A (s06-s08) & 3B (s09-s11) are generating in parallel now; checking back in ~50s.";
  const r1 = detectPrematureMidWorkPause(realMsg1);
  assert.equal(r1.shouldContinue, true);
  assert.equal(r1.delaySec, 50);

  const realMsg2 =
    "Caught 4 minor character swaps during 7-point continuity QA (s06_p01, s06_p05, s08_p05, s12_p01 swapped Aarav <-> Sharma Ji); all 4 were quarantined in qa/rejected/ and are regenerating cleanly in isolated 0-credit Nano Banana 3 _v2 waves. Checking back in ~40s to verify the 4 replacements and present Stage 3 review.";
  const r2 = detectPrematureMidWorkPause(realMsg2);
  assert.equal(r2.shouldContinue, true);
  assert.equal(r2.delaySec, 40);

  const realMsg3 =
    "The V4 render is running. I'll check the output and the QA sheet when it finishes.";
  const r3 = detectPrematureMidWorkPause(realMsg3);
  assert.equal(r3.shouldContinue, true);
  assert.equal(r3.delaySec, 30);
});

test("detectPrematureMidWorkPause NEVER auto-continues on Stage 3 human approval, login, credits, or completed video", () => {
  const stage3Review =
    "Stage 3 Review is ready! All 40/40 Nano Banana 3 images passed 7-point QA and are archived in qa/. Please review and reply 'Approve' to begin Stage 4 paid video rendering.";
  assert.equal(detectPrematureMidWorkPause(stage3Review).shouldContinue, false);

  const loginGate =
    "Google Flow requires login — please sign in via http://127.0.0.1:6080 and let me know.";
  assert.equal(detectPrematureMidWorkPause(loginGate).shouldContinue, false);

  const creditsBlocked =
    "Insufficient Studio Credits to run Stage 4 video waves. Please top up credits.";
  assert.equal(detectPrematureMidWorkPause(creditsBlocked).shouldContinue, false);

  const videoReady =
    "Video ready and uploaded to Google Drive! Title, Description & Tags are below.";
  assert.equal(detectPrematureMidWorkPause(videoReady).shouldContinue, false);
});
