package com.socialstudio.server;

import com.socialstudio.server.billing.ElevenLabsConfigService;
import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.repository.StudioSettingsRepository;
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

import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class ElevenLabsConfigIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private ElevenLabsConfigService elevenLabsConfigService;

    @Autowired
    private StudioSettingsRepository studioSettingsRepository;

    private MockMvc mockMvc;

    private static final Pattern TOKEN_PATTERN = Pattern.compile("\"token\":\"([^\"]+)\"");

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
    }

    @Test
    void creatorCanCustomizeAndResetVoiceConfigAndInvalidVoiceIdIsRejected() throws Exception {
        String uname = "voicecreator_" + UUID.randomUUID().toString().substring(0, 6);
        String creatorToken = registerCreator(uname);

        // 1. Default config resolves cleanly to Eleven v4 (50% stability, 85% similarity, HIGH_ENERGY)
        mockMvc.perform(get("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effective.voiceId").isNotEmpty())
                .andExpect(jsonPath("$.effective.modelId").value("eleven_v4"))
                .andExpect(jsonPath("$.effective.stability").value(0.5))
                .andExpect(jsonPath("$.effective.similarityBoost").value(0.85))
                .andExpect(jsonPath("$.effective.voiceEnergy").value("HIGH_ENERGY"))
                .andExpect(jsonPath("$.hasUserOverride").value(false));

        // 2. Creator updates Voice ID, model, tuning & voiceEnergy
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "voiceId": "pNInz6obpgDQGcFmaJgB",
                                  "modelId": "eleven_flash_v2_5",
                                  "stability": 0.55,
                                  "similarityBoost": 0.90,
                                  "style": 0.25,
                                  "useSpeakerBoost": false,
                                  "outputFormat": "mp3_44100_128",
                                  "voiceEnergy": "CALM"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effective.voiceId").value("pNInz6obpgDQGcFmaJgB"))
                .andExpect(jsonPath("$.effective.modelId").value("eleven_flash_v2_5"))
                .andExpect(jsonPath("$.effective.stability").value(0.55))
                .andExpect(jsonPath("$.effective.similarityBoost").value(0.9))
                .andExpect(jsonPath("$.effective.style").value(0.25))
                .andExpect(jsonPath("$.effective.useSpeakerBoost").value(false))
                .andExpect(jsonPath("$.effective.outputFormat").value("mp3_44100_128"))
                .andExpect(jsonPath("$.effective.voiceEnergy").value("CALM"))
                .andExpect(jsonPath("$.hasUserOverride").value(true));

        // 3. Path traversal / malformed voice ID & invalid voiceEnergy are rejected with 400
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"voiceId\":\"../../etc/passwd\"}"))
                .andExpect(status().isBadRequest());

        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"voiceEnergy\":\"INVALID_MODE\"}"))
                .andExpect(status().isBadRequest());

        // 4. Non-admin cannot touch Admin ElevenLabs config
        mockMvc.perform(get("/api/admin/credits/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isForbidden());

        // 5. Creator resets back to Studio Default (Eleven v4 / 50% / 85% / HIGH_ENERGY)
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"resetToDefault\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effective.modelId").value("eleven_v4"))
                .andExpect(jsonPath("$.effective.stability").value(0.5))
                .andExpect(jsonPath("$.effective.similarityBoost").value(0.85))
                .andExpect(jsonPath("$.effective.voiceEnergy").value("HIGH_ENERGY"))
                .andExpect(jsonPath("$.hasUserOverride").value(false));
    }

    @Test
    void adminCanUpdateStudioDefaultAndEncryptApiKeyWithoutExposingPlaintext() throws Exception {
        String adminToken = loginAsAdmin();
        String fakeSecretKey = "sk_test_super_secret_elevenlabs_key_9999";

        MvcResult res = mockMvc.perform(patch("/api/admin/credits/elevenlabs/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "voiceId": "EXAVITQu4vr4xnSDxMaL",
                                  "modelId": "eleven_v4_turbo",
                                  "stability": 0.52,
                                  "similarityBoost": 0.88,
                                  "voiceEnergy": "BALANCED",
                                  "apiKey": "sk_test_super_secret_elevenlabs_key_9999"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioDefault.voiceId").value("EXAVITQu4vr4xnSDxMaL"))
                .andExpect(jsonPath("$.studioDefault.modelId").value("eleven_v4_turbo"))
                .andExpect(jsonPath("$.studioDefault.stability").value(0.52))
                .andExpect(jsonPath("$.studioDefault.similarityBoost").value(0.88))
                .andExpect(jsonPath("$.studioDefault.voiceEnergy").value("BALANCED"))
                .andExpect(jsonPath("$.hasCustomApiKey").value(true))
                .andExpect(jsonPath("$.apiKeyHint").value("sk_••••9999"))
                .andReturn();

        // Plaintext API key must NEVER appear in HTTP response
        assertThat(res.getResponse().getContentAsString()).doesNotContain(fakeSecretKey);

        // Stored encrypted in DB (not plaintext), yet decryptable internally for worker sync
        StudioSettings stored = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElseThrow();
        assertThat(stored.getElevenLabsApiKeyEnc()).isNotBlank().doesNotContain(fakeSecretKey);
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isEqualTo(fakeSecretKey);

        // Clean up: revert studio default to Eleven v4 defaults & clear custom API key
        mockMvc.perform(patch("/api/admin/credits/elevenlabs/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "voiceId": "FZkK3TvQ0pjyDmT8fzIW",
                                  "modelId": "eleven_v4",
                                  "stability": 0.50,
                                  "similarityBoost": 0.85,
                                  "voiceEnergy": "HIGH_ENERGY",
                                  "clearCustomApiKey": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasCustomApiKey").value(false))
                .andExpect(jsonPath("$.apiKeyHint").value(""));
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isNull();
    }

    @Test
    void adminCanAddSwitchRevertAndDeleteMultipleEncryptedElevenLabsKeys() throws Exception {
        String adminToken = loginAsAdmin();
        String creatorToken = registerCreator("nonadmin_key_" + UUID.randomUUID().toString().substring(0, 6));
        String keyOne = "sk_first_creator_elevenlabs_secret_key_1111";
        String keyTwo = "sk_second_backup_elevenlabs_secret_key_2222";

        // Non-admin is forbidden from multi-key endpoints
        mockMvc.perform(get("/api/admin/credits/elevenlabs/keys")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isForbidden());

        // 1. Add key 1 and activate immediately
        MvcResult add1 = mockMvc.perform(post("/api/admin/credits/elevenlabs/keys")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"label\":\"Primary Creator\",\"apiKey\":\"" + keyOne + "\",\"activateNow\":true}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.activeKeyHint").value("sk_••••1111"))
                .andExpect(jsonPath("$.usingWorkerDefault").value(false))
                .andReturn();
        assertThat(add1.getResponse().getContentAsString()).doesNotContain(keyOne);
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isEqualTo(keyOne);

        // 2. Add key 2 without activating yet
        MvcResult add2 = mockMvc.perform(post("/api/admin/credits/elevenlabs/keys")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"label\":\"Backup Creator\",\"apiKey\":\"" + keyTwo + "\",\"activateNow\":false}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.activeKeyHint").value("sk_••••1111"))
                .andReturn();
        assertThat(add2.getResponse().getContentAsString()).doesNotContain(keyTwo);

        // Extract key 2 ID via service list
        String keyTwoId = elevenLabsConfigService.listApiKeys().stream()
                .filter(k -> "sk_••••2222".equals(k.apiKeyHint()))
                .map(ElevenLabsConfigService.ApiKeySummaryView::id)
                .findFirst()
                .orElseThrow();
        String keyOneId = elevenLabsConfigService.listApiKeys().stream()
                .filter(k -> "sk_••••1111".equals(k.apiKeyHint()))
                .map(ElevenLabsConfigService.ApiKeySummaryView::id)
                .findFirst()
                .orElseThrow();

        // 3. Switch active key to key 2
        mockMvc.perform(post("/api/admin/credits/elevenlabs/keys/" + keyTwoId + "/activate")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeKeyId").value(keyTwoId))
                .andExpect(jsonPath("$.activeKeyHint").value("sk_••••2222"))
                .andExpect(jsonPath("$.usingWorkerDefault").value(false));
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isEqualTo(keyTwo);

        // 4. Switch back to Worker Default (.env)
        mockMvc.perform(post("/api/admin/credits/elevenlabs/keys/use-worker-default")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.usingWorkerDefault").value(true))
                .andExpect(jsonPath("$.activeKeyHint").value(""));
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isNull();

        // 5. Re-activate key 1, then delete it -> cleanly falls back to Worker Default
        mockMvc.perform(post("/api/admin/credits/elevenlabs/keys/" + keyOneId + "/activate")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk());
        mockMvc.perform(delete("/api/admin/credits/elevenlabs/keys/" + keyOneId)
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.usingWorkerDefault").value(true));
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isNull();

        // Clean up key 2
        mockMvc.perform(delete("/api/admin/credits/elevenlabs/keys/" + keyTwoId)
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk());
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
                        .content("{\"username\":\"" + username + "\",\"password\":\"Pass12345\",\"channelName\":\"Voice Test Channel\"}"))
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
