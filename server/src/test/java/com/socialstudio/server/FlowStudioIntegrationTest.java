package com.socialstudio.server;

import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.media.GoogleDriveStorageService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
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

import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class FlowStudioIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private UserConversationRepository conversationRepository;

    @Autowired
    private ChatMessageRepository chatMessageRepository;

    @Autowired
    private CreditService creditService;

    @Autowired
    private FlowConfigService flowConfigService;

    @Autowired
    private ConnectorHubService connectorHubService;

    @Autowired
    private GoogleDriveStorageService googleDriveStorageService;

    @Autowired
    private MediaAssetRepository mediaAssetRepository;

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
    void hardSecurityGateModelPricingSeparate3FlowChatsAndAtomicDeduction() throws Exception {
        String adminToken = login("admin", "admin123");

        // 1. Create a standard creator — Google Flow MUST be LOCKED (false) by default
        MvcResult createdUser = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"flow_creator_1\",\"password\":\"secret123\",\"channelName\":\"FlowCreator\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.flowStudioEnabled").value(false))
                .andExpect(jsonPath("$.flowModel").value("VEO_3_1_LITE"))
                .andExpect(jsonPath("$.flowGenerationMode").value("IMAGE_TO_VIDEO"))
                .andReturn();
        String userId = extract(ID_PATTERN, createdUser.getResponse().getContentAsString());
        String userToken = login("flow_creator_1", "secret123");

        // Link a base Motion Studio chat
        String baseAgyId = "flow-base-conv-101";
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"" + baseAgyId + "\",\"title\":\"FlowCreator Video\",\"userId\":\"" + userId + "\"}"))
                .andExpect(status().isCreated());

        // 2. While Flow is LOCKED:
        //    - GET /api/conversations returns NO FLOW_* chats
        //    - PATCH /api/auth/flow/config returns 403 Forbidden
        //    - GET /api/auth/flow/config reports enabled=false, default VEO_3_1_LITE, IMAGE_TO_VIDEO, imageCredits=0
        mockMvc.perform(get("/api/conversations")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].chatType").value("PROMPT_ENGINEER"));

        mockMvc.perform(get("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.model").value("VEO_3_1_LITE"))
                .andExpect(jsonPath("$.generationMode").value("IMAGE_TO_VIDEO"))
                .andExpect(jsonPath("$.imageCredits").value(0));

        mockMvc.perform(patch("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"OMNI_1_2\"}"))
                .andExpect(status().isForbidden());

        // 3. Admin configures model credit rates (images always 0 FREE) and enables Flow for this creator
        mockMvc.perform(patch("/api/admin/credits/flow-pricing")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"veo31LiteCredits\":550,\"omni11Credits\":950,\"omni12Credits\":1300}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pricing.veo31LiteCredits").value(550))
                .andExpect(jsonPath("$.pricing.omni11Credits").value(950))
                .andExpect(jsonPath("$.pricing.omni12Credits").value(1300))
                .andExpect(jsonPath("$.imageCredits").value(0));

        mockMvc.perform(patch("/api/admin/users/" + userId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"flowStudioEnabled\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flowStudioEnabled").value(true));

        // 4. Enabled creator now gets separate 3 Flow chats provisioned alongside existing 3 Motion chats (6 total for Admin!)
        mockMvc.perform(get("/api/admin/conversations/by-user/" + userId)
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(6));

        // Creator sees 2 front-door Hub chats (Motion Prompt + Flow Prompt)
        mockMvc.perform(get("/api/conversations")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].chatType").value("PROMPT_ENGINEER"))
                .andExpect(jsonPath("$[1].chatType").value("FLOW_PROMPT"));

        // 5. Enabled creator switches model to OMNI_1_2 + NATIVE_LIPSYNC
        mockMvc.perform(patch("/api/auth/flow/config")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"OMNI_1_2\",\"audioMode\":\"NATIVE_LIPSYNC\",\"generationMode\":\"IMAGE_TO_VIDEO\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true))
                .andExpect(jsonPath("$.model").value("OMNI_1_2"))
                .andExpect(jsonPath("$.creditsPerScene").value(1300))
                .andExpect(jsonPath("$.audioMode").value("NATIVE_LIPSYNC"));

        // 6. Grant 1,000 Studio credits (< 1,300 OMNI_1_2 cost, >= 550 VEO_3_1_LITE cost)
        creditService.adjustCredits(userId, 1000L, CreditTransaction.TxType.PURCHASE, "ord-flow-1", "Test pack", true);
        User freshUser = userRepository.findById(userId).orElseThrow();

        // Gate 2: OMNI_1_2 (1,300 cr) blocked with 402 Payment Required, while FLOW_ANALYZE (0 cr) is allowed!
        assertThatThrownBy(() -> creditService.checkFlowTurnStart(freshUser, "FLOW_VIDEO", "OMNI_1_2", 1300L))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode()).isEqualTo(HttpStatus.PAYMENT_REQUIRED));
        assertThat(creditService.checkFlowTurnStart(freshUser, "FLOW_ANALYZE", "OMNI_1_2", 1300L).remainingCredits())
                .isEqualTo(1000L);

        // Veo 3.1-Lite (550 cr) passes Gate 2!
        assertThat(creditService.checkFlowTurnStart(freshUser, "FLOW_VIDEO", "VEO_3_1_LITE", 550L).remainingCredits())
                .isEqualTo(1000L);

        // 7. Atomic per-scene Flow deduction + idempotency
        String flowVideoAgyId = "flow-video-" + baseAgyId;
        connectorHubService.recordFlowSceneUsage(flowVideoAgyId, "VEO_3_1_LITE", 1, 8, "flow-call-ref-1");
        // Duplicate WebSocket retry with same callId must NOT double-charge!
        connectorHubService.recordFlowSceneUsage(flowVideoAgyId, "VEO_3_1_LITE", 1, 8, "flow-call-ref-1");

        User afterScene1 = userRepository.findById(userId).orElseThrow();
        assertThat(afterScene1.getCreditBalance()).isEqualTo(450L);
        assertThat(afterScene1.getFlowScenesGenerated()).isEqualTo(1L);
        assertThat(afterScene1.getFlowCreditsUsed()).isEqualTo(550L);

        // Next Veo 3.1-Lite scene (needs 550 cr, only 450 left) is hard-blocked with 402!
        assertThatThrownBy(() -> creditService.checkFlowTurnStart(afterScene1, "FLOW_VIDEO", "VEO_3_1_LITE", 550L))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode()).isEqualTo(HttpStatus.PAYMENT_REQUIRED));

        // 8. Flow video completion mirrors card ONLY to FLOW_VIDEO & FLOW_PROMPT (never Motion chats!)
        Map<String, Object> up = connectorHubService.registerDetectedMedia(
                flowVideoAgyId, "/workspace/FlowCreator/flow_output/My_Flow_Reel_9x16.mp4",
                42, "1080x1920", "9:16", 15_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        String mediaId = (String) up.get("mediaId");
        connectorHubService.markMediaUploadComplete(mediaId, true, "drive-flow-vid-1", null);

        // Server-side defense-in-depth: even if /flow_output/ or /google_flow/<video_slug>/final/ is reported under base Motion ID, it auto-isolates to FLOW_VIDEO & FLOW_PROMPT!
        Map<String, Object> up2 = connectorHubService.registerDetectedMedia(
                baseAgyId, "/workspace/FlowCreator/flow_output/Story_Scene03_16x9.mp4",
                48, "1920x1080", "16:9", 18_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        String mediaId2 = (String) up2.get("mediaId");
        connectorHubService.markMediaUploadComplete(mediaId2, true, "drive-flow-vid-2", null);

        Map<String, Object> up3 = connectorHubService.registerDetectedMedia(
                baseAgyId, "/workspace/FlowCreator/google_flow/2026-12_buddhiman_khargosh/final/FlowCreator_Buddhiman_Khargosh_16x9.mp4",
                720, "1920x1080", "16:9", 380_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        String mediaId3 = (String) up3.get("mediaId");
        connectorHubService.markMediaUploadComplete(mediaId3, true, "drive-flow-vid-3", null);

        // Verify scalable per-video google_flow folders are treated as dedicated topic folders (so re-renders cleanly replace ONLY that video!)
        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/flowcreator/google_flow")).isFalse();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/flowcreator/google_flow/final")).isFalse();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("/workspace/flowcreator/google_flow/2026-12_buddhiman_khargosh/final")).isTrue();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("d:/social studio/brainora/google_flow")).isFalse();
        assertThat(ConnectorHubService.isDedicatedTopicFolder("d:/social studio/brainora/google_flow/2026-12_story_01/final")).isTrue();

        UserConversation flowVideoConv = conversationRepository.findByAgyConversationId(flowVideoAgyId).orElseThrow();
        UserConversation flowPromptConv = conversationRepository.findByAgyConversationId("flow-prompt-" + baseAgyId).orElseThrow();
        UserConversation motionPromptConv = conversationRepository.findByAgyConversationId("prompt-eng-" + baseAgyId).orElseThrow();
        UserConversation motionVideoConv = conversationRepository.findByAgyConversationId(baseAgyId).orElseThrow();

        assertThat(chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(flowVideoConv.getId()))
                .anyMatch(m -> mediaId.equals(m.getMediaAssetId()))
                .anyMatch(m -> mediaId2.equals(m.getMediaAssetId()))
                .anyMatch(m -> mediaId3.equals(m.getMediaAssetId()));
        assertThat(chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(flowPromptConv.getId()))
                .anyMatch(m -> mediaId.equals(m.getMediaAssetId()))
                .anyMatch(m -> mediaId2.equals(m.getMediaAssetId()))
                .anyMatch(m -> mediaId3.equals(m.getMediaAssetId()));
        assertThat(chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(motionPromptConv.getId()))
                .noneMatch(m -> mediaId.equals(m.getMediaAssetId()))
                .noneMatch(m -> mediaId2.equals(m.getMediaAssetId()))
                .noneMatch(m -> mediaId3.equals(m.getMediaAssetId()));
        assertThat(chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(motionVideoConv.getId()))
                .noneMatch(m -> mediaId.equals(m.getMediaAssetId()))
                .noneMatch(m -> mediaId2.equals(m.getMediaAssetId()))
                .noneMatch(m -> mediaId3.equals(m.getMediaAssetId()));

        // Restore default pricing so other tests see clean defaults
        flowConfigService.updatePricingConfig(new FlowConfigService.UpdateFlowPricingInput(500L, 900L, 1200L));

        // 9. Separate ElevenLabs Voice Config for Motion Studio vs Google Flow Studio (+ optional applyToBoth)
        // First set Motion Studio voice -> Flow inherits it until customized
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"voiceId\":\"MotionVoice12345\",\"voiceEnergy\":\"HIGH_ENERGY\",\"scope\":\"MOTION\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effective.voiceId").value("MotionVoice12345"))
                .andExpect(jsonPath("$.flowEffective.voiceId").value("MotionVoice12345"))
                .andExpect(jsonPath("$.hasUserOverride").value(true))
                .andExpect(jsonPath("$.hasFlowUserOverride").value(false));

        // Now set separate Google Flow Female Storytelling voice -> Motion voice MUST stay untouched!
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"voiceId\":\"FlowFemaleStory99\",\"voiceEnergy\":\"CALM\",\"scope\":\"FLOW\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effective.voiceId").value("MotionVoice12345"))
                .andExpect(jsonPath("$.effective.voiceEnergy").value("HIGH_ENERGY"))
                .andExpect(jsonPath("$.flowEffective.voiceId").value("FlowFemaleStory99"))
                .andExpect(jsonPath("$.flowEffective.voiceEnergy").value("CALM"))
                .andExpect(jsonPath("$.hasFlowUserOverride").value(true));

        // Optional applyToBoth=true syncs BOTH studios when desired
        mockMvc.perform(patch("/api/auth/elevenlabs/config")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"voiceId\":\"SharedBothVoice88\",\"voiceEnergy\":\"BALANCED\",\"scope\":\"FLOW\",\"applyToBoth\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.effective.voiceId").value("SharedBothVoice88"))
                .andExpect(jsonPath("$.flowEffective.voiceId").value("SharedBothVoice88"));

        // Non-admin cannot modify another user's voice config
        mockMvc.perform(patch("/api/auth/elevenlabs/config?userId=someone-else")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"voiceId\":\"HackVoice123456\",\"scope\":\"FLOW\"}"))
                .andExpect(status().isForbidden());

        // 10. Hierarchical Flow Progress endpoint returns live manifest snapshot across linked Flow chats
        mockMvc.perform(get("/api/conversations/" + flowPromptConv.getId() + "/flow-progress")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(false));

        connectorHubService.updateFlowProgress(flowVideoAgyId, Map.of(
                "storySlug", "chatur_kisan_jadui_aam",
                "titleHi", "चतुर किसान और जादुई आम का पेड़",
                "completedParts", 4,
                "totalPartsPlanned", 90
        ));

        mockMvc.perform(get("/api/conversations/" + flowPromptConv.getId() + "/flow-progress")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.progress.storySlug").value("chatur_kisan_jadui_aam"))
                .andExpect(jsonPath("$.progress.completedParts").value(4))
                .andExpect(jsonPath("$.progress.totalPartsPlanned").value(90));

        // 11. Dual-Studio Social Accounts: Separate YT / IG / FB / Google Drive for Motion Studio vs Google Flow!
        // Connect Motion Studio YouTube & Drive
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"yt-shared-id\",\"accountName\":\"Motion Shorts YT\",\"accessToken\":\"tok-m-yt\",\"studioScope\":\"MOTION\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.studioScope").value("MOTION"));
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"GOOGLE_DRIVE\",\"platformAccountId\":\"drv-motion-1\",\"accountName\":\"motion@gmail.com\",\"accessToken\":\"tok-m-drv\",\"studioScope\":\"MOTION\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.studioScope").value("MOTION"));

        // Connect separate Google Flow YouTube, Instagram, Facebook & Drive (same YT platformAccountId must NOT overwrite Motion!)
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"yt-shared-id\",\"accountName\":\"Flow Stories YT\",\"accessToken\":\"tok-f-yt\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.studioScope").value("FLOW"));
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"INSTAGRAM\",\"platformAccountId\":\"ig-flow-1\",\"accountName\":\"@flowstories\",\"accessToken\":\"tok-f-ig\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.studioScope").value("FLOW"));
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"FACEBOOK\",\"platformAccountId\":\"fb-flow-1\",\"accountName\":\"Flow Stories Page\",\"accessToken\":\"tok-f-fb\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.studioScope").value("FLOW"));
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"GOOGLE_DRIVE\",\"platformAccountId\":\"drv-flow-2\",\"accountName\":\"flowstories@gmail.com\",\"accessToken\":\"tok-f-drv\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.studioScope").value("FLOW"));

        // Scoped listing isolates MOTION (2) vs FLOW (4) cleanly
        mockMvc.perform(get("/api/social/accounts?scope=MOTION")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2));
        mockMvc.perform(get("/api/social/accounts?scope=FLOW")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(4));

        // Drive resolver picks exact Drive per studio (FLOW Drive for Flow video, MOTION Drive for Motion video!)
        var flowAsset = mediaAssetRepository.findById(mediaId3).orElseThrow();
        assertThat(flowAsset.resolveStudioScope()).isEqualTo("FLOW");
        assertThat(googleDriveStorageService.findDriveAccountForAsset(flowAsset).orElseThrow().getAccountName())
                .isEqualTo("flowstories@gmail.com");
        assertThat(googleDriveStorageService.findDriveAccount(userId, "MOTION").orElseThrow().getAccountName())
                .isEqualTo("motion@gmail.com");

        // Scoped storage status & scoped media listing strictly separate Motion Drive vs Google Flow Drive!
        mockMvc.perform(get("/api/media/storage/status?scope=MOTION")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioScope").value("MOTION"))
                .andExpect(jsonPath("$.reachable").value(true))
                .andExpect(jsonPath("$.bucket").value("motion@gmail.com"));
        mockMvc.perform(get("/api/media/storage/status?scope=FLOW")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.studioScope").value("FLOW"))
                .andExpect(jsonPath("$.reachable").value(true))
                .andExpect(jsonPath("$.bucket").value("flowstories@gmail.com"));
        mockMvc.perform(get("/api/media?scope=FLOW")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].studioScope").value("FLOW"));
        mockMvc.perform(get("/api/media?scope=MOTION")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        // Strict separate-Drive upload protection: if a creator has ONLY Motion Drive connected (no Flow Drive yet),
        // a Flow long video MUST NOT leak into Motion Drive (waits until Flow Drive is connected!)
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"strict_drive_user\",\"password\":\"secret123\",\"channelName\":\"StrictDrive\"}"))
                .andExpect(status().isCreated());
        String strictUserId = userRepository.findByUsername("strict_drive_user").orElseThrow().getId();
        mockMvc.perform(patch("/api/admin/users/" + strictUserId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"flowStudioEnabled\":true}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"strict-base-99\",\"title\":\"Strict Video\",\"userId\":\"" + strictUserId + "\"}"))
                .andExpect(status().isCreated());
        String strictToken = login("strict_drive_user", "secret123");
        // Connect ONLY Motion Drive (no Flow Drive yet)
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + strictToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"GOOGLE_DRIVE\",\"platformAccountId\":\"drv-s-m\",\"accountName\":\"strictmotion@gmail.com\",\"accessToken\":\"tok-sm\",\"studioScope\":\"MOTION\"}"))
                .andExpect(status().isCreated());
        // Flow long video MUST wait (empty map) rather than dumping into Motion Drive!
        Map<String, Object> blockedFlowUp = connectorHubService.registerDetectedMedia(
                "flow-video-strict-base-99", "/workspace/StrictDrive/google_flow/2026-12_long_film/final/Long_Film_16x9.mp4",
                780, "1920x1080", "16:9", 450_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        assertThat(blockedFlowUp).isEmpty();
        // Flow storage status cleanly reports not reachable until Flow Drive is connected
        mockMvc.perform(get("/api/media/storage/status?scope=FLOW")
                        .header("Authorization", "Bearer " + strictToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reachable").value(false));

        // Verify multi-Drive ordered fallback includes BOTH Flow Drive (1st) and Motion Drive (2nd) for pre-migration Flow videos!
        var orderedForFlow = googleDriveStorageService.findDriveAccountsOrderedForAsset(flowAsset);
        assertThat(orderedForFlow).hasSize(2);
        assertThat(orderedForFlow.get(0).getAccountName()).isEqualTo("flowstories@gmail.com");
        assertThat(orderedForFlow.get(1).getAccountName()).isEqualTo("motion@gmail.com");

        // Verify requestMediaRescanForUser resets stuck UPLOADING rows back to PENDING cleanly
        var stuckAsset = mediaAssetRepository.findById(mediaId3).orElseThrow();
        stuckAsset.setSyncStatus(com.socialstudio.server.domain.MediaAsset.SyncStatus.UPLOADING);
        mediaAssetRepository.save(stuckAsset);
        connectorHubService.requestMediaRescanForUser(userId);
        assertThat(mediaAssetRepository.findById(mediaId3).orElseThrow().getSyncStatus())
                .isEqualTo(com.socialstudio.server.domain.MediaAsset.SyncStatus.PENDING);

        // Non-Flow creator MUST receive 403 Forbidden if attempting to connect a FLOW social account
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"motion_only_creator\",\"password\":\"secret123\",\"channelName\":\"MotionOnly\"}"))
                .andExpect(status().isCreated());
        String motionOnlyToken = login("motion_only_creator", "secret123");
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + motionOnlyToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"yt-no-flow\",\"accountName\":\"Blocked YT\",\"accessToken\":\"tok\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/oauth/youtube/start?scope=FLOW")
                        .header("Authorization", "Bearer " + motionOnlyToken))
                .andExpect(status().isForbidden());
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
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
