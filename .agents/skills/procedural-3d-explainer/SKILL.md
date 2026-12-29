---
name: procedural-3d-explainer
description: Logic-Lab style 100% deterministic Procedural 3D Explainer Engine (Three.js + Real ESRI Satellite & NASA SRTM 3D Relief Maps + Photorealistic Procedural PBR Textures + Persistent Journey HUD + Remotion 4) for 9:16 Shorts and 16:9 YouTube Long Videos with ZERO AI morph/glitch and ZERO Veo credits.
---

# Procedural 3D Explainer Engine (Logic-Lab Grade)

Use this skill whenever building high-retention 3D geographic, engineering, train/route, infrastructure, science, or documentary explainer videos (9:16 Shorts or 16:9 Long Videos) inside Social Studio (`social-studio-worker`) where **zero glitch, razor-sharp text, real terrain geography, and real-time data HUDs** matter.

---

## 1. Core Tech Stack (Pre-Installed Inside `social-studio-worker`)
- **3D Engine**: Three.js ESM (`/home/studio/hyperframes-studio/node_modules/three/build/three.module.js`) mounted synchronously inside Remotion 4 (`preserveDrawingBuffer: true`, `ACESFilmicToneMapping`, `PCFSoftShadowMap`, `PMREMGenerator` procedural sky IBL).
- **Composition & Render**: `/opt/remotion-studio/render-studio.mjs` (Remotion 4 + baked headless Chrome + `gl: "swangle"`).
- **Real Earth Geography (Zero API Keys)**:
  - Satellite Imagery: ESRI World Imagery WMTS tiles (`server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`)
  - Real 3D Elevation DEM: AWS Terrarium SRTM tiles (`s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`) -> stitched into `sat.jpg` (hillshaded + deep navy ocean mask) + `dem.png` (16-bit/8-bit displacement heightmap) + `map_meta.json` (real lat/lon -> `(u, v)` coordinates!).
- **Audio-First Pipeline**:
  1. Generate Hindi/English documentary voiceover via loopback ElevenLabs proxy (`http://127.0.0.1:4545`), tighten pauses with `studio-pause-cut`, save `audio/voice_dry.wav` + exact frame-level `audio/timings.json`.
  2. Mix dry voice + sidechain-ducked BGM (`/workspace/_shared_audio/bgm_library/`) + scene-synced movement SFX (`/workspace/_shared_audio/sfx_movement_v4/`) via 2-pass `loudnorm` to **`-14.2 LUFS`**, `LRA <= 3 LU`, True Peak **`<= -1.2 dBFS`**.

---

## 2. Photorealistic PBR & "Original Look" Guardrails (Mandatory)
Never leave raw flat-color `MeshStandardMaterial` primitives in hero scenes! Always apply ALL 6 realism upgrades:
1. **Fast Contact Shadows + Directional Sun Lighting (Zero `swangle` Stall!)**: Never enable per-frame `renderer.shadowMap.enabled = true` across 300+ instanced trees on software WebGL (`swangle`) — it slows renders 5×. Instead, use crisp **baked soft radial/linear contact shadow meshes** directly under the train, viaduct piers, and monument bases + strong directional sun + hemisphere sky/green-earth bounce lighting!
2. **Selective Glossy Sky IBL Reflections (`PMREMGenerator`)**: Generate 1 shared sunlit sky `PMREMGenerator` environment map and attach `envMap` **ONLY to glossy metallic/water materials** (train hull, cockpit glass, steel rails/bridges, shimmering river) — NEVER set global `scene.environment` across matte farmland/sky/tree pixels! This preserves 100% realistic glossy reflections at 3× faster render speed!
3. **Lush Indian Countryside (*Hara-Bhara Khet & Green Jameen*)**:
   - Never use a flat single-color ground plane! Generate a cached `1024x1024` procedural agricultural patchwork Canvas albedo texture (with baked dark/light crop furrow contrast — skip `bumpMap` on full-screen ground to avoid `swangle` derivative stalls!) with lush emerald paddy/wheat fields, mustard-yellow *sarson* strips, narrow earthen *medh* dividers, winding irrigation canals, village roads, and gently displaced 3D rolling terrain!
   - Populate `220+` instanced low-poly layered neem/mango/banyan canopies (`DodecahedronGeometry(r, 0)` for fast CPU rasterization!) + scattered village houses, plus soft translucent cloud billboards so no barren horizon ever appears.
4. **Authentic Sculpted Architecture (`LatheGeometry` + `ExtrudeGeometry` + Canvas PBR)**:
   - Use true curved profiles & real cut-through archways (e.g., bulbous lotus-finial Taj Mahal onion dome via `LatheGeometry`, true through-arch Rumi Darwaza via `ExtrudeGeometry` with hole, ribbed Nagara curved Temple Shikharas, X-braced cantilever Howrah Bridge steel trusses, sculpted duck-bill E5 Bullet Train nose with tapered planform, flush windshield, bogies, and interior-lit smoked window bands).
   - Apply procedural `map + bumpMap` textures for Makrana marble, buff Mughal sandstone, weathered concrete viaducts, riveted bridge steel, and sky-reflecting rippled river water.
5. **Atmospheric Depth & Volumetric Clouds**:
   - Soft sunlit billowy translucent cloud sprites/layers + distance-tuned exponential fog (`THREE.FogExp2`) matching the horizon tint so faraway green fields melt naturally into the golden/blue sky.
6. **Persistent Logic-Lab HUD + 3D→2D Projected Pointers**:
   - Unbroken top progress HUD (live ticking clock, speed badge, moving miniature vehicle icon across station dots, live rolling odometer).
   - Synchronize 3D landmarks to 2D crisp React pins via `vec.clone().project(camera)` with safe-area clamping (`y >= 420` for non-map landmarks so pins NEVER collide with the top HUD or station pill; alternating `above`/`below` compact pins on dense map routes!).
   - Clamp spring chart animations (`Math.min(1, springVal)`) so bar numbers never overshoot (`320 km/h`, not `325 km/h`).
   - Place authentic multilingual yellow Indian Railways station boards (`Devanagari / Bengali / Tamil / English`) cleanly ABOVE the subtitle bar (`bottom >= 420px`) with zero cropping.

---

## 3. Mandatory Fast QA Gate Before Full Render
1. Always run `/opt/remotion-studio/render-studio.mjs --qa qa/qa_preview_12frames.jpg --qaFrames 12` (~30s) first and visually inspect ALL 12 tiles at high resolution (`read_file`) before running a full multi-minute render!
2. Verify zero overlaps (HUD vs pins, charts vs pins, boards vs subtitles), crisp typography, rich green ground/water/sky lighting, and full landmark visibility.
3. After full render + audio mux, verify `ffprobe` (`yuv420p`, exact FPS/resolution), `0` decode errors (`ffmpeg -v error -f null -`), `-14.2 LUFS` EBU R128 loudness, extract `qa/qa_final_12frames.jpg`, inspect via `read_file`, and clean `/tmp/remotion-webpack-bundle-*` inside `social-studio-worker` so C:/WSL disk stays clean!

## 4. Reference Implementations
- **Centralized SOLID Pure-3D Engine (`studio-3d-engine` V3 Ultra — RECOMMENDED!)**: `D:\Social Studio\studio-3d-engine\` (`/workspace/studio-3d-engine/`).
- **Himsagar Express 26-Scene 100% Pure-3D Reference (`v3 Ultra`)**: `D:\Social Studio\_test_himsagar_ref_compare\final\HimsagarExpress_Pure3D_SOLID_v3_Ultra_9x16.mp4`.
- **WebGL / Remotion 3D Fallback (`v1` & `v2`)**: `D:\Social Studio\_test_bullet_train_del_kol\` (`/workspace/_test_bullet_train_del_kol/`).
- **Legacy Blender Studio Helpers & Poly Haven CC0 Library**: `D:\Social Studio\blender-studio\` (`/workspace/blender-studio/`).

---

## 5. Centralized SOLID Pure-3D Engine (`studio-3d-engine` V3 Ultra — 100% Pure 3D, Zero AI Glitch, Zero Veo Credits!)
When building broadcast-grade 100% Pure-3D explainers (`9:16` Shorts or `16:9` Long Videos) with **chamfered Indian Railways WAP-7 locomotives, interactive 3D locomotive cabs with posed MPFB2 crew, 3D railway signals, photorealistic Fresnel liquid ocean/river water, real Poly Haven 3D trees, real Zoom-6 ESRI + NASA SRTM 3D relief maps, 3D Cinema `.cube` LUT color grading, and Pro Spring-Physics Broadcast Motion Graphics HUDs**, ALWAYS use **`D:\Social Studio\studio-3d-engine\` (`↔ /workspace/studio-3d-engine/`)**:

### Architecture (SOLID + Design Patterns)
- **Core Contracts (`studio3d/core/interfaces.py`, `config.py`)**: `ITextureBaker`, `IMaterialFactory`, `IAtmospherePreset`, `ISceneStrategy`, `IColorGrader`, `IHUDLayer`, `IJobQueue`.
- **Multithreaded PBR Baker (`studio3d/materials/texture_baker.py`)**: 8-thread `ThreadPoolExecutor` baking 1K weathered diffuse + roughness + alpha cutout textures (including WAP-7 front/side liveries, cab digital telemetry consoles, ballast, granite, Indian farmland, ocean swells, feathered palm fronds, sandstone, Makrana marble) into `_cache/textures/`.
- **Material & Fresnel Water Factory (`studio3d/materials/material_factory.py`)**: NVIDIA 581.86 EEVEE Next crash-free weathered PBR + `ShaderNodeAmbientOcclusion` (`samples=2`) + `create_liquid_water()` (`ShaderNodeLayerWeight` Fresnel `IOR=1.333` + Gerstner wave swell specular glints).
- **Flyweight Prefab Repository (`studio3d/assets/prefab_cache.py`)**: Pre-built `.blend` prefabs loaded in `0.2s` (decimated Poly Haven trees, 15-frond feathered coconut palms, posed MPFB2 Indian humans — Chaiwala, Loco Pilot, Assistant Loco Pilot).
- **Reusable 3D Builders (`studio3d/assets/rail_builders.py`, `environment_builders.py`)**: Hero Chamfered WAP-7 `30512` locomotive, LHB coaches, full 3D WAP-7 Cab interior + master controller console, 3-aspect Indian Railways color-light signal gantry, ballast/OHE tracks, Taj Mahal, Jhansi Fort, steel truss bridges, stone viaducts, Fresnel Gerstner oceans/rivers, and ESRI+SRTM 3D India relief map.
- **Open/Closed Scene Plugins (`studio3d/scenes/registry.py`, `*_scenes.py`)**: Auto-discovered `@SceneRegistry.register("scene_type")` plugins (`himsagar_scenes.py`, `loco_pilot_scenes.py`, etc.) — add any new topic without editing core engine code!
- **Crystal-Clear Atmosphere & 3D LUTs (`studio3d/lighting/atmosphere.py`, `studio3d/grading/color_grader.py`)**: 6 atmosphere strategies (far-horizon Mist `start=85..110m`, tight true-emitter `FOG_GLOW` Bloom, fixed hemisphere `Generated.Z` `0.50..0.80` sunset sky with ZERO zenith seam) + 6 crystal-clear `33×33×33` `.cube` 3D LUTs (`cinema_v3_*.cube`) with black-pin S-curve, vibrance, and `unsharp=5:5:0.68`.
- **Camera Director (`studio3d/camera/director.py`)**: Cubic S-curve/orbital keyframes (`ease_in_out_cubic`, `ease_out_cubic`, `orbit_point`, `ArcLengthSpline`), auto-focus Bokeh DOF, hardware Motion Blur, handheld micro-breathing, and per-frame 3D→2D screen-pin projection.
- **Pro Spring-Physics Broadcast HUD (`studio3d/hud/compositor.py`)**: 6-core `multiprocessing.Pool` pluggable HUD profiles (`himsagar`, `loco_pilot_telemetry`, `editorial_3d`) supporting overshoot/settle title slams, 2× supersampled anti-aliased gauges, staggered charts, live braking curves, signal aspect meters, unmodified official channel logos, and optional kinetic pop subtitles.

### Mandatory Zero-Contention Staged Execution & Stability Guardrails
1. **Staged GPU Ownership (CRITICAL on 6GB RTX 3050 + WSL2 Docker!):** NEVER run WSL2 `h264_nvenc` concurrently with Windows Blender EEVEE Next! Always execute via `cli.py`:
   - Stage 1 (`prep-cache`): 8-thread PBR + LUT bake
   - Stage 2 (`build-prefabs`): Cached `.blend` prefabs
   - Stage 3A (Windows Blender RTX 3050): 2.5s staggered dual-worker (`light`=2 parallel workers, `heavy`=exclusive VRAM lock), resumable skip-done + solo auto-retry
   - Stage 3B (WSL2 Docker GPU 0): Parallel 3D LUT grading (`grade-all`) staged via `/tmp`
   - Stage 4 (WSL2 Docker 6-core CPU + GPU 0): Pro Spring HUD composite piped to `h264_nvenc` via `/tmp` + `shutil.copyfile()` back to `/workspace` (avoids 9P mount `Input/output error`!)
2. **NVIDIA Driver 581.x + Blender 4.5 Rules:** Always run `mf.sanitize_scene()` (strips `NORMAL_MAP`/`BUMP`/`DISPLACEMENT`, sets `AO samples=2`, `use_raytracing=False`, `MAKESKIN` on MPFB2).
3. **Standard CLI Commands (Windows Host):**
   ```powershell
   $Py = "C:\Program Files\Blender Foundation\Blender 4.5\4.5\python\bin\python.exe"
   & $Py "D:\Social Studio\studio-3d-engine\cli.py" prep-cache
   & $Py "D:\Social Studio\studio-3d-engine\cli.py" qa --blueprint "<path_to_blueprint.json>" --workers 2
   & $Py "D:\Social Studio\studio-3d-engine\cli.py" render --blueprint "<path_to_blueprint.json>" --workers 2
   ```

