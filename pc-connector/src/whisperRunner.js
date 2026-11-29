import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.join(__dirname, "whisperWorker.py");
const IDLE_SHUTDOWN_MS = 10 * 60 * 1000; // Free RAM after 10 mins idle

let workerProc = null;
let stdoutBuf = "";
let idleTimer = null;
const pending = new Map();

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (workerProc && pending.size === 0) {
      console.log("[whisper] Idle timeout reached — shutting down worker to free RAM");
      try {
        workerProc.kill();
      } catch {
        // ignore
      }
      workerProc = null;
    }
  }, IDLE_SHUTDOWN_MS);
}

function rejectAllPending(message) {
  for (const [, entry] of pending.entries()) {
    clearTimeout(entry.timer);
    entry.reject(new Error(message));
  }
  pending.clear();
}

function ensureWorker() {
  if (workerProc && !workerProc.killed) {
    resetIdleTimer();
    return workerProc;
  }

  const pyBin = process.platform === "win32" ? "python" : "python3";
  console.log(`[whisper] Starting local faster-whisper worker (${pyBin})...`);
  const child = spawn(pyBin, [WORKER_SCRIPT], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env },
  });

  stdoutBuf = "";
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.ready) {
          console.log(`[whisper] Worker ready (model=${msg.model})`);
          continue;
        }
        const entry = pending.get(msg.id);
        if (!entry) continue;
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error));
        } else {
          entry.resolve({ text: msg.text || "", language: msg.language || "" });
        }
      } catch {
        // ignore non-JSON log lines
      }
    }
  });

  child.stderr.on("data", (chunk) => {
    const text = chunk.toString("utf8").trim();
    if (text) console.log(`[whisper] ${text}`);
  });

  child.on("error", (err) => {
    console.warn(`[whisper] Failed to start worker: ${err.message}`);
    workerProc = null;
    rejectAllPending(`Whisper worker failed to start: ${err.message}`);
  });

  child.on("close", (code) => {
    console.log(`[whisper] Worker exited (code=${code})`);
    workerProc = null;
    rejectAllPending(`Whisper worker stopped unexpectedly (code=${code})`);
  });

  workerProc = child;
  resetIdleTimer();
  return child;
}

function extFromMime(mimeType) {
  const m = String(mimeType || "").toLowerCase();
  if (m.includes("mp4") || m.includes("m4a")) return ".m4a";
  if (m.includes("ogg")) return ".ogg";
  if (m.includes("wav")) return ".wav";
  if (m.includes("mpeg") || m.includes("mp3")) return ".mp3";
  return ".webm";
}

export async function transcribeAudio({ requestId, audioBase64, mimeType, language = "auto" }) {
  if (!audioBase64) {
    throw new Error("Empty audio payload");
  }
  const tmpFile = path.join(
    os.tmpdir(),
    `whisper_${requestId || Date.now()}_${Math.random().toString(36).slice(2, 8)}${extFromMime(mimeType)}`
  );

  try {
    const buf = Buffer.from(audioBase64, "base64");
    fs.writeFileSync(tmpFile, buf);
    const proc = ensureWorker();

    const result = await new Promise((resolve, reject) => {
      const id = String(requestId || Date.now());
      // Allow up to 120s on first run (in case model is downloading into persistent cache)
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Whisper transcription timed out"));
      }, 120000);

      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(JSON.stringify({ id, path: tmpFile, language }) + "\n");
    });

    resetIdleTimer();
    return result;
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}
