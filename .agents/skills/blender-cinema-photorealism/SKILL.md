---
name: blender-cinema-photorealism
description: AAA Cinema Photorealism & Real-Asset Workflow for Blender 4.5+ (Cycles OptiX / EEVEE Next) in Social Studio (`studio-3d-engine`). Synthesizes Dream-Loop 1:1 visual target diffing, real CC0/CC-BY `.glb`/`.gltf` asset sourcing (Mint 9,600+ CC0 19k-tri PBR catalog, Poly Haven 2K scans & HDRIs, Sketchfab/GitHub railway CAD), C++ Tessendorf FFT `OCEAN` ray-traced water, 2K OpenGL Normal Maps, real-world meter scale normalization, and AgX sunlit lookdev. Use whenever building or upgrading 3D documentary/explainer videos so they look like real AAA cinema / WebGL CAD films — never primitive box geometry.
---

# Blender Cinema Photorealism & Real-Asset Skill (V7 Ultra)

Use this skill alongside `procedural-3d-explainer` whenever creating or upgrading 3D documentary, railway, geography, engineering, vehicle, or architectural videos in `D:\Social Studio\studio-3d-engine\` (`↔ /workspace/studio-3d-engine/`).

Distilled from verified open-source MIT Blender production workflows (`mromidev/claude-blender-skills`, `EL4CTEO/blender-skills`, `arjun988/blender-skills`, `achimala/dream-loop`, and `mintdotgg/free-3d-models`).

---

## 1. The #1 Rule: Source Real 3D `.glb`/`.gltf` Models — Never Box-Model Complex Vehicles, Boats, or Trains!
> *"Find a real model, don't build one: the vehicle is a free CC-BY/CC0 model; trees, rocks, textures, and sky are Poly Haven (CC0). Build only modular Civil/GIS/Bridge structures in Python with real 2K PBR + Normal maps."*

### Asset Hierarchy (Top -> Bottom — Never Skip to Primitives!)
1. **Verified Specialized CAD `.glb`/`.gltf` Cache (`D:\Social Studio\studio-3d-engine\_cache\railway_glb\`)**:
   - **Hero Close/Mid WAP-7 Locomotive (`225,303` polys, 4K PBR)**: `madhav/wap_7_indian_locomotive_low_poly_model/scene.gltf` (`21.33m × 3.11m × 5.88m`, CC-BY-4.0 by `knitro_builds` — always credit `knitro_builds` in `footerText`/description!).
   - **Real LHB & ICF Express Coaches (`10k–13k` polys, `24.0m`)**: `rq_lhb_coach.glb`, `rq_icf_coach.glb`, and `rq_wap7.glb` (fast distant spline LOD).
   - **Trackside Hardware**: `brs_ohe_mast.glb`, `brs_signal_cls.glb`.
   - *Note on `EXT_meshopt_compression`*: If an external `.glb` fails Blender 4.5's bundled glTF importer with `EXT_meshopt_compression`, decompress it once offline via `npx --yes @gltf-transform/cli copy in.glb out.glb` before baking into `_cache/prefabs/*.blend`.
2. **Mint 9,659 CC0 1.0 Public Domain ~19,000-Triangle PBR `.glb` Catalog (`D:\Social Studio\studio-3d-engine\_cache\mint_cc0_glb\`)**:
   - Direct unauthenticated download: `https://mint.gg/free-3d-models/download/<slug>.glb` (browse `https://github.com/mintdotgg/free-3d-models`).
   - Use for **boats** (`kerala-houseboat.glb`, `small-fishing-boat.glb`, `asian-longtail-boat.glb`, `passenger-car-ferry.glb`, `life-buoy-ring.glb`), **highway/rural vehicles** (`auto-rickshaw.glb`, `blue-city-bus.glb`, `airport-shuttle-bus.glb`, `beverage-delivery-truck.glb`, `army-cargo-truck.glb`, `blue-farm-tractor.glb`, `beige-sedan-car.glb`, `blue-hatchback-car.glb`), **rural architecture** (`bangladeshi-village-house.glb`, `bamboo-hut.glb`, `cottage-house.glb`, `brick-train-station.glb`), and **wildlife** (`flying-bald-eagle.glb`, `seagull.glb`, `white-stork.glb`).
3. **Poly Haven CC0 2K Photogrammetry Models, PBR Maps & Sky HDRIs (`_cache/polyhaven/` & `_cache/hdris/`)**:
   - Always use scanned Poly Haven trees, shrubs, grass clumps, and granite boulders (`polyhaven_trees_lod.blend`) — never `Dodecahedron` or `UVSphere` lollipop trees!
   - Pair every 2K diffuse + roughness texture (`ph_*_diff.jpg`, `ph_*_rough.jpg`) with its **2K OpenGL Normal Map (`ph_*_nor.jpg`, `Non-Color` -> `ShaderNodeNormalMap`)** so concrete piers, boulders, bark, brick, and soil show crisp grazing-light micro-relief.
4. **Procedural `bmesh` Civil Engineering (Only Where Parametric Span/Curvature Is Required)**:
   - Curved railway ballast embankments, S-curve steel rails/sleepers, multi-span Warren double-decker steel truss bridges (*Naranarayan Setu*), parabolic tied-arch bridges (*Godavari*), multi-bay barrages (*Farakka*), and NASA SRTM + Survey-of-India GIS 3D terrain relief.

---

## 2. Real-World Meter Normalization & Flyweight `.blend` Prefab Baking
Raw downloaded `.glb` models vary in origin, up-axis, forward-axis, and unit scale. **Never import `.glb` files repeatedly per scene!**
1. Bake normalized collections once inside `PrefabCacheRepository` (`_cache/prefabs/real_glb_assets.blend`):
   - Compute world-space bounding box across all child meshes.
   - Uniformly scale to exact real-world meter target length/height (`1 BU = 1.0 m`: WAP-7 = `20.56–21.33m`, LHB coach = `24.0m`, Kerala Kettuvallam = `15.5m`, fishing boat = `6.2m`, bus = `10.8m`, truck = `8.2m`, car = `4.4m`, auto-rickshaw = `2.7m`, human = `1.70m`).
   - Center `X/Y` around `(0, 0)` and snap `min_z = 0.0` (ground/rail-top contact plane!) with consistent forward axis (`+Y` or `+X` documented per prefab) and `bpy.ops.file.pack_all()`.
2. Spawn dozens of coaches, trees, boulders, piers, vehicles, or boats in `0.02s` via **Collection Instancing (`bpy.data.objects.new(name, None); inst.instance_type = 'COLLECTION'`)** at 1/20th VRAM!

---

## 3. Cycles OptiX GPU Ray-Tracing + C++ Tessendorf FFT `OCEAN` Water
Headless `--background` `BLENDER_EEVEE_NEXT` does **not** auto-bake `LIGHTPROBE_PLANE` planar reflections, making rivers and lagoons look like flat matte plastic.
1. **Use Cycles OptiX GPU (`STUDIO3D_RENDER_ENGINE=CYCLES_GPU`) for Photorealistic Hero Renders**:
   - `scene.render.engine = "CYCLES"`, `device = "GPU"`, `compute_device_type = "OPTIX"`.
   - `scene.cycles.denoiser = "OPTIX"` (fallback `"OPENIMAGEDENOISE"`), `use_adaptive_sampling = True`, `adaptive_threshold = 0.045`, `samples = 24..32`, `max_bounces = 4`, `diffuse_bounces = 2`, `glossy_bounces = 3`, `transparent_max_bounces = 6`, `use_persistent_data = True`.
   - Once OptiX kernels are cached in `%LOCALAPPDATA%\NVIDIA\OptixCache`, full `1080×1920` ray-traced frames render in seconds with **100% physical upside-down reflections of bridges, houseboats, trains, palms, sun discs, and moonlight** AND **100% hardware normal-map relief**!
2. **Use V8.1 Optical Deep-Water Physics + Dual-Angle Crossing Wavelet Interference — Never Flat Planes or Periodic Sine Stripes**:
   - **Center `OceanModifier` Geometry**: Blender's `OCEAN` modifier (`geometry_mode = "GENERATE"`) tiles `[0..repeat_x, 0..repeat_y]` in the `+X, +Y` quadrant. Always offset `w_obj.location` by `(-0.5 * (repeat_x - 1) * tile_world, -0.5 * (repeat_y - 1) * tile_world, 0)` and cap `repeat <= 4, resolution = 11` (~200k quads, `< 150 MB` OptiX BVH on 6GB GPUs).
   - **Near-Zero Chalky Diffuse Albedo**: Set `Base Color` to ultra-deep water absorption (`< 0.03` linear RGB, `Metallic = 0.0`, `IOR = 1.333`, `Roughness = 0.006..0.030`, `Coat Weight = 0.55`). Never use bright diffuse cyan/green `Base Color` on dielectric water — diffuse backscatter washes out wave troughs into milky paint!
   - **Dual-Angle Crossing Wavelet Interference in World Meters (`ShaderNodeNewGeometry.Position`)**: Never use periodic `ShaderNodeTexWave(BANDS)` (creates infinite parallel corduroy stripes) or sub-millimeter `Scale > 50` noise (wiped out into smooth glass by OptiX Denoiser). Blend two crossing anisotropic `ShaderNodeTexNoise` wave trains (`+16°` at `Scale=(0.17, 0.76, 0.18)` + `-19°` at `Scale=(0.24, 1.04, 0.22)`) plus fine `+4°` capillary shimmer (`Scale=(0.72, 2.65, 0.45)`) into `ShaderNodeBump(Strength=0.26..0.36, Distance=0.14)` so finite lenticular wavelets fork, merge, and slice upside-down reflections organically like `Three.js Water.js` / Unreal Water.
   - **Automatic Contact Wake & Shoreline Foam**: Wire `1.0 - ShaderNodeAmbientOcclusion(only_local=False, Distance=1.15)` × wave chop into a tight `ColorRamp` to ring concrete bridge piers, boat hulls, boulders, and riverbanks with subtle white water-edge foam.
   - **Collinear Grazing `SUN` Glint Light**: For sunset/sunrise/moonlit rivers, aim an infinite-distance `SUN` light (`angle = 2.1°..2.4°`) via `(river_target - orb_pos).to_track_quat("-Z", "Y").to_euler()` directly from the visible Sun/Moon orb toward the camera so hundreds of wave crests sparkle from horizon to foreground.
   - **Deduplicate Flyweight `.blend` Collection Loads**: Always check `if col_name in bpy.data.collections: return bpy.data.collections[col_name]` before `bpy.data.libraries.load(..., link=False)` so instancing 20+ `.glb` houses/vehicles never duplicates 2K textures in RAM/VRAM.

---

## 4. Vivid Sunlit Lookdev & Atmospheric Depth (Zero Grey Smog Skies!)
1. **Daylight Exterior Lookdev**:
   - Never underexpose (`exposure < -0.15`) or desaturate (`saturation < 1.0`) daytime sky HDRIs — underexposed `AgX` turns white cumulus clouds and blue sky into muddy grey smog!
   - Use **vivid azure-blue sunlit sky settings**: `exposure = +0.06..+0.12`, HDRI `strength = 1.25..1.40`, `saturation = 1.16..1.24`, crisp warm directional Sun (`energy = 4.4..5.0`, color `(1.0, 0.96, 0.88)`, `angle = 1.5°..2.2°` aligned with HDRI sun azimuth so shadows never double!).
   - Push daytime aerial perspective mist out to `mist_start = 85..110m`, `mist_depth = 260m`, `mist_strength = 0.20..0.26` tinted to soft sky-azure `(0.62, 0.80, 0.96)` so foreground locomotives, green *khet*, and bridges stay ultra-crisp while far horizons blend smoothly without harsh geometry cutoffs.
2. **Sunset & Night River Lookdev**:
   - **Golden Sunset (*Godavari*)**: Place a low-elevation glowing solar disc / aligned Sun (`elevation = 7°..11°`) facing toward the camera across the FFT `OCEAN` water so real golden specular sun-glints dance down the river ripples, framed by multi-span arches, misty distant hills, and foreground river reeds.
   - **Moonlit Night (*Farakka*)**: Align a crisp full moon emissive sphere + cool silver Rim/Moon Sun (`elevation = 14°..18°`) directly down the river axis toward the camera so a shimmering silver moon-path reflects across the dark FFT water waves alongside warm amber/cyan pier lights.

---

## 5. Dream-Loop 1:1 Visual Critique & Composition Checklist (Before Any Full Render!)
Always run `cli.py qa` and stitch a high-resolution **1:1 side-by-side comparison grid** (`ORIGINAL` vs `OUR V7 3D`) and inspect every tile at `MediaResolution=high`:
- [ ] **Focal Framing & Scale**: Can you see the **multi-span sweep** of bridges (4–8 piers/arches receding in perspective, not 1 giant concrete pier blocking 50% of the screen) and **6–22 coaches** on scenic corridor shots?
- [ ] **Foreground -> Midground -> Background Depth**: Foreground shoreline rocks/reeds/tea bushes -> Midground hero train/bridge/boat -> Background forested hills + distant atmospheric haze + volumetric clouds (zero hard horizon seam!).
- [ ] **True Reflections & Micro-Relief**: Are upside-down houseboat/bridge/palm/moon reflections visibly sliced by horizontal water ripples? Do concrete piers, granite boulders, khet furrows, and locomotive bogies show crisp normal-map & crevice detail?
- [ ] **Zero Text/HUD Collisions**: Station boards, projected 3D→2D pins, top journey HUD, and subtitles never overlap.

---

## 6. V9 Universal Any-Topic Engine & Cloud GPU Deployment (`T4_TURBO` / `L4_TURBO`)
`studio-3d-engine` is **100% topic-agnostic** — use the exact same AAA cinema quality for **Airplanes, International Airports, Space Rockets, Ships & Ports, Expressways, Megastructures, Cities, or Railways** in `9:16` or `16:9`:
1. **8,529 Offline-Searchable CC0 `.glb` Models (`universal_catalog.py`)**: Run `py cli.py search-assets --query "<topic>"` or `--presets` (`airliner`, `superjumbo`, `widebody`, `atc_tower`, `airport_terminal`, `jet_bridge`, `hangar`, `fuel_truck`, `cargo_ship`, `cruise_ship`, `aircraft_carrier`, `heavy_rocket`, `skyscraper_glass`, `concrete_dam`, `cricket_stadium`, etc.). `cli.py prep-assets --blueprint <bp>` auto-downloads and caches all `.glb` models + ESRI/SRTM GIS tiles before workers launch.
2. **6 Ready-to-Use Universal Cinema Scenes (`universal_scenes.py`)**: `universal_airport_runway`, `universal_aerial_flight`, `universal_water_crossing`, `universal_hero_showcase`, `universal_world_gis_map` (any `(lat, lon)` bbox on Earth with 3D flight arcs!), and `universal_studio_outro`, paired with `"hudProfile": "universal_doc"` (supports `plane`/`ship`/`rocket`/`train` vector icons & both `9:16` and `16:9`).
3. **Colab T4 / L4 & Docker GPU Deployment (`cloud/`)**:
   - Use `STUDIO3D_RENDER_ENGINE=T4_TURBO` on Colab T4 (`15 GB`, auto-enables `STATIC_OCEAN=1`, GPU OIDN fallback when `/usr/share/nvidia/nvoptix.bin` is absent, `use_fast_gi=True`, 2 workers) or `L4_TURBO` on Colab L4 / RTX 4090.
   - Package for cloud deployment in 1 command: `py cloud/package_cloud_bundle.py --project "<project_dir>"` -> upload to Google Drive for `cloud/Google_Colab_Free_T4_GPU.ipynb`, or deploy via `cloud/Dockerfile.gpu` / `cloud/RunPod_VastAI_Docker_Setup.sh`.

---

## 7. Zero-Repetition Custom Per-Video Plugins, Anti-Toy Stages & Fast `7s` App-Demo CTA
1. **ZERO Reused Scenes Across Channel Videos (YPP Anti-Reuse Lock)**:
   - Audit existing `./motion_studio/*/blueprint.json` BEFORE authoring a new video — **NEVER repeat the same built-in `scene_type`s** across consecutive videos on the same channel!
   - **Auto-Loaded Project-Local Plugins (`<project>/scenes/*_scenes.py`):** `blender_worker.py` automatically discovers and imports any `*_scenes.py` inside `<project>/scenes/` (and `<project>/scripts/`) on both Windows and Colab L4/T4 GPUs. Drop clean `@SceneRegistry.register("<unique_scene_id>")` classes per video so every story has **100% original camera blocking, terrain, and lighting**.
2. **HARD BAN on Bare Toy Flat Slabs (`tarmac` / `dark_studio` with low-poly figures)**:
   - Never drop low-poly Mint humans or outdoor trains onto bare empty `tarmac`/`dark_studio` planes! Use the upgraded AAA cinema stages in `universal_hero_showcase` (`"railway_corridor"`, `"mountain_valley"`, `"control_room"`, `"countryside"`, `"ocean"`), real posed MPFB2 prefabs (`indian_loco_pilot_seated`, `indian_alp_seated`, `indian_chaiwala_posed`), or a custom `<project>/scenes/*_scenes.py` world.
3. **Top 5 Rotating Raw Editable Motion CTAs (`outro.ctaStyle` — ZERO Consecutive Repeats!)**:
   - Raw editable catalog: `/workspace/_shared_assets/cta_templates/top5_cta_catalog.json` (and `cli.py next-cta --workspace <ws> --project <slug> --record`).
   - Rotate cleanly across all 5 compact (`6.0–7.2s`) CTA styles so NO two consecutive videos use the same CTA: **`app_demo_3step`** (3-step phone demo), **`before_after_split`** (Rs.1L laptop vs Phone Rs.99 reveal), **`speed_timer_challenge`** (60s -> 00s stopwatch + 3 milestones), **`price_shock_receipt`** (slashed prices -> Rs.33/Short seal), and **`poll_duel_showcase`** (interactive VS comment poll + 3-frame strip). Always **edit the raw CTA fields** (`demoPrompt`, `pollLeft`/`pollRight`, `cta`, Hindi VO, subtitles) to match THAT video's topic — never reuse pre-baked static CTA videos!
