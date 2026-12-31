import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const VIDEO_EXTS = new Set([".mp4"]);
const IGNORED_NAME_REGEX = /^(?:ref(?:_reel)?\.mp4|recording_\d+\.mp4|s\d{2}_p\d{2}(?:[_.-]|$)|ep\d+[_\-. ]*sc\d+[_\-. ]*sh\d+)|(?:backup|vo_only|partial|preview|temp|tmp|raw_scene|raw_|_subbed|silent|no_audio|unmuxed|concat|draft|test_clip|scene_\d+|part_\d+)|(?:\s*-\s*copy(?:\s*\(\d+\))?|_copy)\.mp4$|\.f\d+\.mp4$/i;
const IGNORED_DIR_REGEX = /^(?:_?ref|_attachments|_flow_ingredients|_shared_assets|flow_scenes|ingredients|clips|audio|qa|subtitles|srt|vfx|bgm|sfx|vo|references|rejected|00_production_assets|01_character_portraits|02_character_reference_sheets|03_location_references|media|partial_movie_files|__pycache__|viral_video_analysis|scene\d+_assets|temp_refs|tmp_refs|build|temp|tmp|cache|frames|renders|staging|scripts|manim_media|videos|\.)/i;
const SIBLING_ROOT_NAMES = new Set(["reels", "short", "shorts"]);
const MAX_VIDEOS_PER_CONV = 100;
const FILE_SETTLE_MS = 5000;
const reportedFiles = new Map();
const reportedContentKeys = new Map();
const inFlightUploads = new Set();
const inFlightPaths = new Set();
const inFlightContentKeys = new Set();

function normalizePathKey(filePath) {
  return path.normalize(String(filePath || "")).toLowerCase();
}

export function resetReportedMedia() {
  reportedFiles.clear();
  reportedContentKeys.clear();
}

/**
 * Prevents creating a duplicate Drive/Videos entry for a legacy nested Short .mp4
 * that was previously uploaded via old flowDriveSync.js (recorded in parent story's
 * `.drive-sync-state.json` with identical size, mtimeMs, and Drive fileId).
 * Any brand-new Short or re-rendered edit (changed size/mtimeMs) returns false and
 * uploads automatically via mediaWatcher -> MediaAsset + chat card!
 */
export function isAlreadySyncedLegacyShortMp4(filePath, stat) {
  try {
    const normSlash = String(filePath || "").replace(/\\/g, "/");
    const m = normSlash.match(/^(.*?)\/(shorts\/.+\.mp4)$/i);
    if (!m) return false;
    const storyDir = m[1];
    const relKey = m[2];
    const statePath = path.join(storyDir, ".drive-sync-state.json");
    if (!fs.existsSync(statePath)) return false;
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const prev = state?.files?.[relKey];
    if (!prev || !prev.fileId) return false;
    return Number(prev.size) === Number(stat.size) && Number(prev.mtimeMs) === Math.floor(stat.mtimeMs);
  } catch {
    return false;
  }
}

export function isIgnoredVideoName(fileName) {
  return IGNORED_NAME_REGEX.test(path.basename(String(fileName || "")));
}

// Matches Windows absolute paths (C:\...mp4) and Linux absolute paths (/workspace/...mp4)
const WIN_VIDEO_REGEX = /(?:[A-Za-z]:(?:\\\\|\\|\/)|\/workspace\/)[^"'\r\n<>|*?\]]+\.(?:mp4|mov|webm)/gi;

function hasIgnoredPathSegment(filePath) {
  const parts = path.normalize(filePath).split(/[/\\]+/).filter(Boolean);
  // Check parent directories (exclude the filename itself)
  for (let i = 0; i < parts.length - 1; i++) {
    if (IGNORED_DIR_REGEX.test(parts[i])) return true;
  }
  return false;
}

export function isCandidateVideo(filePath) {
  if (!VIDEO_EXTS.has(path.extname(filePath).toLowerCase())) return false;
  if (IGNORED_NAME_REGEX.test(path.basename(filePath))) return false;
  if (hasIgnoredPathSegment(filePath)) return false;
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 1024;
  } catch {
    return false;
  }
}

const FLOW_OUTPUT_DIR_NAMES = new Set(["flow_output", "flow_outputs", "flow_videos"]);
const FLOW_ROOT_DIR_NAMES = new Set(["google_flow", "flow_projects", "flow_stories"]);
const MOTION_ROOT_DIR_NAMES = new Set(["motion_studio", "motion_projects"]);

function collectWorkspaceFlowSignals(cwd) {
  const signals = {
    flowLocked16x9: false,
    manifestDirs: new Set(),
    manifestFilenames: new Set(),
    storySlugTokens: new Set(),
  };
  if (!cwd || !fs.existsSync(cwd)) return signals;
  try {
    const flowAgentsPath = path.join(cwd, "FLOW_AGENTS.md");
    if (fs.existsSync(flowAgentsPath)) {
      const head = fs.readFileSync(flowAgentsPath, "utf8").slice(0, 1500);
      if (/16:9/i.test(head) && /NEVER generate 9:16|STRICT 16:9/i.test(head)) {
        signals.flowLocked16x9 = true;
      }
    }
  } catch {
    // ignore
  }
  const inspectManifest = (manifestPath, dirPath) => {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (!m || typeof m !== "object") return;
      if (String(m.studio_scope || m.studioScope || "").toUpperCase() === "MOTION") return;
      signals.manifestDirs.add(normalizePathKey(dirPath));
      const slug = String(m.story_slug || "").trim().toLowerCase();
      if (slug.length >= 6) {
        signals.storySlugTokens.add(slug);
        const slugParts = slug.split("_").filter((t) => t.length >= 4);
        if (slugParts.length >= 2) {
          signals.storySlugTokens.add(`${slugParts[0]}_${slugParts[1]}`);
        }
      }
      const addPathField = (val) => {
        if (typeof val === "string" && val.trim()) {
          signals.manifestFilenames.add(path.basename(val.trim()).toLowerCase());
        }
      };
      addPathField(m.final_preview_output);
      addPathField(m.final_master_output);
      if (m.scenes && typeof m.scenes === "object") {
        const scList = Array.isArray(m.scenes) ? m.scenes : Object.values(m.scenes);
        for (const sc of scList) {
          addPathField(sc?.final_preview_mp4);
          addPathField(sc?.assembled_checkpoint);
        }
      }
    } catch {
      // ignore invalid manifest
    }
  };
  try {
    const rootManifest = path.join(cwd, "production_manifest.json");
    if (fs.existsSync(rootManifest)) {
      inspectManifest(rootManifest, cwd);
    }
    for (const entry of fs.readdirSync(cwd, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (IGNORED_DIR_REGEX.test(entry.name)) continue;
      if (MOTION_ROOT_DIR_NAMES.has(entry.name.toLowerCase())) continue;
      const subDir = path.join(cwd, entry.name);
      const subManifest = path.join(subDir, "production_manifest.json");
      if (fs.existsSync(subManifest)) {
        inspectManifest(subManifest, subDir);
      }
      // Also scan scalable per-video folders inside ./google_flow/<YYYY-MM>_<video_slug>/
      if (FLOW_ROOT_DIR_NAMES.has(entry.name.toLowerCase())) {
        try {
          for (const storyEntry of fs.readdirSync(subDir, { withFileTypes: true })) {
            if (!storyEntry.isDirectory() || storyEntry.name.startsWith(".")) continue;
            if (IGNORED_DIR_REGEX.test(storyEntry.name)) continue;
            const storyDir = path.join(subDir, storyEntry.name);
            const storyManifest = path.join(storyDir, "production_manifest.json");
            if (fs.existsSync(storyManifest)) {
              inspectManifest(storyManifest, storyDir);
            }
            // Also inspect nested linked Shorts manifests inside ./google_flow/<story>/shorts/<short_slug>/
            const shortsRoot = path.join(storyDir, "shorts");
            if (fs.existsSync(shortsRoot)) {
              try {
                for (const shortEntry of fs.readdirSync(shortsRoot, { withFileTypes: true })) {
                  if (!shortEntry.isDirectory() || shortEntry.name.startsWith(".")) continue;
                  if (IGNORED_DIR_REGEX.test(shortEntry.name)) continue;
                  const shortDir = path.join(shortsRoot, shortEntry.name);
                  const shortManifest = path.join(shortDir, "production_manifest.json");
                  if (fs.existsSync(shortManifest)) {
                    inspectManifest(shortManifest, shortDir);
                  }
                }
              } catch {
                // ignore
              }
            }
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  return signals;
}

/**
 * Deterministically assigns each detected video to EITHER Google Flow ("FLOW") OR Motion Studio ("MOTION")
 * when both studios share the same user workspace directory (e.g. /workspace/Brainora), preventing any
 * cross-chat video mixing or duplicate upload theft.
 */
export function classifyVideoStudioOwner(
  filePath,
  {
    hasFlowSibling = false,
    cwd = "",
    flowSignals = null,
    motionTranscriptFiles = new Set(),
    flowTranscriptFiles = new Set(),
    aspectRatio = null,
  } = {}
) {
  if (!hasFlowSibling) return "MOTION";
  const norm = normalizePathKey(filePath);
  const baseLower = path.basename(norm);
  const parts = path
    .normalize(filePath)
    .split(/[/\\]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());

  // 0. Dedicated Motion Studio root (motion_studio/<video_slug>/...) -> 100% MOTION
  if (parts.slice(0, -1).some((p) => MOTION_ROOT_DIR_NAMES.has(p))) {
    return "MOTION";
  }

  // 1. Dedicated Google Flow root (google_flow/<video_slug>/...) or legacy flow_output/ -> 100% FLOW
  if (
    parts
      .slice(0, -1)
      .some((p) => FLOW_OUTPUT_DIR_NAMES.has(p) || FLOW_ROOT_DIR_NAMES.has(p))
  ) {
    return "FLOW";
  }

  // 2. Story folder containing production_manifest.json OR filename/slug listed in manifest -> 100% FLOW
  const signals = flowSignals || (cwd ? collectWorkspaceFlowSignals(cwd) : null);
  if (signals) {
    for (const mDir of signals.manifestDirs) {
      if (norm.startsWith(mDir + path.sep) || path.dirname(norm) === mDir) {
        return "FLOW";
      }
    }
    if (signals.manifestFilenames.has(baseLower)) {
      return "FLOW";
    }
    for (const slugToken of signals.storySlugTokens) {
      if (slugToken.length >= 6 && baseLower.includes(slugToken)) {
        return "FLOW";
      }
    }
  }

  // 3. Authoritative CLI Transcript Evidence (exact path or filename written by Flow vs Motion CLI!)
  const inFlowTx = flowTranscriptFiles.has(norm) || flowTranscriptFiles.has(baseLower);
  const inMotionTx = motionTranscriptFiles.has(norm) || motionTranscriptFiles.has(baseLower);
  if (inFlowTx && !inMotionTx) return "FLOW";
  if (inMotionTx && !inFlowTx) return "MOTION";

  // 4. Explicit filename / FLOW_AGENTS.md 16:9 lock fallback
  if (/(?:^|[_-])flow(?:[_-]|$)/i.test(baseLower)) {
    return "FLOW";
  }
  if (
    signals?.flowLocked16x9 &&
    (aspectRatio === "16:9" || /(?:_16x9|1920x1080)/i.test(baseLower))
  ) {
    return "FLOW";
  }

  return "MOTION";
}

/**
 * Given a list of candidate video file paths, checks each video's containing folder
 * for any newer renders (e.g. _v3_DarkStudio.mp4) and returns ONLY the single latest
 * non-backup video per folder (matching optional ownerFilter) so duplicate older versions
 * are never uploaded and Motion vs Flow never shadow each other in a shared folder.
 */
export function pickLatestVideoPerFolder(
  videoPaths,
  extraRootDirs = [],
  { isFlowConv = false, ownerFilter = null } = {}
) {
  const dirsToCheck = new Set();
  const isFlowDir = (dirPath) =>
    path
      .normalize(dirPath)
      .split(/[/\\]+/)
      .some((seg) => {
        const lower = seg.toLowerCase();
        return FLOW_OUTPUT_DIR_NAMES.has(lower) || FLOW_ROOT_DIR_NAMES.has(lower);
      });

  for (const vp of videoPaths) {
    const dir = path.dirname(path.normalize(vp));
    if (!isFlowConv && isFlowDir(dir)) continue;
    if (!hasIgnoredPathSegment(vp)) {
      dirsToCheck.add(dir);
    }
    const parent = path.dirname(dir);
    if (SIBLING_ROOT_NAMES.has(path.basename(parent).toLowerCase()) && fs.existsSync(parent)) {
      try {
        for (const sub of fs.readdirSync(parent, { withFileTypes: true })) {
          if (sub.isDirectory() && !sub.name.startsWith(".") && !IGNORED_DIR_REGEX.test(sub.name)) {
            dirsToCheck.add(path.join(parent, sub.name));
          }
        }
      } catch {
        // ignore
      }
    }
  }
  const addProjectDeliveryDirs = (projectDir, { flowPreferred = false } = {}) => {
    const subNames = flowPreferred ? ["final", "flow_output", "output"] : ["output", "final"];
    let foundDeliverySub = false;
    for (const subName of subNames) {
      const subDir = path.join(projectDir, subName);
      if (fs.existsSync(subDir)) {
        dirsToCheck.add(subDir);
        foundDeliverySub = true;
      }
    }
    if (!foundDeliverySub) {
      dirsToCheck.add(projectDir);
    }
    // Also scan nested linked Shorts inside <projectDir>/shorts/ and <projectDir>/shorts/<short_slug>/{final,flow_output,output}
    const shortsDir = path.join(projectDir, "shorts");
    if (fs.existsSync(shortsDir)) {
      dirsToCheck.add(shortsDir);
      try {
        for (const shortEntry of fs.readdirSync(shortsDir, { withFileTypes: true })) {
          if (!shortEntry.isDirectory() || shortEntry.name.startsWith(".")) continue;
          if (IGNORED_DIR_REGEX.test(shortEntry.name)) continue;
          const shortProjDir = path.join(shortsDir, shortEntry.name);
          let foundShortSub = false;
          for (const subName of subNames) {
            const subDir = path.join(shortProjDir, subName);
            if (fs.existsSync(subDir)) {
              dirsToCheck.add(subDir);
              foundShortSub = true;
            }
          }
          if (!foundShortSub) {
            dirsToCheck.add(shortProjDir);
          }
        }
      } catch {
        // ignore
      }
    }
  };

  for (const rootDir of extraRootDirs) {
    if (!rootDir || !fs.existsSync(rootDir)) continue;
    // Always include dedicated google_flow/<video_slug>/{final,shorts/*} AND legacy flow_output/ for FLOW_VIDEO chats (NEVER Motion!)
    if (isFlowConv) {
      for (const fDirName of FLOW_OUTPUT_DIR_NAMES) {
        const fDir = path.join(rootDir, fDirName);
        if (fs.existsSync(fDir)) dirsToCheck.add(fDir);
      }
      for (const fRootName of FLOW_ROOT_DIR_NAMES) {
        const fRoot = path.join(rootDir, fRootName);
        if (!fs.existsSync(fRoot)) continue;
        try {
          for (const videoEntry of fs.readdirSync(fRoot, { withFileTypes: true })) {
            if (!videoEntry.isDirectory() || videoEntry.name.startsWith(".")) continue;
            if (IGNORED_DIR_REGEX.test(videoEntry.name)) continue;
            const videoDir = path.join(fRoot, videoEntry.name);
            addProjectDeliveryDirs(videoDir, { flowPreferred: true });
          }
        } catch {
          // ignore
        }
      }
    } else {
      // Dedicated motion_studio/<video_slug>/{output,final,shorts/*} for Motion Studio chats (NEVER Flow!)
      for (const mRootName of MOTION_ROOT_DIR_NAMES) {
        const mRoot = path.join(rootDir, mRootName);
        if (!fs.existsSync(mRoot)) continue;
        try {
          for (const videoEntry of fs.readdirSync(mRoot, { withFileTypes: true })) {
            if (!videoEntry.isDirectory() || videoEntry.name.startsWith(".")) continue;
            if (IGNORED_DIR_REGEX.test(videoEntry.name)) continue;
            const videoDir = path.join(mRoot, videoEntry.name);
            addProjectDeliveryDirs(videoDir, { flowPreferred: false });
          }
        } catch {
          // ignore
        }
      }
    }
    // Check direct subfolders AND <rootDir>/reels/* if present
    const scanRoots = [rootDir];
    const reelsSub = path.join(rootDir, "reels");
    if (!isFlowConv && fs.existsSync(reelsSub)) scanRoots.push(reelsSub);
    for (const sr of scanRoots) {
      try {
        for (const sub of fs.readdirSync(sr, { withFileTypes: true })) {
          if (sub.isDirectory() && !sub.name.startsWith(".") && !IGNORED_DIR_REGEX.test(sub.name)) {
            const subLower = sub.name.toLowerCase();
            if (FLOW_ROOT_DIR_NAMES.has(subLower)) continue; // handled above for Flow, completely skipped for Motion
            if (MOTION_ROOT_DIR_NAMES.has(subLower)) continue; // handled above for Motion, completely skipped for Flow
            if (!isFlowConv && FLOW_OUTPUT_DIR_NAMES.has(subLower)) continue;
            const subPath = path.join(sr, sub.name);
            // Motion Studio skips Flow story folders that have production_manifest.json
            if (!isFlowConv && fs.existsSync(path.join(subPath, "production_manifest.json"))) {
              continue;
            }
            const finalSub = path.join(subPath, "final");
            const flowOutSub = path.join(subPath, "flow_output");
            const outSub = path.join(subPath, "output");
            if (isFlowConv && fs.existsSync(finalSub)) {
              dirsToCheck.add(finalSub);
            }
            if (isFlowConv && fs.existsSync(flowOutSub)) {
              dirsToCheck.add(flowOutSub);
            }
            if (fs.existsSync(outSub)) {
              dirsToCheck.add(outSub);
            } else if (!(isFlowConv && (fs.existsSync(finalSub) || fs.existsSync(flowOutSub)))) {
              dirsToCheck.add(subPath);
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const latestEntries = [];
  for (const dir of dirsToCheck) {
    if (!fs.existsSync(dir)) continue;
    let bestPath = null;
    let bestMtime = -1;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (!isCandidateVideo(full)) continue;
        if (typeof ownerFilter === "function" && !ownerFilter(full)) continue;
        const mtime = fs.statSync(full).mtimeMs;
        if (mtime > bestMtime) {
          bestMtime = mtime;
          bestPath = path.normalize(full);
        }
      }
    } catch {
      // ignore unreadable dirs
    }
    if (bestPath) {
      latestEntries.push({ filePath: bestPath, mtime: bestMtime });
    }
  }
  latestEntries.sort((a, b) => b.mtime - a.mtime);
  // Deduplicate identical copies of the same video saved in sibling delivery folders
  // (e.g. both `<project>/final/Video.mp4` AND `<project>/output/Video.mp4` with same name+size).
  const seenDeliveryCopies = new Set();
  const deduped = [];
  for (const entry of latestEntries) {
    try {
      const st = fs.statSync(entry.filePath);
      const baseLower = path.basename(entry.filePath).toLowerCase();
      const parentName = path.basename(path.dirname(entry.filePath)).toLowerCase();
      const projectKey = (parentName === "final" || parentName === "output" || parentName === "flow_output")
        ? normalizePathKey(path.dirname(path.dirname(entry.filePath)))
        : normalizePathKey(path.dirname(entry.filePath));
      const copyKey = `${projectKey}|${baseLower}|${st.size}`;
      if (seenDeliveryCopies.has(copyKey)) continue;
      seenDeliveryCopies.add(copyKey);
    } catch {
      // keep entry if stat fails
    }
    deduped.push(entry);
  }
  return deduped.slice(0, MAX_VIDEOS_PER_CONV).map((e) => e.filePath);
}

function findVideoFilesInDir(dir, depth = 0, out = []) {
  if (depth > 2 || !fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findVideoFilesInDir(full, depth + 1, out);
    } else if (VIDEO_EXTS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Extracts real existing local .mp4/.mov/.webm file paths referenced anywhere
 * in a conversation's transcript.jsonl (handles workspace folders like D:\...).
 */
function findVideoFilesInTranscript(brainDir, convId) {
  const transcriptPath = path.join(
    brainDir,
    convId,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  );
  if (!fs.existsSync(transcriptPath)) return [];

  const found = new Set();
  try {
    const raw = fs.readFileSync(transcriptPath, "utf8");
    const matches = raw.match(WIN_VIDEO_REGEX) || [];
    for (let m of matches) {
      // Unescape JSON backslashes cleanly without breaking POSIX /workspace/... paths on Linux
      m = m.replace(/\\\\/g, "\\");
      if (process.platform === "win32") {
        m = m.replace(/\//g, "\\");
      } else if (m.startsWith("/")) {
        m = m.replace(/\\/g, "/");
      }
      try {
        m = decodeURIComponent(m);
      } catch {
        // keep as-is
      }
      // Trim stray trailing punctuation
      m = m.replace(/[),.;]+$/, "");
      if (fs.existsSync(m)) {
        const stat = fs.statSync(m);
        if (stat.isFile() && stat.size > 1024) {
          found.add(path.normalize(m));
        }
      }
    }
  } catch (err) {
    console.warn(`[media] Error scanning transcript for ${convId}:`, err.message);
  }
  return Array.from(found);
}

async function probeVideo(filePath) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate:format=duration",
      "-of", "json",
      filePath,
    ]);
    const info = JSON.parse(stdout);
    const streams = Array.isArray(info.streams) ? info.streams : [];
    const vStream = streams.find((s) => s.codec_type === "video") || streams[0] || {};
    const aStream = streams.find((s) => s.codec_type === "audio") || {};
    const width = Number(vStream.width || 0);
    const height = Number(vStream.height || 0);
    const durationSec = Math.round(Number(info.format?.duration || 0)) || null;
    const resolution = width && height ? `${width}x${height}` : null;
    let aspectRatio = null;
    if (width && height) {
      if (Math.abs(width / height - 9 / 16) < 0.08) aspectRatio = "9:16";
      else if (Math.abs(width / height - 16 / 9) < 0.08) aspectRatio = "16:9";
      else if (Math.abs(width / height - 1) < 0.08) aspectRatio = "1:1";
      else aspectRatio = `${width}:${height}`;
    }
    let fps = null;
    if (typeof vStream.r_frame_rate === "string" && vStream.r_frame_rate.includes("/")) {
      const [num, den] = vStream.r_frame_rate.split("/").map(Number);
      if (num > 0 && den > 0) fps = Math.round((num / den) * 10) / 10;
    }
    const videoCodec = vStream.codec_name || null;
    const audioCodec = aStream.codec_name || null;
    const fileSizeBytes = fs.statSync(filePath).size;
    return { durationSec, resolution, aspectRatio, fileSizeBytes, fps, videoCodec, audioCodec };
  } catch {
    return {
      durationSec: null,
      resolution: null,
      aspectRatio: null,
      fileSizeBytes: null,
      fps: null,
      videoCodec: null,
      audioCodec: null,
    };
  }
}

async function generateThumbnail(videoPath) {
  const thumbPath = path.join(
    os.tmpdir(),
    `social-thumb-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
  );
  try {
    await execFileAsync("ffmpeg", [
      "-y",
      "-ss", "00:00:01",
      "-i", videoPath,
      "-vframes", "1",
      "-vf", "scale=480:-1",
      thumbPath,
    ]);
    if (fs.existsSync(thumbPath)) return thumbPath;
  } catch {
    try {
      await execFileAsync("ffmpeg", [
        "-y", "-i", videoPath, "-vframes", "1", "-vf", "scale=480:-1", thumbPath,
      ]);
      if (fs.existsSync(thumbPath)) return thumbPath;
    } catch {
      return null;
    }
  }
  return null;
}

export async function scanLinkedMedia(
  brainDir,
  linkedConvIds,
  sendJson,
  cliBrainDir = null,
  getCliSession = null,
  isConversationBusy = null
) {
  const linkedList = Array.from(linkedConvIds || []).map((id) => String(id));
  const linkedSet = new Set(linkedList);
  const flowSignalsCache = new Map();
  const transcriptFilesCache = new Map();

  const getTranscriptFileSet = (targetConvId) => {
    if (transcriptFilesCache.has(targetConvId)) return transcriptFilesCache.get(targetConvId);
    const set = new Set();
    for (const p of findVideoFilesInTranscript(brainDir, targetConvId)) {
      set.add(normalizePathKey(p));
      set.add(path.basename(p).toLowerCase());
    }
    if (cliBrainDir && typeof getCliSession === "function") {
      const sess = getCliSession(targetConvId);
      if (sess?.cliConversationId) {
        for (const p of findVideoFilesInTranscript(cliBrainDir, sess.cliConversationId)) {
          set.add(normalizePathKey(p));
          set.add(path.basename(p).toLowerCase());
        }
      }
    }
    transcriptFilesCache.set(targetConvId, set);
    return set;
  };

  for (const cidStr of linkedList) {
    // Yield between conversations so local proxies (flowProxy/ttsProxy) & WebSocket frames never starve on 9p I/O
    await new Promise((r) => setImmediate(r));
    const convId = cidStr;
    // Only scan primary VIDEO & FLOW_VIDEO chats — never scan analyze-*, prompt-eng-*, flow-analyze-*, or flow-prompt-* aliases
    if (
      cidStr.startsWith("analyze-") ||
      cidStr.startsWith("prompt-eng-") ||
      cidStr.startsWith("flow-analyze-") ||
      cidStr.startsWith("flow-prompt-")
    ) {
      continue;
    }
    // CRITICAL: Never upload or delete output/*.mp4 mid-turn while THIS studio's agy is actively rendering/QA-ing!
    if (typeof isConversationBusy === "function" && isConversationBusy(convId)) {
      continue;
    }

    const isFlowConv = cidStr.startsWith("flow-video-");
    const baseConvId = isFlowConv ? cidStr.slice("flow-video-".length) : cidStr;
    const flowConvId = `flow-video-${baseConvId}`;
    const hasFlowSibling = linkedSet.has(flowConvId);

    const convDir = path.join(brainDir, convId);
    const candidates = [
      ...findVideoFilesInDir(convDir),
      ...findVideoFilesInTranscript(brainDir, convId),
    ];

    // Also scan the mapped persistent CLI session's brain folder, transcript, and workspace cwd
    const extraRoots = [];
    let workspaceCwd = "";
    if (cliBrainDir && typeof getCliSession === "function") {
      const cliSession = getCliSession(convId);
      const cliId = cliSession?.cliConversationId;
      if (cliId) {
        candidates.push(
          ...findVideoFilesInDir(path.join(cliBrainDir, cliId)),
          ...findVideoFilesInTranscript(cliBrainDir, cliId)
        );
      }
      if (cliSession?.cwd) {
        workspaceCwd = cliSession.cwd;
        extraRoots.push(cliSession.cwd);
      }
    }

    let flowSignals = null;
    if (hasFlowSibling && workspaceCwd) {
      if (!flowSignalsCache.has(workspaceCwd)) {
        flowSignalsCache.set(workspaceCwd, collectWorkspaceFlowSignals(workspaceCwd));
      }
      flowSignals = flowSignalsCache.get(workspaceCwd);
    }

    const motionTranscriptFiles = hasFlowSibling ? getTranscriptFileSet(baseConvId) : new Set();
    const flowTranscriptFiles = hasFlowSibling ? getTranscriptFileSet(flowConvId) : new Set();
    const expectedOwner = isFlowConv ? "FLOW" : "MOTION";

    const ownerFilter = hasFlowSibling
      ? (fp) =>
          classifyVideoStudioOwner(fp, {
            hasFlowSibling: true,
            cwd: workspaceCwd,
            flowSignals,
            motionTranscriptFiles,
            flowTranscriptFiles,
          }) === expectedOwner
      : null;

    const allVideos = pickLatestVideoPerFolder(candidates, extraRoots, {
      isFlowConv,
      ownerFilter,
    });

    for (const filePath of allVideos) {
      const normPath = normalizePathKey(filePath);
      if (inFlightPaths.has(normPath)) continue;

      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }
      // Wait until the file hasn't been modified for at least FILE_SETTLE_MS AND is not write-locked by FFmpeg
      const settleAgeMs = Date.now() - stat.mtimeMs;
      if (settleAgeMs < FILE_SETTLE_MS) continue;
      try {
        const fd = fs.openSync(filePath, "r+");
        fs.closeSync(fd);
      } catch (openErr) {
        // On Windows/WSL2 9p mounts, previewing a finished .mp4 in Windows Media Player / VLC causes
        // open("r+") to throw EACCES even though FFmpeg finished long ago. Allow read-only upload once
        // the file has been untouched for >= 15s and open("r") succeeds (ffprobe still validates integrity).
        if (openErr?.code === "EACCES" && settleAgeMs >= 15_000) {
          try {
            const rfd = fs.openSync(filePath, "r");
            fs.closeSync(rfd);
          } catch {
            continue;
          }
        } else {
          continue; // still locked by FFmpeg / encoder — wait for next scan
        }
      }

      const key = `${convId}|${normPath}`;
      const fingerprint = `${stat.size}:${Math.floor(stat.mtimeMs)}`;
      const contentKey = `${convId}|${path.basename(normPath)}|${stat.size}`;
      if (reportedFiles.get(key) === fingerprint) continue;
      if (inFlightContentKeys.has(contentKey)) continue;
      const prevContentTs = reportedContentKeys.get(contentKey);
      if (prevContentTs && Math.abs(stat.mtimeMs - prevContentTs) < 120_000) {
        reportedFiles.set(key, fingerprint);
        continue;
      }
      if (isAlreadySyncedLegacyShortMp4(filePath, stat)) {
        reportedFiles.set(key, fingerprint);
        continue;
      }

      const meta = await probeVideo(filePath);
      // Never upload or delete silent intermediate renders (no audio track yet) mid-build!
      if (!meta.audioCodec) {
        continue;
      }
      // Second pass with probed aspectRatio so 16:9 Flow videos NEVER leak into Motion Studio even with generic filenames
      if (hasFlowSibling) {
        const verifiedOwner = classifyVideoStudioOwner(filePath, {
          hasFlowSibling: true,
          cwd: workspaceCwd,
          flowSignals,
          motionTranscriptFiles,
          flowTranscriptFiles,
          aspectRatio: meta.aspectRatio,
        });
        if (verifiedOwner !== expectedOwner) {
          continue;
        }
      }
      // Re-check busy status after async ffprobe in case a new turn started while probing
      if (typeof isConversationBusy === "function" && isConversationBusy(convId)) {
        continue;
      }
      const sent = sendJson({
        type: "media.detected",
        conversationId: convId,
        localFilePath: filePath,
        fileModifiedAt: Math.floor(stat.mtimeMs),
        ...meta,
      });
      if (sent) {
        reportedFiles.set(key, fingerprint);
        reportedContentKeys.set(contentKey, stat.mtimeMs);
        console.log(`[media] Detected video for ${convId}: ${path.basename(filePath)} (${stat.size} bytes)`);
      }
    }
  }
}

const DRIVE_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB (strict multiple of Google Drive's 256 KiB requirement)
const DRIVE_CHUNK_TIMEOUT_MS = 120_000;
const DRIVE_MAX_CHUNK_RETRIES = 4;

/**
 * Uploads any size video (including 800MB–2GB+ 15-min stories) to a Google Drive
 * resumable session URI in 16 MiB aligned chunks using constant 16 MiB RAM, with
 * automatic per-chunk retry & Google Drive `308 Resume Incomplete` offset recovery.
 */
export async function uploadFileResumableToGoogleDrive(
  uploadUrl,
  localFilePath,
  contentType = "video/mp4",
  { chunkBytes = DRIVE_CHUNK_BYTES, onProgress = null } = {}
) {
  const totalSize = fs.statSync(localFilePath).size;
  if (totalSize <= 0) {
    throw new Error(`Empty file cannot be uploaded: ${localFilePath}`);
  }
  // Ensure chunk size is a valid multiple of 256 KiB (262,144 bytes)
  const alignedChunk = Math.max(256 * 1024, Math.floor(chunkBytes / (256 * 1024)) * (256 * 1024));

  // Small files (<= 1 chunk): single PUT is fast and atomic
  if (totalSize <= alignedChunk) {
    const buf = fs.readFileSync(localFilePath);
    const res = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(buf.length),
      },
      body: buf,
      signal: AbortSignal.timeout(DRIVE_CHUNK_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Google Drive PUT failed (${res.status})`);
    }
    try {
      const j = await res.json();
      return j?.id || null;
    } catch {
      return null;
    }
  }

  const fd = fs.openSync(localFilePath, "r");
  const chunkBuf = Buffer.allocUnsafe(alignedChunk);
  let offset = 0;
  let lastLoggedBucket = -1;

  const queryResumeOffset = async () => {
    try {
      const probe = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Length": "0",
          "Content-Range": `bytes */${totalSize}`,
        },
        signal: AbortSignal.timeout(30_000),
      });
      if (probe.status === 200 || probe.status === 201) {
        try {
          const j = await probe.json();
          return { completed: true, driveId: j?.id || null, nextOffset: totalSize };
        } catch {
          return { completed: true, driveId: null, nextOffset: totalSize };
        }
      }
      if (probe.status === 308) {
        const rangeHdr = probe.headers.get("range") || "";
        const m = rangeHdr.match(/bytes=0-(\d+)/i);
        return { completed: false, driveId: null, nextOffset: m ? Number.parseInt(m[1], 10) + 1 : 0 };
      }
    } catch {
      // ignore probe failure; caller will retry from current offset
    }
    return { completed: false, driveId: null, nextOffset: offset };
  };

  try {
    while (offset < totalSize) {
      const len = Math.min(alignedChunk, totalSize - offset);
      const bytesRead = fs.readSync(fd, chunkBuf, 0, len, offset);
      if (bytesRead <= 0) {
        throw new Error(`Unexpected EOF while reading ${localFilePath} at offset ${offset}`);
      }
      const slice = bytesRead === chunkBuf.length ? chunkBuf : chunkBuf.subarray(0, bytesRead);
      const end = offset + bytesRead - 1;

      let committed = false;
      let lastErr = null;
      for (let attempt = 1; attempt <= DRIVE_MAX_CHUNK_RETRIES; attempt++) {
        try {
          const res = await fetch(uploadUrl, {
            method: "PUT",
            headers: {
              "Content-Type": contentType,
              "Content-Length": String(bytesRead),
              "Content-Range": `bytes ${offset}-${end}/${totalSize}`,
            },
            body: slice,
            signal: AbortSignal.timeout(DRIVE_CHUNK_TIMEOUT_MS),
          });

          if (res.status === 200 || res.status === 201) {
            try {
              const j = await res.json();
              return j?.id || null;
            } catch {
              return null;
            }
          }
          if (res.status === 308) {
            const rangeHdr = res.headers.get("range") || "";
            const m = rangeHdr.match(/bytes=0-(\d+)/i);
            offset = m ? Number.parseInt(m[1], 10) + 1 : end + 1;
            committed = true;
            break;
          }
          if (res.status === 404 || res.status === 410) {
            throw new Error(`Google Drive resumable session expired (HTTP ${res.status})`);
          }
          if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) {
            throw new Error(`Google Drive chunk PUT failed (HTTP ${res.status})`);
          }
          lastErr = new Error(`Google Drive transient HTTP ${res.status}`);
        } catch (err) {
          lastErr = err;
          if (/session expired|chunk PUT failed \(HTTP 4/i.test(String(err?.message || ""))) {
            throw err;
          }
        }

        if (attempt < DRIVE_MAX_CHUNK_RETRIES) {
          const delayMs = Math.min(16_000, 2000 * Math.pow(2, attempt - 1));
          console.warn(
            `[media] Chunk retry ${attempt}/${DRIVE_MAX_CHUNK_RETRIES - 1} for ${path.basename(localFilePath)} at ${(offset / 1048576).toFixed(1)} MB (${lastErr?.message || "error"})...`
          );
          await new Promise((r) => setTimeout(r, delayMs));
          const resumed = await queryResumeOffset();
          if (resumed.completed) return resumed.driveId;
          if (resumed.nextOffset > offset) {
            offset = resumed.nextOffset;
            committed = true;
            break;
          }
        }
      }

      if (!committed) {
        throw lastErr || new Error("Google Drive chunked upload failed after retries");
      }

      const pct = Math.min(100, Math.round((offset / totalSize) * 100));
      const bucket = Math.floor(pct / 20);
      if (bucket > lastLoggedBucket && pct < 100) {
        lastLoggedBucket = bucket;
        const msg = `[media] Uploading ${path.basename(localFilePath)}: ${pct}% (${(offset / 1048576).toFixed(0)}/${(totalSize / 1048576).toFixed(0)} MB)`;
        console.log(msg);
        if (typeof onProgress === "function") onProgress(pct, offset, totalSize);
      }
    }
    // If loop reached totalSize without 200/201, confirm final Drive status once
    const finalProbe = await queryResumeOffset();
    if (finalProbe.completed) return finalProbe.driveId;
    throw new Error("Google Drive upload reached EOF without final confirmation");
  } finally {
    try {
      fs.closeSync(fd);
    } catch {}
  }
}

function findCustomThumbnailNearVideo(localFilePath) {
  try {
    const dir = path.dirname(localFilePath);
    if (!fs.existsSync(dir)) return null;
    const MAX_YT_THUMB = 2 * 1024 * 1024;
    let best = null;
    let bestMtime = -1;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith(".")) continue;
      if (!/\.(jpg|jpeg|png)$/i.test(entry.name)) continue;
      if (!/(thumb|thumbnail|poster|cover)/i.test(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const st = fs.statSync(full);
      if (st.size > 0 && st.size <= MAX_YT_THUMB && st.mtimeMs > bestMtime) {
        best = full;
        bestMtime = st.mtimeMs;
      }
    }
    return best;
  } catch {
    return null;
  }
}

export async function uploadMediaToR2(msg, sendJson) {
  const { mediaId, localFilePath, videoPutUrl, thumbPutUrl, storage, conversationId } = msg;
  if (!mediaId || !localFilePath || !videoPutUrl) return;
  const normPath = normalizePathKey(localFilePath);
  if (inFlightUploads.has(mediaId) || inFlightPaths.has(normPath)) {
    console.log(`[media] Skipping duplicate in-flight upload for ${mediaId} (${path.basename(localFilePath)})`);
    return;
  }
  if (!fs.existsSync(localFilePath)) {
    console.warn(`[media] Skipping upload for ${mediaId} — local file already cleaned up: ${localFilePath}`);
    return;
  }
  const fileSize = fs.statSync(localFilePath).size;
  const contentKey = `${conversationId || "any"}|${path.basename(normPath)}|${fileSize}`;
  if (inFlightContentKeys.has(contentKey)) {
    console.log(`[media] Skipping duplicate sibling upload for ${mediaId} (${path.basename(localFilePath)}, ${fileSize} bytes)`);
    return;
  }
  if (videoPutUrl.includes("r2-not-configured.local")) {
    console.warn(`[media] Storage not configured on server; skipping upload for ${mediaId}`);
    return;
  }
  inFlightUploads.add(mediaId);
  inFlightPaths.add(normPath);
  inFlightContentKeys.add(contentKey);

  const label = storage === "GOOGLE_DRIVE" ? "Google Drive" : "Cloud Storage";
  let thumbPath = null;
  let thumbIsTemp = false;
  let driveVideoId = null;
  let driveThumbId = null;
  try {
    const sizeMb = (fs.statSync(localFilePath).size / 1048576).toFixed(1);
    console.log(`[media] Uploading ${path.basename(localFilePath)} (${sizeMb} MB) to ${label}...`);
    if (storage === "GOOGLE_DRIVE") {
      driveVideoId = await uploadFileResumableToGoogleDrive(videoPutUrl, localFilePath, "video/mp4");
    } else {
      const videoBuf = fs.readFileSync(localFilePath);
      const putVideo = await fetch(videoPutUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": String(videoBuf.length),
        },
        body: videoBuf,
      });
      if (!putVideo.ok) {
        throw new Error(`${label} video PUT failed (${putVideo.status})`);
      }
    }

    if (thumbPutUrl) {
      const customThumb = findCustomThumbnailNearVideo(localFilePath);
      if (customThumb) {
        thumbPath = customThumb;
        thumbIsTemp = false;
        console.log(`[media] Using custom designer thumbnail: ${path.basename(customThumb)}`);
      } else {
        thumbPath = await generateThumbnail(localFilePath);
        thumbIsTemp = Boolean(thumbPath);
      }
      if (thumbPath) {
        const thumbMime = /\.png$/i.test(thumbPath) ? "image/png" : "image/jpeg";
        if (storage === "GOOGLE_DRIVE") {
          driveThumbId = await uploadFileResumableToGoogleDrive(thumbPutUrl, thumbPath, thumbMime);
        } else {
          const thumbBuf = fs.readFileSync(thumbPath);
          const putThumb = await fetch(thumbPutUrl, {
            method: "PUT",
            headers: {
              "Content-Type": thumbMime,
              "Content-Length": String(thumbBuf.length),
            },
            body: thumbBuf,
          });
          if (!putThumb.ok) {
            console.warn(`[media] Thumbnail PUT returned ${putThumb.status}`);
          }
        }
      }
    }

    console.log(`[media] Uploaded media ${mediaId} to ${label}!${driveVideoId ? ` (driveId=${driveVideoId})` : ""}`);
    sendJson({
      type: "media.uploaded",
      mediaId,
      success: true,
      driveVideoId,
      driveThumbId,
    });

    // Clean local .mp4 copy ONLY after verified Google Drive upload (keeps .py scripts, AGENTS.md, & assets intact)
    if (storage === "GOOGLE_DRIVE" && driveVideoId && fs.existsSync(localFilePath)) {
      try {
        fs.unlinkSync(localFilePath);
        console.log(`[media] Cleaned local copy after Google Drive upload: ${path.basename(localFilePath)}`);
      } catch (e) {
        console.warn(`[media] Could not clean local copy ${localFilePath}:`, e.message);
      }
    }
  } catch (err) {
    console.warn(`[media] Upload failed for ${mediaId}:`, err.message);
    sendJson({ type: "media.uploaded", mediaId, success: false, error: err.message });
  } finally {
    inFlightUploads.delete(mediaId);
    inFlightPaths.delete(normPath);
    inFlightContentKeys.delete(contentKey);
    if (thumbIsTemp && thumbPath && fs.existsSync(thumbPath)) {
      fs.unlinkSync(thumbPath);
    }
  }
}
