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

    @Autowired
    private CloudGpuService cloudGpuService;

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

    @Test
    void colabUltraL4HeartbeatAuthenticatesUpdatesLiveStatusAndHonorsRemoteStop() throws Exception {
        String adminToken = loginAsAdmin();
        String colabSecret = "colab_ultra_l4_secret_token_2027";
        String notebookUrl = "https://colab.research.google.com/drive/1Q4wGayDBsiwHjJa5ymspT2I0Tc4YmF4H";

        // 1. Configure COLAB_ULTRA_L4 (₹0/hr included in Google AI Ultra)
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "COLAB_ULTRA_L4",
                                  "label": "Google Colab Ultra L4 (24GB)",
                                  "apiKey": "colab_ultra_l4_secret_token_2027",
                                  "startWebhookUrl": "https://colab.research.google.com/drive/1Q4wGayDBsiwHjJa5ymspT2I0Tc4YmF4H",
                                  "hourlyRateInr": 0,
                                  "autoStopMinutes": 15
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.configured").value(true))
                .andExpect(jsonPath("$.provider").value("COLAB_ULTRA_L4"))
                .andExpect(jsonPath("$.hourlyRateInr").value(0.0))
                .andExpect(jsonPath("$.startWebhookUrl").value(notebookUrl))
                .andExpect(jsonPath("$.colabLive").value(false));

        // 2. Wrong/missing X-Colab-Token rejected with 401
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", "wrong_token")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"NVIDIA L4\"}"))
                .andExpect(status().isUnauthorized());

        // 3. Valid X-Colab-Token heartbeat marks Colab L4 live & returns CONTINUE
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "state": "RENDERING",
                                  "gpuName": "NVIDIA L4",
                                  "vramTotalMb": 23034,
                                  "queueDepth": 2,
                                  "completedJobs": 4,
                                  "activeJobLabel": "STUDIO_3D (Brainora)"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.command").value("CONTINUE"));

        mockMvc.perform(get("/api/admin/cloud-gpu/status")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colabLive").value(true))
                .andExpect(jsonPath("$.status").value("RENDERING"))
                .andExpect(jsonPath("$.colabGpuName").value("NVIDIA L4"))
                .andExpect(jsonPath("$.colabQueueDepth").value(2))
                .andExpect(jsonPath("$.colabCompletedJobs").value(4));

        // 4. Admin clicks Stop -> next Colab heartbeat gets STOP_AFTER_CURRENT!
        mockMvc.perform(post("/api/admin/cloud-gpu/power")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"OFF\",\"force\":true}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"NVIDIA L4\",\"queueDepth\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("STOP_AFTER_CURRENT"));

        // 5. Colab sends SLEEPING before runtime.unassign() -> marks STOPPED & clears command
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"SLEEPING\",\"stopReason\":\"Remote Admin stop\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("CONTINUE"));

        mockMvc.perform(get("/api/admin/cloud-gpu/status")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colabLive").value(false))
                .andExpect(jsonPath("$.status").value("STOPPED"));
    }

    @Test
    void adminCanPauseAutoStopIndefinitelyUntilResumeAndAutoStopsAfterOneHourWhenResumed() throws Exception {
        String adminToken = loginAsAdmin();
        String creatorToken = registerCreator("gpupause_" + UUID.randomUUID().toString().substring(0, 6));
        String colabSecret = "colab_pause_secret_token_2027_xyz";

        // Non-admin forbidden
        mockMvc.perform(post("/api/admin/cloud-gpu/auto-stop-pause")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"paused\":true}"))
                .andExpect(status().isForbidden());

        // Configure Colab Ultra L4 with 60m (1 hour) idle auto-stop and mark online via heartbeat
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "COLAB_ULTRA_L4",
                                  "label": "Colab Ultra L4 Hold Test",
                                  "apiKey": "colab_pause_secret_token_2027_xyz",
                                  "startWebhookUrl": "https://colab.research.google.com/drive/1HoldTestColabL4",
                                  "hourlyRateInr": 0,
                                  "autoStopMinutes": 60
                                }
                                """))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"NVIDIA L4\",\"queueDepth\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.autoStopPaused").value(false))
                .andExpect(jsonPath("$.autoStopMinutes").value(60));

        // 1. Admin pauses Auto-Stop indefinitely (no expiry until Admin clicks Resume!)
        mockMvc.perform(post("/api/admin/cloud-gpu/auto-stop-pause")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"paused\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.autoStopPaused").value(true))
                .andExpect(jsonPath("$.autoStopPausedUntil").doesNotExist())
                .andExpect(jsonPath("$.autoStopInSeconds").doesNotExist());

        // Colab heartbeat immediately receives autoStopPaused=true & CONTINUE
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"NVIDIA L4\",\"queueDepth\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("CONTINUE"))
                .andExpect(jsonPath("$.autoStopPaused").value(true))
                .andExpect(jsonPath("$.autoStopMinutes").value(60));

        // 2. Even if idle for 5 HOURS while paused, watchdog MUST NOT stop until Admin clicks Resume!
        StudioSettings s = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElseThrow();
        s.setCloudGpuLastActivityAt(java.time.Instant.now().minusSeconds(18000));
        studioSettingsRepository.save(s);

        cloudGpuService.enforceIdleAutoStop();

        StudioSettings stillOn = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElseThrow();
        assertThat(stillOn.getCloudGpuDesiredState()).isEqualTo("ON");
        assertThat(stillOn.isCloudGpuAutoStopPaused()).isTrue();

        // 3. Admin clicks Resume -> Auto-Stop turns ON cleanly with fresh 60m (1 hour) idle countdown
        mockMvc.perform(post("/api/admin/cloud-gpu/auto-stop-pause")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"paused\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.autoStopPaused").value(false))
                .andExpect(jsonPath("$.autoStopMinutes").value(60))
                .andExpect(jsonPath("$.autoStopInSeconds").isNumber());

        // 4. After 65m idle with Auto-Stop ON -> watchdog auto-stops GPU and tells Colab STOP_AFTER_CURRENT!
        StudioSettings resumed = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElseThrow();
        resumed.setCloudGpuLastActivityAt(java.time.Instant.now().minusSeconds(3900));
        studioSettingsRepository.save(resumed);

        cloudGpuService.enforceIdleAutoStop();

        StudioSettings afterIdle = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElseThrow();
        assertThat(afterIdle.getCloudGpuDesiredState()).isEqualTo("OFF");
        assertThat(afterIdle.isCloudGpuAutoStopPaused()).isFalse();

        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"NVIDIA L4\",\"queueDepth\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("STOP_AFTER_CURRENT"))
                .andExpect(jsonPath("$.autoStopPaused").value(false));

        // 5. Colab acknowledges SLEEPING -> resets singleton state cleanly for sibling tests
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"SLEEPING\",\"stopReason\":\"Idle 60m after resume\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("CONTINUE"));
    }

    @Test
    void colabHeartbeatDetectsT4VsL4AndSupportsTierSwitchAndRenderProfile() throws Exception {
        String adminToken = loginAsAdmin();
        String colabSecret = "colab_tier_switch_secret_2027_abc";
        String l4Url = "https://colab.research.google.com/drive/1TestL4TurboNotebook";
        String t4Url = "https://colab.research.google.com/drive/1TestT4BudgetNotebook";

        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "COLAB_ULTRA_L4",
                                  "label": "Google Colab Ultra GPU",
                                  "apiKey": "%s",
                                  "startWebhookUrl": "%s",
                                  "colabT4NotebookUrl": "%s",
                                  "renderProfile": "AUTO",
                                  "hourlyRateInr": 0,
                                  "autoStopMinutes": 60
                                }
                                """.formatted(colabSecret, l4Url, t4Url)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colabT4NotebookUrl").value(t4Url))
                .andExpect(jsonPath("$.renderProfile").value("AUTO"));

        // 1. T4 heartbeat -> Admin status accurately detects T4 / T4_TURBO / VRAM / ~1.32 u/hr!
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"Tesla T4\",\"vramTotalMb\":15360,\"vramUsedMb\":512,\"utilizationPct\":5,\"queueDepth\":0,\"completedJobs\":3}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.renderProfile").value("AUTO"));

        mockMvc.perform(get("/api/admin/cloud-gpu/status")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colabLive").value(true))
                .andExpect(jsonPath("$.colabGpuTier").value("T4"))
                .andExpect(jsonPath("$.colabActiveMode").value("T4_TURBO"))
                .andExpect(jsonPath("$.colabEstUnitsPerHr").value("~1.32 u/hr"))
                .andExpect(jsonPath("$.colabVramTotalMb").value(15360))
                .andExpect(jsonPath("$.colabVramUsedMb").value(512))
                .andExpect(jsonPath("$.colabCompletedJobs").value(3));

        // 2. Admin changes Render Profile -> TURBO synced on next heartbeat!
        mockMvc.perform(post("/api/admin/cloud-gpu/render-profile")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"profile\":\"TURBO\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.renderProfile").value("TURBO"));

        // 3. Admin clicks Switch to L4 while T4 is live -> returns L4 URL and queues remote STOP on T4!
        mockMvc.perform(post("/api/admin/cloud-gpu/switch-tier")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetTier\":\"L4\",\"force\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.targetTier").value("L4"))
                .andExpect(jsonPath("$.launchUrl").value(l4Url))
                .andExpect(jsonPath("$.switchedFromTier").value("T4"))
                .andExpect(jsonPath("$.colabPendingCommand").value("STOP_AFTER_CURRENT"));

        // Old T4 worker receives STOP_AFTER_CURRENT + TURBO profile on next heartbeat
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"Tesla T4\",\"vramTotalMb\":15360,\"queueDepth\":0,\"uptimeSec\":600}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("STOP_AFTER_CURRENT"))
                .andExpect(jsonPath("$.renderProfile").value("TURBO"));

        // Stale-STOP protection: if old T4 died before replying SLEEPING and NEW L4 boots right away,
        // the server MUST clear the T4-targeted STOP and return CONTINUE so new L4 is NEVER killed!
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"NVIDIA L4\",\"vramTotalMb\":23034,\"queueDepth\":0,\"uptimeSec\":2,\"freshBoot\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("CONTINUE"));

        // Clean up singleton state for sibling tests
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"SLEEPING\",\"stopReason\":\"Switched to L4\"}"))
                .andExpect(status().isOk());

        // 4. Reject identical L4 & T4 URLs (prevents +Add 2nd GPU / Switch to T4 opening the same L4 file!)
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "COLAB_ULTRA_L4",
                                  "startWebhookUrl": "%s",
                                  "colabT4NotebookUrl": "%s"
                                }
                                """.formatted(l4Url, l4Url)))
                .andExpect(status().isBadRequest());

        // 5. Clearing T4 URL must cause switch-tier(T4) to fail 400 (NEVER silently return L4 URL!)
        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "COLAB_ULTRA_L4",
                                  "startWebhookUrl": "%s",
                                  "colabT4NotebookUrl": ""
                                }
                                """.formatted(l4Url)))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/admin/cloud-gpu/switch-tier")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetTier\":\"T4\",\"force\":false}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void creatorRenderRuntimeEndpointDynamicallyReflectsCpuT4AndL4Speeds() throws Exception {
        String adminToken = loginAsAdmin();
        String creatorToken = registerCreator("timeruser_" + UUID.randomUUID().toString().substring(0, 6));
        String colabSecret = "colab_runtime_timer_secret_2027_def";

        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "COLAB_ULTRA_L4",
                                  "label": "Colab Ultra GPU",
                                  "apiKey": "%s",
                                  "startWebhookUrl": "https://colab.research.google.com/drive/1RuntimeL4Test",
                                  "renderProfile": "AUTO",
                                  "hourlyRateInr": 0,
                                  "autoStopMinutes": 60
                                }
                                """.formatted(colabSecret)))
                .andExpect(status().isOk());

        // 1. Offline / No GPU -> creator gets CPU mode (1.0x) with zero secret leaks
        MvcResult cpuRes = mockMvc.perform(get("/api/connector/render-runtime")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gpuOnline").value(false))
                .andExpect(jsonPath("$.gpuTier").value("CPU"))
                .andExpect(jsonPath("$.speedMultiplier").value(1.0))
                .andReturn();
        assertThat(cpuRes.getResponse().getContentAsString()).doesNotContain(colabSecret);

        // 2. T4 comes online -> creator sees T4 (2.6x)
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"IDLE\",\"gpuName\":\"Tesla T4\",\"vramTotalMb\":15360,\"queueDepth\":0}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/connector/render-runtime")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gpuOnline").value(true))
                .andExpect(jsonPath("$.gpuTier").value("T4"))
                .andExpect(jsonPath("$.speedMultiplier").value(2.6));

        // 3. L4 comes online + TURBO -> creator sees L4 (4.8x)
        mockMvc.perform(post("/api/admin/cloud-gpu/render-profile")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"profile\":\"TURBO\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"RENDERING\",\"gpuName\":\"NVIDIA L4\",\"vramTotalMb\":23034,\"queueDepth\":1}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/connector/render-runtime")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gpuOnline").value(true))
                .andExpect(jsonPath("$.gpuTier").value("L4"))
                .andExpect(jsonPath("$.speedMultiplier").value(4.8))
                .andExpect(jsonPath("$.state").value("RENDERING"));

        // 4. GPU sleeps -> creator immediately sees CPU mode (1.0x) again!
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"state\":\"SLEEPING\",\"stopReason\":\"Idle\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/connector/render-runtime")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gpuOnline").value(false))
                .andExpect(jsonPath("$.gpuTier").value("CPU"))
                .andExpect(jsonPath("$.speedMultiplier").value(1.0));
    }

    @Test
    void multiWorkerColabPoolAggregatesVramSpeedAndKeepsPoolAliveWhenOneWorkerSleeps() throws Exception {
        String adminToken = loginAsAdmin();
        String creatorToken = registerCreator("pooluser_" + UUID.randomUUID().toString().substring(0, 6));
        String colabSecret = "colab_multi_pool_secret_2027_xyz";

        mockMvc.perform(patch("/api/admin/cloud-gpu/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "provider": "COLAB_ULTRA_L4",
                                  "label": "Google Colab Ultra Multi-GPU Pool",
                                  "apiKey": "%s",
                                  "startWebhookUrl": "https://colab.research.google.com/drive/1PoolL4",
                                  "colabT4NotebookUrl": "https://colab.research.google.com/drive/1PoolT4",
                                  "renderProfile": "AUTO",
                                  "hourlyRateInr": 0,
                                  "autoStopMinutes": 60
                                }
                                """.formatted(colabSecret)))
                .andExpect(status().isOk());

        // 1. Worker 1 (NVIDIA L4) + Worker 2 (Tesla T4) both register simultaneously
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "workerId": "l4_node01",
                                  "state": "RENDERING",
                                  "gpuName": "NVIDIA L4",
                                  "vramTotalMb": 23034,
                                  "vramUsedMb": 4096,
                                  "queueDepth": 3,
                                  "completedJobs": 7,
                                  "activeJobLabel": "REMOTION_BATCH (Brainora chunk 1/5)"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("CONTINUE"));

        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "workerId": "t4_node02",
                                  "state": "IDLE",
                                  "gpuName": "Tesla T4",
                                  "vramTotalMb": 15360,
                                  "vramUsedMb": 256,
                                  "queueDepth": 2,
                                  "completedJobs": 4
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.command").value("CONTINUE"));

        // 2. Admin status aggregates BOTH workers (2x GPUs, 38394 MB total VRAM, 11 completed jobs)
        mockMvc.perform(get("/api/admin/cloud-gpu/status")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colabLive").value(true))
                .andExpect(jsonPath("$.colabActiveWorkers").value(2))
                .andExpect(jsonPath("$.colabTotalVramMb").value(38394))
                .andExpect(jsonPath("$.colabCompletedJobs").value(11))
                .andExpect(jsonPath("$.colabWorkers.length()").value(2))
                .andExpect(jsonPath("$.colabWorkers[0].gpuTier").value("L4"))
                .andExpect(jsonPath("$.colabWorkers[1].gpuTier").value("T4"));

        // 3. Creator render-runtime reflects 2x GPU combined speed boost (L4 4.2 + 0.85 * T4 2.6 = 6.4x!)
        mockMvc.perform(get("/api/connector/render-runtime")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gpuOnline").value(true))
                .andExpect(jsonPath("$.activeWorkers").value(2))
                .andExpect(jsonPath("$.speedMultiplier").value(6.4));

        // 4. ONLY T4 worker sleeps -> pool MUST STAY ONLINE with L4 still running!
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerId\":\"t4_node02\",\"state\":\"SLEEPING\",\"stopReason\":\"Idle\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/admin/cloud-gpu/status")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colabLive").value(true))
                .andExpect(jsonPath("$.colabActiveWorkers").value(1))
                .andExpect(jsonPath("$.colabWorkers.length()").value(1))
                .andExpect(jsonPath("$.colabWorkers[0].workerId").value("l4_node01"));

        // 5. Last worker (L4) sleeps -> pool transitions cleanly to STOPPED!
        mockMvc.perform(post("/api/cloud-gpu/colab/heartbeat")
                        .header("X-Colab-Token", colabSecret)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerId\":\"l4_node01\",\"state\":\"SLEEPING\",\"stopReason\":\"Done\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/admin/cloud-gpu/status")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.colabLive").value(false))
                .andExpect(jsonPath("$.colabActiveWorkers").value(0))
                .andExpect(jsonPath("$.status").value("STOPPED"));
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
