package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.PublishJob;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.CreditTransactionRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.PaymentOrderRepository;
import com.socialstudio.server.repository.PublishJobRepository;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin/users")
public class AdminUserController {

    private static final Logger log = LoggerFactory.getLogger(AdminUserController.class);

    public record CreateUserRequest(
            @NotBlank @Size(min = 3, max = 64) String username,
            @NotBlank @Size(min = 6, max = 128) String password,
            String channelName,
            User.Role role
    ) {}

    public record UpdateUserRequest(
            String channelName,
            String email,
            Boolean unlinkGoogle,
            Boolean active,
            @Size(min = 6, max = 128) String newPassword,
            String subscriptionStatus,
            String subscriptionPlan,
            Integer subscriptionDays,
            Integer dailyVideoLimit,
            Integer maxVideoMinutes,
            Boolean resetElevenLabsCredits,
            Boolean flowStudioEnabled
    ) {}

    private final UserRepository userRepository;
    private final UserConversationRepository conversationRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final MediaAssetRepository mediaAssetRepository;
    private final SocialAccountRepository socialAccountRepository;
    private final PublishJobRepository publishJobRepository;
    private final CreditTransactionRepository creditTransactionRepository;
    private final PaymentOrderRepository paymentOrderRepository;
    private final ConnectorHubService connectorHubService;
    private final PasswordEncoder passwordEncoder;

    public AdminUserController(
            UserRepository userRepository,
            UserConversationRepository conversationRepository,
            ChatMessageRepository chatMessageRepository,
            MediaAssetRepository mediaAssetRepository,
            SocialAccountRepository socialAccountRepository,
            PublishJobRepository publishJobRepository,
            CreditTransactionRepository creditTransactionRepository,
            PaymentOrderRepository paymentOrderRepository,
            ConnectorHubService connectorHubService,
            PasswordEncoder passwordEncoder
    ) {
        this.userRepository = userRepository;
        this.conversationRepository = conversationRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.mediaAssetRepository = mediaAssetRepository;
        this.socialAccountRepository = socialAccountRepository;
        this.publishJobRepository = publishJobRepository;
        this.creditTransactionRepository = creditTransactionRepository;
        this.paymentOrderRepository = paymentOrderRepository;
        this.connectorHubService = connectorHubService;
        this.passwordEncoder = passwordEncoder;
    }

    @GetMapping
    public List<UserDto> listUsers() {
        return userRepository.findAll().stream().map(UserDto::from).toList();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public UserDto createUser(@Valid @RequestBody CreateUserRequest request) {
        String normalized = request.username().trim();
        if (userRepository.existsByUsername(normalized)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Username already exists");
        }
        User user = new User();
        user.setUsername(normalized);
        user.setPasswordHash(passwordEncoder.encode(request.password()));
        user.setChannelName(request.channelName() != null ? request.channelName().trim() : normalized);
        user.setRole(request.role() != null ? request.role() : User.Role.OPERATOR);
        user.setActive(true);
        user.setCreditBalance(0L);
        user.setTotalCreditsPurchased(0L);
        user.setTotalCreditsUsed(0L);
        user.setStudioTrainingStatus(user.getRole() == User.Role.ADMIN ? "READY" : "NOT_STARTED");
        return UserDto.from(userRepository.save(user));
    }

    @PatchMapping("/{id}")
    public UserDto updateUser(@PathVariable String id, @Valid @RequestBody UpdateUserRequest request) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (request.channelName() != null) {
            user.setChannelName(request.channelName().trim());
        }
        if (request.email() != null) {
            String trimmedEmail = request.email().trim().toLowerCase();
            if (!trimmedEmail.isEmpty()) {
                if (!trimmedEmail.contains("@") || trimmedEmail.contains(" ") || trimmedEmail.length() > 160) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please enter a valid email address");
                }
                boolean emailUsedByOther = userRepository.findAllByEmailIgnoreCaseOrderByCreatedAtAsc(trimmedEmail).stream()
                        .filter(u -> !u.getId().equals(user.getId()) && !u.isPendingDeletion())
                        .findAny()
                        .isPresent();
                if (emailUsedByOther) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "That email is already linked to another user account");
                }
            }
            String prevEmail = user.getEmail() == null ? "" : user.getEmail().trim().toLowerCase();
            user.setEmail(trimmedEmail.isEmpty() ? null : trimmedEmail);
            if (!trimmedEmail.equals(prevEmail)) {
                // Security invariant: changing or clearing login email ALWAYS unlinks previous googleSub
                // and revokes all previously issued JWT sessions so the old Gmail loses access immediately.
                user.setGoogleSub(null);
                user.bumpTokenVersion();
                log.info("Admin updated login email for @{}: '{}' -> '{}' (unlinked googleSub & revoked active sessions)",
                        user.getUsername(), prevEmail, trimmedEmail);
            }
        }
        if (Boolean.TRUE.equals(request.unlinkGoogle())) {
            user.setGoogleSub(null);
            user.bumpTokenVersion();
            log.info("Admin explicitly unlinked Google Sign-In & revoked sessions for @{}", user.getUsername());
        }
        if (request.active() != null) {
            user.setActive(request.active());
            if (!request.active()) {
                user.bumpTokenVersion();
            }
        }
        if (request.newPassword() != null && !request.newPassword().isBlank()) {
            user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
            user.bumpTokenVersion();
        }
        if (request.subscriptionStatus() != null && !request.subscriptionStatus().isBlank()) {
            String st = request.subscriptionStatus().trim().toUpperCase();
            if (!List.of("ACTIVE", "PENDING", "INACTIVE", "WAITLIST").contains(st)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid subscriptionStatus");
            }
            user.setSubscriptionStatus(st);
            if (!"ACTIVE".equals(st)) {
                user.setSubscriptionExpiresAt(null);
            }
        }
        if (request.subscriptionPlan() != null && !request.subscriptionPlan().isBlank()) {
            user.setSubscriptionPlan(request.subscriptionPlan().trim().toUpperCase());
        }
        if (request.subscriptionDays() != null) {
            if (request.subscriptionDays() > 0) {
                user.setSubscriptionExpiresAt(Instant.now().plus(request.subscriptionDays(), ChronoUnit.DAYS));
            } else {
                user.setSubscriptionExpiresAt(null);
            }
        }
        if (request.dailyVideoLimit() != null) {
            if (request.dailyVideoLimit() < 1 || request.dailyVideoLimit() > 100) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "dailyVideoLimit must be between 1 and 100");
            }
            user.setDailyVideoLimit(request.dailyVideoLimit());
        }
        if (request.maxVideoMinutes() != null) {
            if (request.maxVideoMinutes() < 0 || request.maxVideoMinutes() > 120) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "maxVideoMinutes must be 0 (unlimited) or between 1 and 120");
            }
            user.setMaxVideoMinutes(request.maxVideoMinutes());
        }
        if (Boolean.TRUE.equals(request.resetElevenLabsCredits())) {
            user.setElevenLabsCreditsUsed(0L);
            user.setElevenLabsAudioSeconds(0L);
        }
        boolean newlyEnabledFlow = false;
        if (request.flowStudioEnabled() != null) {
            boolean wasEnabled = user.isFlowStudioEnabled();
            user.setFlowStudioEnabled(request.flowStudioEnabled());
            newlyEnabledFlow = !wasEnabled && Boolean.TRUE.equals(request.flowStudioEnabled());
        }
        User saved = userRepository.save(user);
        if (newlyEnabledFlow) {
            try {
                ensureAndDispatchFlowStudioTraining(saved, false, false);
            } catch (Exception e) {
                log.warn("Auto-provisioning Flow Studio chats after enabling for @{} failed: {}", saved.getUsername(), e.getMessage());
            }
        }
        return UserDto.from(saved);
    }

    /**
     * Returns total ElevenLabs credits and audio seconds used across all users plus per-user breakdown.
     */
    @GetMapping("/elevenlabs-usage")
    public Map<String, Object> getElevenLabsUsageSummary() {
        List<User> all = userRepository.findAll();
        long totalCredits = 0L;
        long totalSeconds = 0L;
        List<Map<String, Object>> breakdown = new java.util.ArrayList<>();
        for (User u : all) {
            long credits = u.getElevenLabsCreditsUsed();
            long secs = u.getElevenLabsAudioSeconds();
            totalCredits += credits;
            totalSeconds += secs;
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("userId", u.getId());
            row.put("username", u.getUsername());
            row.put("channelName", u.getChannelName() != null ? u.getChannelName() : u.getUsername());
            row.put("role", u.getRole().name());
            row.put("maxVideoMinutes", u.getMaxVideoMinutes());
            row.put("creditsUsed", credits);
            row.put("audioSeconds", secs);
            breakdown.add(row);
        }
        breakdown.sort((a, b) -> Long.compare((Long) b.get("creditsUsed"), (Long) a.get("creditsUsed")));
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("totalCreditsUsed", totalCredits);
        result.put("totalAudioSeconds", totalSeconds);
        result.put("userCount", all.size());
        result.put("users", breakdown);
        return result;
    }

    /**
     * Soft-deletes a user for 4 hours by default (keeps all chats, videos, and social tokens intact
     * for instant restore, while locking login immediately). After 4 hours, the scheduled job
     * permanently cascade-deletes everything. Pass ?permanent=true to purge immediately.
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void deleteUser(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id,
            @RequestParam(defaultValue = "false") boolean permanent
    ) {
        if (currentUser != null && currentUser.getId().equals(id)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You cannot delete your own Admin account");
        }
        User user = userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (!permanent) {
            Instant now = Instant.now();
            user.setActive(false);
            user.setDeletedAt(now);
            user.setPurgeAt(now.plus(4, ChronoUnit.HOURS));
            user.bumpTokenVersion();
            userRepository.save(user);
            log.info("Soft-deleted user '{}' (id={}); recoverable until {}", user.getUsername(), id, user.getPurgeAt());
            return;
        }

        permanentlyDeleteUserCascade(user);
    }

    /**
     * Restores a soft-deleted user within the 4-hour recovery window with 100% of their chats,
     * videos, and social tokens intact.
     */
    @PostMapping("/{id}/restore")
    @Transactional
    public UserDto restoreUser(@PathVariable String id) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        user.setDeletedAt(null);
        user.setPurgeAt(null);
        user.setActive(true);
        User saved = userRepository.save(user);
        log.info("Restored soft-deleted user '{}' (id={})", saved.getUsername(), id);
        return UserDto.from(saved);
    }

    /**
     * Ensures all 3 chats (VIDEO, ANALYZE, PROMPT_ENGINEER) exist for a user and
     * dispatches full workspace AGENTS.md + GEMINI.md upgrade and 3-chat AI training to the worker.
     */
    @PostMapping("/{id}/train-studio")
    @Transactional
    public Map<String, Object> trainUserStudio(@PathVariable String id) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if (!connectorHubService.getStatus().online()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PC/Docker Connector is offline");
        }

        List<UserConversation> existing = conversationRepository.findByUserIdOrderByLinkedAtDesc(user.getId());
        UserConversation videoConv = existing.stream()
                .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()) || c.getChatType() == null || c.getChatType().isBlank())
                .findFirst()
                .orElse(null);

        String brand = (user.getChannelName() != null && !user.getChannelName().isBlank())
                ? user.getChannelName().trim()
                : user.getUsername();
        String safeFolder = brand.replaceAll("[^a-zA-Z0-9_-]+", "_").replaceAll("^_+|_+$", "");
        if (safeFolder.isBlank()) safeFolder = "Channel_" + user.getUsername().replaceAll("[^a-zA-Z0-9]", "");
        if (safeFolder.length() > 40) safeFolder = safeFolder.substring(0, 40);
        String watchedOutputDir = "/workspace/" + safeFolder + "/output";

        boolean syncNeeded = false;
        if (videoConv == null) {
            UserConversation created = new UserConversation();
            created.setUser(user);
            created.setAgyConversationId("studio-" + user.getId());
            created.setTitle(brand + " — Video Studio");
            created.setChatType("VIDEO");
            created.setExecutionMode("LOCAL");
            created.setModel("gemini-4-neon-xhigh");
            created.setWatchedVideoDir(watchedOutputDir);
            videoConv = conversationRepository.save(created);
            syncNeeded = true;
        }
        String baseAgyId = videoConv.getAgyConversationId();

        if (!conversationRepository.existsByAgyConversationId("analyze-" + baseAgyId)) {
            UserConversation analyze = new UserConversation();
            analyze.setUser(user);
            analyze.setAgyConversationId("analyze-" + baseAgyId);
            analyze.setTitle(brand + " — Script & Analyze");
            analyze.setChatType("ANALYZE");
            analyze.setExecutionMode("LOCAL");
            analyze.setModel("gemini-4-neon-medium");
            analyze.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
            conversationRepository.save(analyze);
            syncNeeded = true;
        }
        if (!conversationRepository.existsByAgyConversationId("prompt-eng-" + baseAgyId)) {
            UserConversation pe = new UserConversation();
            pe.setUser(user);
            pe.setAgyConversationId("prompt-eng-" + baseAgyId);
            pe.setTitle(brand + " — Prompt Engineer");
            pe.setChatType("PROMPT_ENGINEER");
            pe.setExecutionMode("LOCAL");
            pe.setModel("gemini-4-neon-low");
            pe.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
            conversationRepository.save(pe);
            syncNeeded = true;
        }
        if (user.isFlowStudioEnabled()) {
            if (ensureFlowChatsForBase(user, videoConv, brand, watchedOutputDir)) {
                syncNeeded = true;
            }
        }
        if (syncNeeded) {
            conversationRepository.flush();
            connectorHubService.sendSyncConfig();
        }

        if (user.getRole() != User.Role.ADMIN) {
            user.setStudioTrainingStatus("TRAINING");
            userRepository.save(user);
        }

        Map<String, Object> provisionPayload = new LinkedHashMap<>();
        provisionPayload.put("type", "workspace.provision");
        provisionPayload.put("conversationId", baseAgyId);
        provisionPayload.put("folderName", safeFolder);
        provisionPayload.put("channelName", brand);
        provisionPayload.put("username", user.getUsername());
        provisionPayload.put("contentNiche", user.getContentNiche() != null ? user.getContentNiche() : "");
        provisionPayload.put("trainChats", true);
        provisionPayload.put("upgradeRules", true);
        provisionPayload.put("flowStudioEnabled", user.isFlowStudioEnabled());
        provisionPayload.put("upgradeFlowRules", false);

        boolean dispatched = connectorHubService.sendToConnector(provisionPayload);
        if (!dispatched) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Failed to dispatch training to worker");
        }
        return Map.of(
                "status", "training_started",
                "conversationId", baseAgyId,
                "folderName", safeFolder,
                "flowStudioIncluded", user.isFlowStudioEnabled()
        );
    }

    /**
     * Provisions all 3 Google Flow Studio chats (FLOW_PROMPT, FLOW_ANALYZE, FLOW_VIDEO) for a
     * Flow-enabled user, writes the universal style-agnostic FLOW_AGENTS.md (preserving any
     * customized FLOW_AGENTS.md unless ?upgradeRules=true), and trains all 3 Flow chats automatically.
     */
    @PostMapping("/{id}/train-flow-studio")
    @Transactional
    public Map<String, Object> trainUserFlowStudio(
            @PathVariable String id,
            @RequestParam(defaultValue = "false") boolean upgradeRules
    ) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if (!user.isFlowStudioEnabled() && user.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enable Google Flow Studio for this user first");
        }
        if (!connectorHubService.getStatus().online()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PC/Docker Connector is offline");
        }
        return ensureAndDispatchFlowStudioTraining(user, upgradeRules, true);
    }

    private Map<String, Object> ensureAndDispatchFlowStudioTraining(User user, boolean upgradeRules, boolean createBaseIfMissing) {
        List<UserConversation> existing = conversationRepository.findByUserIdOrderByLinkedAtDesc(user.getId());
        UserConversation videoConv = existing.stream()
                .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()) || c.getChatType() == null || c.getChatType().isBlank())
                .findFirst()
                .orElse(null);

        String brand = (user.getChannelName() != null && !user.getChannelName().isBlank())
                ? user.getChannelName().trim()
                : user.getUsername();
        String safeFolder = brand.replaceAll("[^a-zA-Z0-9_-]+", "_").replaceAll("^_+|_+$", "");
        if (safeFolder.isBlank()) safeFolder = "Channel_" + user.getUsername().replaceAll("[^a-zA-Z0-9]", "");
        if (safeFolder.length() > 40) safeFolder = safeFolder.substring(0, 40);
        String watchedOutputDir = "/workspace/" + safeFolder + "/output";

        boolean syncNeeded = false;
        if (videoConv == null) {
            if (!createBaseIfMissing) {
                return Map.of("status", "deferred_until_base_chat_linked");
            }
            UserConversation created = new UserConversation();
            created.setUser(user);
            created.setAgyConversationId("studio-" + user.getId());
            created.setTitle(brand + " — Video Studio");
            created.setChatType("VIDEO");
            created.setExecutionMode("LOCAL");
            created.setModel("gemini-4-neon-xhigh");
            created.setWatchedVideoDir(watchedOutputDir);
            videoConv = conversationRepository.save(created);
            syncNeeded = true;
        }
        if (ensureFlowChatsForBase(user, videoConv, brand, watchedOutputDir)) {
            syncNeeded = true;
        }
        if (syncNeeded) {
            conversationRepository.flush();
            connectorHubService.sendSyncConfig();
        }

        String baseAgyId = videoConv.getAgyConversationId();
        boolean dispatched = connectorHubService.sendToConnector(Map.of(
                "type", "workspace.provision_flow",
                "conversationId", baseAgyId,
                "folderName", safeFolder,
                "channelName", brand,
                "username", user.getUsername(),
                "contentNiche", user.getContentNiche() != null ? user.getContentNiche() : "",
                "trainChats", true,
                "upgradeRules", upgradeRules
        ));
        return Map.of(
                "status", dispatched ? "flow_training_started" : "connector_offline",
                "conversationId", baseAgyId,
                "folderName", safeFolder,
                "upgradeRules", upgradeRules
        );
    }

    private boolean ensureFlowChatsForBase(User user, UserConversation videoConv, String brand, String fallbackWatchedDir) {
        if (videoConv == null || videoConv.getAgyConversationId() == null) return false;
        String baseAgyId = videoConv.getAgyConversationId();
        String watched = videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : fallbackWatchedDir;
        String execMode = videoConv.getExecutionMode() != null ? videoConv.getExecutionMode() : "LOCAL";
        boolean createdAny = false;

        if (!conversationRepository.existsByAgyConversationId("flow-prompt-" + baseAgyId)) {
            UserConversation fp = new UserConversation();
            fp.setUser(user);
            fp.setAgyConversationId("flow-prompt-" + baseAgyId);
            fp.setTitle(brand + " — Flow Prompt Studio");
            fp.setChatType("FLOW_PROMPT");
            fp.setExecutionMode(execMode);
            fp.setModel("gemini-4-neon-low");
            fp.setWatchedVideoDir(watched);
            conversationRepository.save(fp);
            createdAny = true;
        }
        if (!conversationRepository.existsByAgyConversationId("flow-analyze-" + baseAgyId)) {
            UserConversation fa = new UserConversation();
            fa.setUser(user);
            fa.setAgyConversationId("flow-analyze-" + baseAgyId);
            fa.setTitle(brand + " — Flow Script (8s)");
            fa.setChatType("FLOW_ANALYZE");
            fa.setExecutionMode(execMode);
            fa.setModel("gemini-4-neon-medium");
            fa.setWatchedVideoDir(watched);
            conversationRepository.save(fa);
            createdAny = true;
        }
        if (!conversationRepository.existsByAgyConversationId("flow-video-" + baseAgyId)) {
            UserConversation fv = new UserConversation();
            fv.setUser(user);
            fv.setAgyConversationId("flow-video-" + baseAgyId);
            fv.setTitle(brand + " — Flow Video Director");
            fv.setChatType("FLOW_VIDEO");
            fv.setExecutionMode(execMode);
            fv.setModel("gemini-4-neon-xhigh");
            fv.setWatchedVideoDir(watched);
            conversationRepository.save(fv);
            createdAny = true;
        }
        return createdAny;
    }

    /**
     * Runs every 5 minutes to permanently cascade-delete any soft-deleted user whose
     * 4-hour recovery window has expired.
     */
    @Scheduled(fixedDelay = 300_000)
    @Transactional
    public void purgeExpiredSoftDeletedUsers() {
        List<User> expired = userRepository.findByPurgeAtBefore(Instant.now());
        for (User user : expired) {
            try {
                permanentlyDeleteUserCascade(user);
            } catch (Exception e) {
                log.error("Failed scheduled permanent purge for user {} (id={}): {}", user.getUsername(), user.getId(), e.getMessage());
            }
        }
    }

    private void permanentlyDeleteUserCascade(User user) {
        String id = user.getId();
        List<UserConversation> convs = conversationRepository.findByUserIdOrderByLinkedAtDesc(id);
        List<MediaAsset> assets = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(id);
        List<SocialAccount> accounts = socialAccountRepository.findByUserId(id);

        // 1. Delete all PublishJobs referencing this user's social accounts or media assets
        Map<String, PublishJob> jobsToDelete = new LinkedHashMap<>();
        for (PublishJob j : publishJobRepository.findBySocialAccountUserIdOrderByCreatedAtDesc(id)) {
            jobsToDelete.put(j.getId(), j);
        }
        for (MediaAsset asset : assets) {
            for (PublishJob j : publishJobRepository.findByMediaAssetIdOrderByCreatedAtDesc(asset.getId())) {
                jobsToDelete.put(j.getId(), j);
            }
        }
        if (!jobsToDelete.isEmpty()) {
            publishJobRepository.deleteAll(jobsToDelete.values());
            publishJobRepository.flush();
        }

        // 2. Delete all ChatMessages for this user's conversations
        for (UserConversation conv : convs) {
            var msgs = chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(conv.getId());
            if (!msgs.isEmpty()) {
                chatMessageRepository.deleteAll(msgs);
            }
        }
        chatMessageRepository.flush();

        // 3. Delete all MediaAssets (including any referencing this user's conversations)
        if (!assets.isEmpty()) {
            mediaAssetRepository.deleteAll(assets);
            mediaAssetRepository.flush();
        }
        for (UserConversation conv : convs) {
            var convAssets = mediaAssetRepository.findByConversationIdOrderByCreatedAtDesc(conv.getId());
            if (!convAssets.isEmpty()) {
                mediaAssetRepository.deleteAll(convAssets);
            }
        }
        mediaAssetRepository.flush();

        // 4. Delete all linked UserConversations
        if (!convs.isEmpty()) {
            conversationRepository.deleteAll(convs);
            conversationRepository.flush();
        }

        // 5. Delete all connected SocialAccounts (YouTube, FB, IG, Google Drive tokens)
        if (!accounts.isEmpty()) {
            socialAccountRepository.deleteAll(accounts);
            socialAccountRepository.flush();
        }

        // 5b. Delete CreditTransactions & PaymentOrders referencing this user
        creditTransactionRepository.deleteByUserId(id);
        paymentOrderRepository.deleteByUserId(id);
        creditTransactionRepository.flush();
        paymentOrderRepository.flush();

        // 6. Delete the User
        userRepository.delete(user);
        userRepository.flush();

        log.info("Permanently purged user '{}' (id={}) along with {} chats, {} videos, {} social accounts, {} jobs",
                user.getUsername(), id, convs.size(), assets.size(), accounts.size(), jobsToDelete.size());

        // Notify PC/Docker worker immediately so it stops watching removed chats
        connectorHubService.sendSyncConfig();
    }
}
