package com.socialstudio.server;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.PromptSafetyService;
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
class VideoDurationLimitTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private PromptSafetyService promptSafetyService;

    @Autowired
    private ConnectorHubService connectorHubService;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private UserConversationRepository conversationRepository;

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
    void durationValidationBlocksLongVideosForZeroToThreeMinUsersAndAllowsShorts() {
        // 0-3 min limit blocks > 3 min & explicit long video requests
        var r1 = promptSafetyService.checkVideoDurationRequest("Make a 5 min YouTube video on Class 10 Maths", 3);
        assertThat(r1.safe()).isFalse();
        assertThat(r1.reason()).containsIgnoringCase("You can't generate long video");

        var r2 = promptSafetyService.checkVideoDurationRequest("10 minutes ka full lecture banao", 3);
        assertThat(r2.safe()).isFalse();

        var r3 = promptSafetyService.checkVideoDurationRequest("Create a long video on trigonometry", 3);
        assertThat(r3.safe()).isFalse();

        var r4 = promptSafetyService.checkVideoDurationRequest("Make a 240 seconds video", 3);
        assertThat(r4.safe()).isFalse();

        var r5 = promptSafetyService.checkVideoDurationRequest("Make a 1 hour video", 3);
        assertThat(r5.safe()).isFalse();

        // 0-3 min limit allows <= 3 min videos and non-duration numbers (like "5 guaranteed questions")
        assertThat(promptSafetyService.checkVideoDurationRequest("Make a 60 seconds Short on 5 guaranteed Class 10 Maths questions", 3).safe()).isTrue();
        assertThat(promptSafetyService.checkVideoDurationRequest("Make a 2.5 min explainer video", 3).safe()).isTrue();
        assertThat(promptSafetyService.checkVideoDurationRequest("Make a 3 min video on NCERT theorems", 3).safe()).isTrue();

        // Higher limit (10 min) allows 8 min, blocks 15 min
        assertThat(promptSafetyService.checkVideoDurationRequest("Make an 8 min explainer video", 10).safe()).isTrue();
        assertThat(promptSafetyService.checkVideoDurationRequest("Make a 15 min video", 10).safe()).isFalse();

        // Unlimited (0) allows everything
        assertThat(promptSafetyService.checkVideoDurationRequest("Make a 20 min long video on Class 10 Maths", 0).safe()).isTrue();
    }

    @Test
    void adminCanConfigureMaxVideoMinutesPerUser() throws Exception {
        MvcResult adminLogin = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.maxVideoMinutes").value(0))
                .andReturn();
        String adminToken = extract(TOKEN_PATTERN, adminLogin.getResponse().getContentAsString());

        // New operator defaults to 3 min (0-3 min)
        MvcResult created = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"durtester1\",\"password\":\"secret123\",\"channelName\":\"Dur Tester\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.maxVideoMinutes").value(3))
                .andReturn();
        String userId = extract(ID_PATTERN, created.getResponse().getContentAsString());

        // Admin upgrades user to 10 min
        mockMvc.perform(patch("/api/admin/users/" + userId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"maxVideoMinutes\":10}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.maxVideoMinutes").value(10));

        // Admin upgrades user to Unlimited (0)
        mockMvc.perform(patch("/api/admin/users/" + userId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"maxVideoMinutes\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.maxVideoMinutes").value(0));

        // Admin sets back to 0-3 min
        mockMvc.perform(patch("/api/admin/users/" + userId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"maxVideoMinutes\":3}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.maxVideoMinutes").value(3));

        // Link a conversation to this user and record ElevenLabs TTS credits
        User tester = userRepository.findById(userId).orElseThrow();
        UserConversation conv = new UserConversation();
        conv.setUser(tester);
        conv.setAgyConversationId("studio-tts-test-" + userId);
        conv.setTitle("Dur Tester — Video Studio");
        conv.setChatType("VIDEO");
        conversationRepository.save(conv);

        connectorHubService.recordTtsUsage("studio-tts-test-" + userId, 1450L, 95L);
        connectorHubService.recordTtsUsage("studio-tts-test-" + userId, 550L, 35L);

        // Admin summary endpoint aggregates across all users and shows per-user breakdown
        mockMvc.perform(get("/api/admin/users/elevenlabs-usage")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCreditsUsed").value(2000))
                .andExpect(jsonPath("$.totalAudioSeconds").value(130))
                .andExpect(jsonPath("$.users[0].username").value("durtester1"))
                .andExpect(jsonPath("$.users[0].creditsUsed").value(2000));

        // Admin can also reset a user's ElevenLabs credit counter
        mockMvc.perform(patch("/api/admin/users/" + userId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"resetElevenLabsCredits\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.elevenLabsCreditsUsed").value(0));
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
