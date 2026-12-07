import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFlowProgressSnapshot } from "../src/flowProgressWatcher.js";
import { heuristicRouteForPrompt } from "../src/promptEngineer.js";

test("heuristicRouteForPrompt always routes YouTube Thumbnail & Nano Banana Pro requests to VIDEO", () => {
  assert.equal(heuristicRouteForPrompt("Generate high-CTR thumbnail using Nano Banana Pro"), "VIDEO");
  assert.equal(heuristicRouteForPrompt("iski thumnail bana do achhi click wali"), "VIDEO");
  assert.equal(heuristicRouteForPrompt("Redesign YouTube cover for Thandi Me Mutton Biryani"), "VIDEO");
  assert.equal(heuristicRouteForPrompt("Upload thumbnail to YouTube"), "VIDEO");
  // Script-only requests still go to ANALYZE
  assert.equal(heuristicRouteForPrompt("Only script likho, video mat banana"), "ANALYZE");
});

test("buildFlowProgressSnapshot discovers thumbnails, detects Nano Banana Pro vs 2.1, and surfaces newest primaryThumbnail", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ss-flow-thumb-test-"));
  try {
    const storyDir = path.join(tmpRoot, "google_flow", "2026-12_demo_story");
    fs.mkdirSync(path.join(storyDir, "final"), { recursive: true });
    fs.mkdirSync(path.join(storyDir, "thumbnails"), { recursive: true });
    fs.mkdirSync(path.join(storyDir, "qa"), { recursive: true });
    fs.mkdirSync(path.join(storyDir, "ingredients"), { recursive: true });

    const oldThumbPath = path.join(storyDir, "final", "Story_Old_Thumbnail_16x9.jpg");
    const proThumbPath = path.join(storyDir, "final", "Story_Pro_Thumbnail_16x9.jpg");
    fs.writeFileSync(oldThumbPath, Buffer.alloc(12000, 1));
    fs.writeFileSync(proThumbPath, Buffer.alloc(18000, 2));

    // Set deterministic mtimes so Pro thumbnail is strictly newer
    const oldTime = new Date("2026-12-07T05:00:00Z");
    const newTime = new Date("2026-12-07T06:00:00Z");
    fs.utimesSync(oldThumbPath, oldTime, oldTime);
    fs.utimesSync(proThumbPath, newTime, newTime);

    fs.writeFileSync(
      path.join(storyDir, "production_manifest.json"),
      JSON.stringify(
        {
          story_slug: "demo_story",
          title_hi: "डेमो कहानी",
          title_en: "Demo Story",
          total_scenes_planned: 10,
          total_parts_planned: 60,
          status: "completed",
          custom_thumbnail: {
            file: "final/Story_Pro_Thumbnail_16x9.jpg",
            image_model: "NANO_BANANA_PRO",
            image_model_ui_label: "Nano Banana Pro",
            title_hi_on_thumbnail: "चमत्कारी कहानी!",
            resolution: "1920x1080",
            youtube_video_id: "abc123XYZ",
            qa_passed: true,
          },
          thumbnails: [
            {
              file: "final/Story_Old_Thumbnail_16x9.jpg",
              image_model: "NANO_BANANA_2_1",
              resolution: "1920x1080",
            },
          ],
          scenes: {},
        },
        null,
        2
      ),
      "utf8"
    );

    fs.writeFileSync(
      path.join(storyDir, ".drive-sync-state.json"),
      JSON.stringify({
        videoFolderId: "folder-1",
        videoFolderUrl: "https://drive.google.com/drive/folders/folder-1",
        files: {
          "final/Story_Pro_Thumbnail_16x9.jpg": {
            fileId: "drive-file-pro-1",
            subPath: "06_Final_Video",
            mtimeMs: newTime.getTime(),
            size: 18000,
          },
        },
      }),
      "utf8"
    );

    const snap = buildFlowProgressSnapshot(tmpRoot, "flow-video-test-1", false, "FLOW");
    assert.ok(snap, "Expected non-null Flow progress snapshot");
    assert.equal(snap.thumbnails.length, 2);
    assert.ok(snap.primaryThumbnail, "Expected primaryThumbnail to be populated");
    assert.equal(snap.primaryThumbnail.fileName, "Story_Pro_Thumbnail_16x9.jpg");
    assert.equal(snap.primaryThumbnail.imageModel, "Nano Banana Pro");
    assert.equal(snap.primaryThumbnail.titleOnThumbnail, "चमत्कारी कहानी!");
    assert.equal(snap.primaryThumbnail.youtubeVideoId, "abc123XYZ");
    assert.equal(snap.primaryThumbnail.driveFileId, "drive-file-pro-1");
    assert.equal(snap.primaryThumbnail.isPrimary, true);
    assert.equal(snap.thumbnails[1].imageModel, "Nano Banana 2.1");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
