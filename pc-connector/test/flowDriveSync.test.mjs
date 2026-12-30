import test from "node:test";
import assert from "node:assert/strict";
import { classifyStoryAssetSubPath } from "../src/flowDriveSync.js";

test("classifyStoryAssetSubPath organizes all story assets into clean per-video folders", () => {
  assert.equal(classifyStoryAssetSubPath("ingredients/char_ramesh.jpg"), "01_Characters");
  assert.equal(classifyStoryAssetSubPath("ingredients/char_dadi_kamla_judge.png"), "01_Characters");
  assert.equal(classifyStoryAssetSubPath("ingredients/env_ramesh_dhaba.jpg"), "02_Environments");
  assert.equal(classifyStoryAssetSubPath("qa/qa_characters_env.jpg"), "03_QA_Sheets");
  assert.equal(classifyStoryAssetSubPath("qa/qa_s01_starts.jpg"), "03_QA_Sheets");
  assert.equal(classifyStoryAssetSubPath("ingredients/s01_p01_start.jpg"), "04_Start_Frames/Scene_01");
  assert.equal(classifyStoryAssetSubPath("ingredients/s12_p06_start.jpg"), "04_Start_Frames/Scene_12");
  assert.equal(classifyStoryAssetSubPath("ingredients/extra_prop_ref.jpg"), "04_Start_Frames");
  assert.equal(classifyStoryAssetSubPath("script.md"), "05_Script_&_Bible");
  assert.equal(classifyStoryAssetSubPath("bible.json"), "05_Script_&_Bible");
  assert.equal(classifyStoryAssetSubPath("production_manifest.json"), "05_Script_&_Bible");
  assert.equal(classifyStoryAssetSubPath("final/Brainora_Thumbnail_16x9.jpg"), "06_Final_Video");
  assert.equal(classifyStoryAssetSubPath("thumbnails/Rivaansh_Katha_World_Thumbnail_Pro_16x9.jpg"), "06_Final_Video");

  // Master Continuity v4 naming: CH00/CH01, LOC01, sXX_master_ref01, EP##_SC##_SH##_AR/BR/MG, qa/rejected, subtitles/*.srt
  assert.equal(classifyStoryAssetSubPath("ingredients/CH00_Master_Character_Reference_Sheet.png"), "01_Characters");
  assert.equal(classifyStoryAssetSubPath("ingredients/CH01_Natasha_Trivedi.png"), "01_Characters");
  assert.equal(classifyStoryAssetSubPath("ingredients/LOC02_Natasha_Bedroom_Day.png"), "02_Environments");
  assert.equal(classifyStoryAssetSubPath("ingredients/s01_master_ref01.png"), "04_Start_Frames/Scene_01");
  assert.equal(classifyStoryAssetSubPath("ingredients/EP01_SC03_SH02_AR - Dialogue.png"), "04_Start_Frames/Scene_03");
  assert.equal(classifyStoryAssetSubPath("qa/rejected/bad_ots_01.png"), "03_QA_Sheets/Rejected");
  assert.equal(classifyStoryAssetSubPath("subtitles/EP01_Hinglish_Single_Line_CutToCut.srt"), "05_Script_&_Bible");
  assert.equal(classifyStoryAssetSubPath("EP01_Single_Line.srt"), "05_Script_&_Bible");

  // Linked 9:16 Shorts: images/scripts/SRTs go to 07_Linked_Shorts/<short_slug>,
  // while final .mp4 videos are ignored here so mediaWatcher.js handles DB registration + Drive upload + chat card!
  assert.equal(classifyStoryAssetSubPath("shorts/short_02_salary_63da_studio/script.md"), "07_Linked_Shorts/short_02_salary_63da_studio");
  assert.equal(classifyStoryAssetSubPath("shorts/short_02_salary_63da_studio/qa/qa_master_12frames.jpg"), "07_Linked_Shorts/short_02_salary_63da_studio");
  assert.equal(classifyStoryAssetSubPath("shorts/short_02_salary_63da_studio/final/Brainora_Short02_9x16.jpg"), "07_Linked_Shorts/short_02_salary_63da_studio");
  assert.equal(classifyStoryAssetSubPath("shorts/short_02_salary_63da_studio/final/Brainora_Short02_9x16.mp4"), null);
  assert.equal(classifyStoryAssetSubPath("shorts/short_02_salary_63da_studio/raw/a_roll/s01_p01.mp4"), null);

  // Non-deliverable/temp/dot files must be ignored
  assert.equal(classifyStoryAssetSubPath(".drive-sync-state.json"), null);
  assert.equal(classifyStoryAssetSubPath("clips/s01_p01.mp4"), null);
  assert.equal(classifyStoryAssetSubPath("build/scene01_tmp.mp4"), null);
  assert.equal(classifyStoryAssetSubPath("final/Master_Video.mp4"), null);
});
