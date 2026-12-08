package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.JwtService;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Production Google Sign-In & Sign-Up OAuth 2.0 flow + post-auth Onboarding
 * (captures Channel/Brand Name, Mobile Number, Username, Niche, Google email/name/avatar).
 */
@RestController
@RequestMapping("/api/auth")
public class GoogleAuthController {

    private static final Logger log = LoggerFactory.getLogger(GoogleAuthController.class);
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final String DEFAULT_GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
    private static final String DEFAULT_GOOGLE_USERINFO_URI = "https://openidconnect.googleapis.com/v1/userinfo";
    private static final String FALLBACK_GOOGLE_USERINFO_URI = "https://www.googleapis.com/oauth2/v2/userinfo";

    public record OnboardingRequest(
            @NotBlank @Size(min = 2, max = 120) String channelName,
            @NotBlank @Size(min = 7, max = 32) String mobileNumber,
            @Size(min = 3, max = 64) String username,
            @Size(max = 80) String contentNiche
    ) {}

    private record GoogleProfile(String sub, String email, String fullName, String picture, boolean emailVerified) {}
    private record OAuthStatePayload(String channelName, String ref, String utmSource) {}

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    private final String publicBaseUrl;
    private final String frontendUrl;
    private final String googleClientId;
    private final String googleClientSecret;
    private final String googleTokenUri;
    private final String googleUserInfoUri;
    private final byte[] stateKeyBytes;
    private final int maxUsers;
    private final int defaultDailyVideos;
    private final int monthlyPriceInr;

    public GoogleAuthController(
            UserRepository userRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService,
            ObjectMapper objectMapper,
            @Value("${app.oauth.public-base-url:http://localhost:8080}") String publicBaseUrl,
            @Value("${app.oauth.frontend-url:http://localhost:3000}") String frontendUrl,
            @Value("${app.oauth.google.client-id:}") String googleClientId,
            @Value("${app.oauth.google.client-secret:}") String googleClientSecret,
            @Value("${app.oauth.google.token-uri:" + DEFAULT_GOOGLE_TOKEN_URI + "}") String googleTokenUri,
            @Value("${app.oauth.google.userinfo-uri:" + DEFAULT_GOOGLE_USERINFO_URI + "}") String googleUserInfoUri,
            @Value("${app.jwt.secret}") String jwtSecret,
            @Value("${app.studio.max-users:50}") int maxUsers,
            @Value("${app.studio.default-daily-videos:4}") int defaultDailyVideos,
            @Value("${app.studio.monthly-price-inr:2999}") int monthlyPriceInr
    ) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.publicBaseUrl = publicBaseUrl.replaceAll("/+$", "");
        this.frontendUrl = frontendUrl.replaceAll("/+$", "");
        this.googleClientId = googleClientId == null ? "" : googleClientId.trim();
        this.googleClientSecret = googleClientSecret == null ? "" : googleClientSecret.trim();
        this.googleTokenUri = (googleTokenUri == null || googleTokenUri.isBlank())
                ? DEFAULT_GOOGLE_TOKEN_URI
                : googleTokenUri.trim();
        this.googleUserInfoUri = (googleUserInfoUri == null || googleUserInfoUri.isBlank())
                ? DEFAULT_GOOGLE_USERINFO_URI
                : googleUserInfoUri.trim();
        this.stateKeyBytes = ("google-auth:" + jwtSecret).getBytes(StandardCharsets.UTF_8);
        this.maxUsers = Math.max(1, maxUsers);
        this.defaultDailyVideos = Math.max(1, defaultDailyVideos);
        this.monthlyPriceInr = Math.max(0, monthlyPriceInr);
    }

    private String callbackUri() {
        return publicBaseUrl + "/api/auth/google/callback";
    }

    @GetMapping("/google/start")
    public Map<String, Object> startGoogleAuth(
            @RequestParam(required = false) String channelName,
            @RequestParam(required = false) String ref,
            @RequestParam(required = false) String utmSource
    ) {
        if (googleClientId.isEmpty() || googleClientSecret.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Google Sign-In is not configured on the server");
        }
        String cleanBrand = channelName != null ? clamp(channelName.trim(), 120) : "";
        String cleanRef = sanitizeRef(ref);
        String cleanUtm = sanitizeUtm(utmSource);

        long exp = Instant.now().getEpochSecond() + 1800;
        String rawPayload = exp
                + "|" + b64Url(cleanBrand)
                + "|" + UUID.randomUUID()
                + "|" + b64Url(cleanRef)
                + "|" + b64Url(cleanUtm);
        String b64 = b64Url(rawPayload);
        String state = b64 + "." + sign(b64);

        String authUrl = "https://accounts.google.com/o/oauth2/v2/auth"
                + "?client_id=" + enc(googleClientId)
                + "&redirect_uri=" + enc(callbackUri())
                + "&response_type=code"
                + "&scope=" + enc("openid email profile")
                + "&prompt=select_account"
                + "&state=" + enc(state);

        return Map.of("authUrl", authUrl);
    }

    @GetMapping("/google/callback")
    public void handleGoogleCallback(
            @RequestParam(required = false) String code,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String error,
            HttpServletResponse response
    ) throws IOException {
        if (error != null && !error.isBlank()) {
            String friendly = "access_denied".equalsIgnoreCase(error.trim())
                    ? "Google sign-in was cancelled. Tap Continue with Google to try again."
                    : "Google sign-in error: " + error.trim();
            response.sendRedirect(frontendUrl + "/login?google_error=" + enc(friendly));
            return;
        }
        if (code == null || code.isBlank() || state == null || state.isBlank()) {
            response.sendRedirect(frontendUrl + "/login?google_error=" + enc("Missing Google sign-in code"));
            return;
        }

        OAuthStatePayload statePayload;
        try {
            statePayload = verifyState(state);
        } catch (Exception e) {
            response.sendRedirect(frontendUrl + "/login?google_error=" + enc("Sign-in session expired. Please try again."));
            return;
        }
        String prefilledBrand = statePayload.channelName();

        try {
            // 1. Exchange authorization code for Google access_token + id_token
            String tokenBody = "code=" + enc(code)
                    + "&client_id=" + enc(googleClientId)
                    + "&client_secret=" + enc(googleClientSecret)
                    + "&redirect_uri=" + enc(callbackUri())
                    + "&grant_type=authorization_code";

            HttpRequest tokenReq = HttpRequest.newBuilder()
                    .uri(URI.create(googleTokenUri))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .POST(HttpRequest.BodyPublishers.ofString(tokenBody))
                    .build();
            HttpResponse<String> tokenResp = httpClient.send(tokenReq, HttpResponse.BodyHandlers.ofString());
            if (tokenResp.statusCode() < 200 || tokenResp.statusCode() >= 300) {
                log.warn("Google auth token exchange failed ({}): {}", tokenResp.statusCode(), tokenResp.body());
                String friendly = describeTokenExchangeError(tokenResp.body());
                response.sendRedirect(frontendUrl + "/login?google_error=" + enc(friendly));
                return;
            }

            JsonNode tokenJson = objectMapper.readTree(tokenResp.body());
            String accessToken = textOf(tokenJson, "access_token");
            String idToken = textOf(tokenJson, "id_token");
            if (accessToken.isBlank() && idToken.isBlank()) {
                response.sendRedirect(frontendUrl + "/login?google_error=" + enc("Google did not return an access token."));
                return;
            }

            // 2. Fetch Google user profile (OIDC userinfo -> v2 userinfo -> id_token JWT payload fallback)
            GoogleProfile profile = fetchGoogleProfile(accessToken, idToken);
            if (profile == null || profile.sub().isBlank() || profile.email().isBlank()) {
                response.sendRedirect(frontendUrl + "/login?google_error=" + enc("Google account email is required."));
                return;
            }
            if (!profile.emailVerified()) {
                response.sendRedirect(frontendUrl + "/login?google_error=" + enc("Your Google email address must be verified before signing in."));
                return;
            }

            String sub = clamp(profile.sub(), 128);
            String email = clamp(profile.email().toLowerCase(), 160);
            String fullName = clamp(profile.fullName(), 160);
            String picture = clamp(profile.picture(), 512);

            // 3. Strict identity matching: ONLY googleSub or unbound primary user.email
            //    NEVER match by connected Google Drive (Motion/Flow) storage accounts or contactInfo!
            User user = findExistingUser(sub, email);
            if (user == null && hasConflictingGoogleSubForEmail(sub, email)) {
                log.warn("Blocked Google sign-in email conflict: email={} presented with mismatched sub", email);
                response.sendRedirect(frontendUrl + "/login?google_error=" + enc(
                        "This email is already linked to a different Google account. Please contact Admin."
                ));
                return;
            }

            if (user != null) {
                if (user.isPendingDeletion()) {
                    response.sendRedirect(frontendUrl + "/login?google_error=" + enc(
                            "This account is scheduled for deletion (recoverable by Admin for 4 hours). Ask Admin to restore or permanently delete it first."
                    ));
                    return;
                }
                if (!user.isActive()) {
                    response.sendRedirect(frontendUrl + "/login?google_error=" + enc("Your account has been disabled by Admin."));
                    return;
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
                // Keep random placeholder password <= 45 bytes (BCrypt strictly rejects >72 bytes in Spring Security 7!)
                created.setPasswordHash(passwordEncoder.encode(generateSafeRandomPassword()));
                created.setRole(User.Role.OPERATOR);
                created.setActive(true);
                created.setGoogleSub(sub);
                created.setEmail(email);
                created.setFullName(fullName.isBlank() ? null : fullName);
                created.setAvatarUrl(picture.isBlank() ? null : picture);
                created.setContactInfo(email);
                created.setChannelName(!prefilledBrand.isBlank() ? prefilledBrand : "");
                created.setDailyVideoLimit(defaultDailyVideos);
                created.setCreditBalance(0L);
                created.setTotalCreditsPurchased(0L);
                created.setTotalCreditsUsed(0L);
                created.setStudioTrainingStatus("NOT_STARTED");
                created.setSubscriptionStatus(isWaitlist ? "WAITLIST" : "INACTIVE");
                created.setSubscriptionPlan("CREDITS");
                created.setOnboardingCompleted(false);

                User referrer = null;
                if (!statePayload.ref().isBlank()) {
                    referrer = userRepository.findByUsernameIgnoreCase(statePayload.ref())
                            .filter(r -> !r.isPendingDeletion() && r.isActive())
                            .orElse(null);
                    if (referrer != null) {
                        created.setReferredByUserId(referrer.getId());
                    }
                }
                String source = buildAcquisitionSource(statePayload.utmSource(), referrer);
                if (!source.isBlank()) {
                    created.setAcquisitionSource(source);
                }

                user = userRepository.save(created);
                log.info("New Google creator registered: username={} email={} waitlist={} source={}",
                        user.getUsername(), email, isWaitlist, source.isBlank() ? "direct" : source);
            }

            String jwt = jwtService.generateToken(user);
            response.sendRedirect(frontendUrl + "/login?google_token=" + enc(jwt));
        } catch (Exception e) {
            log.error("Google OAuth callback error", e);
            response.sendRedirect(frontendUrl + "/login?google_error=" + enc("Google sign-in failed. Please try again."));
        }
    }

    @PostMapping("/onboarding")
    public Map<String, Object> completeOnboarding(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody OnboardingRequest req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        user.setChannelName(req.channelName().trim());

        String cleanPhone = req.mobileNumber().trim();
        if (cleanPhone.replaceAll("[^0-9]", "").length() < 7) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please enter a valid mobile / WhatsApp number");
        }
        user.setMobileNumber(cleanPhone);

        if (req.username() != null && !req.username().isBlank()) {
            String desired = req.username().trim().toLowerCase();
            if (!desired.matches("^[a-z0-9._-]{3,64}$")) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Username must be 3-64 letters, numbers, dots, underscores, or hyphens");
            }
            if (!desired.equalsIgnoreCase(user.getUsername())) {
                if (userRepository.existsByUsernameIgnoreCase(desired)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "Username @" + desired + " is already taken");
                }
                user.setUsername(desired);
            }
        }

        if (req.contentNiche() != null && !req.contentNiche().isBlank()) {
            user.setContentNiche(req.contentNiche().trim());
        }

        // Keep contactInfo rich for Admin & Razorpay prefill
        String email = user.getEmail() != null ? user.getEmail().trim() : "";
        user.setContactInfo(clamp(!email.isEmpty() ? cleanPhone + " • " + email : cleanPhone, 160));
        user.setOnboardingCompleted(true);

        User saved = userRepository.save(user);
        String freshToken = jwtService.generateToken(saved);
        return Map.of(
                "token", freshToken,
                "user", UserDto.from(saved)
        );
    }

    private User findExistingUser(String sub, String email) {
        User bySub = pickPreferredUser(userRepository.findAllByGoogleSubOrderByCreatedAtAsc(sub));
        if (bySub != null) return bySub;

        // Only match by primary User.email if the account does not already have a DIFFERENT Google sub bound.
        // Connected Google Drive (Motion or Flow) and contactInfo MUST NEVER grant login access.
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

    private GoogleProfile fetchGoogleProfile(String accessToken, String idToken) {
        if (!accessToken.isBlank()) {
            GoogleProfile primary = requestUserInfo(googleUserInfoUri, accessToken);
            if (primary != null && !primary.sub().isBlank() && !primary.email().isBlank()) {
                return primary;
            }
            if (DEFAULT_GOOGLE_USERINFO_URI.equals(googleUserInfoUri)) {
                GoogleProfile fallback = requestUserInfo(FALLBACK_GOOGLE_USERINFO_URI, accessToken);
                if (fallback != null && !fallback.sub().isBlank() && !fallback.email().isBlank()) {
                    return fallback;
                }
            }
        }
        if (!idToken.isBlank()) {
            return parseProfileFromIdToken(idToken);
        }
        return null;
    }

    private GoogleProfile requestUserInfo(String uri, String accessToken) {
        try {
            HttpRequest infoReq = HttpRequest.newBuilder()
                    .uri(URI.create(uri))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", "Bearer " + accessToken)
                    .GET()
                    .build();
            HttpResponse<String> infoResp = httpClient.send(infoReq, HttpResponse.BodyHandlers.ofString());
            if (infoResp.statusCode() < 200 || infoResp.statusCode() >= 300) {
                log.warn("Google userinfo {} returned status {}", uri, infoResp.statusCode());
                return null;
            }
            JsonNode info = objectMapper.readTree(infoResp.body());
            String sub = textOf(info, "sub");
            if (sub.isBlank()) sub = textOf(info, "id");
            String email = textOf(info, "email");
            String name = textOf(info, "name");
            String picture = textOf(info, "picture");
            boolean emailVerified = isEmailVerifiedClaim(info);
            return new GoogleProfile(sub, email, name, picture, emailVerified);
        } catch (Exception e) {
            log.warn("Failed fetching Google userinfo from {}: {}", uri, e.getMessage());
            return null;
        }
    }

    private GoogleProfile parseProfileFromIdToken(String idToken) {
        try {
            String[] parts = idToken.split("\\.");
            if (parts.length < 2) return null;
            String payloadJson = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
            JsonNode claims = objectMapper.readTree(payloadJson);
            String sub = textOf(claims, "sub");
            String email = textOf(claims, "email");
            String name = textOf(claims, "name");
            String picture = textOf(claims, "picture");
            boolean emailVerified = isEmailVerifiedClaim(claims);
            return new GoogleProfile(sub, email, name, picture, emailVerified);
        } catch (Exception e) {
            log.warn("Failed decoding Google id_token fallback: {}", e.getMessage());
            return null;
        }
    }

    private boolean isEmailVerifiedClaim(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull()) return true;
        JsonNode val = node.get("email_verified");
        if (val == null || val.isMissingNode() || val.isNull()) {
            val = node.get("verified_email");
        }
        if (val == null || val.isMissingNode() || val.isNull()) return true;
        if (val.isBoolean()) return val.asBoolean(true);
        return !"false".equalsIgnoreCase(val.asString("").trim());
    }

    private String describeTokenExchangeError(String rawBody) {
        try {
            JsonNode json = objectMapper.readTree(rawBody);
            String err = textOf(json, "error");
            if ("invalid_grant".equalsIgnoreCase(err)) {
                return "Google sign-in session expired or code already used. Please tap Continue with Google again.";
            }
            if ("redirect_uri_mismatch".equalsIgnoreCase(err)) {
                return "Google sign-in redirect URI mismatch. Please contact Admin.";
            }
            if (!err.isBlank()) {
                return "Google sign-in failed (" + err + "). Please try again.";
            }
        } catch (Exception ignored) {
        }
        return "Google sign-in failed. Please try again.";
    }

    private String generateSafeRandomPassword() {
        byte[] randomBytes = new byte[32];
        SECURE_RANDOM.nextBytes(randomBytes);
        // "G-" (2 bytes) + 43 Base64URL chars = 45 bytes (256-bit entropy, safely under BCrypt's 72-byte limit)
        return "G-" + Base64.getUrlEncoder().withoutPadding().encodeToString(randomBytes);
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

    private OAuthStatePayload verifyState(String state) {
        String[] parts = state.split("\\.", 2);
        if (parts.length != 2) throw new IllegalArgumentException("Malformed state");
        String expected = sign(parts[0]);
        if (!MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), parts[1].getBytes(StandardCharsets.UTF_8))) {
            throw new IllegalArgumentException("Invalid signature");
        }
        String decoded = new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8);
        String[] fields = decoded.split("\\|", -1);
        if (fields.length < 2) throw new IllegalArgumentException("Missing fields");
        long exp = Long.parseLong(fields[0]);
        if (Instant.now().getEpochSecond() > exp) throw new IllegalArgumentException("Expired");
        String brand = decodeB64Url(fields[1]);
        String ref = fields.length >= 4 ? sanitizeRef(decodeB64Url(fields[3])) : "";
        String utm = fields.length >= 5 ? sanitizeUtm(decodeB64Url(fields[4])) : "";
        return new OAuthStatePayload(brand, ref, utm);
    }

    private String b64Url(String value) {
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString((value == null ? "" : value).getBytes(StandardCharsets.UTF_8));
    }

    private String decodeB64Url(String encoded) {
        if (encoded == null || encoded.isBlank()) return "";
        return new String(Base64.getUrlDecoder().decode(encoded), StandardCharsets.UTF_8);
    }

    private String sanitizeRef(String raw) {
        if (raw == null || raw.isBlank()) return "";
        String trimmed = raw.trim();
        if (trimmed.startsWith("@")) trimmed = trimmed.substring(1);
        String cleaned = trimmed.toLowerCase().replaceAll("[^a-z0-9._-]", "");
        return clamp(cleaned, 64);
    }

    private String sanitizeUtm(String raw) {
        if (raw == null || raw.isBlank()) return "";
        String cleaned = raw.trim().replaceAll("[\\r\\n\\t|]+", " ").replaceAll("\\s+", " ");
        return clamp(cleaned, 80);
    }

    private String buildAcquisitionSource(String utmSource, User referrer) {
        String utm = utmSource == null ? "" : utmSource.trim();
        if (referrer != null && !utm.isBlank()) {
            return clamp(utm + " • ref:@" + referrer.getUsername(), 120);
        }
        if (!utm.isBlank()) {
            return clamp(utm, 120);
        }
        if (referrer != null) {
            return clamp("ref:@" + referrer.getUsername(), 120);
        }
        return "";
    }

    private String sign(String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(stateKeyBytes, "HmacSHA256"));
            return Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(mac.doFinal(data.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to sign state", e);
        }
    }

    private String enc(String s) {
        return URLEncoder.encode(s == null ? "" : s, StandardCharsets.UTF_8);
    }
}
