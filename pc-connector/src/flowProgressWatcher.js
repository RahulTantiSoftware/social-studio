import fs from "node:fs";
import path from "node:path";

/**
 * Watches each linked Flow channel's workspace for `production_manifest.json` (and linked
 * `_flow_ingredients/*_bible.json`) and pushes compact, normalized hierarchical progress snapshots
 * (`flow.progress`) to Cloud Server whenever the manifest updates.
 */

const lastSignatureByConv = new Map();

export function resetReportedFlowProgress() {
  lastSignatureByConv.clear();
}

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function normalizeStatus(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "pending";
  if (/(complete|completed|done|ready|passed|finished|success)/i.test(s) && !/partial|4_of_6|preview_/.test(s)) {
    return "done";
  }
  if (/(in_progress|running|rendering|generating|active|working|mixing)/i.test(s)) {
    return "in_progress";
  }
  if (/(fail|error|blocked)/i.test(s)) {
    return "failed";
  }
  return "pending";
}

function parsePartNums(partKey, fallbackScene, fallbackPart) {
  const m = String(partKey || "").match(/s(\d+)[_\-. ]*p(\d+)/i);
  if (m) {
    return { sceneNumber: Number.parseInt(m[1], 10), partNumber: Number.parseInt(m[2], 10) };
  }
  const m2 = String(partKey || "").match(/(\d+)\.(\d+)/);
  if (m2) {
    return { sceneNumber: Number.parseInt(m2[1], 10), partNumber: Number.parseInt(m2[2], 10) };
  }
  return { sceneNumber: fallbackScene, partNumber: fallbackPart };
}

function formatTimeSec(sec) {
  const total = Math.max(0, Math.round(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

const FLOW_ROOT_DIR_NAMES = new Set(["google_flow", "flow_projects", "flow_stories"]);

function findNewestManifestInWorkspace(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return null;
  let best = null;
  const considerManifest = (manifestPath) => {
    if (!fs.existsSync(manifestPath)) return;
    const st = fs.statSync(manifestPath);
    if (!best || st.mtimeMs > best.mtimeMs) {
      best = { manifestPath, mtimeMs: st.mtimeMs };
    }
  };
  try {
    // 1. Check root production_manifest.json
    considerManifest(path.join(cwd, "production_manifest.json"));
    // 2. Check direct subfolders (legacy) AND ./google_flow/<YYYY-MM>_<video_slug>/ (scalable 30+ videos/month!)
    for (const entry of fs.readdirSync(cwd, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || /^(node_modules|output|flow_output|flow_scenes|_flow_ingredients|_ref_assets|scripts|images|motion_graphics_engine|reference_templates)$/i.test(entry.name)) {
        continue;
      }
      const subDir = path.join(cwd, entry.name);
      considerManifest(path.join(subDir, "production_manifest.json"));
      if (FLOW_ROOT_DIR_NAMES.has(entry.name.toLowerCase())) {
        try {
          for (const storyEntry of fs.readdirSync(subDir, { withFileTypes: true })) {
            if (!storyEntry.isDirectory() || storyEntry.name.startsWith(".") || /^_/.test(storyEntry.name)) {
              continue;
            }
            considerManifest(path.join(subDir, storyEntry.name, "production_manifest.json"));
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    return null;
  }
  return best;
}

export function buildFlowProgressSnapshot(cwd, flowConversationId, isTurnRunning = false) {
  const found = findNewestManifestInWorkspace(cwd);
  if (!found) return null;
  const manifest = readJsonSafe(found.manifestPath);
  if (!manifest || typeof manifest !== "object") return null;

  const manifestDir = path.dirname(found.manifestPath);
  const resolveAssetPath = (relOrAbs) => {
    const raw = String(relOrAbs || "").trim();
    if (!raw) return "";
    if (path.isAbsolute(raw)) return raw;
    const fromManifest = path.resolve(manifestDir, raw);
    if (fs.existsSync(fromManifest)) return fromManifest;
    return path.resolve(cwd, raw);
  };
  const toWorkspaceRelPath = (absPath) => {
    if (!absPath || !cwd || !fs.existsSync(absPath)) return "";
    const resolvedCwd = path.resolve(cwd);
    const resolvedFile = path.resolve(absPath);
    const rel = path.relative(resolvedCwd, resolvedFile);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return "";
    return rel.split(path.sep).join("/");
  };
  const getFileMtimeMs = (absPath) => {
    try {
      return absPath && fs.existsSync(absPath) ? Math.floor(fs.statSync(absPath).mtimeMs) : null;
    } catch {
      return null;
    }
  };
  const findIngredientImage = (explicitRef, fallbackBaseName) => {
    if (explicitRef) {
      const resolved = resolveAssetPath(explicitRef);
      if (resolved && fs.existsSync(resolved)) return resolved;
    }
    if (fallbackBaseName) {
      for (const ext of [".jpg", ".jpeg", ".png", ".webp"]) {
        const candidate = path.join(manifestDir, "ingredients", `${fallbackBaseName}${ext}`);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    return "";
  };

  const projectRelDir = toWorkspaceRelPath(manifestDir);
  const bibleRel = manifest.bible_path || manifest.biblePath || "";
  let biblePath = bibleRel ? resolveAssetPath(bibleRel) : "";
  if (!biblePath || !fs.existsSync(biblePath)) {
    const localBible = path.join(manifestDir, "bible.json");
    if (fs.existsSync(localBible)) biblePath = localBible;
  }
  const bible = readJsonSafe(biblePath);

  const refSheetsObj =
    manifest.reference_sheets && typeof manifest.reference_sheets === "object"
      ? manifest.reference_sheets
      : {};

  // Build normalized characters list (with workspace-relative image paths for live UI gallery!)
  const characters = [];
  const seenCharIds = new Set();
  if (bible?.characters && typeof bible.characters === "object") {
    const entries = Array.isArray(bible.characters)
      ? bible.characters.map((c, i) => [c.id || `char_${i + 1}`, c])
      : Object.entries(bible.characters);
    for (const [k, c] of entries) {
      if (!c || typeof c !== "object") continue;
      const sheetKey = c.id || (k.startsWith("char_") ? k : `char_${k}`);
      seenCharIds.add(sheetKey.toLowerCase());
      const sheet = refSheetsObj[sheetKey] || refSheetsObj[k] || null;
      const refPath = sheet?.path || c.reference_sheet || "";
      const absImg = findIngredientImage(refPath, sheetKey);
      const imageRelPath = toWorkspaceRelPath(absImg);
      const imageMtimeMs = getFileMtimeMs(absImg);
      const refExists = Boolean(imageRelPath);
      const status = sheet ? normalizeStatus(sheet.status) : refExists ? "done" : "pending";
      characters.push({
        id: sheetKey,
        nameHi: String(c.name_hi || c.name || k),
        nameEn: String(c.name_en || c.name || k),
        role: String(c.role || ""),
        faceHairLock: String(c.face_and_hair_lock || c.face_lock || ""),
        wardrobeLock: String(c.wardrobe_verbatim_lock || c.wardrobe || ""),
        voiceProfile: String(c.voice_profile_flow || ""),
        forbiddenDrift: Array.isArray(c.forbidden_drift) ? c.forbidden_drift.map(String) : [],
        refPath,
        imageRelPath,
        imageMtimeMs,
        status,
        qaPassed: Boolean(sheet?.qa_passed ?? refExists),
      });
    }
  } else {
    for (const [k, s] of Object.entries(refSheetsObj)) {
      if (!k.toLowerCase().startsWith("char_")) continue;
      seenCharIds.add(k.toLowerCase());
      const absImg = findIngredientImage(s?.path || "", k);
      const imageRelPath = toWorkspaceRelPath(absImg);
      characters.push({
        id: k,
        nameHi: String(s?.name_hi || s?.name_en || k.replace(/^char_/i, "").replace(/_/g, " ")),
        nameEn: String(s?.name_en || k.replace(/^char_/i, "").replace(/_/g, " ")),
        role: "Character",
        faceHairLock: "",
        wardrobeLock: "",
        voiceProfile: "",
        forbiddenDrift: [],
        refPath: s?.path || "",
        imageRelPath,
        imageMtimeMs: getFileMtimeMs(absImg),
        status: normalizeStatus(s?.status),
        qaPassed: Boolean(s?.qa_passed ?? Boolean(imageRelPath)),
      });
    }
  }
  // Also auto-discover any char_*.jpg/png in ingredients/ not listed in bible.json
  const ingredientsDir = path.join(manifestDir, "ingredients");
  if (fs.existsSync(ingredientsDir)) {
    try {
      for (const entry of fs.readdirSync(ingredientsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/^char_.*\.(jpg|jpeg|png|webp)$/i.test(entry.name)) continue;
        const baseId = entry.name.replace(/\.[^.]+$/, "");
        if (seenCharIds.has(baseId.toLowerCase())) continue;
        seenCharIds.add(baseId.toLowerCase());
        const absImg = path.join(ingredientsDir, entry.name);
        const imageRelPath = toWorkspaceRelPath(absImg);
        if (!imageRelPath) continue;
        const label = baseId.replace(/^char_/i, "").replace(/_/g, " ");
        characters.push({
          id: baseId,
          nameHi: label,
          nameEn: label,
          role: "Character Sheet",
          faceHairLock: "",
          wardrobeLock: "",
          voiceProfile: "",
          forbiddenDrift: [],
          refPath: `ingredients/${entry.name}`,
          imageRelPath,
          imageMtimeMs: getFileMtimeMs(absImg),
          status: "done",
          qaPassed: true,
        });
      }
    } catch {}
  }

  // Build normalized environments list
  const environments = [];
  const seenEnvIds = new Set();
  if (bible?.environments && typeof bible.environments === "object") {
    const entries = Array.isArray(bible.environments)
      ? bible.environments.map((e, i) => [e.id || `env_${i + 1}`, e])
      : Object.entries(bible.environments);
    for (const [k, e] of entries) {
      if (!e || typeof e !== "object") continue;
      const sheetKey = e.id || (k.startsWith("env_") ? k : `env_${k}`);
      seenEnvIds.add(sheetKey.toLowerCase());
      const sheet = refSheetsObj[sheetKey] || refSheetsObj[k] || null;
      const refPath = sheet?.path || e.reference_plate || e.reference_sheet || "";
      const absImg = findIngredientImage(refPath, sheetKey);
      const imageRelPath = toWorkspaceRelPath(absImg);
      const imageMtimeMs = getFileMtimeMs(absImg);
      const refExists = Boolean(imageRelPath);
      const status = sheet ? normalizeStatus(sheet.status) : refExists ? "done" : "pending";
      environments.push({
        id: sheetKey,
        nameHi: String(e.name_hi || e.name || k),
        nameEn: String(e.name_en || e.name || k),
        description: String(
          e.plate_verbatim_lock || e.environment_verbatim_lock || e.description || e.lighting_palette || ""
        ),
        refPath,
        imageRelPath,
        imageMtimeMs,
        status,
        qaPassed: Boolean(sheet?.qa_passed ?? refExists),
      });
    }
  } else {
    for (const [k, s] of Object.entries(refSheetsObj)) {
      if (!k.toLowerCase().startsWith("env_")) continue;
      seenEnvIds.add(k.toLowerCase());
      const absImg = findIngredientImage(s?.path || "", k);
      const imageRelPath = toWorkspaceRelPath(absImg);
      environments.push({
        id: k,
        nameHi: String(s?.name_hi || s?.name_en || k.replace(/^env_/i, "").replace(/_/g, " ")),
        nameEn: String(s?.name_en || k.replace(/^env_/i, "").replace(/_/g, " ")),
        description: "",
        refPath: s?.path || "",
        imageRelPath,
        imageMtimeMs: getFileMtimeMs(absImg),
        status: normalizeStatus(s?.status),
        qaPassed: Boolean(s?.qa_passed ?? Boolean(imageRelPath)),
      });
    }
  }
  // Auto-discover any env_*.jpg/png in ingredients/
  if (fs.existsSync(ingredientsDir)) {
    try {
      for (const entry of fs.readdirSync(ingredientsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/^env_.*\.(jpg|jpeg|png|webp)$/i.test(entry.name)) continue;
        const baseId = entry.name.replace(/\.[^.]+$/, "");
        if (seenEnvIds.has(baseId.toLowerCase())) continue;
        seenEnvIds.add(baseId.toLowerCase());
        const absImg = path.join(ingredientsDir, entry.name);
        const imageRelPath = toWorkspaceRelPath(absImg);
        if (!imageRelPath) continue;
        const label = baseId.replace(/^env_/i, "").replace(/_/g, " ");
        environments.push({
          id: baseId,
          nameHi: label,
          nameEn: label,
          description: "",
          refPath: `ingredients/${entry.name}`,
          imageRelPath,
          imageMtimeMs: getFileMtimeMs(absImg),
          status: "done",
          qaPassed: true,
        });
      }
    } catch {}
  }

  // Scan permanent QA contact sheets inside ./qa/ (qa_characters_env.jpg, qa_s01_starts.jpg, etc.)
  const qaSheets = [];
  const qaDir = path.join(manifestDir, "qa");
  if (fs.existsSync(qaDir)) {
    try {
      for (const entry of fs.readdirSync(qaDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/\.(jpg|jpeg|png|webp)$/i.test(entry.name)) continue;
        const absImg = path.join(qaDir, entry.name);
        const relPath = toWorkspaceRelPath(absImg);
        if (!relPath) continue;
        const lower = entry.name.toLowerCase();
        const kind = /char|env|bible/i.test(lower)
          ? "characters_env"
          : /start/i.test(lower)
          ? "scene_starts"
          : /video|clip/i.test(lower)
          ? "scene_videos"
          : "other";
        const title = entry.name
          .replace(/\.[^.]+$/, "")
          .replace(/^qa_/i, "QA: ")
          .replace(/_/g, " ");
        qaSheets.push({
          id: entry.name.replace(/\.[^.]+$/, ""),
          title,
          relPath,
          mtimeMs: getFileMtimeMs(absImg),
          kind,
        });
      }
      qaSheets.sort((a, b) => {
        const order = { characters_env: 0, scene_starts: 1, scene_videos: 2, other: 3 };
        return (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.id.localeCompare(b.id);
      });
    } catch {}
  }

  // Normalize scenes -> parts hierarchy
  const rawScenes = manifest.scenes;
  const sceneEntries = Array.isArray(rawScenes)
    ? rawScenes.map((sc, idx) => [sc.scene_key || `scene_${String(idx + 1).padStart(2, "0")}`, sc])
    : rawScenes && typeof rawScenes === "object"
    ? Object.entries(rawScenes)
    : [];

  let runningSec = 0;
  let totalPartsInManifest = 0;
  let completedParts = 0;
  let activeParts = 0;
  let startFramesDone = 0;

  const scenes = sceneEntries.map(([sceneKey, sc], sIdx) => {
    const numMatch = String(sceneKey).match(/(\d+)/);
    const sceneNumber = Number(sc?.scene_number || (numMatch ? Number.parseInt(numMatch[1], 10) : sIdx + 1));
    const rawParts = sc?.parts;
    const partEntries = Array.isArray(rawParts)
      ? rawParts.map((p, pIdx) => [p.part_key || `s${String(sceneNumber).padStart(2, "0")}_p${String(pIdx + 1).padStart(2, "0")}`, p])
      : rawParts && typeof rawParts === "object"
      ? Object.entries(rawParts)
      : [];

    let sceneDone = 0;
    let sceneInProgress = 0;
    const parts = partEntries.map(([partKey, p], pIdx) => {
      const nums = parsePartNums(partKey, sceneNumber, pIdx + 1);
      const partStatus = normalizeStatus(p?.status);
      const activeStage = String(p?.active_stage || "").trim().toLowerCase();
      const rawType = String(p?.type || "NARRATOR").trim();
      const isDialogue = /^dialogue/i.test(rawType);
      const speakerName = isDialogue
        ? rawType.replace(/^dialogue\s*:?\s*/i, "").trim() || "Character"
        : "Narrator (Female)";

      const startFrameAbs = findIngredientImage(
        p?.start_frame || "",
        `s${String(nums.sceneNumber).padStart(2, "0")}_p${String(nums.partNumber).padStart(2, "0")}_start`
      );
      const startFrameRelPath = toWorkspaceRelPath(startFrameAbs);
      const startFrameMtimeMs = getFileMtimeMs(startFrameAbs);
      const startFrameDone = Boolean(startFrameRelPath || partStatus === "done");
      const flowClipDone = Boolean(
        partStatus === "done" ||
          (p?.flow_clip && fs.existsSync(resolveAssetPath(p.flow_clip)))
      );
      const audioDone = Boolean(
        partStatus === "done" ||
          (isDialogue ? p?.native_flow_dialogue_preserved : p?.narrator_audio && fs.existsSync(resolveAssetPath(p.narrator_audio)))
      );
      const qaDone = Boolean(p?.qa_passed);

      if (startFrameDone) startFramesDone += 1;
      if (partStatus === "done") {
        completedParts += 1;
        sceneDone += 1;
      } else if (partStatus === "in_progress") {
        activeParts += 1;
        sceneInProgress += 1;
      }
      totalPartsInManifest += 1;

      const startSec = runningSec;
      const dur = Number(p?.flow_duration_sec || 8);
      runningSec += 8;
      const timeRange = p?.time_range || p?.timecode || `${formatTimeSec(startSec)}–${formatTimeSec(startSec + 8)}`;

      return {
        partKey,
        sceneNumber: nums.sceneNumber,
        partNumber: nums.partNumber,
        label: `Part ${nums.sceneNumber}.${nums.partNumber}`,
        timeRange,
        type: rawType,
        speakerKind: isDialogue ? "DIALOGUE" : "NARRATOR",
        speakerName,
        tag: String(p?.tag || p?.beat_tag || ""),
        spokenHindi: String(p?.spoken_hindi || p?.script || ""),
        status: partStatus,
        activeStage,
        cameraAngle: String(p?.camera_angle || ""),
        continuityMethod: String(p?.continuity_method || ""),
        flowDurationSec: Number(p?.flow_duration_sec || 0) || null,
        narratorDurationSec: Number(p?.narrator_duration_sec || 0) || null,
        creditsUsed: Number(p?.credits_used || 0),
        qaPassed: qaDone,
        nativeDialoguePreserved: Boolean(p?.native_flow_dialogue_preserved),
        startFrameRelPath,
        startFrameMtimeMs,
        stages: {
          script: "done",
          startFrame: startFrameDone ? "done" : activeStage === "start_frame" ? "in_progress" : "pending",
          flowVideo: flowClipDone ? "done" : activeStage === "flow_video" || (partStatus === "in_progress" && !activeStage) ? "in_progress" : "pending",
          audio: audioDone ? "done" : activeStage === "audio" ? "in_progress" : "pending",
          qa: qaDone ? "done" : activeStage === "qa" ? "in_progress" : "pending",
        },
      };
    });

    const sPad = String(sceneNumber).padStart(2, "0");
    const qaStartsAbs = sc?.qa_starts_sheet
      ? resolveAssetPath(sc.qa_starts_sheet)
      : path.join(manifestDir, "qa", `qa_s${sPad}_starts.jpg`);
    const qaStartsRelPath = toWorkspaceRelPath(qaStartsAbs);
    const startFramesReadyInScene = parts.filter((pt) => Boolean(pt.startFrameRelPath)).length;

    const totalSceneParts = Math.max(parts.length, Number(sc?.total_scene_parts || 0));
    const sceneStatus =
      totalSceneParts > 0 && sceneDone >= totalSceneParts
        ? "done"
        : sceneInProgress > 0 || (sceneDone > 0 && isTurnRunning)
        ? "in_progress"
        : sceneDone > 0
        ? "in_progress"
        : normalizeStatus(sc?.status);

    return {
      sceneKey,
      sceneNumber,
      title: String(sc?.title || `Scene ${String(sceneNumber).padStart(2, "0")}`),
      status: sceneStatus,
      doneParts: sceneDone,
      totalParts: totalSceneParts,
      progressPct: totalSceneParts > 0 ? Math.round((sceneDone / totalSceneParts) * 100) : 0,
      qaPassed: Boolean(sc?.qa_sheet && sceneDone > 0),
      qaStartsRelPath,
      startFramesReady: startFramesReadyInScene,
      previewOutput: sc?.final_preview_mp4 || null,
      parts,
    };
  });

  const totalScenesPlanned = Math.max(
    scenes.length,
    Number(bible?.format?.total_scenes_planned || manifest.total_scenes_planned || 0)
  );
  const totalPartsPlanned = Math.max(
    totalPartsInManifest,
    Number(bible?.format?.total_parts_planned || manifest.total_parts_planned || 0)
  );

  const allRefCount = characters.length + environments.length;
  const doneRefCount =
    characters.filter((c) => c.status === "done").length +
    environments.filter((e) => e.status === "done").length;

  const manifestStatusRaw = String(manifest.status || "").toLowerCase();
  const isAllComplete =
    manifestStatusRaw === "completed" ||
    (totalPartsPlanned > 0 && completedParts >= totalPartsPlanned && Boolean(manifest.final_master_output));

  const scene1 = scenes.find((s) => s.sceneNumber === 1);
  const pilotDone = Boolean(
    manifestStatusRaw.includes("scene_01_preview_complete") ||
      (scene1 && scene1.doneParts >= Math.min(4, scene1.totalParts || 4) && Boolean(manifest.final_preview_output))
  );

  const steps = [
    {
      id: 1,
      key: "script",
      title: "Story Arc & 8s-Part Script",
      status: totalPartsPlanned > 0 ? "done" : "in_progress",
      detail: `${totalScenesPlanned || scenes.length} Scenes • ${totalPartsPlanned || totalPartsInManifest} Parts (0 cr)`,
      doneCount: totalPartsPlanned > 0 ? 1 : 0,
      totalCount: 1,
      progressPct: totalPartsPlanned > 0 ? 100 : 0,
    },
    {
      id: 2,
      key: "bible",
      title: "Character & Environment Sheets",
      status:
        allRefCount > 0 && doneRefCount >= allRefCount
          ? "done"
          : doneRefCount > 0 || isTurnRunning
          ? "in_progress"
          : "pending",
      detail: `${characters.length} Characters • ${environments.length} Environments (FREE 0 cr)`,
      doneCount: doneRefCount,
      totalCount: allRefCount,
      progressPct: allRefCount > 0 ? Math.round((doneRefCount / allRefCount) * 100) : 0,
    },
    {
      id: 3,
      key: "start_frames",
      title: "Camera Plan & Start Frames",
      status:
        totalPartsPlanned > 0 && startFramesDone >= totalPartsPlanned
          ? "done"
          : startFramesDone > 0
          ? "in_progress"
          : "pending",
      detail: `${startFramesDone}/${totalPartsPlanned || totalPartsInManifest} Start Frames ready (FREE 0 cr)`,
      doneCount: startFramesDone,
      totalCount: totalPartsPlanned || totalPartsInManifest,
      progressPct:
        (totalPartsPlanned || totalPartsInManifest) > 0
          ? Math.round((startFramesDone / (totalPartsPlanned || totalPartsInManifest)) * 100)
          : 0,
    },
    {
      id: 4,
      key: "pilot_scene",
      title: "Pilot Scene 01 Preview",
      status: pilotDone
        ? "done"
        : scene1 && (scene1.doneParts > 0 || activeParts > 0)
        ? "in_progress"
        : "pending",
      detail: scene1
        ? `Scene 01: ${scene1.doneParts}/${scene1.totalParts} parts${manifest.final_preview_output ? " • Preview Ready" : ""}`
        : "Waiting for Scene 01",
      doneCount: scene1?.doneParts || 0,
      totalCount: scene1?.totalParts || 6,
      progressPct: scene1?.progressPct || 0,
    },
    {
      id: 5,
      key: "batch_scenes",
      title: "Scene-by-Scene Generation",
      status: isAllComplete
        ? "done"
        : completedParts > 0 && completedParts < totalPartsPlanned
        ? isTurnRunning
          ? "in_progress"
          : "pending"
        : "pending",
      detail: `${completedParts}/${totalPartsPlanned || totalPartsInManifest} clips rendered (${Number(manifest.total_credits_used || 0).toLocaleString()} cr used)`,
      doneCount: completedParts,
      totalCount: totalPartsPlanned || totalPartsInManifest,
      progressPct:
        (totalPartsPlanned || totalPartsInManifest) > 0
          ? Math.round((completedParts / (totalPartsPlanned || totalPartsInManifest)) * 100)
          : 0,
    },
    {
      id: 6,
      key: "hybrid_audio",
      title: "Hybrid Audio Mix & 16:9 Stitch",
      status: isAllComplete
        ? "done"
        : Boolean(manifest.narrator_tts_ready && manifest.bgm_path)
        ? pilotDone && !isAllComplete
          ? "pending"
          : "in_progress"
        : "pending",
      detail: manifest.final_preview_qa
        ? `Female Narrator + Native Dialogue + BGM (${manifest.final_preview_qa.integrated_lufs || -16} LUFS)`
        : "Female ElevenLabs Narrator + Native Flow Dialogue + BGM",
      doneCount: isAllComplete ? 1 : 0,
      totalCount: 1,
      progressPct: isAllComplete ? 100 : pilotDone ? 25 : 0,
    },
    {
      id: 7,
      key: "delivery",
      title: "Final QA, Drive & YouTube SEO",
      status: isAllComplete ? "done" : "pending",
      detail: isAllComplete ? "1920x1080 Master Delivered to Google Drive" : "Waiting for full-film stitch",
      doneCount: isAllComplete ? 1 : 0,
      totalCount: 1,
      progressPct: isAllComplete ? 100 : 0,
    },
  ];

  const baseId = String(flowConversationId || "").replace(/^(?:flow-video-|flow-prompt-|flow-analyze-)/, "");

  const assetCount =
    characters.filter((c) => Boolean(c.imageRelPath)).length +
    environments.filter((e) => Boolean(e.imageRelPath)).length +
    qaSheets.length +
    startFramesDone;

  return {
    conversationId: `flow-video-${baseId}`,
    baseConversationId: baseId,
    projectRelDir,
    storySlug: String(manifest.story_slug || path.basename(path.dirname(found.manifestPath))),
    titleHi: String(manifest.title_hi || manifest.title_en || manifest.story_slug || "Google Flow Story"),
    titleEn: String(manifest.title_en || ""),
    format: String(manifest.format || "16:9 (1920x1080, 30fps)"),
    model: String(manifest.model || "VEO_3_1_LITE"),
    status: String(manifest.status || "in_progress"),
    flowProjectUrl: manifest.flow_project_url || null,
    creditsPerPart: Number(manifest.credits_per_part || 500),
    totalCreditsUsed: Number(manifest.total_credits_used || 0),
    remainingCredits: manifest.remaining_credits_after_batch ?? null,
    totalScenesPlanned,
    totalPartsPlanned,
    completedParts,
    activeParts,
    startFramesDone,
    overallPct:
      totalPartsPlanned > 0 ? Math.round((completedParts / totalPartsPlanned) * 100) : 0,
    isTurnRunning: Boolean(isTurnRunning),
    updatedAt: new Date(found.mtimeMs).toISOString(),
    characters,
    environments,
    qaSheets,
    assetCount,
    steps,
    scenes,
    finalPreviewOutput: manifest.final_preview_output || null,
    finalPreviewQa: manifest.final_preview_qa || null,
  };
}

export function scanLinkedFlowProgress(linkedConvIds, getMappedCliSession, isChannelBusy, sendJson) {
  if (!linkedConvIds || typeof getMappedCliSession !== "function" || typeof sendJson !== "function") {
    return;
  }
  const seenBaseIds = new Set();
  for (const convId of linkedConvIds) {
    const raw = String(convId || "");
    if (!raw.startsWith("flow-")) continue;
    const baseId = raw.replace(/^(?:flow-video-|flow-prompt-|flow-analyze-)/, "");
    if (!baseId || seenBaseIds.has(baseId)) continue;
    seenBaseIds.add(baseId);

    const session =
      getMappedCliSession(`flow-video-${baseId}`) ||
      getMappedCliSession(`flow-prompt-${baseId}`) ||
      getMappedCliSession(baseId);
    const cwd = session?.cwd;
    if (!cwd) continue;

    const busy =
      typeof isChannelBusy === "function" ? isChannelBusy(`flow-video-${baseId}`) : false;
    const snapshot = buildFlowProgressSnapshot(cwd, `flow-video-${baseId}`, busy);
    if (!snapshot) continue;

    const sig = `${snapshot.updatedAt}|${snapshot.completedParts}|${snapshot.activeParts}|${snapshot.assetCount}|${snapshot.status}|${busy}`;
    if (lastSignatureByConv.get(baseId) === sig) continue;
    lastSignatureByConv.set(baseId, sig);

    sendJson({
      type: "flow.progress",
      conversationId: snapshot.conversationId,
      baseConversationId: baseId,
      progress: snapshot,
    });
  }
}
