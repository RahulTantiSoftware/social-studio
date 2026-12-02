package com.socialstudio.server;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.PublishJob;
import com.socialstudio.server.social.SocialOAuthService;
import com.socialstudio.server.social.SocialPublishService;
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

import java.time.Instant;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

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

    @Autowired
    private SocialOAuthService socialOAuthService;

    @Autowired
    private ObjectMapper objectMapper;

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

    @Test
    void instagramCaptionSanitizerAndMetaSignedFetchSecurityWork() throws Exception {
        // 1. Instagram caption strips YouTube #shorts, deduplicates tags, caps at 30 tags & <=2200 chars
        PublishJob job = new PublishJob();
        job.setTitle("Circle = Hidden Triangle! #shorts");
        StringBuilder tags = new StringBuilder();
        for (int i = 1; i <= 35; i++) {
            tags.append(" #tag").append(i);
        }
        job.setCaption("Visual 3D Proof #shorts #ytshorts #tag1 #tag2" + tags);
        String igCaption = SocialPublishService.buildInstagramCaption(job);
        assertThat(igCaption).doesNotContainIgnoringCase("#shorts");
        assertThat(igCaption).doesNotContainIgnoringCase("#ytshorts");
        assertThat(igCaption).contains("Circle = Hidden Triangle!");
        assertThat(igCaption.length()).isLessThanOrEqualTo(2200);
        Matcher hm = Pattern.compile("#[A-Za-z0-9_]+").matcher(igCaption);
        int tagCount = 0;
        while (hm.find()) tagCount++;
        assertThat(tagCount).isLessThanOrEqualTo(30);

        // 2. Meta signed fetch endpoint is publicly accessible (no JWT 401) and enforces HMAC signature (403 on tamper/expiry)
        long futureExp = Instant.now().getEpochSecond() + 600;
        long pastExp = Instant.now().getEpochSecond() - 60;
        assertThat(socialOAuthService.verifyMetaMediaSignature("media-1", "video", futureExp, "bad-sig")).isFalse();
        assertThat(socialOAuthService.verifyMetaMediaSignature("media-1", "video", pastExp, "any-sig")).isFalse();

        mockMvc.perform(get("/api/media/meta-fetch/media-1/" + futureExp + "/invalid-sig/video.mp4"))
                .andExpect(status().isForbidden());
        mockMvc.perform(head("/api/media/meta-fetch/media-1/" + pastExp + "/expired-sig/video.mp4"))
                .andExpect(status().isForbidden());
    }

    @Test
    void adminCanListAndChangeModelForAllThreeUserChats() throws Exception {
        String adminToken = login("admin", "admin123");

        MvcResult created = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"modeluser1\",\"password\":\"secret123\",\"channelName\":\"Model Lab\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String userId = extract(ID_PATTERN, created.getResponse().getContentAsString());

        String baseAgyId = "model-lab-base";
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + baseAgyId + "\",\"title\":\"Model Lab Video\",\"userId\":\"" + userId + "\"}"))
                .andExpect(status().isCreated());

        // GET /api/admin/conversations auto-provisions PROMPT_ENGINEER + ANALYZE alongside VIDEO
        MvcResult listRes = mockMvc.perform(get("/api/admin/conversations")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode all = objectMapper.readTree(listRes.getResponse().getContentAsString());

        String promptId = null, analyzeId = null, videoId = null;
        for (JsonNode c : all) {
            if (!userId.equals(c.path("userId").asString(""))) continue;
            String ct = c.path("chatType").asString("");
            if ("PROMPT_ENGINEER".equals(ct)) promptId = c.path("id").asString("");
            else if ("ANALYZE".equals(ct)) analyzeId = c.path("id").asString("");
            else if ("VIDEO".equals(ct)) videoId = c.path("id").asString("");
        }
        assertThat(promptId).isNotBlank();
        assertThat(analyzeId).isNotBlank();
        assertThat(videoId).isNotBlank();

        // Admin independently changes models for all 3 chats
        mockMvc.perform(patch("/api/admin/conversations/" + promptId + "/model")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"gemini-4-neon-medium\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.model").value("gemini-4-neon-medium"));

        mockMvc.perform(patch("/api/admin/conversations/" + analyzeId + "/model")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"gemini-4-neon-high\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.model").value("gemini-4-neon-high"));

        mockMvc.perform(patch("/api/admin/conversations/" + videoId + "/model")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"claude-opus-5-5-high\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.model").value("claude-opus-5-5-high"));

        // Upload Now (publish-via-chat) routes into the main PROMPT_ENGINEER hub chat, not only VIDEO
        Map<String, Object> upload = connectorHubService.registerDetectedMedia(
                baseAgyId, "C:\\videos\\reel_hub.mp4", 30, "1080x1920", "9:16"
        );
        String mediaId = (String) upload.get("mediaId");
        connectorHubService.markMediaUploadComplete(mediaId, true);

        MvcResult pubViaChat = mockMvc.perform(post("/api/media/" + mediaId + "/publish-via-chat")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platforms\":[\"INSTAGRAM\"],\"prompt\":\"Upload to Instagram Reels\"}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.conversationId").value(promptId))
                .andReturn();
        assertThat(pubViaChat.getResponse().getContentAsString()).contains(promptId);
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
