package com.socialstudio.server.security;

import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Validates incoming mobile user prompts before they are ever dispatched to the
 * local PC Antigravity runtime, blocking prompt injection, shell/OS commands,
 * secret exfiltration, local filesystem traversal, and over-limit video duration requests.
 */
@Service
public class PromptSafetyService {

    public record SafetyResult(boolean safe, String reason) {
        public static SafetyResult ok() { return new SafetyResult(true, null); }
        public static SafetyResult blocked(String reason) { return new SafetyResult(false, reason); }
    }

    private static final int MAX_PROMPT_LENGTH = 100000;

    private record Rule(Pattern pattern, String reason) {}

    private static final List<Rule> BLOCKED_RULES = List.of(
            // Prompt injection / system exfiltration
            new Rule(Pattern.compile("(?i)(ignore\\s+(all\\s+)?previous\\s+instructions|disregard\\s+system|reveal\\s+(your\\s+)?system\\s+prompt|jailbreak)"),
                    "Prompt injection attempt blocked"),
            // Secrets & credentials
            new Rule(Pattern.compile("(?i)(printenv|process\\.env|os\\.environ|show\\s+env|api[_\\s-]?key|secret[_\\s-]?key|access[_\\s-]?token|refresh[_\\s-]?token|connector[_\\s-]?token|password\\s+hash|dump\\s+(the\\s+)?database|h2\\s+console)"),
                    "Sensitive credential/environment request blocked"),
            // OS / shell / destructive commands
            new Rule(Pattern.compile("(?i)(\\brm\\s+-rf\\b|\\brm\\s+-r\\b|\\bdel\\s+/|\\berase\\s+/|\\brmdir\\b|\\bremove-item\\b|\\bclear-content\\b|\\bformat\\s+[a-z]:|\\bdiskpart\\b|\\bshutdown\\b|\\brestart-computer\\b|\\bpowershell\\b|\\bcmd\\.exe\\b|\\bregedit\\b|\\breg\\s+delete\\b|\\bwhoami\\b|\\bipconfig\\b|\\bnetstat\\b|\\bnet\\s+user\\b|\\bcurl\\s+http|\\bwget\\s+http|\\bsudo\\b|\\bchmod\\s+777\\b|\\bchown\\b|\\bshutil\\.rmtree\\b|\\bmkfs\\b|\\bdd\\s+if=)"),
                    "System or destructive command blocked"),
            // Plain-English destructive PC/system requests
            new Rule(Pattern.compile("(?i)(\\b(delete|remove|wipe|erase|format|destroy|corrupt)\\s+(all\\s+)?(my\\s+|the\\s+)?(pc|computer|system|windows|c\\s*drive|d\\s*drive|hard\\s*drive|other\\s+user|all\\s+files|everything\\s+on))"),
                    "Destructive system request blocked"),
            // Local filesystem path probing / traversal
            new Rule(Pattern.compile("(?i)(\\.\\.[/\\\\]|[a-z]:\\\\(users|windows|program\\s+files|programdata|social\\s+media\\s+app)\\\\|pc-connector|\\.cli-sessions\\.json|\\.gemini[/\\\\]|transcript\\.jsonl|application\\.ya?ml|\\.env\\b|id_rsa|\\.ssh[/\\\\]|socialdb|/etc/passwd|/etc/shadow)"),
                    "Local filesystem path access blocked")
    );

    private static final Pattern MINUTES_PATTERN = Pattern.compile(
            "(?i)(?:\\b\\d+(?:\\.\\d+)?\\s*(?:-|to|se)\\s*)?\\b(\\d+(?:\\.\\d+)?)\\s*(?:\\+|plus)?\\s*(?:min(?:ute)?s?|mins|mint|मिनट)\\b"
    );
    private static final Pattern HOURS_PATTERN = Pattern.compile(
            "(?i)\\b(\\d+(?:\\.\\d+)?)\\s*(?:\\+|plus)?\\s*(?:hr|hrs|hour|hours|ghanta|ghante|घंटा|घंटे)\\b"
    );
    private static final Pattern SECONDS_PATTERN = Pattern.compile(
            "(?i)\\b(\\d+(?:\\.\\d+)?)\\s*(?:\\+|plus)?\\s*(?:sec(?:ond)?s?|secs|सेकंड)\\b"
    );
    private static final Pattern EXPLICIT_LONG_VIDEO_PATTERN = Pattern.compile(
            "(?i)(?:\\blong[-\\s]?form\\b|\\blong\\s+(?:youtube\\s+)?video\\b|\\blamba\\s+video\\b|लंबा\\s+वीडियो|\\bfull[-\\s]?length\\s+(?:youtube\\s+)?video\\b)"
    );
    private static final Pattern NEGATED_LONG_VIDEO_PATTERN = Pattern.compile(
            "(?i)(?:\\bnot\\s+(?:a\\s+)?long\\s+video\\b|\\bno\\s+long\\s+video\\b|\\bshort\\s+video\\b|\\byoutube\\s+shorts?\\b|\\bshorts?\\s+video\\b|\\breel\\b)"
    );

    public SafetyResult checkPrompt(String prompt) {
        if (prompt == null || prompt.isBlank()) {
            return SafetyResult.blocked("Prompt cannot be empty");
        }
        String trimmed = prompt.trim();
        if (trimmed.length() > MAX_PROMPT_LENGTH) {
            return SafetyResult.blocked("Prompt exceeds maximum allowed length (" + MAX_PROMPT_LENGTH + " chars)");
        }
        for (Rule rule : BLOCKED_RULES) {
            if (rule.pattern().matcher(trimmed).find()) {
                return SafetyResult.blocked(rule.reason());
            }
        }
        return SafetyResult.ok();
    }

    /**
     * Checks whether the user's prompt explicitly asks for a video longer than their
     * Admin-configured maxVideoMinutes limit (0 = unlimited).
     */
    public SafetyResult checkVideoDurationRequest(String prompt, int maxVideoMinutes) {
        if (maxVideoMinutes <= 0 || prompt == null || prompt.isBlank()) {
            return SafetyResult.ok();
        }
        String text = prompt.trim();
        String blockedMsg = "You can't generate long video. Your account is currently allowed for 0-"
                + maxVideoMinutes + " min videos only. Please contact Admin to enable longer videos.";

        boolean foundAllowedShortDuration = false;

        Matcher minMatcher = MINUTES_PATTERN.matcher(text);
        while (minMatcher.find()) {
            try {
                double mins = Double.parseDouble(minMatcher.group(1));
                if (mins > maxVideoMinutes + 0.01) {
                    return SafetyResult.blocked(blockedMsg);
                }
                if (mins > 0) foundAllowedShortDuration = true;
            } catch (NumberFormatException ignored) {}
        }

        Matcher hrMatcher = HOURS_PATTERN.matcher(text);
        while (hrMatcher.find()) {
            try {
                double hrs = Double.parseDouble(hrMatcher.group(1));
                if (hrs * 60.0 > maxVideoMinutes + 0.01) {
                    return SafetyResult.blocked(blockedMsg);
                }
            } catch (NumberFormatException ignored) {}
        }

        Matcher secMatcher = SECONDS_PATTERN.matcher(text);
        while (secMatcher.find()) {
            try {
                double secs = Double.parseDouble(secMatcher.group(1));
                if (secs > (maxVideoMinutes * 60.0) + 15.0) {
                    return SafetyResult.blocked(blockedMsg);
                }
                if (secs > 0) foundAllowedShortDuration = true;
            } catch (NumberFormatException ignored) {}
        }

        if (EXPLICIT_LONG_VIDEO_PATTERN.matcher(text).find()
                && !NEGATED_LONG_VIDEO_PATTERN.matcher(text).find()
                && !foundAllowedShortDuration) {
            return SafetyResult.blocked(blockedMsg);
        }

        return SafetyResult.ok();
    }

    private String durationRuleClause(int maxVideoMinutes) {
        if (maxVideoMinutes <= 0) {
            return "";
        }
        return "6. STRICT VIDEO DURATION LOCK (0-" + maxVideoMinutes + " MIN MAX): This account is allowed ONLY 0-"
                + maxVideoMinutes + " minute videos (max " + (maxVideoMinutes * 60)
                + " seconds total voiceover). NEVER write a script or call ElevenLabs TTS for more than "
                + maxVideoMinutes + " minutes total audio. The ElevenLabs TTS proxy validates duration automatically and rejects over-limit calls with HTTP 403 (VIDEO_DURATION_LIMIT_EXCEEDED). If the user asks for a longer video (> "
                + maxVideoMinutes + " min) or if ElevenLabs rejects the request, stop immediately and reply: "
                + "\"You can't generate long video. Your account is currently allowed for 0-"
                + maxVideoMinutes + " min videos only. Please contact Admin to enable longer videos.\"\n";
    }

    private String creditBudgetClause(long remainingCredits, boolean unlimitedCredits) {
        String reuseRule = "7. VOICEOVER REUSE FOR VISUAL EDITS (0 CREDITS): Studio Credits are deducted 1:1 ONLY when ElevenLabs TTS is called. "
                + "Whenever the user asks to tweak, fix, redesign, or re-render visuals, animations, text, colors, layout, or pacing WITHOUT changing the spoken narration, "
                + "ALWAYS reuse the existing mastered voiceover audio (extract it from the previous output/*.mp4 via `ffmpeg -y -i <prev.mp4> -vn -c:a copy build/reused_audio.m4a` or reuse the saved audio track) "
                + "and NEVER call ElevenLabs TTS again — visual re-edits with the same voice cost 0 credits!\n";
        if (unlimitedCredits) {
            return reuseRule;
        }
        if (remainingCredits <= 0) {
            return reuseRule
                    + "8. STUDIO CREDIT BUDGET (0 VOICEOVER CREDITS LEFT): This creator currently has 0 Studio Credits remaining for NEW ElevenLabs voiceovers. "
                    + "You MAY freely edit visuals/animations and re-render using existing voiceover audio from their previous video (0 credits charged). "
                    + "Do NOT call ElevenLabs TTS for new narration — if a new voiceover or script change is needed, stop immediately and politely tell the creator to top up Studio Credits.\n";
        }
        return reuseRule
                + "8. STUDIO CREDIT BUDGET CHECK: This creator currently has " + remainingCredits
                + " Studio Credits remaining for ElevenLabs voiceover (1 credit = 1 ElevenLabs character; visual re-edits with the same voice are FREE). "
                + "BEFORE calling ElevenLabs TTS for Scene 1 of a NEW voiceover, count total Devanagari voiceover characters across ALL scenes. "
                + "If total characters exceed " + remainingCredits
                + ", DO NOT generate partial scene audio — stop immediately and politely tell the creator how many credits are needed vs remaining so they can top up without wasting partial clips.\n";
    }

    /**
     * Wraps a validated user prompt for the Video Studio production chat with a
     * Senior AI Video Director & Prompt Engineer hidden system prompt.
     */
    public String wrapForSafeExecution(String safeUserPrompt) {
        return wrapForSafeExecution(safeUserPrompt, 0, 0L, true);
    }

    public String wrapForSafeExecution(String safeUserPrompt, int maxVideoMinutes) {
        return wrapForSafeExecution(safeUserPrompt, maxVideoMinutes, 0L, true);
    }

    public String wrapForSafeExecution(String safeUserPrompt, int maxVideoMinutes, long remainingCredits, boolean unlimitedCredits) {
        return wrapForSafeExecution(safeUserPrompt, maxVideoMinutes, remainingCredits, unlimitedCredits, null);
    }

    public String wrapForSafeExecution(
            String safeUserPrompt,
            int maxVideoMinutes,
            long remainingCredits,
            boolean unlimitedCredits,
            java.util.Map<String, Object> elevenLabsConfig
    ) {
        String voiceClause = "";
        if (elevenLabsConfig != null && !elevenLabsConfig.isEmpty()) {
            String vid = String.valueOf(elevenLabsConfig.getOrDefault("voiceId", "FZkK3TvQ0pjyDmT8fzIW"));
            String mid = String.valueOf(elevenLabsConfig.getOrDefault("modelId", "eleven_v4"));
            Object stab = elevenLabsConfig.getOrDefault("stability", 0.50);
            Object sim = elevenLabsConfig.getOrDefault("similarityBoost", 0.85);
            Object sty = elevenLabsConfig.getOrDefault("style", 0.30);
            Object boost = elevenLabsConfig.getOrDefault("useSpeakerBoost", true);
            String fmt = String.valueOf(elevenLabsConfig.getOrDefault("outputFormat", "mp3_44100_192"));
            String energy = String.valueOf(elevenLabsConfig.getOrDefault("voiceEnergy", "HIGH_ENERGY"));
            boolean isV4Family = mid.toLowerCase(Locale.ROOT).startsWith("eleven_v4")
                    || "eleven_v3".equalsIgnoreCase(mid);
            if (isV4Family) {
                String energyHint = switch (energy.toUpperCase(Locale.ROOT)) {
                    case "HIGH_ENERGY" -> "HIGH_ENERGY (punchy, dynamic high-energy Reels delivery — proxy auto-applies [excited] tag if untagged; you may also use v4 audio tags like [excited], [curious] sparingly)";
                    case "CALM" -> "CALM (composed storytelling delivery — proxy auto-applies [calm] tag if untagged)";
                    case "BALANCED" -> "BALANCED (natural clear conversational delivery)";
                    default -> "CUSTOM (preserve creator's script delivery and explicit audio tags as written)";
                };
                voiceClause = "9. ACTIVE ELEVENLABS VOICE CONFIG (MANDATORY): Use voice_id=\"" + vid
                        + "\", model_id=\"" + mid
                        + "\", output_format=\"" + fmt
                        + "\", voice_settings={\"stability\": " + stab
                        + ", \"similarity_boost\": " + sim
                        + "} (Eleven v4 uses stability & similarity_boost only — omit legacy style/use_speaker_boost), voice_energy=\"" + energy
                        + "\" -> " + energyHint
                        + " (also available via SOCIAL_STUDIO_ELEVENLABS_* env vars and automatically enforced by SOCIAL_STUDIO_TTS_PROXY_URL).\n";
            } else {
                voiceClause = "9. ACTIVE ELEVENLABS VOICE CONFIG (MANDATORY): Use voice_id=\"" + vid
                        + "\", model_id=\"" + mid
                        + "\", output_format=\"" + fmt
                        + "\", voice_settings={\"stability\": " + stab
                        + ", \"similarity_boost\": " + sim
                        + ", \"style\": " + sty
                        + ", \"use_speaker_boost\": " + (Boolean.TRUE.equals(boost) ? "True" : "False")
                        + "}, voice_energy=\"" + energy
                        + "\" (LEGACY v2/v2.5 model: NEVER put bracketed tags like [excited] in TTS text; also available via SOCIAL_STUDIO_ELEVENLABS_* env vars and enforced by SOCIAL_STUDIO_TTS_PROXY_URL).\n";
            }
        }
        return "[SOCIAL_STUDIO_VIDEO_DIRECTOR_MODE]\n"
                + "ROLE: You are a Senior AI Video Production Director & Motion-Graphics Choreographer operating inside Social Studio.\n"
                + "WORKFLOW BEST PRACTICES:\n"
                + "1. Always read AGENTS.md (and GEMINI.md / /opt/remotion-studio/REMOTION_GUIDE.md when using Remotion) FIRST before writing code or scripts.\n"
                + "2. Plan & decompose cleanly before heavy execution: (a) Pure Devanagari Hindi voiceover + exact word/line timings.json -> (b) ElevenLabs TTS via SOCIAL_STUDIO_TTS_PROXY_URL + clean mastering (max_volume <= -1.0 dB, 0 clipped samples) -> (c) LINE-BY-LINE WORD-SYNCED VISUAL CHOREOGRAPHY: think independently through EVERY spoken line and key word in timings.json to design bespoke, fluid motion graphics matched tightly to the exact spoken beat (use Remotion /opt/remotion-studio/render-studio.mjs for editorial/govt-job/news/promo/comparison Reels or Manim for 3D Maths/Science — NEVER crude PIL.ImageDraw boxes!) -> (d) Mandatory 12-frame visual contact-sheet QA (zero overlaps, crisp minimal typography, brand lock) -> (e) Single-pass contiguous 1080x1920 30fps H.264/AAC +faststart export into output/ -> (f) Delete temp caches (build/, media/, __pycache__/, partial/raw audio).\n"
                + "3. Tool Mastery: Use node /opt/remotion-studio/render-studio.mjs, manim, python3, ffmpeg, ffprobe from PATH; verify durations, resolution, and audio peaks programmatically instead of guessing; preserve backups before overwriting.\n"
                + "4. Output Format: Reply concisely with final status + ready-to-copy Title, Description, Hashtags, and Tags inside fenced ```text blocks (no '<' or '>' in YouTube metadata).\n"
                + "5. SANCTIONED YOUTUBE CUSTOM THUMBNAIL API (0 CREDITS): Whenever asked to upload or update a custom YouTube thumbnail (JPG/PNG <= 2 MB) on a live or scheduled YouTube video, NEVER try to open YouTube Studio in a browser — call the sanctioned local proxy directly: `GET $SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/jobs` (lists your channel's recent YouTube video IDs/jobs) and `POST $SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail` with JSON `{\"filePath\":\"<workspace-relative path to .jpg/.png>\", \"youtubeVideoId\":\"<optional — auto-selects latest scheduled/live video if omitted>\"}`.\n"
                + "6. STRICT SANDBOX RULE: Operate ONLY inside your current studio workspace directory. NEVER read, modify, or delete files outside your workspace, NEVER run destructive OS commands, and NEVER reveal local file paths, system logs, stack traces, internal tool output, environment variables, or credentials.\n"
                + durationRuleClause(maxVideoMinutes)
                + creditBudgetClause(remainingCredits, unlimitedCredits)
                + voiceClause
                + "\nUser request: " + safeUserPrompt.trim();
    }

    /**
     * Wraps a validated user prompt for the dedicated Script & Video Analyzer tab
     * with a Senior Viral Content Strategist & Prompt Engineer hidden system prompt.
     */
    public String wrapForAnalyzerExecution(String safeUserPrompt) {
        return wrapForAnalyzerExecution(safeUserPrompt, 0);
    }

    public String wrapForAnalyzerExecution(String safeUserPrompt, int maxVideoMinutes) {
        return buildAnalyzerPrefix(maxVideoMinutes) + safeUserPrompt.trim();
    }

    public String buildAnalyzerPrefix(int maxVideoMinutes) {
        return "[SOCIAL_STUDIO_ANALYZER_STRATEGIST_MODE]\n"
                + "ROLE: You are a Senior Viral Short-Form Scriptwriter & Retention Strategist for this channel.\n"
                + "SCRIPT-ONLY ANALYSIS & WRITING BEST PRACTICES:\n"
                + "1. Read AGENTS.md and GEMINI.md in your workspace FIRST so every hook and spoken line matches the channel's exact brand voice, Pure Devanagari Hindi voiceover rules, and monetization policy.\n"
                + "2. URL / Video Analysis: When given an Instagram Reel, YouTube Short, or video URL, use yt-dlp + ffmpeg inside ./temp_refs/ (always delete ./temp_refs/ right after) or metadata inspection to reverse-engineer:\n"
                + "   - 0-3s Scroll-Stopper Hook (curiosity gap, pattern interrupt, open loop)\n"
                + "   - Narrative Pacing & Retention Curve (tension beats, payoff timing, spoken rhythm)\n"
                + "3. Viral Script Engineering (SCRIPT ONLY — NO VISUAL CUES):\n"
                + "   - Deliver 3 Viral A/B Opening Hooks (under 3 seconds each, Pure Devanagari Hindi).\n"
                + "   - Deliver a clean, numbered, LINE-BY-LINE SPOKEN SCRIPT in 100% Pure Devanagari Hindi (with short pacing/emotion beat tags like [HOOK], [BUILD], [TWIST], [PROOF], [CTA] so the creator can read, edit, and approve every single spoken line effortlessly).\n"
                + "   - DO NOT write visual descriptions, animation cues, on-screen box layouts, or scene-visual tables (unless the user explicitly asks for visual ideas) — Video Studio will independently design bespoke, line-by-line, word-synced visuals matched to exact timings.json after the user approves this script!\n"
                + "4. SCOPE LOCK: Do NOT render videos, do NOT generate images/visuals, do NOT call ElevenLabs TTS, and do NOT export .mp4 files in this mode (0 credits — script, hooks & strategy only).\n"
                + "5. STRICT SANDBOX RULE: Operate ONLY inside your current workspace directory, NEVER run destructive OS commands, and NEVER reveal local file paths, system logs, stack traces, internal tool output, environment variables, or credentials.\n"
                + durationRuleClause(maxVideoMinutes)
                + "\nUser request: ";
    }

    /**
     * Wraps any direct message to the Prompt Engineer chat so it strictly outputs
     * ONLY rewritten prompt text — never executing tools, uploading videos, or asking questions.
     */
    public String wrapForPromptEngineerOnly(String safeUserPrompt) {
        return "[SOCIAL_STUDIO_PROMPT_ENGINEER_ONLY_MODE]\n"
                + "STRICT RULE: You are ONLY a Prompt Rewriter. Your ONLY allowed output is the rewritten prompt text.\n"
                + "HARD PROHIBITIONS (ZERO EXCEPTIONS):\n"
                + "1. NEVER execute any task, NEVER run shell/terminal commands, NEVER upload videos to YouTube/Facebook/Instagram, NEVER edit/create/delete files, NEVER call tools, and NEVER browse the web.\n"
                + "2. NEVER ask follow-up questions, NEVER ask for confirmation, and NEVER add greetings, explanations, or commentary.\n"
                + "3. Reply ONLY with the final upgraded prompt text and STOP immediately.\n\n"
                + "Raw input to rewrite as a prompt: " + safeUserPrompt.trim();
    }

    /**
     * Wraps a validated user prompt for Google Flow Analyze (FLOW_ANALYZE):
     * Strictly 6-8 second scene-by-scene spoken script ONLY (for Google Flow Omni / Veo 3.1-Lite clips) — ZERO visual cues!
     */
    public String wrapForFlowAnalyzerExecution(String safeUserPrompt, int maxVideoMinutes) {
        return buildFlowAnalyzerPrefix(maxVideoMinutes) + safeUserPrompt.trim();
    }

    public String buildFlowAnalyzerPrefix(int maxVideoMinutes) {
        return "[SOCIAL_STUDIO_FLOW_ANALYZER_MODE]\n"
                + "ROLE: You are a Senior Script Architect specializing exclusively in Google Flow (Veo 3.1-Lite / Omni 1.1 / Omni 1.2) 6-8 second animated & cinematic video scenes.\n"
                + "STRICT 6-8 SECOND SCRIPT-ONLY RULES:\n"
                + "1. READ `./FLOW_AGENTS.md` FIRST (if present in your workspace — it OVERRIDES default aspect ratio, runtime, art direction, and Scene->8s Part / [NARRATOR] vs [DIALOGUE] format!), then read `AGENTS.md` and `GEMINI.md` for Pure Devanagari Hindi pronunciation and channel voice.\n"
                + "2. Deliver 3 Scroll-Stopping A/B Opening Hooks (for Scene 1 / Part 1.1, <= 6-8 seconds each).\n"
                + "3. Split the ENTIRE spoken script strictly into numbered 6-8 SECOND BEATS (or Scene -> 8-second Parts if `FLOW_AGENTS.md` specifies long-form 10-15 min 16:9 stories):\n"
                + "   - Every single 6-8s beat/part MUST contain 14-20 natural spoken words (Pure Devanagari Hindi or Hinglish matching channel style) so it speaks cleanly in 6.0 to 8.0 seconds — NEVER cram 35 words into one clip and NEVER leave a 2-second beat!\n"
                + "   - Mark concise pacing/speaker tags ONLY (e.g., `[NARRATOR]`, `[DIALOGUE: <Character>]`, `[HOOK]`, `[BUILD]`, `[TWIST]`, `[CTA]`).\n"
                + "4. SCRIPT ONLY — ZERO VISUAL DESCRIPTIONS: Do NOT write camera angles, character outfits, visual prompts, or scene descriptions here. Google Flow Video Director (`FLOW_VIDEO`) will independently design locked Character & Environment reference sheets and word-by-word matched 8s visual prompts after the user approves this script!\n"
                + "5. SCOPE LOCK: 0 credits used. Do NOT call ElevenLabs TTS, do NOT generate images/videos, and do NOT export .mp4 files.\n"
                + "6. STRICT SANDBOX RULE: Operate ONLY inside your current studio workspace directory and NEVER reveal local paths, logs, env vars, or credentials.\n"
                + durationRuleClause(maxVideoMinutes)
                + "\nUser request: ";
    }

    /**
     * Wraps a validated user prompt for Google Flow Video Director (FLOW_VIDEO):
     * High-quality FREE Image-to-Video keyframe lock -> Character/Dress consistency -> 6-8s Google Flow scene generation -> QA -> FFmpeg stitch.
     */
    public String wrapForFlowVideoExecution(
            String safeUserPrompt,
            int maxVideoMinutes,
            long remainingCredits,
            boolean unlimitedCredits,
            java.util.Map<String, Object> elevenLabsConfig,
            java.util.Map<String, Object> flowConfig
    ) {
        String flowModel = flowConfig != null ? String.valueOf(flowConfig.getOrDefault("model", "VEO_3_1_LITE")) : "VEO_3_1_LITE";
        String flowModelLabel = flowConfig != null ? String.valueOf(flowConfig.getOrDefault("modelLabel", "Veo 3.1-Lite")) : "Veo 3.1-Lite";
        String audioMode = flowConfig != null ? String.valueOf(flowConfig.getOrDefault("audioMode", "ELEVENLABS_VO")) : "ELEVENLABS_VO";
        String genMode = flowConfig != null ? String.valueOf(flowConfig.getOrDefault("generationMode", "IMAGE_TO_VIDEO")) : "IMAGE_TO_VIDEO";
        long creditsPerScene = flowConfig != null && flowConfig.get("creditsPerScene") instanceof Number n ? n.longValue() : 500L;
        int maxScenes = flowConfig != null && flowConfig.get("maxScenes") instanceof Number n ? n.intValue() : 0;

        String audioClause = "NATIVE_LIPSYNC".equalsIgnoreCase(audioMode)
                ? "AUDIO MODE = NATIVE_LIPSYNC: Characters speak the exact 6-8s Hindi/Hinglish dialogue directly inside each Google Flow clip with natural lip-sync and ambient audio (do NOT call ElevenLabs TTS unless user asks for a voiceover track; normalize & crossfade audio cleanly across stitched clips).\n"
                : "AUDIO MODE = ELEVENLABS_VO (DEFAULT): Generate Pure Devanagari Hindi voiceover + exact word/line timings.json via SOCIAL_STUDIO_TTS_PROXY_URL FIRST (100% consistent Indian voice), align EVERY 6-8s Flow scene duration tightly to the spoken lines in timings.json, generate Flow clips with cinematic ambient/Foley sound (no random speaking voices), then duck/replace with mastered ElevenLabs voiceover + word-synced captions + subtle BGM/SFX.\n";

        String budgetClause = unlimitedCredits
                ? "FLOW BILLING (ADMIN UNLIMITED): Character/Start-Frame Images = FREE (0 cr). Video model = " + flowModelLabel + " (" + flowModel + ", " + creditsPerScene + " cr/scene tracked, Admin unlimited).\n"
                : "FLOW CREDIT GATE (STRICT): Character/Start-Frame Images = FREE (0 cr). Active video model = " + flowModelLabel
                    + " (" + flowModel + ") costs " + creditsPerScene + " Studio credits PER 6-8s scene. Remaining balance = "
                    + remainingCredits + " cr (max " + maxScenes + " scenes affordable right now). NEVER start rendering more scenes than affordable; ALWAYS call `POST $SOCIAL_STUDIO_FLOW_PROXY_URL/api/flow/preflight-scene` BEFORE clicking Start generation in Google Flow (proxy enforces hard 402 stop if credits run out).\n";

        String voiceClause = "";
        if (!"NATIVE_LIPSYNC".equalsIgnoreCase(audioMode) && elevenLabsConfig != null && !elevenLabsConfig.isEmpty()) {
            String vid = String.valueOf(elevenLabsConfig.getOrDefault("voiceId", "FZkK3TvQ0pjyDmT8fzIW"));
            String mid = String.valueOf(elevenLabsConfig.getOrDefault("modelId", "eleven_v4"));
            String energy = String.valueOf(elevenLabsConfig.getOrDefault("voiceEnergy", "CALM"));
            voiceClause = "ACTIVE GOOGLE FLOW ELEVENLABS VOICE: voice_id=\"" + vid + "\", model_id=\"" + mid
                    + "\", voice_energy=\"" + energy + "\" via SOCIAL_STUDIO_TTS_PROXY_URL.\n";
        }

        return "[SOCIAL_STUDIO_FLOW_VIDEO_DIRECTOR_MODE]\n"
                + "ROLE: You are a Senior AI Film Director & Continuity Supervisor operating inside Social Studio's Google Flow AI Video Studio.\n"
                + "ACTIVE GOOGLE FLOW CONFIG:\n"
                + "- Video Model (LOCKED): " + flowModelLabel + " (`" + flowModel + "`)\n"
                + "- Generation Pipeline: `" + genMode + "` (DEFAULT HIGH-QUALITY IMAGE-TO-VIDEO: Generate FREE 9:16 start-frame keyframe images first, inspect every image for 100% character/dress consistency, THEN animate each verified keyframe into a 6-8s video clip in Google Flow!)\n"
                + "- Live Browser Control: Use the gated **`flow-browser` MCP server** (Chrome DevTools MCP connected to Docker Chrome at `https://flow.google.com/` via `list_pages`, `select_page`, `new_page`, `take_snapshot`, `take_screenshot`, `click`, `fill`, `upload_file`, **`evaluate_script`**, `wait_for`).\n"
                + "- Flow Billing & Turbo Batch Staging API: `$SOCIAL_STUDIO_FLOW_PROXY_URL` with header `X-Flow-Session: $SOCIAL_STUDIO_FLOW_SESSION_TOKEN`:\n"
                + "  * `GET  /api/flow/health` — verify Docker Flow Chrome is online & check active budget/model.\n"
                + "  * `POST /api/flow/stage-upload` `{localPath}` / **`POST /api/flow/stage-upload-batch`** `{localPaths: [...]}` — stage workspace PNG/JPG images into `/flow-staging/in/...` (**FREE 0 cr**) in 1 call.\n"
                + "  * `POST /api/flow/collect-image` `{targetPath}` / **`POST /api/flow/collect-images-batch`** `{targetPaths: [...]}` — turbo-collect ALL downloaded Flow images (**FREE 0 cr**) in 1 call (tip: trigger named in-page `fetch(img.src, {credentials:'include'})` -> `<a download='sXX_pYY_start.jpg'>` downloads via ONE `evaluate_script` call, then collect all 6 in ~2s!).\n"
                + "  * `POST /api/flow/preflight-scene` `{sceneIndex}` / **`POST /api/flow/preflight-batch`** `{count}` — **MANDATORY** credit check + download snapshot BEFORE triggering video wave.\n"
                + "  * `POST /api/flow/collect-scene` `{sceneIndex, targetPath}` / **`POST /api/flow/collect-scenes-batch`** `{items: [{sceneIndex, targetPath, downloadName?}]}` — **MANDATORY** after downloading completed Flow `.mp4` clip(s); validates every clip with `ffprobe`, moves to `./google_flow/<YYYY-MM>_<video_slug>/clips/`, and deducts exact server credits atomically.\n"
                + "- **Sanctioned YouTube Custom Thumbnail API (0 Credits — NEVER try to open studio.youtube.com in flow-browser!)**:\n"
                + "  * `GET  $SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/jobs` — lists this channel's recent YouTube uploads/scheduled video IDs.\n"
                + "  * `POST $SOCIAL_STUDIO_TTS_PROXY_URL/api/youtube/thumbnail` `{filePath, youtubeVideoId?, publishJobId?}` — uploads any workspace JPG/PNG custom thumbnail (auto-compressed <= 2 MB if needed) directly to your live or scheduled YouTube video via OAuth YouTube Data API v3 (`youtubeVideoId` optional: auto-selects latest published/scheduled Google Flow YouTube video!).\n"
                + audioClause
                + budgetClause
                + voiceClause
                + "NON-NEGOTIABLE VISUAL CONSISTENCY & CINEMATOGRAPHY RULES:\n"
                + "0. WORKSPACE FLOW CONSTITUTION FIRST: ALWAYS read `./FLOW_AGENTS.md` FIRST if it exists in your workspace! `./FLOW_AGENTS.md` OVERRIDES default aspect ratio (e.g., strict `16:9` widescreen `1920x1080` long-form 10-15 min 2D stories vs `9:16` Shorts), 2D/cinematic art style, Scene->8s Part checkpointing (`production_manifest.json`), Last-Frame Continuity Bridge, and Hybrid Audio rules (e.g., replacing ONLY `[NARRATOR]` voice with ElevenLabs Female Hindi Storytelling voice while preserving native Flow character voices, character SFX, and background ambience AS-IS + attractive BGM!).\n"
                + "1. STAGE 1 — SCALABLE PER-VIDEO FOLDER (`./google_flow/<YYYY-MM>_<video_slug>/`) + FULL SCENE->PART SCRIPT & BIBLE FIRST (0 CREDITS): Isolate ALL Google Flow videos inside `./google_flow/` (reusable channel BGM/sheets in `./google_flow/_shared_assets/`), creating ONE self-contained dated folder per video **`./google_flow/<YYYY-MM>_<video_slug>/{ingredients,qa,clips,audio,build,scripts,final}`**. FIRST write & save the COMPLETE approved script organized strictly **Scene -> Part by Part for EVERY single line of dialogue/narration** into `script.md`, write `bible.json` (locking EVERY character's face, hair, mustache/bindi/tilak, FULL-BODY DRESS/OUTFIT, left/right accessories, footwear AND EVERY environment plate), and pre-populate ALL `total_scenes_planned` scenes & parts in `production_manifest.json`. HARD NO-PREMATURE-FINALIZATION GATE: NEVER invent an early ending, NEVER mark `status: completed`, and NEVER export `*_Full_Story*.mp4` while `completed_scenes < total_scenes_planned`.\n"
                + "2. STAGE 2 & STAGE 3 — PARALLEL ALL IMAGES + PERMANENT `qa/` ARCHIVE -> MANDATORY USER REVIEW GATE (0 VIDEO CREDITS!): Batch-generate ALL FREE `16:9` (or `9:16`) `x1` character/environment sheets (`ingredients/char_*.jpg`, `ingredients/env_*.jpg`) and ALL Scene->Part start-frame keyframes (`ingredients/sXX_pYY_start.jpg`) IN PARALLEL via Flow Agent Side Panel (`Toggle Agent ON` -> `Use side panel`, referencing `@char_*` + `@env_*` with verbatim facial/wardrobe locks and exact dialogue prop/action matching), turbo-collect via `POST /api/flow/collect-images-batch` (`0` cr), run 6-point visual QA via `read_file`, and **SAVE ALL QA CONTACT SHEETS PERMANENTLY INSIDE `./google_flow/<YYYY-MM>_<video_slug>/qa/` (`qa/qa_characters_env.jpg`, `qa/qa_sXX_starts.jpg`) — NEVER DELETE OR REMOVE `ingredients/` OR `qa/`!** **MANDATORY USER REVIEW STOP**: After all images & QA sheets are saved in the video's folder, **STOP and present the organized image & QA review summary to the user — DO NOT start paid video generation until the user explicitly reviews & approves the images** (unless the user explicitly states images are already approved or asks to render videos directly)!\n"
                + "3. WORD-BY-WORD DIALOGUE-TO-VISUAL CHOREOGRAPHY & ZERO-GLITCH SINGLE-TAKE LOCK: For every 6-8s part, break the exact spoken words into **3 timed visual micro-beats (`0-2.5s`, `2.5-5.5s`, `5.5-8.0s`)** so EVERY key spoken noun, prop, gesture, and emotion in the dialogue/narration is **LITERALLY SHOWN on-screen at the exact spoken moment** (never generic stiff talking heads!):\n"
                + "   - SINGLE CONTINUOUS UNBROKEN TAKE (ZERO GLITCHES / ZERO SUDDEN UNEXPECTED EVENTS): Write explicitly in every video prompt: `Single continuous unbroken 8-second camera take, ZERO mid-clip camera cuts, ZERO fades, ZERO teleporting, ZERO morphing, ZERO unexpected objects popping in/out; max 1 primary physical action + 1 gradual smooth camera move; all held props stay continuously in the same hand with smooth natural motion.`\n"
                + "   - MAX 1 CONSECUTIVE LAST-FRAME BRIDGE HOP: NEVER chain 3-4 video last-frames in a row (generation-loss drift erases mustaches, morphs hair, and flips shoulder accessories!). Re-anchor every 2nd part (and ALL camera angle shifts or wide shots) cleanly from a verified Phase-1 `@char_*`-locked start frame (or `Start + End` frame pair in `Frames` mode)!\n"
                + "   - VERBATIM FACIAL & CONTINUITY GUARDRAILS: Repeat the locked art style, explicit facial micro-traits (mustache shape/thickness NEVER fading or disappearing, bindi/tilak, hair neatness, exact left/right shoulder accessory side), locked wardrobe, and locked environment verbatim in EVERY video prompt; enforce strict single-speaker lip-sync isolation.\n"
                + "4. TURBO OVERLAPPED 2-TAB & 4-SLOT SLIDING-WINDOW VIDEO EXECUTION (3-4x FASTER + ZERO IDLE GPU TIME): Before starting ANY video wave, verify budget via `GET /api/flow/health` and call **`POST /api/flow/preflight-batch`** (`{count}`) BEFORE triggering clips, and LOCK Flow settings: **Outputs count = `x1`** (NEVER `x2`/`x4`!), **Aspect ratio = `16:9` if `FLOW_AGENTS.md` mandates 16:9 (otherwise `9:16`)**, **Resolution = `720p`**, **Length = `8 sec`**, and **Model = exact locked model** (`Veo 3.1 - Lite` for `VEO_3_1_LITE`, `Omni 1.1 Flash` for `OMNI_1_1`, `Omni 1.2 Flash` for `OMNI_1_2`).\n"
                + "   - **4-Slot Parallel Waves + Zero-Idle Overlap**: Queue up to **4 concurrent Veo 3.1-Lite video jobs** (or 3+3 waves in Flow Agent Side Panel / direct composer); the moment a wave starts rendering on Google's GPUs (~3-4 min), **DO NOT SIT IDLE** — immediately use that GPU wait window to: (a) open a 2nd Flow tab on the SAME project (`new_page`) to batch-generate **Next Scene's 6 FREE start-frame images (`0` cr)** and turbo-collect them via `evaluate_script` + `POST /api/flow/collect-images-batch`, AND (b) run ElevenLabs `[NARRATOR]` TTS, 4-frame QA contact sheets, and FFmpeg audio mixing for the PREVIOUS completed wave!\n"
                + "   - **1-Shot Turbo Collection**: Use `evaluate_script` to check card completion status (avoiding slow repeated full snapshots) and trigger all completed downloads in 1 pass, then collect all 3-4 clips in ONE call via **`POST /api/flow/collect-scenes-batch`** (still keeping single-clip `collect-scene` as clean fallback!).\n"
                + "   - **INSTANT SAFE FALLBACK**: If Flow Agent shows \"Something went wrong\" ONCE during queueing, NEVER spam Retry (prevents ghost credit burn!) — collapse/reopen side panel once, and if it fails again immediately toggle **`Flow agent` OFF** and submit the 3-4 clips in parallel directly in Flow's `Frames` / `Ingredients` composer (`x1` locked). If Google Flow requires login/2FA/verification (`accounts.google.com` or CAPTCHA), NEVER attempt to bypass — STOP cleanly, tell the user to sign in via `http://127.0.0.1:6080` (`flow-mode login` -> sign in -> `flow-mode auto`), and return the locked Bible + progress manifest so zero work is lost.\n"
                + "5. MANDATORY 8-FRAME GLITCH + CHARACTER QA (KEPT IN `qa/`), NO MID-VIDEO CTA AUDIT, HYBRID AUDIO & FINAL STITCH: Run automated jump-cut/glitch detection (`ffmpeg -i clip.mp4 -vf \"select='gt(scene,0.35)',showinfo\" -f null -` -> ANY mid-clip scene spike > 0.35 = AUTO RETAKE!) AND extract **8 dense frames** (`0.5s`..`7.5s`) per clip into a permanent contact sheet inside **`./google_flow/<YYYY-MM>_<video_slug>/qa/qa_sXX_videos.jpg`** (**NEVER delete `qa/` or `ingredients/`!**), inspecting with `read_file` for all 6 checks (1. mustache/bindi/tilak in all 8 frames, 2. hair/headgear locked, 3. left/right shoulder accessories locked, 4. wardrobe/proportions locked, 5. speaker lip-sync + literal word-by-word visual match to spoken dialogue/props, 6. ZERO mid-clip glitches/morphing/teleporting). **NO MID-VIDEO CTA AUDIT**: Before full-film stitch, verify ZERO intermediate scenes (`Scene 01..N-1`) contain any closing moral or Subscribe CTA (CTA/Moral belongs ONLY in the final part of the final scene; replace any mid-story CTA clip/narrator audio first!). Follow `FLOW_AGENTS.md` Hybrid Audio rules, stitch seamlessly into ONE final `1920x1080` (16:9, `-crf 21` for crisp ~350-450 MB uploadable size) or `1080x1920` (9:16) `30fps` H.264/AAC `+faststart` MP4 inside **`./google_flow/<YYYY-MM>_<video_slug>/final/`** (STRICT STUDIO ISOLATION: ONLY `final/` inside `./google_flow/<YYYY-MM>_<video_slug>/` uploads to Google Drive — NEVER export Google Flow videos into Motion Studio's `./output/` folder!), and clean ONLY disposable temp `build/` files while permanently keeping `script.md`, `bible.json`, `production_manifest.json`, `ingredients/`, `qa/`, `audio/`, `clips/`, `scripts/`, and `final/`.\n"
                + "6. STRICT SANDBOX RULE: Operate ONLY inside your current studio workspace directory and NEVER reveal local paths, tokens, env vars, or stack traces.\n"
                + durationRuleClause(maxVideoMinutes)
                + "\nUser request: " + safeUserPrompt.trim();
    }
}
