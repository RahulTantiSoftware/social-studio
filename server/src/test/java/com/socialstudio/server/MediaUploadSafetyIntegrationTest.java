package com.socialstudio.server;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.PublishJob;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.PublishJobRepository;
import com.socialstudio.server.repository.SocialAccountRepository;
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
class MediaUploadSafetyIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private ConnectorHubService connectorHubService;

    @Autowired
    private MediaAssetRepository mediaAssetRepository;

    @Autowired
    private PublishJobRepository publishJobRepository;

    @Autowired
    private SocialAccountRepository socialAccountRepository;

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
    void dedicatedTopicFolderDetectionDistinguishesSharedOutputDirs() {
        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/rivaansh_story_studio/output")).isFalse();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/brainora")).isFalse();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/brainora/reels")).isFalse();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("d:/social studio/rivaansh_story_studio/output")).isFalse();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("d:/social studio/brainora")).isFalse();

        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/brainora/police_vs_army/output")).isTrue();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/brainora/police_vs_army")).isTrue();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("d:/social studio/brainora/police_vs_army/output")).isTrue();
    }

    @Test
    void sharedOutputFolderAndPublishJobFkNeverRollbackNewVideoUploadOrDelete() throws Exception {
        String adminToken = login("admin", "admin123");

        MvcResult createdUser = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"uploadsafe_user\",\"password\":\"secret123\",\"channelName\":\"UploadSafe\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String userId = extract(ID_PATTERN, createdUser.getResponse().getContentAsString());
        String userToken = login("uploadsafe_user", "secret123");

        String agyId = "uploadsafe-conv-1";
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + agyId + "\",\"title\":\"UploadSafe Video\",\"userId\":\"" + userId + "\"}"))
                .andExpect(status().isCreated());

        // Create a social account so we can attach a real PublishJob FK to Video 1
        MvcResult accRes = mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"UC_SAFE\",\"accountName\":\"Safe YT\",\"accessToken\":\"tok-safe\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String accId = extract(ID_PATTERN, accRes.getResponse().getContentAsString());
        SocialAccount socialAccount = socialAccountRepository.findById(accId).orElseThrow();

        // 1. Video 1 in shared channel-wide /workspace/Rivaansh_Story_studio/output/
        Map<String, Object> up1 = connectorHubService.registerDetectedMedia(
                agyId, "/workspace/Rivaansh_Story_studio/output/First_Reel_9x16.mp4",
                55, "1080x1920", "9:16", 18_500_000L, 30.0, "h264", "aac", System.currentTimeMillis() - 60_000L
        );
        String mediaId1 = (String) up1.get("mediaId");
        connectorHubService.markMediaUploadComplete(mediaId1, true, "drive-vid-1", "drive-thumb-1");

        // Attach a PublishJob referencing Video 1 (this previously caused DataIntegrityViolationException & WS 1011!)
        MediaAsset asset1 = mediaAssetRepository.findById(mediaId1).orElseThrow();
        PublishJob job = new PublishJob();
        job.setMediaAsset(asset1);
        job.setSocialAccount(socialAccount);
        job.setTitle("Published Reel 1");
        job.setStatus(PublishJob.Status.PUBLISHED);
        publishJobRepository.save(job);

        // 2. Video 2 in the SAME shared /workspace/Rivaansh_Story_studio/output/ folder
        long video2Size = 21_155_551L;
        Map<String, Object> up2 = connectorHubService.registerDetectedMedia(
                agyId, "/workspace/Rivaansh_Story_studio/output/SocialStudio_Free_Viral_Hook_Decoder_9x16.mp4",
                58, "1080x1920", "9:16", video2Size, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        assertThat(up2).isNotEmpty();
        String mediaId2 = (String) up2.get("mediaId");

        // 2b. Duplicate in-flight detection for same path + size within 90s must be ignored (no duplicate Drive upload!)
        Map<String, Object> dupUp2 = connectorHubService.registerDetectedMedia(
                agyId, "/workspace/Rivaansh_Story_studio/output/SocialStudio_Free_Viral_Hook_Decoder_9x16.mp4",
                58, "1080x1920", "9:16", video2Size, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        assertThat(dupUp2).isEmpty();

        // 2c. Complete Video 2 — must NOT throw FK violation or roll back, AND must keep Video 1 intact!
        connectorHubService.markMediaUploadComplete(mediaId2, true, "drive-vid-2", "drive-thumb-2");

        MediaAsset saved1 = mediaAssetRepository.findById(mediaId1).orElse(null);
        MediaAsset saved2 = mediaAssetRepository.findById(mediaId2).orElse(null);
        assertThat(saved1).isNotNull();
        assertThat(saved1.getSyncStatus()).isEqualTo(MediaAsset.SyncStatus.READY);
        assertThat(saved2).isNotNull();
        assertThat(saved2.getSyncStatus()).isEqualTo(MediaAsset.SyncStatus.READY);
        assertThat(saved2.getDriveFileId()).isEqualTo("drive-vid-2");
        assertThat(saved2.getR2VideoKey()).isEqualTo("gdrive:drive-vid-2");

        // 3. Dedicated per-topic folder: keeps published v1 (FK safe), cleans unpublished v2, keeps new v3
        Map<String, Object> t1 = connectorHubService.registerDetectedMedia(
                agyId, "/workspace/Brainora/police_vs_army/output/Police_v1.mp4",
                45, "1080x1920", "9:16", 12_000_000L, 30.0, "h264", "aac", System.currentTimeMillis() - 30_000L
        );
        String topicId1 = (String) t1.get("mediaId");
        connectorHubService.markMediaUploadComplete(topicId1, true, "drive-topic-1", null);
        PublishJob topicJob = new PublishJob();
        MediaAsset topicAsset1 = mediaAssetRepository.findById(topicId1).orElseThrow();
        topicJob.setMediaAsset(topicAsset1);
        topicJob.setSocialAccount(socialAccount);
        topicJob.setTitle("Published Topic v1");
        topicJob.setStatus(PublishJob.Status.PUBLISHED);
        publishJobRepository.save(topicJob);

        Map<String, Object> t2 = connectorHubService.registerDetectedMedia(
                agyId, "/workspace/Brainora/police_vs_army/output/Police_v2.mp4",
                45, "1080x1920", "9:16", 12_500_000L, 30.0, "h264", "aac", System.currentTimeMillis() - 15_000L
        );
        String topicId2 = (String) t2.get("mediaId");
        connectorHubService.markMediaUploadComplete(topicId2, true, "drive-topic-2", null);

        Map<String, Object> t3 = connectorHubService.registerDetectedMedia(
                agyId, "/workspace/Brainora/police_vs_army/output/Police_v3.mp4",
                46, "1080x1920", "9:16", 13_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        String topicId3 = (String) t3.get("mediaId");
        connectorHubService.markMediaUploadComplete(topicId3, true, "drive-topic-3", null);

        assertThat(mediaAssetRepository.findById(topicId1)).isPresent(); // preserved due to PublishJob FK!
        assertThat(mediaAssetRepository.findById(topicId2)).isEmpty();   // unpublished draft in same topic folder cleaned up!
        assertThat(mediaAssetRepository.findById(topicId3)).isPresent();
        assertThat(mediaAssetRepository.findById(topicId3).orElseThrow().getSyncStatus())
                .isEqualTo(MediaAsset.SyncStatus.READY);

        // 4. GET /api/media exposes playable /stream URL for Video 2
        mockMvc.perform(get("/api/media/" + mediaId2)
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.syncStatus").value("READY"))
                .andExpect(jsonPath("$.videoUrl").value("/api/media/" + mediaId2 + "/stream"));

        // 4b. Direct Drive-ID chat stream validates fileId format & enforces strict per-user isolation
        mockMvc.perform(get("/api/media/drive/bad!id/stream")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isBadRequest());

        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"uploadsafe_other\",\"password\":\"secret123\",\"channelName\":\"Other\"}"))
                .andExpect(status().isCreated());
        String otherToken = login("uploadsafe_other", "secret123");

        // Another user MUST be denied access to uploadsafe_user's Drive video ID (403 Forbidden)
        mockMvc.perform(get("/api/media/drive/drive-vid-2/stream")
                        .header("Authorization", "Bearer " + otherToken))
                .andExpect(status().isForbidden());

        // HEAD requests are supported on both /stream endpoints (400 because test user has no real Drive token, NOT 405!)
        mockMvc.perform(head("/api/media/" + mediaId2 + "/stream")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isBadRequest());
        mockMvc.perform(head("/api/media/drive/drive-vid-2/stream")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isBadRequest());

        // 5. DELETE /api/media/{id} cleanly removes a published video + its PublishJob without FK error
        mockMvc.perform(delete("/api/media/" + mediaId1)
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isNoContent());
        assertThat(mediaAssetRepository.findById(mediaId1)).isEmpty();
        assertThat(publishJobRepository.existsByMediaAssetId(mediaId1)).isFalse();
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
}
