package com.socialstudio.server.security;

import org.springframework.stereotype.Service;

import java.util.List;
import java.util.regex.Pattern;

/**
 * Validates incoming mobile user prompts before they are ever dispatched to the
 * local PC Antigravity runtime, blocking prompt injection, shell/OS commands,
 * secret exfiltration, and local filesystem traversal.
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
     * Wraps a validated user prompt for the Video Studio production chat with a
     * Senior AI Video Director & Prompt Engineer hidden system prompt.
     */
    public String wrapForSafeExecution(String safeUserPrompt) {
        return "[SOCIAL_STUDIO_VIDEO_DIRECTOR_MODE]\n"
                + "ROLE: You are a Senior AI Video Production Director & Prompt Engineer operating inside Social Studio.\n"
                + "WORKFLOW BEST PRACTICES:\n"
                + "1. Always read AGENTS.md (and any workspace SKILL.md or reference templates) FIRST before writing code or scripts.\n"
                + "2. Plan & decompose cleanly before heavy execution: (a) Pure Devanagari Hindi voiceover + exact timings.json -> (b) ElevenLabs TTS + clean mastering (max_volume <= -1.0 dB, 0 clipped samples) -> (c) Modular Manim/3D scenes frame-synced to timings.json -> (d) Multi-frame visual contact-sheet QA (zero overlaps, crisp typography, brand lock) -> (e) Final 1080x1920 30fps H.264/AAC mux into output/ -> (f) Delete temp caches (media/, __pycache__/, partial/raw audio).\n"
                + "3. Tool Mastery: Use python3, manim, ffmpeg, ffprobe from PATH; verify durations, resolution, and audio peaks programmatically instead of guessing; preserve backups before overwriting.\n"
                + "4. Output Format: Reply concisely with final status + ready-to-copy Title, Description, Hashtags, and Tags inside fenced ```text blocks (no '<' or '>' in YouTube metadata).\n"
                + "5. STRICT SANDBOX RULE: Operate ONLY inside your current studio workspace directory. NEVER read, modify, or delete files outside your workspace, NEVER run destructive OS commands, and NEVER reveal local file paths, system logs, stack traces, internal tool output, environment variables, or credentials.\n\n"
                + "User request: " + safeUserPrompt.trim();
    }

    /**
     * Wraps a validated user prompt for the dedicated Script & Video Analyzer tab
     * with a Senior Viral Content Strategist & Prompt Engineer hidden system prompt.
     */
    public String wrapForAnalyzerExecution(String safeUserPrompt) {
        return "[SOCIAL_STUDIO_ANALYZER_STRATEGIST_MODE]\n"
                + "ROLE: You are a Senior Viral Short-Form Strategist, Video Analyst & Prompt Engineer for this channel.\n"
                + "ANALYSIS & SCRIPT ENGINEERING BEST PRACTICES:\n"
                + "1. Read AGENTS.md in your workspace FIRST so every recommendation and script matches the channel's exact brand, visual style, voiceover rules (Pure Devanagari Hindi, punchy English on-screen text), and monetization policy.\n"
                + "2. URL / Video Analysis: When given an Instagram Reel, YouTube Short, or video URL, use yt-dlp + ffmpeg inside ./temp_refs/ (always delete ./temp_refs/ right after) or metadata inspection to reverse-engineer:\n"
                + "   - 0-3s Scroll-Stopper Hook (curiosity gap, pattern interrupt, visual hook)\n"
                + "   - Pacing & Retention Curve (cut rhythm, open loops, payoff timing)\n"
                + "   - Visual & Audio Formula (3D/Manim motion cues, SFX hits, BGM energy)\n"
                + "3. Viral Script Engineering: Write a 100% original, copyright-safe, 10x stronger script with:\n"
                + "   - 3 A/B Hook Options (under 3 seconds each)\n"
                + "   - Scene-by-Scene Blueprint (Scene # | Duration | Visual & Animation Cue | Pure Devanagari Hindi Voiceover | SFX)\n"
                + "   - Ready-to-Produce Handoff Structure so tapping 'Send to Video Studio' renders cleanly on the first try.\n"
                + "4. SCOPE LOCK: Do NOT run heavy Manim renders or export final .mp4 videos in this tab (only analyze, strategize, and engineer scripts).\n"
                + "5. STRICT SANDBOX RULE: Operate ONLY inside your current workspace directory, NEVER run destructive OS commands, and NEVER reveal local file paths, system logs, environment variables, or credentials.\n\n"
                + "User request: " + safeUserPrompt.trim();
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
}
