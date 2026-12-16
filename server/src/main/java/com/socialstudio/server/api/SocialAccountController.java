package com.socialstudio.server.api;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.PublishJobRepository;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.social.SocialOAuthService;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class SocialAccountController {

    public record SocialAccountDto(
            String id,
            String userId,
            String ownerUsername,
            String platform,
            String studioScope,
            String platformAccountId,
            String accountName,
            String status,
            Instant tokenExpiresAt
    ) {
        public static SocialAccountDto from(SocialAccount a) {
            return new SocialAccountDto(
                    a.getId(),
                    a.getUser().getId(),
                    a.getUser().getUsername(),
                    a.getPlatform().name(),
                    a.getStudioScope(),
                    a.getPlatformAccountId(),
                    a.getAccountName(),
                    a.getStatus().name(),
                    a.getTokenExpiresAt()
            );
        }
    }

    public record ManualConnectRequest(
            @NotNull SocialAccount.Platform platform,
            @NotBlank String platformAccountId,
            @NotBlank String accountName,
            @NotBlank String accessToken,
            String refreshToken,
            String studioScope
    ) {}

    private final SocialAccountRepository socialAccountRepository;
    private final PublishJobRepository publishJobRepository;
    private final UserRepository userRepository;
    private final SocialOAuthService oauthService;
    private final ConnectorHubService connectorHubService;

    public SocialAccountController(
            SocialAccountRepository socialAccountRepository,
            PublishJobRepository publishJobRepository,
            UserRepository userRepository,
            SocialOAuthService oauthService,
            ConnectorHubService connectorHubService
    ) {
        this.socialAccountRepository = socialAccountRepository;
        this.publishJobRepository = publishJobRepository;
        this.userRepository = userRepository;
        this.oauthService = oauthService;
        this.connectorHubService = connectorHubService;
    }

    @GetMapping("/social/providers")
    public List<Map<String, Object>> listProviders() {
        return List.of(
                SocialAccount.Platform.YOUTUBE,
                SocialAccount.Platform.INSTAGRAM,
                SocialAccount.Platform.FACEBOOK,
                SocialAccount.Platform.GOOGLE_DRIVE
        ).stream().map(p -> Map.<String, Object>of(
                "platform", p.name(),
                "configured", oauthService.isProviderConfigured(p),
                "callbackUri", oauthService.callbackUri(p)
        )).toList();
    }

    @GetMapping("/social/accounts")
    public List<SocialAccountDto> listAccounts(
            @AuthenticationPrincipal User user,
            @RequestParam(defaultValue = "false") boolean all,
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String userId
    ) {
        List<SocialAccount> accounts;
        if (userId != null && !userId.isBlank() && !userId.trim().equals(user.getId())) {
            if (user.getRole() != User.Role.ADMIN) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can view another user's social accounts");
            }
            accounts = socialAccountRepository.findByUserId(userId.trim());
        } else if (all && user.getRole() == User.Role.ADMIN) {
            accounts = socialAccountRepository.findAll();
        } else {
            accounts = socialAccountRepository.findByUserId(user.getId());
        }
        if (scope != null && !scope.isBlank()) {
            String targetScope = SocialAccount.normalizeScope(scope);
            accounts = accounts.stream()
                    .filter(a -> targetScope.equals(a.getStudioScope()))
                    .toList();
        }
        return accounts.stream().map(SocialAccountDto::from).toList();
    }

    @GetMapping("/oauth/{platform}/start")
    public Map<String, String> startOAuth(
            @AuthenticationPrincipal User user,
            @PathVariable String platform,
            @RequestParam(defaultValue = "MOTION") String scope,
            @RequestParam(required = false) String userId
    ) {
        User targetUser = resolveTargetUser(user, userId);
        SocialAccount.Platform p = parsePlatform(platform);
        String targetScope = SocialAccount.normalizeScope(scope);
        if (SocialAccount.SCOPE_FLOW.equals(targetScope)
                && user.getRole() != User.Role.ADMIN
                && !targetUser.isFlowStudioEnabled()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Google Flow Studio is not enabled for your account");
        }
        String authUrl = oauthService.buildAuthorizationUrl(targetUser, p, targetScope);
        return Map.of("authUrl", authUrl, "studioScope", targetScope);
    }

    @GetMapping("/oauth/{platform}/callback")
    public void oauthCallback(
            @PathVariable String platform,
            @RequestParam(required = false) String code,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String error,
            HttpServletResponse response
    ) throws IOException {
        SocialAccount.Platform p = parsePlatform(platform);
        String frontend = oauthService.getFrontendUrl();
        var parsedState = oauthService.verifySignedState(state);
        String stateScope = parsedState
                .map(SocialOAuthService.StatePayload::studioScope)
                .orElse(SocialAccount.SCOPE_MOTION);
        String stateUserId = parsedState
                .map(SocialOAuthService.StatePayload::userId)
                .filter(id -> id != null && !id.isBlank())
                .orElse(null);
        String studioParam = "&studio=" + URLEncoder.encode(stateScope, StandardCharsets.UTF_8);
        String userParam = stateUserId != null
                ? "&userId=" + URLEncoder.encode(stateUserId, StandardCharsets.UTF_8)
                : "";
        if (error != null && !error.isBlank()) {
            response.sendRedirect(frontend + "/?tab=social" + studioParam + userParam + "&oauth_error=" + URLEncoder.encode(error, StandardCharsets.UTF_8));
            return;
        }
        if (code == null || code.isBlank() || state == null || state.isBlank()) {
            response.sendRedirect(frontend + "/?tab=social" + studioParam + userParam + "&oauth_error=missing_code_or_state");
            return;
        }
        try {
            var outcome = oauthService.handleOAuthCallbackWithPicker(p, code, state);
            String resolvedStudio = "&studio=" + URLEncoder.encode(
                    SocialAccount.normalizeScope(outcome.studioScope()), StandardCharsets.UTF_8);
            if (outcome.pendingPickId() != null) {
                response.sendRedirect(frontend + "/?tab=social" + resolvedStudio + userParam + "&pick=" + URLEncoder.encode(outcome.pendingPickId(), StandardCharsets.UTF_8));
            } else {
                String ownerId = outcome.connectedAccount() != null && outcome.connectedAccount().getUser() != null
                        ? outcome.connectedAccount().getUser().getId()
                        : stateUserId;
                if (p == SocialAccount.Platform.GOOGLE_DRIVE) {
                    connectorHubService.requestMediaRescanForUser(ownerId);
                }
                String connectedUserParam = ownerId != null && !ownerId.isBlank()
                        ? "&userId=" + URLEncoder.encode(ownerId, StandardCharsets.UTF_8)
                        : userParam;
                response.sendRedirect(frontend + "/?tab=social" + resolvedStudio + connectedUserParam + "&connected=" + p.name());
            }
        } catch (Exception e) {
            String msg = e.getMessage() != null && !e.getMessage().isBlank() ? e.getMessage() : "oauth_callback_failed";
            response.sendRedirect(frontend + "/?tab=social" + studioParam + userParam + "&oauth_error=" + URLEncoder.encode(msg, StandardCharsets.UTF_8));
        }
    }

    public record SelectCandidateRequest(@NotBlank String candidateId) {}

    @GetMapping("/social/oauth/pending/{pickId}")
    public Map<String, Object> getPendingOAuthSelection(
            @AuthenticationPrincipal User user,
            @PathVariable String pickId
    ) {
        var sel = oauthService.getPendingSelection(user, pickId);
        List<Map<String, String>> candidates = sel.candidates().stream()
                .map(c -> Map.of(
                        "id", c.id(),
                        "name", c.name(),
                        "subtitle", c.subtitle() != null ? c.subtitle() : ""
                ))
                .toList();
        return Map.of(
                "pickId", sel.pickId(),
                "platform", sel.platform().name(),
                "studioScope", SocialAccount.normalizeScope(sel.studioScope()),
                "candidates", candidates
        );
    }

    @PostMapping("/social/oauth/pending/{pickId}/select")
    public SocialAccountDto selectPendingOAuthCandidate(
            @AuthenticationPrincipal User user,
            @PathVariable String pickId,
            @Valid @RequestBody SelectCandidateRequest req
    ) {
        SocialAccount saved = oauthService.confirmPendingSelection(user, pickId, req.candidateId().trim());
        return SocialAccountDto.from(saved);
    }

    @PostMapping("/social/accounts/manual")
    @ResponseStatus(HttpStatus.CREATED)
    public SocialAccountDto connectManual(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) String userId,
            @Valid @RequestBody ManualConnectRequest req
    ) {
        User targetUser = resolveTargetUser(user, userId);
        String targetScope = SocialAccount.normalizeScope(req.studioScope());
        if (SocialAccount.SCOPE_FLOW.equals(targetScope)
                && user.getRole() != User.Role.ADMIN
                && !targetUser.isFlowStudioEnabled()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Google Flow Studio is not enabled for your account");
        }
        SocialAccount saved = oauthService.saveEncryptedAccount(
                targetUser,
                req.platform(),
                req.platformAccountId().trim(),
                req.accountName().trim(),
                req.accessToken().trim(),
                req.refreshToken() != null ? req.refreshToken().trim() : null,
                Instant.now().plusSeconds(60L * 24 * 3600),
                targetScope
        );
        if (req.platform() == SocialAccount.Platform.GOOGLE_DRIVE) {
            connectorHubService.requestMediaRescanForUser(targetUser.getId());
        }
        return SocialAccountDto.from(saved);
    }

    private User resolveTargetUser(User actor, String userId) {
        if (userId == null || userId.isBlank() || userId.trim().equals(actor.getId())) {
            return actor;
        }
        if (actor.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can connect social accounts for another user");
        }
        return userRepository.findById(userId.trim())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Target user not found"));
    }

    @GetMapping("/social/accounts/{id}/meta-summary")
    public Map<String, Object> getMetaAccountSummary(
            @AuthenticationPrincipal User user,
            @PathVariable String id
    ) {
        SocialAccount acc = socialAccountRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Social account not found"));
        if (user.getRole() != User.Role.ADMIN && !acc.getUser().getId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        if (acc.getPlatform() != SocialAccount.Platform.FACEBOOK
                && acc.getPlatform() != SocialAccount.Platform.INSTAGRAM) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Meta summary is only supported for Facebook and Instagram accounts");
        }
        return oauthService.fetchMetaAccountSummary(acc);
    }

    @DeleteMapping("/social/accounts/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void disconnect(@AuthenticationPrincipal User user, @PathVariable String id) {
        SocialAccount acc = socialAccountRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Social account not found"));
        if (user.getRole() != User.Role.ADMIN && !acc.getUser().getId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        publishJobRepository.deleteBySocialAccountId(acc.getId());
        socialAccountRepository.delete(acc);
    }

    private SocialAccount.Platform parsePlatform(String raw) {
        try {
            return SocialAccount.Platform.valueOf(raw.trim().toUpperCase());
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported platform: " + raw);
        }
    }
}
