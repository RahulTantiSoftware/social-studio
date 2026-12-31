import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildProductionAgentsMd } from "../src/agyRunner.js";
import { buildFlowProgressSnapshot } from "../src/flowProgressWatcher.js";
import { classifyStoryAssetSubPath } from "../src/flowDriveSync.js";
import {
  classifyVideoStudioOwner,
  isAlreadySyncedLegacyShortMp4,
  pickLatestVideoPerFolder,
} from "../src/mediaWatcher.js";
import {
  clearFlowTurnBudget,
  evaluateFlowSceneGate,
  getFlowTurnStatus,
  registerFlowTurnBudget,
} from "../src/flowProxy.js";
import {
  calculateMotionTurnCharge,
  estimateCreditsForPayload,
} from "../src/ttsProxy.js";

test("buildProductionAgentsMd enforces 4-stage Motion Studio pipeline, live manifest & permanent previews", () => {
  const md = buildProductionAgentsMd({
    brand: "RivaanshPrep Official",
    username: "rivaanshprep",
    contentNiche: "EdTech & Government Exam Motion Reels",
    targetDir: "/workspace/RivaanshPrep",
  });

  assert.match(md, /RivaanshPrep Official/);
  assert.match(md, /\.\/motion_studio\/<YYYY-MM>_<video_slug>\//);
  assert.match(md, /"studio_scope": "MOTION"/);
  assert.match(md, /STAGE 1 — Script, Visual Theme Bible & Live Manifest/);
  assert.match(md, /STAGE 2 — Visual Engine Selection/);
  assert.match(md, /ENGINE A — PURE-3D BLENDER 4\.5 CINEMA/);
  assert.match(md, /ENGINE B — 2D Editorial Motion Graphics ONLY.*`Nano Banana 3`/);
  assert.match(md, /HyperFrames \+ GSAP/);
  assert.match(md, /SFX_FOLEY_V2/);
  assert.match(md, /STAGE 3 — Review Gate/);
  assert.match(md, /STAGE 4 — Reusable Voiceover, Word-Synced Motion Render/);
  assert.match(md, /audio\/voice_dry_reusable\.m4a/);
  assert.match(md, /qa\/qa_master_12frames\.jpg/);
  assert.match(md, /NEVER delete `ingredients\/`, `qa\/`, or `audio\/`/);
  assert.match(md, /-16.*-14 LUFS/);
  assert.match(md, /studio-pause-cut audio/);
  assert.match(md, /auto-editor/);
  assert.match(md, /0\.02s–0\.05s/);
  assert.match(md, /0\.6s–1\.2s/);
  assert.match(md, /`40–55\+` kinetic events/);
});

test("buildFlowProgressSnapshot isolates Motion Studio and Google Flow manifests inside the same workspace", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ss-motion-flow-iso-"));
  try {
    // 1. Create a Google Flow project inside ./google_flow/
    const flowDir = path.join(tmpRoot, "google_flow", "2026-12_flow_story");
    fs.mkdirSync(path.join(flowDir, "ingredients"), { recursive: true });
    fs.mkdirSync(path.join(flowDir, "qa"), { recursive: true });
    fs.writeFileSync(path.join(flowDir, "ingredients", "char_hero.jpg"), "fakejpg");
    fs.writeFileSync(path.join(flowDir, "qa", "qa_s01_starts.jpg"), "fakejpg");
    fs.writeFileSync(
      path.join(flowDir, "production_manifest.json"),
      JSON.stringify({
        story_slug: "2026-12_flow_story",
        title_hi: "Flow Story",
        format: "16:9 (1920x1080, 30fps)",
        model: "VEO_3_1_LITE",
        total_scenes_planned: 2,
        total_parts_planned: 2,
        scenes: {
          scene_01: {
            title: "Opening Village",
            parts: {
              s01_p01: { status: "completed", spoken_hindi: "Line 1" },
            },
          },
        },
      })
    );

    // 2. Create a Motion Studio project inside ./motion_studio/ in the EXACT SAME workspace
    const motionDir = path.join(tmpRoot, "motion_studio", "2026-12_ssc_cgl_reel");
    fs.mkdirSync(path.join(motionDir, "ingredients"), { recursive: true });
    fs.mkdirSync(path.join(motionDir, "qa"), { recursive: true });
    fs.writeFileSync(path.join(motionDir, "ingredients", "char_mentor.jpg"), "fakejpg");
    fs.writeFileSync(path.join(motionDir, "ingredients", "s01_p01_start.jpg"), "fakejpg");
    fs.writeFileSync(path.join(motionDir, "qa", "qa_master_12frames.jpg"), "fakejpg");
    fs.writeFileSync(
      path.join(motionDir, ".drive-sync-state.json"),
      JSON.stringify({
        videoFolderId: "drvFolderMotion1",
        videoFolderUrl: "https://drive.google.com/drive/folders/drvFolderMotion1",
        files: {
          "qa/qa_master_12frames.jpg": { fileId: "drvQaMaster123456" },
        },
      })
    );
    fs.writeFileSync(
      path.join(motionDir, "production_manifest.json"),
      JSON.stringify({
        studio_scope: "MOTION",
        story_slug: "2026-12_ssc_cgl_reel",
        title_hi: "SSC CGL 2026 Strategy",
        format: "9:16 (1080x1920, 30fps)",
        model: "REMOTION_MANIM",
        total_scenes_planned: 1,
        total_parts_planned: 2,
        scenes: {
          scene_01: {
            title: "Hook & Breakdown",
            parts: {
              s01_p01: { status: "completed", spoken_hindi: "पहली लाइन" },
              s01_p02: { status: "in_progress", spoken_hindi: "दूसरी लाइन" },
            },
          },
        },
      })
    );

    const motionSnap = buildFlowProgressSnapshot(tmpRoot, "base123", true, "MOTION");
    const flowSnap = buildFlowProgressSnapshot(tmpRoot, "flow-video-base123", false, "FLOW");

    assert.ok(motionSnap, "Motion snapshot should be built");
    assert.equal(motionSnap.studioScope, "MOTION");
    assert.equal(motionSnap.conversationId, "base123");
    assert.equal(motionSnap.storySlug, "2026-12_ssc_cgl_reel");
    assert.equal(motionSnap.steps.length, 6);
    assert.equal(motionSnap.completedParts, 1);
    assert.equal(motionSnap.activeParts, 1);
    assert.equal(motionSnap.driveSync?.videoFolderUrl, "https://drive.google.com/drive/folders/drvFolderMotion1");
    assert.ok(
      motionSnap.qaSheets.some((q) => q.driveFileId === "drvQaMaster123456"),
      "Motion QA sheet should hydrate Drive file ID for fast preview"
    );

    assert.ok(flowSnap, "Flow snapshot should be built");
    assert.equal(flowSnap.studioScope, "FLOW");
    assert.equal(flowSnap.conversationId, "flow-video-base123");
    assert.equal(flowSnap.storySlug, "2026-12_flow_story");
    assert.equal(flowSnap.steps.length, 7);
    assert.notEqual(flowSnap.storySlug, motionSnap.storySlug);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("classifyStoryAssetSubPath maps Motion Studio previews, QA sheets & thumbnails cleanly", () => {
  assert.equal(classifyStoryAssetSubPath("ingredients/char_mentor.jpg"), "01_Characters");
  assert.equal(classifyStoryAssetSubPath("ingredients/env_studio.png"), "02_Environments");
  assert.equal(classifyStoryAssetSubPath("qa/qa_master_12frames.jpg"), "03_QA_Sheets");
  assert.equal(classifyStoryAssetSubPath("ingredients/s01_p02_start.jpg"), "04_Start_Frames/Scene_01");
  assert.equal(classifyStoryAssetSubPath("previews/scene_01_card.jpg"), "04_Start_Frames");
  assert.equal(classifyStoryAssetSubPath("production_manifest.json"), "05_Script_&_Bible");
  assert.equal(classifyStoryAssetSubPath("output/poster.jpg"), "06_Final_Video");
  assert.equal(classifyStoryAssetSubPath("build/temp.jpg"), null);
});

test("pickLatestVideoPerFolder discovers motion_studio/<slug>/output/*.mp4 ONLY for Motion chats and isolates google_flow", () => {
  const tmpRoot = fs.mkdtempSync(path.join(process.cwd(), "zz-motion-watch-"));
  try {
    const motionOut = path.join(tmpRoot, "motion_studio", "2026-12_police_ranks", "output");
    const flowFinal = path.join(tmpRoot, "google_flow", "2026-12_biryani", "final");
    fs.mkdirSync(motionOut, { recursive: true });
    fs.mkdirSync(flowFinal, { recursive: true });

    const motionMp4 = path.join(motionOut, "BrainoraSP_Indian_Police_Ranks_Salary_v2_9x16.mp4");
    const flowMp4 = path.join(flowFinal, "Story_16x9.mp4");
    fs.writeFileSync(motionMp4, Buffer.alloc(4096, 1));
    fs.writeFileSync(flowMp4, Buffer.alloc(4096, 2));

    const motionFound = pickLatestVideoPerFolder([], [tmpRoot], { isFlowConv: false });
    const flowFound = pickLatestVideoPerFolder([], [tmpRoot], { isFlowConv: true });

    assert.deepEqual(motionFound, [path.normalize(motionMp4)]);
    assert.deepEqual(flowFound, [path.normalize(flowMp4)]);
    assert.equal(
      classifyVideoStudioOwner(motionMp4, { hasFlowSibling: true, cwd: tmpRoot }),
      "MOTION"
    );
    assert.equal(
      classifyVideoStudioOwner(flowMp4, { hasFlowSibling: true, cwd: tmpRoot }),
      "FLOW"
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("pickLatestVideoPerFolder auto-discovers nested linked Shorts in google_flow/*/shorts/*/final and motion_studio/*/shorts/*/output", () => {
  const tmpRoot = fs.mkdtempSync(path.join(process.cwd(), "zz-nested-shorts-watch-"));
  try {
    const flowStory = path.join(tmpRoot, "google_flow", "2026-12_rrb_group_d_cen10_2026");
    const flowShortFinal = path.join(flowStory, "shorts", "short_02_salary_63da_studio", "final");
    const flowShortClips = path.join(flowStory, "shorts", "short_02_salary_63da_studio", "clips");
    const motionShortOut = path.join(
      tmpRoot,
      "motion_studio",
      "2026-12_railways_long",
      "shorts",
      "short_01_hook",
      "output"
    );
    fs.mkdirSync(flowShortFinal, { recursive: true });
    fs.mkdirSync(flowShortClips, { recursive: true });
    fs.mkdirSync(motionShortOut, { recursive: true });

    const flowShortMp4 = path.join(
      flowShortFinal,
      "BrainoraCareers_RRB_Group_D_2027_Salary_63DA_Studio_Short02_9x16.mp4"
    );
    const flowRawClip = path.join(flowShortClips, "s01_p01.mp4");
    const motionShortMp4 = path.join(motionShortOut, "Brainora_Railways_Short01_9x16.mp4");
    fs.writeFileSync(flowShortMp4, Buffer.alloc(4096, 3));
    fs.writeFileSync(flowRawClip, Buffer.alloc(4096, 4));
    fs.writeFileSync(motionShortMp4, Buffer.alloc(4096, 5));

    const flowFound = pickLatestVideoPerFolder([], [tmpRoot], { isFlowConv: true });
    const motionFound = pickLatestVideoPerFolder([], [tmpRoot], { isFlowConv: false });

    assert.deepEqual(flowFound, [path.normalize(flowShortMp4)]);
    assert.deepEqual(motionFound, [path.normalize(motionShortMp4)]);
    assert.equal(
      classifyVideoStudioOwner(flowShortMp4, { hasFlowSibling: true, cwd: tmpRoot }),
      "FLOW"
    );
    assert.equal(
      classifyVideoStudioOwner(motionShortMp4, { hasFlowSibling: true, cwd: tmpRoot }),
      "MOTION"
    );

    // Legacy Short dedup guard: brand-new Short returns false; exact legacy state match returns true
    const st = fs.statSync(flowShortMp4);
    assert.equal(isAlreadySyncedLegacyShortMp4(flowShortMp4, st), false);
    fs.writeFileSync(
      path.join(flowStory, ".drive-sync-state.json"),
      JSON.stringify({
        files: {
          "shorts/short_02_salary_63da_studio/final/BrainoraCareers_RRB_Group_D_2027_Salary_63DA_Studio_Short02_9x16.mp4": {
            fileId: "1ywfNzgal6nX4yrpIOiWPt76RQ5Lz40Oz",
            size: st.size,
            mtimeMs: Math.floor(st.mtimeMs),
          },
        },
      })
    );
    assert.equal(isAlreadySyncedLegacyShortMp4(flowShortMp4, st), true);
    // Re-rendered version (different size) must auto-upload immediately!
    assert.equal(isAlreadySyncedLegacyShortMp4(flowShortMp4, { size: st.size + 128, mtimeMs: st.mtimeMs }), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Flow imageOnly fallback mode enforces 0 video credits and hard-blocks paid Veo video endpoints", () => {
  const token = "test-motion-img-only-token";
  try {
    registerFlowTurnBudget(token, {
      enabled: true,
      imageOnly: true,
      remainingCredits: 50000,
      unlimited: true,
      creditsPerScene: 500,
      maxScenes: 10,
      cwd: process.cwd(),
    });
    const budget = getFlowTurnStatus(token);
    assert.ok(budget);
    assert.equal(budget.enabled, true);
    assert.equal(budget.imageOnly, true);
    assert.equal(budget.generationMode, "IMAGE_ONLY");
    assert.equal(budget.creditsPerScene, 0);
    assert.equal(budget.maxScenes, 0);

    const gate = evaluateFlowSceneGate(budget);
    assert.equal(gate.allowed, false);
    assert.equal(gate.status, 403);
    assert.equal(gate.code, "FLOW_IMAGE_ONLY_MODE");
  } finally {
    clearFlowTurnBudget(token);
  }
});

test("Motion Hybrid Flow budget enforces Omni 1.2 Flash Text-to-Video and strict 1-5 clip limit even for unlimited/admin", () => {
  const token = "test-motion-hybrid-flow-token";
  try {
    registerFlowTurnBudget(token, {
      enabled: true,
      imageOnly: false,
      hybridMotion: true,
      model: "OMNI_1_2_FLASH",
      modelLabel: "Omni 1.2 Flash",
      generationMode: "TEXT_TO_VIDEO",
      creditsPerScene: 750,
      remainingCredits: 100000,
      unlimited: true,
      maxScenes: 5,
      cwd: process.cwd(),
    });
    const budget = getFlowTurnStatus(token);
    assert.ok(budget);
    assert.equal(budget.hybridMotion, true);
    assert.equal(budget.model, "OMNI_1_2_FLASH");
    assert.equal(budget.generationMode, "TEXT_TO_VIDEO");
    assert.equal(budget.maxScenes, 5);

    assert.equal(evaluateFlowSceneGate(budget).allowed, true);
    budget.scenesGenerated = 5;
    const capGate = evaluateFlowSceneGate(budget);
    assert.equal(capGate.allowed, false);
    assert.equal(capGate.status, 429);
    assert.equal(capGate.code, "FLOW_TURN_SCENE_LIMIT");
  } finally {
    clearFlowTurnBudget(token);
  }
});

test("buildFlowProgressSnapshot groups top-level manifest.parts[] and populates spoken_hi script lines under scenes", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ss-flow-flat-parts-"));
  try {
    const proj = path.join(tmpRoot, "google_flow", "2026-12_ch8_demo");
    fs.mkdirSync(path.join(proj, "ingredients"), { recursive: true });
    fs.writeFileSync(path.join(proj, "ingredients", "hook_p01_start.jpg"), "fakejpg");
    fs.writeFileSync(
      path.join(proj, "production_manifest.json"),
      JSON.stringify({
        studio_scope: "GOOGLE_FLOW",
        story_slug: "2026-12_ch8_demo",
        title_hi: "Trigonometry Ch 8",
        total_scenes_planned: 2,
        total_parts_planned: 3,
        scenes: [
          { scene_id: "hook", title: "Hook", parts_count: 1 },
          { scene_id: "scene_01", title: "Scene 01", parts_count: 2 },
        ],
        parts: [
          {
            id: "hook_p01",
            section: "Hook",
            part: "H.1",
            time_range: "0:00–0:08",
            pillar: "FLOW_STORY | FAST",
            spoken_hi: "माउंट एवरेस्ट कैसे नापा गया?",
            start_frame: "ingredients/hook_p01_start.jpg",
            status: "pending",
          },
          {
            id: "s01_p01",
            section: "Scene 01",
            part: "1.1",
            time_range: "0:08–0:16",
            pillar: "FLOW_STORY | LITE",
            spoken_hi: "तब न कोई सैटेलाइट था।",
            status: "pending",
          },
          {
            id: "s01_p02",
            section: "Scene 01",
            part: "1.2",
            time_range: "0:16–0:24",
            pillar: "TELEMETRY_CUTIN",
            spoken_hi: "इसी जादू का नाम है ट्रिग्नोमेट्री।",
            status: "pending",
          },
        ],
      })
    );

    const snap = buildFlowProgressSnapshot(tmpRoot, { studioScope: "FLOW" });
    assert.ok(snap);
    assert.equal(snap.scenes.length, 2);
    assert.equal(snap.scenes[0].sceneNumber, 0);
    assert.equal(snap.scenes[0].parts.length, 1);
    assert.equal(snap.scenes[0].parts[0].spokenHindi, "माउंट एवरेस्ट कैसे नापा गया?");
    assert.equal(snap.scenes[0].parts[0].tag, "FLOW_STORY | FAST");
    assert.equal(snap.scenes[1].sceneNumber, 1);
    assert.equal(snap.scenes[1].parts.length, 2);
    assert.equal(snap.scenes[1].parts[1].spokenHindi, "इसी जादू का नाम है ट्रिग्नोमेट्री।");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Linked 9:16 Shorts inside google_flow/<slug>/shorts/ are discovered, linked to parent long video, and non-MP4 assets classified to 07_Linked_Shorts on Drive", () => {
  // Final .mp4 files inside shorts/ are uploaded by mediaWatcher.js (not flowDriveSync) so they register in DB & post chat cards immediately!
  assert.equal(classifyStoryAssetSubPath("shorts/teaser_01_everest_9x16.mp4"), null);
  assert.equal(classifyStoryAssetSubPath("shorts/short_01/ch8_short01_9x16.mp4"), null);
  assert.equal(classifyStoryAssetSubPath("shorts/short_01/qa/preview.jpg"), "07_Linked_Shorts/short_01");
  assert.equal(classifyStoryAssetSubPath("shorts/shorts_4_scripts.md"), "07_Linked_Shorts");
  assert.equal(classifyStoryAssetSubPath("shorts/short_01/build/temp.mp4"), null);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ss-flow-linked-shorts-"));
  try {
    const proj = path.join(tmpRoot, "google_flow", "2026-12_ch8_trig");
    fs.mkdirSync(path.join(proj, "shorts", "short_01", "qa"), { recursive: true });
    fs.writeFileSync(path.join(proj, "shorts", "teaser_01_everest_9x16.mp4"), "fake-mp4-data");
    fs.writeFileSync(path.join(proj, "shorts", "shorts_4_scripts.md"), "# 4 Scripts\n");
    fs.writeFileSync(path.join(proj, "shorts", "short_01", "script.md"), "# Short 1\n");
    fs.writeFileSync(path.join(proj, "shorts", "short_01", "qa", "preview.jpg"), "fake-jpg");
    fs.writeFileSync(
      path.join(proj, "production_manifest.json"),
      JSON.stringify({
        studio_scope: "GOOGLE_FLOW",
        story_slug: "2026-12_ch8_trig",
        title_hi: "Class 10 Trigonometry Part 1",
        youtube_video_id: "ytCh8LongId",
        scenes: [{ scene_id: "scene_01", title: "Scene 01", parts: [] }],
      })
    );

    const snap = buildFlowProgressSnapshot(tmpRoot, "flow-video-base1", false, "FLOW");
    assert.ok(snap);
    assert.equal(snap.linkedShortsCount, 2);
    assert.equal(snap.linkedLongYoutubeId, "ytCh8LongId");
    assert.ok(snap.linkedShortsScriptRelPath && snap.linkedShortsScriptRelPath.endsWith("shorts_4_scripts.md"));
    const mp4Short = snap.linkedShorts.find((s) => s.fileName === "teaser_01_everest_9x16.mp4");
    assert.ok(mp4Short);
    assert.equal(mp4Short.status, "done");
    assert.equal(mp4Short.linkedLongTitle, "Class 10 Trigonometry Part 1");
    assert.equal(mp4Short.linkedLongYoutubeId, "ytCh8LongId");
    const scriptShort = snap.linkedShorts.find((s) => s.id === "short_01");
    assert.ok(scriptShort);
    assert.equal(scriptShort.status, "script_ready");
    assert.ok(scriptShort.posterRelPath.endsWith("preview.jpg"));
    assert.equal(snap.availableVideos[0].linkedShortsCount, 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Motion Studio 3-video trial billing applies +100 cr base fee once per Motion video, skips Flow, and estimates eleven_v4 at 0.5x", () => {
  assert.equal(estimateCreditsForPayload("a".repeat(600), "eleven_v4"), 300);
  assert.equal(estimateCreditsForPayload("a".repeat(600), "eleven_multilingual_v2"), 600);

  // First TTS sentence of a new Motion Studio video adds +100 cr base fee once
  const call1 = calculateMotionTurnCharge({
    ttsCredits: 42,
    isFlowConversation: false,
    baseFeeAlreadyCharged: false,
  });
  assert.deepEqual(call1, { ttsCredits: 42, appliedBaseFee: 100, totalCredits: 142 });

  // Subsequent sentences in the same Motion video do NOT re-apply the base fee
  const call2 = calculateMotionTurnCharge({
    ttsCredits: 45,
    isFlowConversation: false,
    baseFeeAlreadyCharged: true,
  });
  assert.deepEqual(call2, { ttsCredits: 45, appliedBaseFee: 0, totalCredits: 45 });

  // Google Flow conversations skip Motion base fee (Flow already bills per-scene)
  const flowCall = calculateMotionTurnCharge({
    ttsCredits: 45,
    isFlowConversation: true,
    baseFeeAlreadyCharged: false,
  });
  assert.deepEqual(flowCall, { ttsCredits: 45, appliedBaseFee: 0, totalCredits: 45 });

  // Exact 3-video check against 1,200 cr trial (600-char 55s Shorts => 300 TTS + 100 base = 400 cr each => 3 videos)
  const perShort = estimateCreditsForPayload("a".repeat(600), "eleven_v4") + 100;
  assert.equal(Math.floor(1200 / perShort), 3);
});
