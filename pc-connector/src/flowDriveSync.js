import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

/**
 * Automatically uploads all related assets of every Google Flow video/story into a
 * dedicated organized folder on the creator's connected Google Drive:
 *
 *   Social Studio - Google Flow/
 *     └── <YYYY-MM>_<video_slug>/
 *           ├── 01_Characters/            (ingredients/char_*.jpg|png|webp)
 *           ├── 02_Environments/          (ingredients/env_*.jpg|png|webp)
 *           ├── 03_QA_Sheets/             (qa/*.jpg|png|webp)
 *           ├── 04_Start_Frames/
 *           │     ├── Scene_01/           (ingredients/s01_p01_start.jpg..)
 *           │     ├── Scene_02/           (ingredients/s02_p01_start.jpg..)
 *           │     └── ...
 *           ├── 05_Script_&_Bible/        (script.md, bible.json, production_manifest.json)
 *           └── 06_Final_Video/           (final/* thumbnail images; .mp4 uploads here too!)
 *
 * Persists per-video sync state in `<storyDir>/.drive-sync-state.json` (never deletes any
 * local ingredients/ or qa/ file!), updates regenerated images in place on Drive, and runs
 * asynchronously with gentle concurrency so it never blocks Node's event loop.
 */

const FLOW_ROOT_DIR_NAMES = ["google_flow", "flow_projects", "flow_stories"];
const MOTION_ROOT_DIR_NAMES = ["motion_studio", "motion_projects"];
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
const VIDEO_EXT_RE = /\.mp4$/i;
const STATE_FILENAME = ".drive-sync-state.json";
const MAX_ASSET_BYTES = 24 * 1024 * 1024;
const MAX_SHORT_VIDEO_BYTES = 80 * 1024 * 1024;
const NO_DRIVE_BACKOFF_MS = 5 * 60 * 1000;
const UPLOAD_CONCURRENCY = 2;

const activeSyncByBaseId = new Set();
const noDriveUntilByBaseId = new Map();
const lastDriveStatusByBaseId = new Map();

function mimeTypeForFile(fileName) {
  const lower = String(fileName || "").toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".txt") || lower.endsWith(".srt")) return "text/plain";
  if (lower.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
}

/**
 * Classifies a file inside a story folder into its organized Google Drive subfolder path.
 * Returns null for temporary/non-deliverable files (e.g. build/, clips/, raw dotfiles).
 */
export function classifyStoryAssetSubPath(relPathFromStoryDir) {
  const norm = String(relPathFromStoryDir || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!norm || norm.includes("..")) return null;
  const parts = norm.split("/");
  const fileName = parts[parts.length - 1];
  if (!fileName || fileName.startsWith(".")) return null;
  const lowerFile = fileName.toLowerCase();

  // Root story docs (script, bible, manifest, subtitles)
  if (parts.length === 1) {
    if (
      lowerFile === "script.md" ||
      lowerFile === "bible.json" ||
      lowerFile === "production_manifest.json" ||
      lowerFile.endsWith("_bible.json") ||
      lowerFile.endsWith(".srt")
    ) {
      return "05_Script_&_Bible";
    }
    return null;
  }

  const topDir = parts[0].toLowerCase();
  if (topDir === "ingredients") {
    if (!IMAGE_EXT_RE.test(lowerFile)) return null;
    if (lowerFile.startsWith("char_") || /^ch\d{2}[_\-. ]/i.test(lowerFile)) {
      return "01_Characters";
    }
    if (lowerFile.startsWith("env_") || /^loc\d{2}[_\-. ]/i.test(lowerFile)) {
      return "02_Environments";
    }
    const sceneMatch =
      lowerFile.match(/^s(\d{1,2})[_\-. ]*(?:p\d+|master_ref)/i) ||
      lowerFile.match(/^ep\d+[_\-. ]*sc(\d{1,2})/i);
    if (sceneMatch) {
      const sPad = String(Number.parseInt(sceneMatch[1], 10)).padStart(2, "0");
      return `04_Start_Frames/Scene_${sPad}`;
    }
    return "04_Start_Frames";
  }

  if (topDir === "qa") {
    if (!IMAGE_EXT_RE.test(lowerFile)) return null;
    if (parts.length >= 3 && parts[1].toLowerCase() === "rejected") {
      return "03_QA_Sheets/Rejected";
    }
    return "03_QA_Sheets";
  }

  if (topDir === "subtitles") {
    if (lowerFile.endsWith(".srt")) return "05_Script_&_Bible";
    return null;
  }

  if (topDir === "previews") {
    if (!IMAGE_EXT_RE.test(lowerFile)) return null;
    return "04_Start_Frames";
  }

  if (topDir === "final" || topDir === "output" || topDir === "thumbnails") {
    // Upload custom thumbnails / posters inside final/, thumbnails/, or output/ alongside the final .mp4 in 06_Final_Video
    if (IMAGE_EXT_RE.test(lowerFile)) return "06_Final_Video";
    return null;
  }

  if (topDir === "shorts") {
    // Linked 9:16 Shorts belonging to this 16:9 Long Video -> 07_Linked_Shorts[/short_XX]
    // NOTE: Final .mp4 videos inside shorts/ are uploaded by mediaWatcher.js so they register in DB,
    // appear immediately in Videos tab without manual Sync, and post the "Video ready" card in chat!
    const middleDirs = parts.slice(1, -1).map((d) => d.toLowerCase());
    if (middleDirs.some((d) => d === "build" || d === "clips" || d === "audio" || d === "scripts" || d === "raw")) {
      return null;
    }
    if (IMAGE_EXT_RE.test(lowerFile) || lowerFile.endsWith(".md") || lowerFile.endsWith(".srt")) {
      const shortFolder = parts.length >= 3 ? parts[1] : "";
      return shortFolder ? `07_Linked_Shorts/${shortFolder}` : "07_Linked_Shorts";
    }
    return null;
  }

  return null;
}

async function discoverStoryFolders(cwd, studioScope = "FLOW") {
  const found = [];
  if (!cwd) return found;
  const rootNames = studioScope === "MOTION" ? MOTION_ROOT_DIR_NAMES : FLOW_ROOT_DIR_NAMES;
  for (const rootName of rootNames) {
    const flowRoot = path.join(cwd, rootName);
    let entries;
    try {
      entries = await fsp.readdir(flowRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
      const storyDir = path.join(flowRoot, ent.name);
      const manifestPath = path.join(storyDir, "production_manifest.json");
      let sortMs = 0;
      try {
        const st = await fsp.stat(manifestPath);
        sortMs = st.mtimeMs;
      } catch {
        try {
          const st = await fsp.stat(storyDir);
          sortMs = st.mtimeMs;
        } catch {
          continue;
        }
      }
      found.push({
        videoFolder: ent.name,
        storyDir,
        sortMs,
      });
    }
  }
  // Newest active story first so the creator's current video syncs immediately
  found.sort((a, b) => b.sortMs - a.sortMs);
  return found;
}

async function collectStoryAssets(storyDir) {
  const assets = [];
  const tryAddFile = async (relPath) => {
    const subPath = classifyStoryAssetSubPath(relPath);
    if (!subPath) return;
    const absPath = path.join(storyDir, relPath);
    try {
      const st = await fsp.stat(absPath);
      const maxBytes = VIDEO_EXT_RE.test(absPath) ? MAX_SHORT_VIDEO_BYTES : MAX_ASSET_BYTES;
      if (!st.isFile() || st.size <= 0 || st.size > maxBytes) return;
      assets.push({
        relPath: relPath.replace(/\\/g, "/"),
        absPath,
        subPath,
        fileName: path.basename(absPath),
        mimeType: mimeTypeForFile(absPath),
        mtimeMs: Math.floor(st.mtimeMs),
        size: st.size,
      });
    } catch {
      // ignore missing/vanished file
    }
  };

  // Root docs
  for (const docName of ["script.md", "bible.json", "production_manifest.json"]) {
    await tryAddFile(docName);
  }

  // Organized subdirectories
  for (const dirName of ["ingredients", "qa", "subtitles", "thumbnails", "final", "output", "shorts"]) {
    const subDir = path.join(storyDir, dirName);
    let entries;
    try {
      entries = await fsp.readdir(subDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      if (ent.isFile()) {
        await tryAddFile(`${dirName}/${ent.name}`);
      } else if (dirName === "qa" && ent.isDirectory() && ent.name.toLowerCase() === "rejected") {
        let rejEntries;
        try {
          rejEntries = await fsp.readdir(path.join(subDir, ent.name), { withFileTypes: true });
        } catch {
          continue;
        }
        for (const re of rejEntries) {
          if (re.isFile() && !re.name.startsWith(".")) {
            await tryAddFile(`${dirName}/${ent.name}/${re.name}`);
          }
        }
      } else if (dirName === "shorts" && ent.isDirectory()) {
        // Also collect nested shorts/short_01/{*.mp4, script.md, final/*.mp4, qa/*.jpg, ingredients/*.jpg}
        const nestedDir = path.join(subDir, ent.name);
        let nestedEntries;
        try {
          nestedEntries = await fsp.readdir(nestedDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const ne of nestedEntries) {
          if (ne.name.startsWith(".")) continue;
          if (ne.isFile()) {
            await tryAddFile(`${dirName}/${ent.name}/${ne.name}`);
          } else if (ne.isDirectory() && /^(final|output|qa|ingredients)$/i.test(ne.name)) {
            let deepEntries;
            try {
              deepEntries = await fsp.readdir(path.join(nestedDir, ne.name), { withFileTypes: true });
            } catch {
              continue;
            }
            for (const de of deepEntries) {
              if (de.isFile() && !de.name.startsWith(".")) {
                await tryAddFile(`${dirName}/${ent.name}/${ne.name}/${de.name}`);
              }
            }
          }
        }
      }
    }
    await new Promise((r) => setImmediate(r));
  }

  // Upload Characters -> Environments -> QA Sheets -> Start Frames -> Docs -> Final Thumbnails
  assets.sort(
    (a, b) => a.subPath.localeCompare(b.subPath) || a.fileName.localeCompare(b.fileName)
  );
  return assets;
}

async function readSyncState(storyDir) {
  const statePath = path.join(storyDir, STATE_FILENAME);
  try {
    const raw = await fsp.readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        videoFolderId: parsed.videoFolderId || null,
        videoFolderUrl: parsed.videoFolderUrl || null,
        files: parsed.files && typeof parsed.files === "object" ? parsed.files : {},
      };
    }
  } catch {
    // first sync for this story
  }
  return { videoFolderId: null, videoFolderUrl: null, files: {} };
}

async function writeSyncState(storyDir, state) {
  const statePath = path.join(storyDir, STATE_FILENAME);
  try {
    await fsp.writeFile(statePath, JSON.stringify(state, null, 2), "utf8");
  } catch (err) {
    console.warn(`[flow-drive] Could not persist sync state in ${storyDir}:`, err?.message || err);
  }
}

async function pushDriveStatus(serverHttpBase, connectorToken, baseId, driveSync, studioScope = "FLOW") {
  if (!serverHttpBase || !connectorToken || !baseId || !driveSync) return;
  const scope = studioScope === "MOTION" ? "MOTION" : "FLOW";
  const statusKey = `${scope}:${baseId}`;
  const sig = JSON.stringify(driveSync);
  if (lastDriveStatusByBaseId.get(statusKey) === sig) return;
  lastDriveStatusByBaseId.set(statusKey, sig);
  try {
    await fetch(`${serverHttpBase}/api/connector/flow-drive-status`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Connector-Token": connectorToken,
      },
      body: JSON.stringify({
        studioScope: scope,
        baseConversationId: baseId,
        conversationId: scope === "MOTION" ? baseId : `flow-video-${baseId}`,
        driveSync,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // non-fatal status push
  }
}

async function uploadSingleAsset({
  serverHttpBase,
  connectorToken,
  baseId,
  videoFolder,
  asset,
  studioScope = "FLOW",
}) {
  const scope = studioScope === "MOTION" ? "MOTION" : "FLOW";
  const buf = await fsp.readFile(asset.absPath);
  const qs = new URLSearchParams({
    conversationId: scope === "MOTION" ? baseId : `flow-video-${baseId}`,
    studioScope: scope,
    videoFolder,
    subPath: asset.subPath,
    fileName: asset.fileName,
  });
  const res = await fetch(`${serverHttpBase}/api/connector/flow-asset-upload?${qs.toString()}`, {
    method: "POST",
    headers: {
      "Content-Type": asset.mimeType,
      "X-Connector-Token": connectorToken,
    },
    body: buf,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${text.slice(0, 120)}`);
  }
  return await res.json();
}

/**
 * Syncs all projects in a Flow or Motion workspace into dedicated organized folders on the
 * creator's connected Google Drive. Safe to call periodically or on-demand (`force=true`).
 */
export async function syncWorkspaceFlowDrive({
  cwd,
  baseId,
  serverHttpBase,
  connectorToken,
  force = false,
  studioScope = "FLOW",
}) {
  if (!cwd || !baseId || !serverHttpBase || !connectorToken) return;
  const scope = studioScope === "MOTION" ? "MOTION" : "FLOW";
  const lockKey = `${scope}:${baseId}`;
  if (activeSyncByBaseId.has(lockKey)) return;

  const backoffUntil = noDriveUntilByBaseId.get(lockKey) || 0;
  if (!force && Date.now() < backoffUntil) return;

  activeSyncByBaseId.add(lockKey);
  try {
    const stories = await discoverStoryFolders(cwd, scope);
    if (stories.length === 0) return;

    let driveDisconnected = false;
    for (let sIdx = 0; sIdx < stories.length; sIdx++) {
      const { videoFolder, storyDir } = stories[sIdx];
      const isPrimaryStory = sIdx === 0;
      const assets = await collectStoryAssets(storyDir);
      if (assets.length === 0) continue;

      const state = await readSyncState(storyDir);
      const pending = assets.filter((a) => {
        if (force) {
          const prev = state.files[a.relPath];
          // Even on force, skip unchanged if already verified with fileId AND mtime+size match,
          // UNLESS we still don't have a videoFolderUrl recorded.
          if (
            prev &&
            prev.fileId &&
            prev.mtimeMs === a.mtimeMs &&
            prev.size === a.size &&
            prev.subPath === a.subPath &&
            state.videoFolderUrl
          ) {
            return false;
          }
          return true;
        }
        const prev = state.files[a.relPath];
        return (
          !prev ||
          !prev.fileId ||
          prev.mtimeMs !== a.mtimeMs ||
          prev.size !== a.size ||
          prev.subPath !== a.subPath
        );
      });

      const alreadySyncedCount = assets.length - pending.length;

      // Always report the primary story's Drive folder link/count even when already up-to-date
      if (pending.length === 0) {
        if (isPrimaryStory && state.videoFolderUrl) {
          await pushDriveStatus(
            serverHttpBase,
            connectorToken,
            baseId,
            {
              videoFolderName: videoFolder,
              videoFolderUrl: state.videoFolderUrl,
              syncedCount: assets.length,
              totalCount: assets.length,
              syncing: false,
              lastSyncedAt: new Date().toISOString(),
              error: null,
            },
            scope
          );
        }
        continue;
      }

      if (isPrimaryStory) {
        await pushDriveStatus(
          serverHttpBase,
          connectorToken,
          baseId,
          {
            videoFolderName: videoFolder,
            videoFolderUrl: state.videoFolderUrl,
            syncedCount: alreadySyncedCount,
            totalCount: assets.length,
            syncing: true,
            lastSyncedAt: null,
            error: null,
          },
          scope
        );
      }

      let syncedSoFar = alreadySyncedCount;
      let uploadedNow = 0;
      let lastError = null;
      let nextIdx = 0;
      const logPrefix = scope === "MOTION" ? "motion-drive" : "flow-drive";

      const worker = async () => {
        while (!driveDisconnected) {
          const myIdx = nextIdx++;
          if (myIdx >= pending.length) break;
          const asset = pending[myIdx];
          try {
            const resp = await uploadSingleAsset({
              serverHttpBase,
              connectorToken,
              baseId,
              videoFolder,
              asset,
              studioScope: scope,
            });
            if (resp && resp.driveConnected === false) {
              driveDisconnected = true;
              noDriveUntilByBaseId.set(lockKey, Date.now() + NO_DRIVE_BACKOFF_MS);
              lastError = resp.error || "Google Drive not connected";
              break;
            }
            if (resp && resp.ok) {
              if (resp.videoFolderId) state.videoFolderId = resp.videoFolderId;
              if (resp.videoFolderUrl) state.videoFolderUrl = resp.videoFolderUrl;
              state.files[asset.relPath] = {
                fileId: resp.fileId || "ok",
                subPath: asset.subPath,
                mtimeMs: asset.mtimeMs,
                size: asset.size,
                syncedAt: new Date().toISOString(),
              };
              syncedSoFar += 1;
              uploadedNow += 1;
              if (uploadedNow % 4 === 0) {
                await writeSyncState(storyDir, state);
                if (isPrimaryStory) {
                  await pushDriveStatus(
                    serverHttpBase,
                    connectorToken,
                    baseId,
                    {
                      videoFolderName: videoFolder,
                      videoFolderUrl: state.videoFolderUrl,
                      syncedCount: syncedSoFar,
                      totalCount: assets.length,
                      syncing: true,
                      lastSyncedAt: null,
                      error: null,
                    },
                    scope
                  );
                }
              }
            } else {
              lastError = resp?.error || "Drive upload error";
            }
          } catch (err) {
            lastError = err?.message || "Drive upload failed";
            console.warn(
              `[${logPrefix}] Upload failed for ${videoFolder}/${asset.relPath}: ${lastError}`
            );
          }
          await new Promise((r) => setImmediate(r));
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(UPLOAD_CONCURRENCY, pending.length) }, () => worker())
      );

      if (uploadedNow > 0) {
        await writeSyncState(storyDir, state);
        console.log(
          `[${logPrefix}] Synced ${uploadedNow} asset(s) -> ${videoFolder} (${syncedSoFar}/${assets.length} in Google Drive${state.videoFolderUrl ? ` • ${state.videoFolderUrl}` : ""})`
        );
      }

      if (isPrimaryStory) {
        await pushDriveStatus(
          serverHttpBase,
          connectorToken,
          baseId,
          {
            videoFolderName: videoFolder,
            videoFolderUrl: state.videoFolderUrl,
            syncedCount: syncedSoFar,
            totalCount: assets.length,
            syncing: false,
            lastSyncedAt: new Date().toISOString(),
            error: driveDisconnected ? lastError : lastError && syncedSoFar < assets.length ? lastError : null,
          },
          scope
        );
      }

      if (driveDisconnected) break;
    }
  } finally {
    activeSyncByBaseId.delete(lockKey);
  }
}

export async function scanLinkedFlowDriveSync({
  linkedConvIds,
  getMappedCliSession,
  serverHttpBase,
  connectorToken,
  onlyConversationId = null,
  force = false,
}) {
  if (!linkedConvIds || typeof getMappedCliSession !== "function") return;
  const targetRaw = onlyConversationId ? String(onlyConversationId) : "";
  const targetScope = targetRaw ? (targetRaw.startsWith("flow-") ? "FLOW" : "MOTION") : null;
  const targetBaseId = targetRaw
    ? targetRaw.replace(
        /^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/,
        ""
      )
    : null;
  const seen = new Set();
  for (const convId of linkedConvIds) {
    const raw = String(convId || "");
    if (!raw) continue;
    const scope = raw.startsWith("flow-") ? "FLOW" : "MOTION";
    const baseId = raw.replace(
      /^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)/,
      ""
    );
    const dedupKey = `${scope}:${baseId}`;
    if (!baseId || seen.has(dedupKey)) continue;
    if (targetBaseId && (baseId !== targetBaseId || scope !== targetScope)) continue;
    seen.add(dedupKey);

    const sess =
      scope === "FLOW"
        ? getMappedCliSession(`flow-video-${baseId}`) ||
          getMappedCliSession(`flow-prompt-${baseId}`) ||
          getMappedCliSession(baseId)
        : getMappedCliSession(baseId) ||
          getMappedCliSession(`prompt-eng-${baseId}`) ||
          getMappedCliSession(`analyze-${baseId}`);
    if (!sess?.cwd || !fs.existsSync(sess.cwd)) continue;

    await syncWorkspaceFlowDrive({
      cwd: sess.cwd,
      baseId,
      serverHttpBase,
      connectorToken,
      force,
      studioScope: scope,
    }).catch((err) => {
      console.warn(
        `[${scope === "MOTION" ? "motion-drive" : "flow-drive"}] Sync error for ${baseId}:`,
        err?.message || err
      );
    });
  }
}
