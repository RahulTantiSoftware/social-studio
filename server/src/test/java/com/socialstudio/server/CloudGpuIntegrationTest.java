package com.socialstudio.server;

import com.socialstudio.server.billing.CloudGpuService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.repository.StudioSettingsRepository;
import com.socialstudio.server.security.TokenCryptoService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import java.util.Optional;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@ActiveProfiles("test")
class CloudGpuIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private StudioSettingsRepository studioSettingsRepository;

    @Autowired
    private TokenCryptoService tokenCryptoService;

    @Autowired
    private ObjectMapper objectMapper;

    private MockMvc mockMvc;

    private static final Pattern TOKEN_PATTERN = Pattern.compile("\"token\":\"([^\"]+)\"");

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
    }

    @Test
    void adminCanConfigureEncryptedCloudGpuAndNonAdminIsForbidden() throws Exception {
        String adminToken = loginAsAdmin();
        String creatorToken = registerCreator("gpuuser_" + UUID.randomUUID().toString().substring(0, 6));
        String secretKey = "vast_live_secret_token_9876543210";

        // 1. Non-admin creator is strictly forbidden
        mockMvc.perform(get("/api/admin/cloud-gpu/status")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/admin/cloud-gpu/power")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"ON\"}"))
                .andExpect(status().isForbidden());

        // 2. Admin saves Vast.ai config with API key -> encrypted at rest, masked in JSON
        MvcResult saveRes = mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "VASTAI",
                                  "instanceId": "14982011",
                                  "label": "Vast RTX 4090 Node",
                                  "apiKey": "vast_live_secret_token_9876543210",
                                  "hourlyRateInr": 30.0,
                                  "autoStopMinutes": 20
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.configured").value(true))
                .andExpect(jsonPath("$.provider").value("VASTAI"))
                .andExpect(jsonPath("$.instanceId").value("14982011"))
                .andExpect(jsonPath("$.apiKeySet").value(true))
                .andExpect(jsonPath("$.apiKeyHint").value("vast••••3210"))
                .andExpect(jsonPath("$.hourlyRateInr").value(30.0))
                .andExpect(jsonPath("$.autoStopMinutes").value(20))
                .andExpect(jsonPath("$.status").value("STOPPED"))
                .andReturn();

        assertThat(saveRes.getResponse().getContentAsString()).doesNotContain(secretKey);

        StudioSettings persisted = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElseThrow();
        assertThat(persisted.getCloudGpuApiKeyEnc()).isNotBlank().isNotEqualTo(secretKey);
        assertThat(tokenCryptoService.decrypt(persisted.getCloudGpuApiKeyEnc())).isEqualTo(secretKey);

        // 3. Reset usage stats works cleanly
        mockMvc.perform(post("/api/admin/cloud-gpu/reset-usage")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalSecondsUsed").value(0))
                .andExpect(jsonPath("$.estimatedTotalCostInr").value(0.0));

        // 4. Clearing API key marks node unconfigured
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"clearApiKey\":true,\"provider\":\"NONE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.configured").value(false))
                .andExpect(jsonPath("$.apiKeySet").value(false))
                .andExpect(jsonPath("$.status").value("UNCONFIGURED"));
    }

    @Test
    void rejectsUnsafeWebhookUrlsAndInvalidInputs() throws Exception {
        String adminToken = loginAsAdmin();

        // Plain HTTP rejected
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"provider\":\"WEBHOOK\",\"startWebhookUrl\":\"http://example.com/start\"}"))
                .andExpect(status().isBadRequest());

        // Loopback SSRF rejected
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"provider\":\"WEBHOOK\",\"startWebhookUrl\":\"https://127.0.0.1/start\"}"))
                .andExpect(status().isBadRequest());

        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"provider\":\"WEBHOOK\",\"stopWebhookUrl\":\"https://localhost/stop\"}"))
                .andExpect(status().isBadRequest());

        // Invalid instanceId path traversal rejected
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"provider\":\"VASTAI\",\"instanceId\":\"../../admin\"}"))
                .andExpect(status().isBadRequest());

        // Invalid power action rejected
        mockMvc.perform(post("/api/admin/cloud-gpu/power")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"DESTROY\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void stopGpuBlocksWith409WhenActiveRenderTurnIsRunningUnlessForced() {
        StudioSettingsRepository mockRepo = mock(StudioSettingsRepository.class);
        ConnectorHubService mockHub = mock(ConnectorHubService.class);

        StudioSettings s = new StudioSettings();
        s.setId(StudioSettings.SINGLETON_ID);
        s.setCloudGpuProvider("VASTAI");
        s.setCloudGpuInstanceId("998877");
        s.setCloudGpuApiKeyEnc(tokenCryptoService.encrypt("dummy_key_for_test"));
        s.setCloudGpuDesiredState("ON");
        s.setCloudGpuLastStatus("RUNNING");

        when(mockRepo.findById(StudioSettings.SINGLETON_ID)).thenReturn(Optional.of(s));
        when(mockHub.getActiveTurnCount()).thenReturn(2);

        CloudGpuService service = new CloudGpuService(mockRepo, tokenCryptoService, mockHub, objectMapper);

        assertThatThrownBy(() -> service.stopGpu(false, "Admin clicked OFF"))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(ex -> {
                    ResponseStatusException rse = (ResponseStatusException) ex;
                    assertThat(rse.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(rse.getReason()).contains("2 active render/chat turn(s)");
                });
    }

    private String loginAsAdmin() throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return extractToken(res.getResponse().getContentAsString());
    }

    private String registerCreator(String username) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"Pass12345\",\"channelName\":\"GPU Test Channel\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        return extractToken(res.getResponse().getContentAsString());
    }

    private String extractToken(String json) {
        Matcher m = TOKEN_PATTERN.matcher(json);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
