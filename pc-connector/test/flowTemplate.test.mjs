import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { buildProductionFlowAgentsMd, seedMasterContinuityKit } from "../src/agyRunner.js";
import { isIgnoredVideoName } from "../src/mediaWatcher.js";
import { isAlreadyDetailedPrompt, heuristicRouteForPrompt } from "../src/promptEngineer.js";

test("buildProductionFlowAgentsMd produces style-agnostic, brand-locked universal Flow constitution", () => {
  const md = buildProductionFlowAgentsMd({
    brand: "Nova 3D Cinema",
    username: "nova3d",
    contentNiche: "3D Pixar Sci-Fi & Mythology Stories",
    targetDir: "/workspace/Nova_3D_Cinema",
  });

  // Brand lock & zero legacy/foreign channel leaks
  assert.match(md, /Nova 3D Cinema/);
  assert.match(md, /Nova_3D_Cinema_<Video_Title>_16x9\.mp4/);
  assert.doesNotMatch(md, /brainora/i);
  assert.doesNotMatch(md, /rivaansh katha world/i);

  // Style-agnostic: explicitly supports 2D, 3D, Photorealistic, Anime, Documentary, Original IP
  assert.match(md, /STYLE-AGNOSTIC VISUAL DIRECTION/);
  assert.match(md, /2D Cartoon/i);
  assert.match(md, /3D Pixar\/Disney CGI/i);
  assert.match(md, /Photorealistic Cinematic/i);
  assert.match(md, /Anime/i);
  assert.match(md, /Original Brand IP/i);

  // Permanent Instant-0:00 Broadcast Structure (Instant Frame-1 Viral Hook -> Untouched Full Story + End-Card -> Linked Shorts Funnel)
  assert.match(md, /Zone 1.*Instant.*0:00.*Dedicated Viral Hook.*hook_p01/i);
  assert.match(md, /NEVER put a static 4-second Disclaimer screen at `0:00`/i);
  assert.match(md, /Zone 2.*Untouched Full Story/i);
  assert.match(md, /Zone 3.*Linked `9:16` Discovery Shorts Funnel/i);
  assert.match(md, /Closing End-Card/i);

  // 4-Stage Pipeline, Nano Banana 3 (Stage 2), Nano Banana Pro (Thumbnails ONLY), Dual-Tab 720p/1080p Batching, SFX_FOLEY_V2, sXX_pYY renaming, QA & LUFS broadcast specs
  assert.match(md, /Nano Banana 3/);
  assert.match(md, /Nano Banana Pro/);
  assert.match(md, /YouTube Thumbnails ONLY/i);
  assert.match(md, /SOCIAL_STUDIO_FLOW_DOWNLOAD_QUALITY/);
  assert.match(md, /720p Original size/i);
  assert.match(md, /1080p` HD/i);
  assert.match(md, /SFX_FOLEY_V2/);
  assert.match(md, /7-Point Character, Word-by-Word & Rich World Density Checklist/);
  assert.match(md, /Dual-Tab Parallel Google Flow Agent Side-Panel Video Batching/);
  assert.match(md, /sXX_pYY/);
  assert.match(md, /gt\(scene,0\.35\)/);
  assert.match(md, /-16.*-14 LUFS/);
  assert.match(md, /0-CREDIT REMASTER/i);
  assert.match(md, /STAGE 3.*MANDATORY USER REVIEW STOP/i);

  // Master Continuity v4: 2-tier CH00/CH01 + LOC01, sXX_master_ref01, _AR/_BR/_MG, studio-qc-grid, studio-audio-fetch, studio-srt-gen
  assert.match(md, /CH00_Master_Character_Reference_Sheet\.png/);
  assert.match(md, /LOC01\.\.N/);
  assert.match(md, /sXX_master_ref01\.png/);
  assert.match(md, /studio-qc-grid check/);
  assert.match(md, /studio-audio-fetch bgm/);
  assert.match(md, /studio-srt-gen/);
});

test("seedMasterContinuityKit creates Day-1 studio folder scaffold and ignores raw EP##_SC##_SH## shots", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-mc-v4-"));
  try {
    seedMasterContinuityKit(tmpDir, "google_flow");
    const shared = path.join(tmpDir, "google_flow", "_shared_assets");
    assert.ok(fs.existsSync(path.join(shared, "00_Production_Assets", "MASTER_CONTINUITY_CHECKLIST.md")));
    assert.ok(fs.existsSync(path.join(shared, "01_Character_Portraits")));
    assert.ok(fs.existsSync(path.join(shared, "02_Character_Reference_Sheets")));
    assert.ok(fs.existsSync(path.join(shared, "03_Location_References")));
    assert.equal(isIgnoredVideoName("EP01_SC02_SH01_AR - Dialogue.mp4"), true);
    assert.equal(isIgnoredVideoName("Social_Studio_Canva_EP01_9x16.mp4"), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("promptEngineer preserves [STUDIO_TEMPLATE_CONTRACT] zero-loss and honors explicit route locks", () => {
  const analyzeContract = [
    '[STUDIO_TEMPLATE_CONTRACT id="flow-16x9-story" studio="FLOW" v=1 route="ANALYZE" downloadQuality="720P"]',
    "Write a 12-minute 16:9 Hindi documentary script on Haunted Howrah Station (0 credits).",
  ].join("\n");

  const videoContract = [
    '[STUDIO_TEMPLATE_CONTRACT id="motion-viral-short" studio="MOTION" v=1 route="VIDEO"]',
    "Create a 45s 9:16 high-retention Hindi Short explaining how Indian Railways tracks handle summer heat.",
  ].join("\n");

  assert.equal(isAlreadyDetailedPrompt(analyzeContract), true);
  assert.equal(isAlreadyDetailedPrompt(videoContract), true);
  assert.equal(heuristicRouteForPrompt(analyzeContract), "ANALYZE");
  assert.equal(heuristicRouteForPrompt(videoContract), "VIDEO");
});
