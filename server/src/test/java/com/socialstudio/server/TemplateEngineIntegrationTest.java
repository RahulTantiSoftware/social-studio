package com.socialstudio.server;

import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.ProductionTemplateRepository;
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

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class TemplateEngineIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private ProductionTemplateRepository templateRepository;

    @Autowired
    private FlowConfigService flowConfigService;

    @Autowired
    private PromptSafetyService promptSafetyService;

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
    void studioIsolationPerUserIndependentDefaultsAndCompileContract() throws Exception {
        String adminToken = login("admin", "admin123");

        // Create User A (3D engineering niche) and User B (Hindi story niche)
        String userAId = createUser(adminToken, "tpl_user_a", "secret123", "Geo3D Lab");
        String userBId = createUser(adminToken, "tpl_user_b", "secret123", "Rivaansh Katha");

        User userA = userRepository.findById(userAId).orElseThrow();
        userA.setContentNiche("3D Engineering & Railway Maps");
        userA.setFlowStudioEnabled(true);
        userRepository.save(userA);

        User userB = userRepository.findById(userBId).orElseThrow();
        userB.setContentNiche("Hindi Story & Katha Documentary");
        userB.setFlowStudioEnabled(true);
        userRepository.save(userB);

        String tokenA = login("tpl_user_a", "secret123");
        String tokenB = login("tpl_user_b", "secret123");

        // 1. Strict MOTION vs FLOW isolation + smart niche-matched independent defaults + previewImageUrl + default Power OFF!
        MvcResult motionARes = mockMvc.perform(get("/api/templates?scope=MOTION")
                        .header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioScope").value("MOTION"))
                .andExpect(jsonPath("$.defaultTemplateSlug").value("motion-pure-3d-explainer"))
                .andExpect(jsonPath("$.isCustomDefault").value(false))
                .andExpect(jsonPath("$.templatePowerOn").value(false))
                .andExpect(jsonPath("$.templates.length()").value(9))
                .andExpect(jsonPath("$.templates[0].previewImageUrl").value("/template-previews/motion-viral-short.jpg"))
                .andReturn();
        assertThat(motionARes.getResponse().getContentAsString())
                .doesNotContain("\"studioScope\":\"FLOW\"");

        // Independent per-studio Power switch: turning Motion ON must leave Flow OFF (and leave User B OFF!)
        mockMvc.perform(put("/api/templates/power")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studioScope\":\"MOTION\",\"enabled\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioScope").value("MOTION"))
                .andExpect(jsonPath("$.templatePowerOn").value(true));

        mockMvc.perform(get("/api/templates?scope=FLOW")
                        .header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.templatePowerOn").value(false))
                .andExpect(jsonPath("$.defaultTemplateSlug").value("flow-2d-vox-documentary"))
                .andExpect(jsonPath("$.templates[0].previewImageUrl").value("/template-previews/flow-2d-vox-documentary.jpg"));

        MvcResult flowBRes = mockMvc.perform(get("/api/templates?scope=FLOW")
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioScope").value("FLOW"))
                .andExpect(jsonPath("$.defaultTemplateSlug").value("flow-16x9-story"))
                .andExpect(jsonPath("$.templatePowerOn").value(false))
                .andExpect(jsonPath("$.flowDownloadQuality").value("720P"))
                .andExpect(jsonPath("$.templates.length()").value(11))
                .andReturn();
        assertThat(flowBRes.getResponse().getContentAsString())
                .doesNotContain("\"studioScope\":\"MOTION\"");

        // 2. Per-user, per-studio custom default pinning (User A pins different defaults; User B is 100% untouched!)
        mockMvc.perform(put("/api/templates/default")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studioScope\":\"MOTION\",\"templateSlug\":\"motion-remotion-long\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultTemplateSlug").value("motion-remotion-long"))
                .andExpect(jsonPath("$.isCustomDefault").value(true));

        mockMvc.perform(put("/api/templates/default")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studioScope\":\"FLOW\",\"templateSlug\":\"flow-strict-2d-short\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultTemplateSlug").value("flow-strict-2d-short"))
                .andExpect(jsonPath("$.isCustomDefault").value(true));

        // Cross-studio pinning must be rejected cleanly with 400
        mockMvc.perform(put("/api/templates/default")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studioScope\":\"MOTION\",\"templateSlug\":\"flow-16x9-story\"}"))
                .andExpect(status().isBadRequest());

        // Verify User B's defaults stayed completely independent!
        mockMvc.perform(get("/api/templates?scope=FLOW")
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultTemplateSlug").value("flow-16x9-story"))
                .andExpect(jsonPath("$.isCustomDefault").value(false));

        // 3. Compile Motion Studio blueprint:
        //    (a) Default Script First -> safe ANALYZE (0 cr)
        //    (b) Direct Render -> VIDEO + atomic usageCount++
        long beforeMotionUsage = templateRepository.findBySlug("motion-viral-short").orElseThrow().getUsageCount();
        mockMvc.perform(post("/api/templates/motion-viral-short/compile")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"inputs\":{\"topic\":\"Why Indian Railways tracks expand in summer\",\"stageMode\":\"Script First (0 Credits — Review Hook & Beats)\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.targetRoute").value("ANALYZE"))
                .andExpect(jsonPath("$.creditTier").value("FREE_0_CR"));

        MvcResult compiledMotion = mockMvc.perform(post("/api/templates/motion-viral-short/compile")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"inputs\":{\"topic\":\"Why Indian Railways tracks expand in summer\",\"stageMode\":\"Direct Render (Full Video Build)\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.templateSlug").value("motion-viral-short"))
                .andExpect(jsonPath("$.studioScope").value("MOTION"))
                .andExpect(jsonPath("$.targetRoute").value("VIDEO"))
                .andReturn();
        String compiledMotionBody = compiledMotion.getResponse().getContentAsString();
        assertThat(compiledMotionBody)
                .contains("[STUDIO_TEMPLATE_CONTRACT id=\\\"motion-viral-short\\\" studio=\\\"MOTION\\\"")
                .contains("route=\\\"VIDEO\\\"")
                .contains("Why Indian Railways tracks expand in summer");
        assertThat(templateRepository.findBySlug("motion-viral-short").orElseThrow().getUsageCount())
                .isEqualTo(beforeMotionUsage + 2);

        // 4. Compile Flow Stage 4 blueprint with 1080P -> updates user's flowDownloadQuality cleanly & emits 1080P contract
        MvcResult compiledFlow = mockMvc.perform(post("/api/templates/flow-stage4-render/compile")
                        .header("Authorization", "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"inputs\":{\"renderRange\":\"All scenes\",\"recheckQa\":\"Yes\"},\"downloadQuality\":\"1080P\",\"activeStorySlug\":\"2026-12_haunted_station\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioScope").value("FLOW"))
                .andExpect(jsonPath("$.targetRoute").value("VIDEO"))
                .andReturn();
        assertThat(compiledFlow.getResponse().getContentAsString())
                .contains("downloadQuality=\\\"1080P\\\"")
                .contains("1080p HD")
                .contains("2026-12_haunted_station");

        // Verify 1080P persisted on User A's Flow config, while User B remains on fast 720P default
        mockMvc.perform(get("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.downloadQuality").value("1080P"));

        mockMvc.perform(get("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.downloadQuality").value("720P"));
    }

    @Test
    void flowDownloadQualityPatchAndPromptSafetyDynamicSwitch() throws Exception {
        String adminToken = login("admin", "admin123");
        String userId = createUser(adminToken, "flow_dl_user", "secret123", "Download Quality Channel");
        User u = userRepository.findById(userId).orElseThrow();
        u.setFlowStudioEnabled(true);
        userRepository.save(u);
        String userToken = login("flow_dl_user", "secret123");

        // Default is 720P (FAST)
        mockMvc.perform(get("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.downloadQuality").value("720P"));

        // Switch to 1080P via PATCH /api/auth/flow/config
        mockMvc.perform(patch("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"downloadQuality\":\"1080P\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.downloadQuality").value("1080P"));

        // Verify PromptSafetyService emits exact 720P vs 1080P locks dynamically
        Map<String, Object> fastCfg = flowConfigService.buildWorkerFlowConfig(
                userRepository.findById(userId).orElseThrow(),
                10000L,
                false
        );
        // Should currently be 1080P
        assertThat(fastCfg.get("downloadQuality")).isEqualTo("1080P");
        String wrapped1080 = promptSafetyService.wrapForFlowVideoExecution(
                "Render Scene 01", 15, 10000L, false, Map.of(), fastCfg
        );
        assertThat(wrapped1080)
                .contains("1080p HD Upscaled (`1080P`)")
                .contains("`1080p` HD DOWNLOADS LOCKED");

        // Switch back to 720P
        mockMvc.perform(patch("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"downloadQuality\":\"720P\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.downloadQuality").value("720P"));

        Map<String, Object> cfg720 = flowConfigService.buildWorkerFlowConfig(
                userRepository.findById(userId).orElseThrow(),
                10000L,
                false
        );
        assertThat(cfg720.get("downloadQuality")).isEqualTo("720P");
        String wrapped720 = promptSafetyService.wrapForFlowVideoExecution(
                "Render Scene 01", 15, 10000L, false, Map.of(), cfg720
        );
        assertThat(wrapped720)
                .contains("720p Original (`720P` — FAST MODE)")
                .contains("`720p` ORIGINAL FAST DOWNLOADS LOCKED");
    }

    @Test
    void adminCrudTemplatesEnforcesAdminRoleAndInvalidatesCache() throws Exception {
        String adminToken = login("admin", "admin123");
        createUser(adminToken, "tpl_non_admin", "secret123", "Regular Creator");
        String creatorToken = login("tpl_non_admin", "secret123");

        // Non-admin must be blocked from /api/admin/templates
        mockMvc.perform(get("/api/admin/templates")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isForbidden());

        // Admin creates a custom Motion template -> immediately visible in cached GET /api/templates?scope=MOTION
        MvcResult created = mockMvc.perform(post("/api/admin/templates")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "slug": "motion-custom-quiz-v1",
                                  "studioScope": "MOTION",
                                  "category": "SHORT",
                                  "categoryLabel": "Short",
                                  "title": "Viral Rapid-Fire Quiz Short",
                                  "subtitle": "3-second countdown buzzer + kinetic answer reveal",
                                  "iconName": "Zap",
                                  "aspectRatio": "9:16",
                                  "targetRoute": "VIDEO",
                                  "creditTier": "MEDIUM",
                                  "creditBadge": "~350 cr",
                                  "estimatedTimeLabel": "3-5 min",
                                  "badges": ["9:16", "Quiz"],
                                  "qaGates": ["Countdown timer readable on mobile"],
                                  "promptSkeleton": "Build a 9:16 viral quiz Short on {{topic}}.",
                                  "sortOrder": 95,
                                  "active": true
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.slug").value("motion-custom-quiz-v1"))
                .andReturn();
        String tplId = extract(ID_PATTERN, created.getResponse().getContentAsString());

        MvcResult listAfterCreate = mockMvc.perform(get("/api/templates?scope=MOTION")
                        .header("Authorization", "Bearer " + creatorToken))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(listAfterCreate.getResponse().getContentAsString())
                .contains("motion-custom-quiz-v1");

        // Cleanup custom template so other tests see exact seeded count
        mockMvc.perform(delete("/api/admin/templates/" + tplId)
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk());
    }

    private String createUser(String adminToken, String username, String password, String channelName) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\",\"channelName\":\"" + channelName + "\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        return extract(ID_PATTERN, res.getResponse().getContentAsString());
    }

    private String login(String username, String password) throws Exception {
        MvcResult res = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return extract(TOKEN_PATTERN, res.getResponse().getContentAsString());
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).as("Expected pattern %s in %s", p, body).isTrue();
        return m.group(1);
    }
}
