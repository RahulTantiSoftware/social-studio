package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.billing.ElevenLabsConfigService;
import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.billing.VidiqConfigService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.JwtService;
import com.socialstudio.server.security.LoginRateLimiterService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    public record LoginRequest(@NotBlank String username, @NotBlank String password) {}
    public record RegisterRequest(
            @NotBlank @Size(min = 3, max = 64) String username,
            @NotBlank @Size(min = 8, max = 128) String password,
            @NotBlank @Size(min = 2, max = 120) String channelName,
            @Size(max = 160) String contactInfo
    ) {}
    public record SubscriptionRequest(
            @NotBlank @Size(max = 32) String plan,
            @Size(max = 160) String contactInfo
    ) {}
    public record UpdateProfileRequest(
            @Size(min = 2, max = 120) String channelName,
            @Size(max = 160) String contactInfo,
            String currentPassword,
            @Size(min = 8, max = 128) String newPassword
    ) {}
    public record LoginResponse(String token, UserDto user) {}

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final LoginRateLimiterService rateLimiter;
    private final ElevenLabsConfigService elevenLabsConfigService;
    private final FlowConfigService flowConfigService;
    private final VidiqConfigService vidiqConfigService;
    private final ConnectorHubService connectorHubService;
    private final int maxUsers;
    private final int defaultDailyVideos;
    private final int monthlyPriceInr;
    private final String metaPixelId;

    public AuthController(
            UserRepository userRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService,
            LoginRateLimiterService rateLimiter,
            ElevenLabsConfigService elevenLabsConfigService,
            FlowConfigService flowConfigService,
            VidiqConfigService vidiqConfigService,
            ConnectorHubService connectorHubService,
            @Value("${app.studio.max-users:50}") int maxUsers,
            @Value("${app.studio.default-daily-videos:4}") int defaultDailyVideos,
            @Value("${app.studio.monthly-price-inr:2999}") int monthlyPriceInr,
            @Value("${app.meta.pixel-id:}") String metaPixelId
    ) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.rateLimiter = rateLimiter;
        this.elevenLabsConfigService = elevenLabsConfigService;
        this.flowConfigService = flowConfigService;
        this.vidiqConfigService = vidiqConfigService;
        this.connectorHubService = connectorHubService;
        this.maxUsers = Math.max(1, maxUsers);
        this.defaultDailyVideos = Math.max(1, defaultDailyVideos);
        this.monthlyPriceInr = Math.max(0, monthlyPriceInr);
        String cleanPix = metaPixelId == null ? "" : metaPixelId.replaceAll("[^0-9]", "");
        this.metaPixelId = (cleanPix.length() >= 5 && cleanPix.length() <= 25) ? cleanPix : "";
    }

    @GetMapping("/capacity")
    public Map<String, Object> capacity() {
        long usedSlots = userRepository.countActiveSlots(User.Role.OPERATOR, "WAITLIST");
        long remaining = Math.max(0, maxUsers - usedSlots);
        return Map.of(
                "maxUsers", maxUsers,
                "usedSlots", usedSlots,
                "spotsRemaining", remaining,
                "waitlistOpen", remaining == 0,
                "monthlyPriceInr", monthlyPriceInr,
                "defaultDailyVideos", defaultDailyVideos,
                "metaPixelId", metaPixelId
        );
    }

    @PostMapping("/login")
    public LoginResponse login(@Valid @RequestBody LoginRequest request, HttpServletRequest httpRequest) {
        String ip = extractClientIp(httpRequest);
        String username = request.username().trim();

        if (rateLimiter.isLoginBlocked(ip, username)) {
            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Too many failed login attempts. Please wait 15 minutes before trying again."
            );
        }

        User user = userRepository.findByUsername(username)
                .filter(User::isActive)
                .orElse(null);

        if (user == null || !passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            rateLimiter.recordLoginFailure(ip, username);
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid username or password");
        }

        rateLimiter.clearLoginFailures(ip, username);
        String token = jwtService.generateToken(user);
        return new LoginResponse(token, UserDto.from(user));
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public LoginResponse register(@Valid @RequestBody RegisterRequest request, HttpServletRequest httpRequest) {
        String ip = extractClientIp(httpRequest);
        if (!rateLimiter.allowRegistration(ip)) {
            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Too many registration attempts from this device. Please try again later."
            );
        }

        String normalized = request.username().trim().toLowerCase();
        if (!normalized.matches("^[a-z0-9._-]{3,64}$")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Username must be 3-64 letters, numbers, dots, underscores, or hyphens");
        }
        validateStrongPassword(request.password());
        if (userRepository.existsByUsernameIgnoreCase(normalized)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Username is already taken");
        }

        long usedSlots = userRepository.countActiveSlots(User.Role.OPERATOR, "WAITLIST");
        boolean isWaitlist = usedSlots >= maxUsers;

        User user = new User();
        user.setUsername(normalized);
        user.setPasswordHash(passwordEncoder.encode(request.password()));
        user.setChannelName(request.channelName().trim());
        user.setRole(User.Role.OPERATOR);
        user.setActive(true);
        user.setDailyVideoLimit(defaultDailyVideos);
        user.setCreditBalance(0L);
        user.setTotalCreditsPurchased(0L);
        user.setTotalCreditsUsed(0L);
        user.setStudioTrainingStatus("NOT_STARTED");
        user.setSubscriptionStatus(isWaitlist ? "WAITLIST" : "INACTIVE");
        user.setSubscriptionPlan("CREDITS");
        if (request.contactInfo() != null && !request.contactInfo().isBlank()) {
            user.setContactInfo(request.contactInfo().trim());
        }
        User saved = userRepository.save(user);
        String token = jwtService.generateToken(saved);
        return new LoginResponse(token, UserDto.from(saved));
    }

    @PostMapping("/subscription/request")
    public UserDto requestSubscription(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody SubscriptionRequest request
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if (!user.isSubscribed()) {
            long usedSlots = userRepository.countActiveSlots(User.Role.OPERATOR, "WAITLIST");
            boolean alreadyWaitlist = "WAITLIST".equalsIgnoreCase(user.getSubscriptionStatus());
            if (alreadyWaitlist && usedSlots >= maxUsers) {
                user.setSubscriptionStatus("WAITLIST");
            } else {
                user.setSubscriptionStatus("PENDING");
            }
        }
        user.setSubscriptionPlan(request.plan().trim().toUpperCase());
        if (request.contactInfo() != null && !request.contactInfo().isBlank()) {
            user.setContactInfo(request.contactInfo().trim());
        }
        return UserDto.from(userRepository.save(user));
    }

    @GetMapping("/me")
    public UserDto me(@AuthenticationPrincipal User user) {
        if (user == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        return UserDto.from(user);
    }

    @PatchMapping("/me")
    public UserDto updateProfile(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody UpdateProfileRequest request
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (request.channelName() != null && !request.channelName().isBlank()) {
            user.setChannelName(request.channelName().trim());
        }
        if (request.contactInfo() != null) {
            String trimmed = request.contactInfo().trim();
            user.setContactInfo(trimmed.isEmpty() ? null : trimmed);
        }
        if (request.newPassword() != null && !request.newPassword().isBlank()) {
            if (request.currentPassword() == null || !passwordEncoder.matches(request.currentPassword(), user.getPasswordHash())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
            }
            validateStrongPassword(request.newPassword());
            user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
            user.bumpTokenVersion(); // Revoke all previously issued tokens on password change
        }
        return UserDto.from(userRepository.save(user));
    }

    @GetMapping("/elevenlabs/config")
    public Map<String, Object> getMyElevenLabsConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        User fresh = userRepository.findById(targetId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        return buildUserElevenLabsPayload(fresh);
    }

    @PatchMapping("/elevenlabs/config")
    public Map<String, Object> updateMyElevenLabsConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId,
            @RequestBody ElevenLabsConfigService.UpdateVoiceConfigInput req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        User updated = elevenLabsConfigService.updateUserConfig(
                targetId,
                req != null ? req : new ElevenLabsConfigService.UpdateVoiceConfigInput(null, null, null, null, null, null, null, null, false)
        );
        return buildUserElevenLabsPayload(updated);
    }

    private String resolveVoiceTargetUserId(User principal, String requestedUserId) {
        if (requestedUserId == null || requestedUserId.isBlank() || requestedUserId.equals(principal.getId())) {
            return principal.getId();
        }
        if (principal.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can configure another user's voice settings");
        }
        return requestedUserId.trim();
    }

    @PostMapping("/elevenlabs/voices/refresh")
    public Map<String, Object> refreshElevenLabsVoices(@AuthenticationPrincipal User principal) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String before = connectorHubService.getVoicesFetchedAt();
        boolean requested = connectorHubService.requestElevenLabsVoicesRefresh();
        if (requested) {
            for (int i = 0; i < 16; i++) {
                try {
                    Thread.sleep(150L);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    break;
                }
                String after = connectorHubService.getVoicesFetchedAt();
                if (after != null && !after.equals(before)) {
                    break;
                }
            }
        }
        User fresh = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        return buildUserElevenLabsPayload(fresh);
    }

    @GetMapping("/flow/config")
    public Map<String, Object> getMyFlowConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        User fresh = userRepository.findById(targetId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        return flowConfigService.buildUserFlowPayload(fresh);
    }

    @PatchMapping("/flow/config")
    public Map<String, Object> updateMyFlowConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId,
            @RequestBody FlowConfigService.UpdateUserFlowConfigInput req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        User updated = flowConfigService.updateUserFlowConfig(targetId, req);
        return flowConfigService.buildUserFlowPayload(updated);
    }

    @GetMapping("/vidiq/config")
    public Map<String, Object> getMyVidiqConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        User fresh = userRepository.findById(targetId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        return vidiqConfigService.buildUserVidiqPayload(fresh, connectorHubService.getStatus().online());
    }

    @PutMapping("/vidiq/config")
    @PatchMapping("/vidiq/config")
    public Map<String, Object> updateMyVidiqConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId,
            @RequestBody VidiqConfigService.UpdateVidiqConfigInput req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        boolean verify = req == null || req.verify() == null || Boolean.TRUE.equals(req.verify());
        VidiqConfigService.LinkVidiqResult res = vidiqConfigService.linkUserKeyWithVerification(
                targetId,
                req != null ? req.apiKey() : null,
                verify
        );
        Map<String, Object> out = vidiqConfigService.buildUserVidiqPayload(
                res.user(),
                connectorHubService.getStatus().online()
        );
        out.put("verified", res.verification().verified());
        if (res.verification().balanceSummary() != null) {
            out.put("balanceSummary", res.verification().balanceSummary());
        }
        if (res.verification().channelsSummary() != null) {
            out.put("channelsSummary", res.verification().channelsSummary());
        }
        return out;
    }

    @PostMapping("/vidiq/verify")
    public Map<String, Object> verifyMyVidiqConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        User fresh = userRepository.findById(targetId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        VidiqConfigService.VidiqVerifyResult check = vidiqConfigService.verifyStoredUserKey(fresh);
        Map<String, Object> out = vidiqConfigService.buildUserVidiqPayload(
                fresh,
                connectorHubService.getStatus().online()
        );
        out.put("verified", check.verified());
        if (check.error() != null) out.put("error", check.error());
        if (check.balanceSummary() != null) out.put("balanceSummary", check.balanceSummary());
        if (check.channelsSummary() != null) out.put("channelsSummary", check.channelsSummary());
        return out;
    }

    @DeleteMapping("/vidiq/config")
    public Map<String, Object> deleteMyVidiqConfig(
            @AuthenticationPrincipal User principal,
            @RequestParam(required = false) String userId
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String targetId = resolveVoiceTargetUserId(principal, userId);
        User updated = vidiqConfigService.unlinkUserKey(targetId);
        return vidiqConfigService.buildUserVidiqPayload(updated, connectorHubService.getStatus().online());
    }

    private Map<String, Object> buildUserElevenLabsPayload(User user) {
        ElevenLabsConfigService.ElevenLabsVoiceConfig effective = elevenLabsConfigService.resolveForUser(user, false);
        ElevenLabsConfigService.ElevenLabsVoiceConfig flowEffective = elevenLabsConfigService.resolveForUser(user, true);
        ElevenLabsConfigService.ElevenLabsVoiceConfig studioDefault = elevenLabsConfigService.getStudioDefaultConfig();
        ElevenLabsConfigService.UserOverrideView override = elevenLabsConfigService.getUserOverrideView(user);
        ElevenLabsConfigService.UserOverrideView flowOverride = elevenLabsConfigService.getUserFlowOverrideView(user);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("targetUserId", user.getId());
        out.put("effective", effective);
        out.put("flowEffective", flowEffective);
        out.put("studioDefault", studioDefault);
        out.put("userOverride", override);
        out.put("hasUserOverride", override.hasAnyOverride());
        out.put("flowUserOverride", flowOverride);
        out.put("hasFlowUserOverride", flowOverride.hasAnyOverride());
        out.put("voices", connectorHubService.getCachedElevenLabsVoices());
        out.put("voicesFetchedAt", connectorHubService.getVoicesFetchedAt());
        out.put("workerOnline", connectorHubService.getStatus().online());
        return out;
    }

    private void validateStrongPassword(String password) {
        if (password == null || password.length() < 8) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must be at least 8 characters long");
        }
        if (password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must be at most 72 bytes long");
        }
        boolean hasLetter = password.chars().anyMatch(Character::isLetter);
        boolean hasDigit = password.chars().anyMatch(Character::isDigit);
        if (!hasLetter || !hasDigit) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Password must include at least one letter and one number");
        }
    }

    private String extractClientIp(HttpServletRequest request) {
        if (request == null) return "unknown";
        String xff = request.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            return xff.split(",")[0].trim();
        }
        String realIp = request.getHeader("X-Real-IP");
        if (realIp != null && !realIp.isBlank()) {
            return realIp.trim();
        }
        return request.getRemoteAddr() != null ? request.getRemoteAddr() : "unknown";
    }
}
