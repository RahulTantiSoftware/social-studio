package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.PublishJob;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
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
            Boolean active,
            @Size(min = 6, max = 128) String newPassword,
            String subscriptionStatus,
            String subscriptionPlan,
            Integer subscriptionDays,
            Integer dailyVideoLimit
    ) {}

    private final UserRepository userRepository;
    private final UserConversationRepository conversationRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final MediaAssetRepository mediaAssetRepository;
    private final SocialAccountRepository socialAccountRepository;
    private final PublishJobRepository publishJobRepository;
    private final ConnectorHubService connectorHubService;
    private final PasswordEncoder passwordEncoder;

    public AdminUserController(
            UserRepository userRepository,
            UserConversationRepository conversationRepository,
            ChatMessageRepository chatMessageRepository,
            MediaAssetRepository mediaAssetRepository,
            SocialAccountRepository socialAccountRepository,
            PublishJobRepository publishJobRepository,
            ConnectorHubService connectorHubService,
            PasswordEncoder passwordEncoder
    ) {
        this.userRepository = userRepository;
        this.conversationRepository = conversationRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.mediaAssetRepository = mediaAssetRepository;
        this.socialAccountRepository = socialAccountRepository;
        this.publishJobRepository = publishJobRepository;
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
            user.setEmail(trimmedEmail.isEmpty() ? null : trimmedEmail);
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
        return UserDto.from(userRepository.save(user));
    }

    /**
     * Permanently deletes a user AND cascades cleanly through all dependent tables
     * (publish jobs, chat messages, media assets, conversations, and social accounts)
     * so there are never foreign-key errors or orphaned data.
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void deleteUser(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String id
    ) {
        if (currentUser != null && currentUser.getId().equals(id)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You cannot delete your own Admin account");
        }
        User user = userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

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

        // 6. Delete the User
        userRepository.delete(user);
        userRepository.flush();

        log.info("Admin deleted user '{}' (id={}) along with {} chats, {} videos, {} social accounts, {} jobs",
                user.getUsername(), id, convs.size(), assets.size(), accounts.size(), jobsToDelete.size());

        // Notify PC/Docker worker immediately so it stops watching removed chats
        connectorHubService.sendSyncConfig();
    }
}
