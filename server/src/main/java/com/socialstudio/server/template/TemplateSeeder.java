package com.socialstudio.server.template;

import com.socialstudio.server.domain.ProductionTemplate;
import com.socialstudio.server.repository.ProductionTemplateRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Idempotently seeds and upgrades versioned built-in Production Templates for BOTH
 * Motion Studio (MOTION) and Google Flow Studio (FLOW).
 * Never overwrites Admin-customized (`customized = true`) or user-created templates.
 */
@Component
@Order(20)
public class TemplateSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(TemplateSeeder.class);
    private static final int CURRENT_BUILT_IN_VERSION = 5;

    private final ProductionTemplateRepository repository;

    public TemplateSeeder(ProductionTemplateRepository repository) {
        this.repository = repository;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        seedAll();
    }

    @Transactional
    public void seedAll() {
        List<ProductionTemplate> defs = new ArrayList<>();
        defs.addAll(buildMotionTemplates());
        defs.addAll(buildFlowTemplates());

        int inserted = 0;
        int upgraded = 0;
        for (ProductionTemplate spec : defs) {
            Optional<ProductionTemplate> existingOpt = repository.findBySlug(spec.getSlug());
            if (existingOpt.isEmpty()) {
                repository.save(spec);
                inserted++;
            } else {
                ProductionTemplate ex = existingOpt.get();
                if (ex.isBuiltIn() && !ex.isCustomized() && ex.getVersion() < spec.getVersion()) {
                    ex.setStudioScope(spec.getStudioScope());
                    ex.setCategory(spec.getCategory());
                    ex.setCategoryLabel(spec.getCategoryLabel());
                    ex.setTitle(spec.getTitle());
                    ex.setSubtitle(spec.getSubtitle());
                    ex.setIconName(spec.getIconName());
                    ex.setPreviewImageUrl(spec.getPreviewImageUrl());
                    ex.setAspectRatio(spec.getAspectRatio());
                    ex.setTargetRoute(spec.getTargetRoute());
                    ex.setCreditTier(spec.getCreditTier());
                    ex.setCreditBadge(spec.getCreditBadge());
                    ex.setEstimatedTimeLabel(spec.getEstimatedTimeLabel());
                    ex.setBadgesJson(spec.getBadgesJson());
                    ex.setVisualDnaJson(spec.getVisualDnaJson());
                    ex.setFieldsSchemaJson(spec.getFieldsSchemaJson());
                    ex.setQaGatesJson(spec.getQaGatesJson());
                    ex.setPromptSkeleton(spec.getPromptSkeleton());
                    ex.setSortOrder(spec.getSortOrder());
                    ex.setVersion(spec.getVersion());
                    ex.setUpdatedAt(Instant.now());
                    repository.save(ex);
                    upgraded++;
                }
            }
        }
        if (inserted > 0 || upgraded > 0) {
            log.info("[templates] Seeded {} new & upgraded {} built-in Production Templates (v{})",
                    inserted, upgraded, CURRENT_BUILT_IN_VERSION);
        }
    }

    private List<ProductionTemplate> buildMotionTemplates() {
        List<ProductionTemplate> list = new ArrayList<>();

        list.add(tpl(
                "motion-viral-short", "MOTION", "CREATE", "Create",
                "Viral 9:16 Explainer Short",
                "High-retention 40–55s Remotion 4 / HyperFrames Short with multi-layer parallax, >=28px mobile typography & 3-Act BGM.",
                "Smartphone", "9:16", "ANALYZE", "FREE_0_CR", "0 cr (Script First)", "Fast (~25s script / 2–4m render)", 10,
                "[\"9:16 Standalone\",\"Parallax Depth\",\">=28px Mobile Text\",\"WatchSpeed 90+\"]",
                """
                {
                  "ProjectIsolation": "Standalone ./motion_studio/<YYYY-MM>_<short_slug>/ with studio_scope=MOTION, video_kind=SHORT, aspect_ratio=9:16, linked_long_project=null",
                  "VisualDepth": "Multi-layer background + midground + foreground parallax — NEVER flat sliding static photos",
                  "TypographyFloor": "Body >= 28px, Callouts >= 36px, Hero >= 54px on 1080x1920; strict safe zone x=64..940, y=190..1540; zero overlapping pills",
                  "RenderSpeedLock": "ZERO heavy CSS backdrop-filter or large blur filters; prefer Remotion 4 (offloads automatically to Colab L4 if online) + studio-edit V6 neutral_clean true color",
                  "AudioMix": "1.0x natural Hindi/Hinglish dry VO + 3-Act BGM + real CC0 SFX_FOLEY_V2 (-14.6 LUFS, 0 clipping)"
                }
                """,
                """
                [
                  {"key":"topic","label":"Video Topic / Idea","type":"textarea","placeholder":"e.g. Why Indian Railways coaches have a yellow X mark on the last bogie...","required":true,"defaultValue":""},
                  {"key":"visualStyle","label":"Visual Direction","type":"select","options":["Luminous Editorial (Bright Apple/Vox)","Clean Simple Cartoon + Diagrams","Dark Tech Telemetry HUD","High-Contrast News Explainer"],"required":false,"defaultValue":"Luminous Editorial (Bright Apple/Vox)"},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Script First (0 Credits — Review Hook & Beats)","Direct Render (Full Video Build)"],"required":false,"defaultValue":"Script First (0 Credits — Review Hook & Beats)"}
                ]
                """,
                """
                [
                  "Instant 0:00-0:03 pattern-interrupt hook + 5-Line Viral Retention Scoreboard",
                  "studio-edit validate watch_speed >= 90/100 (155-175 WPM, avg cut 2.8-4.8s)",
                  "Visually verify qa/qa_master_12frames.jpg (zero clipped text, zero icon overlap)",
                  "Final 1080x1920 30fps master exported cleanly to output/ with 0 decode errors"
                ]
                """,
                """
                Build a high-retention **Standalone 9:16 Viral Explainer Short** (40–55s, 1080x1920, 30fps) in Motion Studio.
                - Topic: {{topic}}
                - Visual Direction: {{visualStyle}}
                - Execution Mode: {{stageMode}}
                - If Execution Mode is Script First: ONLY write 3 scroll-stopping 0:00 hooks, the full Pure Devanagari/Hinglish word-timed script (95–130 words), scene-by-scene visual beat table, 5-Line Viral Retention Scoreboard, and YPP-safe Shorts metadata (#shorts, <= 5 hashtags) — DO NOT render audio/video yet (0 credits) and wait for my approval.
                - If Execution Mode is Direct Render: organize assets cleanly into separated raw/{remotion_app,images,icons,emojis,overlays,audio/{voice,bgm,sfx}}, assemble via studio-edit V6, inspect qa/qa_master_12frames.jpg, and export to output/.
                """
        ));

        list.add(tpl(
                "motion-remotion-long", "MOTION", "CREATE", "Create",
                "16:9 Remotion Long Explainer",
                "8–15 min widescreen YouTube documentary/explainer in Remotion 4 with chapters from 00:00 & 16:9 Thumbnail plan.",
                "Monitor", "16:9", "ANALYZE", "FREE_0_CR", "0 cr (Script First)", "30s blueprint / L4 GPU ready", 20,
                "[\"16:9 Long\",\"Remotion 4\",\"Chapters 00:00\",\"YPP Green $\"]",
                """
                {
                  "ProjectIsolation": "./motion_studio/<YYYY-MM>_<video_slug>/ with studio_scope=MOTION, video_kind=LONG, aspect_ratio=16:9, engine=REMOTION, linked_long_project=null",
                  "WidescreenComposition": "1920x1080 broadcast layout, editorial charts/diagrams/maps, crisp >= 32px headings, multi-layer depth",
                  "RetentionArchitecture": "0:00-0:20 instant curiosity hook + escalating chapters with visual pattern interrupts every 6-10s",
                  "Packaging": "YPP-safe Long-Form metadata (0 #shorts tags, chapters starting 00:00) + 16:9 high-CTR Thumbnail in thumbnails/"
                }
                """,
                """
                [
                  {"key":"topic","label":"Long Video Topic / Chapter","type":"textarea","placeholder":"e.g. Complete Class 10 Trigonometry Masterclass with Real-World Engineering Proofs","required":true,"defaultValue":""},
                  {"key":"durationMin","label":"Target Runtime","type":"select","options":["8–10 minutes","10–12 minutes (Recommended)","12–15 minutes"],"required":false,"defaultValue":"10–12 minutes (Recommended)"},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Script & Blueprint First (0 Credits)","Direct Full Build & Render"],"required":false,"defaultValue":"Script & Blueprint First (0 Credits)"}
                ]
                """,
                """
                [
                  "3 viral hook options + Scene 01..N visual breakdown with timestamps",
                  "Zero #shorts tags on 16:9 long video; chapters strictly starting at 00:00",
                  "Separated raw/ folder structure + studio-edit V6 validate + qa/qa_master_12frames.jpg"
                ]
                """,
                """
                Create a high-retention **16:9 Remotion 4 Long Video** ({{durationMin}}, 1920x1080, 30fps) in Motion Studio.
                - Topic: {{topic}}
                - Execution Mode: {{stageMode}}
                - Plan rich editorial Remotion 4 scenes (raw/remotion_app/) + separated raw/{b_roll,images,icons,emojis,overlays,audio/{voice,bgm,sfx}}, 3-Act BGM, real SFX_FOLEY_V2, and a 16:9 YouTube Thumbnail.
                - If Script & Blueprint First: stop after delivering script + visual blueprint + YPP metadata (0 credits) for my approval before Stage 2.
                """
        ));

        list.add(tpl(
                "motion-pure-3d-explainer", "MOTION", "CREATE", "Create",
                "Pure-3D Cinema Explainer (Any Topic • Colab GPU)",
                "V9 Logic-Lab AAA Blender 4.5 Cycles 3D + 8,529 CC0 .glb models (planes, airports, trains, ships, rockets, GIS maps) + Colab T4/L4 GPU Turbo (0 Veo cr).",
                "Layers", "9:16 / 16:9", "ANALYZE", "FREE_0_CR", "0 Veo cr • V9 3D", "3–6m on Colab T4/L4 GPU", 30,
                "[\"V9 Any-Topic 3D\",\"8,529 CC0 .glb\",\"Colab T4/L4 Turbo\",\"0 Veo Credits\"]",
                """
                {
                  "HardBanOn2DImages": "ABSOLUTE HARD BAN on Nano Banana 3, image-generator 2D stills, flow-browser, or flat Remotion slideshows! 100% real 3D Blender 4.5 geometry rendered on Colab GPU ONLY.",
                  "EngineV9": "Centralized studio-3d-engine V9 (/workspace/studio-3d-engine/cli.py): search 8,529 offline CC0 19k-tri PBR .glb models (`cli.py search-assets` + `prep-assets`) + verified 225k-poly WAP-7 locomotive/LHB coaches + 62 built-in cinema scenes (`universal_airport_runway`, `universal_aerial_flight`, `universal_water_crossing`, `universal_hero_showcase`, `universal_world_gis_map`, `universal_studio_outro`, plus `vivek_*`, `alp_*`, `himsagar_*` railway cinema scenes) + `hudProfile: universal_doc`",
                  "PhotorealismLock": "Read /workspace/_shared_skills/blender-cinema-photorealism/SKILL.md + procedural-3d-explainer/SKILL.md + /workspace/studio-3d-engine/templates/blueprint_airport_aviation_example.json: NEVER box-model vehicles/planes/ships/trains; use real CC0 .glb meshes normalized to real-world meters, V8.1 dual-crossing wavelet water + contact wake foam, vivid AgX sunlit sky HDRIs (zero grey smog), and 2K OpenGL normal maps",
                  "ColabTurboOffload": "ALWAYS offload heavy 3D QA & full renders to Google Colab Ultra GPU via `studio-gpu submit --type STUDIO_3D --project <dir> --blueprint blueprint.json --mode qa --render-engine AUTO` (visual QA first!) then `--mode render --render-engine AUTO` (auto-runs T4_TURBO 2-worker or L4_TURBO 3-worker + STATIC_OCEAN=1 = 4x-6x faster than local!)",
                  "AudioAndOutput": "1.0x ElevenLabs Pure Devanagari Hindi VO + studio-pause-cut + SFX_FOLEY_V2 + set outputDir='output' in blueprint.json so final MP4 lands cleanly inside ./motion_studio/<slug>/output/ for instant Google Drive upload"
                }
                """,
                """
                [
                  {"key":"topic","label":"3D Explainer Topic (Any Subject)","type":"textarea","placeholder":"e.g. How an Airbus A380 takes off at Delhi IGI Airport, Vivek Express 4,200km route, Howrah Bridge, Starship Rocket...","required":true,"defaultValue":""},
                  {"key":"aspectRatio","label":"Format","type":"select","options":["9:16 Vertical Short","16:9 Widescreen Long Video"],"required":false,"defaultValue":"9:16 Vertical Short"},
                  {"key":"sceneType","label":"Primary 3D World / Domain","type":"select","options":["Airplanes & International Airports","Railways, Bridges & Trains","World GIS Satellite 3D Route Map","Ships, Ports & Ocean Crossings","Space Rockets & Megastructures","Engineering Cutaway & Physics"],"required":false,"defaultValue":"Airplanes & International Airports"},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Script & 3D Blueprint First (0 Credits)","Build Blueprint & Run Fast Colab GPU QA Grid Now"],"required":false,"defaultValue":"Script & 3D Blueprint First (0 Credits)"}
                ]
                """,
                """
                [
                  "ZERO Nano Banana 3 / ZERO 2D AI stills / ZERO flow-browser — 100% real Blender 4.5 studio-3d-engine V9 3D renders",
                  "100% real CC0 .glb 3D meshes from 8,529-model catalog or verified WAP-7/LHB CAD (ZERO primitive box vehicles, ZERO Veo credits, ZERO AI morphing)",
                  "V8.1 dual-crossing wavelet water + AgX sunlit lookdev + readable >= 28px universal_doc HUD",
                  "Fast Colab T4_TURBO / L4_TURBO GPU QA contact sheet inspected BEFORE full render"
                ]
                """,
                """
                Design a **V9 Universal AAA Pure-3D Cinema Photorealism Video** using `/workspace/studio-3d-engine` + Google Colab Ultra GPU Turbo (`T4_TURBO`/`L4_TURBO` — **HARD BAN on Nano Banana 3 / 2D images / flow-browser**, ZERO Veo credits, ZERO AI morphing, 4x–6x faster than local!).
                - Topic: {{topic}}
                - Format: {{aspectRatio}}
                - 3D Domain: {{sceneType}}
                - Start Mode: {{stageMode}}
                - Workflow: Read `/workspace/_shared_skills/blender-cinema-photorealism/SKILL.md`, `/workspace/_shared_skills/procedural-3d-explainer/SKILL.md`, and `/workspace/studio-3d-engine/templates/blueprint_airport_aviation_example.json`. Search matching real CC0 `.glb` models via `python3 /workspace/studio-3d-engine/cli.py search-assets --query "..."` (or `--presets`), compose `blueprint.json` using V9 universal/railway scenes (`universal_airport_runway`, `universal_aerial_flight`, `universal_water_crossing`, `universal_hero_showcase`, `universal_world_gis_map`, `universal_studio_outro`, or `vivek_*`/`alp_*`/`himsagar_*`) with `"outputDir": "output"` and `"hudProfile": "universal_doc"`, check `studio-gpu status` and submit `--mode qa` FIRST (`studio-gpu submit --type STUDIO_3D --project ./motion_studio/<slug> --blueprint blueprint.json --mode qa --render-engine AUTO`), inspect the real 3D cinema QA grid via `read_file`, then render final MP4 via `--mode render --render-engine AUTO` into `./motion_studio/<slug>/output/`.
                """
        ));

        list.add(tpl(
                "motion-linked-shorts", "MOTION", "CREATE", "Create",
                "Linked 9:16 Shorts Funnel (3x)",
                "3 curated vertical teaser Shorts inside ./motion_studio/<active_slug>/shorts/ driving viewers to your 16:9 Long Video.",
                "Link2", "9:16", "ANALYZE", "FREE_0_CR", "0 cr (Scripts First)", "Fast • Linked Funnel", 40,
                "[\"Linked to Long\",\"Related Video CTA\",\"Unified Palette\",\"YPP Safe\"]",
                """
                {
                  "LinkedFolderLock": "Store strictly inside ./motion_studio/{{activeStorySlug}}/shorts/short_01..short_0N/ with video_kind=SHORT, aspect_ratio=9:16, linked_long_project={{activeStorySlug}}",
                  "PaletteUnity": "Match exact typography, color theme, and brand motion language of parent 16:9 video",
                  "FunnelCTA": "Natural closing Related Video CTA pointing directly back to parent 16:9 long video"
                }
                """,
                """
                [
                  {"key":"shortCount","label":"Number of Linked Shorts","type":"select","options":["2","3","4"],"required":false,"defaultValue":"3"},
                  {"key":"focusAngles","label":"Specific Moments / Hooks to Pull (Optional)","type":"textarea","placeholder":"e.g. Salary shock hook, toughest exam myth, 60-day shortcut...","required":false,"defaultValue":""},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Scripts First (0 Credits — Review All Hooks)","Render Approved Linked Shorts"],"required":false,"defaultValue":"Scripts First (0 Credits — Review All Hooks)"}
                ]
                """,
                """
                [
                  "Strictly linked inside parent ./motion_studio/<slug>/shorts/ (NEVER disconnected top-level folder)",
                  "Each Short is 38-55s with distinct 0:00 hook + binary comment challenge + Related Video CTA",
                  "9:16 safe zone x=64..940, y=190..1540 verified on qa/ sheets"
                ]
                """,
                """
                Create {{shortCount}} **Linked 9:16 Viral Shorts** tied to our active 16:9 Motion Studio long video ({{activeStorySlug}}).
                - Specific Focus / Moments: {{focusAngles}}
                - Start Mode: {{stageMode}}
                - Save combined script at ./motion_studio/{{activeStorySlug}}/shorts/shorts_{{shortCount}}_scripts.md and update production_manifest.json linked_shorts[].
                """
        ));

        list.add(tpl(
                "motion-beat-url", "MOTION", "ANALYZE", "Analyze (0 cr)",
                "Beat Any Viral Reel / Short URL",
                "Reverse-engineer any IG Reel or YouTube Short URL (0–3s hook, cut speed, visuals) & write a 100% original better script.",
                "Globe", "9:16", "ANALYZE", "FREE_0_CR", "0 cr • Free Analysis", "Instant (~20s)", 50,
                "[\"0 Credits\",\"URL Breakdown\",\"Original Script\",\"Retention Upgrade\"]",
                """
                {
                  "ZeroCreditLock": "STRICTLY ROUTE: ANALYZE — DO NOT generate audio, images, or video (0 credits)",
                  "ForensicBreakdown": "Deconstruct 0-3s hook trigger, WPM pacing, visual proof switches, curiosity loop & CTA weakness",
                  "OriginalityLock": "Write a 100% original superior Hindi/Hinglish script tailored to {{channelName}} — never copy verbatim"
                }
                """,
                """
                [
                  {"key":"referenceUrl","label":"Instagram Reel / YouTube Short URL","type":"text","placeholder":"https://www.instagram.com/reel/... or https://youtube.com/shorts/...","required":true,"defaultValue":""},
                  {"key":"channelAngle","label":"Your Twist / Channel Angle (Optional)","type":"textarea","placeholder":"e.g. Make it sharper for Indian students with a real data visual","required":false,"defaultValue":""}
                ]
                """,
                """
                [
                  "0 credits spent (script & forensic teardown ONLY)",
                  "3 stronger 0:00 hook alternatives + full word-timed script + visual beat cues",
                  "5-Line Viral Retention Scoreboard included"
                ]
                """,
                """
                Analyze this viral reference video URL and build a **100% original, higher-retention Hindi/Hinglish script** for {{channelName}} (DO NOT render video yet — 0 credits):
                - Reference URL: {{referenceUrl}}
                - Desired Angle / Improvement: {{channelAngle}}
                """
        ));

        list.add(tpl(
                "motion-viral-hooks", "MOTION", "ANALYZE", "Analyze (0 cr)",
                "5 Viral Topic Ideas & 0:00 Hooks (vidIQ)",
                "Generate 5 outlier-backed video ideas + 3 scroll-stopping opening hooks per topic using vidIQ channel insights.",
                "TrendingUp", "9:16 / 16:9", "ANALYZE", "FREE_0_CR", "0 cr • Strategy", "Instant (~20s)", 60,
                "[\"0 Credits\",\"vidIQ Data\",\"15 Hook Options\",\"High CTR Titles\"]",
                """
                {
                  "ZeroCreditLock": "STRICTLY ROUTE: ANALYZE — brainstorming & hooks only (0 Studio/TTS credits)",
                  "VidiqDiscipline": "Use 0-credit vidiq_* discovery tools first; targeted outlier/keyword call only if needed"
                }
                """,
                """
                [
                  {"key":"nicheOrChapter","label":"Niche, Topic Area, or Exam/Chapter","type":"text","placeholder":"e.g. Indian Railways mysteries, Class 10 Maths Ch 8, SSC CGL salary","required":true,"defaultValue":""},
                  {"key":"formatGoal","label":"Target Format","type":"select","options":["9:16 YouTube Shorts & Reels","16:9 YouTube Long Videos","Both Long + Linked Shorts"],"required":false,"defaultValue":"9:16 YouTube Shorts & Reels"}
                ]
                """,
                """
                [
                  "5 high-curiosity topics ranked by viral potential + audience gap",
                  "3 concrete 0:00-0:03 hook lines + visual proof idea for every topic"
                ]
                """,
                """
                Brainstorm **5 viral, high-retention video topics** and **3 scroll-stopping 0:00 opening hooks** for each topic for {{channelName}} (0 credits, do not render yet):
                - Focus Area: {{nicheOrChapter}}
                - Format: {{formatGoal}}
                """
        ));

        list.add(tpl(
                "motion-visual-upgrade", "MOTION", "EDIT", "Edit (0 TTS cr)",
                "Upgrade Visuals (Reuse Saved Voice)",
                "Sharper animations, parallax depth & bigger mobile fonts (>=28px) while reusing exact existing voiceover (0 TTS credits).",
                "Wand2", "9:16 / 16:9", "VIDEO", "FREE_0_CR", "0 TTS cr • Reuse VO", "Fast re-render (~1–3m)", 70,
                "[\"0 TTS Credits\",\"Bigger Fonts\",\"True Parallax\",\"QA Diff Check\"]",
                """
                {
                  "ZeroVoiceSpend": "MANDATORY: Reuse existing saved voiceover audio verbatim — ZERO ElevenLabs API calls!",
                  "VisualUpgrades": "Fix flat static backgrounds with true multi-layer parallax, enlarge readable phone text >= 28px, polish motion curves & timing",
                  "PreviewFirst": "Render & visually inspect key broken frames + qa/qa_master_12frames.jpg before final export"
                }
                """,
                """
                [
                  {"key":"whatToFix","label":"What Needs Upgrading / Fixing?","type":"textarea","placeholder":"e.g. Make HUD text bigger for mobile, add runway/ground parallax, fix takeoff timing at 64s...","required":true,"defaultValue":""}
                ]
                """,
                """
                [
                  "0 ElevenLabs TTS credits spent (exact saved voiceover reused)",
                  "qa/qa_master_12frames.jpg visually verified with zero clipped text or static frames",
                  "Loudness -16 to -14 LUFS, 0 decode errors"
                ]
                """,
                """
                Upgrade the visuals of our latest Motion Studio video while **reusing the exact same saved voiceover (0 ElevenLabs TTS credits!)**:
                - Specific Visual Fixes & Upgrades: {{whatToFix}}
                - Fix at the root (parallax depth, animation easing, readable >=28px mobile typography, clean safe zones), preview broken frames first, then render the polished master via studio-edit V6 and inspect qa/qa_master_12frames.jpg.
                """
        ));

        list.add(tpl(
                "motion-simple-cartoon", "MOTION", "EDIT", "Edit (0 TTS cr)",
                "Clean Simple Cartoon Explainer Edit",
                "Uncluttered simple editing: friendly cartoon character explanation, clear diagrams/icons, zero text/icon wrapping overlap.",
                "Sparkles", "9:16", "VIDEO", "TTS_ONLY", "Minimal • High Clarity", "Fast & clean (~2m)", 80,
                "[\"Simple Clean Edit\",\"Cartoon + Diagrams\",\"Zero Clutter\",\"No Text Overlap\"]",
                """
                {
                  "SimplicityLock": "Simple, super clean editing — ZERO unnecessary visual clutter, ZERO crowded corner badges, ZERO overlapping text/icon wrapping",
                  "VisualStyle": "Use expressive cartoon character explaining clearly alongside clean diagrams, crisp downloaded editorial icons/illustrations & minimal high-impact clips",
                  "ReuseIfExisting": "If upgrading an existing video, reuse its saved voiceover (0 TTS credits) and track cleanly"
                }
                """,
                """
                [
                  {"key":"topicOrFix","label":"Topic (for New Video) or Current Video to Simplify","type":"textarea","placeholder":"e.g. Simplify current video with clean cartoon teacher explaining step-by-step with clear diagram","required":true,"defaultValue":""},
                  {"key":"diagramFocus","label":"Key Diagram / Visual Proof to Highlight","type":"text","placeholder":"e.g. Circle formula comparison, salary breakup bar, step-by-step shortcut","required":false,"defaultValue":""}
                ]
                """,
                """
                [
                  "Zero text wrapping bugs or icon overlap on 1080x1920 mobile frames",
                  "Clean cartoon character + crisp step-by-step diagram with minimal clutter",
                  "qa/qa_master_12frames.jpg inspected for clean margins and readability"
                ]
                """,
                """
                Create / re-edit this video using our **Clean Simple Cartoon Explainer** style (zero clutter, maximum clarity):
                - Topic / Edit Request: {{topicOrFix}}
                - Diagram / Visual Focus: {{diagramFocus}}
                - Keep editing clean & uncluttered: expressively use cartoon character + clear diagrams/downloaded images/icons, prevent any text wrapping or icon overlap, use minimal focused clips, and verify qa/qa_master_12frames.jpg.
                """
        ));

        list.add(tpl(
                "motion-yt-thumbnail", "MOTION", "PACKAGING", "Packaging (0 cr)",
                "High-CTR 16:9 YouTube Thumbnail",
                "Crisp 1920x1080 (<= 1.8 MB) YouTube hero thumbnail with mobile feed legibility QA & bottom-right timestamp safe zone.",
                "ImagePlus", "16:9", "VIDEO", "FREE_0_CR", "0 cr • High CTR", "Fast (~30s)", 90,
                "[\"1920x1080 JPG\",\"Mobile Legible\",\"A/B Ready\",\"0 Video Credits\"]",
                """
                {
                  "OutputLock": "Save crisp 1920x1080 JPG (<= 1.8 MB) inside ./motion_studio/{{activeStorySlug}}/thumbnails/ and update production_manifest.json custom_thumbnail + thumbnails[]",
                  "CtrComposition": "Bold hero visual curiosity gap, high warm-vs-cool contrast, bottom-right clear of YouTube duration badge",
                  "LegibilityQA": "Save desktop+mobile feed thumbnail grid in qa/qa_thumbnail_preview.jpg"
                }
                """,
                """
                [
                  {"key":"headlineText","label":"Thumbnail Hook Text (3–5 Words, Optional)","type":"text","placeholder":"e.g. 99% FAIL THIS! or SECRET TRICK","required":false,"defaultValue":""},
                  {"key":"variantCount","label":"How Many Options?","type":"select","options":["1 Hero Thumbnail","2 A/B Click-Test Variants"],"required":false,"defaultValue":"1 Hero Thumbnail"}
                ]
                """,
                """
                [
                  "1920x1080 JPG <= 1.8 MB with zero text in bottom-right timestamp corner",
                  "qa/qa_thumbnail_preview.jpg verified + production_manifest.json updated for live Front Preview"
                ]
                """,
                """
                Generate a **High-CTR 16:9 YouTube Thumbnail** for our active Motion Studio video ({{activeStorySlug}}):
                - Thumbnail Headline Text (max 3–5 words, top/left safe zone): {{headlineText}}
                - Variant Count: {{variantCount}}
                - Export 1920x1080 JPG (<= 1.8 MB) to thumbnails/, generate qa/qa_thumbnail_preview.jpg, and update production_manifest.json so the live Front Preview updates immediately.
                """
        ));

        return list;
    }

    private List<ProductionTemplate> buildFlowTemplates() {
        List<ProductionTemplate> list = new ArrayList<>();

        list.add(tpl(
                "flow-2d-vox-documentary", "FLOW", "CREATE", "Create",
                "16:9 2D Original Color + Vox Documentary",
                "Proven 2D cel-shaded Indian animation (NO 3D, NO sepia) + 100% Option A Vox kinetic overlays + [VOX_CUTIN] HyperFrames + muted Flow / ElevenLabs VO.",
                "Monitor", "16:9", "ANALYZE", "FREE_0_CR", "0 cr (Script First)", "10–12 min • 2D + Vox", 8,
                "[\"16:9 2D Original Color\",\"Option A Vox Overlays\",\"[VOX_CUTIN] 0 cr\",\"ElevenLabs VO Only\"]",
                """
                {
                  "Strict2DOriginalColor": "2D_ONLY_VIBRANT_ORIGINAL_FULL_COLOR — crisp modern 2D hand-drawn Indian feature animation with clean dark-charcoal ink linework & bright cel-shading; rich natural daylight true colors; strictly ZERO 3D CGI, ZERO Pixar plastic look, ZERO sepia/parchment wash",
                  "AudioLock": "ELEVENLABS_NARRATOR_ONLY_RAW_FLOW_MUTED — 100% ElevenLabs Pure Devanagari Hindi Narrator (1.0x), raw Flow audio muted (-an), characters act silently with natural closed lips + 470-520 frame-accurate SFX_FOLEY_V2 cues",
                  "OptionAVoxOverlays": "ZERO empty 8s [FLOW_STORY] clips! Full-frame living 2D scenes (NEVER parked left/right sidebars!) overlaid with word-synced English-only >=32-60px Option A Vox overlays (Torn-Paper Lower-Third, Pinned Fact Card + Crimson Circle, Slamming Mini Stamp, Editorial Metric Strip) + Full-Screen HyperFrames [VOX_CUTIN] scenes (4-8s, 0 Flow credits) via LEFT whip cuts",
                  "MasterContinuityV4": "Nano Banana 3 (x1, 0 cr) for Stage 2 CH00/CH01..N/LOC01..N/sXX_pYY_start; Nano Banana Pro (16:9, x1) EXCLUSIVELY for High-CTR YouTube Thumbnails; Stage 3 mandatory review stop; honor active 720p Fast / 1080p HD Flow download quality"
                }
                """,
                """
                [
                  {"key":"topic","label":"Video Topic / Exam / Reference YouTube URL","type":"textarea","placeholder":"e.g. RRB Station Master 2027 complete roadmap & selection process (or paste YouTube URL to inspect via studio-yt-inspect)...","required":true,"defaultValue":""},
                  {"key":"lengthMin","label":"Target Runtime","type":"select","options":["8–10 minutes","10–12 minutes (High-APV Sweet Spot)","12–15 minutes"],"required":false,"defaultValue":"10–12 minutes (High-APV Sweet Spot)"},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Script First (0 Credits — Review Hook & Beats)","Stage 2 FREE 2D Nano Banana 3 Sheets (Pause at Stage 3)"],"required":false,"defaultValue":"Script First (0 Credits — Review Hook & Beats)"}
                ]
                """,
                """
                [
                  "100% 2D_ONLY_VIBRANT_ORIGINAL_FULL_COLOR (ZERO 3D CGI, ZERO sepia/parchment wash, ZERO baked-in text)",
                  "100% Option A Vox kinetic overlays on every speaking [FLOW_STORY] clip + Full-Screen [VOX_CUTIN] HyperFrames + SFX_FOLEY_V2",
                  "ELEVENLABS_NARRATOR_ONLY_RAW_FLOW_MUTED + Stage 3 human review stop before ANY paid Flow video credits"
                ]
                """,
                """
                Create a **16:9 2D Original Full-Color + Option A Vox Editorial Documentary** (matching our proven last-4-video Brainora blueprint):
                - Topic / Reference URL: {{topic}}
                - Target Runtime: {{lengthMin}} (16:9, 1920x1080, 30fps)
                - Start Mode: {{stageMode}}
                - Mandatory Rules: If a YouTube URL is included, inspect it FIRST via `studio-yt-inspect "<url>"` (0 credits) and strip any third-party app promotions. Lock `2D_ONLY_VIBRANT_ORIGINAL_FULL_COLOR` (clean dark-charcoal ink + bright cel-shading, ZERO 3D, ZERO sepia), `ELEVENLABS_NARRATOR_ONLY_RAW_FLOW_MUTED` (closed-mouth silent acting + 1.0x ElevenLabs Hindi VO + `SFX_FOLEY_V2`), full-frame `[FLOW_STORY]` with 100% word-synced Option A Vox English-only overlays (`>= 32-60px`, ZERO parked sidebars) + Full-Screen `[VOX_CUTIN]` HyperFrames scenes (`0` Flow credits), `Nano Banana 3` Stage 2 sheets + `Nano Banana Pro` Thumbnails ONLY, and PAUSE cleanly before spending paid video credits.
                """
        ));

        list.add(tpl(
                "flow-16x9-story", "FLOW", "CREATE", "Create",
                "16:9 AI Cinema Story / Documentary",
                "10–14 min 3-zone viral story (Instant 0:00 Hook + Scene 01..15 x 8s beats) — script & bible first (0 credits).",
                "Monitor", "16:9", "ANALYZE", "FREE_0_CR", "0 cr (Script First)", "30s script • 4-Stage safe", 10,
                "[\"16:9 Cinema\",\"Instant 0:00 Hook\",\"4-Stage Gate\",\"Master Continuity v4\"]",
                """
                {
                  "StructureLock": "Zone 1 (0:00-0:16 Instant Frame-1 Viral Hook, NO 4s static disclaimer!) -> Zone 2 (0:16+ Scene 01..15 x 8s beats) -> Zone 3 (2-4 Linked Shorts plan)",
                  "StyleBibleLock": "Lock ONE Global Visual Style string + CH00/CH01..N + LOC01..N + unified color palette in bible.json",
                  "ZeroCreditStage1": "Write script.md + 3 viral angles FIRST with 0 video/TTS credits; wait for explicit user approval before Stage 2"
                }
                """,
                """
                [
                  {"key":"topic","label":"Story / Documentary Topic","type":"textarea","placeholder":"e.g. Kohre Ka Dakiya — A mysterious Himalayan postman suspense story...","required":true,"defaultValue":""},
                  {"key":"visualStyle","label":"Locked Visual Art Style","type":"select","options":["3D Pixar / Sunlit Indian Cinema","2D Hand-Drawn Cel Cartoon","Photorealistic Documentary Cinema","Anime Cinematic Drama"],"required":false,"defaultValue":"3D Pixar / Sunlit Indian Cinema"},
                  {"key":"lengthMin","label":"Target Length","type":"select","options":["8–10 minutes","10–14 minutes (High-APV Sweet Spot)","14–18 minutes"],"required":false,"defaultValue":"10–14 minutes (High-APV Sweet Spot)"}
                ]
                """,
                """
                [
                  "0 video & 0 TTS credits spent in Stage 1",
                  "Instant 0:00 visual hook (zero 4s disclaimer wall) + 5-Line Viral Retention Scoreboard",
                  "Full Scene-by-Scene 8s beats with explicit [NARRATOR] / [DIALOGUE] tags & YPP metadata"
                ]
                """,
                """
                Write a high-retention **{{lengthMin}} 16:9 Google Flow Cinema Script** (SCRIPT ONLY FIRST — 0 credits, DO NOT generate images or video yet!):
                - Story / Documentary Topic: {{topic}}
                - Global Visual Style Lock: {{visualStyle}}
                - Follow ./FLOW_AGENTS.md + ./VIRAL_SCRIPT_PLAYBOOK.md: include 3 Viral Angle Options, Instant 0:00–0:16 Dedicated Hook (hook_p01..hook_p02), Scene 01..15 sequential 8s parts, character cast plan (CH01..N) + recurring sets (LOC01..N), 5-Line Viral Retention Scoreboard, and YPP-safe 16:9 metadata. Stop for my approval before Stage 2.
                """
        ));

        list.add(tpl(
                "flow-standalone-short", "FLOW", "CREATE", "Create",
                "Standalone 9:16 Flow Short",
                "Independent 40–55s vertical Google Flow Short (not linked to any long video) with 9:16 safe zones & 4-Stage credit safety.",
                "Smartphone", "9:16", "ANALYZE", "FREE_0_CR", "0 cr (Script First)", "Fast • Independent 9:16", 20,
                "[\"9:16 Standalone\",\"4-Stage Safe\",\"9:16 Safe Zones\",\"0 cr Script\"]",
                """
                {
                  "StandaloneLock": "Isolated top-level ./google_flow/<YYYY-MM>_<short_slug>/ with video_kind=SHORT, aspect_ratio=9:16, linked_long_project=null",
                  "ShotGrammar": "5-Part Zero-Glitch 8s prompts (max 1 primary motion/clip, 3 timed micro-beats, single unbroken camera take)",
                  "SafeZone": "Strict 9:16 safe area (x=64..940, y=190..1540) verified via studio-qc-grid"
                }
                """,
                """
                [
                  {"key":"topic","label":"Short Video Topic / Hook","type":"textarea","placeholder":"e.g. String Around Earth Paradox — why adding 1 meter of height only needs 6.28m of rope!","required":true,"defaultValue":""},
                  {"key":"visualStyle","label":"Visual Art Style","type":"select","options":["3D Pixar / Sunlit Indian Cinema","Strict 2D Hand-Drawn Cartoon","Photorealistic Cinematic","Hybrid Flow + Remotion/Manim Diagrams"],"required":false,"defaultValue":"3D Pixar / Sunlit Indian Cinema"},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Script First (0 Credits — Review Hooks)","Stage 2 FREE Nano Banana 3 Sheets (Pause at Stage 3)"],"required":false,"defaultValue":"Script First (0 Credits — Review Hooks)"}
                ]
                """,
                """
                [
                  "Independent folder ./google_flow/<YYYY-MM>_<short_slug>/ (linked_long_project=null)",
                  "Mandatory Stage 3 human review stop before spending ANY paid Flow video credits",
                  "9:16 safe area QA + YPP Shorts metadata (#shorts, <= 5 hashtags)"
                ]
                """,
                """
                Create a **Standalone 9:16 Google Flow Viral Short** (40–55s, 1080x1920 — independent, NOT linked to any long video):
                - Topic: {{topic}}
                - Visual Style: {{visualStyle}}
                - Start Mode: {{stageMode}}
                - If Script First: deliver 3 instant 0:00 hook options, Pure Devanagari/Hinglish word-timed script (95–130 words), 8s shot breakdown, and Viral Retention Scoreboard (0 credits) — wait for approval.
                - If Stage 2 FREE Sheets: build Stage 1 files + generate FREE Nano Banana 3 9:16 sheets in ingredients/ & qa/ and PAUSE at Stage 3 before paid video credits.
                """
        ));

        list.add(tpl(
                "flow-strict-2d-short", "FLOW", "CREATE", "Create",
                "Strict 2D Hand-Drawn Cartoon Short",
                "100% flat cel-shaded 2D animation with original colors, crisp flat diagrams & zero 3D clutter — super fast & clean.",
                "Sparkles", "9:16", "ANALYZE", "FREE_0_CR", "0 cr (Script First)", "Fast • Pure 2D Cel", 30,
                "[\"Strict 2D Cel\",\"Original Colors\",\"Zero 3D Clutter\",\"Clean Diagrams\"]",
                """
                {
                  "Strict2DLock": "100% hand-drawn 2D cel-shaded animation with true original colors — ZERO 3D renders, ZERO 3D emojis, ZERO glossy/plastic lighting",
                  "CleanEditing": "Minimal high-clarity flat 2D icons/diagrams, >= 28px mobile typography, zero overlapping pills or text wrapping bugs",
                  "DownloadQuality": "Honor user's active Google Flow Download Quality setting (720p Fast Original or 1080p HD Upscaled)"
                }
                """,
                """
                [
                  {"key":"topic","label":"2D Explainer / Story Topic","type":"textarea","placeholder":"e.g. Why 100% of students miscalculate Compound Interest in 10 seconds...","required":true,"defaultValue":""},
                  {"key":"proofStyle","label":"Diagram / Visual Proof Style","type":"select","options":["Clean 2D Editorial Diagrams & Charts","Pure 2D Manim Math Proof + Cartoon Host","Pure 2D Story Only (No Diagrams)"],"required":false,"defaultValue":"Clean 2D Editorial Diagrams & Charts"},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Script First (0 Credits)","Stage 2 FREE 2D Nano Banana 3 Sheets (Pause at Stage 3)"],"required":false,"defaultValue":"Script First (0 Credits)"}
                ]
                """,
                """
                [
                  "100% flat 2D hand-drawn aesthetic verified on every QA contact sheet (ZERO 3D drift)",
                  "Zero text clipping, zero overlapping corner badges, clean neutral_clean true color grade",
                  "Mandatory Stage 3 pause before paid video credits"
                ]
                """,
                """
                Create a **Strict 2D Hand-Drawn Cartoon 9:16 Short** in Google Flow (ZERO 3D, original colors, clean minimal editing):
                - Topic: {{topic}}
                - Visual Proof Style: {{proofStyle}}
                - Start Mode: {{stageMode}}
                - Keep editing clean, readable on mobile, and uncluttered with flat 2D icons/diagrams and strict 4-Stage human review before any paid Flow clips.
                """
        ));

        list.add(tpl(
                "flow-linked-shorts", "FLOW", "CREATE", "Create",
                "4 Linked 9:16 Teaser Shorts Funnel",
                "Curated 2–4 vertical Shorts inside ./google_flow/<story>/shorts/ matching parent 16:9 cast & palette with Related Video CTA.",
                "Link2", "9:16", "ANALYZE", "FREE_0_CR", "0 cr (Scripts First)", "Fast • Linked Funnel", 40,
                "[\"Linked to Long\",\"Same @char_* Cast\",\"Related Video CTA\",\"YPP Safe 2-4x\"]",
                """
                {
                  "LinkedFolderLock": "Store strictly inside ./google_flow/{{activeStorySlug}}/shorts/short_01..short_0N/ with video_kind=SHORT, aspect_ratio=9:16, linked_long_project={{activeStorySlug}}",
                  "CastAndPaletteUnity": "Reuse locked @char_* & @env_* sheets and unified color palette from parent 16:9 story bible.json",
                  "YppSafety": "Curated 2-4 hero teaser Shorts ONLY (never repetitive slices) with natural Related Video CTA"
                }
                """,
                """
                [
                  {"key":"shortCount","label":"Number of Linked Shorts","type":"select","options":["2","3","4"],"required":false,"defaultValue":"4"},
                  {"key":"focusMoments","label":"Best Hooks / Scenes to Spotlight (Optional)","type":"textarea","placeholder":"e.g. Opening cliffhanger, big twist in Scene 6, emotional climax...","required":false,"defaultValue":""},
                  {"key":"stageMode","label":"Start Mode","type":"select","options":["Scripts First (0 Credits — Review Hooks)","Stage 2 FREE 9:16 Nano Banana 3 Sheets"],"required":false,"defaultValue":"Scripts First (0 Credits — Review Hooks)"}
                ]
                """,
                """
                [
                  "Saved strictly inside ./google_flow/<active_story>/shorts/short_XX/ (auto-uploads to Drive & chat on completion!)",
                  "Fresh 9:16 safe-zone framing (x=64..940, y=190..1540) — never ugly cropped 16:9",
                  "Pause at Stage 3 for approval before spending paid Flow video credits"
                ]
                """,
                """
                Create {{shortCount}} **Linked 9:16 Viral Teaser Shorts** tied to our active 16:9 Google Flow story ({{activeStorySlug}}):
                - Highlight Moments / Focus: {{focusMoments}}
                - Start Mode: {{stageMode}}
                - Keep all subfolders strictly inside ./google_flow/{{activeStorySlug}}/shorts/short_01..0{{shortCount}}/ with linked_long_project="{{activeStorySlug}}", save combined scripts to shorts_{{shortCount}}_scripts.md, and update production_manifest.json.
                """
        ));

        list.add(tpl(
                "flow-stage2-sheets", "FLOW", "STAGES", "Flow Stages",
                "Stage 2: FREE Cast & Start-Frames",
                "Batch-generate FREE Nano Banana 3 CH00/CH01..N, empty LOC01..N & sXX_pYY_start sheets + QA grids, then PAUSE at Stage 3.",
                "Film", "16:9 / 9:16", "VIDEO", "FREE_0_CR", "0 Video cr • FREE", "Fast (~1–3m • Free Images)", 50,
                "[\"Nano Banana 3\",\"0 Video Credits\",\"CH00 + LOC01\",\"Stage 3 Pause\"]",
                """
                {
                  "ImageModelLock": "STRICTLY Nano Banana 3 (Image | x1) — 0 video credits! NEVER start video generation in this step",
                  "TwoTierContinuity": "Lock CH01..N full-body portraits -> CH00 100-180cm height lineup -> character-free LOC01..N rooms -> per-scene sXX_master_ref01 + sXX_pYY_start frames",
                  "WorldDensityQA": "7-Point Rich World Density check + studio-qc-grid Safe Area QC; save ALL QA sheets permanently in qa/ (NEVER delete ingredients/ or qa/)"
                }
                """,
                """
                [
                  {"key":"extraDirection","label":"Character / Set / Style Notes (Optional)","type":"textarea","placeholder":"e.g. Warm golden village sunlight, Aarav wears navy blue jacket & glasses...","required":false,"defaultValue":""}
                ]
                """,
                """
                [
                  "0 paid video credits spent (FREE Nano Banana 3 images ONLY)",
                  "All character sheets, empty locations, start-frames & QA grids saved permanently in ingredients/ & qa/",
                  "MANDATORY STOP at Stage 3 waiting for my visual approval before Stage 4 video rendering"
                ]
                """,
                """
                Run **Stage 1 & Stage 2 ONLY (0 paid video credits!)** for our approved script ({{activeStorySlug}}):
                - Generate `script.md`, `bible.json`, `production_manifest.json` + batch-generate ALL FREE `Nano Banana 3` (`x1`) canonical character sheets (`CH00`/`CH01..N`), empty environment plates (`LOC01..N`), and scene start-frame images (`sXX_pYY_start`) with permanent `qa/` contact sheets.
                - Extra Visual / Wardrobe Notes: {{extraDirection}}
                - **STOP at Stage 3** after saving & visually checking all `qa/` sheets so I can approve before spending any paid video credits!
                """
        ));

        list.add(tpl(
                "flow-stage4-render", "FLOW", "STAGES", "Flow Stages",
                "Stage 4: Approve & Render Video Waves",
                "Explicit Stage 3 approval to launch Dual-Tab Flow video generation with your exact 720p Fast or 1080p HD download lock.",
                "Play", "16:9 / 9:16", "VIDEO", "FLOW_CLIPS", "Uses Flow Credits", "720p Fast / 1080p +30–60s/clip", 60,
                "[\"Dual-Tab Batch\",\"5-Part Anti-Glitch\",\"720p / 1080p Lock\",\"studio-edit V6\"]",
                """
                {
                  "DualTabLock": "preflight-batch + x1 locked (NEVER x2/x4) + Dual-Tab Flow Agent Side-Panel parallel waves + in-Flow sXX_pYY renaming",
                  "AntiGlitchLock": "5-Part 8s Video Prompt Lock: Identity/Set Anchor + max 1 primary motion across 3 micro-beats + Speaker Lip-Sync Isolation + Single Unbroken Take + Hard Anti-Glitch Negative Lock (max 1 last-frame hop)",
                  "DownloadQuality": "{{downloadQualityRule}}",
                  "BroadcastMastering": "Assemble via studio-edit V6 / studio-multitrack-edit with neutral_clean color unity, real SFX_FOLEY_V2, ducked BGM (-16 to -14 LUFS) into final/"
                }
                """,
                """
                [
                  {"key":"downloadQuality","label":"Google Flow Clip Download Quality","type":"select","options":["720P — Fast Original (Instant Download, 0 Upscale Wait)","1080P — HD Upscaled (Sharper Raw Clips • Takes Extra ~30–60s/Clip)"],"required":false,"defaultValue":""},
                  {"key":"extraNotes","label":"Extra Direction / Audio / Caption Notes (Optional)","type":"textarea","placeholder":"e.g. Keep dramatic pause before climax, burn single-line Hinglish subtitles...","required":false,"defaultValue":""}
                ]
                """,
                """
                [
                  "Clip download resolution strictly matches selected {{downloadQualityLabel}}",
                  "studio-multitrack-edit qa clips/ passes with 0 jump-cut spikes (>0.35) & 0 decode errors + 8-frame QA in qa/",
                  "Final 1080p30 master in final/ verified (-16 to -14 LUFS, A/V sync <= 0.10s, qa_master_12frames.jpg inspected)"
                ]
                """,
                """
                **Stage 2 images are APPROVED!** Start **Stage 4 Dual-Tab Google Flow Video Production & Mastering** for our active project ({{activeStorySlug}}):
                - Locked Clip Download Quality: **{{downloadQualityLabel}}** ({{downloadQualityRule}})
                - Extra Direction: {{extraNotes}}
                - Run `preflight-batch`, keep `x1` locked, rename every clip to `sXX_pYY` in Flow, run jump-cut & 8-frame QA in `qa/`, assemble cleanly via `studio-edit` V6 into `final/`, and deliver full YPP metadata.
                """
        ));

        list.add(tpl(
                "flow-episode-continuity", "FLOW", "STAGES", "Flow Stages",
                "Episode 2+ (Reuse Locked Cast & Sets)",
                "Start the next episode reusing locked CH00..N & LOC01..N from _shared_assets/ for 100% consistent character faces & rooms.",
                "Users", "16:9 / 9:16", "ANALYZE", "FREE_0_CR", "0 cr (Reuse Cast)", "Fast • 100% Continuity", 70,
                "[\"Reuse _shared_assets\",\"100% Face Match\",\"Episode Series\",\"0 cr Script\"]",
                """
                {
                  "CastReuseLock": "MANDATORY: Reuse existing locked CH00..N character turnarounds & LOC01..N empty rooms from ./google_flow/_shared_assets/ or previous episode ingredients/",
                  "VoiceTimbreLock": "Preserve verbatim per-character voice_timbre_lock & narrator ElevenLabs voice from previous episode bible.json"
                }
                """,
                """
                [
                  {"key":"episodeTopic","label":"New Episode Title / Plot","type":"textarea","placeholder":"e.g. Episode 2 — The hidden letter inside the old railway locker...","required":true,"defaultValue":""},
                  {"key":"previousEpisodeSlug","label":"Previous Episode Folder / Name (Optional)","type":"text","placeholder":"e.g. kohre_ka_dakiya","required":false,"defaultValue":""}
                ]
                """,
                """
                [
                  "100% character face, hair, height-scale & wardrobe match with previous episode",
                  "Script & continuity manifest delivered first (0 credits) before generating new episode start-frames"
                ]
                """,
                """
                Plan the **Next Episode** reusing our locked series cast & recurring sets for 100% continuity (script & continuity bible first — 0 credits):
                - New Episode Plot / Topic: {{episodeTopic}}
                - Reference Previous Episode / Cast Source: {{previousEpisodeSlug}}
                - Copy/reference locked `CH00..N` & `LOC01..N` from `_shared_assets/` (or the previous episode) into the new isolated `./google_flow/<YYYY-MM>_<ep_slug>/` folder and pause for approval before Stage 2.
                """
        ));

        list.add(tpl(
                "flow-surgical-retake", "FLOW", "RETAKE", "Retake & Edit",
                "Surgical 1-Shot Retake (1 Clip Only)",
                "Fix ONLY 1 glitched/wrong 8s shot (preflight-batch count=1) while reusing every other clip & saved audio (0 wasted credits!).",
                "RotateCcw", "16:9 / 9:16", "VIDEO", "LOW_RETAKE", "1 Clip Only • Save cr", "Fast (~1–2m • 1 shot)", 80,
                "[\"1 Clip Only\",\"0 Wasted Credits\",\"Reuse Audio & Clips\",\"Auto Re-Master\"]",
                """
                {
                  "SurgicalRetakeLock": "STRICTLY regenerate ONLY the specified shot ID(s) with preflight-batch {count: 1} — NEVER regenerate passing clips or ElevenLabs voiceover!",
                  "DownloadQuality": "{{downloadQualityRule}}",
                  "AnchorLock": "Re-anchor cleanly from verified @sXX_pYY_start + @CH## + @LOC## with explicit anti-glitch single-take lock"
                }
                """,
                """
                [
                  {"key":"shotId","label":"Exact Shot ID to Retake","type":"text","placeholder":"e.g. s03_p02 (or hook_p01)","required":true,"defaultValue":""},
                  {"key":"fixReason","label":"What Went Wrong / Exact Fix Needed","type":"textarea","placeholder":"e.g. Mid-clip jump cut at 4.2s, hand morphing, character lip-sync moved while silent...","required":true,"defaultValue":""}
                ]
                """,
                """
                [
                  "ONLY specified shot regenerated (all other clips & voiceover reused at 0 extra credits)",
                  "New clip passes studio-multitrack-edit qa (0 jump-cut spikes, exact resolution lock)",
                  "Re-assembled final master & updated qa_master_12frames.jpg verified"
                ]
                """,
                """
                Perform a **Surgical 1-Shot Retake** on our active Google Flow project ({{activeStorySlug}}) — DO NOT regenerate any other clips or voiceover (0 wasted credits!):
                - Shot ID to Retake: **{{shotId}}**
                - Issue & Required Fix: {{fixReason}}
                - Use `preflight-batch {count: 1}`, honor our active clip download quality (**{{downloadQualityLabel}}**), audit the retaken clip with `studio-multitrack-edit qa`, then re-export the updated master into `final/`.
                """
        ));

        list.add(tpl(
                "flow-zero-credit-reedit", "FLOW", "RETAKE", "Retake & Edit",
                "Re-Edit Overlays, Pacing & Audio (0 cr)",
                "Fix text size, cutaways, captions, BGM or SFX via studio-edit V6 reusing 100% of existing Flow clips & audio (0 credits!).",
                "SlidersHorizontal", "16:9 / 9:16", "VIDEO", "FREE_0_CR", "0 Video & 0 TTS cr", "Fast (~1–2m • 0 cr)", 90,
                "[\"0 Flow Credits\",\"0 TTS Credits\",\"studio-edit V6\",\"Instant Polish\"]",
                """
                {
                  "StrictZeroSpend": "HARD LOCK: 0 Flow video credits AND 0 ElevenLabs TTS credits — reuse all existing clips/*.mp4 and saved audio tracks!",
                  "EditEngine": "Update edit_blueprint.json and re-render via centralized studio-edit V6 with neutral_clean color unity & qa/qa_master_12frames.jpg"
                }
                """,
                """
                [
                  {"key":"editChanges","label":"Exact Editing / Audio / Text Changes","type":"textarea","placeholder":"e.g. Enlarge Hinglish captions, lower BGM by -3dB during dialogue, remove overlapping top badge at 0:21...","required":true,"defaultValue":""}
                ]
                """,
                """
                [
                  "0 Flow clip credits & 0 ElevenLabs TTS credits spent",
                  "studio-edit validate passes watch_speed check & qa/qa_master_12frames.jpg shows every fix cleanly"
                ]
                """,
                """
                Re-edit and re-master our active Google Flow video ({{activeStorySlug}}) at **ZERO extra credits (0 Flow credits & 0 TTS credits — reuse all existing clips and voiceover!)**:
                - Requested Edit / Audio / Caption Changes: {{editChanges}}
                - Update the `studio-edit` V6 blueprint, inspect `qa/qa_master_12frames.jpg`, verify loudness (-16 to -14 LUFS) & 0 decode errors, and export to `final/`.
                """
        ));

        list.add(tpl(
                "flow-pro-thumbnail", "FLOW", "THUMBNAILS", "Thumbnails (0 cr)",
                "YouTube Thumbnail (Nano Banana Pro)",
                "Exclusive Nano Banana Pro 16:9 high-CTR thumbnail locked to @char_* & @env_* — then auto-switches back to Nano Banana 3.",
                "ImagePlus", "16:9", "VIDEO", "FREE_0_CR", "0 Video cr • Pro CTR", "Fast (~30–45s)", 100,
                "[\"Nano Banana Pro\",\"16:9 High CTR\",\"@char_* Locked\",\"0 Video Credits\"]",
                """
                {
                  "ExclusiveModelLock": "STRICTLY select Nano Banana Pro (Image | 16:9 | x1) EXCLUSIVELY for this YouTube Thumbnail — then switch Flow Image model immediately back to Nano Banana 3 afterwards!",
                  "IdentityAnchor": "Anchor to locked @char_* & @env_* from bible.json; large expressive hero faces (40-55% frame), vivid warm-vs-cool contrast, bottom-right clear of YouTube timestamp",
                  "Delivery": "Export 1920x1080 JPG (<= 1.8 MB) to final/*Thumbnail_Pro_16x9.jpg, save qa/qa_thumbnail_preview.jpg & update production_manifest.json custom_thumbnail"
                }
                """,
                """
                [
                  {"key":"headlineText","label":"Bold Hook Text (3–5 Words, Optional)","type":"text","placeholder":"e.g. रात 2 बजे का राज़! (leave blank for pure visual)","required":false,"defaultValue":""},
                  {"key":"variantCount","label":"Thumbnail Options","type":"select","options":["1 Hero Thumbnail","2 A/B Click-Test Concepts"],"required":false,"defaultValue":"1 Hero Thumbnail"},
                  {"key":"emotionFocus","label":"Facial Expression / Curiosity Gap (Optional)","type":"text","placeholder":"e.g. Shocked postman holding glowing lantern in dense fog","required":false,"defaultValue":""}
                ]
                """,
                """
                [
                  "Generated strictly with Nano Banana Pro (image_model=NANO_BANANA_PRO in manifest) and switched back to Nano Banana 3",
                  "1920x1080 JPG <= 1.8 MB, mobile-readable headline outside bottom-right timestamp corner",
                  "qa/qa_thumbnail_preview.jpg saved + Front Preview updated immediately"
                ]
                """,
                """
                Generate a **High-CTR YouTube 16:9 Thumbnail** for our active Google Flow story ({{activeStorySlug}}) using STRICTLY **Nano Banana Pro** (`Image | Nano Banana Pro | 16:9 | x1`, 0 video credits):
                - Hook Text (max 3–5 words, top/left safe zone): {{headlineText}}
                - Options: {{variantCount}}
                - Emotional / Visual Focus: {{emotionFocus}}
                - Anchor to `@char_*` & `@env_*`, save 1920x1080 JPG (`<= 1.8 MB`) in `final/`, save `qa/qa_thumbnail_preview.jpg`, update `production_manifest.json`, and switch Flow back to `Nano Banana 3` immediately after.
                """
        ));

        return list;
    }

    private static ProductionTemplate tpl(
            String slug,
            String studioScope,
            String category,
            String categoryLabel,
            String title,
            String subtitle,
            String iconName,
            String aspectRatio,
            String targetRoute,
            String creditTier,
            String creditBadge,
            String estimatedTimeLabel,
            int sortOrder,
            String badgesJson,
            String visualDnaJson,
            String fieldsSchemaJson,
            String qaGatesJson,
            String promptSkeleton
    ) {
        ProductionTemplate t = new ProductionTemplate();
        t.setSlug(slug);
        t.setStudioScope(studioScope);
        t.setCategory(category);
        t.setCategoryLabel(categoryLabel);
        t.setTitle(title);
        t.setSubtitle(subtitle);
        t.setIconName(iconName);
        t.setPreviewImageUrl("/template-previews/" + slug + ".jpg");
        t.setAspectRatio(aspectRatio);
        t.setTargetRoute(targetRoute);
        t.setCreditTier(creditTier);
        t.setCreditBadge(creditBadge);
        t.setEstimatedTimeLabel(estimatedTimeLabel);
        t.setSortOrder(sortOrder);
        t.setBadgesJson(badgesJson.trim());
        t.setVisualDnaJson(visualDnaJson.trim());
        t.setFieldsSchemaJson(fieldsSchemaJson.trim());
        t.setQaGatesJson(qaGatesJson.trim());
        t.setPromptSkeleton(promptSkeleton.trim());
        t.setVersion(CURRENT_BUILT_IN_VERSION);
        t.setBuiltIn(true);
        t.setCustomized(false);
        t.setActive(true);
        return t;
    }
}
