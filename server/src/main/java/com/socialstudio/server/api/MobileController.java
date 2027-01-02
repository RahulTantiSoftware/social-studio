package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.domain.DeviceToken;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.DeviceTokenRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.JwtService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Additive endpoints for the native Android (Kotlin + Jetpack Compose) app.
 * Zero breaking changes to any existing web API contract on https://studio.rivaanshprep.com.
 */
@RestController
@RequestMapping("/api")
public class MobileController {

    private static final Logger log = LoggerFactory.getLogger(MobileController.class);
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    public record NativeGoogleAuthRequest(
            @NotBlank String idToken,
            @Size(max = 120) String channelName,
            @Size(max = 64) String ref,
            @Size(max = 80) String utmSource
    ) {}

    public record RegisterPushTokenRequest(
            @NotBlank @Size(max = 512) String token,
            @Size(max = 16) String platform,
            @Size(max = 120) String deviceName
    ) {}

    public record UnregisterPushTokenRequest(
            @NotBlank @Size(max = 512) String token
    ) {}

    private final UserRepository userRepository;
    private final DeviceTokenRepository deviceTokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Set<String> allowedGoogleClientIds;
    private final int maxUsers;
    private final int defaultDailyVideos;

    public MobileController(
            UserRepository userRepository,
            DeviceTokenRepository deviceTokenRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService,
            ObjectMapper objectMapper,
            @Value("${app.oauth.google.client-id:}") String googleClientId,
            @Value("${app.oauth.google.mobile-client-ids:}") String mobileClientIdsCsv,
            @Value("${app.studio.max-users:50}") int maxUsers,
            @Value("${app.studio.default-daily-videos:4}") int defaultDailyVideos
    ) {
        this.userRepository = userRepository;
        this.deviceTokenRepository = deviceTokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.maxUsers = Math.max(1, maxUsers);
        this.defaultDailyVideos = Math.max(1, defaultDailyVideos);

        Set<String> allowed = new LinkedHashSet<>();
        if (googleClientId != null && !googleClientId.isBlank()) {
            allowed.add(googleClientId.trim());
        }
        if (mobileClientIdsCsv != null && !mobileClientIdsCsv.isBlank()) {
            Arrays.stream(mobileClientIdsCsv.split(","))
                    .map(String::trim)
                    .filter(s -> !s.isEmpty())
                    .forEach(allowed::add);
        }
        this.allowedGoogleClientIds = allowed;
    }

    /**
     * Native Android Credential Manager Google Sign-In.
     * Verifies Google's signed id_token directly via Google's tokeninfo endpoint and checks
     * audience (aud), issuer (iss), and email_verified before issuing a stateless studio JWT.
     */
    @PostMapping("/auth/google/native")
    public Map<String, Object> nativeGoogleSignIn(@Valid @RequestBody NativeGoogleAuthRequest req) {
        if (allowedGoogleClientIds.isEmpty()) {
            throw new ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "Google Sign-In is not configured on the server"
            );
        }

        String idToken = req.idToken().trim();
        JsonNode claims = verifyGoogleIdToken(idToken);

        String iss = textOf(claims, "iss");
        if (!"https://accounts.google.com".equals(iss) && !"accounts.google.com".equals(iss)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid Google token issuer");
        }
        String aud = textOf(claims, "aud");
        if (!allowedGoogleClientIds.contains(aud)) {
            log.warn("Rejected native Google sign-in with unexpected audience: {}", aud);
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google token audience mismatch");
        }
        String sub = clamp(textOf(claims, "sub"), 128);
        String email = clamp(textOf(claims, "email").toLowerCase(), 160);
        String fullName = clamp(textOf(claims, "name"), 160);
        String picture = clamp(textOf(claims, "picture"), 512);
        String emailVerified = textOf(claims, "email_verified");

        if (sub.isBlank() || email.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google account email is required");
        }
        if ("false".equalsIgnoreCase(emailVerified)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Your Google email address must be verified");
        }

        String prefilledBrand = req.channelName() != null ? clamp(req.channelName().trim(), 120) : "";

        User user = findExistingUser(sub, email);
        if (user == null && hasConflictingGoogleSubForEmail(sub, email)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "This email is already linked to a different Google account. Please contact Admin."
            );
        }

        if (user != null) {
            if (user.isPendingDeletion()) {
                throw new ResponseStatusException(
                        HttpStatus.FORBIDDEN,
                        "This account is scheduled for deletion (recoverable by Admin for 4 hours)."
                );
            }
            if (!user.isActive()) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Your account has been disabled by Admin.");
            }
            if (user.getGoogleSub() == null || user.getGoogleSub().isBlank()) user.setGoogleSub(sub);
            if (user.getEmail() == null || user.getEmail().isBlank()) user.setEmail(email);
            if (!fullName.isBlank()) user.setFullName(fullName);
            if (!picture.isBlank()) user.setAvatarUrl(picture);
            if (!prefilledBrand.isBlank() && (user.getChannelName() == null || user.getChannelName().isBlank())) {
                user.setChannelName(prefilledBrand);
            }
            user = userRepository.save(user);
        } else {
            long usedSlots = userRepository.countActiveSlots(User.Role.OPERATOR, "WAITLIST");
            boolean isWaitlist = usedSlots >= maxUsers;

            User created = new User();
            created.setUsername(generateUniqueUsername(email));
            created.setPasswordHash(passwordEncoder.encode(generateSafeRandomPassword()));
            created.setRole(User.Role.OPERATOR);
            created.setActive(true);
            created.setGoogleSub(sub);
            created.setEmail(email);
            created.setFullName(fullName.isBlank() ? null : fullName);
            created.setAvatarUrl(picture.isBlank() ? null : picture);
            created.setContactInfo(email);
            created.setChannelName(prefilledBrand);
            created.setDailyVideoLimit(defaultDailyVideos);
            created.setCreditBalance(0L);
            created.setTotalCreditsPurchased(0L);
            created.setTotalCreditsUsed(0L);
            created.setStudioTrainingStatus("NOT_STARTED");
            created.setSubscriptionStatus(isWaitlist ? "WAITLIST" : "INACTIVE");
            created.setSubscriptionPlan("CREDITS");
            created.setOnboardingCompleted(false);

            String cleanRef = sanitizeRef(req.ref());
            User referrer = null;
            if (!cleanRef.isBlank()) {
                referrer = userRepository.findByUsernameIgnoreCase(cleanRef)
                        .filter(r -> !r.isPendingDeletion() && r.isActive())
                        .orElse(null);
                if (referrer != null) {
                    created.setReferredByUserId(referrer.getId());
                }
            }
            String source = buildAcquisitionSource(sanitizeUtm(req.utmSource()), referrer);
            if (!source.isBlank()) {
                created.setAcquisitionSource(source);
            }
            user = userRepository.save(created);
            log.info("New native Android Google creator registered: username={} email={}", user.getUsername(), email);
        }

        String jwt = jwtService.generateToken(user);
        return Map.of(
                "token", jwt,
                "user", UserDto.from(user)
        );
    }

    /**
     * Self-service in-app Account Deletion (required by Google Play Policy).
     * Schedules permanent purge after 4 hours, deactivates account immediately,
     * removes push tokens, and bumps tokenVersion to revoke all active JWTs.
     */
    @DeleteMapping("/auth/me")
    @Transactional
    public Map<String, Object> deleteMyAccount(@AuthenticationPrincipal User principal) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if (user.getRole() == User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Admin accounts cannot be self-deleted");
        }

        Instant now = Instant.now();
        Instant purgeAt = now.plus(4, ChronoUnit.HOURS);
        user.setActive(false);
        user.setDeletedAt(now);
        user.setPurgeAt(purgeAt);
        user.bumpTokenVersion();
        userRepository.save(user);
        deviceTokenRepository.deleteByUserId(user.getId());

        log.info("User self-requested account deletion: username={} purgeAt={}", user.getUsername(), purgeAt);
        return Map.of(
                "ok", true,
                "status", "SCHEDULED_FOR_DELETION",
                "deletedAt", now.toString(),
                "purgeAt", purgeAt.toString()
        );
    }

    @PostMapping("/devices/push-token")
    @Transactional
    public Map<String, Object> registerPushToken(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody RegisterPushTokenRequest req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        String token = req.token().trim();
        String platform = (req.platform() != null && !req.platform().isBlank())
                ? req.platform().trim().toUpperCase()
                : "ANDROID";
        if (!"ANDROID".equals(platform) && !"IOS".equals(platform)) {
            platform = "ANDROID";
        }
        String deviceName = req.deviceName() != null ? clamp(req.deviceName().trim(), 120) : null;

        DeviceToken entity = deviceTokenRepository.findByToken(token).orElseGet(DeviceToken::new);
        entity.setUserId(principal.getId());
        entity.setToken(token);
        entity.setPlatform(platform);
        entity.setDeviceName(deviceName);
        entity.setUpdatedAt(Instant.now());
        deviceTokenRepository.save(entity);

        return Map.of("ok", true, "platform", platform);
    }

    @DeleteMapping("/devices/push-token")
    @Transactional
    public Map<String, Object> unregisterPushToken(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody UnregisterPushTokenRequest req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        deviceTokenRepository.deleteByTokenAndUserId(req.token().trim(), principal.getId());
        return Map.of("ok", true);
    }

    private JsonNode verifyGoogleIdToken(String idToken) {
        try {
            String url = "https://oauth2.googleapis.com/tokeninfo?id_token="
                    + URLEncoder.encode(idToken, StandardCharsets.UTF_8);
            HttpRequest httpReq = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(15))
                    .GET()
                    .build();
            HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                log.warn("Google tokeninfo rejected id_token ({}): {}", resp.statusCode(), resp.body());
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid or expired Google sign-in token");
            }
            return objectMapper.readTree(resp.body());
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Failed verifying native Google id_token", e);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Could not verify Google sign-in right now");
        }
    }

    private User findExistingUser(String sub, String email) {
        User bySub = pickPreferredUser(userRepository.findAllByGoogleSubOrderByCreatedAtAsc(sub));
        if (bySub != null) return bySub;
        List<User> eligibleByEmail = userRepository.findAllByEmailIgnoreCaseOrderByCreatedAtAsc(email).stream()
                .filter(u -> u.getGoogleSub() == null || u.getGoogleSub().isBlank() || u.getGoogleSub().equals(sub))
                .toList();
        return pickPreferredUser(eligibleByEmail);
    }

    private boolean hasConflictingGoogleSubForEmail(String sub, String email) {
        return userRepository.findAllByEmailIgnoreCaseOrderByCreatedAtAsc(email).stream()
                .filter(u -> !u.isPendingDeletion())
                .anyMatch(u -> u.getGoogleSub() != null && !u.getGoogleSub().isBlank() && !u.getGoogleSub().equals(sub));
    }

    private User pickPreferredUser(List<User> candidates) {
        if (candidates == null || candidates.isEmpty()) return null;
        return candidates.stream()
                .filter(u -> !u.isPendingDeletion() && u.isActive())
                .findFirst()
                .or(() -> candidates.stream().filter(u -> !u.isPendingDeletion()).findFirst())
                .orElse(candidates.get(0));
    }

    private String generateSafeRandomPassword() {
        byte[] randomBytes = new byte[32];
        SECURE_RANDOM.nextBytes(randomBytes);
        return "G-" + Base64.getUrlEncoder().withoutPadding().encodeToString(randomBytes);
    }

    private String generateUniqueUsername(String email) {
        String localPart = email.contains("@") ? email.substring(0, email.indexOf('@')) : email;
        String base = localPart.toLowerCase().replaceAll("[^a-z0-9._-]", "");
        if (base.length() < 3) base = "creator_" + base;
        if (base.length() > 48) base = base.substring(0, 48);
        String candidate = base;
        int suffix = 2;
        while (userRepository.existsByUsernameIgnoreCase(candidate)) {
            candidate = base + suffix++;
        }
        return candidate;
    }

    private String sanitizeRef(String raw) {
        if (raw == null || raw.isBlank()) return "";
        String trimmed = raw.trim();
        if (trimmed.startsWith("@")) trimmed = trimmed.substring(1);
        return clamp(trimmed.toLowerCase().replaceAll("[^a-z0-9._-]", ""), 64);
    }

    private String sanitizeUtm(String raw) {
        if (raw == null || raw.isBlank()) return "";
        return clamp(raw.trim().replaceAll("[\\r\\n\\t|]+", " ").replaceAll("\\s+", " "), 80);
    }

    private String buildAcquisitionSource(String utmSource, User referrer) {
        String utm = utmSource == null ? "" : utmSource.trim();
        if (referrer != null && !utm.isBlank()) {
            return clamp(utm + " • android • ref:@" + referrer.getUsername(), 120);
        }
        if (!utm.isBlank()) {
            return clamp(utm + " • android", 120);
        }
        if (referrer != null) {
            return clamp("android • ref:@" + referrer.getUsername(), 120);
        }
        return "android";
    }

    private String textOf(JsonNode node, String field) {
        if (node == null || node.isMissingNode() || node.isNull()) return "";
        JsonNode val = node.get(field);
        if (val == null || val.isMissingNode() || val.isNull()) return "";
        return val.asString("").trim();
    }

    private String clamp(String value, int maxLen) {
        if (value == null) return "";
        return value.length() <= maxLen ? value : value.substring(0, maxLen);
    }
}
