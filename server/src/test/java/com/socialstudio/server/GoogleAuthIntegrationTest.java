package com.socialstudio.server;

import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.repository.UserRepository;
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
    void existingDriveUserAutoLinksAndSoftDeletedUserGetsClearMessage() throws Exception {
        // 1. Existing user with Google Drive connected should auto-link cleanly
        User existing = new User();
        existing.setUsername("drive_linked_creator");
        existing.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        existing.setRole(User.Role.OPERATOR);
        existing.setChannelName("Drive Channel");
        existing.setActive(true);
        existing = userRepository.save(existing);

        SocialAccount drive = new SocialAccount();
        drive.setUser(existing);
        drive.setPlatform(SocialAccount.Platform.GOOGLE_DRIVE);
        drive.setPlatformAccountId("drive-id-303");
        drive.setAccountName("drivelinked303@gmail.com");
        drive.setAccessTokenEnc("enc-token");
        socialAccountRepository.save(drive);

        tokenResponseBody.set("{\"access_token\":\"ya29.test\"}");
        userInfoResponseBody.set("{\"sub\":\"google-sub-drive-303\",\"email\":\"drivelinked303@gmail.com\",\"name\":\"Drive Creator\"}");

        String state1 = startGoogleFlowAndExtractState();
        MvcResult cb1 = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-drive-code")
                        .param("state", state1))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String jwt1 = parseQueryParams(cb1.getResponse().getHeader("Location")).get("google_token");
        mockMvc.perform(get("/api/auth/me")
                        .header("Authorization", "Bearer " + jwt1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("drive_linked_creator"));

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

        userInfoResponseBody.set("{\"sub\":\"google-sub-del-404\",\"email\":\"softdeleted404@gmail.com\",\"name\":\"Deleted User\"}");
        String state2 = startGoogleFlowAndExtractState();
        MvcResult cb2 = mockMvc.perform(get("/api/auth/google/callback")
                        .param("code", "4/0A-del-code")
                        .param("state", state2))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String err = parseQueryParams(cb2.getResponse().getHeader("Location")).get("google_error");
        assertThat(err).contains("scheduled for deletion");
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
