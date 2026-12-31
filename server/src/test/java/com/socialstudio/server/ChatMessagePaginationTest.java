package com.socialstudio.server;

import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@ActiveProfiles("test")
class ChatMessagePaginationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private UserConversationRepository conversationRepository;

    @Autowired
    private ChatMessageRepository chatMessageRepository;

    @Autowired
    private ObjectMapper objectMapper;

    private MockMvc mockMvc;

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
    }

    @Test
    void messagesPageLoadsLatestChunkFirstAndScrollsOlderWithoutDuplicatesOrGaps() throws Exception {
        String username = "pager_" + UUID.randomUUID().toString().substring(0, 6);
        MvcResult reg = mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"Pass12345\",\"channelName\":\"Pager Channel\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String token = objectMapper.readTree(reg.getResponse().getContentAsString()).path("token").asText();
        User owner = userRepository.findByUsernameIgnoreCase(username).orElseThrow();
        owner.setFlowStudioEnabled(true);
        owner = userRepository.save(owner);

        UserConversation conv = new UserConversation();
        conv.setUser(owner);
        conv.setAgyConversationId("flow-prompt-" + UUID.randomUUID());
        conv.setTitle("Pagination Test Chat");
        conv.setChatType("FLOW_PROMPT");
        conv = conversationRepository.save(conv);

        // Seed 25 messages (including 3 sharing the exact same timestamp to verify ID tie-breaking!)
        Instant base = Instant.parse("2026-12-30T10:00:00Z");
        for (int i = 1; i <= 25; i++) {
            ChatMessage m = new ChatMessage();
            m.setId(String.format("00000000-0000-0000-0000-%012d", i));
            m.setConversation(conv);
            m.setRole(i % 2 == 1 ? ChatMessage.Role.USER : ChatMessage.Role.ASSISTANT);
            m.setContent("Message #" + i);
            Instant ts = (i >= 10 && i <= 12) ? base.plusSeconds(10) : base.plusSeconds(i);
            m.setCreatedAt(ts);
            chatMessageRepository.save(m);
        }

        // 1. Initial open: limit=10 -> returns ONLY latest 10 (#16..#25) in ASC order
        MvcResult p1Res = mockMvc.perform(get("/api/conversations/" + conv.getId() + "/messages/page?limit=10")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasMore").value(true))
                .andExpect(jsonPath("$.totalCount").value(25))
                .andExpect(jsonPath("$.messages.length()").value(10))
                .andReturn();
        JsonNode p1 = objectMapper.readTree(p1Res.getResponse().getContentAsString());
        assertThat(p1.path("messages").get(0).path("content").asText()).isEqualTo("Message #16");
        assertThat(p1.path("messages").get(9).path("content").asText()).isEqualTo("Message #25");

        // 2. Scroll up chunk #2 using cursor -> returns #6..#15 (including shared-timestamp #10,#11,#12)
        String c1Time = p1.path("nextBeforeCreatedAt").asText();
        String c1Id = p1.path("nextBeforeId").asText();
        MvcResult p2Res = mockMvc.perform(get("/api/conversations/" + conv.getId() + "/messages/page")
                        .param("limit", "10")
                        .param("beforeCreatedAt", c1Time)
                        .param("beforeId", c1Id)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasMore").value(true))
                .andExpect(jsonPath("$.messages.length()").value(10))
                .andReturn();
        JsonNode p2 = objectMapper.readTree(p2Res.getResponse().getContentAsString());
        assertThat(p2.path("messages").get(0).path("content").asText()).isEqualTo("Message #6");
        assertThat(p2.path("messages").get(9).path("content").asText()).isEqualTo("Message #15");

        // 3. Scroll up final chunk #3 -> returns #1..#5 and hasMore=false
        String c2Time = p2.path("nextBeforeCreatedAt").asText();
        String c2Id = p2.path("nextBeforeId").asText();
        MvcResult p3Res = mockMvc.perform(get("/api/conversations/" + conv.getId() + "/messages/page")
                        .param("limit", "10")
                        .param("beforeCreatedAt", c2Time)
                        .param("beforeId", c2Id)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasMore").value(false))
                .andExpect(jsonPath("$.nextBeforeId").doesNotExist())
                .andExpect(jsonPath("$.messages.length()").value(5))
                .andReturn();
        JsonNode p3 = objectMapper.readTree(p3Res.getResponse().getContentAsString());
        assertThat(p3.path("messages").get(0).path("content").asText()).isEqualTo("Message #1");
        assertThat(p3.path("messages").get(4).path("content").asText()).isEqualTo("Message #5");

        // Verify all 25 messages reconstructed across 3 pages with zero duplicates & exact order
        List<String> allContents = new ArrayList<>();
        for (JsonNode page : List.of(p3, p2, p1)) {
            for (JsonNode msg : page.path("messages")) {
                allContents.add(msg.path("content").asText());
            }
        }
        assertThat(allContents).hasSize(25);
        Set<String> unique = new HashSet<>(allContents);
        assertThat(unique).hasSize(25);
        for (int i = 1; i <= 25; i++) {
            assertThat(allContents.get(i - 1)).isEqualTo("Message #" + i);
        }

        // 4. Legacy endpoint with ?limit=5 returns latest 5 in ASC order
        mockMvc.perform(get("/api/conversations/" + conv.getId() + "/messages?limit=5")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(5))
                .andExpect(jsonPath("$[0].content").value("Message #21"))
                .andExpect(jsonPath("$[4].content").value("Message #25"));
    }
}
