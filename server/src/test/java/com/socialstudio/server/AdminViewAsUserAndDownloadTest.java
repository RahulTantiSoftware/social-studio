package com.socialstudio.server;

import com.socialstudio.server.api.MediaController;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.SocialAccountRepository;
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
import static org.hamcrest.Matchers.containsString;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class AdminViewAsUserAndDownloadTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private MediaAssetRepository mediaAssetRepository;

    @Autowired
    private SocialAccountRepository socialAccountRepository;

    private MockMvc mockMvc;

    private static final Pattern TOKEN_PATTERN = Pattern.compile("\"token\":\"([^\"]+)\"");

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
    }

    @Test
    void adminCanViewUserTabsAndDownloadAnyVideoWhileOperatorsStayIsolated() throws Exception {
        // 1. Login as default admin
        String adminToken = login("admin", "admin123");

        // 2. Create two creator users: creatorA (with Flow enabled) and creatorB
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"viewas_a\",\"password\":\"secret123\",\"channelName\":\"Creator A\"}"))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"viewas_b\",\"password\":\"secret123\",\"channelName\":\"Creator B\"}"))
                .andExpect(status().isCreated());

        User creatorA = userRepository.findByUsername("viewas_a").orElseThrow();
        creatorA.setFlowStudioEnabled(true);
        userRepository.save(creatorA);

        String tokenA = login("viewas_a", "secret123");
        String tokenB = login("viewas_b", "secret123");

        // 3. Seed a READY video + connected social account belonging strictly to creatorA
        MediaAsset videoA = new MediaAsset();
        videoA.setUser(creatorA);
        videoA.setLocalFilePath("output/Creator_Test_Reel_9x16.mp4");
        videoA.setDisplayTitle("Creator Test Reel");
        videoA.setStudioScope(SocialAccount.SCOPE_MOTION);
        videoA.setR2VideoKey(MediaController.BUNDLED_PREFIX + "demo/social-studio-demo-reel.mp4");
        videoA.setR2ThumbKey(MediaController.BUNDLED_PREFIX + "demo/social-studio-demo-thumb.jpg");
        videoA.setSyncStatus(MediaAsset.SyncStatus.READY);
        videoA = mediaAssetRepository.save(videoA);

        SocialAccount ytA = new SocialAccount();
        ytA.setUser(creatorA);
        ytA.setPlatform(SocialAccount.Platform.YOUTUBE);
        ytA.setStudioScope(SocialAccount.SCOPE_MOTION);
        ytA.setPlatformAccountId("UC_CREATOR_A_123");
        ytA.setAccountName("Creator A YouTube");
        ytA.setAccessTokenEnc("dummy-enc");
        ytA.setStatus(SocialAccount.Status.CONNECTED);
        socialAccountRepository.save(ytA);

        // 4. Admin can view creatorA's Videos, Storage, Social Accounts, Publish Jobs & Flow Config via ?userId=
        mockMvc.perform(get("/api/media")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(videoA.getId()))
                .andExpect(jsonPath("$[0].fileName").value("Creator_Test_Reel_9x16.mp4"));

        mockMvc.perform(get("/api/media/storage/status")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("Google Drive"));

        mockMvc.perform(get("/api/social/accounts")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].accountName").value("Creator A YouTube"));

        mockMvc.perform(get("/api/publish-jobs")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/auth/flow/config")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true));

        // 5. Creator B is strictly forbidden from impersonating creatorA on any tab endpoint
        mockMvc.perform(get("/api/media")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/media/storage/status")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/social/accounts")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/publish-jobs")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/auth/flow/config")
                        .param("userId", creatorA.getId())
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isForbidden());

        // 6. Both Admin and Creator A can download the MP4 with Content-Disposition: attachment; Creator B gets 403
        MvcResult adminDl = mockMvc.perform(get("/api/media/" + videoA.getId() + "/stream")
                        .param("download", "true")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", containsString("attachment")))
                .andExpect(header().string("Content-Disposition", containsString("Creator_Test_Reel_9x16.mp4")))
                .andReturn();
        assertThat(adminDl.getResponse().getContentAsByteArray().length).isGreaterThan(1000);

        mockMvc.perform(get("/api/media/" + videoA.getId() + "/stream")
                        .param("download", "true")
                        .header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", containsString("attachment")));

        mockMvc.perform(get("/api/media/" + videoA.getId() + "/stream")
                        .param("download", "true")
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isForbidden());
    }

    private String login(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        Matcher m = TOKEN_PATTERN.matcher(res.getResponse().getContentAsString());
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
