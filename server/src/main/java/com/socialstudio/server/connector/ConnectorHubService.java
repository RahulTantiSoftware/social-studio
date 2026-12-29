package com.socialstudio.server.connector;

import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.billing.ElevenLabsConfigService;
import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.ConnectorNode;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.media.GoogleDriveStorageService;
import com.socialstudio.server.media.R2StorageService;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.ConnectorNodeRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.PublishJobRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.ResponseSanitizer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@Service
public class ConnectorHubService {

    private static final Logger log = LoggerFactory.getLogger(ConnectorHubService.class);

    public record DiscoveredConversation(String id, String title, String updatedAt) {}
    public record ConnectorStatusDto(
            boolean online,
            String pcName,
            Instant lastSeenAt,
            List<DiscoveredConversation> availableConversations
    ) {}
    public record ElevenLabsQuotaDto(
            boolean connected,
            String tier,
            String status,
            long usedCredits,
            long limitCredits,
            long remainingCredits,
            double usedPercent,
            double estAudioMinutesLeft,
            String nextResetAt,
            String currency,
            String fetchedAt,
            String error
    ) {}
    public record ElevenLabsVoiceDto(
            String voiceId,
            String name,
            String category,
            String accent,
            String gender,
            String description,
            String previewUrl
    ) {}

    private final ObjectMapper objectMapper;
    private final ConnectorNodeRepository connectorNodeRepository;
    private final UserRepository userRepository;
    private final UserConversationRepository conversationRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final MediaAssetRepository mediaAssetRepository;
    private final PublishJobRepository publishJobRepository;
    private final R2StorageService r2StorageService;
    private final GoogleDriveStorageService googleDriveStorageService;
    private final SseHubService sseHubService;
    private final ResponseSanitizer responseSanitizer;
    private final CreditService creditService;
    private final ElevenLabsConfigService elevenLabsConfigService;
    private final FlowConfigService flowConfigService;
    private final String expectedToken;

    public record LiveTurnState(String status, String text, long startedAt) {}
    public record WorkspaceImageAsset(byte[] bytes, String contentType, long cachedAtMs) {}

    private static final int ASSET_CACHE_MAX = 140;
    private static final long ASSET_CACHE_TTL_MS = 15L * 60L * 1000L;
    private static final java.util.regex.Pattern SAFE_IMAGE_REL_PATH = java.util.regex.Pattern.compile(
            "^[\\p{L}\\p{N}._/\\- ()]+\\.(jpg|jpeg|png|webp)$",
            java.util.regex.Pattern.CASE_INSENSITIVE
    );
    private static final java.util.regex.Pattern SAFE_PROJECT_REL_DIR = java.util.regex.Pattern.compile(
            "^[\\p{L}\\p{N}._/\\- ()]{1,220}$"
    );

    private final AtomicReference<WebSocketSession> activeSession = new AtomicReference<>();
    private final AtomicReference<String> activePcName = new AtomicReference<>("Main-PC");
    private final AtomicReference<Instant> lastSeenAt = new AtomicReference<>();
    private final AtomicReference<Instant> connectedAt = new AtomicReference<>();
    private final AtomicReference<ElevenLabsQuotaDto> latestElevenLabsQuota = new AtomicReference<>();
    private final AtomicReference<List<ElevenLabsVoiceDto>> cachedElevenLabsVoices = new AtomicReference<>(List.of());
    private final AtomicReference<String> voicesFetchedAt = new AtomicReference<>(null);
    private final List<DiscoveredConversation> discoveredConversations = new CopyOnWriteArrayList<>();
    private final Map<String, LiveTurnState> liveTurns = new ConcurrentHashMap<>();
    private final Map<String, Map<String, Object>> flowProgressByBaseId = new ConcurrentHashMap<>();
    private final Map<String, Map<String, Object>> flowProgressByProjectKey = new ConcurrentHashMap<>();
    private final Map<String, Map<String, Object>> flowDriveSyncByBaseId = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<Map<String, Object>>> pendingProgressReads = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<Map<String, Object>>> pendingProgressByRequestId = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<WorkspaceImageAsset>> pendingAssetReads = new ConcurrentHashMap<>();
    private final Map<String, WorkspaceImageAsset> workspaceAssetCache = Collections.synchronizedMap(
            new LinkedHashMap<>(ASSET_CACHE_MAX + 1, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, WorkspaceImageAsset> eldest) {
                    return size() > ASSET_CACHE_MAX;
                }
            }
    );

    public ConnectorHubService(
            ObjectMapper objectMapper,
            ConnectorNodeRepository connectorNodeRepository,
            UserRepository userRepository,
            UserConversationRepository conversationRepository,
            ChatMessageRepository chatMessageRepository,
            MediaAssetRepository mediaAssetRepository,
            PublishJobRepository publishJobRepository,
            R2StorageService r2StorageService,
            GoogleDriveStorageService googleDriveStorageService,
            SseHubService sseHubService,
            ResponseSanitizer responseSanitizer,
            CreditService creditService,
            ElevenLabsConfigService elevenLabsConfigService,
            FlowConfigService flowConfigService,
            @Value("${app.connector.token}") String expectedToken
    ) {
        this.objectMapper = objectMapper;
        this.connectorNodeRepository = connectorNodeRepository;
        this.userRepository = userRepository;
        this.conversationRepository = conversationRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.mediaAssetRepository = mediaAssetRepository;
        this.publishJobRepository = publishJobRepository;
        this.r2StorageService = r2StorageService;
        this.googleDriveStorageService = googleDriveStorageService;
        this.sseHubService = sseHubService;
        this.responseSanitizer = responseSanitizer;
        this.creditService = creditService;
        this.elevenLabsConfigService = elevenLabsConfigService;
        this.flowConfigService = flowConfigService;
        this.expectedToken = expectedToken;
    }

    public boolean verifyToken(String token) {
        if (token == null || expectedToken == null) return false;
        return MessageDigest.isEqual(
                token.getBytes(StandardCharsets.UTF_8),
                expectedToken.getBytes(StandardCharsets.UTF_8)
        );
    }

    public void onConnected(WebSocketSession session) {
        activeSession.set(session);
        Instant now = Instant.now();
        lastSeenAt.set(now);
        connectedAt.set(now);
        log.info("PC Connector WebSocket connected: {}", session.getId());
    }

    public void onDisconnected(WebSocketSession session) {
        if (activeSession.compareAndSet(session, null)) {
            String pcName = activePcName.get();
            connectorNodeRepository.findByName(pcName).ifPresent(node -> {
                node.setStatus(ConnectorNode.Status.OFFLINE);
                node.setLastSeenAt(Instant.now());
                connectorNodeRepository.save(node);
            });
            sseHubService.broadcastAll("pc.status", Map.of("online", false, "pcName", pcName));
            liveTurns.clear();
            conversationRepository.findAll().stream()
                    .filter(c -> c.getRunState() == UserConversation.RunState.RUNNING)
                    .forEach(c -> {
                        c.setRunState(UserConversation.RunState.IDLE);
                        conversationRepository.save(c);
                    });
            log.info("PC Connector disconnected: {}", pcName);
        }
    }

    @Transactional
    public void handleIncomingMessage(WebSocketSession session, String payload) {
        try {
            JsonNode root = objectMapper.readTree(payload);
            String type = root.path("type").asString("");
            switch (type) {
                case "connector.hello" -> handleHello(session, root);
                case "heartbeat" -> handleHeartbeat(session);
                case "transcript.delta" -> handleTranscriptDelta(root);
                case "chat.status" -> handleChatStatus(root);
                case "chat.chunk" -> handleChatChunk(root);
                case "chat.done" -> handleChatDone(root);
                case "chat.stopped" -> handleChatStopped(root);
                case "chat.error" -> handleChatError(root);
                case "media.detected" -> handleMediaDetected(session, root);
                case "media.uploaded" -> handleMediaUploaded(root);
                case "tts.usage" -> handleTtsUsage(root);
                case "tts.quota" -> handleTtsQuota(root);
                case "tts.voices" -> handleTtsVoices(root);
                case "flow.scene_used" -> handleFlowSceneUsed(root);
                case "flow.progress" -> handleFlowProgress(root);
                case "flow.asset.data" -> handleFlowAssetData(root);
                case "workspace.training_progress" -> handleWorkspaceTrainingProgress(root);
                case "workspace.training_done" -> handleWorkspaceTrainingDone(root);
                default -> log.debug("Unhandled connector event type: {}", type);
            }
        } catch (Exception e) {
            log.warn("Failed to process connector message: {}", e.getMessage());
        }
    }

    private void handleWorkspaceTrainingProgress(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        if (agyId.isBlank()) return;
        int completed = root.path("completedChats").asInt(0);
        int total = root.path("totalChats").asInt(3);
        String chatType = root.path("chatType").asString("");
        String message = root.path("message").asString("Training your 3 AI Studio chats...");
        conversationRepository.findByAgyConversationId(agyId).ifPresent(conv -> {
            User owner = conv.getUser();
            if (owner == null) return;
            sseHubService.sendToUserOrAdmin(owner.getId(), "studio.training", Map.of(
                    "userId", owner.getId(),
                    "status", "TRAINING",
                    "completedChats", completed,
                    "totalChats", total,
                    "currentChat", chatType,
                    "message", message
            ));
        });
    }

    private void handleWorkspaceTrainingDone(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        if (agyId.isBlank()) return;
        boolean allTrained = root.path("allTrained").asBoolean(false);
        int trainedCount = root.path("trainedCount").asInt(0);
        int total = root.path("totalChats").asInt(3);
        String error = root.path("error").asString("");

        conversationRepository.findByAgyConversationId(agyId).ifPresent(conv -> {
            User owner = conv.getUser();
            if (owner == null) return;
            User fresh = userRepository.findById(owner.getId()).orElse(owner);
            if (allTrained) {
                fresh.setStudioTrainingStatus("READY");
                fresh.setStudioTrainedAt(Instant.now());
                userRepository.save(fresh);
                log.info("All {}/{} studio chats TRAINED & READY for @{} (conv={})",
                        trainedCount, total, fresh.getUsername(), agyId);
            } else {
                fresh.setStudioTrainingStatus("FAILED");
                userRepository.save(fresh);
                log.warn("Studio 3-chat training incomplete ({}/{}) for @{}: {}",
                        trainedCount, total, fresh.getUsername(), error);
            }
            sseHubService.sendToUserOrAdmin(fresh.getId(), "studio.training", Map.of(
                    "userId", fresh.getId(),
                    "status", fresh.getStudioTrainingStatus(),
                    "completedChats", trainedCount,
                    "totalChats", total,
                    "currentChat", allTrained ? "DONE" : "FAILED",
                    "message", allTrained
                            ? "All 3 AI Studio chats are trained & ready!"
                            : (!error.isBlank() ? error : "Training incomplete — retrying shortly.")
            ));
        });
    }

    private void handleTtsQuota(JsonNode root) {
        boolean connected = root.path("connected").asBoolean(false);
        String tier = root.path("tier").asString("");
        String status = root.path("status").asString(connected ? "active" : "offline");
        long used = Math.max(0L, root.path("usedCredits").asLong(0L));
        long limit = Math.max(0L, root.path("limitCredits").asLong(0L));
        long remaining = root.has("remainingCredits")
                ? Math.max(0L, root.path("remainingCredits").asLong(0L))
                : Math.max(0L, limit - used);
        long nextResetUnix = root.path("nextResetUnix").asLong(0L);
        String nextResetAt = nextResetUnix > 0 ? Instant.ofEpochSecond(nextResetUnix).toString() : null;
        String currency = root.path("currency").asString("usd");
        String fetchedAt = root.path("fetchedAt").asString(Instant.now().toString());
        String error = root.path("error").asString("");
        double usedPct = limit > 0 ? Math.round((used * 1000.0) / limit) / 10.0 : 0.0;
        double estMinLeft = Math.round((remaining / 1050.0) * 10.0) / 10.0;

        ElevenLabsQuotaDto dto = new ElevenLabsQuotaDto(
                connected,
                tier,
                status,
                used,
                limit,
                remaining,
                usedPct,
                estMinLeft,
                nextResetAt,
                currency,
                fetchedAt,
                error
        );
        latestElevenLabsQuota.set(dto);
        sseHubService.sendToAdmins("elevenlabs.quota", dto);
        if (connected) {
            log.info("Synced live ElevenLabs quota: {}/{} used ({} remaining, {}%, tier={})",
                    used, limit, remaining, usedPct, tier);
        } else if (!error.isBlank()) {
            log.warn("ElevenLabs quota sync notice: {}", error);
        }
    }

    public ElevenLabsQuotaDto getLatestElevenLabsQuota() {
        return latestElevenLabsQuota.get();
    }

    public boolean requestElevenLabsQuotaRefresh() {
        return sendToConnector(Map.of("type", "tts.quota_request"));
    }

    private void handleTtsVoices(JsonNode root) {
        List<ElevenLabsVoiceDto> voices = new ArrayList<>();
        JsonNode arr = root.path("voices");
        if (arr.isArray()) {
            for (JsonNode v : arr) {
                String vid = v.path("voiceId").asString("").trim();
                String name = v.path("name").asString("").trim();
                if (vid.isEmpty() || name.isEmpty()) continue;
                voices.add(new ElevenLabsVoiceDto(
                        vid,
                        name,
                        v.path("category").asString(""),
                        v.path("accent").asString(""),
                        v.path("gender").asString(""),
                        v.path("description").asString(""),
                        v.path("previewUrl").asString("")
                ));
            }
        }
        cachedElevenLabsVoices.set(List.copyOf(voices));
        voicesFetchedAt.set(root.path("fetchedAt").asString(Instant.now().toString()));
        log.info("Synced {} ElevenLabs voice(s) from worker", voices.size());
    }

    public List<ElevenLabsVoiceDto> getCachedElevenLabsVoices() {
        return cachedElevenLabsVoices.get();
    }

    public String getVoicesFetchedAt() {
        return voicesFetchedAt.get();
    }

    public boolean requestElevenLabsVoicesRefresh() {
        return sendToConnector(Map.of("type", "tts.voices_request"));
    }

    public boolean pushElevenLabsWorkerConfig(String plaintextApiKeyOrNull, boolean clearCustomKey) {
        Map<String, Object> msg = new LinkedHashMap<>();
        msg.put("type", "tts.config_update");
        if (clearCustomKey) {
            msg.put("clearCustomApiKey", true);
        } else if (plaintextApiKeyOrNull != null && !plaintextApiKeyOrNull.isBlank()) {
            msg.put("apiKey", plaintextApiKeyOrNull.trim());
        }
        return sendToConnector(msg);
    }

    private void handleTtsUsage(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        long credits = root.path("credits").asLong(0L);
        long audioSeconds = Math.round(root.path("audioSeconds").asDouble(0.0));
        String callId = root.path("callId").asString("");
        recordTtsUsage(agyId, credits, audioSeconds, callId);
    }

    private void handleFlowSceneUsed(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        String model = root.path("model").asString(FlowConfigService.MODEL_VEO_3_1_LITE);
        int sceneIndex = root.path("sceneIndex").asInt(1);
        int durationSec = root.path("durationSec").asInt(8);
        String callId = root.path("callId").asString("");
        recordFlowSceneUsage(agyId, model, sceneIndex, durationSec, callId);
    }

    private String normalizeBaseConversationId(String rawId) {
        if (rawId == null) return "";
        return rawId.trim().replaceFirst("^(?:flow-video-|flow-prompt-|flow-analyze-|prompt-eng-|analyze-)", "");
    }

    private String resolveStudioScope(String rawConversationId, String explicitScope) {
        if (explicitScope != null && !explicitScope.isBlank()) {
            return "MOTION".equalsIgnoreCase(explicitScope.trim()) ? "MOTION" : "FLOW";
        }
        String raw = rawConversationId != null ? rawConversationId.trim() : "";
        return raw.startsWith("flow-") ? "FLOW" : "MOTION";
    }

    private String progressCacheKey(String baseId, String studioScope) {
        return "MOTION".equalsIgnoreCase(studioScope) ? ("motion:" + baseId) : baseId;
    }

    private UserConversation findConversationForScope(String baseId, String studioScope) {
        if ("MOTION".equalsIgnoreCase(studioScope)) {
            return conversationRepository.findByAgyConversationId(baseId)
                    .or(() -> conversationRepository.findByAgyConversationId("prompt-eng-" + baseId))
                    .or(() -> conversationRepository.findByAgyConversationId("analyze-" + baseId))
                    .or(() -> conversationRepository.findByAgyConversationId("flow-video-" + baseId))
                    .orElse(null);
        }
        return conversationRepository.findByAgyConversationId("flow-video-" + baseId)
                .or(() -> conversationRepository.findByAgyConversationId("flow-prompt-" + baseId))
                .or(() -> conversationRepository.findByAgyConversationId(baseId))
                .orElse(null);
    }

    @SuppressWarnings("unchecked")
    private void handleFlowProgress(JsonNode root) {
        JsonNode progressNode = root.path("progress");
        if (progressNode == null || progressNode.isMissingNode() || !progressNode.isObject()) return;
        String rawConvId = root.path("conversationId").asString("");
        String rawBase = root.path("baseConversationId").asString("");
        String effectiveRaw = !rawConvId.isBlank() ? rawConvId : rawBase;
        if (effectiveRaw.isBlank()) return;

        String explicitScope = root.path("studioScope").asString("");
        if (explicitScope.isBlank()) {
            explicitScope = progressNode.path("studioScope").asString("");
        }
        String requestId = root.path("requestId").asString("");
        String requestedProjectRelDir = root.path("projectRelDir").asString("");
        Map<String, Object> progressMap = objectMapper.convertValue(progressNode, LinkedHashMap.class);
        updateFlowProgress(effectiveRaw, progressMap, explicitScope, requestId, requestedProjectRelDir);
    }

    public void updateFlowProgress(String rawConversationId, Map<String, Object> progressMap) {
        String explicitScope = progressMap != null && progressMap.get("studioScope") != null
                ? String.valueOf(progressMap.get("studioScope"))
                : null;
        updateFlowProgress(rawConversationId, progressMap, explicitScope, null, null);
    }

    public void updateFlowProgress(String rawConversationId, Map<String, Object> progressMap, String explicitScope) {
        updateFlowProgress(rawConversationId, progressMap, explicitScope, null, null);
    }

    public void updateFlowProgress(
            String rawConversationId,
            Map<String, Object> progressMap,
            String explicitScope,
            String requestId,
            String requestedProjectRelDir
    ) {
        String baseId = normalizeBaseConversationId(rawConversationId);
        if (baseId.isBlank() || progressMap == null) return;
        String mapScope = progressMap.get("studioScope") != null ? String.valueOf(progressMap.get("studioScope")) : null;
        String scope = resolveStudioScope(
                rawConversationId,
                explicitScope != null && !explicitScope.isBlank() ? explicitScope : mapScope
        );
        String cacheKey = progressCacheKey(baseId, scope);

        Map<String, Object> merged = new LinkedHashMap<>(progressMap);
        merged.put("studioScope", scope);
        String cleanReqRel = normalizeProjectRelDir(requestedProjectRelDir);
        String mapRel = normalizeProjectRelDir(
                merged.get("projectRelDir") != null ? String.valueOf(merged.get("projectRelDir")) : null
        );
        boolean isSpecificProjectLookup = !cleanReqRel.isBlank();

        if (!isSpecificProjectLookup) {
            Map<String, Object> driveSync = flowDriveSyncByBaseId.get(cacheKey);
            if (driveSync != null) {
                merged.put("driveSync", driveSync);
            }
            flowProgressByBaseId.put(cacheKey, merged);
            if (!mapRel.isBlank()) {
                flowProgressByProjectKey.put(cacheKey + "::" + mapRel.toLowerCase(Locale.ROOT), merged);
            }
            CompletableFuture<Map<String, Object>> waiting = pendingProgressReads.remove(cacheKey);
            if (waiting != null) {
                waiting.complete(merged);
            }
        } else {
            flowProgressByProjectKey.put(cacheKey + "::" + cleanReqRel.toLowerCase(Locale.ROOT), merged);
            if (!mapRel.isBlank() && !mapRel.equalsIgnoreCase(cleanReqRel)) {
                flowProgressByProjectKey.put(cacheKey + "::" + mapRel.toLowerCase(Locale.ROOT), merged);
            }
        }

        if (requestId != null && !requestId.isBlank()) {
            CompletableFuture<Map<String, Object>> reqWaiting = pendingProgressByRequestId.remove(requestId.trim());
            if (reqWaiting != null) {
                reqWaiting.complete(merged);
            }
        }

        if (!isSpecificProjectLookup) {
            UserConversation conv = findConversationForScope(baseId, scope);
            if (conv != null && conv.getUser() != null) {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("studioScope", scope);
                payload.put("baseConversationId", baseId);
                payload.put("conversationId", "MOTION".equals(scope) ? baseId : ("flow-video-" + baseId));
                payload.put("progress", merged);
                sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "flow.progress", payload);
            }
        }
    }

    private String normalizeProjectRelDir(String raw) {
        if (raw == null) return "";
        String clean = raw.trim().replace("\\", "/");
        while (clean.startsWith("/")) clean = clean.substring(1);
        while (clean.endsWith("/")) clean = clean.substring(0, clean.length() - 1);
        if (clean.isBlank() || clean.contains("..") || !SAFE_PROJECT_REL_DIR.matcher(clean).matches()) {
            return "";
        }
        return clean;
    }

    public Map<String, Object> uploadFlowAssetToDrive(
            String rawConversationId,
            String videoFolder,
            String subPath,
            String fileName,
            String mimeType,
            byte[] bytes
    ) {
        return uploadFlowAssetToDrive(rawConversationId, videoFolder, subPath, fileName, mimeType, bytes, null);
    }

    public Map<String, Object> uploadFlowAssetToDrive(
            String rawConversationId,
            String videoFolder,
            String subPath,
            String fileName,
            String mimeType,
            byte[] bytes,
            String explicitScope
    ) {
        String baseId = normalizeBaseConversationId(rawConversationId);
        if (baseId.isBlank()) {
            return Map.of("ok", false, "driveConnected", false, "error", "Invalid conversationId");
        }
        String scope = resolveStudioScope(rawConversationId, explicitScope);
        UserConversation conv = findConversationForScope(baseId, scope);
        if (conv == null || conv.getUser() == null) {
            return Map.of("ok", false, "driveConnected", false, "error", "Conversation not found");
        }
        String driveScope = "MOTION".equals(scope) ? SocialAccount.SCOPE_MOTION : SocialAccount.SCOPE_FLOW;
        Optional<SocialAccount> driveOpt = googleDriveStorageService.findDriveAccount(
                conv.getUser().getId(), driveScope);
        if (driveOpt.isEmpty()) {
            return Map.of("ok", false, "driveConnected", false, "error", "Google Drive is not connected for this user");
        }

        List<String> segments = new ArrayList<>();
        String cleanVideoFolder = GoogleDriveStorageService.sanitizeFolderSegment(videoFolder);
        if (cleanVideoFolder.isBlank()) cleanVideoFolder = "Story_" + baseId.substring(0, Math.min(8, baseId.length()));
        segments.add(cleanVideoFolder);
        if (subPath != null && !subPath.isBlank()) {
            for (String part : subPath.replace('\\', '/').split("/")) {
                String cleanPart = GoogleDriveStorageService.sanitizeFolderSegment(part);
                if (!cleanPart.isBlank() && !"..".equals(cleanPart) && !".".equals(cleanPart)) {
                    segments.add(cleanPart);
                }
            }
        }

        try {
            GoogleDriveStorageService.DriveFileUploadResult res = googleDriveStorageService.upsertFileInFolder(
                    driveOpt.get(), segments, fileName, mimeType, bytes, driveScope);
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("ok", true);
            out.put("driveConnected", true);
            out.put("fileId", res.fileId());
            out.put("fileUrl", res.fileUrl());
            out.put("videoFolderId", res.videoFolderId());
            out.put("videoFolderUrl", res.videoFolderUrl());
            out.put("updated", res.updated());
            return out;
        } catch (Exception e) {
            log.warn("Failed organized Drive asset upload {}/{}: {}", cleanVideoFolder, fileName, e.getMessage());
            return Map.of("ok", false, "driveConnected", true, "error", e.getMessage() != null ? e.getMessage() : "Upload failed");
        }
    }

    public void updateFlowDriveSyncStatus(String rawConversationId, Map<String, Object> statusMap) {
        updateFlowDriveSyncStatus(rawConversationId, statusMap, null);
    }

    public void updateFlowDriveSyncStatus(
            String rawConversationId,
            Map<String, Object> statusMap,
            String explicitScope
    ) {
        String baseId = normalizeBaseConversationId(rawConversationId);
        if (baseId.isBlank() || statusMap == null) return;
        String scope = resolveStudioScope(rawConversationId, explicitScope);
        String cacheKey = progressCacheKey(baseId, scope);
        Map<String, Object> copy = new LinkedHashMap<>(statusMap);
        flowDriveSyncByBaseId.put(cacheKey, copy);
        Map<String, Object> existingProgress = flowProgressByBaseId.get(cacheKey);
        if (existingProgress != null) {
            Map<String, Object> updated = new LinkedHashMap<>(existingProgress);
            updated.put("driveSync", copy);
            updated.put("studioScope", scope);
            flowProgressByBaseId.put(cacheKey, updated);
            UserConversation conv = findConversationForScope(baseId, scope);
            if (conv != null && conv.getUser() != null) {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("studioScope", scope);
                payload.put("baseConversationId", baseId);
                payload.put("conversationId", "MOTION".equals(scope) ? baseId : ("flow-video-" + baseId));
                payload.put("progress", updated);
                sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "flow.progress", payload);
            }
        }
    }

    public boolean requestFlowDriveSync(String agyConversationId, boolean force) {
        String baseId = normalizeBaseConversationId(agyConversationId);
        if (baseId.isBlank() || !getStatus().online()) return false;
        String scope = resolveStudioScope(agyConversationId, null);
        String targetConvId = "MOTION".equals(scope) ? baseId : ("flow-video-" + baseId);
        return sendToConnector(Map.of(
                "type", "flow.drive_sync",
                "conversationId", targetConvId,
                "studioScope", scope,
                "force", force
        ));
    }

    /**
     * Fetches a Studio sheet/frame/QA preview image directly from the owner's connected Google Drive
     * over GCP's fast internal network (zero hop to the home PC worker) and caches it in RAM
     * for instant repeat viewing across Character, Environment, QA, and Start-Frame galleries.
     */
    public WorkspaceImageAsset fetchDriveImageCached(UserConversation conv, String fileId, String version) {
        if (conv == null || conv.getUser() == null) {
            throw new IllegalStateException("Conversation owner not found");
        }
        if (fileId == null || !fileId.matches("^[a-zA-Z0-9_-]{8,128}$")) {
            throw new IllegalArgumentException("Invalid Google Drive file ID");
        }
        String cacheKey = "drive::" + conv.getUser().getId() + "::" + fileId + "::" + (version != null ? version : "");
        WorkspaceImageAsset cached = workspaceAssetCache.get(cacheKey);
        if (cached != null && (System.currentTimeMillis() - cached.cachedAtMs()) < ASSET_CACHE_TTL_MS) {
            return cached;
        }

        List<SocialAccount> ordered = new ArrayList<>();
        String preferredScope = conv.isFlowChat() ? SocialAccount.SCOPE_FLOW : SocialAccount.SCOPE_MOTION;
        googleDriveStorageService.findDriveAccount(conv.getUser().getId(), preferredScope)
                .ifPresent(ordered::add);
        for (SocialAccount acc : googleDriveStorageService.findAllDriveAccounts(conv.getUser().getId())) {
            if (ordered.stream().noneMatch(d -> d.getId().equals(acc.getId()))) {
                ordered.add(acc);
            }
        }
        if (ordered.isEmpty()) {
            throw new IllegalStateException("Google Drive not connected");
        }

        try {
            GoogleDriveStorageService.DownloadedDriveAsset dl =
                    googleDriveStorageService.downloadAssetWithFallback(ordered, fileId, "image/jpeg");
            WorkspaceImageAsset asset = new WorkspaceImageAsset(
                    dl.bytes(),
                    dl.contentType(),
                    System.currentTimeMillis()
            );
            if (dl.bytes() != null && dl.bytes().length > 0 && dl.bytes().length <= 5 * 1024 * 1024) {
                workspaceAssetCache.put(cacheKey, asset);
            }
            return asset;
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage() != null ? e.getMessage() : "Google Drive image unavailable", e);
        }
    }

    public Map<String, Object> getFlowProgress(String agyConversationId) {
        String baseId = normalizeBaseConversationId(agyConversationId);
        if (baseId.isBlank()) return null;
        String scope = resolveStudioScope(agyConversationId, null);
        return flowProgressByBaseId.get(progressCacheKey(baseId, scope));
    }

    public void clearFlowProgressForBase(String rawBaseId) {
        String baseId = normalizeBaseConversationId(rawBaseId);
        if (baseId.isBlank()) return;
        String flowKey = progressCacheKey(baseId, "FLOW");
        flowProgressByBaseId.remove(flowKey);
        flowDriveSyncByBaseId.remove(flowKey);
        flowProgressByProjectKey.keySet().removeIf(k -> k.startsWith(flowKey + "::"));
        CompletableFuture<Map<String, Object>> waiting = pendingProgressReads.remove(flowKey);
        if (waiting != null) {
            waiting.complete(null);
        }
        synchronized (workspaceAssetCache) {
            workspaceAssetCache.keySet().removeIf(k -> k.startsWith("FLOW|" + baseId + "|"));
        }
    }

    /**
     * Returns cached live Flow or Motion Studio progress immediately, or triggers an on-demand worker sync
     * (`flow.progress.request`) when cache is cold or when switching to a specific video folder (`projectRelDir`).
     */
    public Map<String, Object> getOrFetchFlowProgress(String agyConversationId) {
        return getOrFetchFlowProgress(agyConversationId, null);
    }

    public Map<String, Object> getOrFetchFlowProgress(String agyConversationId, String projectRelDir) {
        String baseId = normalizeBaseConversationId(agyConversationId);
        if (baseId.isBlank()) return null;
        String scope = resolveStudioScope(agyConversationId, null);
        String cacheKey = progressCacheKey(baseId, scope);
        String cleanRel = normalizeProjectRelDir(projectRelDir);

        if (!cleanRel.isBlank()) {
            String projectKey = cacheKey + "::" + cleanRel.toLowerCase(Locale.ROOT);
            if (!getStatus().online()) {
                return flowProgressByProjectKey.get(projectKey);
            }
            String requestId = UUID.randomUUID().toString();
            CompletableFuture<Map<String, Object>> fut = new CompletableFuture<>();
            pendingProgressByRequestId.put(requestId, fut);
            try {
                String targetConvId = "MOTION".equals(scope) ? baseId : ("flow-video-" + baseId);
                sendToConnector(Map.of(
                        "type", "flow.progress.request",
                        "requestId", requestId,
                        "conversationId", targetConvId,
                        "studioScope", scope,
                        "projectRelDir", cleanRel
                ));
                return fut.get(8, TimeUnit.SECONDS);
            } catch (Exception ignored) {
                return flowProgressByProjectKey.get(projectKey);
            } finally {
                pendingProgressByRequestId.remove(requestId, fut);
            }
        }

        Map<String, Object> existing = flowProgressByBaseId.get(cacheKey);
        if (existing != null) return existing;
        if (!getStatus().online()) return null;

        CompletableFuture<Map<String, Object>> fut = pendingProgressReads.computeIfAbsent(
                cacheKey, k -> new CompletableFuture<>()
        );
        try {
            String targetConvId = "MOTION".equals(scope) ? baseId : ("flow-video-" + baseId);
            sendToConnector(Map.of(
                    "type", "flow.progress.request",
                    "conversationId", targetConvId,
                    "studioScope", scope
            ));
            return fut.get(6, TimeUnit.SECONDS);
        } catch (Exception ignored) {
            return flowProgressByBaseId.get(cacheKey);
        } finally {
            pendingProgressReads.remove(cacheKey, fut);
        }
    }

    private void handleFlowAssetData(JsonNode root) {
        String requestId = root.path("requestId").asString("");
        if (requestId.isBlank()) return;
        CompletableFuture<WorkspaceImageAsset> fut = pendingAssetReads.remove(requestId);
        if (fut == null) return;
        boolean ok = root.path("ok").asBoolean(false);
        if (!ok) {
            fut.completeExceptionally(new IllegalStateException(root.path("error").asString("Workspace image not available")));
            return;
        }
        String b64 = root.path("base64").asString("");
        String contentType = root.path("contentType").asString("image/jpeg");
        if (b64.isBlank()) {
            fut.completeExceptionally(new IllegalStateException("Empty image payload"));
            return;
        }
        try {
            byte[] decoded = Base64.getDecoder().decode(b64);
            fut.complete(new WorkspaceImageAsset(decoded, contentType, System.currentTimeMillis()));
        } catch (Exception e) {
            fut.completeExceptionally(e);
        }
    }

    public boolean completeWorkspaceImageUpload(String requestId, byte[] bytes, String contentType, String error) {
        if (requestId == null || requestId.isBlank()) return false;
        CompletableFuture<WorkspaceImageAsset> fut = pendingAssetReads.remove(requestId);
        if (fut == null) return false;
        if (error != null && !error.isBlank()) {
            fut.completeExceptionally(new IllegalStateException(error));
            return true;
        }
        if (bytes == null || bytes.length == 0) {
            fut.completeExceptionally(new IllegalStateException("Empty workspace image"));
            return true;
        }
        String safeMime = (contentType != null && contentType.toLowerCase(Locale.ROOT).startsWith("image/"))
                ? contentType.split(";")[0].trim()
                : "image/jpeg";
        fut.complete(new WorkspaceImageAsset(bytes, safeMime, System.currentTimeMillis()));
        return true;
    }

    /**
     * Fetches a workspace-relative image (Character Sheet, Environment Plate, QA Sheet, or Start Frame)
     * from the connected PC worker via tiny WS trigger + direct HTTP binary callback with LRU caching.
     */
    public WorkspaceImageAsset fetchWorkspaceImage(String agyConversationId, String relPath, String cacheBust) {
        String baseId = normalizeBaseConversationId(agyConversationId);
        if (baseId.isBlank()) {
            throw new IllegalArgumentException("Invalid conversation");
        }
        String normalized = relPath != null ? relPath.trim().replace("\\", "/") : "";
        while (normalized.startsWith("/")) normalized = normalized.substring(1);
        if (normalized.isBlank()
                || normalized.contains("..")
                || !SAFE_IMAGE_REL_PATH.matcher(normalized).matches()) {
            throw new IllegalArgumentException("Invalid image path");
        }

        String scope = resolveStudioScope(agyConversationId, null);
        String cacheKey = scope + "|" + baseId + "|" + normalized + "|" + (cacheBust != null ? cacheBust : "");
        WorkspaceImageAsset cached = workspaceAssetCache.get(cacheKey);
        if (cached != null && (System.currentTimeMillis() - cached.cachedAtMs()) < ASSET_CACHE_TTL_MS) {
            return cached;
        }

        if (!getStatus().online()) {
            throw new IllegalStateException("Studio worker is currently offline");
        }

        String requestId = UUID.randomUUID().toString();
        CompletableFuture<WorkspaceImageAsset> fut = new CompletableFuture<>();
        pendingAssetReads.put(requestId, fut);
        try {
            String targetConvId = "MOTION".equals(scope) ? baseId : ("flow-video-" + baseId);
            boolean sent = sendToConnector(Map.of(
                    "type", "flow.asset.read",
                    "requestId", requestId,
                    "conversationId", targetConvId,
                    "relPath", normalized
            ));
            if (!sent) {
                throw new IllegalStateException("Failed to reach studio worker");
            }
            WorkspaceImageAsset asset = fut.get(20, TimeUnit.SECONDS);
            workspaceAssetCache.put(cacheKey, asset);
            return asset;
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            String msg = e.getCause() != null ? e.getCause().getMessage() : e.getMessage();
            throw new IllegalStateException(msg != null && !msg.isBlank() ? msg : "Timed out loading sheet image");
        } finally {
            pendingAssetReads.remove(requestId);
        }
    }

    @Transactional
    public void recordFlowSceneUsage(String agyConversationId, String rawModel, int sceneIndex, int durationSec, String callRefId) {
        if (agyConversationId == null || agyConversationId.isBlank()) return;
        conversationRepository.findByAgyConversationId(agyConversationId).ifPresent(conv -> {
            User owner = conv.getUser();
            if (owner == null) return;
            String model = FlowConfigService.normalizeModel(rawModel);
            // Authoritative server-side credit rate (never trusts worker-provided prices!)
            long creditsPerScene = flowConfigService.getPricingConfig().creditsForModel(model);
            creditService.recordAndDeductFlowSceneUsage(owner, model, creditsPerScene, sceneIndex, durationSec, callRefId);
            log.info("Recorded Google Flow scene #{} ({}, {}s) for @{}: -{} credits (ref={})",
                    sceneIndex, model, durationSec, owner.getUsername(), creditsPerScene, callRefId);
        });
    }

    @Transactional
    public void recordTtsUsage(String agyConversationId, long credits, long audioSeconds) {
        recordTtsUsage(agyConversationId, credits, audioSeconds, "");
    }

    @Transactional
    public void recordTtsUsage(String agyConversationId, long credits, long audioSeconds, String callRefId) {
        if (agyConversationId == null || agyConversationId.isBlank() || credits <= 0) return;
        conversationRepository.findByAgyConversationId(agyConversationId).ifPresent(conv -> {
            User owner = conv.getUser();
            if (owner == null) return;
            String desc = "ElevenLabs voiceover (" + Math.max(0L, audioSeconds) + "s • " + credits + " chars)";
            creditService.recordAndDeductTtsUsage(owner, credits, Math.max(0L, audioSeconds), callRefId, desc);
            log.info("Recorded ElevenLabs usage for @{}: +{} credits (+{}s, ref={})",
                    owner.getUsername(), credits, audioSeconds, callRefId);
        });
    }

    private void handleHello(WebSocketSession session, JsonNode root) {
        String pcName = root.path("pcName").asString("Main-PC");
        activePcName.set(pcName);
        Instant now = Instant.now();
        lastSeenAt.set(now);

        ConnectorNode node = connectorNodeRepository.findByName(pcName).orElseGet(() -> {
            ConnectorNode n = new ConnectorNode();
            n.setName(pcName);
            n.setTokenHash("configured");
            return n;
        });
        node.setStatus(ConnectorNode.Status.ONLINE);
        node.setLastSeenAt(now);
        connectorNodeRepository.save(node);

        List<DiscoveredConversation> list = new ArrayList<>();
        JsonNode convs = root.path("conversations");
        if (convs.isArray()) {
            for (JsonNode c : convs) {
                list.add(new DiscoveredConversation(
                        c.path("id").asString(""),
                        c.path("title").asString(""),
                        c.path("updatedAt").asString("")
                ));
            }
        }
        discoveredConversations.clear();
        discoveredConversations.addAll(list);

        sseHubService.broadcastAll("pc.status", Map.of(
                "online", true,
                "pcName", pcName,
                "availableCount", list.size()
        ));

        sendSyncConfig();
        String customKey = elevenLabsConfigService.getDecryptedCustomApiKeyOrNull();
        if (customKey != null && !customKey.isBlank()) {
            sendRaw(session, Map.of("type", "tts.config_update", "apiKey", customKey));
        } else {
            sendRaw(session, Map.of("type", "tts.config_update", "clearCustomApiKey", true));
        }
        resumePendingStudioTrainings();
    }

    /**
     * Auto-recovery: whenever the Docker worker connects/reconnects, re-dispatch mandatory
     * 3-chat training for any paid creator whose studioTrainingStatus is still TRAINING, FAILED, or NOT_STARTED.
     */
    private void resumePendingStudioTrainings() {
        try {
            List<User> all = userRepository.findAll();
            for (User u : all) {
                if (u.getRole() == User.Role.ADMIN) continue;
                if (u.getDeletedAt() != null || !u.isActive()) continue;
                if (u.getCreditBalance() <= 0 && u.getTotalCreditsPurchased() <= 0) continue;
                if (u.isStudioTrained()) continue;

                List<UserConversation> convs = conversationRepository.findByUserIdOrderByLinkedAtDesc(u.getId());
                UserConversation videoConv = convs.stream()
                        .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()) || c.getChatType() == null || c.getChatType().isBlank())
                        .findFirst()
                        .orElse(null);
                if (videoConv == null) continue;

                String brand = (u.getChannelName() != null && !u.getChannelName().isBlank())
                        ? u.getChannelName().trim()
                        : u.getUsername();
                String safeFolder = brand.replaceAll("[^a-zA-Z0-9_-]+", "_").replaceAll("^_+|_+$", "");
                if (safeFolder.isBlank()) safeFolder = "Channel_" + u.getUsername().replaceAll("[^a-zA-Z0-9]", "");
                if (safeFolder.length() > 40) safeFolder = safeFolder.substring(0, 40);

                if (!"TRAINING".equalsIgnoreCase(u.getStudioTrainingStatus())) {
                    u.setStudioTrainingStatus("TRAINING");
                    userRepository.save(u);
                }

                Map<String, Object> provisionPayload = new LinkedHashMap<>();
                provisionPayload.put("type", "workspace.provision");
                provisionPayload.put("conversationId", videoConv.getAgyConversationId());
                provisionPayload.put("folderName", safeFolder);
                provisionPayload.put("channelName", brand);
                provisionPayload.put("username", u.getUsername());
                provisionPayload.put("contentNiche", u.getContentNiche() != null ? u.getContentNiche() : "");
                provisionPayload.put("trainChats", true);
                provisionPayload.put("upgradeRules", true);
                provisionPayload.put("flowStudioEnabled", u.isFlowStudioEnabled());
                provisionPayload.put("upgradeFlowRules", false);
                sendToConnector(provisionPayload);
                log.info("Auto-resumed pending 3-chat studio training on worker connect for @{} (conv={})",
                        u.getUsername(), videoConv.getAgyConversationId());
            }
        } catch (Exception e) {
            log.warn("Failed checking pending studio trainings on worker connect: {}", e.getMessage());
        }
    }

    private void handleHeartbeat(WebSocketSession session) {
        lastSeenAt.set(Instant.now());
        sendRaw(session, Map.of("type", "heartbeat.ack", "ts", Instant.now().toString()));
    }

    @Transactional
    public int ingestTranscriptDelta(String agyConversationId, long newOffset, List<Map<String, String>> messages) {
        Optional<UserConversation> convOpt = conversationRepository.findByAgyConversationId(agyConversationId);
        if (convOpt.isEmpty()) {
            return 0;
        }
        UserConversation conv = convOpt.get();
        int inserted = 0;
        for (Map<String, String> m : messages) {
            String sourceTurnId = m.getOrDefault("sourceTurnId", "");
            if (!sourceTurnId.isBlank()
                    && chatMessageRepository.existsByConversationIdAndSourceTurnId(conv.getId(), sourceTurnId)) {
                continue;
            }
            String rawContent = m.getOrDefault("content", "");
            boolean isUser = "USER".equalsIgnoreCase(m.get("role"));
            String content = isUser ? cleanUserTranscriptContent(rawContent) : responseSanitizer.sanitizeForChat(rawContent);
            if (content.isBlank()) continue;

            ChatMessage msg = new ChatMessage();
            msg.setConversation(conv);
            msg.setRole(isUser ? ChatMessage.Role.USER : ChatMessage.Role.ASSISTANT);
            msg.setContent(content);
            msg.setSourceTurnId(sourceTurnId.isBlank() ? null : sourceTurnId);
            String createdAtStr = m.get("createdAt");
            if (createdAtStr != null && !createdAtStr.isBlank()) {
                try {
                    msg.setCreatedAt(Instant.parse(createdAtStr));
                } catch (Exception ignored) {}
            }
            ChatMessage saved = chatMessageRepository.save(msg);
            inserted++;

            sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.message", Map.of(
                    "conversationId", conv.getId(),
                    "agyConversationId", conv.getAgyConversationId(),
                    "id", saved.getId(),
                    "role", saved.getRole().name(),
                    "content", saved.getContent(),
                    "createdAt", saved.getCreatedAt().toString()
            ));
        }

        if (newOffset > conv.getLastSyncedOffset()) {
            conv.setLastSyncedOffset(newOffset);
            conversationRepository.save(conv);
        }
        return inserted;
    }

    private void handleTranscriptDelta(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        long offset = root.path("offset").asLong(0L);
        List<Map<String, String>> parsed = new ArrayList<>();
        JsonNode msgs = root.path("messages");
        if (msgs.isArray()) {
            for (JsonNode m : msgs) {
                Map<String, String> map = new HashMap<>();
                map.put("sourceTurnId", m.path("sourceTurnId").asString(""));
                map.put("role", m.path("role").asString("ASSISTANT"));
                map.put("content", m.path("content").asString(""));
                map.put("createdAt", m.path("createdAt").asString(""));
                parsed.add(map);
            }
        }
        int added = ingestTranscriptDelta(agyId, offset, parsed);
        if (added > 0) {
            log.info("Synced {} new transcript messages for conversation {}", added, agyId);
        }
    }

    private void handleChatStatus(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        String requestId = root.path("requestId").asString("");
        String status = root.path("status").asString("").trim();
        if (status.isEmpty()) return;

        liveTurns.compute(agyId, (k, prev) -> new LiveTurnState(
                status,
                prev != null ? prev.text() : "",
                prev != null ? prev.startedAt() : System.currentTimeMillis()
        ));

        conversationRepository.findByAgyConversationId(agyId).ifPresent(conv ->
                sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.status", Map.of(
                        "conversationId", conv.getId(),
                        "agyConversationId", agyId,
                        "requestId", requestId,
                        "status", status
                ))
        );
    }

    private void handleChatChunk(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        String requestId = root.path("requestId").asString("");
        String delta = responseSanitizer.sanitizeStreamChunk(root.path("delta").asString(""));
        if (delta.isEmpty()) return;

        liveTurns.compute(agyId, (k, prev) -> new LiveTurnState(
                "Writing response...",
                (prev != null ? prev.text() : "") + delta,
                prev != null ? prev.startedAt() : System.currentTimeMillis()
        ));

        conversationRepository.findByAgyConversationId(agyId).ifPresent(conv ->
                sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.chunk", Map.of(
                        "conversationId", conv.getId(),
                        "agyConversationId", agyId,
                        "requestId", requestId,
                        "delta", delta
                ))
        );
    }

    @Transactional
    public void completeChatTurn(String agyConversationId, String requestId, String finalText) {
        liveTurns.remove(agyConversationId);
        conversationRepository.findByAgyConversationId(agyConversationId).ifPresent(conv -> {
            conv.setRunState(UserConversation.RunState.IDLE);
            conversationRepository.save(conv);

            String cleanReply = responseSanitizer.sanitizeForChat(finalText);
            String sourceTurnId = "mobile-reply-" + requestId;
            if (!cleanReply.isBlank()
                    && !chatMessageRepository.existsByConversationIdAndSourceTurnId(conv.getId(), sourceTurnId)) {
                ChatMessage reply = new ChatMessage();
                reply.setConversation(conv);
                reply.setRole(ChatMessage.Role.ASSISTANT);
                reply.setContent(cleanReply);
                reply.setSourceTurnId(sourceTurnId);
                ChatMessage saved = chatMessageRepository.save(reply);

                sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.message", Map.of(
                        "conversationId", conv.getId(),
                        "agyConversationId", agyConversationId,
                        "id", saved.getId(),
                        "role", saved.getRole().name(),
                        "content", saved.getContent(),
                        "createdAt", saved.getCreatedAt().toString()
                ));
            }

            sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.done", Map.of(
                    "conversationId", conv.getId(),
                    "agyConversationId", agyConversationId,
                    "requestId", requestId
            ));
        });
    }

    private void handleChatDone(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        String requestId = root.path("requestId").asString("");
        String finalText = root.path("finalText").asString("");
        boolean creditBlockedZeroSpend = root.path("creditBlockedZeroSpend").asBoolean(false);
        if (creditBlockedZeroSpend && !agyId.isBlank() && !requestId.isBlank()) {
            conversationRepository.findByAgyConversationId(agyId).ifPresent(conv ->
                    creditService.refundFailedTurnIfEligible(conv.getUser(), requestId, 0)
            );
        }
        completeChatTurn(agyId, requestId, finalText);
    }

    private void handleChatStopped(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        String requestId = root.path("requestId").asString("user-stop");
        if (agyId.isBlank()) return;
        liveTurns.remove(agyId);
        conversationRepository.findByAgyConversationId(agyId).ifPresent(conv -> {
            conv.setRunState(UserConversation.RunState.IDLE);
            conversationRepository.save(conv);
            sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.done", Map.of(
                    "conversationId", conv.getId(),
                    "agyConversationId", agyId,
                    "requestId", requestId,
                    "stopped", true
            ));
        });
    }

    private void handleChatError(JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        String requestId = root.path("requestId").asString("");
        String error = root.path("error").asString("Antigravity turn failed");
        int ttsCalls = root.path("ttsCalls").asInt(0);
        liveTurns.remove(agyId);

        conversationRepository.findByAgyConversationId(agyId).ifPresent(conv -> {
            conv.setRunState(UserConversation.RunState.IDLE);
            conversationRepository.save(conv);
            // Auto-refund base turn fee if worker failed before any ElevenLabs TTS call
            creditService.refundFailedTurnIfEligible(conv.getUser(), requestId, ttsCalls);
            sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.error", Map.of(
                    "conversationId", conv.getId(),
                    "agyConversationId", agyId,
                    "requestId", requestId,
                    "error", error
            ));
        });
    }

    @Transactional
    public Map<String, Object> registerDetectedMedia(
            String agyConversationId,
            String localFilePath,
            Integer durationSec,
            String resolution,
            String aspectRatio
    ) {
        return registerDetectedMedia(agyConversationId, localFilePath, durationSec, resolution, aspectRatio, null);
    }

    @Transactional
    public Map<String, Object> registerDetectedMedia(
            String agyConversationId,
            String localFilePath,
            Integer durationSec,
            String resolution,
            String aspectRatio,
            Long fileSizeBytes
    ) {
        return registerDetectedMedia(agyConversationId, localFilePath, durationSec, resolution, aspectRatio, fileSizeBytes, null, null, null, null);
    }

    @Transactional
    public Map<String, Object> registerDetectedMedia(
            String agyConversationId,
            String localFilePath,
            Integer durationSec,
            String resolution,
            String aspectRatio,
            Long fileSizeBytes,
            Double fps,
            String videoCodec,
            String audioCodec,
            Long fileModifiedAtMs
    ) {
        Optional<UserConversation> convOpt = conversationRepository.findByAgyConversationId(agyConversationId);
        if (convOpt.isEmpty()) return Map.of();

        UserConversation conv = convOpt.get();
        String normIncoming = normalizePathKey(localFilePath);

        // Server-side defense-in-depth: any video inside /google_flow/, /flow_output/, or /flow_videos/
        // ALWAYS belongs exclusively to the user's FLOW_VIDEO chat (never Motion Studio's VIDEO / PROMPT_ENGINEER!)
        if (conv.getAgyConversationId() != null
                && !conv.getAgyConversationId().startsWith("flow-video-")
                && (normIncoming.contains("/google_flow/")
                    || normIncoming.contains("/flow_projects/")
                    || normIncoming.contains("/flow_output/")
                    || normIncoming.contains("/flow_outputs/")
                    || normIncoming.contains("/flow_videos/"))) {
            String rawBase = normalizeBaseConversationId(conv.getAgyConversationId());
            if (!rawBase.isBlank()) {
                conv = conversationRepository.findByAgyConversationId("flow-video-" + rawBase).orElse(conv);
            }
        }

        // Case-insensitive lookup by path so D:\... and d:\... never duplicate
        MediaAsset existing = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(conv.getUser().getId())
                .stream()
                .filter(m -> m.getLocalFilePath() != null
                        && normalizePathKey(m.getLocalFilePath()).equals(normIncoming))
                .findFirst()
                .orElse(null);

        boolean isFlowUpload = (conv.getAgyConversationId() != null && conv.getAgyConversationId().startsWith("flow-"))
                || (conv.getChatType() != null && conv.getChatType().toUpperCase().startsWith("FLOW_"))
                || normIncoming.contains("/google_flow/")
                || normIncoming.contains("/flow_projects/")
                || normIncoming.contains("/flow_output/")
                || normIncoming.contains("/flow_outputs/")
                || normIncoming.contains("/flow_videos/");
        String targetStudioScope = isFlowUpload ? SocialAccount.SCOPE_FLOW : SocialAccount.SCOPE_MOTION;

        // STUDIO DRIVE RESOLUTION (DEDICATED PREFERRED, SHARED-DRIVE SAFE):
        // Uses the dedicated Google Drive for this studioScope if connected, or seamlessly shares the
        // creator's connected Google Drive while strictly separating folders ("Social Studio" for Motion
        // vs "Social Studio - Google Flow" for Google Flow) so videos always remain isolated per chat!
        Optional<SocialAccount> driveOpt = googleDriveStorageService.findDriveAccount(conv.getUser().getId(), targetStudioScope);
        boolean alreadyInDrive = existing != null && GoogleDriveStorageService.isDriveKey(existing.getR2VideoKey());
        String targetDriveId = driveOpt.map(SocialAccount::getId).orElse(null);
        boolean sameDriveTarget = existing != null
                && (targetDriveId == null || Objects.equals(existing.getDriveAccountId(), targetDriveId));
        Instant generatedAt = (fileModifiedAtMs != null && fileModifiedAtMs > 0)
                ? Instant.ofEpochMilli(fileModifiedAtMs)
                : Instant.now();

        // Prevent duplicate concurrent Google Drive upload sessions while an identical file is genuinely uploading
        // in THIS active worker session on the SAME target Drive (never let a stale UPLOADING row from a prior
        // worker restart or an older Drive account block uploading to a newly connected Google Flow Drive!).
        long inFlightWindowSec = (fileSizeBytes != null && fileSizeBytes > 100L * 1024 * 1024) ? 1800L : 180L;
        Instant sessionStarted = connectedAt.get();
        boolean startedInCurrentSession = existing != null
                && existing.getUpdatedAt() != null
                && (sessionStarted == null || !existing.getUpdatedAt().isBefore(sessionStarted));
        if (existing != null
                && existing.getSyncStatus() == MediaAsset.SyncStatus.UPLOADING
                && sameDriveTarget
                && startedInCurrentSession
                && Objects.equals(existing.getFileSizeBytes(), fileSizeBytes)
                && existing.getUpdatedAt().isAfter(Instant.now().minusSeconds(inFlightWindowSec))) {
            log.info("Skipping duplicate in-flight upload init for {} ({})", extractFileName(localFilePath), existing.getId());
            return Map.of();
        }

        // If user connected a new/separate Google Drive (e.g. Google Flow Drive) and this video was previously
        // only in R2 or on a different Drive account, automatically upload it to the target Google Drive!
        if (existing != null
                && existing.getSyncStatus() == MediaAsset.SyncStatus.READY
                && (driveOpt.isEmpty() || (alreadyInDrive && sameDriveTarget))
                && (fileSizeBytes == null
                    || Objects.equals(existing.getFileSizeBytes(), fileSizeBytes))) {
            // Backfill missing metadata fields AND sync real file generation timestamp to DB
            boolean dirty = false;
            if (existing.getFps() == null && fps != null) { existing.setFps(fps); dirty = true; }
            if (existing.getVideoCodec() == null && videoCodec != null) { existing.setVideoCodec(videoCodec); dirty = true; }
            if (existing.getAudioCodec() == null && audioCodec != null) { existing.setAudioCodec(audioCodec); dirty = true; }
            if (existing.getDisplayTitle() == null) { existing.setDisplayTitle(prettyTitleFromPath(localFilePath)); dirty = true; }
            if (fileModifiedAtMs != null && fileModifiedAtMs > 0
                    && !generatedAt.equals(existing.getCreatedAt())) {
                existing.setCreatedAt(generatedAt);
                existing.setUpdatedAt(generatedAt);
                dirty = true;
            }
            if (dirty) mediaAssetRepository.save(existing);
            return Map.of(); // already uploaded & unchanged
        }

        MediaAsset asset = existing != null ? existing : new MediaAsset();
        asset.setUser(conv.getUser());
        asset.setConversation(conv);
        asset.setLocalFilePath(localFilePath);
        asset.setDisplayTitle(prettyTitleFromPath(localFilePath));
        asset.setDurationSec(durationSec);
        asset.setFileSizeBytes(fileSizeBytes);
        asset.setFps(fps);
        asset.setVideoCodec(videoCodec);
        asset.setAudioCodec(audioCodec);
        asset.setStudioScope(targetStudioScope);
        asset.setResolution(resolution);
        asset.setAspectRatio(aspectRatio);
        asset.setCreatedAt(generatedAt);
        asset.setUpdatedAt(Instant.now());
        asset.setSyncStatus(MediaAsset.SyncStatus.UPLOADING);

        if (driveOpt.isPresent()) {
            SocialAccount driveAcc = driveOpt.get();
            String baseName = extractFileName(localFilePath);
            String thumbName = baseName.replaceAll("\\.[^.]+$", "") + "_thumb.jpg";
            List<String> videoFolderSegments = GoogleDriveStorageService.extractVideoFolderSegments(
                    localFilePath, targetStudioScope);
            try {
                log.info("Initiating {} Google Drive upload for {} into {}/{} (@{}, drive={})",
                        targetStudioScope, baseName,
                        GoogleDriveStorageService.studioRootFolderName(targetStudioScope),
                        String.join("/", videoFolderSegments),
                        conv.getUser().getUsername(), driveAcc.getAccountName());
                String videoPutUrl = googleDriveStorageService.initiateResumableUploadInFolder(
                        driveAcc, videoFolderSegments, baseName, "video/mp4", targetStudioScope);
                String thumbPutUrl = googleDriveStorageService.initiateResumableUploadInFolder(
                        driveAcc, videoFolderSegments, thumbName, "image/jpeg", targetStudioScope);
                asset.setStorageProvider("GOOGLE_DRIVE");
                asset.setDriveAccountId(driveAcc.getId());
                MediaAsset saved = mediaAssetRepository.save(asset);
                return Map.of(
                        "type", "media.upload_url",
                        "storage", "GOOGLE_DRIVE",
                        "mediaId", saved.getId(),
                        "localFilePath", localFilePath,
                        "videoPutUrl", videoPutUrl,
                        "thumbPutUrl", thumbPutUrl
                );
            } catch (Exception e) {
                log.warn("Failed to initiate Google Drive upload for {}: {}", baseName, e.getMessage());
                return Map.of();
            }
        }

        // Fallback (when user hasn't connected Google Drive yet)
        long ver = System.currentTimeMillis();
        String videoKey = r2StorageService.buildKey("videos", conv.getUser().getId(), asset.getId() + "_" + ver + ".mp4");
        String thumbKey = r2StorageService.buildKey("thumbs", conv.getUser().getId(), asset.getId() + "_" + ver + ".jpg");
        asset.setStorageProvider("CLOUD");
        asset.setR2VideoKey(videoKey);
        asset.setR2ThumbKey(thumbKey);
        MediaAsset saved = mediaAssetRepository.save(asset);

        String videoPutUrl = r2StorageService.presignPutUrl(videoKey, "video/mp4", Duration.ofMinutes(15));
        String thumbPutUrl = r2StorageService.presignPutUrl(thumbKey, "image/jpeg", Duration.ofMinutes(15));

        return Map.of(
                "type", "media.upload_url",
                "storage", "R2",
                "mediaId", saved.getId(),
                "localFilePath", localFilePath,
                "videoPutUrl", videoPutUrl,
                "thumbPutUrl", thumbPutUrl
        );
    }

    private void handleMediaDetected(WebSocketSession session, JsonNode root) {
        String agyId = root.path("conversationId").asString("");
        String localPath = root.path("localFilePath").asString("");
        if (agyId.isBlank() || localPath.isBlank()) return;

        Integer duration = root.has("durationSec") && !root.get("durationSec").isNull()
                ? root.get("durationSec").asInt() : null;
        Long fileSize = root.has("fileSizeBytes") && !root.get("fileSizeBytes").isNull()
                ? root.get("fileSizeBytes").asLong() : null;
        Double fps = root.has("fps") && !root.get("fps").isNull()
                ? root.get("fps").asDouble() : null;
        String videoCodec = root.path("videoCodec").asString(null);
        String audioCodec = root.path("audioCodec").asString(null);
        String resolution = root.path("resolution").asString(null);
        String aspectRatio = root.path("aspectRatio").asString(null);
        Long fileModifiedAt = root.has("fileModifiedAt") && !root.get("fileModifiedAt").isNull()
                ? root.get("fileModifiedAt").asLong() : null;

        Map<String, Object> uploadMsg = registerDetectedMedia(
                agyId, localPath, duration, resolution, aspectRatio, fileSize, fps, videoCodec, audioCodec, fileModifiedAt);
        if (!uploadMsg.isEmpty()) {
            sendRaw(session, uploadMsg);
        }
    }

    @Transactional
    public void markMediaUploadComplete(String mediaId, boolean success) {
        markMediaUploadComplete(mediaId, success, null, null);
    }

    @Transactional
    public void markMediaUploadComplete(String mediaId, boolean success, String driveVideoId, String driveThumbId) {
        mediaAssetRepository.findById(mediaId).ifPresent(asset -> {
            String previousDriveVideoId = asset.getDriveFileId();
            if (previousDriveVideoId == null || previousDriveVideoId.isBlank()) {
                previousDriveVideoId = GoogleDriveStorageService.extractFileId(asset.getR2VideoKey());
            }
            String previousDriveThumbId = GoogleDriveStorageService.extractFileId(asset.getR2ThumbKey());

            if (success && driveVideoId != null && !driveVideoId.isBlank()) {
                String cleanId = driveVideoId.trim();
                asset.setR2VideoKey(GoogleDriveStorageService.GDRIVE_PREFIX + cleanId);
                asset.setStorageProvider("GOOGLE_DRIVE");
                asset.setDriveFileId(cleanId);
                asset.setDriveWebUrl(GoogleDriveStorageService.viewUrl(cleanId));
            }
            if (success && driveThumbId != null && !driveThumbId.isBlank()) {
                asset.setR2ThumbKey(GoogleDriveStorageService.GDRIVE_PREFIX + driveThumbId.trim());
            }
            // Preserve the file's real generation timestamp (createdAt) so older videos never jump ahead of newer ones
            if (asset.getCreatedAt() == null) {
                Instant now = Instant.now();
                asset.setCreatedAt(now);
                asset.setUpdatedAt(now);
            } else if (asset.getUpdatedAt() == null) {
                asset.setUpdatedAt(asset.getCreatedAt());
            }
            // Never let a stale/duplicate failed upload overwrite an already-READY video!
            if (!success && (asset.getSyncStatus() == MediaAsset.SyncStatus.READY
                    || (asset.getDriveFileId() != null && !asset.getDriveFileId().isBlank()))) {
                log.info("Ignoring stale upload failure for already-READY media {}", mediaId);
                return;
            }
            asset.setSyncStatus(success ? MediaAsset.SyncStatus.READY : MediaAsset.SyncStatus.FAILED);
            MediaAsset saved = mediaAssetRepository.save(asset);

            if (success) {
                Optional<SocialAccount> driveAccOpt = googleDriveStorageService.findDriveAccountForAsset(saved);

                // Clean up orphaned previous Google Drive copy when the same MediaAsset was re-uploaded
                if (driveAccOpt.isPresent()) {
                    SocialAccount driveAcc = driveAccOpt.get();
                    if (previousDriveVideoId != null && !previousDriveVideoId.isBlank()
                            && driveVideoId != null && !previousDriveVideoId.equals(driveVideoId.trim())) {
                        googleDriveStorageService.deleteFile(driveAcc, previousDriveVideoId);
                    }
                    if (previousDriveThumbId != null && !previousDriveThumbId.isBlank()
                            && driveThumbId != null && !previousDriveThumbId.equals(driveThumbId.trim())) {
                        googleDriveStorageService.deleteFile(driveAcc, previousDriveThumbId);
                    }
                }

                // Safely remove older unpublished duplicate versions ONLY inside a dedicated per-topic folder
                // (NEVER delete unrelated videos sharing a workspace-level ./output folder, and NEVER violate PublishJob FK!)
                if (saved.getLocalFilePath() != null) {
                    String newDir = parentDirKey(saved.getLocalFilePath());
                    if (isDedicatedTopicFolder(newDir)) {
                        for (MediaAsset other : mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(saved.getUser().getId())) {
                            if (!other.getId().equals(saved.getId())
                                    && other.getLocalFilePath() != null
                                    && parentDirKey(other.getLocalFilePath()).equals(newDir)) {
                                if (publishJobRepository.existsByMediaAssetId(other.getId())) {
                                    log.info("Keeping previous MediaAsset {} because PublishJob references it", other.getId());
                                    continue;
                                }
                                if (driveAccOpt.isPresent()) {
                                    String oldVid = other.getDriveFileId();
                                    if (oldVid == null || oldVid.isBlank()) {
                                        oldVid = GoogleDriveStorageService.extractFileId(other.getR2VideoKey());
                                    }
                                    if (oldVid != null && !oldVid.equals(saved.getDriveFileId())) {
                                        googleDriveStorageService.deleteFile(driveAccOpt.get(), oldVid);
                                    }
                                    String oldThumb = GoogleDriveStorageService.extractFileId(other.getR2ThumbKey());
                                    if (oldThumb != null && !oldThumb.equals(GoogleDriveStorageService.extractFileId(saved.getR2ThumbKey()))) {
                                        googleDriveStorageService.deleteFile(driveAccOpt.get(), oldThumb);
                                    }
                                }
                                mediaAssetRepository.delete(other);
                            }
                        }
                    }
                }

                String fileName = extractFileName(saved.getLocalFilePath());
                String driveUrl = GoogleDriveStorageService.isDriveKey(saved.getR2VideoKey())
                        ? GoogleDriveStorageService.viewUrl(GoogleDriveStorageService.extractFileId(saved.getR2VideoKey()))
                        : null;

                // Attach clean video card message (with Google Drive review link) into both Video chat AND Prompt Hub chat
                if (saved.getConversation() != null) {
                    String turnId = "media-" + saved.getId() + "-" + (driveVideoId != null ? driveVideoId : "r2");
                    String cardContent = driveUrl != null
                            ? "🎬 Video ready on Google Drive: **" + fileName + "**\nReview link: " + driveUrl
                            : "Video ready: " + fileName;

                    List<UserConversation> targets = new ArrayList<>();
                    targets.add(saved.getConversation());
                    String baseAgy = saved.getConversation().getAgyConversationId();
                    if (baseAgy != null && baseAgy.startsWith("flow-video-")) {
                        String rawBase = baseAgy.substring("flow-video-".length());
                        conversationRepository.findByAgyConversationId("flow-prompt-" + rawBase)
                                .ifPresent(targets::add);
                    } else if (baseAgy != null && !baseAgy.startsWith("prompt-eng-") && !baseAgy.startsWith("analyze-")
                            && !baseAgy.startsWith("flow-prompt-") && !baseAgy.startsWith("flow-analyze-")) {
                        conversationRepository.findByAgyConversationId("prompt-eng-" + baseAgy)
                                .ifPresent(targets::add);
                    }

                    for (UserConversation targetConv : targets) {
                        if (!chatMessageRepository.existsByConversationIdAndSourceTurnId(targetConv.getId(), turnId)) {
                            ChatMessage msg = new ChatMessage();
                            msg.setConversation(targetConv);
                            msg.setRole(ChatMessage.Role.ASSISTANT);
                            msg.setContent(cardContent);
                            msg.setMediaAssetId(saved.getId());
                            msg.setSourceTurnId(turnId);
                            ChatMessage savedMsg = chatMessageRepository.save(msg);

                            sseHubService.sendToUserOrAdmin(saved.getUser().getId(), "chat.message", Map.of(
                                    "conversationId", targetConv.getId(),
                                    "agyConversationId", targetConv.getAgyConversationId(),
                                    "id", savedMsg.getId(),
                                    "role", savedMsg.getRole().name(),
                                    "content", savedMsg.getContent(),
                                    "mediaAssetId", saved.getId(),
                                    "createdAt", savedMsg.getCreatedAt().toString()
                            ));
                        }
                    }
                }

                sseHubService.sendToUserOrAdmin(saved.getUser().getId(), "media.ready", Map.of(
                        "mediaId", saved.getId(),
                        "fileName", fileName
                ));
            }
        });
    }

    private void handleMediaUploaded(JsonNode root) {
        String mediaId = root.path("mediaId").asString("");
        boolean success = root.path("success").asBoolean(false);
        String driveVideoId = root.path("driveVideoId").asString(null);
        String driveThumbId = root.path("driveThumbId").asString(null);
        if (!mediaId.isBlank()) {
            markMediaUploadComplete(mediaId, success, driveVideoId, driveThumbId);
        }
    }

    public void sendSyncConfig() {
        WebSocketSession session = activeSession.get();
        if (session == null || !session.isOpen()) return;

        List<Map<String, Object>> linked = conversationRepository.findAll().stream()
                .map(c -> Map.<String, Object>of(
                        "agyConversationId", c.getAgyConversationId(),
                        "lastSyncedOffset", c.getLastSyncedOffset(),
                        "messageCount", chatMessageRepository.countByConversationId(c.getId())
                ))
                .toList();

        sendRaw(session, Map.of(
                "type", "sync.config",
                "linkedConversations", linked
        ));
    }

    public boolean requestTranscriptReplay(String agyConversationId) {
        if (agyConversationId == null || agyConversationId.isBlank()) return false;
        return sendToConnector(Map.of(
                "type", "transcript.replay",
                "conversationId", agyConversationId.trim()
        ));
    }

    public boolean requestMediaRescan() {
        return sendToConnector(Map.of("type", "media.rescan"));
    }

    @Transactional
    public boolean requestMediaRescanForUser(String userId) {
        if (userId != null && !userId.isBlank()) {
            List<MediaAsset> assets = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(userId);
            int resetCount = 0;
            for (MediaAsset a : assets) {
                if (a.getSyncStatus() == MediaAsset.SyncStatus.UPLOADING
                        || a.getSyncStatus() == MediaAsset.SyncStatus.FAILED) {
                    a.setSyncStatus(MediaAsset.SyncStatus.PENDING);
                    mediaAssetRepository.save(a);
                    resetCount++;
                }
            }
            if (resetCount > 0) {
                log.info("Reset {} pending/stuck MediaAsset(s) for user {} before triggering worker media.rescan", resetCount, userId);
            }
        }
        return requestMediaRescan();
    }

    private String cleanUserTranscriptContent(String raw) {
        if (raw == null) return "";
        String text = raw.trim();
        if (text.startsWith("[SOCIAL_STUDIO_")) {
            int idx = text.lastIndexOf("\nUser request:");
            if (idx >= 0) {
                text = text.substring(idx + "\nUser request:".length()).trim();
            } else {
                int rawIdx = text.lastIndexOf("\nRaw input to rewrite as a prompt:");
                if (rawIdx >= 0) {
                    text = text.substring(rawIdx + "\nRaw input to rewrite as a prompt:".length()).trim();
                }
            }
        }
        return text;
    }

    public boolean sendToConnector(Map<String, Object> message) {
        WebSocketSession session = activeSession.get();
        if (session == null || !session.isOpen()) return false;
        return sendRaw(session, message);
    }

    private boolean sendRaw(WebSocketSession session, Map<String, Object> message) {
        try {
            String json = objectMapper.writeValueAsString(message);
            synchronized (session) {
                session.sendMessage(new TextMessage(json));
            }
            return true;
        } catch (Exception e) {
            log.warn("Failed to send WSS message to connector: {}", e.getMessage());
            return false;
        }
    }

    private String extractFileName(String filePath) {
        if (filePath == null || filePath.isBlank()) return "video.mp4";
        String norm = filePath.replace('\\', '/').trim();
        int slash = norm.lastIndexOf('/');
        return slash >= 0 ? norm.substring(slash + 1) : norm;
    }

    private String prettyTitleFromPath(String filePath) {
        String name = extractFileName(filePath).replaceAll("\\.[^.]+$", "");
        name = name.replaceFirst("^(?:RivaanshPrep|GramGyanKendra|BrainoraSP|Brainora)[_-]+", "");
        name = name.replaceAll("[_-]+(?:1080x1920|1920x1080|9x16|16x9)$", "");
        name = name.replaceAll("[_-]+", " ").trim();
        return name.isBlank() ? extractFileName(filePath) : name;
    }

    private String normalizePathKey(String filePath) {
        if (filePath == null || filePath.isBlank()) return "";
        return filePath.replace('\\', '/').trim().toLowerCase();
    }

    private String parentDirKey(String filePath) {
        if (filePath == null || filePath.isBlank()) return "";
        String norm = filePath.replace('\\', '/').trim();
        int slash = norm.lastIndexOf('/');
        return slash > 0 ? norm.substring(0, slash).toLowerCase() : "";
    }

    /**
     * Returns true ONLY for dedicated per-topic subfolders (e.g. /workspace/Brainora/police_vs_army/output),
     * and false for shared channel-wide directories (e.g. /workspace/Rivaansh_Story_studio/output or /workspace/Brainora)
     * where multiple unrelated videos coexist.
     */
    public static boolean isDedicatedTopicFolder(String parentDirLower) {
        if (parentDirLower == null || parentDirLower.isBlank()) return false;
        String clean = parentDirLower.replace('\\', '/').replaceAll("^/+|/+$", "");
        String[] parts = clean.split("/");
        // Check Linux /workspace/<Channel>/... layout
        Set<String> sharedRootFolders = Set.of("output", "outputs", "flow_output", "flow_outputs", "flow_videos", "google_flow", "flow_projects", "reels", "shorts", "short", "videos");
        if (parts.length >= 2 && "workspace".equals(parts[0])) {
            if (parts.length == 2) return false; // /workspace/<Channel>
            if (parts.length == 3 && sharedRootFolders.contains(parts[2])) {
                return false; // /workspace/<Channel>/output or /flow_output or /google_flow
            }
            if (parts.length == 4 && ("google_flow".equals(parts[2]) || "flow_projects".equals(parts[2]))
                    && Set.of("output", "outputs", "final", "_shared_assets").contains(parts[3])) {
                return false;
            }
            return true; // /workspace/<Channel>/<topic_slug> or /workspace/<Channel>/google_flow/<YYYY-MM_video_slug>/final
        }
        // Check Windows D:/Social Studio/<Channel>/... layout
        for (int i = 0; i < parts.length; i++) {
            if ("social studio".equals(parts[i])) {
                int relLen = parts.length - (i + 1); // segments after "social studio"
                if (relLen <= 1) return false; // <Channel>
                if (relLen == 2 && sharedRootFolders.contains(parts[i + 2])) {
                    return false; // <Channel>/output or /flow_output or /google_flow
                }
                if (relLen == 3 && ("google_flow".equals(parts[i + 2]) || "flow_projects".equals(parts[i + 2]))
                        && Set.of("output", "outputs", "final", "_shared_assets").contains(parts[i + 3])) {
                    return false;
                }
                return true;
            }
        }
        // Generic fallback: if the last segment is "output" at depth <= 2, treat as shared
        return parts.length >= 3 && !sharedRootFolders.contains(parts[parts.length - 1]);
    }

    public LiveTurnState getLiveTurn(String agyConversationId) {
        return agyConversationId != null ? liveTurns.get(agyConversationId) : null;
    }

    public void markTurnStarted(String agyConversationId, String initialStatus) {
        if (agyConversationId == null || agyConversationId.isBlank()) return;
        liveTurns.put(agyConversationId, new LiveTurnState(
                initialStatus != null ? initialStatus : "Thinking...",
                "",
                System.currentTimeMillis()
        ));
    }

    public void markTurnStopped(String agyConversationId) {
        if (agyConversationId == null || agyConversationId.isBlank()) return;
        liveTurns.remove(agyConversationId);
    }

    public int getActiveTurnCount() {
        return liveTurns.size();
    }

    public ConnectorStatusDto getStatus() {
        WebSocketSession session = activeSession.get();
        boolean online = session != null && session.isOpen();
        return new ConnectorStatusDto(
                online,
                activePcName.get(),
                lastSeenAt.get(),
                List.copyOf(discoveredConversations)
        );
    }
}
