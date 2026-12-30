#!/usr/bin/env node
/**
 * Social Studio Universal Remotion Renderer (/opt/remotion-studio/render-studio.mjs)
 *
 * Renders any workspace Remotion composition (React + CSS/Flexbox + SVG + spring() + lucide-react)
 * inside the hardened Docker worker using pre-installed node_modules & Chrome Headless Shell
 * (zero per-project npm install, zero /dev/shm crashes, guaranteed H.264 yuv420p +faststart).
 *
 * Usage:
 *   # 1. Fast 12-frame QA contact sheet (~4s):
 *   node /opt/remotion-studio/render-studio.mjs \
 *     --entry ./src/Root.tsx --id MainVideo --qa ./build/qa_sheet.jpg [--public ./assets] [--props ./audio/timings.json]
 *
 *   # 2. Full 1080x1920 30fps broadcast MP4:
 *   node /opt/remotion-studio/render-studio.mjs \
 *     --entry ./src/Root.tsx --id MainVideo --out ./build/video_remotion.mp4 [--public ./assets] [--props ./audio/timings.json] [--concurrency 2]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { bundle } from "@remotion/bundler";
import { ensureBrowser, renderMedia, renderStill, selectComposition } from "@remotion/renderer";

const STUDIO_ROOT = "/opt/remotion-studio";
const STUDIO_NODE_MODULES = path.join(STUDIO_ROOT, "node_modules");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[k] = true;
      } else {
        args[k] = next;
        i++;
      }
    }
  }
  return args;
}

function findBakedBrowserExecutable() {
  const base = path.join(STUDIO_NODE_MODULES, ".remotion", "chrome-headless-shell");
  if (!fs.existsSync(base)) return null;
  const stack = [base];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.name === "chrome-headless-shell" || ent.name === "chrome") {
        return full;
      }
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const entry = args.entry ? path.resolve(args.entry) : null;
  const compId = String(args.id || "MainVideo");
  const outMp4 = args.out ? path.resolve(args.out) : null;
  const qaOut = args.qa ? path.resolve(args.qa) : null;
  const publicDir = args.public ? path.resolve(args.public) : undefined;
  const cpuCount = Math.max(1, os.cpus()?.length || 2);
  const concurrency = Math.max(
    1,
    Math.min(cpuCount, Number.parseInt(args.concurrency || String(Math.min(3, cpuCount)), 10) || 2)
  );
  const crf = Math.max(14, Math.min(28, Number.parseInt(args.crf || "20", 10) || 20));
  const x264Preset = String(args.preset || process.env.REMOTION_X264_PRESET || "veryfast");
  const jpegQuality = Math.max(70, Math.min(98, Number.parseInt(args.jpegQuality || "86", 10) || 86));
  const allowColabOffload = !args["no-colab"] && process.env.REMOTION_DISABLE_COLAB_OFFLOAD !== "1";

  if (!entry || !fs.existsSync(entry)) {
    console.error("ERROR: --entry <path/to/Root.tsx> is required and must exist.");
    process.exit(1);
  }
  if (!outMp4 && !qaOut) {
    console.error("ERROR: Specify --qa <path/to/qa_sheet.jpg> and/or --out <path/to/video.mp4>.");
    process.exit(1);
  }

  let inputProps = {};
  if (args.props) {
    const propsPath = path.resolve(args.props);
    if (!fs.existsSync(propsPath)) {
      console.error(`ERROR: --props file not found: ${propsPath}`);
      process.exit(1);
    }
    inputProps = JSON.parse(fs.readFileSync(propsPath, "utf8"));
  }

  // Switch CWD to /opt/remotion-studio after resolving all caller paths so Remotion never tries
  // to write .remotion caches into read-only or user workspace folders!
  process.chdir(STUDIO_ROOT);
  const browserExecutable = findBakedBrowserExecutable();
  if (!browserExecutable) {
    await ensureBrowser();
  } else {
    console.log(`[remotion-studio] Using baked browser: ${browserExecutable}`);
  }

  console.log(`[remotion-studio] Bundling ${entry} (publicDir=${publicDir || "none"})...`);
  const serveUrl = await bundle({
    entryPoint: entry,
    publicDir: publicDir && fs.existsSync(publicDir) ? publicDir : undefined,
    webpackOverride: (config) => {
      const existingModules = Array.isArray(config.resolve?.modules)
        ? config.resolve.modules
        : ["node_modules"];
      return {
        ...config,
        resolve: {
          ...config.resolve,
          modules: [STUDIO_NODE_MODULES, ...existingModules],
          alias: {
            ...(config.resolve?.alias || {}),
            react: path.join(STUDIO_NODE_MODULES, "react"),
            "react-dom": path.join(STUDIO_NODE_MODULES, "react-dom"),
            remotion: path.join(STUDIO_NODE_MODULES, "remotion"),
            "lucide-react": path.join(STUDIO_NODE_MODULES, "lucide-react"),
            "@remotion/media-utils": path.join(STUDIO_NODE_MODULES, "@remotion/media-utils"),
          },
        },
      };
    },
  });

  const chromiumOptions = {
    gl: "swangle",
    disableWebSecurity: false,
  };

  const composition = await selectComposition({
    serveUrl,
    id: compId,
    inputProps,
    chromiumOptions,
    ...(browserExecutable ? { browserExecutable } : {}),
  });

  console.log(
    `[remotion-studio] Composition "${composition.id}": ${composition.width}x${composition.height} @ ${composition.fps}fps, ${composition.durationInFrames} frames (${(composition.durationInFrames / composition.fps).toFixed(2)}s)`
  );

  // 1. Optional 12-frame QA contact sheet
  if (qaOut) {
    const qaCount = Math.max(4, Math.min(16, Number.parseInt(args.qaFrames || "12", 10) || 12));
    const cols = qaCount <= 8 ? 4 : 4;
    const rows = Math.ceil(qaCount / cols);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "remotion-qa-"));
    try {
      const maxFrame = Math.max(0, composition.durationInFrames - 1);
      for (let i = 0; i < qaCount; i++) {
        const frac = qaCount === 1 ? 0 : (i + 0.5) / qaCount;
        const frame = Math.min(maxFrame, Math.max(0, Math.round(maxFrame * frac)));
        const outStill = path.join(tmpDir, `f_${String(i).padStart(2, "0")}.jpg`);
        await renderStill({
          composition,
          serveUrl,
          output: outStill,
          frame,
          imageFormat: "jpeg",
          jpegQuality: 88,
          inputProps,
          chromiumOptions,
          ...(browserExecutable ? { browserExecutable } : {}),
        });
      }
      fs.mkdirSync(path.dirname(qaOut), { recursive: true });
      const tileW = composition.width >= composition.height ? 480 : 270;
      const tileH = composition.width >= composition.height ? 270 : 480;
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-pattern_type",
          "glob",
          "-i",
          path.join(tmpDir, "f_*.jpg"),
          "-vf",
          `scale=${tileW}:${tileH},tile=${cols}x${rows}`,
          "-frames:v",
          "1",
          "-q:v",
          "3",
          qaOut,
        ],
        { stdio: "inherit" }
      );
      console.log(`[remotion-studio] QA contact sheet ready (${qaCount} frames): ${qaOut}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 2. Full video render — Auto-offload to Google Colab Ultra NVIDIA L4 (10x faster!) if online, else fast Cloud CPU
  if (outMp4) {
    fs.mkdirSync(path.dirname(outMp4), { recursive: true });
    const started = Date.now();
    let renderedOnColab = false;

    const colabBridge = "/workspace/studio-gpu-bridge/colab_gpu_client.py";
    if (allowColabOffload && fs.existsSync(colabBridge)) {
      try {
        const statusRaw = execFileSync("python3", [colabBridge, "status"], {
          encoding: "utf8",
          timeout: 15_000,
          stdio: ["ignore", "pipe", "pipe"],
        });
        const st = JSON.parse(statusRaw);
        if (st && st.online === true) {
          console.log(
            `[remotion-studio] Google Colab Ultra L4 is ONLINE (${st.gpuName}) — offloading full render for 6x-10x speed!`
          );
          const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "remotion-colab-"));
          try {
            const propsTmp = path.join(stageDir, "props.json");
            fs.writeFileSync(propsTmp, JSON.stringify(inputProps || {}), "utf8");
            const subRaw = execFileSync(
              "python3",
              [
                colabBridge,
                "submit",
                "--type",
                "REMOTION_RENDER",
                "--project",
                serveUrl,
                "--composition-id",
                composition.id,
                "--props-file",
                propsTmp,
                "--crf",
                String(crf),
                "--output-file",
                path.basename(outMp4),
                "--out-target",
                outMp4,
                "--no-fallback-cpu",
              ],
              {
                encoding: "utf8",
                timeout: 1800_000,
                stdio: ["ignore", "pipe", "inherit"],
              }
            );
            const subRes = JSON.parse(subRaw);
            if (subRes && subRes.ok && fs.existsSync(outMp4) && fs.statSync(outMp4).size > 10_000) {
              renderedOnColab = true;
              const sec = ((Date.now() - started) / 1000).toFixed(1);
              console.log(`[remotion-studio] Rendered via Colab Ultra L4 GPU in ${sec}s -> ${outMp4}`);
            } else {
              console.warn("[remotion-studio] Colab L4 offload returned non-ok; falling back to local CPU:", subRes?.error || "");
            }
          } finally {
            fs.rmSync(stageDir, { recursive: true, force: true });
          }
        }
      } catch (err) {
        console.warn(`[remotion-studio] Colab L4 check/offload skipped (${err?.message || err}); using local CPU.`);
      }
    }

    if (!renderedOnColab) {
      let lastPct = -10;
      await renderMedia({
        composition,
        serveUrl,
        codec: "h264",
        pixelFormat: "yuv420p",
        crf,
        x264Preset,
        imageFormat: "jpeg",
        jpegQuality,
        concurrency,
        outputLocation: outMp4,
        inputProps,
        chromiumOptions,
        ...(browserExecutable ? { browserExecutable } : {}),
        onProgress: ({ progress }) => {
          const pct = Math.floor(progress * 100);
          if (pct >= lastPct + 10) {
            lastPct = pct;
            console.log(`[remotion-studio] Render progress: ${pct}%`);
          }
        },
      });
      const sec = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`[remotion-studio] Rendered ${outMp4} cleanly on CPU (${x264Preset}, crf=${crf}, w=${concurrency}) in ${sec}s!`);
    }
  }
}

main().catch((err) => {
  console.error("[remotion-studio] FATAL:", err?.stack || err?.message || err);
  process.exit(1);
});
