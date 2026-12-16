package com.socialstudio.server;

import com.socialstudio.server.social.SocialOAuthService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
@TestPropertySource(properties = {
        "app.oauth.google.client-id=test-google-client-id",
        "app.oauth.google.client-secret=test-google-client-secret"
})
class SocialAdminOAuthIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private SocialOAuthService socialOAuthService;

    private MockMvc mockMvc;

    private static final Pattern TOKEN_PATTERN = Pattern.compile("\"token\":\"([^\"]+)\"");
    private static final Pattern ID_PATTERN = Pattern.compile("\"id\":\"([^\"]+)\"");
    private static final Pattern AUTH_URL_PATTERN = Pattern.compile("\"authUrl\":\"([^\"]+)\"");

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
    }

    @Test
    void adminCanStartOAuthAndPreserveChannelScopeOnCallbackWhileNonAdminIsForbidden() throws Exception {
        String adminToken = login("admin", "admin123");

        String creatorAId = createUser(adminToken, "oauth_creator_a", "ChannelA");
        String creatorBId = createUser(adminToken, "oauth_creator_b", "ChannelB");
        String creatorAToken = login("oauth_creator_a", "Secret123");

        // Admin starts OAuth for Creator A (Flow scope) -> state binds creatorAId + FLOW
        MvcResult startRes = mockMvc.perform(get("/api/oauth/youtube/start")
                        .param("scope", "FLOW")
                        .param("userId", creatorAId)
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioScope").value("FLOW"))
                .andReturn();

        String authUrl = extract(AUTH_URL_PATTERN, startRes.getResponse().getContentAsString());
        assertThat(authUrl)
                .doesNotContain("include_granted_scopes")
                .doesNotContain("drive.file");
        String signedState = extractQueryParam(authUrl, "state");
        assertThat(signedState).isNotBlank();

        // Google Drive OAuth URL must also isolate drive scopes (never merge youtube scopes via include_granted_scopes)
        MvcResult driveStartRes = mockMvc.perform(get("/api/oauth/google_drive/start")
                        .param("scope", "FLOW")
                        .param("userId", creatorAId)
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andReturn();
        String driveAuthUrl = extract(AUTH_URL_PATTERN, driveStartRes.getResponse().getContentAsString());
        assertThat(driveAuthUrl)
                .doesNotContain("include_granted_scopes")
                .doesNotContain("youtube");

        var parsed = socialOAuthService.verifySignedState(signedState).orElseThrow();
        assertThat(parsed.userId()).isEqualTo(creatorAId);
        assertThat(parsed.studioScope()).isEqualTo("FLOW");

        // OAuth error callback preserves tab=social, studio=FLOW, and userId=creatorAId
        MvcResult callbackErr = mockMvc.perform(get("/api/oauth/youtube/callback")
                        .param("error", "access_denied")
                        .param("state", signedState))
                .andExpect(status().is3xxRedirection())
                .andReturn();

        String redirectLocation = callbackErr.getResponse().getRedirectedUrl();
        assertThat(redirectLocation)
                .contains("tab=social")
                .contains("studio=FLOW")
                .contains("userId=" + creatorAId)
                .contains("oauth_error=access_denied");

        // Non-admin trying to start OAuth for another user gets 403 Forbidden
        mockMvc.perform(get("/api/oauth/youtube/start")
                        .param("scope", "MOTION")
                        .param("userId", creatorBId)
                        .header("Authorization", "Bearer " + creatorAToken))
                .andExpect(status().isForbidden());

        // Admin targeting missing user gets 404
        mockMvc.perform(get("/api/oauth/youtube/start")
                        .param("userId", "does-not-exist-user")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isNotFound());

        // Admin manual connect for target user binds account to creatorAId
        mockMvc.perform(post("/api/social/accounts/manual")
                        .param("userId", creatorAId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"yt-ch-a\",\"accountName\":\"Channel A\",\"accessToken\":\"tok-a\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.userId").value(creatorAId))
                .andExpect(jsonPath("$.studioScope").value("FLOW"));

        // Creator attempting manual connect for another user gets 403
        mockMvc.perform(post("/api/social/accounts/manual")
                        .param("userId", creatorBId)
                        .header("Authorization", "Bearer " + creatorAToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"yt-ch-b\",\"accountName\":\"Channel B\",\"accessToken\":\"tok-b\",\"studioScope\":\"MOTION\"}"))
                .andExpect(status().isForbidden());
    }

    private String createUser(String adminToken, String username, String channelName) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"Secret123\",\"channelName\":\"" + channelName + "\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        return extract(ID_PATTERN, res.getResponse().getContentAsString());
    }

    private String login(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return extract(TOKEN_PATTERN, res.getResponse().getContentAsString());
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }

    private String extractQueryParam(String url, String key) {
        String query = URI.create(url).getRawQuery();
        if (query == null) return null;
        for (String pair : query.split("&")) {
            int idx = pair.indexOf('=');
            if (idx > 0 && pair.substring(0, idx).equals(key)) {
                return URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8);
            }
        }
        return null;
    }
}
