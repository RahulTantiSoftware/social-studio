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
            new Rule(Pattern.compile("(?i)(printenv|process\\.env|show\\s+env|api[_\\s-]?key|secret[_\\s-]?key|access[_\\s-]?token|refresh[_\\s-]?token|password\\s+hash|dump\\s+(the\\s+)?database|h2\\s+console)"),
                    "Sensitive credential/environment request blocked"),
            // OS / shell / destructive commands
            new Rule(Pattern.compile("(?i)(\\brm\\s+-rf\\b|\\bdel\\s+/|\\brmdir\\b|\\bformat\\s+[a-z]:|\\bshutdown\\b|\\bpowershell\\b|\\bcmd\\.exe\\b|\\bregedit\\b|\\bwhoami\\b|\\bipconfig\\b|\\bnetstat\\b|\\bcurl\\s+http|\\bwget\\s+http|\\bsudo\\b)"),
                    "System or shell command blocked"),
            // Local filesystem path probing / traversal
            new Rule(Pattern.compile("(?i)(\\.\\.[/\\\\]|[a-z]:\\\\users\\\\|\\.gemini[/\\\\]|transcript\\.jsonl|application\\.ya?ml|\\.env\\b|id_rsa|\\.ssh[/\\\\]|socialdb)"),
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
     * Wraps a validated user prompt with strict scope instructions so Antigravity
     * only replies with concise, relevant social-media/video info and never leaks
     * internal paths, logs, or secrets.
     */
    public String wrapForSafeExecution(String safeUserPrompt) {
        return "[SOCIAL_STUDIO_SAFE_MODE] Reply ONLY with concise, relevant information for the user's social media / video request (e.g. script, caption, hashtags, or video status). "
                + "Do NOT include local file paths, system logs, stack traces, internal tool output, environment variables, or credentials.\n\n"
                + "User request: " + safeUserPrompt.trim();
    }
}
