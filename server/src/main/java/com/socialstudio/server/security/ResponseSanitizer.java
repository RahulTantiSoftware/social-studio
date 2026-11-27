package com.socialstudio.server.security;

import org.springframework.stereotype.Service;

import java.util.regex.Pattern;

/**
 * Sanitizes assistant replies and synced transcripts before saving or streaming
 * to mobile operators so only relevant, safe information is shown in chat.
 */
@Service
public class ResponseSanitizer {

    private static final int MAX_VISIBLE_REPLY_CHARS = 1500;

    private static final Pattern SYSTEM_BLOCK = Pattern.compile("(?is)<(SYSTEM_MESSAGE|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>.*?</\\1>");
    private static final Pattern FILE_URI = Pattern.compile("(?i)file:///[^\\s)\\]\"']+");
    private static final Pattern WIN_PATH = Pattern.compile("(?i)[a-z]:\\\\[^\\s)\\]\"',]+");
    private static final Pattern SECRET_TOKEN = Pattern.compile("(?i)(Bearer\\s+[A-Za-z0-9._\\-]{12,}|(sk|ghp|ya29|EAA)[A-Za-z0-9._\\-]{10,}|(password|secret|token)\\s*[:=]\\s*\\S+)");
    private static final Pattern FENCED_CODE = Pattern.compile("(?s)```[a-zA-Z0-9_-]*\\n.*?```");
    private static final Pattern EXCESS_BLANK_LINES = Pattern.compile("\\n{3,}");

    public String sanitizeForChat(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String text = raw;
        text = SYSTEM_BLOCK.matcher(text).replaceAll("");
        text = SECRET_TOKEN.matcher(text).replaceAll("[redacted]");
        text = FILE_URI.matcher(text).replaceAll("[file]");
        text = WIN_PATH.matcher(text).replaceAll("[local-path]");
        // Collapse large code blocks in operator chat to keep replies focused & clean
        text = FENCED_CODE.matcher(text).replaceAll("[code omitted for chat]");
        text = EXCESS_BLANK_LINES.matcher(text).replaceAll("\n\n").trim();

        if (text.length() > MAX_VISIBLE_REPLY_CHARS) {
            text = text.substring(0, MAX_VISIBLE_REPLY_CHARS).trim() + "…";
        }
        return text;
    }

    public String sanitizeStreamChunk(String delta) {
        if (delta == null || delta.isEmpty()) return "";
        String clean = SECRET_TOKEN.matcher(delta).replaceAll("[redacted]");
        clean = FILE_URI.matcher(clean).replaceAll("[file]");
        clean = WIN_PATH.matcher(clean).replaceAll("[local-path]");
        return clean;
    }
}
