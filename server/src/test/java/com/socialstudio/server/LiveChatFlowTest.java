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

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class LiveChatFlowTest {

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
    void sendMessageReturns503WhenPcOfflineAndCompleteChatTurnPersistsReply() throws Exception {
        MvcResult login = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String adminToken = extract(TOKEN_PATTERN, login.getResponse().getContentAsString());

        String agyId = "live-chat-conv-9999";
        MvcResult linked = mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + agyId + "\",\"title\":\"Live Chat Test\",\"replaceExisting\":true}"))
                .andExpect(status().isCreated())
                .andReturn();
        String convDbId = extract(ID_PATTERN, linked.getResponse().getContentAsString());

        // When PC Connector is offline, POST /messages returns 503
        mockMvc.perform(post("/api/conversations/" + convDbId + "/messages")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"Make a 10s intro video\"}"))
                .andExpect(status().isServiceUnavailable());

        // Simulate PC completing a chat turn and verify persistence + deduplication
        connectorHubService.completeChatTurn(agyId, "req-1", "Done! Video saved to intro.mp4.");
        connectorHubService.completeChatTurn(agyId, "req-1", "Done! Video saved to intro.mp4.");

        mockMvc.perform(get("/api/conversations/" + convDbId + "/messages")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].role").value("ASSISTANT"))
                .andExpect(jsonPath("$[0].content").value("Done! Video saved to intro.mp4."));
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
