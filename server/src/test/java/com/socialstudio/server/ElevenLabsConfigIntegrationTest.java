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

        // 1. Default config resolves cleanly
        mockMvc.perform(get("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effective.voiceId").isNotEmpty())
                .andExpect(jsonPath("$.effective.modelId").value("eleven_multilingual_v2"))
                .andExpect(jsonPath("$.hasUserOverride").value(false));

        // 2. Creator updates Voice ID, model & tuning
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
                                  "outputFormat": "mp3_44100_128"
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
                .andExpect(jsonPath("$.hasUserOverride").value(true));

        // 3. Path traversal / malformed voice ID is rejected with 400
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"voiceId\":\"../../etc/passwd\"}"))
                .andExpect(status().isBadRequest());

        // 4. Non-admin cannot touch Admin ElevenLabs config
        mockMvc.perform(get("/api/admin/credits/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isForbidden());

        // 5. Creator resets back to Studio Default
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + creatorToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"resetToDefault\":true}"))
                .andExpect(status().isOk())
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
                                  "modelId": "eleven_multilingual_v2",
                                  "stability": 0.50,
                                  "apiKey": "sk_test_super_secret_elevenlabs_key_9999"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioDefault.voiceId").value("EXAVITQu4vr4xnSDxMaL"))
                .andExpect(jsonPath("$.studioDefault.stability").value(0.5))
                .andExpect(jsonPath("$.hasCustomApiKey").value(true))
                .andExpect(jsonPath("$.apiKeyHint").value("sk_••••9999"))
                .andReturn();

        // Plaintext API key must NEVER appear in HTTP response
        assertThat(res.getResponse().getContentAsString()).doesNotContain(fakeSecretKey);

        // Stored encrypted in DB (not plaintext), yet decryptable internally for worker sync
        StudioSettings stored = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElseThrow();
        assertThat(stored.getElevenLabsApiKeyEnc()).isNotBlank().doesNotContain(fakeSecretKey);
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isEqualTo(fakeSecretKey);

        // Clean up: revert studio default & clear custom API key
        mockMvc.perform(patch("/api/admin/credits/elevenlabs/config")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "voiceId": "FZkK3TvQ0pjyDmT8fzIW",
                                  "stability": 0.46,
                                  "clearCustomApiKey": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasCustomApiKey").value(false))
                .andExpect(jsonPath("$.apiKeyHint").value(""));
        assertThat(elevenLabsConfigService.getDecryptedCustomApiKeyOrNull()).isNull();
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
