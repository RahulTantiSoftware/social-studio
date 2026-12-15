package com.socialstudio.server.billing;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.TokenCryptoService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Encrypted per-user vidIQ MCP API key vault (`https://mcp.vidiq.com/mcp`).
 *
 * Security invariants:
 *  - Keys are encrypted at rest with TokenCryptoService (AES-256-GCM).
 *  - UI / REST responses NEVER return the plaintext or encrypted key — only `linked`, `keyHint`, and `linkedAt`.
 *  - Worker turns receive only the targeted conversation owner's decrypted key inside the child process env.
 */
@Service
public class VidiqConfigService {

    private static final Logger log = LoggerFactory.getLogger(VidiqConfigService.class);
    private static final Pattern VALID_KEY_PATTERN = Pattern.compile("^[A-Za-z0-9_.-]{16,200}$");

    public record UpdateVidiqConfigInput(String apiKey, Boolean verify) {}

    public record VidiqVerifyResult(
            boolean verified,
            String error,
            String balanceSummary,
            String channelsSummary
    ) {}

    public record LinkVidiqResult(
            User user,
            VidiqVerifyResult verification
    ) {}

    private final UserRepository userRepository;
    private final TokenCryptoService tokenCryptoService;
    private final ObjectMapper objectMapper;
    private final String mcpUrl;
    private final HttpClient httpClient;

    @Autowired
    public VidiqConfigService(
            UserRepository userRepository,
            TokenCryptoService tokenCryptoService,
            ObjectMapper objectMapper,
            @Value("${app.vidiq.mcp-url:https://mcp.vidiq.com/mcp}") String mcpUrl
    ) {
        this.userRepository = userRepository;
        this.tokenCryptoService = tokenCryptoService;
        this.objectMapper = objectMapper;
        this.mcpUrl = (mcpUrl != null && !mcpUrl.isBlank()) ? mcpUrl.trim() : "https://mcp.vidiq.com/mcp";
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(8))
                .build();
    }

    public static String normalizeAndValidateKey(String rawKey) {
        if (rawKey == null || rawKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "vidIQ API key cannot be empty");
        }
        String clean = rawKey.trim();
        if (clean.regionMatches(true, 0, "Bearer ", 0, 7)) {
            clean = clean.substring(7).trim();
        }
        if (!clean.startsWith("vidiq_") || !VALID_KEY_PATTERN.matcher(clean).matches()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid vidIQ API key format. Paste your key starting with vidiq_ from vidIQ API Keys."
            );
        }
        return clean;
    }

    public static String maskKeyHint(String rawKey) {
        if (rawKey == null || rawKey.isBlank()) return null;
        String clean = rawKey.trim();
        if (clean.length() <= 12) return "vidiq_••••";
        int prefixLen = Math.min(8, clean.length() - 4);
        return clean.substring(0, prefixLen) + "••••" + clean.substring(clean.length() - 4);
    }

    @Transactional
    public User linkUserKey(String userId, String rawApiKey, boolean verifyLive) {
        return linkUserKeyWithVerification(userId, rawApiKey, verifyLive).user();
    }

    @Transactional
    public LinkVidiqResult linkUserKeyWithVerification(String userId, String rawApiKey, boolean verifyLive) {
        String cleanKey = normalizeAndValidateKey(rawApiKey);
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        VidiqVerifyResult verification = new VidiqVerifyResult(!verifyLive, null, null, null);
        if (verifyLive) {
            verification = verifyRemoteKey(cleanKey);
            if (!verification.verified()) {
                String msg = verification.error() != null && !verification.error().isBlank()
                        ? verification.error()
                        : "vidIQ rejected this API key. Please generate a fresh key at vidIQ -> API Keys.";
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
            }
        }

        user.setVidiqApiKeyEnc(tokenCryptoService.encrypt(cleanKey));
        user.setVidiqApiKeyHint(maskKeyHint(cleanKey));
        user.setVidiqLinkedAt(Instant.now());
        User saved = userRepository.save(user);
        return new LinkVidiqResult(saved, verification);
    }

    @Transactional
    public User unlinkUserKey(String userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        user.setVidiqApiKeyEnc(null);
        user.setVidiqApiKeyHint(null);
        user.setVidiqLinkedAt(null);
        return userRepository.save(user);
    }

    public String resolveWorkerKeyOrNull(User user) {
        if (user == null || !user.isVidiqLinked()) {
            return null;
        }
        try {
            String decrypted = tokenCryptoService.decrypt(user.getVidiqApiKeyEnc());
            if (decrypted == null || decrypted.isBlank()) {
                return null;
            }
            return decrypted.trim();
        } catch (Exception e) {
            log.warn("Failed to decrypt vidIQ key for user {}: {}", user.getUsername(), e.getMessage());
            return null;
        }
    }

    public Map<String, Object> buildUserVidiqPayload(User user, boolean workerOnline) {
        Map<String, Object> out = new LinkedHashMap<>();
        boolean linked = user != null && user.isVidiqLinked();
        out.put("targetUserId", user != null ? user.getId() : null);
        out.put("channelName", user != null ? user.getChannelName() : null);
        out.put("username", user != null ? user.getUsername() : null);
        out.put("linked", linked);
        out.put("keyHint", linked ? user.getVidiqApiKeyHint() : null);
        out.put("linkedAt", linked && user.getVidiqLinkedAt() != null ? user.getVidiqLinkedAt().toString() : null);
        out.put("workerOnline", workerOnline);
        return out;
    }

    public VidiqVerifyResult verifyStoredUserKey(User user) {
        String key = resolveWorkerKeyOrNull(user);
        if (key == null) {
            return new VidiqVerifyResult(false, "No vidIQ API key linked for this channel.", null, null);
        }
        return verifyRemoteKey(key);
    }

    public VidiqVerifyResult verifyRemoteKey(String rawKey) {
        try {
            Map<String, Object> initReq = Map.of(
                    "jsonrpc", "2.0",
                    "id", 1,
                    "method", "initialize",
                    "params", Map.of(
                            "protocolVersion", "2024-11-05",
                            "capabilities", Map.of(),
                            "clientInfo", Map.of("name", "social-studio-verify", "version", "1.0.0")
                    )
            );
            HttpResponse<String> initRes = sendMcpPost(rawKey, null, initReq);
            if (initRes.statusCode() == 401 || initRes.statusCode() == 403) {
                return new VidiqVerifyResult(
                        false,
                        "vidIQ rejected this API key (HTTP " + initRes.statusCode() + "). Check your key and try again.",
                        null,
                        null
                );
            }
            if (initRes.statusCode() < 200 || initRes.statusCode() >= 300) {
                return new VidiqVerifyResult(
                        false,
                        "vidIQ MCP returned HTTP " + initRes.statusCode() + ".",
                        null,
                        null
                );
            }

            String sessionId = initRes.headers().firstValue("mcp-session-id").orElse(null);

            // Call two 0-credit diagnostic tools to retrieve balance & connected channels safely
            String rawBalance = callZeroCreditTool(rawKey, sessionId, 2, "vidiq_balance");
            String rawChannels = callZeroCreditTool(rawKey, sessionId, 3, "vidiq_user_channels");

            return new VidiqVerifyResult(
                    true,
                    null,
                    formatBalanceSummary(rawBalance),
                    formatChannelsSummary(rawChannels)
            );
        } catch (Exception e) {
            log.warn("vidIQ MCP verification error: {}", e.getMessage());
            return new VidiqVerifyResult(
                    false,
                    "Unable to verify with vidIQ MCP right now (" + e.getMessage() + ").",
                    null,
                    null
            );
        }
    }

    private String callZeroCreditTool(String rawKey, String sessionId, int id, String toolName) {
        try {
            Map<String, Object> req = Map.of(
                    "jsonrpc", "2.0",
                    "id", id,
                    "method", "tools/call",
                    "params", Map.of("name", toolName, "arguments", Map.of())
            );
            HttpResponse<String> res = sendMcpPost(rawKey, sessionId, req);
            if (res.statusCode() < 200 || res.statusCode() >= 300) return null;
            JsonNode rpc = parseMcpPayload(res.body());
            if (rpc == null || rpc.has("error")) return null;
            JsonNode content = rpc.path("result").path("content");
            if (content.isArray() && !content.isEmpty()) {
                StringBuilder sb = new StringBuilder();
                for (JsonNode item : content) {
                    String txt = item.path("text").asText("");
                    if (!txt.isBlank()) {
                        if (!sb.isEmpty()) sb.append("\n");
                        sb.append(txt.trim());
                    }
                }
                return sb.isEmpty() ? null : sb.toString();
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    private HttpResponse<String> sendMcpPost(String rawKey, String sessionId, Map<String, Object> payload) throws Exception {
        String json = objectMapper.writeValueAsString(payload);
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(mcpUrl))
                .timeout(Duration.ofSeconds(10))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json, text/event-stream")
                .header("Authorization", "Bearer " + rawKey)
                .POST(HttpRequest.BodyPublishers.ofString(json));
        if (sessionId != null && !sessionId.isBlank()) {
            builder.header("mcp-session-id", sessionId);
        }
        return httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private JsonNode parseMcpPayload(String rawBody) {
        if (rawBody == null || rawBody.isBlank()) return null;
        String trimmed = rawBody.trim();
        try {
            if (trimmed.startsWith("{")) {
                return objectMapper.readTree(trimmed);
            }
            String[] lines = trimmed.split("\\r?\\n");
            for (String line : lines) {
                if (line.startsWith("data:")) {
                    String data = line.substring(5).trim();
                    if (data.startsWith("{")) {
                        return objectMapper.readTree(data);
                    }
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private String formatBalanceSummary(String rawText) {
        if (rawText == null || rawText.isBlank()) return null;
        try {
            JsonNode node = objectMapper.readTree(rawText);
            if (node.has("totalCredits")) {
                long total = node.path("totalCredits").asLong(0);
                String reset = node.path("renewableResetsAt").asText("");
                String suffix = !reset.isBlank() && reset.length() >= 10 ? " • resets " + reset.substring(0, 10) : "";
                return "vidIQ Balance: " + String.format("%,d", total) + " credits available" + suffix;
            }
        } catch (Exception ignored) {}
        return rawText.length() > 160 ? rawText.substring(0, 160) + "..." : rawText;
    }

    private String formatChannelsSummary(String rawText) {
        if (rawText == null || rawText.isBlank()) return null;
        try {
            JsonNode node = objectMapper.readTree(rawText);
            JsonNode arr = node.isArray() ? node : node.path("channels");
            if (arr.isArray() && !arr.isEmpty()) {
                java.util.List<String> names = new java.util.ArrayList<>();
                for (JsonNode ch : arr) {
                    String title = ch.path("title").asText(ch.path("name").asText(""));
                    if (!title.isBlank()) names.add(title.trim());
                }
                if (!names.isEmpty()) {
                    return "YouTube Channel(s): " + String.join(", ", names);
                }
            }
        } catch (Exception ignored) {}
        return rawText.length() > 160 ? rawText.substring(0, 160) + "..." : rawText;
    }
}
