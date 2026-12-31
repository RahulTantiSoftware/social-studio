import fs from "node:fs";
import path from "node:path";

/**
 * Watches each linked Flow channel's workspace for `production_manifest.json` (and linked
 * `_flow_ingredients/*_bible.json`) and pushes compact, normalized hierarchical progress snapshots
 * (`flow.progress`) to Cloud Server whenever the manifest updates.
 */

const lastSignatureByConv = new Map();
const manifestDiscoveryCacheByCwd = new Map(); // cwd -> { manifests, scannedAt }
const snapshotCacheByCwd = new Map(); // scope::cwd::manifestPath -> { fingerprint, snapshot }
const MANIFEST_DISCOVERY_TTL_MS = 30_000;

export function resetReportedFlowProgress(onlyBaseId = null, onlyScope = null) {
  if (onlyBaseId) {
    if (onlyScope) {
      lastSignatureByConv.delete(`${onlyScope}:${onlyBaseId}`);
    } else {
      lastSignatureByConv.delete(onlyBaseId);
      lastSignatureByConv.delete(`FLOW:${onlyBaseId}`);
      lastSignatureByConv.delete(`MOTION:${onlyBaseId}`);
    }
  } else {
    lastSignatureByConv.clear();
  }
}

function statMtimeMsSafe(filePath) {
  if (!filePath) return 0;
  try {
    return Math.floor(fs.statSync(filePath).mtimeMs);
  } catch {
    return 0;
  }
}

/**
 * Indexes a single directory in ONE readdirSync + 1 statSync per present file,
 * eliminating hundreds of redundant 9p/NTFS existsSync/statSync calls on missing parts.
 */
function indexDirFiles(dirPath) {
  const byLowerName = new Map(); // lower filename -> { name, absPath, mtimeMs, size }
  const byBaseNoExt = new Map(); // lower basename without ext -> { name, absPath, mtimeMs, size }
  const entries = [];
  if (!dirPath) return { byLowerName, byBaseNoExt, entries };
  try {
    for (const dirent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!dirent.isFile()) continue;
      const absPath = path.join(dirPath, dirent.name);
      let mtimeMs = 0;
      let size = 0;
      try {
        const st = fs.statSync(absPath);
        mtimeMs = Math.floor(st.mtimeMs);
        size = Number(st.size || 0);
      } catch {
        // ignore vanish
      }
      const info = { name: dirent.name, absPath, mtimeMs, size };
      entries.push(info);
      const lower = dirent.name.toLowerCase();
      byLowerName.set(lower, info);
      const dot = lower.lastIndexOf(".");
      const stem = dot > 0 ? lower.slice(0, dot) : lower;
      if (!byBaseNoExt.has(stem)) byBaseNoExt.set(stem, info);
    }
  } catch {
    // directory does not exist yet
  }
  return { byLowerName, byBaseNoExt, entries };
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
  const mh = String(partKey || "").match(/hook[_\-. ]*p(\d+)/i);
  if (mh) {
    return { sceneNumber: 0, partNumber: Number.parseInt(mh[1], 10) };
  }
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

/**
 * Lightweight parser for `<projectDir>/script.md` so edits to `script.md` ALWAYS populate
 * spoken Hindi lines in the Studio UI even when `production_manifest.json` omits or renames them.
 */
function parseScriptMdByPartKey(scriptMdPath) {
  const map = new Map(); // lower part key (e.g. "hook_p01", "s01_p01") -> spoken text
  try {
    if (!scriptMdPath || !fs.existsSync(scriptMdPath)) return map;
    const raw = fs.readFileSync(scriptMdPath, "utf8");
    const lines = raw.split(/\r?\n/);
    let currentKey = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      // Match headings like: #### `s01_p01` ... | ### `hook_p01` ... | ### Part 1.1 (`s01_p01_AR`, ...)
      if (/^#{2,5}\s+/.test(line)) {
        const keyMatch = line.match(/\b(hook[_\-.]?p\d+|s\d+[_\-.]?p\d+)\b/i);
        if (keyMatch) {
          currentKey = keyMatch[1].toLowerCase().replace(/[\-.]/g, "_");
        } else {
          currentKey = null;
        }
        continue;
      }
      if (!currentKey || map.has(currentKey)) continue;
      // Format A: Blockquote line `> पैंतीस हज़ार ...`
      if (line.startsWith(">")) {
        const txt = line.replace(/^>+\s*/, "").replace(/^\*\*|\*\*$/g, "").trim();
        if (txt && !/^(brand|stats|audio lock|opening lock|official sources|note)/i.test(txt)) {
          map.set(currentKey, txt);
        }
        continue;
      }
      // Format B: Bullet `- **Spoken...:** ...` or `- **Dialogue:** ...` or `- **Narration:** ...`
      const spMatch = line.match(/^[-*]\s*(?:\*\*|__)?(?:spoken(?:\s*\([^)]*\))?|dialogue|narration|voiceover|hindi)\s*(?:\*\*|__)?\s*[:\-–]\s*(.+)$/i);
      if (spMatch) {
        const txt = spMatch[1].replace(/^\*\*|\*\*$/g, "").trim();
        if (txt) map.set(currentKey, txt);
      }
    }
  } catch {
    // ignore script.md read errors
  }
  return map;
}

/**
 * Normalizes top-level `manifest.scenes`, `manifest.zones.{instant_0_00_viral_hook, main_documentary}`,
 * `manifest.zone_1_instant_hook`, AND flat top-level `manifest.parts[]`.
 */
function extractManifestSceneEntries(manifest) {
  const entries = [];
  const hookBeats =
    manifest?.zones?.instant_0_00_viral_hook?.beats ||
    (Array.isArray(manifest?.zone_1_instant_hook) ? manifest.zone_1_instant_hook : null) ||
    (Array.isArray(manifest?.zone_2_viral_hook) ? manifest.zone_2_viral_hook : null) ||
    (Array.isArray(manifest?.viral_hook) ? manifest.viral_hook : null) ||
    (Array.isArray(manifest?.hook_parts) ? manifest.hook_parts : null);
  if (Array.isArray(hookBeats) && hookBeats.length > 0) {
    entries.push([
      "scene_00_hook",
      {
        scene_number: 0,
        title: `0:00 Instant Viral Hook (${hookBeats.map((b, i) => b?.id || b?.part_key || `hook_p0${i + 1}`).join("–")})`,
        parts: hookBeats,
      },
    ]);
  }
  const rawScenes = manifest?.scenes || manifest?.zones?.main_documentary?.scenes;
  if (Array.isArray(rawScenes)) {
    rawScenes.forEach((sc, idx) => {
      if (!sc || typeof sc !== "object") return;
      const key = sc.scene_key || sc.scene_id || `scene_${String(idx + 1).padStart(2, "0")}`;
      const isHookKey = /^hook/i.test(String(key)) || /^hook\b/i.test(String(sc.title || ""));
      const normalizedSc = isHookKey && sc.scene_number === undefined
        ? { ...sc, scene_number: 0 }
        : { ...sc };
      entries.push([key, normalizedSc]);
    });
  } else if (rawScenes && typeof rawScenes === "object") {
    for (const [key, sc] of Object.entries(rawScenes)) {
      if (!sc || typeof sc !== "object") continue;
      const isHookKey = /^hook/i.test(String(key)) || /^hook\b/i.test(String(sc.title || ""));
      const normalizedSc = isHookKey && sc.scene_number === undefined
        ? { ...sc, scene_number: 0 }
        : { ...sc };
      entries.push([key, normalizedSc]);
    }
  }

  // Group top-level `manifest.parts` (Array or Object) into scenes when scenes don't already embed nested `parts`
  const topPartsRaw = manifest?.parts;
  const topPartsList = Array.isArray(topPartsRaw)
    ? topPartsRaw
    : topPartsRaw && typeof topPartsRaw === "object"
    ? Object.entries(topPartsRaw).map(([k, v]) => (v && typeof v === "object" ? { part_key: k, ...v } : null)).filter(Boolean)
    : [];

  if (topPartsList.length > 0) {
    const hasNestedParts = entries.some(([, sc]) => {
      const rp = sc?.parts;
      return Array.isArray(rp) ? rp.length > 0 : Boolean(rp && typeof rp === "object" && Object.keys(rp).length > 0);
    });
    if (!hasNestedParts) {
      const sceneByNum = new Map();
      entries.forEach(([key, sc], idx) => {
        const numMatch = String(key).match(/(\d+)/);
        const sNum =
          sc.scene_number !== undefined
            ? Number(sc.scene_number)
            : /^hook/i.test(String(key))
            ? 0
            : numMatch
            ? Number.parseInt(numMatch[1], 10)
            : idx + 1;
        sc.scene_number = sNum;
        if (!Array.isArray(sc.parts)) sc.parts = [];
        sceneByNum.set(sNum, sc);
      });

      const resolvePartSceneNum = (p) => {
        if (p.scene_number !== undefined && p.scene_number !== null) return Number(p.scene_number);
        const keyHint = String(p.id || p.part_key || p.clip_id || p.part_id || "");
        const secHint = String(p.section || p.scene_id || p.scene || "");
        const partHint = String(p.part || "");
        if (/^hook/i.test(keyHint) || /^hook/i.test(secHint) || /^h\.\d+/i.test(partHint)) return 0;
        const mKey = keyHint.match(/s(\d+)[_\-. ]*p(\d+)/i);
        if (mKey) return Number.parseInt(mKey[1], 10);
        const mSec = secHint.match(/(\d+)/);
        if (mSec) return Number.parseInt(mSec[1], 10);
        const mPart = partHint.match(/^(\d+)\.(\d+)/);
        if (mPart) return Number.parseInt(mPart[1], 10);
        return 1;
      };

      for (const p of topPartsList) {
        if (!p || typeof p !== "object") continue;
        const sNum = resolvePartSceneNum(p);
        let targetScene = sceneByNum.get(sNum);
        if (!targetScene) {
          const newKey = sNum === 0 ? "scene_00_hook" : `scene_${String(sNum).padStart(2, "0")}`;
          targetScene = {
            scene_number: sNum,
            title: String(p.section || (sNum === 0 ? "Hook" : `Scene ${String(sNum).padStart(2, "0")}`)),
            parts: [],
          };
          sceneByNum.set(sNum, targetScene);
          entries.push([newKey, targetScene]);
        }
        targetScene.parts.push(p);
      }
      entries.sort((a, b) => Number(a[1]?.scene_number ?? 999) - Number(b[1]?.scene_number ?? 999));
    }
  }

  return entries;
}

function formatTimeSec(sec) {
  const total = Math.max(0, Math.round(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

const FLOW_ROOT_DIR_NAMES = new Set(["google_flow", "flow_projects", "flow_stories"]);
const MOTION_ROOT_DIR_NAMES = new Set(["motion_studio", "motion_projects"]);

function isManifestForScope(manifestPath, dirPath, studioScope) {
  const norm = path.normalize(dirPath).toLowerCase();
  const segs = norm.split(/[/\\]+/).filter(Boolean);
  const inFlowRoot = segs.some((s) => FLOW_ROOT_DIR_NAMES.has(s));
  const inMotionRoot = segs.some((s) => MOTION_ROOT_DIR_NAMES.has(s));
  if (studioScope === "MOTION") {
    if (inFlowRoot) return false;
    if (inMotionRoot) return true;
    const m = readJsonSafe(manifestPath);
    if (!m || typeof m !== "object") return false;
    const sc = String(m.studio_scope || m.studioScope || "").toUpperCase();
    if (sc === "MOTION") return true;
    if (sc === "FLOW" || m.flow_project_url || /VEO|OMNI/i.test(String(m.model || ""))) return false;
    return false;
  }
  // FLOW scope
  if (inMotionRoot) return false;
  if (inFlowRoot) return true;
  const m = readJsonSafe(manifestPath);
  if (m && String(m.studio_scope || m.studioScope || "").toUpperCase() === "MOTION") return false;
  return true;
}

function detectVideoKindAndLink(manifest, manifestDir, scope, totalPartsPlanned = 0) {
  const rawKind = String(manifest?.video_kind || manifest?.videoKind || "").trim().toUpperCase();
  const aspectRaw = String(manifest?.aspect_ratio || manifest?.aspectRatio || manifest?.format || "").trim();
  const slugLower = String(manifest?.story_slug || manifest?.project_slug || path.basename(manifestDir || "")).toLowerCase();
  const linkedLongSlug = String(
    manifest?.linked_long_project ||
      manifest?.linked_long_slug ||
      manifest?.parent_long_slug ||
      manifest?.linkedLongSlug ||
      ""
  ).trim();
  const linkedLongTitle = String(
    manifest?.linked_long_title ||
      manifest?.parent_long_title ||
      manifest?.linkedLongTitle ||
      ""
  ).trim();

  let videoKind = "";
  if (rawKind === "LONG" || rawKind === "LONG_VIDEO" || rawKind === "16:9") {
    videoKind = "LONG";
  } else if (rawKind === "SHORT" || rawKind === "REEL" || rawKind === "9:16") {
    videoKind = "SHORT";
  } else if (linkedLongSlug) {
    videoKind = "SHORT";
  } else if (/16:9|1920\s*[x×]\s*1080|1280\s*[x×]\s*720|landscape|widescreen/i.test(aspectRaw)) {
    videoKind = "LONG";
  } else if (/9:16|1080\s*[x×]\s*1920|vertical|shorts?|reel/i.test(aspectRaw)) {
    videoKind = "SHORT";
  } else if (/(?:^|[_-])(short|reel|shorts)(?:[_-]|$)/i.test(slugLower)) {
    videoKind = "SHORT";
  } else if (
    /(?:^|[_-])(long|roadmap|masterclass|documentary|ep\d+|chapter|ch\d+)(?:[_-]|$)/i.test(slugLower) ||
    Number(totalPartsPlanned || 0) >= 12
  ) {
    videoKind = "LONG";
  } else {
    videoKind = scope === "FLOW" ? "LONG" : "SHORT";
  }

  let engine = String(manifest?.engine || manifest?.render_engine || manifest?.model || manifest?.video_model || "").trim();
  if (!engine) {
    if (scope === "MOTION") {
      const hasRemotion =
        Boolean(manifestDir) &&
        (fs.existsSync(path.join(manifestDir, "raw", "remotion_app")) ||
          fs.existsSync(path.join(manifestDir, "remotion_app")));
      engine = hasRemotion ? "REMOTION" : "REMOTION_MOTION";
    } else {
      engine = "VEO_3_1_LITE";
    }
  }

  const linkMode = videoKind === "SHORT" ? (linkedLongSlug ? "linked" : "standalone") : null;
  const defaultFormat =
    videoKind === "LONG" ? "16:9 (1920x1080, 30fps)" : "9:16 (1080x1920, 30fps)";

  return {
    videoKind,
    linkMode,
    linkedLongSlug,
    linkedLongTitle,
    engine,
    defaultFormat,
  };
}

function pickFirstImageInProjectDirs(projectDir, subDirs = ["final", "thumbnails", "output", "qa", "ingredients"]) {
  for (const sub of subDirs) {
    const scanDir = sub ? path.join(projectDir, sub) : projectDir;
    try {
      if (!fs.existsSync(scanDir)) continue;
      const img = fs
        .readdirSync(scanDir, { withFileTypes: true })
        .find((e) => e.isFile() && /\.(jpg|jpeg|png|webp)$/i.test(e.name));
      if (img) {
        return path.join(scanDir, img.name);
      }
    } catch {
      // ignore
    }
  }
  return "";
}

function findFinishedMp4InProject(projectDir) {
  for (const sub of ["final", "output", ""]) {
    const scanDir = sub ? path.join(projectDir, sub) : projectDir;
    try {
      if (!fs.existsSync(scanDir)) continue;
      const mp4 = fs
        .readdirSync(scanDir, { withFileTypes: true })
        .find((e) => e.isFile() && /\.mp4$/i.test(e.name) && !/^raw_|silent|preview|temp/i.test(e.name));
      if (mp4) {
        return path.join(scanDir, mp4.name);
      }
    } catch {
      // ignore
    }
  }
  return "";
}

function summarizeManifestOption(entry, resolvedCwd, scope, isLatest) {
  const manifestDir = path.dirname(entry.manifestPath);
  const rel = path.relative(resolvedCwd, path.resolve(manifestDir));
  const projectRelDir =
    rel && !rel.startsWith("..") && !path.isAbsolute(rel)
      ? rel.split(path.sep).join("/")
      : "";
  const manifest = readJsonSafe(entry.manifestPath) || {};
  const storySlug = String(manifest.story_slug || manifest.project_slug || path.basename(manifestDir));
  const titleHi = String(
    manifest.title_hi ||
      manifest.title ||
      manifest.title_en ||
      storySlug ||
      (scope === "MOTION" ? "Motion Studio Video" : "Google Flow Story")
  );
  const titleEn = String(manifest.title_en || "");
  const sceneEntries = extractManifestSceneEntries(manifest);
  let totalPartsInManifest = 0;
  let completedParts = 0;
  for (const [, sc] of sceneEntries) {
    if (!sc || typeof sc !== "object") continue;
    const rawParts = sc.parts;
    const partList = Array.isArray(rawParts)
      ? rawParts
      : rawParts && typeof rawParts === "object"
      ? Object.values(rawParts)
      : [];
    for (const p of partList) {
      if (!p || typeof p !== "object") continue;
      totalPartsInManifest += 1;
      if (normalizeStatus(p.status || p.video_status) === "done") completedParts += 1;
    }
  }
  const totalPartsPlanned = Math.max(
    totalPartsInManifest,
    Number(manifest.total_parts_planned || manifest.totalPartsPlanned || manifest.total_beats_planned || 0)
  );
  const overallPct =
    totalPartsPlanned > 0
      ? Math.round((completedParts / totalPartsPlanned) * 100)
      : Number(manifest.progress_pct || (normalizeStatus(manifest.status) === "done" ? 100 : 0));
  const kindMeta = detectVideoKindAndLink(manifest, manifestDir, scope, totalPartsPlanned);

  let hasDiskThumb = false;
  for (const tDirName of ["final", "thumbnails", "output"]) {
    try {
      const tDir = path.join(manifestDir, tDirName);
      if (fs.existsSync(tDir) && fs.readdirSync(tDir).some((f) => /\.(jpg|jpeg|png|webp)$/i.test(f))) {
        hasDiskThumb = true;
        break;
      }
    } catch {
      // ignore
    }
  }
  const hasThumbnail = Boolean(
    manifest.custom_thumbnail ||
      (Array.isArray(manifest.thumbnails) && manifest.thumbnails.length > 0) ||
      hasDiskThumb
  );
  let linkedShortsCount = 0;
  try {
    const shDir = path.join(manifestDir, "shorts");
    if (fs.existsSync(shDir)) {
      for (const ent of fs.readdirSync(shDir, { withFileTypes: true })) {
        if (ent.name.startsWith(".")) continue;
        if (ent.isFile() && /\.mp4$/i.test(ent.name)) {
          linkedShortsCount += 1;
        } else if (ent.isDirectory() && !/^(build|clips|audio|scripts|tmp|temp)$/i.test(ent.name)) {
          const subPath = path.join(shDir, ent.name);
          const subEntries = fs.readdirSync(subPath, { withFileTypes: true });
          const subHasShort = subEntries.some(
            (s) =>
              (s.isFile() && /\.(mp4|md)$/i.test(s.name)) ||
              (s.isDirectory() &&
                /^(final|output)$/i.test(s.name) &&
                fs.readdirSync(path.join(subPath, s.name)).some((f) => /\.mp4$/i.test(f)))
          );
          if (subHasShort) linkedShortsCount += 1;
        }
      }
    }
  } catch {
    // ignore missing shorts dir
  }
  const driveState = readJsonSafe(path.join(manifestDir, ".drive-sync-state.json"));
  const driveFolderUrl = driveState?.videoFolderUrl || null;
  const posterAbs = pickFirstImageInProjectDirs(manifestDir, ["thumbnails", "final", "output", "qa", "ingredients"]);
  const posterRelPath =
    posterAbs && !path.relative(resolvedCwd, posterAbs).startsWith("..")
      ? path.relative(resolvedCwd, posterAbs).split(path.sep).join("/")
      : "";
  const posterMtimeMs = posterAbs ? statMtimeMsSafe(posterAbs) || null : null;
  const finishedMp4Abs = findFinishedMp4InProject(manifestDir);
  let finishedMp4Size = null;
  let finishedMp4RelPath = "";
  let finishedMp4DriveFileId = null;
  if (finishedMp4Abs) {
    try {
      finishedMp4Size = Number(fs.statSync(finishedMp4Abs).size || 0) || null;
      const rMp4 = path.relative(resolvedCwd, finishedMp4Abs);
      if (rMp4 && !rMp4.startsWith("..")) finishedMp4RelPath = rMp4.split(path.sep).join("/");
    } catch {}
  }
  let posterDriveFileId = null;
  if (driveState?.files && typeof driveState.files === "object") {
    const resolvedMDir = path.resolve(manifestDir);
    const findDriveId = (absP) => {
      if (!absP) return null;
      const relFromStory = path.relative(resolvedMDir, path.resolve(absP)).split(path.sep).join("/").toLowerCase();
      for (const [k, v] of Object.entries(driveState.files)) {
        if (k.replace(/\\/g, "/").toLowerCase() === relFromStory && v?.fileId && v.fileId !== "ok") {
          return String(v.fileId);
        }
      }
      return null;
    };
    posterDriveFileId = findDriveId(posterAbs);
    finishedMp4DriveFileId = findDriveId(finishedMp4Abs);
  }

  return {
    projectRelDir,
    storySlug,
    titleHi,
    titleEn,
    videoKind: kindMeta.videoKind,
    linkMode: kindMeta.linkMode,
    linkedLongSlug: kindMeta.linkedLongSlug,
    linkedLongTitle: kindMeta.linkedLongTitle,
    engine: kindMeta.engine,
    status: String(manifest.status || (overallPct >= 100 ? "complete" : completedParts > 0 ? "in_progress" : "pending")),
    format: String(manifest.format || kindMeta.defaultFormat),
    completedParts,
    totalPartsPlanned,
    overallPct: Math.max(0, Math.min(100, overallPct)),
    updatedAt: new Date(entry.mtimeMs).toISOString(),
    hasThumbnail,
    linkedShortsCount,
    driveFolderUrl,
    posterRelPath,
    posterMtimeMs,
    posterDriveFileId,
    finishedMp4RelPath,
    finishedMp4Size,
    finishedMp4DriveFileId,
    hookText: String(manifest.hook || manifest.summary || manifest.description || ""),
    isLatest: Boolean(isLatest),
  };
}

function findAllManifestsInWorkspace(cwd, studioScope = "FLOW", forceRefresh = false) {
  if (!cwd) return [];
  const scope = String(studioScope || "FLOW").toUpperCase() === "MOTION" ? "MOTION" : "FLOW";
  const cacheKey = `${scope}::${cwd}`;
  const now = Date.now();
  const cached = manifestDiscoveryCacheByCwd.get(cacheKey);
  if (!forceRefresh && cached && now - cached.scannedAt < MANIFEST_DISCOVERY_TTL_MS) {
    const refreshed = [];
    for (const item of cached.manifests || []) {
      const mtimeMs = statMtimeMsSafe(item.manifestPath);
      if (mtimeMs > 0) refreshed.push({ manifestPath: item.manifestPath, mtimeMs });
    }
    if (refreshed.length > 0 || (cached.manifests || []).length === 0) {
      refreshed.sort((a, b) => b.mtimeMs - a.mtimeMs);
      return refreshed;
    }
  }
  if (!fs.existsSync(cwd)) {
    manifestDiscoveryCacheByCwd.set(cacheKey, { manifests: [], scannedAt: now });
    return [];
  }
  const byResolvedPath = new Map();
  const considerManifest = (manifestPath, dirPath) => {
    const mtimeMs = statMtimeMsSafe(manifestPath);
    if (mtimeMs > 0 && isManifestForScope(manifestPath, dirPath, scope)) {
      const resolved = path.resolve(manifestPath);
      const prev = byResolvedPath.get(resolved);
      if (!prev || mtimeMs > prev.mtimeMs) {
        byResolvedPath.set(resolved, { manifestPath: resolved, mtimeMs });
      }
    }
  };
  try {
    // 1. Check root production_manifest.json
    considerManifest(path.join(cwd, "production_manifest.json"), cwd);
    // 2. Check dedicated studio roots: ./google_flow/<video_slug>/ (FLOW) or ./motion_studio/<video_slug>/ (MOTION)
    for (const entry of fs.readdirSync(cwd, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || /^(node_modules|output|flow_output|flow_scenes|_flow_ingredients|_ref_assets|scripts|images|motion_graphics_engine|reference_templates)$/i.test(entry.name)) {
        continue;
      }
      const lowerName = entry.name.toLowerCase();
      const subDir = path.join(cwd, entry.name);
      if (scope === "FLOW" && MOTION_ROOT_DIR_NAMES.has(lowerName)) continue;
      if (scope === "MOTION" && FLOW_ROOT_DIR_NAMES.has(lowerName)) continue;

      considerManifest(path.join(subDir, "production_manifest.json"), subDir);

      const isMatchingRoot =
        (scope === "FLOW" && FLOW_ROOT_DIR_NAMES.has(lowerName)) ||
        (scope === "MOTION" && (MOTION_ROOT_DIR_NAMES.has(lowerName) || lowerName === "reels"));
      if (isMatchingRoot) {
        try {
          for (const storyEntry of fs.readdirSync(subDir, { withFileTypes: true })) {
            if (!storyEntry.isDirectory() || storyEntry.name.startsWith(".") || /^_/.test(storyEntry.name)) {
              continue;
            }
            const storyDir = path.join(subDir, storyEntry.name);
            considerManifest(path.join(storyDir, "production_manifest.json"), storyDir);
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    return [];
  }
  const manifests = Array.from(byResolvedPath.values()).sort((a, b) => b.mtimeMs - a.mtimeMs);
  manifestDiscoveryCacheByCwd.set(cacheKey, {
    manifests,
    scannedAt: now,
  });
  return manifests;
}

export function buildFlowProgressSnapshot(
  cwd,
  flowConversationId,
  isTurnRunning = false,
  studioScope = "FLOW",
  targetProjectRelDir = null,
  { forceRefresh = false } = {}
) {
  const scope = String(studioScope || "FLOW").toUpperCase() === "MOTION" ? "MOTION" : "FLOW";
  const allManifests = findAllManifestsInWorkspace(cwd, scope, forceRefresh);
  if (!allManifests || allManifests.length === 0) return null;

  const resolvedCwd = path.resolve(cwd);
  const normTarget = String(targetProjectRelDir || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();

  let found = allManifests[0];
  if (normTarget) {
    const matched = allManifests.find((m) => {
      const mDir = path.resolve(path.dirname(m.manifestPath));
      const rel = path.relative(resolvedCwd, mDir).split(path.sep).join("/").toLowerCase();
      const slug = path.basename(mDir).toLowerCase();
      return rel === normTarget || slug === normTarget;
    });
    if (matched) {
      found = matched;
    }
  }
  const isLatestVideo = found.manifestPath === allManifests[0].manifestPath;

  const manifestDir = path.dirname(found.manifestPath);
  const ingredientsDir = path.join(manifestDir, "ingredients");
  const qaDir = path.join(manifestDir, "qa");
  const clipsDir = path.join(manifestDir, "clips");
  const audioDir = path.join(manifestDir, "audio");
  const finalDir = path.join(manifestDir, "final");
  const outputDir = path.join(manifestDir, "output");
  const thumbnailsDir = path.join(manifestDir, "thumbnails");
  const shortsDir = path.join(manifestDir, "shorts");
  const driveStatePath = path.join(manifestDir, ".drive-sync-state.json");
  const scriptMdPath = path.join(manifestDir, "script.md");
  const scriptMdMtimeMs = statMtimeMsSafe(scriptMdPath);
  const driveStateMtimeMs = statMtimeMsSafe(driveStatePath);
  let shortsFingerprintSig = String(statMtimeMsSafe(shortsDir));
  try {
    if (fs.existsSync(shortsDir)) {
      const subSig = fs
        .readdirSync(shortsDir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith("."))
        .map((e) => `${e.name}:${statMtimeMsSafe(path.join(shortsDir, e.name))}`)
        .sort()
        .join(",");
      if (subSig) shortsFingerprintSig += `:${subSig}`;
    }
  } catch {
    // ignore
  }

  // Fast mtime fingerprint check: returns cached snapshot in ~5ms on WSL2 9p if nothing changed!
  const baseId = String(flowConversationId || "").replace(/^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/, "");
  const snapCacheKey = `${scope}::${cwd}::${found.manifestPath}`;
  const catalogSig = allManifests.map((m) => `${path.basename(path.dirname(m.manifestPath))}:${m.mtimeMs}`).join(",");
  const fingerprint = [
    scope,
    found.manifestPath,
    found.mtimeMs,
    scriptMdMtimeMs,
    statMtimeMsSafe(ingredientsDir),
    statMtimeMsSafe(qaDir),
    statMtimeMsSafe(clipsDir),
    statMtimeMsSafe(audioDir),
    statMtimeMsSafe(finalDir),
    statMtimeMsSafe(outputDir),
    statMtimeMsSafe(thumbnailsDir),
    shortsFingerprintSig,
    driveStateMtimeMs,
    isTurnRunning ? "1" : "0",
    isLatestVideo ? "1" : "0",
    baseId,
    catalogSig,
  ].join("|");
  const cachedSnap = snapshotCacheByCwd.get(snapCacheKey);
  if (cachedSnap && cachedSnap.fingerprint === fingerprint) {
    return cachedSnap.snapshot;
  }

  const rawAvailableVideos = allManifests.slice(0, 40).map((m, idx) => ({
    ...summarizeManifestOption(m, resolvedCwd, scope, idx === 0),
    isCurrent: m.manifestPath === found.manifestPath,
  }));
  // Cross-count top-level linked Shorts onto their parent Long Videos + resolve parent titles
  const longBySlug = new Map();
  for (const v of rawAvailableVideos) {
    if (v.videoKind === "LONG") {
      longBySlug.set(v.storySlug.toLowerCase(), v);
      if (v.projectRelDir) longBySlug.set(v.projectRelDir.toLowerCase(), v);
    }
  }
  const crossLinkedCountBySlug = new Map();
  for (const v of rawAvailableVideos) {
    if (v.videoKind === "SHORT" && v.linkedLongSlug) {
      const parent = longBySlug.get(v.linkedLongSlug.toLowerCase());
      if (parent) {
        if (!v.linkedLongTitle) v.linkedLongTitle = parent.titleHi;
        const pk = parent.storySlug.toLowerCase();
        crossLinkedCountBySlug.set(pk, (crossLinkedCountBySlug.get(pk) || 0) + 1);
      }
    }
  }
  const availableVideos = rawAvailableVideos.map((v) => ({
    projectRelDir: v.projectRelDir,
    storySlug: v.storySlug,
    titleHi: v.titleHi,
    titleEn: v.titleEn,
    videoKind: v.videoKind,
    linkMode: v.linkMode,
    linkedLongSlug: v.linkedLongSlug,
    linkedLongTitle: v.linkedLongTitle,
    engine: v.engine,
    status: v.status,
    format: v.format,
    completedParts: v.completedParts,
    totalPartsPlanned: v.totalPartsPlanned,
    overallPct: v.overallPct,
    updatedAt: v.updatedAt,
    hasThumbnail: v.hasThumbnail,
    linkedShortsCount:
      v.linkedShortsCount + (crossLinkedCountBySlug.get(v.storySlug.toLowerCase()) || 0),
    driveFolderUrl: v.driveFolderUrl,
    isLatest: v.isLatest,
    isCurrent: v.isCurrent,
  }));

  const manifest = readJsonSafe(found.manifestPath);
  if (!manifest || typeof manifest !== "object") return null;

  const driveState = driveStateMtimeMs > 0 ? readJsonSafe(driveStatePath) : null;
  const driveFilesByStoryRel = new Map();
  if (driveState?.files && typeof driveState.files === "object") {
    for (const [relKey, entry] of Object.entries(driveState.files)) {
      const fid = String(entry?.fileId || "").trim();
      if (fid && fid !== "ok") {
        driveFilesByStoryRel.set(relKey.replace(/\\/g, "/").toLowerCase(), fid);
      }
    }
  }
  const resolvedManifestDir = path.resolve(manifestDir);
  const lookupDriveFileId = (absPath) => {
    if (!absPath || driveFilesByStoryRel.size === 0) return null;
    const relFromStory = path.relative(resolvedManifestDir, path.resolve(absPath)).split(path.sep).join("/").toLowerCase();
    return driveFilesByStoryRel.get(relFromStory) || null;
  };

  const ingredientsIdx = indexDirFiles(ingredientsDir);
  const qaIdx = indexDirFiles(qaDir);
  const clipsIdx = indexDirFiles(clipsDir);
  const audioIdx = indexDirFiles(audioDir);
  const finalIdx = indexDirFiles(finalDir);
  const outputIdx = indexDirFiles(outputDir);
  const thumbnailsIdx = indexDirFiles(thumbnailsDir);

  const toRelNoStat = (absPath) => {
    if (!absPath || !cwd) return "";
    const resolvedFile = path.resolve(absPath);
    const rel = path.relative(resolvedCwd, resolvedFile);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return "";
    return rel.split(path.sep).join("/");
  };

  const resolveIndexedFile = (relOrAbs, fallbackBaseName, preferIdx = ingredientsIdx) => {
    const raw = String(relOrAbs || "").trim();
    if (raw) {
      const baseLower = path.basename(raw).toLowerCase();
      if (preferIdx?.byLowerName.has(baseLower)) {
        return preferIdx.byLowerName.get(baseLower);
      }
      if (qaIdx.byLowerName.has(baseLower)) return qaIdx.byLowerName.get(baseLower);
      if (clipsIdx.byLowerName.has(baseLower)) return clipsIdx.byLowerName.get(baseLower);
      if (audioIdx.byLowerName.has(baseLower)) return audioIdx.byLowerName.get(baseLower);
      // Fallback only for non-standard paths outside ingredients/qa/clips/audio
      if (!/^(?:ingredients|qa|clips|audio)[/\\]/i.test(raw)) {
        const candidate = path.isAbsolute(raw) ? raw : path.resolve(manifestDir, raw);
        const mt = statMtimeMsSafe(candidate);
        if (mt > 0) return { name: path.basename(candidate), absPath: candidate, mtimeMs: mt };
      }
    }
    if (fallbackBaseName && preferIdx) {
      const hit = preferIdx.byBaseNoExt.get(String(fallbackBaseName).toLowerCase());
      if (hit) return hit;
    }
    return null;
  };

  const projectRelDir = toRelNoStat(manifestDir);
  const bibleRel = manifest.bible_path || manifest.biblePath || "";
  let biblePath = bibleRel
    ? path.isAbsolute(bibleRel)
      ? bibleRel
      : path.resolve(manifestDir, bibleRel)
    : "";
  if (!biblePath || statMtimeMsSafe(biblePath) === 0) {
    const localBible = path.join(manifestDir, "bible.json");
    if (statMtimeMsSafe(localBible) > 0) biblePath = localBible;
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
      const cleanCharKey = String(c.id || k).replace(/^@/, "");
      const sheetKey = cleanCharKey.startsWith("char_") ? cleanCharKey : `char_${cleanCharKey}`;
      seenCharIds.add(sheetKey.toLowerCase());
      const sheet = refSheetsObj[sheetKey] || refSheetsObj[k] || null;
      const refPath = sheet?.path || c.reference_sheet || c.shared_asset_path || "";
      const imgInfo = resolveIndexedFile(refPath, sheetKey, ingredientsIdx);
      const imageRelPath = imgInfo ? toRelNoStat(imgInfo.absPath) : "";
      const imageMtimeMs = imgInfo ? imgInfo.mtimeMs : null;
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
        voiceTimbreLock: String(c.voice_timbre_lock || c.voice_profile_flow || ""),
        forbiddenDrift: Array.isArray(c.forbidden_drift) ? c.forbidden_drift.map(String) : [],
        refPath,
        imageRelPath,
        imageMtimeMs,
        driveFileId: imgInfo ? lookupDriveFileId(imgInfo.absPath) : null,
        status,
        qaPassed: Boolean(sheet?.qa_passed ?? refExists),
      });
    }
  } else {
    for (const [k, s] of Object.entries(refSheetsObj)) {
      if (!k.toLowerCase().startsWith("char_")) continue;
      seenCharIds.add(k.toLowerCase());
      const imgInfo = resolveIndexedFile(s?.path || "", k, ingredientsIdx);
      const imageRelPath = imgInfo ? toRelNoStat(imgInfo.absPath) : "";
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
        imageMtimeMs: imgInfo ? imgInfo.mtimeMs : null,
        driveFileId: imgInfo ? lookupDriveFileId(imgInfo.absPath) : null,
        status: normalizeStatus(s?.status),
        qaPassed: Boolean(s?.qa_passed ?? Boolean(imageRelPath)),
      });
    }
  }
  // Also auto-discover any char_*.jpg/png or CH##_*.jpg/png in ingredients/ not listed in bible.json
  for (const info of ingredientsIdx.entries) {
    if (!/^(?:char_|ch\d{2}[_\-. ]).*\.(jpg|jpeg|png|webp)$/i.test(info.name)) continue;
    const baseIdChar = info.name.replace(/\.[^.]+$/, "");
    if (seenCharIds.has(baseIdChar.toLowerCase())) continue;
    seenCharIds.add(baseIdChar.toLowerCase());
    const imageRelPath = toRelNoStat(info.absPath);
    if (!imageRelPath) continue;
    const label = baseIdChar.replace(/^(?:char_|ch\d{2}[_\-. ])/i, "").replace(/_/g, " ");
    characters.push({
      id: baseIdChar,
      nameHi: label,
      nameEn: label,
      role: /^ch00/i.test(baseIdChar) ? "Master Cast Lineup" : "Character Sheet",
      faceHairLock: "",
      wardrobeLock: "",
      voiceProfile: "",
      forbiddenDrift: [],
      refPath: `ingredients/${info.name}`,
      imageRelPath,
      imageMtimeMs: info.mtimeMs,
      driveFileId: lookupDriveFileId(info.absPath),
      status: "done",
      qaPassed: true,
    });
  }

  // Build normalized environments list
  const environments = [];
  const seenEnvIds = new Set();
  const bibleEnvs = bible?.environments || bible?.environments_single_use_anti_clone;
  if (bibleEnvs && typeof bibleEnvs === "object") {
    const entries = Array.isArray(bibleEnvs)
      ? bibleEnvs.map((e, i) => [String(e.id || e.env_id || `env_${i + 1}`).replace(/^@/, ""), e])
      : Object.entries(bibleEnvs);
    for (const [k, e] of entries) {
      if (!e || typeof e !== "object") continue;
      const rawSheetId = String(e.id || e.env_id || (k.startsWith("env_") ? k : `env_${k}`)).replace(/^@/, "");
      const sheetKey = rawSheetId;
      seenEnvIds.add(sheetKey.toLowerCase());
      const sheet = refSheetsObj[sheetKey] || refSheetsObj[k] || null;
      const refPath = sheet?.path || e.file_path || e.reference_plate || e.reference_sheet || "";
      const imgInfo = resolveIndexedFile(refPath, sheetKey, ingredientsIdx);
      const imageRelPath = imgInfo ? toRelNoStat(imgInfo.absPath) : "";
      const imageMtimeMs = imgInfo ? imgInfo.mtimeMs : null;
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
        driveFileId: imgInfo ? lookupDriveFileId(imgInfo.absPath) : null,
        status,
        qaPassed: Boolean(sheet?.qa_passed ?? refExists),
      });
    }
  } else {
    for (const [k, s] of Object.entries(refSheetsObj)) {
      if (!k.toLowerCase().startsWith("env_")) continue;
      seenEnvIds.add(k.toLowerCase());
      const imgInfo = resolveIndexedFile(s?.path || "", k, ingredientsIdx);
      const imageRelPath = imgInfo ? toRelNoStat(imgInfo.absPath) : "";
      environments.push({
        id: k,
        nameHi: String(s?.name_hi || s?.name_en || k.replace(/^env_/i, "").replace(/_/g, " ")),
        nameEn: String(s?.name_en || k.replace(/^env_/i, "").replace(/_/g, " ")),
        description: "",
        refPath: s?.path || "",
        imageRelPath,
        imageMtimeMs: imgInfo ? imgInfo.mtimeMs : null,
        driveFileId: imgInfo ? lookupDriveFileId(imgInfo.absPath) : null,
        status: normalizeStatus(s?.status),
        qaPassed: Boolean(s?.qa_passed ?? Boolean(imageRelPath)),
      });
    }
  }
  // Auto-discover any env_*.jpg/png or LOC##_*.jpg/png in ingredients/
  for (const info of ingredientsIdx.entries) {
    if (!/^(?:env_|loc\d{2}[_\-. ]).*\.(jpg|jpeg|png|webp)$/i.test(info.name)) continue;
    const baseIdEnv = info.name.replace(/\.[^.]+$/, "");
    if (seenEnvIds.has(baseIdEnv.toLowerCase())) continue;
    seenEnvIds.add(baseIdEnv.toLowerCase());
    const imageRelPath = toRelNoStat(info.absPath);
    if (!imageRelPath) continue;
    const label = baseIdEnv.replace(/^(?:env_|loc\d{2}[_\-. ])/i, "").replace(/_/g, " ");
    environments.push({
      id: baseIdEnv,
      nameHi: label,
      nameEn: label,
      description: "",
      refPath: `ingredients/${info.name}`,
      imageRelPath,
      imageMtimeMs: info.mtimeMs,
      driveFileId: lookupDriveFileId(info.absPath),
      status: "done",
      qaPassed: true,
    });
  }

  // Scan permanent QA contact sheets inside ./qa/ (qa_characters_env.jpg, qa_s01_starts.jpg, etc.)
  const qaSheets = [];
  for (const info of qaIdx.entries) {
    if (!/\.(jpg|jpeg|png|webp)$/i.test(info.name)) continue;
    const relPath = toRelNoStat(info.absPath);
    if (!relPath) continue;
    const lower = info.name.toLowerCase();
    const kind = /v9_qa|cinema_grid|3d_qa|qa_master/i.test(lower)
      ? "cinema_3d_qa"
      : /char|env|bible/i.test(lower)
      ? "characters_env"
      : /start/i.test(lower)
      ? "scene_starts"
      : /video|clip/i.test(lower)
      ? "scene_videos"
      : "other";
    const title = info.name
      .replace(/\.[^.]+$/, "")
      .replace(/^qa_/i, "QA: ")
      .replace(/_/g, " ");
    qaSheets.push({
      id: info.name.replace(/\.[^.]+$/, ""),
      title,
      relPath,
      mtimeMs: info.mtimeMs,
      driveFileId: lookupDriveFileId(info.absPath),
      kind,
    });
  }
  qaSheets.sort((a, b) => {
    const order = { cinema_3d_qa: 0, characters_env: 1, scene_starts: 2, scene_videos: 3, other: 4 };
    return (
      (order[a.kind] ?? 9) - (order[b.kind] ?? 9) ||
      (Number(b.mtimeMs || 0) - Number(a.mtimeMs || 0)) ||
      a.id.localeCompare(b.id)
    );
  });

  // Discover high-CTR YouTube Thumbnails (manifest.custom_thumbnail, manifest.thumbnails[], final/*.jpg|png|webp, thumbnails/*)
  const normalizeThumbModel = (rawModel, fallbackPath = "") => {
    const raw = String(rawModel || "").trim();
    const combined = `${raw} ${fallbackPath}`.toLowerCase();
    if (/nano[\s_-]*banana[\s_-]*pro|nb[\s_-]*pro/i.test(combined)) return "Nano Banana Pro";
    if (/nano[\s_-]*banana[\s_-]*3|nb3/i.test(combined)) return "Nano Banana 3";
    if (/nano[\s_-]*banana[\s_-]*2[._-]?1|nb21/i.test(combined)) return "Nano Banana 2.1";
    if (/nano[\s_-]*banana[\s_-]*lite/i.test(combined)) return "Nano Banana Lite";
    return raw || "";
  };

  const thumbnails = [];
  const seenThumbRelPaths = new Map(); // lower relPath -> index in thumbnails
  const registerThumbnail = (imgInfo, meta = {}) => {
    if (!imgInfo || !imgInfo.absPath) return;
    if (!/\.(jpg|jpeg|png|webp)$/i.test(imgInfo.name || imgInfo.absPath)) return;
    const relPath = toRelNoStat(imgInfo.absPath);
    if (!relPath) return;
    const key = relPath.toLowerCase();
    const detectedModel = normalizeThumbModel(
      meta.imageModel || meta.image_model_ui_label || meta.image_model || meta.model,
      `${imgInfo.name} ${meta.base_art || meta.baseArt || ""}`
    );
    const titleFallback = imgInfo.name
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .trim();
    const item = {
      id: meta.id || imgInfo.name.replace(/\.[^.]+$/, ""),
      title: String(meta.title || meta.title_hi_on_thumbnail || titleFallback),
      fileName: imgInfo.name,
      relPath,
      mtimeMs: imgInfo.mtimeMs || statMtimeMsSafe(imgInfo.absPath) || null,
      sizeBytes: Number(imgInfo.size || (meta.size_kb ? Math.round(Number(meta.size_kb) * 1024) : 0)) || null,
      driveFileId: lookupDriveFileId(imgInfo.absPath),
      imageModel: detectedModel || "",
      resolution: String(meta.resolution || ""),
      titleOnThumbnail: String(meta.title_hi_on_thumbnail || meta.titleOnThumbnail || ""),
      youtubeVideoId: String(meta.youtube_video_id || meta.youtubeVideoId || ""),
      qaPassed: Boolean(meta.qa_passed ?? meta.qaPassed ?? true),
      isPrimary: Boolean(meta.isPrimary),
    };
    if (seenThumbRelPaths.has(key)) {
      const idx = seenThumbRelPaths.get(key);
      const prev = thumbnails[idx];
      thumbnails[idx] = {
        ...prev,
        ...item,
        imageModel: item.imageModel || prev.imageModel,
        resolution: item.resolution || prev.resolution,
        titleOnThumbnail: item.titleOnThumbnail || prev.titleOnThumbnail,
        youtubeVideoId: item.youtubeVideoId || prev.youtubeVideoId,
        driveFileId: item.driveFileId || prev.driveFileId,
        isPrimary: Boolean(prev.isPrimary || item.isPrimary),
      };
      return;
    }
    seenThumbRelPaths.set(key, thumbnails.length);
    thumbnails.push(item);
  };

  const resolveThumbnailFile = (rawPath) => {
    const raw = String(rawPath || "").trim();
    if (!raw) return null;
    const baseLower = path.basename(raw).toLowerCase();
    if (finalIdx.byLowerName.has(baseLower)) return finalIdx.byLowerName.get(baseLower);
    if (outputIdx.byLowerName.has(baseLower)) return outputIdx.byLowerName.get(baseLower);
    if (thumbnailsIdx.byLowerName.has(baseLower)) return thumbnailsIdx.byLowerName.get(baseLower);
    if (ingredientsIdx.byLowerName.has(baseLower)) return ingredientsIdx.byLowerName.get(baseLower);
    if (qaIdx.byLowerName.has(baseLower)) return qaIdx.byLowerName.get(baseLower);
    const candidate = path.isAbsolute(raw) ? raw : path.resolve(manifestDir, raw);
    try {
      const st = fs.statSync(candidate);
      if (st.isFile()) {
        return {
          name: path.basename(candidate),
          absPath: candidate,
          mtimeMs: Math.floor(st.mtimeMs),
          size: Number(st.size || 0),
        };
      }
    } catch {
      // missing
    }
    return null;
  };

  if (manifest.custom_thumbnail && typeof manifest.custom_thumbnail === "object") {
    const ct = manifest.custom_thumbnail;
    const info = resolveThumbnailFile(ct.file || ct.path || ct.relPath);
    if (info) {
      registerThumbnail(info, { ...ct, isPrimary: true });
    }
  }
  if (Array.isArray(manifest.thumbnails)) {
    for (const th of manifest.thumbnails) {
      if (!th || typeof th !== "object") continue;
      const info = resolveThumbnailFile(th.file || th.path || th.relPath);
      if (info) {
        registerThumbnail(info, th);
      }
    }
  }
  // Auto-discover any thumbnail/poster images saved inside final/, output/, or thumbnails/
  for (const idxDir of [finalIdx, outputIdx, thumbnailsIdx]) {
    for (const info of idxDir.entries) {
      if (!/\.(jpg|jpeg|png|webp)$/i.test(info.name)) continue;
      registerThumbnail(info, {});
    }
  }
  // Newest thumbnail always surfaces first so newly generated Nano Banana Pro thumbnails show up front immediately!
  thumbnails.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0) || (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0));
  if (thumbnails.length > 0) {
    thumbnails[0].isPrimary = true;
  }
  const primaryThumbnail = thumbnails[0] || null;

  // Normalize scenes -> parts hierarchy (supports both top-level manifest.scenes and zones.{instant_0_00_viral_hook, main_documentary})
  const sceneEntries = extractManifestSceneEntries(manifest);
  const scriptLinesByKey = parseScriptMdByPartKey(scriptMdPath);

  let runningSec = 0;
  let totalPartsInManifest = 0;
  let completedParts = 0;
  let activeParts = 0;
  let startFramesDone = 0;

  const scenes = sceneEntries.map(([sceneKey, sc], sIdx) => {
    const numMatch = String(sceneKey).match(/(\d+)/);
    const explicitSceneNum =
      sc?.scene_number !== undefined
        ? Number(sc.scene_number)
        : sc?.scene !== undefined
        ? Number(sc.scene)
        : sc?.scene_index !== undefined
        ? Number(sc.scene_index)
        : null;
    const sceneNumber =
      explicitSceneNum !== null && !Number.isNaN(explicitSceneNum)
        ? explicitSceneNum
        : /^hook/i.test(String(sceneKey))
        ? 0
        : numMatch
        ? Number.parseInt(numMatch[1], 10)
        : sIdx + 1;
    const rawParts = sc?.parts;
    const partEntries = Array.isArray(rawParts)
      ? rawParts.map((p, pIdx) => [
          p.part_key || p.clip_id || p.part_id || p.id || (sceneNumber === 0 ? `hook_p${String(pIdx + 1).padStart(2, "0")}` : `s${String(sceneNumber).padStart(2, "0")}_p${String(pIdx + 1).padStart(2, "0")}`),
          p,
        ])
      : rawParts && typeof rawParts === "object"
      ? Object.entries(rawParts)
      : [];

    let sceneDone = 0;
    let sceneInProgress = 0;
    const parts = partEntries.map(([partKey, p], pIdx) => {
      const nums = parsePartNums(partKey, sceneNumber, pIdx + 1);
      const partStatus = normalizeStatus(p?.status || p?.video_status || p?.image_status);
      const activeStage = String(p?.active_stage || "").trim().toLowerCase();
      const rawType = String(p?.type || p?.audio_tag || p?.audio_type || "NARRATOR").replace(/^\[+|\]+$/g, "").trim();
      const isDialogue = /^dialogue/i.test(rawType);
      const speakerName = isDialogue
        ? rawType.replace(/^dialogue\s*:?\s*/i, "").trim() || "Character"
        : "Narrator (Female)";

      const sfPrefix =
        nums.sceneNumber === 0
          ? `hook_p${String(nums.partNumber).padStart(2, "0")}_start`
          : `s${String(nums.sceneNumber).padStart(2, "0")}_p${String(nums.partNumber).padStart(2, "0")}_start`;
      let sfInfo = resolveIndexedFile(p?.start_frame || p?.image_file || p?.frame_file || "", sfPrefix, ingredientsIdx);
      if (!sfInfo && nums.sceneNumber > 0) {
        const sPad2 = String(nums.sceneNumber).padStart(2, "0");
        const pPad2 = String(nums.partNumber).padStart(2, "0");
        const shotAltRe = new RegExp(`^(?:s${sPad2}_p${pPad2}_(?:ar|br|mg)|ep\\d+_sc${sPad2}_sh${pPad2}_(?:ar|br|mg))`, "i");
        sfInfo = ingredientsIdx.entries.find((e) => /\.(jpg|jpeg|png|webp)$/i.test(e.name) && shotAltRe.test(e.name)) || null;
      }
      const startFrameRelPath = sfInfo ? toRelNoStat(sfInfo.absPath) : "";
      const startFrameMtimeMs = sfInfo ? sfInfo.mtimeMs : null;
      const startFrameDone = Boolean(startFrameRelPath || partStatus === "done");
      const rawShotHint = `${p?.shot_type || ""} ${partKey || ""} ${sfInfo?.name || ""}`;
      const shotMatch = rawShotHint.match(/(?:^|[_\s\[-])(AR|BR|MG)(?:$|[_\s\]-])/i);
      const shotType = shotMatch ? shotMatch[1].toUpperCase() : "";
      const flowClipRef = p?.flow_clip || p?.clip_file || p?.video_file || "";
      const flowClipDone = Boolean(
        partStatus === "done" ||
          (flowClipRef && resolveIndexedFile(flowClipRef, "", clipsIdx))
      );
      const audioDone = Boolean(
        partStatus === "done" ||
          (isDialogue ? p?.native_flow_dialogue_preserved : p?.narrator_audio && resolveIndexedFile(p.narrator_audio, "", audioIdx))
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
      const dur = Number(p?.flow_duration_sec || p?.duration_sec || 8);
      runningSec += 8;
      const timeRange = p?.time_range || p?.timecode || `${formatTimeSec(startSec)}–${formatTimeSec(startSec + 8)}`;
      const canonicalScriptKey =
        nums.sceneNumber === 0
          ? `hook_p${String(nums.partNumber).padStart(2, "0")}`
          : `s${String(nums.sceneNumber).padStart(2, "0")}_p${String(nums.partNumber).padStart(2, "0")}`;
      const normPartKey = String(partKey || "").toLowerCase().replace(/[\-.]/g, "_");
      const scriptMdLine = scriptLinesByKey.get(normPartKey) || scriptLinesByKey.get(canonicalScriptKey) || "";

      return {
        partKey,
        sceneNumber: nums.sceneNumber,
        partNumber: nums.partNumber,
        label: String(p?.part_id || (p?.part ? `Part ${p.part}` : nums.sceneNumber === 0 ? `Hook H.${nums.partNumber}` : `Part ${nums.sceneNumber}.${nums.partNumber}`)),
        timeRange,
        type: rawType,
        speakerKind: isDialogue ? "DIALOGUE" : "NARRATOR",
        speakerName,
        tag: String(p?.tag || p?.beat_tag || p?.beat_type || p?.pillar || ""),
        spokenHindi: String(
          p?.spoken_hindi ||
            p?.spoken_hi ||
            p?.spoken_text ||
            p?.spoken ||
            p?.vo_hi ||
            p?.dialogue_hi ||
            p?.narration_hi ||
            p?.voiceover_hi ||
            p?.voiceover ||
            p?.script_line ||
            p?.script ||
            p?.dialogue ||
            p?.narration ||
            p?.text ||
            scriptMdLine ||
            ""
        ),
        status: partStatus,
        activeStage,
        shotType,
        cameraAngle: String(p?.camera_angle || p?.camera_shot || ""),
        cameraMove: String(p?.camera_move || ""),
        eyeline: String(p?.eyeline || ""),
        continuityMethod: String(p?.continuity_method || ""),
        flowDurationSec: Number(p?.flow_duration_sec || 0) || null,
        narratorDurationSec: Number(p?.narrator_duration_sec || 0) || null,
        creditsUsed: Number(p?.credits_used || 0),
        qaPassed: qaDone,
        nativeDialoguePreserved: Boolean(p?.native_flow_dialogue_preserved),
        startFrameRelPath,
        startFrameMtimeMs,
        startFrameDriveFileId: sfInfo ? lookupDriveFileId(sfInfo.absPath) : null,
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
    const qaStartsInfo = resolveIndexedFile(
      sc?.qa_starts_sheet || "",
      `qa_s${sPad}_starts`,
      qaIdx
    );
    const qaStartsRelPath = qaStartsInfo ? toRelNoStat(qaStartsInfo.absPath) : "";
    const startFramesReadyInScene = parts.filter((pt) => Boolean(pt.startFrameRelPath)).length;

    const totalSceneParts = Math.max(parts.length, Number(sc?.total_scene_parts || sc?.parts_count || 0));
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
      qaStartsDriveFileId: qaStartsInfo ? lookupDriveFileId(qaStartsInfo.absPath) : null,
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
    Number(
      bible?.format?.total_parts_planned ||
        manifest.total_parts_planned ||
        manifest.total_beats_planned ||
        manifest.counts?.total_spoken_beats ||
        0
    )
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

  const assetCount =
    characters.filter((c) => Boolean(c.imageRelPath)).length +
    environments.filter((e) => Boolean(e.imageRelPath)).length +
    qaSheets.length +
    thumbnails.length +
    startFramesDone;

  // Discover linked 9:16 Shorts inside <manifestDir>/shorts/ (and shorts/short_01..04/ + manifest.linked_shorts/teaser_shorts)
  const linkedLongTitle = String(
    manifest.title_hi || manifest.title_en || manifest.story_slug || path.basename(manifestDir)
  );
  const linkedLongSlug = String(manifest.story_slug || path.basename(manifestDir));
  const linkedLongYoutubeId = String(
    manifest.youtube_video_id ||
      manifest.youtubeVideoId ||
      manifest.custom_thumbnail?.youtube_video_id ||
      primaryThumbnail?.youtubeVideoId ||
      ""
  ).trim();
  const linkedShorts = [];
  const seenShortKeys = new Set();
  let linkedShortsScriptRelPath = null;

  const manifestShortMetaByFile = new Map();
  const rawManifestShorts = manifest.linked_shorts || manifest.teaser_shorts || manifest.shorts;
  if (Array.isArray(rawManifestShorts)) {
    for (const ms of rawManifestShorts) {
      if (!ms || typeof ms !== "object") continue;
      const keyName = path.basename(String(ms.file || ms.path || ms.id || "")).toLowerCase();
      if (keyName) manifestShortMetaByFile.set(keyName, ms);
    }
  }

  const pickPosterInDir = (dir) => {
    for (const candidateSub of ["qa", "ingredients", ""]) {
      const scanDir = candidateSub ? path.join(dir, candidateSub) : dir;
      try {
        if (!fs.existsSync(scanDir)) continue;
        const img = fs
          .readdirSync(scanDir, { withFileTypes: true })
          .find((e) => e.isFile() && /\.(jpg|jpeg|png|webp)$/i.test(e.name));
        if (img) {
          const abs = path.join(scanDir, img.name);
          return {
            posterRelPath: toRelNoStat(abs),
            posterMtimeMs: statMtimeMsSafe(abs) || null,
            posterDriveFileId: lookupDriveFileId(abs),
          };
        }
      } catch {
        // ignore
      }
    }
    return { posterRelPath: "", posterMtimeMs: null, posterDriveFileId: null };
  };

  if (fs.existsSync(shortsDir)) {
    try {
      const topEntries = fs.readdirSync(shortsDir, { withFileTypes: true });
      for (const ent of topEntries) {
        if (ent.name.startsWith(".")) continue;
        const full = path.join(shortsDir, ent.name);
        if (ent.isFile() && /\.md$/i.test(ent.name) && /script/i.test(ent.name) && !linkedShortsScriptRelPath) {
          linkedShortsScriptRelPath = toRelNoStat(full) || null;
        }
        if (ent.isFile() && /\.mp4$/i.test(ent.name)) {
          const relPath = toRelNoStat(full);
          const key = relPath.toLowerCase();
          if (!relPath || seenShortKeys.has(key)) continue;
          seenShortKeys.add(key);
          let stSize = 0;
          let stMtime = 0;
          try {
            const st = fs.statSync(full);
            stSize = Number(st.size || 0);
            stMtime = Math.floor(st.mtimeMs);
          } catch {}
          const meta = manifestShortMetaByFile.get(ent.name.toLowerCase()) || {};
          const niceTitle =
            meta.title ||
            ent.name
              .replace(/\.mp4$/i, "")
              .replace(/[_-]+/g, " ")
              .replace(/\b9x16\b/gi, "")
              .trim();
          linkedShorts.push({
            id: String(meta.id || ent.name.replace(/\.[^.]+$/, "")),
            title: String(niceTitle || ent.name),
            fileName: ent.name,
            relPath,
            shortSubDir: "shorts",
            aspectRatio: "9:16",
            linkMode: "linked",
            status: "done",
            sizeBytes: stSize || null,
            mtimeMs: stMtime || null,
            driveFileId: lookupDriveFileId(full),
            posterRelPath: "",
            posterMtimeMs: null,
            posterDriveFileId: null,
            linkedLongTitle,
            linkedLongSlug,
            linkedLongYoutubeId,
            sourceWindow: String(meta.window || meta.source_window || meta.time_range || ""),
            hookText: String(meta.hook || meta.summary || ""),
          });
        } else if (ent.isDirectory() && !/^(build|clips|audio|scripts|tmp|temp)$/i.test(ent.name)) {
          // Nested short_01/ .. short_04/
          const subEntries = fs.readdirSync(full, { withFileTypes: true });
          let mp4Abs = null;
          let scriptAbs = null;
          for (const se of subEntries) {
            if (se.name.startsWith(".")) continue;
            const sFull = path.join(full, se.name);
            if (se.isFile() && /\.mp4$/i.test(se.name)) mp4Abs = sFull;
            if (se.isFile() && /\.md$/i.test(se.name)) scriptAbs = sFull;
            if (se.isDirectory() && /^(final|output)$/i.test(se.name)) {
              const deepMp4 = fs
                .readdirSync(sFull, { withFileTypes: true })
                .find((de) => de.isFile() && /\.mp4$/i.test(de.name));
              if (deepMp4) mp4Abs = path.join(sFull, deepMp4.name);
            }
          }
          const targetAbs = mp4Abs || scriptAbs;
          if (!targetAbs) continue;
          const relPath = toRelNoStat(targetAbs);
          const key = relPath.toLowerCase();
          if (!relPath || seenShortKeys.has(key)) continue;
          seenShortKeys.add(key);
          let stSize = 0;
          let stMtime = 0;
          try {
            const st = fs.statSync(targetAbs);
            stSize = Number(st.size || 0);
            stMtime = Math.floor(st.mtimeMs);
          } catch {}
          const poster = pickPosterInDir(full);
          const meta =
            manifestShortMetaByFile.get(path.basename(targetAbs).toLowerCase()) ||
            manifestShortMetaByFile.get(ent.name.toLowerCase()) ||
            {};
          linkedShorts.push({
            id: String(meta.id || ent.name),
            title: String(meta.title || ent.name.replace(/[_-]+/g, " ").trim()),
            fileName: path.basename(targetAbs),
            relPath,
            shortSubDir: `shorts/${ent.name}`,
            aspectRatio: "9:16",
            linkMode: "linked",
            status: mp4Abs ? "done" : "script_ready",
            sizeBytes: mp4Abs ? stSize || null : null,
            mtimeMs: stMtime || null,
            driveFileId: lookupDriveFileId(targetAbs),
            ...poster,
            linkedLongTitle,
            linkedLongSlug,
            linkedLongYoutubeId,
            sourceWindow: String(meta.window || meta.source_window || meta.time_range || ""),
            hookText: String(meta.hook || meta.summary || ""),
          });
        }
      }
    } catch {
      // ignore read errors
    }
  }

  // Also cross-link any top-level Short project pointing to this Long Video via manifest.linked_long_project,
  // AND collect all Standalone Short projects in the same studio scope!
  const currentKindMeta = detectVideoKindAndLink(manifest, manifestDir, scope, totalPartsPlanned);
  if (currentKindMeta.linkedLongSlug && !currentKindMeta.linkedLongTitle) {
    const parentMatch = longBySlug.get(currentKindMeta.linkedLongSlug.toLowerCase());
    if (parentMatch) currentKindMeta.linkedLongTitle = parentMatch.titleHi;
  }

  const standaloneShorts = [];
  for (const opt of rawAvailableVideos) {
    if (opt.videoKind !== "SHORT") continue;
    const optStatus =
      opt.finishedMp4RelPath || opt.overallPct >= 100
        ? "done"
        : opt.completedParts > 0 || /in_progress|running|active/i.test(opt.status || "")
        ? "in_progress"
        : "script_ready";
    const asShortItem = {
      id: opt.storySlug,
      title: opt.titleHi || opt.storySlug,
      fileName: opt.finishedMp4RelPath ? path.basename(opt.finishedMp4RelPath) : `${opt.storySlug}`,
      relPath: opt.finishedMp4RelPath || opt.projectRelDir,
      projectRelDir: opt.projectRelDir,
      shortSubDir: opt.projectRelDir,
      aspectRatio: "9:16",
      linkMode: opt.linkMode || "standalone",
      engine: opt.engine,
      overallPct: opt.overallPct,
      status: optStatus,
      sizeBytes: opt.finishedMp4Size || null,
      mtimeMs: opt.updatedAt ? new Date(opt.updatedAt).getTime() : null,
      driveFileId: opt.finishedMp4DriveFileId || null,
      driveFolderUrl: opt.driveFolderUrl || null,
      posterRelPath: opt.posterRelPath || "",
      posterMtimeMs: opt.posterMtimeMs || null,
      posterDriveFileId: opt.posterDriveFileId || null,
      linkedLongTitle: opt.linkedLongTitle || "",
      linkedLongSlug: opt.linkedLongSlug || "",
      linkedLongYoutubeId: "",
      sourceWindow: "",
      hookText: opt.hookText || "",
    };

    if (opt.linkMode === "linked") {
      const matchesCurrentLong =
        currentKindMeta.videoKind === "LONG" &&
        (opt.linkedLongSlug.toLowerCase() === linkedLongSlug.toLowerCase() ||
          opt.linkedLongSlug.toLowerCase() === projectRelDir.toLowerCase());
      const key = (asShortItem.relPath || asShortItem.id).toLowerCase();
      if (matchesCurrentLong && !seenShortKeys.has(key)) {
        seenShortKeys.add(key);
        linkedShorts.push({
          ...asShortItem,
          linkedLongTitle: opt.linkedLongTitle || linkedLongTitle,
          linkedLongSlug: opt.linkedLongSlug || linkedLongSlug,
          linkedLongYoutubeId,
        });
      }
    } else {
      standaloneShorts.push(asShortItem);
    }
  }
  linkedShorts.sort(
    (a, b) =>
      (a.status === "done" ? 0 : 1) - (b.status === "done" ? 0 : 1) ||
      (b.mtimeMs || 0) - (a.mtimeMs || 0) ||
      a.id.localeCompare(b.id)
  );
  standaloneShorts.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

  const persistedDriveSync = driveState?.videoFolderUrl
    ? {
        videoFolderName: path.basename(manifestDir),
        videoFolderUrl: driveState.videoFolderUrl,
        syncedCount: driveFilesByStoryRel.size,
        totalCount: driveFilesByStoryRel.size,
        syncing: false,
        lastSyncedAt: driveStateMtimeMs > 0 ? new Date(driveStateMtimeMs).toISOString() : null,
        error: null,
      }
    : null;

  const effectiveSteps =
    scope === "MOTION"
      ? [
          {
            id: 1,
            key: "script",
            title: "Script & Theme Bible",
            status: steps[0]?.status || "done",
            detail: `${totalScenesPlanned} Scenes • ${totalPartsPlanned || totalPartsInManifest} Beats locked`,
            doneCount: totalScenesPlanned > 0 ? 1 : 0,
            totalCount: 1,
            progressPct: totalScenesPlanned > 0 ? 100 : 0,
          },
          {
            id: 2,
            key: "voiceover",
            title: "ElevenLabs Voiceover & timings.json",
            status:
              audioIdx.entries.length > 0 || manifest.narrator_tts_ready
                ? "done"
                : isTurnRunning
                ? "in_progress"
                : "pending",
            detail:
              audioIdx.entries.length > 0
                ? `${audioIdx.entries.length} reusable audio file(s) ready (0 cr on visual edits)`
                : "Pure Devanagari Hindi TTS + exact word timings",
            doneCount: audioIdx.entries.length > 0 || manifest.narrator_tts_ready ? 1 : 0,
            totalCount: 1,
            progressPct: audioIdx.entries.length > 0 || manifest.narrator_tts_ready ? 100 : 0,
          },
          {
            id: 3,
            key: "start_frames",
            title: "Visual Previews & QA Sheets",
            status:
              qaSheets.length > 0 || startFramesDone > 0
                ? isAllComplete || (totalPartsPlanned > 0 && startFramesDone >= totalPartsPlanned) || qaSheets.length > 0
                  ? "done"
                  : "in_progress"
                : "pending",
            detail: `${qaSheets.length} QA sheet(s) • ${startFramesDone} preview frame(s) archived`,
            doneCount: qaSheets.length + startFramesDone,
            totalCount: Math.max(1, qaSheets.length + (totalPartsPlanned || totalPartsInManifest)),
            progressPct: qaSheets.length > 0 ? 100 : startFramesDone > 0 ? 50 : 0,
          },
          {
            id: 4,
            key: "batch_scenes",
            title: "Scene-by-Scene Motion Render",
            status: isAllComplete
              ? "done"
              : completedParts > 0 || activeParts > 0
              ? isTurnRunning
                ? "in_progress"
                : "pending"
              : "pending",
            detail: `${completedParts}/${totalPartsPlanned || totalPartsInManifest} scenes rendered (Remotion / Manim)`,
            doneCount: completedParts,
            totalCount: totalPartsPlanned || totalPartsInManifest || 1,
            progressPct:
              (totalPartsPlanned || totalPartsInManifest) > 0
                ? Math.round((completedParts / (totalPartsPlanned || totalPartsInManifest)) * 100)
                : 0,
          },
          {
            id: 5,
            key: "hybrid_audio",
            title: "Broadcast Audio & Master Mux",
            status: isAllComplete ? "done" : isTurnRunning && completedParts > 0 ? "in_progress" : "pending",
            detail: manifest.final_preview_qa
              ? `dynaudnorm Master (${manifest.final_preview_qa.integrated_lufs || -15.5} LUFS • 0 clips)`
              : "1.0x Voiceover + SFX + Ducked BGM (-16 to -14 LUFS)",
            doneCount: isAllComplete ? 1 : 0,
            totalCount: 1,
            progressPct: isAllComplete ? 100 : 0,
          },
          {
            id: 6,
            key: "delivery",
            title: "12-Frame Final QA & Drive Upload",
            status: isAllComplete ? "done" : "pending",
            detail: isAllComplete
              ? "Verified Master Delivered to Google Drive"
              : "12-Frame QA contact sheet + organized Drive upload",
            doneCount: isAllComplete ? 1 : 0,
            totalCount: 1,
            progressPct: isAllComplete ? 100 : 0,
          },
        ]
      : steps;

  const spokenPartsCount = scenes.reduce(
    (acc, sc) => acc + (sc.parts || []).filter((pt) => Boolean(pt.spokenHindi && pt.spokenHindi.trim())).length,
    0
  );
  const snapshot = {
    studioScope: scope,
    conversationId: scope === "MOTION" ? baseId : `flow-video-${baseId}`,
    baseConversationId: baseId,
    projectRelDir,
    storySlug: String(
      manifest.story_slug || manifest.project_slug || path.basename(path.dirname(found.manifestPath))
    ),
    titleHi: String(
      manifest.title_hi ||
        manifest.title ||
        manifest.title_en ||
        manifest.story_slug ||
        manifest.project_slug ||
        (scope === "MOTION" ? "Motion Studio Video" : "Google Flow Story")
    ),
    titleEn: String(manifest.title_en || ""),
    format: String(
      manifest.format ||
        (manifest.aspect_ratio === "9:16"
          ? "9:16 (1080x1920, 30fps)"
          : manifest.aspect_ratio === "16:9"
          ? "16:9 (1920x1080, 30fps)"
          : currentKindMeta.defaultFormat)
    ),
    videoKind: currentKindMeta.videoKind,
    linkMode: currentKindMeta.linkMode,
    linkedLongSlug: currentKindMeta.linkedLongSlug,
    linkedLongTitle: currentKindMeta.linkedLongTitle,
    engine: currentKindMeta.engine,
    model: String(
      manifest.model ||
        manifest.video_model ||
        (scope === "MOTION" ? currentKindMeta.engine || "REMOTION_MANIM" : "VEO_3_1_LITE")
    ),
    status: String(manifest.status || "in_progress"),
    stage: String(manifest.stage || ""),
    flowProjectUrl: manifest.flow_project_url || null,
    creditsPerPart: Number(manifest.credits_per_part ?? (scope === "MOTION" ? 0 : 500)),
    totalCreditsUsed: Number(manifest.total_credits_used || manifest.counts?.video_credits_spent || 0),
    remainingCredits: manifest.remaining_credits_after_batch ?? null,
    totalScenesPlanned,
    totalPartsPlanned,
    completedParts,
    activeParts,
    startFramesDone,
    spokenPartsCount,
    overallPct:
      totalPartsPlanned > 0 ? Math.round((completedParts / totalPartsPlanned) * 100) : 0,
    isTurnRunning: Boolean(isTurnRunning),
    updatedAt: new Date(Math.max(found.mtimeMs, scriptMdMtimeMs)).toISOString(),
    characters,
    environments,
    qaSheets,
    thumbnails,
    primaryThumbnail,
    linkedShorts,
    linkedShortsCount: linkedShorts.length,
    standaloneShorts,
    standaloneShortsCount: standaloneShorts.length,
    linkedShortsScriptRelPath,
    linkedLongYoutubeId,
    assetCount,
    driveSyncedCount: driveFilesByStoryRel.size,
    driveSync: persistedDriveSync,
    steps: effectiveSteps,
    scenes,
    finalPreviewOutput: manifest.final_preview_output || null,
    finalPreviewQa: manifest.final_preview_qa || null,
    isLatestVideo,
    availableVideos,
  };
  snapshotCacheByCwd.set(snapCacheKey, { fingerprint, snapshot });
  return snapshot;
}

export function scanLinkedFlowProgress(
  linkedConvIds,
  getMappedCliSession,
  isChannelBusy,
  sendJson,
  { onlyConversationId = null, projectRelDir = null, requestId = null, forceRefresh = false } = {}
) {
  if (!linkedConvIds || typeof getMappedCliSession !== "function" || typeof sendJson !== "function") {
    return;
  }
  const onlyRaw = onlyConversationId ? String(onlyConversationId).trim() : "";
  const targetScope = onlyRaw ? (onlyRaw.startsWith("flow-") ? "FLOW" : "MOTION") : null;
  const targetBaseId = onlyRaw
    ? onlyRaw.replace(/^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/, "")
    : null;
  const isSpecificProject = Boolean(projectRelDir && String(projectRelDir).trim());
  const seenKeys = new Set();
  for (const convId of linkedConvIds) {
    const raw = String(convId || "").trim();
    if (!raw) continue;
    const scope = raw.startsWith("flow-") ? "FLOW" : "MOTION";
    const baseId = raw.replace(/^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/, "");
    const seenKey = `${scope}:${baseId}`;
    if (!baseId || seenKeys.has(seenKey)) continue;
    if (targetBaseId && baseId !== targetBaseId) continue;
    if (targetScope && scope !== targetScope) continue;
    seenKeys.add(seenKey);

    const session =
      scope === "FLOW"
        ? getMappedCliSession(`flow-video-${baseId}`) ||
          getMappedCliSession(`flow-prompt-${baseId}`) ||
          getMappedCliSession(baseId)
        : getMappedCliSession(baseId) ||
          getMappedCliSession(`prompt-eng-${baseId}`) ||
          getMappedCliSession(`analyze-${baseId}`);
    const cwd = session?.cwd;
    if (!cwd) continue;

    const targetConvForBusy = scope === "FLOW" ? `flow-video-${baseId}` : baseId;
    const busy =
      typeof isChannelBusy === "function" ? isChannelBusy(targetConvForBusy) : false;
    const snapshot = buildFlowProgressSnapshot(
      cwd,
      targetConvForBusy,
      busy,
      scope,
      isSpecificProject ? String(projectRelDir).trim() : null,
      { forceRefresh: Boolean(forceRefresh || isSpecificProject) }
    );
    if (!snapshot) continue;

    if (!isSpecificProject && !requestId) {
      const availSig = (snapshot.availableVideos || [])
        .map((v) => `${v.storySlug}:${v.updatedAt}:${v.completedParts}`)
        .join(",");
      const sig = `${snapshot.updatedAt}|${snapshot.completedParts}|${snapshot.activeParts}|${snapshot.spokenPartsCount || 0}|${snapshot.assetCount}|${snapshot.thumbnails?.length || 0}|${snapshot.primaryThumbnail?.mtimeMs || 0}|${snapshot.linkedShortsCount || 0}|${snapshot.linkedShorts?.[0]?.mtimeMs || 0}|${snapshot.standaloneShortsCount || 0}|${snapshot.videoKind || ""}|${snapshot.driveSyncedCount || 0}|${snapshot.status}|${busy}|${availSig}`;
      if (lastSignatureByConv.get(seenKey) === sig) continue;
      lastSignatureByConv.set(seenKey, sig);
    }

    sendJson({
      type: "flow.progress",
      studioScope: scope,
      conversationId: snapshot.conversationId,
      baseConversationId: baseId,
      ...(requestId ? { requestId: String(requestId) } : {}),
      ...(isSpecificProject ? { projectRelDir: snapshot.projectRelDir || String(projectRelDir).trim() } : {}),
      progress: snapshot,
    });
  }
}
