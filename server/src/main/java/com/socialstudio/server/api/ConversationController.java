package com.socialstudio.server.api;

import com.socialstudio.server.billing.CloudGpuService;
import com.socialstudio.server.billing.CreditCheckoutService;
import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.billing.ElevenLabsConfigService;
import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.billing.VidiqConfigService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.media.R2StorageService;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.PromptSafetyService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api")
public class ConversationController {

    public record LinkConversationRequest(
            @NotBlank String agyConversationId,
            String title,
            String userId,
            String watchedVideoDir,
            Boolean replaceExisting,
            Boolean reassign
    ) {}

    public record ConversationDto(
            String id,
            String userId,
            String username,
            String agyConversationId,
            String title,
            String watchedVideoDir,
            String runState,
            String executionMode,
            String model,
            String chatType,
            long lastSyncedOffset,
            Instant linkedAt,
            String liveStatus,
            String liveText,
            Long liveStartedAt
    ) {
        public static ConversationDto from(UserConversation c, ConnectorHubService.LiveTurnState live) {
            return new ConversationDto(
                    c.getId(),
                    c.getUser().getId(),
                    c.getUser().getUsername(),
                    c.getAgyConversationId(),
                    c.getTitle(),
                    c.getWatchedVideoDir(),
                    c.getRunState().name(),
                    c.getExecutionMode(),
                    c.getModel(),
                    c.getChatType(),
                    c.getLastSyncedOffset(),
                    c.getLinkedAt(),
                    live != null ? live.status() : null,
                    live != null ? live.text() : null,
                    live != null ? live.startedAt() : null
            );
        }

        public static ConversationDto from(UserConversation c) {
            return from(c, null);
        }
    }

    public record ChatMessageDto(
            String id,
            String role,
            String content,
            String mediaAssetId,
            Instant createdAt
    ) {
        public static ChatMessageDto from(ChatMessage m) {
            return new ChatMessageDto(
                    m.getId(),
                    m.getRole().name(),
                    m.getContent(),
                    m.getMediaAssetId(),
                    m.getCreatedAt()
            );
        }
    }

    public record AttachmentRef(String fileName, String contentType, String r2Key) {}
    public record AttachmentUploadResponse(String fileName, String contentType, String r2Key, long sizeBytes) {}
    public record SendMessageRequest(String content, List<AttachmentRef> attachments, String executionMode) {}
    public record SendMessageResponse(String requestId, ChatMessageDto message) {}

    private final UserConversationRepository conversationRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final MediaAssetRepository mediaAssetRepository;
    private final UserRepository userRepository;
    private final ConnectorHubService connectorHubService;
    private final SseHubService sseHubService;
    private final PromptSafetyService promptSafetyService;
    private final R2StorageService r2StorageService;
    private final CreditService creditService;
    private final CreditCheckoutService creditCheckoutService;
    private final ElevenLabsConfigService elevenLabsConfigService;
    private final FlowConfigService flowConfigService;
    private final VidiqConfigService vidiqConfigService;
    private final CloudGpuService cloudGpuService;

    public ConversationController(
            UserConversationRepository conversationRepository,
            ChatMessageRepository chatMessageRepository,
            MediaAssetRepository mediaAssetRepository,
            UserRepository userRepository,
            ConnectorHubService connectorHubService,
            SseHubService sseHubService,
            PromptSafetyService promptSafetyService,
            R2StorageService r2StorageService,
            CreditService creditService,
            CreditCheckoutService creditCheckoutService,
            ElevenLabsConfigService elevenLabsConfigService,
            FlowConfigService flowConfigService,
            VidiqConfigService vidiqConfigService,
            CloudGpuService cloudGpuService
    ) {
        this.conversationRepository = conversationRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.mediaAssetRepository = mediaAssetRepository;
        this.userRepository = userRepository;
        this.connectorHubService = connectorHubService;
        this.sseHubService = sseHubService;
        this.promptSafetyService = promptSafetyService;
        this.r2StorageService = r2StorageService;
        this.creditService = creditService;
        this.creditCheckoutService = creditCheckoutService;
        this.elevenLabsConfigService = elevenLabsConfigService;
        this.flowConfigService = flowConfigService;
        this.vidiqConfigService = vidiqConfigService;
        this.cloudGpuService = cloudGpuService;
    }

    @GetMapping("/connector/status")
    public ConnectorHubService.ConnectorStatusDto connectorStatus() {
        return connectorHubService.getStatus();
    }

    @GetMapping("/connector/render-runtime")
    public Map<String, Object> renderRuntime() {
        return cloudGpuService.getPublicRuntimeSnapshot();
    }

    public record ExecutionModeRequest(@NotBlank String executionMode) {}
    public record ModelRequest(String model) {}

    @GetMapping("/admin/conversations")
    @Transactional
    public List<ConversationDto> listAllConversationsAdmin() {
        // Ensure every user with a VIDEO chat also has their paired ANALYZE and PROMPT_ENGINEER rows
        // so Admin can inspect & configure models for all 3 chats per user from Team Settings.
        boolean syncNeeded = false;
        List<UserConversation> existing = conversationRepository.findAll();
        for (UserConversation conv : existing) {
            String ct = conv.getChatType();
            if (ct != null && !ct.isBlank() && !"VIDEO".equalsIgnoreCase(ct)) {
                continue;
            }
            String baseId = conv.getAgyConversationId();
            if (baseId == null || baseId.isBlank()
                    || baseId.startsWith("analyze-") || baseId.startsWith("prompt-eng-")
                    || baseId.startsWith("flow-prompt-") || baseId.startsWith("flow-analyze-") || baseId.startsWith("flow-video-")) {
                continue;
            }
            String brand = (conv.getUser().getChannelName() != null && !conv.getUser().getChannelName().isBlank())
                    ? conv.getUser().getChannelName()
                    : conv.getUser().getUsername();
            String analyzeId = "analyze-" + baseId;
            if (!conversationRepository.existsByAgyConversationId(analyzeId)) {
                UserConversation a = new UserConversation();
                a.setUser(conv.getUser());
                a.setAgyConversationId(analyzeId);
                a.setTitle(brand + " — Script & Analyze");
                a.setChatType("ANALYZE");
                a.setExecutionMode(conv.getExecutionMode() != null ? conv.getExecutionMode() : "LOCAL");
                a.setModel("gemini-helium-high");
                a.setWatchedVideoDir(conv.getWatchedVideoDir());
                conversationRepository.save(a);
                syncNeeded = true;
            }
            String promptId = "prompt-eng-" + baseId;
            if (!conversationRepository.existsByAgyConversationId(promptId)) {
                UserConversation p = new UserConversation();
                p.setUser(conv.getUser());
                p.setAgyConversationId(promptId);
                p.setTitle(brand + " — Prompt Studio");
                p.setChatType("PROMPT_ENGINEER");
                p.setExecutionMode(conv.getExecutionMode() != null ? conv.getExecutionMode() : "LOCAL");
                p.setModel("gemini-helium-high");
                p.setWatchedVideoDir(conv.getWatchedVideoDir());
                conversationRepository.save(p);
                syncNeeded = true;
            }
            // Provision separate 3 Google Flow chats ONLY when user has flowStudioEnabled == true
            if (conv.getUser().isFlowStudioEnabled()) {
                syncNeeded |= ensureFlowConversationsForBase(conv, brand);
            }
        }
        if (syncNeeded) {
            conversationRepository.flush();
            connectorHubService.sendSyncConfig();
        }
        return conversationRepository.findAll().stream()
                .map(ConversationDto::from)
                .toList();
    }

    @PatchMapping("/admin/conversations/{id}/execution-mode")
    @Transactional
    public ConversationDto setExecutionMode(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @Valid @RequestBody ExecutionModeRequest req
    ) {
        if (currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can change execution mode");
        }
        UserConversation conv = conversationRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Conversation not found"));
        conv.setExecutionMode(req.executionMode());
        UserConversation saved = conversationRepository.save(conv);
        return ConversationDto.from(saved, connectorHubService.getLiveTurn(saved.getAgyConversationId()));
    }

    @PatchMapping("/admin/conversations/{id}/model")
    @Transactional
    public ConversationDto setModel(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestBody ModelRequest req
    ) {
        if (currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can change chat model");
        }
        UserConversation conv = conversationRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Conversation not found"));
        conv.setModel(req != null ? req.model() : null);
        UserConversation saved = conversationRepository.save(conv);
        return ConversationDto.from(saved, connectorHubService.getLiveTurn(saved.getAgyConversationId()));
    }

    @GetMapping("/conversations")
    @Transactional
    public List<ConversationDto> listConversations(@AuthenticationPrincipal User user) {
        return getOrProvisionUserConversations(user, user.getRole() == User.Role.ADMIN);
    }

    @GetMapping("/admin/conversations/by-user/{userId}")
    @Transactional
    public List<ConversationDto> listConversationsForUserAdmin(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String userId
    ) {
        if (currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can inspect other users' chats");
        }
        User target = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        return getOrProvisionUserConversations(target, true);
    }

    private List<ConversationDto> getOrProvisionUserConversations(User targetUser, boolean isAdminView) {
        List<UserConversation> existing = conversationRepository.findByUserIdOrderByLinkedAtDesc(targetUser.getId());
        UserConversation videoConv = existing.stream()
                .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);
        UserConversation analyzeConv = existing.stream()
                .filter(c -> "ANALYZE".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);
        UserConversation promptEngConv = existing.stream()
                .filter(c -> "PROMPT_ENGINEER".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);
        UserConversation flowPromptConv = existing.stream()
                .filter(c -> "FLOW_PROMPT".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);
        UserConversation flowAnalyzeConv = existing.stream()
                .filter(c -> "FLOW_ANALYZE".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);
        UserConversation flowVideoConv = existing.stream()
                .filter(c -> "FLOW_VIDEO".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);

        boolean syncNeeded = false;
        String brand = (videoConv != null && videoConv.getUser().getChannelName() != null && !videoConv.getUser().getChannelName().isBlank())
                ? videoConv.getUser().getChannelName()
                : targetUser.getUsername();

        // Auto-provision paired Script & Analyze chat whenever a user has a linked Video Studio chat
        if (videoConv != null && analyzeConv == null) {
            String analyzeAgyId = "analyze-" + videoConv.getAgyConversationId();
            if (!conversationRepository.existsByAgyConversationId(analyzeAgyId)) {
                UserConversation created = new UserConversation();
                created.setUser(videoConv.getUser());
                created.setAgyConversationId(analyzeAgyId);
                created.setTitle(brand + " — Script & Analyze");
                created.setChatType("ANALYZE");
                created.setExecutionMode("LOCAL");
                created.setModel("gemini-helium-high");
                analyzeConv = conversationRepository.save(created);
                syncNeeded = true;
            } else {
                analyzeConv = conversationRepository.findByAgyConversationId(analyzeAgyId).orElse(null);
            }
        }

        // Always auto-provision Prompt Engineer hub chat (primary entry chat that decides Analyze vs Video)
        if (videoConv != null && promptEngConv == null) {
            String engAgyId = "prompt-eng-" + videoConv.getAgyConversationId();
            if (!conversationRepository.existsByAgyConversationId(engAgyId)) {
                UserConversation created = new UserConversation();
                created.setUser(videoConv.getUser());
                created.setAgyConversationId(engAgyId);
                created.setTitle(brand + " — Prompt Studio");
                created.setChatType("PROMPT_ENGINEER");
                created.setExecutionMode("LOCAL");
                created.setModel("gemini-helium-high");
                promptEngConv = conversationRepository.save(created);
                syncNeeded = true;
            } else {
                promptEngConv = conversationRepository.findByAgyConversationId(engAgyId).orElse(null);
            }
        }

        // Provision 3 separate Google Flow Studio chats ONLY when flowStudioEnabled == true!
        boolean flowEnabled = targetUser.isFlowStudioEnabled();
        if (videoConv != null && flowEnabled) {
            if (flowPromptConv == null || flowAnalyzeConv == null || flowVideoConv == null) {
                if (ensureFlowConversationsForBase(videoConv, brand)) {
                    syncNeeded = true;
                }
                String baseId = videoConv.getAgyConversationId();
                if (flowPromptConv == null) flowPromptConv = conversationRepository.findByAgyConversationId("flow-prompt-" + baseId).orElse(null);
                if (flowAnalyzeConv == null) flowAnalyzeConv = conversationRepository.findByAgyConversationId("flow-analyze-" + baseId).orElse(null);
                if (flowVideoConv == null) flowVideoConv = conversationRepository.findByAgyConversationId("flow-video-" + baseId).orElse(null);
            }
        }

        if (syncNeeded) {
            connectorHubService.sendSyncConfig();
        }

        // Order:
        // 1. Motion Studio: Prompt -> Analyze -> Video
        // 2. Google Flow Studio (ONLY if enabled): Flow Prompt -> Flow Analyze -> Flow Video
        List<UserConversation> result = new ArrayList<>();
        if (promptEngConv != null) {
            result.add(promptEngConv);
        }
        if (isAdminView) {
            if (analyzeConv != null) result.add(analyzeConv);
            if (videoConv != null) result.add(videoConv);
        } else if (result.isEmpty() && videoConv != null) {
            result.add(videoConv);
        }
        if (flowEnabled) {
            if (flowPromptConv != null) result.add(flowPromptConv);
            if (isAdminView) {
                if (flowAnalyzeConv != null) result.add(flowAnalyzeConv);
                if (flowVideoConv != null) result.add(flowVideoConv);
            }
        }
        return result.stream()
                .map(c -> ConversationDto.from(c, connectorHubService.getLiveTurn(c.getAgyConversationId())))
                .toList();
    }

    private boolean ensureFlowConversationsForBase(UserConversation videoConv, String brand) {
        if (videoConv == null || videoConv.getAgyConversationId() == null) return false;
        String baseId = videoConv.getAgyConversationId();
        boolean createdAny = false;
        String execMode = videoConv.getExecutionMode() != null ? videoConv.getExecutionMode() : "LOCAL";

        String flowPromptId = "flow-prompt-" + baseId;
        if (!conversationRepository.existsByAgyConversationId(flowPromptId)) {
            UserConversation fp = new UserConversation();
            fp.setUser(videoConv.getUser());
            fp.setAgyConversationId(flowPromptId);
            fp.setTitle(brand + " — Flow Prompt Studio");
            fp.setChatType("FLOW_PROMPT");
            fp.setExecutionMode(execMode);
            fp.setModel("gemini-helium-high");
            fp.setWatchedVideoDir(videoConv.getWatchedVideoDir());
            conversationRepository.save(fp);
            createdAny = true;
        }
        String flowAnalyzeId = "flow-analyze-" + baseId;
        if (!conversationRepository.existsByAgyConversationId(flowAnalyzeId)) {
            UserConversation fa = new UserConversation();
            fa.setUser(videoConv.getUser());
            fa.setAgyConversationId(flowAnalyzeId);
            fa.setTitle(brand + " — Flow Script (6-8s)");
            fa.setChatType("FLOW_ANALYZE");
            fa.setExecutionMode(execMode);
            fa.setModel("gemini-helium-high");
            fa.setWatchedVideoDir(videoConv.getWatchedVideoDir());
            conversationRepository.save(fa);
            createdAny = true;
        }
        String flowVideoId = "flow-video-" + baseId;
        if (!conversationRepository.existsByAgyConversationId(flowVideoId)) {
            UserConversation fv = new UserConversation();
            fv.setUser(videoConv.getUser());
            fv.setAgyConversationId(flowVideoId);
            fv.setTitle(brand + " — Flow Video Director");
            fv.setChatType("FLOW_VIDEO");
            fv.setExecutionMode(execMode);
            fv.setModel("gemini-helium-xhigh");
            fv.setWatchedVideoDir(videoConv.getWatchedVideoDir());
            conversationRepository.save(fv);
            createdAny = true;
        }
        return createdAny;
    }

    @PostMapping("/conversations/link")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public ConversationDto linkConversation(
            @AuthenticationPrincipal User currentUser,
            @Valid @RequestBody LinkConversationRequest request
    ) {
        if (currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can link or assign conversation IDs");
        }

        String agyId = request.agyConversationId().trim();
        boolean allowReplace = Boolean.TRUE.equals(request.replaceExisting());
        boolean allowReassign = Boolean.TRUE.equals(request.reassign());

        final User owner = (request.userId() != null && !request.userId().isBlank())
                ? userRepository.findById(request.userId())
                        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Target user not found"))
                : currentUser;

        var existingByAgyOpt = conversationRepository.findByAgyConversationId(agyId);
        if (existingByAgyOpt.isPresent()) {
            UserConversation existingByAgy = existingByAgyOpt.get();
            final String existingByAgyId = existingByAgy.getId();
            if (existingByAgy.getUser().getId().equals(owner.getId())) {
                if (request.title() != null && !request.title().isBlank()) {
                    existingByAgy.setTitle(request.title().trim());
                    existingByAgy = conversationRepository.save(existingByAgy);
                }
                if (chatMessageRepository.countByConversationId(existingByAgy.getId()) == 0) {
                    connectorHubService.requestTranscriptReplay(agyId);
                }
                return ConversationDto.from(existingByAgy, connectorHubService.getLiveTurn(agyId));
            }
            if (!allowReassign) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Conversation ID is already linked to @" + existingByAgy.getUser().getUsername()
                                + ". Use Reassign to move it safely to @" + owner.getUsername() + "."
                );
            }
            // Check if destination owner already has a different VIDEO chat before overwriting it
            List<UserConversation> ownerExisting = conversationRepository.findByUserIdOrderByLinkedAtDesc(owner.getId());
            List<UserConversation> ownerOldVideos = ownerExisting.stream()
                    .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()) && !c.getId().equals(existingByAgyId))
                    .toList();
            if (!ownerOldVideos.isEmpty() && !allowReplace) {
                String oldShort = ownerOldVideos.get(0).getAgyConversationId();
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "@" + owner.getUsername() + " already has a linked Video chat (" + oldShort
                                + "). Confirm replacement to avoid losing existing chat history."
                );
            }
            for (UserConversation old : ownerOldVideos) {
                detachAndDeleteConversation(old);
            }
            conversationRepository.flush();

            String previousOwnerId = existingByAgy.getUser().getId();
            existingByAgy.setUser(owner);
            if (request.title() != null && !request.title().isBlank()) {
                existingByAgy.setTitle(request.title().trim());
            }
            UserConversation moved = conversationRepository.save(existingByAgy);

            // Also move paired analyze- and prompt-eng- chats if they belonged to the previous owner
            for (String prefix : List.of("analyze-", "prompt-eng-")) {
                conversationRepository.findByAgyConversationId(prefix + agyId).ifPresent(paired -> {
                    if (paired.getUser().getId().equals(previousOwnerId)) {
                        paired.setUser(owner);
                        conversationRepository.save(paired);
                    }
                });
            }
            conversationRepository.flush();
            connectorHubService.sendSyncConfig();
            if (chatMessageRepository.countByConversationId(moved.getId()) == 0) {
                connectorHubService.requestTranscriptReplay(agyId);
            }
            return ConversationDto.from(moved, connectorHubService.getLiveTurn(agyId));
        }

        // Enforce 1 VIDEO chat per user, but NEVER silently delete existing chat history without replaceExisting=true
        List<UserConversation> existing = conversationRepository.findByUserIdOrderByLinkedAtDesc(owner.getId());
        List<UserConversation> existingVideos = existing.stream()
                .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()))
                .toList();
        if (!existingVideos.isEmpty() && !allowReplace) {
            String oldShort = existingVideos.get(0).getAgyConversationId();
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "@" + owner.getUsername() + " already has a linked Video chat (" + oldShort
                            + "). Confirm replacement to avoid losing existing chat history."
            );
        }
        for (UserConversation old : existingVideos) {
            detachAndDeleteConversation(old);
        }
        conversationRepository.flush();

        UserConversation conv = new UserConversation();
        conv.setUser(owner);
        conv.setAgyConversationId(agyId);
        conv.setChatType("VIDEO");
        conv.setTitle(request.title() != null && !request.title().isBlank()
                ? request.title().trim()
                : "Chat " + agyId.substring(0, Math.min(8, agyId.length())));
        conv.setWatchedVideoDir(request.watchedVideoDir());
        UserConversation saved = conversationRepository.save(conv);

        if (owner.isFlowStudioEnabled()) {
            String brand = (owner.getChannelName() != null && !owner.getChannelName().isBlank())
                    ? owner.getChannelName().trim()
                    : owner.getUsername();
            ensureFlowConversationsForBase(saved, brand);
            conversationRepository.flush();
            String safeFolder = brand.replaceAll("[^a-zA-Z0-9_-]+", "_").replaceAll("^_+|_+$", "");
            if (safeFolder.isBlank()) safeFolder = "Channel_" + owner.getUsername().replaceAll("[^a-zA-Z0-9]", "");
            if (safeFolder.length() > 40) safeFolder = safeFolder.substring(0, 40);
            connectorHubService.sendToConnector(Map.of(
                    "type", "workspace.provision_flow",
                    "conversationId", agyId,
                    "folderName", safeFolder,
                    "channelName", brand,
                    "username", owner.getUsername(),
                    "contentNiche", owner.getContentNiche() != null ? owner.getContentNiche() : "",
                    "trainChats", true,
                    "upgradeRules", false
            ));
        }

        // Immediately tell the PC/Docker Connector to sync this conversationId AND replay saved history
        connectorHubService.sendSyncConfig();
        connectorHubService.requestTranscriptReplay(agyId);

        return ConversationDto.from(saved);
    }

    @PostMapping("/admin/conversations/{id}/restore-history")
    public Map<String, Object> restoreConversationHistory(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id
    ) {
        if (currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can restore chat history");
        }
        UserConversation conv = conversationRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Conversation not found"));
        if (!connectorHubService.getStatus().online()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PC/Docker Connector is offline");
        }
        List<String> replayed = new ArrayList<>();
        connectorHubService.requestTranscriptReplay(conv.getAgyConversationId());
        replayed.add(conv.getAgyConversationId());
        // If called on a VIDEO chat, also replay its paired ANALYZE and PROMPT_ENGINEER chats if empty
        if ("VIDEO".equalsIgnoreCase(conv.getChatType())) {
            String baseId = conv.getAgyConversationId();
            for (String pairedId : List.of("analyze-" + baseId, "prompt-eng-" + baseId)) {
                if (conversationRepository.existsByAgyConversationId(pairedId)) {
                    connectorHubService.requestTranscriptReplay(pairedId);
                    replayed.add(pairedId);
                }
            }
        }
        return Map.of("status", "replaying", "conversationIds", replayed);
    }

    @DeleteMapping("/conversations/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void unlinkConversation(@AuthenticationPrincipal User currentUser, @PathVariable String id) {
        if (currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can unlink conversations");
        }
        UserConversation conv = requireAccess(currentUser, id);
        detachAndDeleteConversation(conv);
        connectorHubService.sendSyncConfig();
    }

    private void detachAndDeleteConversation(UserConversation conv) {
        mediaAssetRepository.findByConversationIdOrderByCreatedAtDesc(conv.getId()).forEach(m -> {
            m.setConversation(null);
            mediaAssetRepository.save(m);
        });
        chatMessageRepository.deleteAll(chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(conv.getId()));
        conversationRepository.delete(conv);
    }

    public record ChatMessagePageDto(
            List<ChatMessageDto> messages,
            boolean hasMore,
            Instant nextBeforeCreatedAt,
            String nextBeforeId,
            long totalCount
    ) {}

    @GetMapping("/conversations/{id}/messages")
    public List<ChatMessageDto> getMessages(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestParam(value = "limit", required = false) Integer limit
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        if (limit != null && limit > 0) {
            int safeLimit = Math.min(limit, 200);
            List<ChatMessage> desc = new ArrayList<>(
                    chatMessageRepository.findLatestPage(conv.getId(), PageRequest.of(0, safeLimit))
            );
            Collections.reverse(desc);
            return desc.stream().map(ChatMessageDto::from).toList();
        }
        return chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(conv.getId())
                .stream()
                .map(ChatMessageDto::from)
                .toList();
    }

    /**
     * Cursor-paginated messages endpoint:
     *  - Initial chat open (no cursor): loads ONLY the latest `limit` messages (default 16) in chronological ASC order.
     *  - Scroll up (with `beforeCreatedAt` + `beforeId`): loads the previous chunk strictly older than the cursor.
     */
    @GetMapping("/conversations/{id}/messages/page")
    public ChatMessagePageDto getMessagesPage(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestParam(value = "limit", required = false) Integer limit,
            @RequestParam(value = "beforeCreatedAt", required = false) String beforeCreatedAtRaw,
            @RequestParam(value = "beforeId", required = false) String beforeId
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        int safeLimit = (limit == null || limit <= 0) ? 16 : Math.min(limit, 100);
        PageRequest pageReq = PageRequest.of(0, safeLimit + 1);

        List<ChatMessage> fetchedDesc;
        if (beforeCreatedAtRaw != null && !beforeCreatedAtRaw.isBlank()) {
            Instant beforeTs;
            try {
                beforeTs = Instant.parse(beforeCreatedAtRaw.trim());
            } catch (Exception e) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid beforeCreatedAt timestamp");
            }
            if (beforeId != null && !beforeId.isBlank()) {
                fetchedDesc = new ArrayList<>(
                        chatMessageRepository.findOlderPage(conv.getId(), beforeTs, beforeId.trim(), pageReq)
                );
            } else {
                fetchedDesc = new ArrayList<>(
                        chatMessageRepository.findOlderBeforeTime(conv.getId(), beforeTs, pageReq)
                );
            }
        } else {
            fetchedDesc = new ArrayList<>(chatMessageRepository.findLatestPage(conv.getId(), pageReq));
        }

        boolean hasMore = fetchedDesc.size() > safeLimit;
        if (hasMore) {
            fetchedDesc = new ArrayList<>(fetchedDesc.subList(0, safeLimit));
        }
        Collections.reverse(fetchedDesc);

        List<ChatMessageDto> dtos = fetchedDesc.stream().map(ChatMessageDto::from).toList();
        ChatMessage oldest = fetchedDesc.isEmpty() ? null : fetchedDesc.get(0);
        long totalCount = chatMessageRepository.countByConversationId(conv.getId());
        return new ChatMessagePageDto(
                dtos,
                hasMore,
                (hasMore && oldest != null) ? oldest.getCreatedAt() : null,
                (hasMore && oldest != null) ? oldest.getId() : null,
                totalCount
        );
    }

    @GetMapping("/conversations/{id}/flow-progress")
    public Map<String, Object> getFlowProgress(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestParam(value = "projectRelDir", required = false) String projectRelDir
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        Map<String, Object> progress = connectorHubService.getOrFetchFlowProgress(
                conv.getAgyConversationId(),
                projectRelDir
        );
        Map<String, Object> res = new LinkedHashMap<>();
        res.put("available", progress != null);
        res.put("progress", progress);
        return res;
    }

    @GetMapping("/conversations/{id}/flow-asset")
    public org.springframework.http.ResponseEntity<byte[]> getFlowWorkspaceAsset(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestParam("path") String relPath,
            @RequestParam(value = "v", required = false) String version
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        try {
            ConnectorHubService.WorkspaceImageAsset asset =
                    connectorHubService.fetchWorkspaceImage(conv.getAgyConversationId(), relPath, version);
            return org.springframework.http.ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(asset.contentType()))
                    .header("Cache-Control", "private, max-age=300")
                    .body(asset.bytes());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (IllegalStateException e) {
            String msg = e.getMessage() != null ? e.getMessage() : "Asset unavailable";
            HttpStatus status = msg.toLowerCase().contains("not found")
                    ? HttpStatus.NOT_FOUND
                    : HttpStatus.BAD_GATEWAY;
            throw new ResponseStatusException(status, msg);
        }
    }

    /**
     * Fast Google Drive preview endpoint for Character, Environment, QA, and Start-Frame sheets.
     * Streams directly from the owner's connected Google Drive (with in-memory LRU cache & 24h
     * browser cache) so galleries load instantly even when the PC/Docker worker is busy or offline.
     */
    @GetMapping("/conversations/{id}/flow-drive-image/{fileId}")
    public org.springframework.http.ResponseEntity<byte[]> getFlowDriveImagePreview(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @PathVariable String fileId,
            @RequestParam(value = "v", required = false) String version
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        try {
            ConnectorHubService.WorkspaceImageAsset asset =
                    connectorHubService.fetchDriveImageCached(conv, fileId, version);
            return org.springframework.http.ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(asset.contentType()))
                    .header("Cache-Control", "private, max-age=86400")
                    .body(asset.bytes());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (IllegalStateException e) {
            String msg = e.getMessage() != null ? e.getMessage() : "Google Drive image unavailable";
            HttpStatus status = msg.contains("(404)") || msg.toLowerCase().contains("not found")
                    ? HttpStatus.NOT_FOUND
                    : HttpStatus.BAD_GATEWAY;
            throw new ResponseStatusException(status, msg);
        }
    }

    /**
     * Direct HTTP binary callback used by pc-connector to deliver requested Flow sheet images
     * without ever pushing large binary/base64 payloads across the control WebSocket frame.
     */
    @PostMapping("/connector/flow-asset/{requestId}")
    public Map<String, Object> receiveConnectorFlowAsset(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String requestId,
            @RequestHeader(value = "Content-Type", required = false) String contentType,
            @RequestParam(value = "error", required = false) String error,
            @RequestBody(required = false) byte[] body
    ) {
        if (currentUser == null || currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Connector access required");
        }
        boolean matched = connectorHubService.completeWorkspaceImageUpload(requestId, body, contentType, error);
        return Map.of("ok", matched);
    }

    /**
     * Direct HTTPS ingestion for large Flow progress snapshots (manifest + characters + QA sheets)
     * so 90+ KB manifests never risk WebSocket frame size limits or drops.
     */
    @PostMapping("/connector/flow-progress")
    @SuppressWarnings("unchecked")
    public Map<String, Object> receiveConnectorFlowProgress(
            @AuthenticationPrincipal User currentUser,
            @RequestBody Map<String, Object> payload
    ) {
        if (currentUser == null || currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Connector access required");
        }
        Object rawConv = payload.get("conversationId");
        Object rawBase = payload.get("baseConversationId");
        String convId = rawConv != null && !String.valueOf(rawConv).isBlank()
                ? String.valueOf(rawConv)
                : (rawBase != null ? String.valueOf(rawBase) : "");
        Object rawProgress = payload.get("progress");
        if (convId.isBlank() || !(rawProgress instanceof Map<?, ?> map)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid flow.progress payload");
        }
        String studioScope = payload.get("studioScope") != null
                ? String.valueOf(payload.get("studioScope"))
                : (map.get("studioScope") != null ? String.valueOf(map.get("studioScope")) : null);
        String requestId = payload.get("requestId") != null
                ? String.valueOf(payload.get("requestId"))
                : null;
        String projectRelDir = payload.get("projectRelDir") != null
                ? String.valueOf(payload.get("projectRelDir"))
                : null;
        connectorHubService.updateFlowProgress(convId, (Map<String, Object>) map, studioScope, requestId, projectRelDir);
        return Map.of("ok", true);
    }

    /**
     * Trigger immediate organized Google Drive sync of all story images, QA sheets,
     * and scripts/bible into a dedicated per-video folder on the creator's connected Drive.
     */
    @PostMapping("/conversations/{id}/flow-drive-sync")
    public Map<String, Object> triggerFlowDriveSync(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestParam(value = "force", defaultValue = "true") boolean force
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        if (!connectorHubService.getStatus().online()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PC/Docker Connector is offline");
        }
        boolean sent = connectorHubService.requestFlowDriveSync(conv.getAgyConversationId(), force);
        return Map.of("ok", sent, "status", sent ? "syncing" : "offline");
    }

    /**
     * Direct binary asset upload from pc-connector into an organized per-video folder
     * on the conversation owner's connected Google Drive (01_Characters, 02_Environments,
     * 03_QA_Sheets, 04_Start_Frames/Scene_XX, 05_Script_&_Bible, 06_Final_Video).
     */
    @PostMapping("/connector/flow-asset-upload")
    public Map<String, Object> uploadConnectorFlowAssetToDrive(
            @AuthenticationPrincipal User currentUser,
            @RequestParam("conversationId") String conversationId,
            @RequestParam(value = "studioScope", required = false) String studioScope,
            @RequestParam("videoFolder") String videoFolder,
            @RequestParam(value = "subPath", required = false, defaultValue = "") String subPath,
            @RequestParam("fileName") String fileName,
            @RequestHeader(value = "Content-Type", required = false) String contentType,
            @RequestBody(required = false) byte[] body
    ) {
        if (currentUser == null || currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Connector access required");
        }
        if (body == null || body.length == 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Empty file body");
        }
        if (body.length > 85 * 1024 * 1024) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Asset exceeds 85 MB limit");
        }
        return connectorHubService.uploadFlowAssetToDrive(
                conversationId, videoFolder, subPath, fileName, contentType, body, studioScope);
    }

    /**
     * Receives live organized Drive sync progress & folder URL from pc-connector
     * so the UI displays a direct "Drive Folder" link + live synced asset counts.
     */
    @PostMapping("/connector/flow-drive-status")
    @SuppressWarnings("unchecked")
    public Map<String, Object> receiveConnectorFlowDriveStatus(
            @AuthenticationPrincipal User currentUser,
            @RequestBody Map<String, Object> payload
    ) {
        if (currentUser == null || currentUser.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Connector access required");
        }
        Object rawConv = payload.get("conversationId");
        Object rawBase = payload.get("baseConversationId");
        String convId = rawConv != null && !String.valueOf(rawConv).isBlank()
                ? String.valueOf(rawConv)
                : (rawBase != null ? String.valueOf(rawBase) : "");
        Object rawStatus = payload.get("driveSync");
        if (convId.isBlank() || !(rawStatus instanceof Map<?, ?> map)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid driveSync payload");
        }
        String studioScope = payload.get("studioScope") != null
                ? String.valueOf(payload.get("studioScope"))
                : null;
        connectorHubService.updateFlowDriveSyncStatus(convId, (Map<String, Object>) map, studioScope);
        return Map.of("ok", true);
    }

    @PostMapping(value = "/conversations/{id}/attachments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public AttachmentUploadResponse uploadAttachment(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestParam("file") MultipartFile file
    ) throws Exception {
        requireAccess(currentUser, id);
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Empty file");
        }
        if (file.getSize() > 20L * 1024 * 1024) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "File too large (max 20 MB)");
        }

        String origName = file.getOriginalFilename() != null ? file.getOriginalFilename() : "file";
        String safeName = origName.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (safeName.isBlank()) safeName = "attachment";
        String contentType = file.getContentType() != null ? file.getContentType() : "application/octet-stream";
        String key = r2StorageService.buildKey("attachments", currentUser.getId(), UUID.randomUUID() + "_" + safeName);

        r2StorageService.putBytes(key, file.getBytes(), contentType);
        return new AttachmentUploadResponse(origName, contentType, key, file.getSize());
    }

    @PostMapping("/conversations/{id}/messages")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @Transactional
    public SendMessageResponse sendMessage(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @Valid @RequestBody SendMessageRequest request
    ) {
        UserConversation conv = requireAccess(currentUser, id);

        List<AttachmentRef> attachments = request.attachments() != null ? request.attachments() : List.of();
        String rawPrompt = request.content() != null ? request.content().trim() : "";
        if (rawPrompt.isBlank() && attachments.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Message or attachment is required");
        }
        String prompt = rawPrompt.isBlank() ? "Please inspect the attached file(s)." : rawPrompt;

        PromptSafetyService.SafetyResult safety = promptSafetyService.checkPrompt(prompt);
        if (!safety.safe()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsafe prompt blocked: " + safety.reason());
        }

        // Enforce Admin-configured max video duration (default 0-3 min for creators; 0 = unlimited / long video allowed)
        int maxVideoMinutes = conv.getUser().getMaxVideoMinutes();
        if (maxVideoMinutes > 0) {
            PromptSafetyService.SafetyResult durationCheck = promptSafetyService.checkVideoDurationRequest(prompt, maxVideoMinutes);
            if (!durationCheck.safe()) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, durationCheck.reason());
            }
        }

        if (!connectorHubService.getStatus().online()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PC Connector is offline");
        }

        // Mandatory first-payment 3-chat training gate (ZERO credits charged until all 3 chats are trained!)
        User convOwner = userRepository.findById(conv.getUser().getId()).orElse(conv.getUser());
        if (convOwner.getRole() != User.Role.ADMIN && !convOwner.isStudioTrained()) {
            if ("TRAINING".equalsIgnoreCase(convOwner.getStudioTrainingStatus())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Your 3 AI Studio chats (Prompt Engineer, Script & Analyze, Video Studio) are finishing initial training (~30s). Please wait a moment!");
            }
            if (convOwner.getCreditBalance() > 0 || convOwner.getTotalCreditsPurchased() > 0) {
                creditCheckoutService.provisionStudioIfNeeded(convOwner, true);
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Starting initial 3-chat AI Studio training now (~30s). Please wait a moment before sending your first prompt!");
            }
        }

        String requestId = UUID.randomUUID().toString();

        boolean isFlowChat = conv.isFlowChat();
        boolean isFlowPromptHub = "FLOW_PROMPT".equalsIgnoreCase(conv.getChatType());
        boolean isFlowAnalyzeDirect = "FLOW_ANALYZE".equalsIgnoreCase(conv.getChatType());
        Map<String, Object> resolvedFlowConfig = null;

        // Hard Gate 1 & Gate 2:
        // - Flow chats require flowStudioEnabled == true AND sufficient high-credit balance for the chosen model!
        // - Standard Motion chats keep existing 1:1 ElevenLabs credit verification.
        CreditService.ChargeResult creditCharge;
        if (isFlowChat) {
            flowConfigService.assertFlowEnabled(convOwner);
            String activeFlowModel = FlowConfigService.normalizeModel(convOwner.getFlowModel());
            long sceneCost = flowConfigService.getPricingConfig().creditsForModel(activeFlowModel);
            creditCharge = creditService.checkFlowTurnStart(convOwner, conv.getChatType(), activeFlowModel, sceneCost);
            resolvedFlowConfig = flowConfigService.buildWorkerFlowConfig(
                    convOwner,
                    creditCharge.remainingCredits(),
                    creditCharge.unlimited()
            );
        } else {
            creditCharge = creditService.checkAndChargeTurnStart(
                    convOwner,
                    conv.getChatType(),
                    requestId
            );
        }

        boolean alreadyRunning = conv.getRunState() == UserConversation.RunState.RUNNING;
        String visibleContent = prompt;
        List<Map<String, String>> attachmentPayloads = new ArrayList<>();
        if (!attachments.isEmpty()) {
            List<String> names = new ArrayList<>();
            List<String> imageMarkdowns = new ArrayList<>();
            for (AttachmentRef att : attachments) {
                if (att == null || att.r2Key() == null || att.r2Key().isBlank()) continue;
                String fileName = att.fileName() != null && !att.fileName().isBlank() ? att.fileName() : "file";
                String ct = att.contentType() != null ? att.contentType() : "application/octet-stream";
                names.add(fileName);
                String downloadUrl = r2StorageService.presignGetUrl(att.r2Key(), Duration.ofHours(1));
                if (downloadUrl != null) {
                    attachmentPayloads.add(Map.of(
                            "fileName", fileName,
                            "contentType", ct,
                            "downloadUrl", downloadUrl
                    ));
                }
                if (ct.toLowerCase().startsWith("image/") || fileName.toLowerCase().matches(".*\\.(png|jpe?g|webp|gif)$")) {
                    String previewUrl = r2StorageService.presignGetUrl(att.r2Key(), Duration.ofDays(7));
                    if (previewUrl != null) {
                        imageMarkdowns.add("![" + fileName + "](" + previewUrl + ")");
                    }
                }
            }
            if (!imageMarkdowns.isEmpty()) {
                visibleContent = String.join("\n", imageMarkdowns) + "\n" + prompt;
            } else if (!names.isEmpty()) {
                visibleContent = "📎 " + String.join(", ", names) + "\n" + prompt;
            }
        }

        ChatMessage userMsg = new ChatMessage();
        userMsg.setConversation(conv);
        userMsg.setRole(ChatMessage.Role.USER);
        userMsg.setContent(visibleContent);
        userMsg.setSourceTurnId("mobile-user-" + requestId);
        ChatMessage saved = chatMessageRepository.save(userMsg);

        conv.setRunState(UserConversation.RunState.RUNNING);
        conversationRepository.save(conv);
        if (!alreadyRunning) {
            connectorHubService.markTurnStarted(conv.getAgyConversationId(), "Thinking...");
        } else {
            sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.status", Map.of(
                    "conversationId", conv.getId(),
                    "agyConversationId", conv.getAgyConversationId(),
                    "requestId", requestId,
                    "status", "Follow-up queued — will run right after current task..."
            ));
        }

        // Execution mode is controlled strictly by Admin in Team settings (never overridable by operators)
        String execMode = conv.getExecutionMode();

        // Resolve active ElevenLabs voice & synthesis config scoped separately for Motion Studio vs Google Flow Studio
        Map<String, Object> resolvedElevenLabs = elevenLabsConfigService.resolveForUser(convOwner, isFlowChat).toMap();

        boolean isPromptHub = "PROMPT_ENGINEER".equalsIgnoreCase(conv.getChatType());
        boolean isAnalyzeDirect = "ANALYZE".equalsIgnoreCase(conv.getChatType());
        boolean isAnyPromptHub = isPromptHub || isFlowPromptHub;

        String wrappedPrompt;
        if (isFlowAnalyzeDirect) {
            wrappedPrompt = promptSafetyService.wrapForFlowAnalyzerExecution(prompt, maxVideoMinutes);
        } else if (isFlowChat) {
            wrappedPrompt = promptSafetyService.wrapForFlowVideoExecution(
                    prompt,
                    maxVideoMinutes,
                    creditCharge.remainingCredits(),
                    creditCharge.unlimited(),
                    resolvedElevenLabs,
                    resolvedFlowConfig
            );
        } else if (isAnalyzeDirect) {
            wrappedPrompt = promptSafetyService.wrapForAnalyzerExecution(prompt, maxVideoMinutes);
        } else {
            // If creator has Motion Hybrid Google Flow enabled (e.g. Brainora 1-5 Omni 1.2 Flash Text-to-Video B-roll clips),
            // authorize the hybrid Flow budget while keeping Motion Studio's HyperFrames + ElevenLabs VO workflow active!
            if (convOwner.isMotionFlowEnabled()) {
                resolvedFlowConfig = flowConfigService.buildWorkerMotionFlowConfig(
                        convOwner,
                        creditCharge.remainingCredits(),
                        creditCharge.unlimited()
                );
            }
            // Both PROMPT_ENGINEER (front-door hub) and VIDEO carry full Video execution guardrails;
            // if Prompt Engineer decides ROUTE: ANALYZE, worker swaps in analyzePromptPrefix automatically.
            wrappedPrompt = promptSafetyService.wrapForSafeExecution(
                    prompt,
                    maxVideoMinutes,
                    creditCharge.remainingCredits(),
                    creditCharge.unlimited(),
                    resolvedElevenLabs,
                    resolvedFlowConfig
            );
        }

        // Soft fair-use priority: first N videos/day (default 4, admin-configurable) run at NORMAL priority;
        // beyond N videos/day NEVER blocks or shows "limit exceeded" — runs immediately if worker is free,
        // or queues behind normal-priority users with gentle pacing when the studio is busy.
        Instant startOfTodayIst = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata"))
                .atStartOfDay(java.time.ZoneId.of("Asia/Kolkata"))
                .toInstant();
        long videosToday = mediaAssetRepository.countByUserIdAndCreatedAtAfter(conv.getUser().getId(), startOfTodayIst);
        String priority = (currentUser.getRole() != User.Role.ADMIN
                && videosToday >= conv.getUser().getDailyVideoLimit())
                ? "LOW"
                : "NORMAL";

        String baseVideoAgyId = conv.getAgyConversationId();
        for (String prefix : List.of("prompt-eng-", "analyze-", "flow-prompt-", "flow-analyze-", "flow-video-")) {
            if (baseVideoAgyId.startsWith(prefix)) {
                baseVideoAgyId = baseVideoAgyId.substring(prefix.length());
                break;
            }
        }

        String videoTargetAgyId = isFlowChat ? ("flow-video-" + baseVideoAgyId) : baseVideoAgyId;
        String analyzeTargetAgyId = isFlowChat ? ("flow-analyze-" + baseVideoAgyId) : ("analyze-" + baseVideoAgyId);
        String promptRouterAgyId = isFlowChat ? ("flow-prompt-" + baseVideoAgyId) : ("prompt-eng-" + baseVideoAgyId);

        String videoModel = "gemini-helium-xhigh";
        String analyzeModel = "gemini-helium-high";
        String promptEngineerModel = conversationRepository.findByAgyConversationId(promptRouterAgyId)
                .map(UserConversation::getModel)
                .filter(m -> m != null && !m.isBlank())
                .orElse("gemini-helium-high");
        String recentAssistantContext = "";
        if (isAnyPromptHub) {
            if (conv.getModel() != null && !conv.getModel().isBlank()) {
                promptEngineerModel = conv.getModel();
            }
            videoModel = conversationRepository.findByAgyConversationId(videoTargetAgyId)
                    .map(UserConversation::getModel)
                    .filter(m -> m != null && !m.isBlank())
                    .orElse("gemini-helium-xhigh");
            analyzeModel = conversationRepository.findByAgyConversationId(analyzeTargetAgyId)
                    .map(UserConversation::getModel)
                    .filter(m -> m != null && !m.isBlank())
                    .orElse("gemini-helium-high");

            List<ChatMessage> recentMsgs = chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(conv.getId());
            for (int i = recentMsgs.size() - 1; i >= 0; i--) {
                ChatMessage prev = recentMsgs.get(i);
                if (prev.getRole() == ChatMessage.Role.ASSISTANT
                        && prev.getMediaAssetId() == null
                        && prev.getContent() != null
                        && !prev.getContent().trim().startsWith("[ROUTE:")
                        && prev.getContent().trim().length() >= 80) {
                    String txt = prev.getContent().trim();
                    recentAssistantContext = txt.length() > 3500 ? txt.substring(0, 3500) : txt;
                    break;
                }
            }
        }

        String resolvedVidiqKey = vidiqConfigService.resolveWorkerKeyOrNull(convOwner);

        Map<String, Object> chatPayload = new LinkedHashMap<>();
        chatPayload.put("type", "chat.send");
        chatPayload.put("requestId", requestId);
        chatPayload.put("conversationId", conv.getAgyConversationId());
        chatPayload.put("prompt", wrappedPrompt);
        chatPayload.put("attachments", attachmentPayloads);
        chatPayload.put("executionMode", execMode);
        chatPayload.put("model", conv.getModel() != null ? conv.getModel() : "");
        chatPayload.put("promptEngineerModel", promptEngineerModel);
        chatPayload.put("priority", priority);
        chatPayload.put("maxVideoMinutes", maxVideoMinutes);
        chatPayload.put("remainingCredits", creditCharge.remainingCredits());
        chatPayload.put("unlimitedCredits", creditCharge.unlimited());
        chatPayload.put("elevenLabsConfig", resolvedElevenLabs);
        chatPayload.put("flowMode", isFlowChat);
        if (resolvedFlowConfig != null) {
            chatPayload.put("flowConfig", resolvedFlowConfig);
        }
        if (resolvedVidiqKey != null && !resolvedVidiqKey.isBlank()) {
            Map<String, Object> vidiqPayload = new LinkedHashMap<>();
            vidiqPayload.put("apiKey", resolvedVidiqKey);
            if (convOwner.getVidiqApiKeyHint() != null) {
                vidiqPayload.put("keyHint", convOwner.getVidiqApiKeyHint());
            }
            chatPayload.put("vidiqConfig", vidiqPayload);
        }
        chatPayload.put("promptHubMode", isAnyPromptHub);
        chatPayload.put("autoRoute", isAnyPromptHub);
        if (isAnyPromptHub) {
            chatPayload.put("baseVideoConversationId", videoTargetAgyId);
            chatPayload.put("workspaceBaseId", baseVideoAgyId);
            chatPayload.put("videoModel", videoModel);
            chatPayload.put("analyzeConversationId", analyzeTargetAgyId);
            chatPayload.put("analyzeModel", analyzeModel);
            chatPayload.put("analyzePromptPrefix", isFlowChat
                    ? promptSafetyService.buildFlowAnalyzerPrefix(maxVideoMinutes)
                    : promptSafetyService.buildAnalyzerPrefix(maxVideoMinutes));
            if (!recentAssistantContext.isBlank()) {
                chatPayload.put("recentAssistantContext", recentAssistantContext);
            }
        }

        boolean dispatched = connectorHubService.sendToConnector(chatPayload);

        if (!dispatched) {
            conv.setRunState(UserConversation.RunState.IDLE);
            conversationRepository.save(conv);
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Failed to reach PC Connector");
        }

        sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.message", Map.of(
                "conversationId", conv.getId(),
                "agyConversationId", conv.getAgyConversationId(),
                "id", saved.getId(),
                "role", saved.getRole().name(),
                "content", saved.getContent(),
                "createdAt", saved.getCreatedAt().toString()
        ));

        return new SendMessageResponse(requestId, ChatMessageDto.from(saved));
    }

    @PostMapping("/conversations/{id}/stop")
    @Transactional
    public Map<String, Object> stopConversation(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        boolean dispatched = false;
        String agyId = conv.getAgyConversationId() != null ? conv.getAgyConversationId() : "";
        boolean isFlow = agyId.startsWith("flow-");
        String rawBase = agyId.replaceFirst("^(?:flow-prompt-|flow-analyze-|flow-video-|prompt-eng-|analyze-)", "");
        List<String> studioSiblingAgyIds = isFlow
                ? List.of("flow-prompt-" + rawBase, "flow-video-" + rawBase, "flow-analyze-" + rawBase)
                : List.of("prompt-eng-" + rawBase, rawBase, "analyze-" + rawBase);

        if (connectorHubService.getStatus().online()) {
            dispatched = connectorHubService.sendToConnector(Map.of(
                    "type", "chat.stop",
                    "conversationId", agyId,
                    "requestId", "user-stop-" + UUID.randomUUID()
            ));
        }

        // Clear RUNNING state & emit chat.done across all sibling tabs in the same studio (Motion OR Flow)
        java.util.Set<String> seenConvIds = new java.util.LinkedHashSet<>();
        List<UserConversation> toStop = new ArrayList<>();
        toStop.add(conv);
        seenConvIds.add(conv.getId());
        for (String sibAgyId : studioSiblingAgyIds) {
            if (sibAgyId.isBlank()) continue;
            conversationRepository.findByAgyConversationId(sibAgyId).ifPresent(sib -> {
                if (seenConvIds.add(sib.getId())) {
                    toStop.add(sib);
                }
            });
        }
        for (UserConversation target : toStop) {
            connectorHubService.markTurnStopped(target.getAgyConversationId());
            if (target.getRunState() == UserConversation.RunState.RUNNING || target.getId().equals(conv.getId())) {
                target.setRunState(UserConversation.RunState.IDLE);
                conversationRepository.save(target);
            }
            sseHubService.sendToUserOrAdmin(target.getUser().getId(), "chat.done", Map.of(
                    "conversationId", target.getId(),
                    "agyConversationId", target.getAgyConversationId(),
                    "requestId", "user-stop",
                    "stopped", true
            ));
        }
        return Map.of(
                "ok", true,
                "stopped", true,
                "dispatched", dispatched,
                "conversationId", conv.getId()
        );
    }

    public record UndoTurnRequest(String messageId) {}

    @PostMapping("/conversations/{id}/undo-last")
    @Transactional
    public Map<String, Object> undoLastTurn(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestBody(required = false) UndoTurnRequest request
    ) {
        UserConversation conv = requireAccess(currentUser, id);
        if (conv.getRunState() == UserConversation.RunState.RUNNING) {
            if (connectorHubService.getStatus().online()) {
                connectorHubService.sendToConnector(Map.of(
                        "type", "chat.stop",
                        "conversationId", conv.getAgyConversationId(),
                        "requestId", "undo-stop-" + UUID.randomUUID()
                ));
            }
            connectorHubService.markTurnStopped(conv.getAgyConversationId());
            conv.setRunState(UserConversation.RunState.IDLE);
            conversationRepository.save(conv);
            sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.done", Map.of(
                    "conversationId", conv.getId(),
                    "agyConversationId", conv.getAgyConversationId(),
                    "requestId", "undo-stop",
                    "stopped", true
            ));
        }

        List<ChatMessage> msgs = chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(conv.getId());
        String targetMessageId = (request != null && request.messageId() != null)
                ? request.messageId().trim()
                : "";
        int targetUserIdx = -1;
        if (!targetMessageId.isEmpty()) {
            for (int i = 0; i < msgs.size(); i++) {
                ChatMessage m = msgs.get(i);
                if (targetMessageId.equals(m.getId()) && m.getRole() == ChatMessage.Role.USER) {
                    targetUserIdx = i;
                    break;
                }
            }
            if (targetUserIdx == -1) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Target user message not found for undo");
            }
        } else {
            for (int i = msgs.size() - 1; i >= 0; i--) {
                if (msgs.get(i).getRole() == ChatMessage.Role.USER) {
                    targetUserIdx = i;
                    break;
                }
            }
        }
        if (targetUserIdx == -1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No user message to undo in this chat");
        }

        String rawContent = msgs.get(targetUserIdx).getContent() != null ? msgs.get(targetUserIdx).getContent() : "";
        StringBuilder cleaned = new StringBuilder();
        for (String line : rawContent.split("\\r?\\n")) {
            String trimmed = line.trim();
            if (trimmed.startsWith("![") && trimmed.endsWith(")")) continue;
            if (trimmed.startsWith("📎 ")) continue;
            if (cleaned.length() > 0) cleaned.append('\n');
            cleaned.append(line);
        }
        String restoredPrompt = cleaned.toString().trim();

        List<ChatMessage> toDelete = new ArrayList<>(msgs.subList(targetUserIdx, msgs.size()));
        List<String> deletedIds = toDelete.stream().map(ChatMessage::getId).toList();
        chatMessageRepository.deleteAll(toDelete);

        sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.undo", Map.of(
                "conversationId", conv.getId(),
                "agyConversationId", conv.getAgyConversationId(),
                "deletedIds", deletedIds
        ));

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("conversationId", conv.getId());
        resp.put("deletedIds", deletedIds);
        resp.put("deletedCount", deletedIds.size());
        resp.put("restoredPrompt", restoredPrompt);
        return resp;
    }

    private UserConversation requireAccess(User user, String conversationId) {
        UserConversation conv = conversationRepository.findById(conversationId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Conversation not found"));
        if (user.getRole() != User.Role.ADMIN && !conv.getUser().getId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        if (conv.isFlowChat() && user.getRole() != User.Role.ADMIN && !conv.getUser().isFlowStudioEnabled()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Google Flow Studio is locked for your account. Ask Admin to enable Google Flow Studio access."
            );
        }
        return conv;
    }
}
