package com.socialstudio.server;

import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.security.TokenCryptoService;
import com.socialstudio.server.social.SocialOAuthService;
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
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class SocialOAuthVaultTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private TokenCryptoService cryptoService;

    @Autowired
    private SocialOAuthService oauthService;

    @Autowired
    private SocialAccountRepository socialAccountRepository;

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
    void aes256GcmEncryptsDecryptsAndRejectsTampering() {
        String raw = "ya29.super-secret-oauth-token-12345";
        String enc1 = cryptoService.encrypt(raw);
        String enc2 = cryptoService.encrypt(raw);

        assertThat(enc1).isNotEqualTo(raw);
        assertThat(enc1).isNotEqualTo(enc2); // random 12-byte IV per call
        assertThat(cryptoService.decrypt(enc1)).isEqualTo(raw);
        assertThat(cryptoService.decrypt(enc2)).isEqualTo(raw);

        String tampered = enc1.substring(0, enc1.length() - 2) + "AA";
        assertThatThrownBy(() -> cryptoService.decrypt(tampered))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void oauthStateSigningVerifiesAndRejectsTampering() {
        String state = oauthService.createSignedState("user-1", SocialAccount.Platform.INSTAGRAM);
        var verified = oauthService.verifySignedState(state);
        assertThat(verified).isPresent();
        assertThat(verified.get().userId()).isEqualTo("user-1");
        assertThat(verified.get().platform()).isEqualTo(SocialAccount.Platform.INSTAGRAM);

        assertThat(oauthService.verifySignedState(state + "tampered")).isEmpty();
    }

    @Test
    void connectSocialAccountEncryptsTokenAtRestAndNeverLeaksInApi() throws Exception {
        MvcResult login = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String token = extract(TOKEN_PATTERN, login.getResponse().getContentAsString());

        // Providers endpoint returns all 3 platforms
        mockMvc.perform(get("/api/social/providers")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(4));

        // Connect an Instagram Business account via manual token
        String rawSecret = "EAAG-live-meta-token-secret-999";
        MvcResult created = mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"INSTAGRAM\",\"platformAccountId\":\"17841400001\",\"accountName\":\"@fitness_reels\",\"accessToken\":\"" + rawSecret + "\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.platform").value("INSTAGRAM"))
                .andExpect(jsonPath("$.accountName").value("@fitness_reels"))
                .andReturn();

        String body = created.getResponse().getContentAsString();
        assertThat(body).doesNotContain(rawSecret);

        String accId = extract(ID_PATTERN, body);
        SocialAccount saved = socialAccountRepository.findById(accId).orElseThrow();
        assertThat(saved.getAccessTokenEnc()).doesNotContain(rawSecret);
        assertThat(cryptoService.decrypt(saved.getAccessTokenEnc())).isEqualTo(rawSecret);

        // Disconnect works
        mockMvc.perform(delete("/api/social/accounts/" + accId)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isNoContent());
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
