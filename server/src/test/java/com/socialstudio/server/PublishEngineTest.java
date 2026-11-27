package com.socialstudio.server;

import com.socialstudio.server.connector.ConnectorHubService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class PublishEngineTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private ConnectorHubService connectorHubService;

    private MockMvc mockMvc;

    private static final Pattern TOKEN_PATTERN = Pattern.compile("\"token\":\"([^\"]+)\"");
    private static final Pattern ID_PATTERN = Pattern.compile("\"id\":\"([^\"]+)\"");

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
    }

    @Test
    void publishEnforcesPerUserIsolationAndQueuesJobs() throws Exception {
        // Admin login
        String adminToken = login("admin", "admin123");

        // Create two separate phone operators: userA and userB
        MvcResult createdA = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"pubuserA\",\"password\":\"secret123\",\"channelName\":\"Channel A\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String userAId = extract(ID_PATTERN, createdA.getResponse().getContentAsString());

        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"pubuserB\",\"password\":\"secret123\",\"channelName\":\"Channel B\"}"))
                .andExpect(status().isCreated());

        String tokenA = login("pubuserA", "secret123");
        String tokenB = login("pubuserB", "secret123");

        // Operator CANNOT link their own conversationId (Admin-only -> 403)
        String agyId = "pub-conv-A";
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + agyId + "\",\"title\":\"A Video Chat\"}"))
                .andExpect(status().isForbidden());

        // Admin assigns the conversationId to userA
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + agyId + "\",\"title\":\"A Video Chat\",\"userId\":\"" + userAId + "\"}"))
                .andExpect(status().isCreated());

        Map<String, Object> upload = connectorHubService.registerDetectedMedia(
                agyId, "C:\\videos\\reel_a.mp4", 12, "1080x1920", "9:16"
        );
        String mediaId = (String) upload.get("mediaId");
        connectorHubService.markMediaUploadComplete(mediaId, true);

        // userA connects their own YouTube account
        MvcResult accA = mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"UC_A\",\"accountName\":\"Channel A YT\",\"accessToken\":\"tok-a\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String accIdA = extract(ID_PATTERN, accA.getResponse().getContentAsString());

        // userB CANNOT see userA's social accounts
        mockMvc.perform(get("/api/social/accounts")
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        // userB CANNOT publish userA's video (403 Forbidden)
        mockMvc.perform(post("/api/media/" + mediaId + "/publish")
                        .header("Authorization", "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"socialAccountIds\":[\"" + accIdA + "\"],\"title\":\"Hijack\"}"))
                .andExpect(status().isForbidden());

        // userA CAN queue publish to their own YouTube account (202 Accepted)
        mockMvc.perform(post("/api/media/" + mediaId + "/publish")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"socialAccountIds\":[\"" + accIdA + "\"],\"title\":\"My Reel\",\"caption\":\"#shorts\",\"visibility\":\"PRIVATE\"}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].platform").value("YOUTUBE"))
                .andExpect(jsonPath("$[0].accountName").value("Channel A YT"));

        // userA sees their publish job in GET /api/publish-jobs
        mockMvc.perform(get("/api/publish-jobs")
                        .header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));
    }

    private String login(String u, String p) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + u + "\",\"password\":\"" + p + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return extract(TOKEN_PATTERN, res.getResponse().getContentAsString());
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
