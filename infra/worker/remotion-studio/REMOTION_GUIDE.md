# Social Studio Remotion Motion-Graphics Engine (`/opt/remotion-studio`)

## When to Use Remotion vs Manim
- **Use Remotion (`/opt/remotion-studio/render-studio.mjs`)** for **Editorial Reels, News/Govt-Job Explainers, Comparisons, List Reels, SaaS/App Promos, Kinetic Typography, Real-Photo Portals, Data Cards & UI Mockups**.
  - React + CSS Flexbox + SVG + `spring()` + `lucide-react` icons give **Apple/Vox-grade layouts with ZERO text overlap, ZERO MS-Paint `PIL.ImageDraw` boxes, and silky 30fps spring animations**.
- **Use Manim (`/opt/venv/bin/manim`)** for **3Blue1Brown Mathematics, 3D Geometry, Physics Diagrams, Coordinate Graphs & Equations**.
- **NEVER use raw Python `PIL.ImageDraw` rectangles/trapezoids/lines** to draw scenes, machines, or UI cards!

## Zero-Install 2-Command Workflow (Any Workspace)
Every required package (`remotion`, `react`, `react-dom`, `lucide-react`, `@remotion/media-utils`, `@remotion/transitions`, `@remotion/shapes`, `@remotion/paths`, `@remotion/layout-utils`, `@remotion/motion-blur`, Chromium) is pre-installed at `/opt/remotion-studio/node_modules`. Do **NOT** run `npm install` inside your project folder!

1. Write `./src/Root.tsx` (calling `registerRoot(RemotionRoot)` and defining `<Composition id="MainVideo" width={1080} height={1920} fps={30} ... />`).
   - Load workspace images/photos/videos cleanly via `staticFile("filename.png")` by passing `--public ./assets`.
   - Load dynamic durations/beats via `inputProps` (`--props ./audio/timings.json`) and `calculateMetadata` so video length matches your mastered audio to the exact frame!
2. **Mandatory 12-Frame Visual QA Gate (~4s):**
   ```bash
   node /opt/remotion-studio/render-studio.mjs \
     --entry ./src/Root.tsx --id MainVideo \
     --public ./assets --props ./audio/timings.json \
     --qa ./build/qa_sheet.jpg
   ```
   Inspect `./build/qa_sheet.jpg` with `read_file` to verify zero overlaps, zero Hindi on-screen text (when channel forbids it), zero typos, and balanced 9:16 framing.
3. **Full Broadcast Render + Audio Mux:**
   ```bash
   node /opt/remotion-studio/render-studio.mjs \
     --entry ./src/Root.tsx --id MainVideo \
     --public ./assets --props ./audio/timings.json \
     --concurrency 2 --out ./build/video_silent.mp4
   ```
   Then mux your mastered audio (`./audio/master_audio.m4a`) cleanly into `./output/<Fresh_Name_9x16>.mp4` with `-c:v copy -c:a aac -b:a 192k -movflags +faststart -shortest` (or include `<Audio src={staticFile(...)} />` directly in Remotion).

## Minimal Proven `src/Root.tsx` Starter Pattern
```tsx
import React from "react";
import {
  AbsoluteFill,
  Composition,
  Img,
  Sequence,
  interpolate,
  registerRoot,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { ShieldCheck, Sparkles } from "lucide-react";

const MainVideo: React.FC<{ total_duration?: number }> = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 160 } });
  const scale = interpolate(pop, [0, 1], [0.88, 1]);

  return (
    <AbsoluteFill
      style={{
        background: "radial-gradient(circle at 50% 30%, #16223d 0%, #070b14 75%)",
        fontFamily: "'Noto Sans', 'Liberation Sans', sans-serif",
        color: "#ffffff",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "160px 72px 340px 72px",
      }}
    >
      <div
        style={{
          transform: `scale(${scale})`,
          padding: "28px 44px",
          borderRadius: 28,
          background: "rgba(255,255,255,0.06)",
          border: "1px solid rgba(56,189,248,0.4)",
          boxShadow: "0 24px 80px rgba(0,0,0,0.55)",
          display: "flex",
          alignItems: "center",
          gap: 18,
        }}
      >
        <Sparkles size={44} color="#38bdf8" />
        <span style={{ fontSize: 56, fontWeight: 900, letterSpacing: -1 }}>
          SOCIAL STUDIO
        </span>
      </div>
    </AbsoluteFill>
  );
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="MainVideo"
    component={MainVideo}
    durationInFrames={90}
    fps={30}
    width={1080}
    height={1920}
    calculateMetadata={({ props }) => {
      const dur = Number((props as { total_duration?: number })?.total_duration || 3);
      return { durationInFrames: Math.max(30, Math.round(dur * 30)) };
    }}
  />
);

registerRoot(RemotionRoot);
```
