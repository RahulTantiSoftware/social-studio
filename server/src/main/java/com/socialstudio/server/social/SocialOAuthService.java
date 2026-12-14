package com.socialstudio.server.social;

import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.TokenCryptoService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class SocialOAuthService {

    private static final Logger log = LoggerFactory.getLogger(SocialOAuthService.class);

    public record StatePayload(String userId, SocialAccount.Platform platform, long exp, String studioScope) {}

    public record OAuthCandidate(String id, String name, String subtitle, String accessToken) {}

    public record PendingOAuthSelection(
            String pickId,
            String userId,
            SocialAccount.Platform platform,
            String studioScope,
            List<OAuthCandidate> candidates,
            Instant tokenExpiresAt,
            Instant createdAt
    ) {}

    public record OAuthCallbackOutcome(SocialAccount connectedAccount, String pendingPickId, String studioScope) {}

    private final Map<String, PendingOAuthSelection> pendingSelections = new ConcurrentHashMap<>();

    private final SocialAccountRepository socialAccountRepository;
    private final UserRepository userRepository;
    private final TokenCryptoService cryptoService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    private final String publicBaseUrl;
    private final String frontendUrl;
    private final String googleClientId;
    private final String googleClientSecret;
    private final String metaAppId;
    private final String metaAppSecret;
    private String metaLoginConfigId = "";
    private final String instagramAppId;
    private final String instagramAppSecret;
    private final byte[] stateKeyBytes;

    public SocialOAuthService(
            SocialAccountRepository socialAccountRepository,
            UserRepository userRepository,
            TokenCryptoService cryptoService,
            ObjectMapper objectMapper,
            @Value("${app.oauth.public-base-url:http://localhost:8080}") String publicBaseUrl,
            @Value("${app.oauth.frontend-url:http://localhost:3000}") String frontendUrl,
            @Value("${app.oauth.google.client-id:}") String googleClientId,
            @Value("${app.oauth.google.client-secret:}") String googleClientSecret,
            @Value("${app.oauth.meta.app-id:}") String metaAppId,
            @Value("${app.oauth.meta.app-secret:}") String metaAppSecret,
            @Value("${app.oauth.instagram.app-id:}") String instagramAppId,
            @Value("${app.oauth.instagram.app-secret:}") String instagramAppSecret,
            @Value("${app.jwt.secret}") String stateSecret
    ) {
        this.socialAccountRepository = socialAccountRepository;
        this.userRepository = userRepository;
        this.cryptoService = cryptoService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.publicBaseUrl = publicBaseUrl.replaceAll("/+$", "");
        this.frontendUrl = frontendUrl.replaceAll("/+$", "");
        this.googleClientId = googleClientId == null ? "" : googleClientId.trim();
        this.googleClientSecret = googleClientSecret == null ? "" : googleClientSecret.trim();
        this.metaAppId = metaAppId == null ? "" : metaAppId.trim();
        this.metaAppSecret = metaAppSecret == null ? "" : metaAppSecret.trim();
        this.instagramAppId = instagramAppId == null ? "" : instagramAppId.trim();
        this.instagramAppSecret = instagramAppSecret == null ? "" : instagramAppSecret.trim();
        this.stateKeyBytes = stateSecret.getBytes(StandardCharsets.UTF_8);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public void setMetaLoginConfigId(@Value("${app.oauth.meta.config-id:}") String metaLoginConfigId) {
        this.metaLoginConfigId = metaLoginConfigId == null ? "" : metaLoginConfigId.trim();
    }

    public boolean isDirectInstagramLoginConfigured() {
        return !instagramAppId.isEmpty() && !instagramAppSecret.isEmpty();
    }

    public String getFrontendUrl() {
        return frontendUrl;
    }

    public String getPublicBaseUrl() {
        return publicBaseUrl;
    }

    /**
     * Builds a short-lived HMAC-SHA256 signed HTTPS URL that Meta's Instagram Reels crawler
     * can fetch asynchronously (supports HEAD + Range GET) directly from the user's Google Drive.
     * Returns null when publicBaseUrl is not HTTPS (e.g. localhost dev).
     */
    public String buildSignedMetaMediaUrl(String mediaId, String kind, long ttlSeconds) {
        if (mediaId == null || mediaId.isBlank() || publicBaseUrl == null || !publicBaseUrl.startsWith("https://")) {
            return null;
        }
        String normalizedKind = "thumb".equalsIgnoreCase(kind) ? "thumb" : "video";
        long exp = Instant.now().getEpochSecond() + Math.max(60L, ttlSeconds);
        String sig = sign("meta-media|" + mediaId + "|" + normalizedKind + "|" + exp);
        String suffix = "thumb".equals(normalizedKind) ? "thumb.jpg" : "video.mp4";
        return publicBaseUrl + "/api/media/meta-fetch/" + enc(mediaId) + "/" + exp + "/" + enc(sig) + "/" + suffix;
    }

    public boolean verifyMetaMediaSignature(String mediaId, String kind, long exp, String sig) {
        if (mediaId == null || mediaId.isBlank() || sig == null || sig.isBlank()) {
            return false;
        }
        if (Instant.now().getEpochSecond() > exp) {
            return false;
        }
        String normalizedKind = "thumb".equalsIgnoreCase(kind) ? "thumb" : "video";
        String expected = sign("meta-media|" + mediaId + "|" + normalizedKind + "|" + exp);
        return MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                sig.getBytes(StandardCharsets.UTF_8)
        );
    }

    public String callbackUri(SocialAccount.Platform platform) {
        return publicBaseUrl + "/api/oauth/" + platform.name().toLowerCase() + "/callback";
    }

    public boolean isProviderConfigured(SocialAccount.Platform platform) {
        return switch (platform) {
            case YOUTUBE, GOOGLE_DRIVE -> !googleClientId.isEmpty() && !googleClientSecret.isEmpty();
            case INSTAGRAM -> isDirectInstagramLoginConfigured()
                    || (!metaAppId.isEmpty() && !metaAppSecret.isEmpty());
            case FACEBOOK -> !metaAppId.isEmpty() && !metaAppSecret.isEmpty();
        };
    }

    public String createSignedState(String userId, SocialAccount.Platform platform) {
        return createSignedState(userId, platform, SocialAccount.SCOPE_MOTION);
    }

    public String createSignedState(String userId, SocialAccount.Platform platform, String studioScope) {
        long exp = Instant.now().getEpochSecond() + 600;
        String scope = SocialAccount.normalizeScope(studioScope);
        String payload = userId + "|" + platform.name() + "|" + exp + "|" + UUID.randomUUID() + "|" + scope;
        String b64 = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(payload.getBytes(StandardCharsets.UTF_8));
        return b64 + "." + sign(b64);
    }

    public Optional<StatePayload> verifySignedState(String state) {
        if (state == null || !state.contains(".")) return Optional.empty();
        String[] parts = state.split("\\.", 2);
        String expectedSig = sign(parts[0]);
        if (!MessageDigest.isEqual(
                expectedSig.getBytes(StandardCharsets.UTF_8),
                parts[1].getBytes(StandardCharsets.UTF_8))) {
            return Optional.empty();
        }
        try {
            String decoded = new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8);
            String[] fields = decoded.split("\\|");
            if (fields.length < 3) return Optional.empty();
            long exp = Long.parseLong(fields[2]);
            if (Instant.now().getEpochSecond() > exp) return Optional.empty();
            String scope = fields.length >= 5 ? SocialAccount.normalizeScope(fields[4]) : SocialAccount.SCOPE_MOTION;
            return Optional.of(new StatePayload(fields[0], SocialAccount.Platform.valueOf(fields[1]), exp, scope));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    public String buildAuthorizationUrl(User user, SocialAccount.Platform platform) {
        return buildAuthorizationUrl(user, platform, SocialAccount.SCOPE_MOTION);
    }

    public String buildAuthorizationUrl(User user, SocialAccount.Platform platform, String studioScope) {
        if (!isProviderConfigured(platform)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    (platform == SocialAccount.Platform.YOUTUBE || platform == SocialAccount.Platform.GOOGLE_DRIVE)
                            ? "Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET first"
                            : "Set META_APP_ID and META_APP_SECRET first"
            );
        }
        String state = createSignedState(user.getId(), platform, studioScope);
        String redirect = enc(callbackUri(platform));

        return switch (platform) {
            case YOUTUBE -> "https://accounts.google.com/o/oauth2/v2/auth"
                    + "?client_id=" + enc(googleClientId)
                    + "&redirect_uri=" + redirect
                    + "&response_type=code"
                    + "&scope=" + enc("https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly")
                    + "&access_type=offline"
                    + "&include_granted_scopes=true"
                    + "&prompt=consent"
                    + "&state=" + enc(state);
            case GOOGLE_DRIVE -> "https://accounts.google.com/o/oauth2/v2/auth"
                    + "?client_id=" + enc(googleClientId)
                    + "&redirect_uri=" + redirect
                    + "&response_type=code"
                    + "&scope=" + enc("https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email")
                    + "&access_type=offline"
                    + "&include_granted_scopes=true"
                    + "&prompt=consent"
                    + "&state=" + enc(state);
            case INSTAGRAM -> isDirectInstagramLoginConfigured()
                    ? "https://www.instagram.com/oauth/authorize"
                        + "?enable_fb_login=0"
                        + "&force_authentication=1"
                        + "&client_id=" + enc(instagramAppId)
                        + "&redirect_uri=" + redirect
                        + "&response_type=code"
                        + "&scope=" + enc("instagram_business_basic,instagram_business_content_publish")
                        + "&state=" + enc(state)
                    : buildMetaOAuthUrl(
                        redirect,
                        state,
                        "instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement"
                    );
            case FACEBOOK -> buildMetaOAuthUrl(
                    redirect,
                    state,
                    "pages_show_list,pages_read_engagement,pages_manage_posts"
            );
        };
    }

    private String buildMetaOAuthUrl(String encodedRedirect, String state, String fallbackScope) {
        if (!metaLoginConfigId.isEmpty()) {
            return "https://www.facebook.com/v21.0/dialog/oauth"
                    + "?client_id=" + enc(metaAppId)
                    + "&redirect_uri=" + encodedRedirect
                    + "&response_type=code"
                    + "&override_default_response_type=true"
                    + "&config_id=" + enc(metaLoginConfigId)
                    + "&state=" + enc(state);
        }
        return "https://www.facebook.com/v21.0/dialog/oauth"
                + "?client_id=" + enc(metaAppId)
                + "&redirect_uri=" + encodedRedirect
                + "&response_type=code"
                + "&auth_type=rerequest"
                + "&scope=" + enc(fallbackScope)
                + "&state=" + enc(state);
    }

    @Transactional
    public SocialAccount handleOAuthCallback(SocialAccount.Platform platform, String code, String state) {
        OAuthCallbackOutcome outcome = handleOAuthCallbackWithPicker(platform, code, state);
        return outcome.connectedAccount();
    }

    @Transactional
    public OAuthCallbackOutcome handleOAuthCallbackWithPicker(SocialAccount.Platform platform, String code, String state) {
        StatePayload verified = verifySignedState(state)
                .filter(s -> s.platform() == platform)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid or expired OAuth state"));

        User user = userRepository.findById(verified.userId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        String studioScope = SocialAccount.normalizeScope(verified.studioScope());

        try {
            return switch (platform) {
                case YOUTUBE -> new OAuthCallbackOutcome(exchangeYouTubeCode(user, code, studioScope), null, studioScope);
                case GOOGLE_DRIVE -> new OAuthCallbackOutcome(exchangeGoogleDriveCode(user, code, studioScope), null, studioScope);
                case INSTAGRAM -> isDirectInstagramLoginConfigured()
                        ? new OAuthCallbackOutcome(exchangeDirectInstagramCode(user, code, studioScope), null, studioScope)
                        : exchangeMetaCodeWithPicker(user, platform, code, studioScope);
                case FACEBOOK -> exchangeMetaCodeWithPicker(user, platform, code, studioScope);
            };
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            String safeMsg = e.getMessage() != null
                    ? e.getMessage().replaceAll("(?i)(access_token|client_secret|fb_exchange_token)=[^&\\s]+", "$1=[redacted]")
                    : "OAuth exchange error";
            log.error("OAuth callback failed for {}: {}", platform, safeMsg);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "OAuth exchange failed: " + safeMsg);
        }
    }

    public PendingOAuthSelection getPendingSelection(User user, String pickId) {
        purgeExpiredSelections();
        PendingOAuthSelection sel = pendingSelections.get(pickId);
        if (sel == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Page selection expired. Please tap Sign in again.");
        }
        if (!sel.userId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        return sel;
    }

    @Transactional
    public SocialAccount confirmPendingSelection(User user, String pickId, String candidateId) {
        PendingOAuthSelection sel = getPendingSelection(user, pickId);
        OAuthCandidate chosen = sel.candidates().stream()
                .filter(c -> c.id().equals(candidateId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Selected Page/account not found"));
        User owner = userRepository.findById(sel.userId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        pendingSelections.remove(pickId);
        return saveEncryptedAccount(
                owner,
                sel.platform(),
                chosen.id(),
                chosen.name(),
                chosen.accessToken(),
                null,
                sel.tokenExpiresAt(),
                sel.studioScope()
        );
    }

    private void purgeExpiredSelections() {
        Instant cutoff = Instant.now().minusSeconds(600);
        pendingSelections.entrySet().removeIf(e -> e.getValue().createdAt().isBefore(cutoff));
    }

    @Transactional
    public SocialAccount saveEncryptedAccount(
            User user,
            SocialAccount.Platform platform,
            String platformAccountId,
            String accountName,
            String accessToken,
            String refreshToken,
            Instant expiresAt
    ) {
        return saveEncryptedAccount(
                user, platform, platformAccountId, accountName, accessToken, refreshToken, expiresAt, SocialAccount.SCOPE_MOTION
        );
    }

    @Transactional
    public SocialAccount saveEncryptedAccount(
            User user,
            SocialAccount.Platform platform,
            String platformAccountId,
            String accountName,
            String accessToken,
            String refreshToken,
            Instant expiresAt,
            String studioScope
    ) {
        String normalizedScope = SocialAccount.normalizeScope(studioScope);
        SocialAccount account = socialAccountRepository.findByUserId(user.getId()).stream()
                .filter(a -> a.getPlatform() == platform
                        && Objects.equals(a.getPlatformAccountId(), platformAccountId)
                        && normalizedScope.equals(a.getStudioScope()))
                .findFirst()
                .orElseGet(SocialAccount::new);

        account.setUser(user);
        account.setPlatform(platform);
        account.setPlatformAccountId(platformAccountId);
        account.setAccountName(accountName);
        account.setStudioScope(normalizedScope);
        account.setAccessTokenEnc(cryptoService.encrypt(accessToken));
        if (refreshToken != null && !refreshToken.isBlank()) {
            account.setRefreshTokenEnc(cryptoService.encrypt(refreshToken));
        }
        account.setTokenExpiresAt(expiresAt);
        account.setStatus(SocialAccount.Status.CONNECTED);
        return socialAccountRepository.save(account);
    }

    /**
     * Returns a decrypted, valid access token (auto-refreshing YouTube tokens if near expiry).
     */
    @Transactional
    public String getValidAccessToken(SocialAccount account) {
        String current = cryptoService.decrypt(account.getAccessTokenEnc());
        if ((account.getPlatform() == SocialAccount.Platform.YOUTUBE
                || account.getPlatform() == SocialAccount.Platform.GOOGLE_DRIVE)
                && account.getTokenExpiresAt() != null
                && account.getTokenExpiresAt().isBefore(Instant.now().plusSeconds(120))
                && account.getRefreshTokenEnc() != null) {
            String refreshToken = cryptoService.decrypt(account.getRefreshTokenEnc());
            try {
                String body = "client_id=" + enc(googleClientId)
                        + "&client_secret=" + enc(googleClientSecret)
                        + "&refresh_token=" + enc(refreshToken)
                        + "&grant_type=refresh_token";
                JsonNode res = postForm("https://oauth2.googleapis.com/token", body);
                String newAccess = res.path("access_token").asString("");
                long expiresIn = res.path("expires_in").asLong(3600);
                if (!newAccess.isBlank()) {
                    account.setAccessTokenEnc(cryptoService.encrypt(newAccess));
                    account.setTokenExpiresAt(Instant.now().plusSeconds(expiresIn));
                    account.setStatus(SocialAccount.Status.CONNECTED);
                    socialAccountRepository.save(account);
                    return newAccess;
                }
            } catch (Exception e) {
                log.warn("Failed to refresh YouTube token for {}: {}", account.getId(), e.getMessage());
                account.setStatus(SocialAccount.Status.EXPIRED);
                socialAccountRepository.save(account);
            }
        }
        return current;
    }

    private SocialAccount exchangeYouTubeCode(User user, String code, String studioScope) throws Exception {
        String body = "code=" + enc(code)
                + "&client_id=" + enc(googleClientId)
                + "&client_secret=" + enc(googleClientSecret)
                + "&redirect_uri=" + enc(callbackUri(SocialAccount.Platform.YOUTUBE))
                + "&grant_type=authorization_code";

        JsonNode tokenJson = postForm("https://oauth2.googleapis.com/token", body);
        String accessToken = tokenJson.path("access_token").asString("");
        String refreshToken = tokenJson.path("refresh_token").asString("");
        long expiresIn = tokenJson.path("expires_in").asLong(3600);
        if (accessToken.isBlank()) {
            throw new IllegalStateException("Google did not return an access_token");
        }

        // Fetch YouTube channel ID & title
        JsonNode chJson = getJson("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", accessToken);
        String channelId = "yt-default";
        String channelTitle = "YouTube Channel";
        if (chJson.path("items").isArray() && !chJson.path("items").isEmpty()) {
            JsonNode first = chJson.path("items").get(0);
            channelId = first.path("id").asString(channelId);
            channelTitle = first.path("snippet").path("title").asString(channelTitle);
        }

        return saveEncryptedAccount(
                user, SocialAccount.Platform.YOUTUBE, channelId, channelTitle,
                accessToken, refreshToken, Instant.now().plusSeconds(expiresIn), studioScope
        );
    }

    private SocialAccount exchangeGoogleDriveCode(User user, String code, String studioScope) throws Exception {
        String body = "code=" + enc(code)
                + "&client_id=" + enc(googleClientId)
                + "&client_secret=" + enc(googleClientSecret)
                + "&redirect_uri=" + enc(callbackUri(SocialAccount.Platform.GOOGLE_DRIVE))
                + "&grant_type=authorization_code";

        JsonNode tokenJson = postForm("https://oauth2.googleapis.com/token", body);
        String accessToken = tokenJson.path("access_token").asString("");
        String refreshToken = tokenJson.path("refresh_token").asString("");
        long expiresIn = tokenJson.path("expires_in").asLong(3600);
        if (accessToken.isBlank()) {
            throw new IllegalStateException("Google did not return an access_token for Drive");
        }

        JsonNode userInfo = getJson("https://www.googleapis.com/oauth2/v2/userinfo", accessToken);
        String driveAccountId = userInfo.path("id").asString("gdrive-" + user.getId());
        String email = userInfo.path("email").asString("Google Drive");

        return saveEncryptedAccount(
                user, SocialAccount.Platform.GOOGLE_DRIVE, driveAccountId, email,
                accessToken, refreshToken, Instant.now().plusSeconds(expiresIn), studioScope
        );
    }

    private SocialAccount exchangeDirectInstagramCode(User user, String code, String studioScope) throws Exception {
        // Strip trailing #_ if Instagram appended fragment artifact
        String cleanCode = code.replaceAll("#_$", "");
        String body = "client_id=" + enc(instagramAppId)
                + "&client_secret=" + enc(instagramAppSecret)
                + "&grant_type=authorization_code"
                + "&redirect_uri=" + enc(callbackUri(SocialAccount.Platform.INSTAGRAM))
                + "&code=" + enc(cleanCode);

        JsonNode shortRes = postForm("https://api.instagram.com/oauth/access_token", body);
        String shortToken = shortRes.path("access_token").asString("");
        if (shortToken.isBlank()) {
            throw new IllegalStateException("Instagram did not return an access_token");
        }

        // Upgrade to 60-day long-lived Instagram token
        String longUrl = "https://graph.instagram.com/access_token"
                + "?grant_type=ig_exchange_token"
                + "&client_secret=" + enc(instagramAppSecret)
                + "&access_token=" + enc(shortToken);
        JsonNode longRes = getJson(longUrl, null);
        String longToken = longRes.path("access_token").asString(shortToken);
        long expiresIn = longRes.path("expires_in").asLong(5184000L);

        // Fetch Instagram Business/Creator profile id & username
        String meUrl = "https://graph.instagram.com/v21.0/me?fields="
                + enc("user_id,username") + "&access_token=" + enc(longToken);
        JsonNode me = getJson(meUrl, null);
        String igUserId = me.path("user_id").asString(shortRes.path("user_id").asString(""));
        String igUsername = me.path("username").asString("Instagram Account");
        if (igUserId.isBlank()) {
            throw new IllegalStateException("Instagram profile missing user_id");
        }

        return saveEncryptedAccount(
                user, SocialAccount.Platform.INSTAGRAM, igUserId, "@" + igUsername,
                longToken, null, Instant.now().plusSeconds(expiresIn), studioScope
        );
    }

    private OAuthCallbackOutcome exchangeMetaCodeWithPicker(User user, SocialAccount.Platform platform, String code, String studioScope) throws Exception {
        String tokenUrl = "https://graph.facebook.com/v21.0/oauth/access_token"
                + "?client_id=" + enc(metaAppId)
                + "&redirect_uri=" + enc(callbackUri(platform))
                + "&client_secret=" + enc(metaAppSecret)
                + "&code=" + enc(code);
        JsonNode shortRes = getJson(tokenUrl, null);
        String shortToken = shortRes.path("access_token").asString("");
        if (shortToken.isBlank()) {
            throw new IllegalStateException("Meta did not return an access_token");
        }

        // Exchange for 60-day long-lived user token
        String longUrl = "https://graph.facebook.com/v21.0/oauth/access_token"
                + "?grant_type=fb_exchange_token"
                + "&client_id=" + enc(metaAppId)
                + "&client_secret=" + enc(metaAppSecret)
                + "&fb_exchange_token=" + enc(shortToken);
        JsonNode longRes = getJson(longUrl, null);
        String userToken = longRes.path("access_token").asString(shortToken);
        long expiresIn = longRes.path("expires_in").asLong(5184000L);
        Instant expiresAt = Instant.now().plusSeconds(expiresIn);

        // Fetch managed Facebook Pages + linked Instagram Business Account
        String pageFields = "id,name,category,access_token,instagram_business_account{id,username}";
        JsonNode pagesRes = getJson(
                "https://graph.facebook.com/v21.0/me/accounts?fields=" + enc(pageFields) + "&limit=100&access_token=" + enc(userToken),
                null
        );
        if (pagesRes.has("error")) {
            String errMsg = pagesRes.path("error").path("message").asString("Facebook Graph API error");
            log.warn("Meta /me/accounts error: {}", errMsg);
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Facebook error: " + errMsg);
        }

        Map<String, JsonNode> uniquePages = new LinkedHashMap<>();
        if (pagesRes.path("data").isArray()) {
            for (JsonNode p : pagesRes.path("data")) {
                String pid = p.path("id").asString("");
                if (!pid.isBlank()) uniquePages.putIfAbsent(pid, p);
            }
        }

        // Also include Meta Business Portfolio owned/client pages so user can pick ANY Page they manage
        try {
            String bizFields = "id,name,owned_pages{" + pageFields + "},client_pages{" + pageFields + "}";
            JsonNode bizRes = getJson(
                    "https://graph.facebook.com/v21.0/me/businesses?fields=" + enc(bizFields) + "&access_token=" + enc(userToken),
                    null
            );
            if (bizRes.path("data").isArray()) {
                for (JsonNode biz : bizRes.path("data")) {
                    if (biz.path("owned_pages").path("data").isArray()) {
                        for (JsonNode p : biz.path("owned_pages").path("data")) {
                            String pid = p.path("id").asString("");
                            if (!pid.isBlank()) uniquePages.putIfAbsent(pid, p);
                        }
                    }
                    if (biz.path("client_pages").path("data").isArray()) {
                        for (JsonNode p : biz.path("client_pages").path("data")) {
                            String pid = p.path("id").asString("");
                            if (!pid.isBlank()) uniquePages.putIfAbsent(pid, p);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // Optional fallback when business_management isn't granted
        }

        List<JsonNode> pages = new ArrayList<>(uniquePages.values());
        if (pages.isEmpty()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "No Facebook Pages returned. During Facebook Login, tap 'Opt in to all current and future Pages' (or select your Page) and make sure your account has Full Control of the Page."
            );
        }

        if (platform == SocialAccount.Platform.INSTAGRAM) {
            List<OAuthCandidate> igCandidates = new ArrayList<>();
            for (JsonNode page : pages) {
                JsonNode ig = page.path("instagram_business_account");
                String igId = ig.path("id").asString("");
                if (!igId.isBlank()) {
                    String pageId = page.path("id").asString("");
                    String pageName = page.path("name").asString("Facebook Page");
                    String pageToken = page.path("access_token").asString("");
                    if (pageToken.isBlank() && !pageId.isBlank()) {
                        pageToken = resolvePageAccessToken(pageId, userToken);
                    }
                    if (pageToken.isBlank()) pageToken = userToken;
                    String igName = "@" + ig.path("username").asString(pageName + " (IG)").replaceFirst("^@", "");
                    igCandidates.add(new OAuthCandidate(igId, igName, "Linked to " + pageName, pageToken));
                }
            }
            if (igCandidates.isEmpty()) {
                String firstPageName = pages.get(0).path("name").asString("your Facebook Page");
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "No Instagram Business/Creator account linked to \"" + firstPageName + "\" (found " + pages.size() + " Page(s)). Link your Instagram Professional account to the Page in Meta Business Suite.");
            }
            if (igCandidates.size() == 1) {
                OAuthCandidate c = igCandidates.get(0);
                SocialAccount saved = saveEncryptedAccount(
                        user, SocialAccount.Platform.INSTAGRAM, c.id(), c.name(),
                        c.accessToken(), null, expiresAt, studioScope
                );
                return new OAuthCallbackOutcome(saved, null, studioScope);
            }
            purgeExpiredSelections();
            String pickId = UUID.randomUUID().toString();
            pendingSelections.put(pickId, new PendingOAuthSelection(
                    pickId, user.getId(), SocialAccount.Platform.INSTAGRAM, studioScope, igCandidates, expiresAt, Instant.now()
            ));
            return new OAuthCallbackOutcome(null, pickId, studioScope);
        }

        // FACEBOOK: If multiple Pages exist, let the user choose their exact Page on mobile!
        List<OAuthCandidate> fbCandidates = new ArrayList<>();
        for (JsonNode page : pages) {
            String pageId = page.path("id").asString("");
            String pageName = page.path("name").asString("Facebook Page");
            String category = page.path("category").asString("Facebook Page");
            String pageToken = page.path("access_token").asString("");
            if (pageToken.isBlank() && !pageId.isBlank()) {
                pageToken = resolvePageAccessToken(pageId, userToken);
            }
            if (pageToken.isBlank()) pageToken = userToken;
            fbCandidates.add(new OAuthCandidate(pageId, pageName, category, pageToken));
        }

        if (fbCandidates.size() == 1) {
            OAuthCandidate c = fbCandidates.get(0);
            SocialAccount saved = saveEncryptedAccount(
                    user, SocialAccount.Platform.FACEBOOK, c.id(), c.name(),
                    c.accessToken(), null, expiresAt, studioScope
            );
            return new OAuthCallbackOutcome(saved, null, studioScope);
        }

        purgeExpiredSelections();
        String pickId = UUID.randomUUID().toString();
        pendingSelections.put(pickId, new PendingOAuthSelection(
                pickId, user.getId(), SocialAccount.Platform.FACEBOOK, studioScope, fbCandidates, expiresAt, Instant.now()
        ));
        return new OAuthCallbackOutcome(null, pickId, studioScope);
    }

    /**
     * Exchanges a Meta User Access Token for a dedicated Page Access Token when possible
     * (safe no-op fallback to the input token if it is already a Page Access Token).
     */
    public String resolvePageAccessToken(String pageId, String candidateToken) {
        if (pageId == null || pageId.isBlank() || candidateToken == null || candidateToken.isBlank()) {
            return candidateToken != null ? candidateToken : "";
        }
        try {
            JsonNode res = getJson(
                    "https://graph.facebook.com/v21.0/" + enc(pageId)
                            + "?fields=access_token&access_token=" + enc(candidateToken),
                    null
            );
            String resolved = res.path("access_token").asString("");
            if (!resolved.isBlank()) {
                return resolved;
            }
        } catch (Exception ignored) {
            // Keep candidateToken as-is
        }
        return candidateToken;
    }

    /**
     * Fetches live Facebook Page engagement metrics (`pages_read_engagement`) or
     * Instagram Professional profile metrics (`instagram_basic`) for a connected account.
     */
    public Map<String, Object> fetchMetaAccountSummary(SocialAccount account) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("accountId", account.getId());
        out.put("platform", account.getPlatform().name());
        out.put("accountName", account.getAccountName());
        out.put("fetchedAt", Instant.now().toString());
        try {
            String token = getValidAccessToken(account);
            if (account.getPlatform() == SocialAccount.Platform.FACEBOOK) {
                String pageId = account.getPlatformAccountId();
                String pageToken = resolvePageAccessToken(pageId, token);

                // Step 1: Core Page profile & engagement metrics (pure pages_read_engagement)
                JsonNode res = getJson(
                        "https://graph.facebook.com/v21.0/" + enc(pageId)
                                + "?fields=" + enc("id,name,category,fan_count,followers_count,link")
                                + "&access_token=" + enc(pageToken),
                        null
                );
                if (res.has("error")) {
                    out.put("warning", res.path("error").path("message").asString("Could not load Facebook Page engagement"));
                    return out;
                }
                out.put("name", res.path("name").asString(account.getAccountName()));
                out.put("category", res.path("category").asString(""));
                long fanCount = res.path("fan_count").asLong(-1);
                long followersCount = res.path("followers_count").asLong(fanCount);
                if (followersCount >= 0) out.put("followersCount", followersCount);
                if (fanCount >= 0) out.put("fanCount", fanCount);

                // Step 2: Best-effort recent published posts / videos engagement (without requiring pages_read_user_content)
                List<Map<String, Object>> recentPosts = new ArrayList<>();
                long totalLikes = 0;
                long totalComments = 0;
                try {
                    JsonNode postsRes = getJson(
                            "https://graph.facebook.com/v21.0/" + enc(pageId) + "/published_posts"
                                    + "?fields=" + enc("id,message,created_time,permalink_url,reactions.summary(total_count)")
                                    + "&limit=5&access_token=" + enc(pageToken),
                            null
                    );
                    JsonNode postsData = postsRes.has("error") ? null : postsRes.path("data");
                    if (postsData != null && postsData.isArray() && !postsData.isEmpty()) {
                        for (JsonNode p : postsData) {
                            long likes = p.path("reactions").path("summary").path("total_count").asLong(0);
                            totalLikes += likes;
                            Map<String, Object> item = new LinkedHashMap<>();
                            item.put("id", p.path("id").asString(""));
                            String msg = p.path("message").asString("").trim();
                            item.put("message", msg.length() > 90 ? msg.substring(0, 87) + "..." : msg);
                            item.put("createdTime", p.path("created_time").asString(""));
                            item.put("permalinkUrl", p.path("permalink_url").asString(""));
                            item.put("likesCount", likes);
                            item.put("commentsCount", 0L);
                            recentPosts.add(item);
                        }
                    } else {
                        JsonNode videosRes = getJson(
                                "https://graph.facebook.com/v21.0/" + enc(pageId) + "/videos"
                                        + "?fields=" + enc("id,title,description,created_time,permalink_url")
                                        + "&limit=5&access_token=" + enc(pageToken),
                                null
                        );
                        JsonNode videosData = videosRes.has("error") ? null : videosRes.path("data");
                        if (videosData != null && videosData.isArray()) {
                            for (JsonNode v : videosData) {
                                Map<String, Object> item = new LinkedHashMap<>();
                                item.put("id", v.path("id").asString(""));
                                String msg = v.path("title").asString(v.path("description").asString("")).trim();
                                item.put("message", msg.length() > 90 ? msg.substring(0, 87) + "..." : msg);
                                item.put("createdTime", v.path("created_time").asString(""));
                                String perm = v.path("permalink_url").asString("");
                                if (perm.startsWith("/")) perm = "https://www.facebook.com" + perm;
                                item.put("permalinkUrl", perm);
                                item.put("likesCount", 0L);
                                item.put("commentsCount", 0L);
                                recentPosts.add(item);
                            }
                        }
                    }
                } catch (Exception ignored) {
                    // Keep core Page metrics even if recent posts edge is empty/unavailable
                }
                out.put("recentPostsCount", recentPosts.size());
                out.put("totalLikes", totalLikes);
                out.put("totalComments", totalComments);
                out.put("recentPosts", recentPosts);
                return out;
            }

            if (account.getPlatform() == SocialAccount.Platform.INSTAGRAM) {
                boolean isDirectIg = token != null && token.startsWith("IG");
                String url = isDirectIg
                        ? "https://graph.instagram.com/v21.0/me?fields="
                            + enc("id,username,name,followers_count,media_count")
                            + "&access_token=" + enc(token)
                        : "https://graph.facebook.com/v21.0/" + enc(account.getPlatformAccountId())
                            + "?fields=" + enc("id,username,name,followers_count,media_count")
                            + "&access_token=" + enc(token);
                JsonNode res = getJson(url, null);
                if (res.has("error")) {
                    out.put("warning", res.path("error").path("message").asString("Could not load Instagram profile"));
                    return out;
                }
                String username = res.path("username").asString("");
                if (!username.isBlank()) out.put("username", "@" + username.replaceFirst("^@", ""));
                String igName = res.path("name").asString("");
                if (!igName.isBlank()) out.put("name", igName);
                long followers = res.path("followers_count").asLong(-1);
                long mediaCount = res.path("media_count").asLong(-1);
                if (followers >= 0) out.put("followersCount", followers);
                if (mediaCount >= 0) out.put("mediaCount", mediaCount);
                return out;
            }
            out.put("warning", "Meta summary is only available for Facebook and Instagram accounts");
            return out;
        } catch (Exception e) {
            log.warn("Meta summary fetch failed for account {} ({}): {}", account.getId(), account.getPlatform(), e.getMessage());
            out.put("warning", "Live insights temporarily unavailable");
            return out;
        }
    }

    private JsonNode postForm(String url, String formBody) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(formBody))
                .build();
        HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
        return objectMapper.readTree(res.body());
    }

    private JsonNode getJson(String url, String bearerToken) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create(url)).GET();
        if (bearerToken != null) {
            builder.header("Authorization", "Bearer " + bearerToken);
        }
        HttpResponse<String> res = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        return objectMapper.readTree(res.body());
    }

    private String sign(String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(stateKeyBytes, "HmacSHA256"));
            return Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(mac.doFinal(data.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to sign OAuth state", e);
        }
    }

    private String enc(String v) {
        return URLEncoder.encode(v, StandardCharsets.UTF_8);
    }
}
