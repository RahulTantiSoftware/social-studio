import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const VIDEO_EXTS = new Set([".mp4"]);
const IGNORED_NAME_REGEX = /^(?:ref(?:_reel)?\.mp4|recording_\d+\.mp4)$|(?:backup|vo_only|partial|preview|temp|tmp|raw_scene|raw_|_subbed|silent|no_audio|unmuxed|concat|draft|test_clip|scene_\d+|part_\d+)|(?:\s*-\s*copy(?:\s*\(\d+\))?|_copy)\.mp4$|\.f\d+\.mp4$/i;
const IGNORED_DIR_REGEX = /^(?:_?ref|_attachments|_flow_ingredients|flow_scenes|media|partial_movie_files|__pycache__|viral_video_analysis|scene\d+_assets|temp_refs|tmp_refs|build|temp|tmp|cache|frames|renders|staging|scripts|manim_media|videos|\.)/i;
const SIBLING_ROOT_NAMES = new Set(["reels", "short", "shorts"]);
const MAX_VIDEOS_PER_CONV = 10;
const FILE_SETTLE_MS = 5000;
const reportedFiles = new Map();
const inFlightUploads = new Set();
const inFlightPaths = new Set();

function normalizePathKey(filePath) {
  return path.normalize(String(filePath || "")).toLowerCase();
}

export function resetReportedMedia() {
  reportedFiles.clear();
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

/**
 * Given a list of candidate video file paths, checks each video's containing folder
 * for any newer renders (e.g. _v3_DarkStudio.mp4) and returns ONLY the single latest
 * non-backup video per folder so duplicate older versions are never uploaded.
 */
function pickLatestVideoPerFolder(videoPaths, extraRootDirs = []) {
  const dirsToCheck = new Set();
  for (const vp of videoPaths) {
    const dir = path.dirname(path.normalize(vp));
    const base = path.basename(dir);
    if (!IGNORED_DIR_REGEX.test(base) && !/[/\\](?:media|partial_movie_files|_ref|_attachments)[/\\]/i.test(dir + path.sep)) {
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
  for (const rootDir of extraRootDirs) {
    if (!rootDir || !fs.existsSync(rootDir)) continue;
    // Check direct subfolders AND <rootDir>/reels/* if present
    const scanRoots = [rootDir];
    const reelsSub = path.join(rootDir, "reels");
    if (fs.existsSync(reelsSub)) scanRoots.push(reelsSub);
    for (const sr of scanRoots) {
      try {
        for (const sub of fs.readdirSync(sr, { withFileTypes: true })) {
          if (sub.isDirectory() && !sub.name.startsWith(".") && !IGNORED_DIR_REGEX.test(sub.name)) {
            const subPath = path.join(sr, sub.name);
            const outSub = path.join(subPath, "output");
            if (fs.existsSync(outSub)) {
              dirsToCheck.add(outSub);
            } else {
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
  return latestEntries.slice(0, MAX_VIDEOS_PER_CONV).map((e) => e.filePath);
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
      // Unescape JSON backslashes and URL-encoded spaces
      m = m.replace(/\\\\/g, "\\").replace(/\//g, "\\");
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
  for (const convId of linkedConvIds) {
    // Only scan primary VIDEO & FLOW_VIDEO chats — never scan analyze-*, prompt-eng-*, flow-analyze-*, or flow-prompt-* aliases
    const cidStr = String(convId);
    if (
      cidStr.startsWith("analyze-") ||
      cidStr.startsWith("prompt-eng-") ||
      cidStr.startsWith("flow-analyze-") ||
      cidStr.startsWith("flow-prompt-")
    ) {
      continue;
    }
    // CRITICAL: Never upload or delete output/*.mp4 mid-turn while agy is actively rendering/QA-ing!
    // Uploading & deleting mid-turn forces agy to re-export the same video 2-3x, causing duplicate Drive files.
    if (typeof isConversationBusy === "function" && isConversationBusy(convId)) {
      continue;
    }
    const convDir = path.join(brainDir, convId);
    const candidates = [
      ...findVideoFilesInDir(convDir),
      ...findVideoFilesInTranscript(brainDir, convId),
    ];

    // Also scan the mapped persistent CLI session's brain folder, transcript, and workspace cwd
    const extraRoots = [];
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
        extraRoots.push(cliSession.cwd);
      }
    }

    const allVideos = pickLatestVideoPerFolder(candidates, extraRoots);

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
      if (Date.now() - stat.mtimeMs < FILE_SETTLE_MS) continue;
      try {
        const fd = fs.openSync(filePath, "r+");
        fs.closeSync(fd);
      } catch {
        continue; // still locked by FFmpeg / encoder — wait for next scan
      }

      const key = `${convId}|${normPath}`;
      const fingerprint = `${stat.size}:${Math.floor(stat.mtimeMs)}`;
      if (reportedFiles.get(key) === fingerprint) continue;

      const meta = await probeVideo(filePath);
      // Never upload or delete silent intermediate renders (no audio track yet) mid-build!
      if (!meta.audioCodec) {
        continue;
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
        console.log(`[media] Detected video for ${convId}: ${path.basename(filePath)} (${stat.size} bytes)`);
      }
    }
  }
}

export async function uploadMediaToR2(msg, sendJson) {
  const { mediaId, localFilePath, videoPutUrl, thumbPutUrl, storage } = msg;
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
  if (videoPutUrl.includes("r2-not-configured.local")) {
    console.warn(`[media] Storage not configured on server; skipping upload for ${mediaId}`);
    return;
  }
  inFlightUploads.add(mediaId);
  inFlightPaths.add(normPath);

  const label = storage === "GOOGLE_DRIVE" ? "Google Drive" : "Cloud Storage";
  let thumbPath = null;
  let driveVideoId = null;
  let driveThumbId = null;
  try {
    console.log(`[media] Uploading ${path.basename(localFilePath)} to ${label}...`);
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
    if (storage === "GOOGLE_DRIVE") {
      try {
        const j = await putVideo.json();
        driveVideoId = j?.id || null;
      } catch {
        // ignore
      }
    }

    if (thumbPutUrl) {
      thumbPath = await generateThumbnail(localFilePath);
      if (thumbPath) {
        const thumbBuf = fs.readFileSync(thumbPath);
        const putThumb = await fetch(thumbPutUrl, {
          method: "PUT",
          headers: {
            "Content-Type": "image/jpeg",
            "Content-Length": String(thumbBuf.length),
          },
          body: thumbBuf,
        });
        if (putThumb.ok && storage === "GOOGLE_DRIVE") {
          try {
            const tj = await putThumb.json();
            driveThumbId = tj?.id || null;
          } catch {
            // ignore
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
    if (thumbPath && fs.existsSync(thumbPath)) {
      fs.unlinkSync(thumbPath);
    }
  }
}
