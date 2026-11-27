package com.socialstudio.server.api;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.PromptSafetyService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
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
            String watchedVideoDir
    ) {}

    public record ConversationDto(
            String id,
            String userId,
            String username,
            String agyConversationId,
            String title,
            String watchedVideoDir,
            String runState,
            long lastSyncedOffset,
            Instant linkedAt
    ) {
        public static ConversationDto from(UserConversation c) {
            return new ConversationDto(
                    c.getId(),
                    c.getUser().getId(),
                    c.getUser().getUsername(),
                    c.getAgyConversationId(),
                    c.getTitle(),
                    c.getWatchedVideoDir(),
                    c.getRunState().name(),
                    c.getLastSyncedOffset(),
                    c.getLinkedAt()
            );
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

    public record SendMessageRequest(@NotBlank String content) {}
    public record SendMessageResponse(String requestId, ChatMessageDto message) {}

    private final UserConversationRepository conversationRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final MediaAssetRepository mediaAssetRepository;
    private final UserRepository userRepository;
    private final ConnectorHubService connectorHubService;
    private final SseHubService sseHubService;
    private final PromptSafetyService promptSafetyService;

    public ConversationController(
            UserConversationRepository conversationRepository,
            ChatMessageRepository chatMessageRepository,
            MediaAssetRepository mediaAssetRepository,
            UserRepository userRepository,
            ConnectorHubService connectorHubService,
            SseHubService sseHubService,
            PromptSafetyService promptSafetyService
    ) {
        this.conversationRepository = conversationRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.mediaAssetRepository = mediaAssetRepository;
        this.userRepository = userRepository;
        this.connectorHubService = connectorHubService;
        this.sseHubService = sseHubService;
        this.promptSafetyService = promptSafetyService;
    }

    @GetMapping("/connector/status")
    public ConnectorHubService.ConnectorStatusDto connectorStatus() {
        return connectorHubService.getStatus();
    }

    @GetMapping("/admin/conversations")
    public List<ConversationDto> listAllConversationsAdmin() {
        return conversationRepository.findAll().stream()
                .map(ConversationDto::from)
                .toList();
    }

    @GetMapping("/conversations")
    public List<ConversationDto> listConversations(@AuthenticationPrincipal User user) {
        return conversationRepository.findByUserIdOrderByLinkedAtDesc(user.getId())
                .stream()
                .limit(1)
                .map(ConversationDto::from)
                .toList();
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
        if (conversationRepository.existsByAgyConversationId(agyId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Conversation ID is already linked");
        }

        User owner = currentUser;
        if (request.userId() != null && !request.userId().isBlank()) {
            owner = userRepository.findById(request.userId())
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Target user not found"));
        }

        // Enforce 1 chat per user: unlink any previous chat owned by this user (keep synced videos!)
        List<UserConversation> existing = conversationRepository.findByUserIdOrderByLinkedAtDesc(owner.getId());
        for (UserConversation old : existing) {
            detachAndDeleteConversation(old);
        }
        conversationRepository.flush();

        UserConversation conv = new UserConversation();
        conv.setUser(owner);
        conv.setAgyConversationId(agyId);
        conv.setTitle(request.title() != null && !request.title().isBlank()
                ? request.title().trim()
                : "Chat " + agyId.substring(0, Math.min(8, agyId.length())));
        conv.setWatchedVideoDir(request.watchedVideoDir());
        UserConversation saved = conversationRepository.save(conv);

        // Immediately tell the PC Connector to start syncing this conversationId
        connectorHubService.sendSyncConfig();

        return ConversationDto.from(saved);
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

    @GetMapping("/conversations/{id}/messages")
    public List<ChatMessageDto> getMessages(@AuthenticationPrincipal User currentUser, @PathVariable String id) {
        UserConversation conv = requireAccess(currentUser, id);
        return chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(conv.getId())
                .stream()
                .map(ChatMessageDto::from)
                .toList();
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

        String prompt = request.content().trim();
        PromptSafetyService.SafetyResult safety = promptSafetyService.checkPrompt(prompt);
        if (!safety.safe()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsafe prompt blocked: " + safety.reason());
        }

        if (!connectorHubService.getStatus().online()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PC Connector is offline");
        }
        if (conv.getRunState() == UserConversation.RunState.RUNNING) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Conversation is already running a turn");
        }

        String requestId = UUID.randomUUID().toString();

        ChatMessage userMsg = new ChatMessage();
        userMsg.setConversation(conv);
        userMsg.setRole(ChatMessage.Role.USER);
        userMsg.setContent(prompt);
        userMsg.setSourceTurnId("mobile-user-" + requestId);
        ChatMessage saved = chatMessageRepository.save(userMsg);

        conv.setRunState(UserConversation.RunState.RUNNING);
        conversationRepository.save(conv);

        boolean dispatched = connectorHubService.sendToConnector(Map.of(
                "type", "chat.send",
                "requestId", requestId,
                "conversationId", conv.getAgyConversationId(),
                "prompt", promptSafetyService.wrapForSafeExecution(prompt)
        ));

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

    private UserConversation requireAccess(User user, String conversationId) {
        UserConversation conv = conversationRepository.findById(conversationId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Conversation not found"));
        if (user.getRole() != User.Role.ADMIN && !conv.getUser().getId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        return conv;
    }
}
