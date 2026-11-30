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
class MediaPipelineTest {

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
    void mediaDetectedPresignsR2AndMarksReadyWithChatAttachment() throws Exception {
        MvcResult login = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String token = extract(TOKEN_PATTERN, login.getResponse().getContentAsString());

        String agyId = "media-test-conv-555";
        MvcResult linked = mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + agyId + "\",\"title\":\"Video Gen Chat\",\"replaceExisting\":true}"))
                .andExpect(status().isCreated())
                .andReturn();
        String convDbId = extract(ID_PATTERN, linked.getResponse().getContentAsString());

        // 1. PC Connector detects a new .mp4
        Map<String, Object> uploadInstruction = connectorHubService.registerDetectedMedia(
                agyId, "C:\\videos\\motivational_reel.mp4", 15, "1080x1920", "9:16"
        );
        assertThat(uploadInstruction.get("type")).isEqualTo("media.upload_url");
        String mediaId = (String) uploadInstruction.get("mediaId");
        assertThat(mediaId).isNotBlank();
        assertThat((String) uploadInstruction.get("videoPutUrl")).startsWith("https://");

        // 2. PC Connector finishes uploading to R2
        connectorHubService.markMediaUploadComplete(mediaId, true);

        // 3. GET /api/media returns the READY video with clean filename & metadata
        mockMvc.perform(get("/api/media")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(mediaId))
                .andExpect(jsonPath("$[0].fileName").value("motivational_reel.mp4"))
                .andExpect(jsonPath("$[0].syncStatus").value("READY"))
                .andExpect(jsonPath("$[0].aspectRatio").value("9:16"));

        // 4. Chat also received the clean Video Ready message attached to mediaAssetId
        mockMvc.perform(get("/api/conversations/" + convDbId + "/messages")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].content").value("Video ready: motivational_reel.mp4"))
                .andExpect(jsonPath("$[0].mediaAssetId").value(mediaId));
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
