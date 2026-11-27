import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm"]);
const reportedFiles = new Set();

function findVideoFiles(dir, depth = 0, out = []) {
  if (depth > 2 || !fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findVideoFiles(full, depth + 1, out);
    } else if (VIDEO_EXTS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

async function probeVideo(filePath) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height:format=duration",
      "-of", "json",
      filePath,
    ]);
    const info = JSON.parse(stdout);
    const stream = info.streams?.[0] || {};
    const width = Number(stream.width || 0);
    const height = Number(stream.height || 0);
    const durationSec = Math.round(Number(info.format?.duration || 0)) || null;
    const resolution = width && height ? `${width}x${height}` : null;
    let aspectRatio = null;
    if (width && height) {
      if (Math.abs(width / height - 9 / 16) < 0.08) aspectRatio = "9:16";
      else if (Math.abs(width / height - 16 / 9) < 0.08) aspectRatio = "16:9";
      else if (Math.abs(width / height - 1) < 0.08) aspectRatio = "1:1";
      else aspectRatio = `${width}:${height}`;
    }
    return { durationSec, resolution, aspectRatio };
  } catch {
    return { durationSec: null, resolution: null, aspectRatio: null };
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
    // try frame 0 if video is < 1s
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

export async function scanLinkedMedia(brainDir, linkedConvIds, sendJson) {
  for (const convId of linkedConvIds) {
    const convDir = path.join(brainDir, convId);
    const videos = findVideoFiles(convDir);
    for (const filePath of videos) {
      const key = `${convId}|${filePath}`;
      if (reportedFiles.has(key)) continue;
      reportedFiles.add(key);

      const meta = await probeVideo(filePath);
      console.log(`[media] Detected video for ${convId}: ${path.basename(filePath)}`);
      sendJson({
        type: "media.detected",
        conversationId: convId,
        localFilePath: filePath,
        ...meta,
      });
    }
  }
}

export async function uploadMediaToR2(msg, sendJson) {
  const { mediaId, localFilePath, videoPutUrl, thumbPutUrl } = msg;
  if (!mediaId || !localFilePath || !videoPutUrl) return;
  if (videoPutUrl.includes("r2-not-configured.local")) {
    console.warn(`[media] R2 not configured on server; skipping upload for ${mediaId}`);
    return;
  }

  let thumbPath = null;
  try {
    console.log(`[media] Uploading ${path.basename(localFilePath)} to Cloudflare R2...`);
    const videoBuf = fs.readFileSync(localFilePath);
    const putVideo = await fetch(videoPutUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      body: videoBuf,
    });
    if (!putVideo.ok) {
      throw new Error(`R2 video PUT failed (${putVideo.status})`);
    }

    if (thumbPutUrl) {
      thumbPath = await generateThumbnail(localFilePath);
      if (thumbPath) {
        const thumbBuf = fs.readFileSync(thumbPath);
        await fetch(thumbPutUrl, {
          method: "PUT",
          headers: { "Content-Type": "image/jpeg" },
          body: thumbBuf,
        });
      }
    }

    console.log(`[media] Uploaded media ${mediaId} to Cloudflare R2!`);
    sendJson({ type: "media.uploaded", mediaId, success: true });
  } catch (err) {
    console.warn(`[media] Upload failed for ${mediaId}:`, err.message);
    sendJson({ type: "media.uploaded", mediaId, success: false, error: err.message });
  } finally {
    if (thumbPath && fs.existsSync(thumbPath)) {
      fs.unlinkSync(thumbPath);
    }
  }
}
