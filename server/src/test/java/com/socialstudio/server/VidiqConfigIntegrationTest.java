package com.socialstudio.server;

import com.socialstudio.server.billing.VidiqConfigService;
import com.socialstudio.server.domain.User;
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

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class VidiqConfigIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private VidiqConfigService vidiqConfigService;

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
    void perUserEncryptedVaultAdminScopingAndZeroLeak() throws Exception {
        String adminToken = login("admin", "admin123");

        MvcResult u1Res = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"vidiq_user_a\",\"password\":\"Secret123\",\"channelName\":\"ChannelA\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String userAId = extract(ID_PATTERN, u1Res.getResponse().getContentAsString());

        MvcResult u2Res = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"vidiq_user_b\",\"password\":\"Secret123\",\"channelName\":\"ChannelB\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String userBId = extract(ID_PATTERN, u2Res.getResponse().getContentAsString());

        String userAToken = login("vidiq_user_a", "Secret123");
        String userBToken = login("vidiq_user_b", "Secret123");

        // Invalid key format fails with 400
        mockMvc.perform(put("/api/auth/vidiq/config")
                        .header("Authorization", "Bearer " + userAToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"apiKey\":\"not_a_vidiq_key\",\"verify\":false}"))
                .andExpect(status().isBadRequest());

        // Admin links synthetic test key on ChannelA (verify=false skips live HTTP in unit test)
        String rawKeyA = "vidiq_b_TestAlphaBetaGammaDelta1234";
        MvcResult linkRes = mockMvc.perform(put("/api/auth/vidiq/config?userId=" + userAId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"apiKey\":\"Bearer " + rawKeyA + "\",\"verify\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.linked").value(true))
                .andExpect(jsonPath("$.keyHint").value("vidiq_b_••••1234"))
                .andReturn();
        assertThat(linkRes.getResponse().getContentAsString()).doesNotContain(rawKeyA);

        // UserA /me shows vidiqLinked=true and hint only (never plaintext key)
        MvcResult meA = mockMvc.perform(get("/api/auth/me")
                        .header("Authorization", "Bearer " + userAToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.vidiqLinked").value(true))
                .andExpect(jsonPath("$.vidiqKeyHint").value("vidiq_b_••••1234"))
                .andReturn();
        assertThat(meA.getResponse().getContentAsString()).doesNotContain(rawKeyA);

        // H2 DB stores encrypted ciphertext (not plaintext), while service decrypts cleanly for worker turns
        User freshA = userRepository.findById(userAId).orElseThrow();
        assertThat(freshA.getVidiqApiKeyEnc()).isNotBlank().isNotEqualTo(rawKeyA);
        assertThat(vidiqConfigService.resolveWorkerKeyOrNull(freshA)).isEqualTo(rawKeyA);

        // Strict isolation: UserB remains unlinked
        mockMvc.perform(get("/api/auth/vidiq/config")
                        .header("Authorization", "Bearer " + userBToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.linked").value(false));
        User freshB = userRepository.findById(userBId).orElseThrow();
        assertThat(vidiqConfigService.resolveWorkerKeyOrNull(freshB)).isNull();

        // Cross-user access blocked for non-admin
        mockMvc.perform(get("/api/auth/vidiq/config?userId=" + userAId)
                        .header("Authorization", "Bearer " + userBToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(delete("/api/auth/vidiq/config?userId=" + userAId)
                        .header("Authorization", "Bearer " + userBToken))
                .andExpect(status().isForbidden());

        // UserA unlinks cleanly
        mockMvc.perform(delete("/api/auth/vidiq/config")
                        .header("Authorization", "Bearer " + userAToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.linked").value(false));
        assertThat(vidiqConfigService.resolveWorkerKeyOrNull(userRepository.findById(userAId).orElseThrow())).isNull();
    }

    private String login(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return extract(TOKEN_PATTERN, res.getResponse().getContentAsString());
    }

    private static String extract(Pattern p, String json) {
        Matcher m = p.matcher(json);
        if (!m.find()) {
            throw new IllegalStateException("Pattern " + p + " not found in " + json);
        }
        return m.group(1);
    }
}
