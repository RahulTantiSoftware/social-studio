package com.socialstudio.server;

import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.JwtService;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@ActiveProfiles("test")
class GoogleAuthIntegrationTest {

    private static HttpServer mockGoogleServer;
    private static final AtomicInteger tokenStatus = new AtomicInteger(200);
    private static final AtomicReference<String> tokenResponseBody = new AtomicReference<>("{}");
    private static final AtomicInteger userInfoStatus = new AtomicInteger(200);
    private static final AtomicReference<String> userInfoResponseBody = new AtomicReference<>("{}");

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private SocialAccountRepository socialAccountRepository;

    @Autowired
    private JwtService jwtService;

    private MockMvc mockMvc;

    @BeforeAll
    static void startMockGoogleServer() throws Exception {
        mockGoogleServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mockGoogleServer.createContext("/token", exchange -> {
            byte[] bytes = tokenResponseBody.get().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(tokenStatus.get(), bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        mockGoogleServer.createContext("/userinfo", exchange -> {
            byte[] bytes = userInfoResponseBody.get().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(userInfoStatus.get(), bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        mockGoogleServer.start();
    }

    @AfterAll
    static void stopMockGoogleServer() {
        if (mockGoogleServer != null) {
            mockGoogleServer.stop(0);
        }
    }

    @DynamicPropertySource
    static void registerGoogleProps(DynamicPropertyRegistry registry) {
        int port = mockGoogleServer.getAddress().getPort();
        registry.add("app.oauth.google.client-id", () -> "test-google-client-id");
        registry.add("app.oauth.google.client-secret", () -> "test-google-client-secret");
        registry.add("app.oauth.google.token-uri", () -> "http://127.0.0.1:" + port + "/token");
        registry.add("app.oauth.google.userinfo-uri", () -> "http://127.0.0.1:" + port + "/userinfo");
        registry.add("app.oauth.public-base-url", () -> "http://localhost:8080");
        registry.add("app.oauth.frontend-url", () -> "http://localhost:3000");
    }

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
        tokenStatus.set(200);
        userInfoStatus.set(200);
    }

    @Test
    void newUserGoogleRegistrationAndOnboardingSucceedsWithoutBcryptError() throws Exception {
        tokenResponseBody.set("{\"access_token\":\"ya29.test-access-token\",\"token_type\":\"Bearer\"}");
        userInfoResponseBody.set("{\"sub\":\"google-sub-brand-new-101\",\"email\":\"NewCreator101@gmail.com\",\"name\":\"Sandeep Kumar\",\"picture\":\"https://lh3.googleusercontent.com/a/avatar101\"}");

        String state = startGoogleFlowAndExtractState();

        MvcResult callback = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-sample-auth-code")
                        .param("state", state))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String location = callback.getResponse().getHeader("Location");
        assertThat(location).isNotNull();
        assertThat(location).startsWith("http://localhost:3000/login?google_token=");
        assertThat(location).doesNotContain("google_error");

        String jwt = parseQueryParams(location).get("google_token");
        assertThat(jwt).isNotBlank();

        // Newly registered Google user should authenticate cleanly and require 1-time onboarding
        mockMvc.perform(get("/api/auth/me")
                        .header("Authorization", "Bearer " + jwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("newcreator101@gmail.com"))
                .andExpect(jsonPath("$.fullName").value("Sandeep Kumar"))
                .andExpect(jsonPath("$.onboardingCompleted").value(false))
                .andExpect(jsonPath("$.subscriptionStatus").value("INACTIVE"));

        // Complete mandatory 1-time onboarding
        mockMvc.perform(post("/api/auth/onboarding")
                        .header("Authorization", "Bearer " + jwt)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channelName\":\"Brainora\",\"mobileNumber\":\"+91 9876543210\",\"username\":\"brainora_creator\",\"contentNiche\":\"Education & Exams\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.username").value("brainora_creator"))
                .andExpect(jsonPath("$.user.channelName").value("Brainora"))
                .andExpect(jsonPath("$.user.onboardingCompleted").value(true));
    }

    @Test
    void googleCallbackFallsBackToIdTokenWhenUserInfoEndpointFails() throws Exception {
        String idPayload = Base64.getUrlEncoder().withoutPadding().encodeToString(
                "{\"sub\":\"google-sub-idtoken-202\",\"email\":\"idtoken202@gmail.com\",\"name\":\"IdToken User\"}"
                        .getBytes(StandardCharsets.UTF_8)
        );
        String fakeIdToken = "eyJhbGciOiJSUzI1NiJ9." + idPayload + ".signature";
        tokenResponseBody.set("{\"access_token\":\"ya29.test\",\"id_token\":\"" + fakeIdToken + "\"}");
        userInfoStatus.set(500);
        userInfoResponseBody.set("{\"error\":\"backend_error\"}");

        String state = startGoogleFlowAndExtractState();
        MvcResult callback = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-idtoken-code")
                        .param("state", state))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String location = callback.getResponse().getHeader("Location");
        assertThat(location).startsWith("http://localhost:3000/login?google_token=");
        String jwt = parseQueryParams(location).get("google_token");

        mockMvc.perform(get("/api/auth/me")
                        .header("Authorization", "Bearer " + jwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("idtoken202@gmail.com"));
    }

    @Test
    void connectedDriveEmailsAndContactInfoNeverGrantLoginAccess() throws Exception {
        // 1. Existing user with BOTH Motion Drive & Flow Drive connected to different Gmails + contactInfo email
        //    MUST NOT allow those storage/contact Gmails to log into the user's account!
        User existing = new User();
        existing.setUsername("brainora_secure_creator");
        existing.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        existing.setRole(User.Role.OPERATOR);
        existing.setChannelName("Brainora Secure");
        existing.setContactInfo("9999999999 • contactonly303@gmail.com");
        existing.setActive(true);
        existing = userRepository.save(existing);

        SocialAccount motionDrive = new SocialAccount();
        motionDrive.setUser(existing);
        motionDrive.setPlatform(SocialAccount.Platform.GOOGLE_DRIVE);
        motionDrive.setStudioScope(SocialAccount.SCOPE_MOTION);
        motionDrive.setPlatformAccountId("drive-motion-303");
        motionDrive.setAccountName("motiondrive303@gmail.com");
        motionDrive.setAccessTokenEnc("enc-token-m");
        socialAccountRepository.save(motionDrive);

        SocialAccount flowDrive = new SocialAccount();
        flowDrive.setUser(existing);
        flowDrive.setPlatform(SocialAccount.Platform.GOOGLE_DRIVE);
        flowDrive.setStudioScope(SocialAccount.SCOPE_FLOW);
        flowDrive.setPlatformAccountId("drive-flow-303");
        flowDrive.setAccountName("flowdrive303@gmail.com");
        flowDrive.setAccessTokenEnc("enc-token-f");
        socialAccountRepository.save(flowDrive);

        tokenResponseBody.set("{\"access_token\":\"ya29.test\"}");

        // Attempt login with Flow Drive Gmail -> MUST create an isolated separate user, NEVER enter brainora_secure_creator!
        userInfoResponseBody.set("{\"sub\":\"google-sub-flow-303\",\"email\":\"flowdrive303@gmail.com\",\"email_verified\":true,\"name\":\"Flow Drive Only\"}");
        MvcResult cbFlow = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-flow-drive-code")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String jwtFlow = parseQueryParams(cbFlow.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + jwtFlow))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("flowdrive303"))
                .andExpect(jsonPath("$.id").value(org.hamcrest.Matchers.not(existing.getId())));

        // Attempt login with Motion Drive Gmail -> MUST NOT enter brainora_secure_creator!
        userInfoResponseBody.set("{\"sub\":\"google-sub-motion-303\",\"email\":\"motiondrive303@gmail.com\",\"email_verified\":true,\"name\":\"Motion Drive Only\"}");
        MvcResult cbMotion = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-motion-drive-code")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String jwtMotion = parseQueryParams(cbMotion.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + jwtMotion))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("motiondrive303"))
                .andExpect(jsonPath("$.id").value(org.hamcrest.Matchers.not(existing.getId())));

        // Attempt login with contactInfo Gmail -> MUST NOT enter brainora_secure_creator!
        userInfoResponseBody.set("{\"sub\":\"google-sub-contact-303\",\"email\":\"contactonly303@gmail.com\",\"email_verified\":true,\"name\":\"Contact Only\"}");
        MvcResult cbContact = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-contact-code")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String jwtContact = parseQueryParams(cbContact.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + jwtContact))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(org.hamcrest.Matchers.not(existing.getId())));

        // Verify brainora_secure_creator's googleSub and email remain untouched (null)!
        User untouched = userRepository.findById(existing.getId()).orElseThrow();
        assertThat(untouched.getGoogleSub()).isNull();
        assertThat(untouched.getEmail()).isNull();

        // 2. Soft-deleted user should receive clear 4-hour recovery message
        User softDeleted = new User();
        softDeleted.setUsername("soft_deleted_404");
        softDeleted.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        softDeleted.setRole(User.Role.OPERATOR);
        softDeleted.setEmail("softdeleted404@gmail.com");
        softDeleted.setActive(false);
        softDeleted.setDeletedAt(Instant.now());
        softDeleted.setPurgeAt(Instant.now().plus(4, ChronoUnit.HOURS));
        userRepository.save(softDeleted);

        userInfoResponseBody.set("{\"sub\":\"google-sub-del-404\",\"email\":\"softdeleted404@gmail.com\",\"email_verified\":true,\"name\":\"Deleted User\"}");
        MvcResult cbDel = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-del-code")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String err = parseQueryParams(cbDel.getResponse().getHeader("Location")).get("google_error");
        assertThat(err).contains("scheduled for deletion");
    }

    @Test
    void adminEmailChangeUnlinksOldGoogleSubRevokesJwtAndBlocksSubHijack() throws Exception {
        User admin = new User();
        admin.setUsername("sec_admin_901");
        admin.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        admin.setRole(User.Role.ADMIN);
        admin.setChannelName("Admin HQ");
        admin.setActive(true);
        admin = userRepository.save(admin);
        String adminJwt = jwtService.generateToken(admin);

        User creator = new User();
        creator.setUsername("bound_creator_901");
        creator.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        creator.setRole(User.Role.OPERATOR);
        creator.setChannelName("Bound Creator");
        creator.setEmail("owner901@gmail.com");
        creator.setActive(true);
        creator = userRepository.save(creator);

        tokenResponseBody.set("{\"access_token\":\"ya29.test\"}");

        // 1. Legitimate primary email binds googleSub cleanly
        userInfoResponseBody.set("{\"sub\":\"sub-owner-901\",\"email\":\"owner901@gmail.com\",\"email_verified\":true,\"name\":\"Owner 901\"}");
        MvcResult cb1 = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-owner-1")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String oldCreatorJwt = parseQueryParams(cb1.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + oldCreatorJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("bound_creator_901"));

        // 2. Different Google sub presenting the same already-bound email MUST be rejected!
        userInfoResponseBody.set("{\"sub\":\"sub-attacker-901\",\"email\":\"owner901@gmail.com\",\"email_verified\":true,\"name\":\"Attacker\"}");
        MvcResult cbHijack = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-hijack-1")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String hijackErr = parseQueryParams(cbHijack.getResponse().getHeader("Location")).get("google_error");
        assertThat(hijackErr).contains("already linked to a different Google account");

        // 3. Unverified Google email MUST be rejected!
        userInfoResponseBody.set("{\"sub\":\"sub-unverified-901\",\"email\":\"unverified901@gmail.com\",\"email_verified\":false,\"name\":\"Unverified\"}");
        MvcResult cbUnv = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-unv-1")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String unvErr = parseQueryParams(cbUnv.getResponse().getHeader("Location")).get("google_error");
        assertThat(unvErr).contains("must be verified");

        // 4. Admin updates creator's login email -> old googleSub MUST be cleared & old JWT immediately revoked (401)!
        mockMvc.perform(patch("/api/admin/users/" + creator.getId())
                        .header("Authorization", "Bearer " + adminJwt)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"newowner901@gmail.com\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("newowner901@gmail.com"));

        User afterAdminChange = userRepository.findById(creator.getId()).orElseThrow();
        assertThat(afterAdminChange.getGoogleSub()).isNull();

        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + oldCreatorJwt))
                .andExpect(status().isUnauthorized());

        // Old Google account can NO LONGER enter bound_creator_901!
        userInfoResponseBody.set("{\"sub\":\"sub-owner-901\",\"email\":\"owner901@gmail.com\",\"email_verified\":true,\"name\":\"Old Owner\"}");
        MvcResult cbOldRetry = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-old-retry")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String retryJwt = parseQueryParams(cbOldRetry.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + retryJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(org.hamcrest.Matchers.not(creator.getId())));

        // New Admin-assigned email cleanly logs into bound_creator_901!
        userInfoResponseBody.set("{\"sub\":\"sub-newowner-901\",\"email\":\"newowner901@gmail.com\",\"email_verified\":true,\"name\":\"New Owner\"}");
        MvcResult cbNew = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-new-owner")
                        .param("state", startGoogleFlowAndExtractState()))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        String newJwt = parseQueryParams(cbNew.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + newJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(creator.getId()));
    }

    @Test
    void tokenExchangeInvalidGrantReturnsActionableMessage() throws Exception {
        tokenStatus.set(400);
        tokenResponseBody.set("{\"error\":\"invalid_grant\",\"error_description\":\"Bad Request\"}");

        String state = startGoogleFlowAndExtractState();
        MvcResult cb = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "expired-code")
                        .param("state", state))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String err = parseQueryParams(cb.getResponse().getHeader("Location")).get("google_error");
        assertThat(err).contains("expired or code already used");
    }

    @Test
    void googleRegistrationCapturesReferralAndUtmSourceThroughSignedState() throws Exception {
        User referrer = new User();
        referrer.setUsername("ref_hero_501");
        referrer.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        referrer.setRole(User.Role.OPERATOR);
        referrer.setActive(true);
        referrer = userRepository.save(referrer);

        tokenResponseBody.set("{\"access_token\":\"ya29.ref-token\",\"token_type\":\"Bearer\"}");
        userInfoResponseBody.set("{\"sub\":\"google-sub-ref-501\",\"email\":\"referred501@gmail.com\",\"name\":\"Referred Creator\"}");

        MvcResult start = mockMvc.perform(get("/api/auth/google/start")
                        .param("ref", "@ref_hero_501")
                        .param("utmSource", "ig_dm"))
                .andExpect(status().isOk())
                .andReturn();
        String body = start.getResponse().getContentAsString();
        String marker = "\"authUrl\":\"";
        int idx = body.indexOf(marker);
        int end = body.indexOf('"', idx + marker.length());
        String authUrl = body.substring(idx + marker.length(), end).replace("\\u0026", "&");
        String state = parseQueryParams(authUrl).get("state");

        MvcResult cb = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-ref-code")
                        .param("state", state))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String jwt = parseQueryParams(cb.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me")
                        .header("Authorization", "Bearer " + jwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("referred501@gmail.com"))
                .andExpect(jsonPath("$.acquisitionSource").value("ig_dm • ref:@ref_hero_501"))
                .andExpect(jsonPath("$.referralCount").value(0));

        User saved = userRepository.findByEmailIgnoreCase("referred501@gmail.com").orElseThrow();
        assertThat(saved.getReferredByUserId()).isEqualTo(referrer.getId());
    }

    private String startGoogleFlowAndExtractState() throws Exception {
        MvcResult start = mockMvc.perform(get("/api/auth/google/start"))
                .andExpect(status().isOk())
                .andReturn();
        String body = start.getResponse().getContentAsString();
        String marker = "\"authUrl\":\"";
        int idx = body.indexOf(marker);
        assertThat(idx).isGreaterThanOrEqualTo(0);
        int end = body.indexOf('"', idx + marker.length());
        String authUrl = body.substring(idx + marker.length(), end).replace("\\u0026", "&");
        String state = parseQueryParams(authUrl).get("state");
        assertThat(state).isNotBlank();
        return state;
    }

    private Map<String, String> parseQueryParams(String url) {
        Map<String, String> map = new LinkedHashMap<>();
        String query = URI.create(url).getRawQuery();
        if (query == null || query.isBlank()) return map;
        for (String pair : query.split("&")) {
            String[] kv = pair.split("=", 2);
            String k = URLDecoder.decode(kv[0], StandardCharsets.UTF_8);
            String v = kv.length > 1 ? URLDecoder.decode(kv[1], StandardCharsets.UTF_8) : "";
            map.put(k, v);
        }
        return map;
    }
}
