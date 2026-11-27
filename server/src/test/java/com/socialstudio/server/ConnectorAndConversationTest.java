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

import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class ConnectorAndConversationTest {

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
    void linkConversationAndSyncTranscriptWithDeduplication() throws Exception {
        // Admin login
        MvcResult login = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String adminToken = extract(TOKEN_PATTERN, login.getResponse().getContentAsString());

        // Link an Antigravity conversationId
        String agyId = "test-agy-conv-1234";
        MvcResult linked = mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + agyId + "\",\"title\":\"Fitness Reels Chat\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.agyConversationId").value(agyId))
                .andExpect(jsonPath("$.title").value("Fitness Reels Chat"))
                .andReturn();
        String convDbId = extract(ID_PATTERN, linked.getResponse().getContentAsString());

        // Simulate PC Connector sending transcript.delta (twice to verify deduplication!)
        List<Map<String, String>> delta = List.of(
                Map.of("sourceTurnId", "step-0", "role", "USER", "content", "Generate a 15s workout reel"),
                Map.of("sourceTurnId", "step-1", "role", "ASSISTANT", "content", "Generated workout_reel.mp4!")
        );
        int insertedFirst = connectorHubService.ingestTranscriptDelta(agyId, 512L, delta);
        int insertedSecond = connectorHubService.ingestTranscriptDelta(agyId, 512L, delta);
        assertThat(insertedFirst).isEqualTo(2);
        assertThat(insertedSecond).isEqualTo(0);

        // Read synced messages via REST API
        mockMvc.perform(get("/api/conversations/" + convDbId + "/messages")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].role").value("USER"))
                .andExpect(jsonPath("$[0].content").value("Generate a 15s workout reel"))
                .andExpect(jsonPath("$[1].role").value("ASSISTANT"))
                .andExpect(jsonPath("$[1].content").value("Generated workout_reel.mp4!"));
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
