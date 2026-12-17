package com.socialstudio.server;

import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.media.GoogleDriveStorageService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.SocialAccountRepository;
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

    @Autowired
    private SocialAccountRepository socialAccountRepository;

    @Autowired
    private com.socialstudio.server.security.PromptSafetyService promptSafetyService;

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

        // Shared Google Drive support: if a creator connects ONE Google Drive (under Motion tab),
        // BOTH Motion Studio and Google Flow share it cleanly using separate root folders
        // ("Social Studio" vs "Social Studio - Google Flow") so videos stay 100% isolated per chat!
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"shared_drive_user\",\"password\":\"secret123\",\"channelName\":\"SharedDrive\"}"))
                .andExpect(status().isCreated());
        String sharedUserId = userRepository.findByUsername("shared_drive_user").orElseThrow().getId();
        mockMvc.perform(patch("/api/admin/users/" + sharedUserId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"flowStudioEnabled\":true}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"shared-base-99\",\"title\":\"Shared Video\",\"userId\":\"" + sharedUserId + "\"}"))
                .andExpect(status().isCreated());
        String sharedToken = login("shared_drive_user", "secret123");
        // Connect ONLY ONE Google Drive (under Motion tab)
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + sharedToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"GOOGLE_DRIVE\",\"platformAccountId\":\"drv-s-m\",\"accountName\":\"sharedkatha@gmail.com\",\"accessToken\":\"tok-sm\",\"studioScope\":\"MOTION\"}"))
                .andExpect(status().isCreated());
        // Motion status uses "Social Studio" (not shared), Flow status uses SAME Drive with "Social Studio - Google Flow" (sharedDrive=true)!
        mockMvc.perform(get("/api/media/storage/status?scope=MOTION")
                        .header("Authorization", "Bearer " + sharedToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reachable").value(true))
                .andExpect(jsonPath("$.bucket").value("sharedkatha@gmail.com"))
                .andExpect(jsonPath("$.folderName").value("Social Studio"))
                .andExpect(jsonPath("$.sharedDrive").value(false));
        mockMvc.perform(get("/api/media/storage/status?scope=FLOW")
                        .header("Authorization", "Bearer " + sharedToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reachable").value(true))
                .andExpect(jsonPath("$.bucket").value("sharedkatha@gmail.com"))
                .andExpect(jsonPath("$.folderName").value("Social Studio - Google Flow"))
                .andExpect(jsonPath("$.sharedDrive").value(true));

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

    @Test
    void transferFlowStudioMovesChatsMessagesMediaAndDeduplicatesSharedDrive() throws Exception {
        String adminToken = login("admin", "admin123");

        // 1. Create source (Brainora-like) & target (toonsrivaansh-like) users
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"brainora_src\",\"password\":\"secret123\",\"channelName\":\"Brainora\"}"))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"toons_dst\",\"password\":\"secret123\",\"channelName\":\"RIVAANSH KATHA WORLD\"}"))
                .andExpect(status().isCreated());

        String srcUserId = userRepository.findByUsername("brainora_src").orElseThrow().getId();
        String dstUserId = userRepository.findByUsername("toons_dst").orElseThrow().getId();
        String srcToken = login("brainora_src", "secret123");
        String dstToken = login("toons_dst", "secret123");

        // Enable Flow on source only, link base chats for both
        mockMvc.perform(patch("/api/admin/users/" + srcUserId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"flowStudioEnabled\":true}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"src-base-1\",\"title\":\"Brainora Video\",\"userId\":\"" + srcUserId + "\",\"watchedVideoDir\":\"/workspace/Brainora/output\"}"))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"dst-base-2\",\"title\":\"RIVAANSH KATHA WORLD Video\",\"userId\":\"" + dstUserId + "\",\"watchedVideoDir\":\"/workspace/RIVAANSH_KATHA_WORLD/output\"}"))
                .andExpect(status().isCreated());

        // Provision all 6 chats on source
        mockMvc.perform(get("/api/admin/conversations/by-user/" + srcUserId)
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(6));

        // Seed Flow chat messages on source
        UserConversation srcFlowPrompt = conversationRepository.findByAgyConversationId("flow-prompt-src-base-1").orElseThrow();
        ChatMessage flowMsg = new ChatMessage();
        flowMsg.setConversation(srcFlowPrompt);
        flowMsg.setRole(ChatMessage.Role.USER);
        flowMsg.setContent("Chatur Kisan story banana hai");
        flowMsg.setSourceTurnId("turn-flow-1");
        chatMessageRepository.save(flowMsg);

        // Seed Motion & Flow videos on source, and a Motion video on target
        Map<String, Object> srcMotionUp = connectorHubService.registerDetectedMedia(
                "src-base-1", "/workspace/Brainora/motion_studio/2026-12_teachers/output/Teachers_9x16.mp4",
                90, "1080x1920", "9:16", 12_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        connectorHubService.markMediaUploadComplete((String) srcMotionUp.get("mediaId"), true, "drv-src-motion-1", null);

        Map<String, Object> srcFlowUp = connectorHubService.registerDetectedMedia(
                "flow-video-src-base-1", "/workspace/Brainora/google_flow/2026-12_chatur_kisan/final/Chatur_Kisan_16x9.mp4",
                720, "1920x1080", "16:9", 360_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        String srcFlowMediaId = (String) srcFlowUp.get("mediaId");
        connectorHubService.markMediaUploadComplete(srcFlowMediaId, true, "drv-src-flow-1", null);

        Map<String, Object> dstMotionUp = connectorHubService.registerDetectedMedia(
                "dst-base-2", "/workspace/RIVAANSH_KATHA_WORLD/motion_studio/2026-12_short1/output/Katha_Short_9x16.mp4",
                55, "1080x1920", "9:16", 8_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        connectorHubService.markMediaUploadComplete((String) dstMotionUp.get("mediaId"), true, "drv-dst-motion-1", null);

        // Connect Motion Drive on source, Flow Drive (toons@gmail.com) + Flow YT on source, and SAME Drive (toons@gmail.com) on target Motion!
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + srcToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"GOOGLE_DRIVE\",\"platformAccountId\":\"brainora-drv\",\"accountName\":\"brainora@gmail.com\",\"accessToken\":\"tok-bm\",\"studioScope\":\"MOTION\"}"))
                .andExpect(status().isCreated());
        MvcResult srcFlowDriveRes = mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + srcToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"GOOGLE_DRIVE\",\"platformAccountId\":\"toons-shared-drv\",\"accountName\":\"toonsrivaansh@gmail.com\",\"accessToken\":\"tok-tf\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String srcFlowDriveId = extract(ID_PATTERN, srcFlowDriveRes.getResponse().getContentAsString());
        mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + srcToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"YOUTUBE\",\"platformAccountId\":\"yt-katha-1\",\"accountName\":\"RIVAANSH KATHA WORLD\",\"accessToken\":\"tok-tyt\",\"studioScope\":\"FLOW\"}"))
                .andExpect(status().isCreated());
        MvcResult dstMotionDriveRes = mockMvc.perform(post("/api/social/accounts/manual")
                        .header("Authorization", "Bearer " + dstToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"platform\":\"GOOGLE_DRIVE\",\"platformAccountId\":\"toons-shared-drv\",\"accountName\":\"toonsrivaansh@gmail.com\",\"accessToken\":\"tok-tm\",\"studioScope\":\"MOTION\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        String dstMotionDriveId = extract(ID_PATTERN, dstMotionDriveRes.getResponse().getContentAsString());

        // Tie the Flow media to source Flow Drive before transfer
        var preFlowMedia = mediaAssetRepository.findById(srcFlowMediaId).orElseThrow();
        preFlowMedia.setDriveAccountId(srcFlowDriveId);
        mediaAssetRepository.save(preFlowMedia);

        // 2. Execute atomic Flow transfer: brainora_src -> toons_dst
        mockMvc.perform(post("/api/admin/users/transfer-flow-studio")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceUserId\":\"brainora_src\",\"targetUserId\":\"toons_dst\",\"moveSocialAccounts\":true,\"disableFlowOnSource\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.movedConversations").value(3))
                .andExpect(jsonPath("$.movedMediaAssets").value(1))
                .andExpect(jsonPath("$.movedSocialAccounts").value(1))
                .andExpect(jsonPath("$.mergedSocialAccounts").value(1))
                .andExpect(jsonPath("$.sourceFlowDisabled").value(true));

        // 3. Verify target (toons_dst) now owns Flow Studio, all 3 Flow chats + history, Flow video (path rewritten!), Flow YT, and ONE shared Drive!
        assertThat(userRepository.findById(dstUserId).orElseThrow().isFlowStudioEnabled()).isTrue();
        assertThat(userRepository.findById(srcUserId).orElseThrow().isFlowStudioEnabled()).isFalse();

        UserConversation dstFlowPrompt = conversationRepository.findByAgyConversationId("flow-prompt-dst-base-2").orElseThrow();
        assertThat(dstFlowPrompt.getUser().getId()).isEqualTo(dstUserId);
        assertThat(chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(dstFlowPrompt.getId()))
                .anyMatch(m -> "Chatur Kisan story banana hai".equals(m.getContent()));

        var movedMedia = mediaAssetRepository.findById(srcFlowMediaId).orElseThrow();
        assertThat(movedMedia.getUser().getId()).isEqualTo(dstUserId);
        assertThat(movedMedia.resolveStudioScope()).isEqualTo(SocialAccount.SCOPE_FLOW);
        assertThat(movedMedia.getLocalFilePath()).startsWith("/workspace/RIVAANSH_KATHA_WORLD/google_flow/");
        assertThat(movedMedia.getDriveAccountId()).isEqualTo(dstMotionDriveId);

        // Target has strictly 1 Motion video and strictly 1 Flow video — separated per chat on the SAME Google Drive!
        mockMvc.perform(get("/api/media?scope=MOTION").header("Authorization", "Bearer " + dstToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].fileName").value("Katha_Short_9x16.mp4"));
        mockMvc.perform(get("/api/media?scope=FLOW").header("Authorization", "Bearer " + dstToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].fileName").value("Chatur_Kisan_16x9.mp4"));

        // Target has ONE deduplicated Drive serving BOTH Motion ("Social Studio") and Flow ("Social Studio - Google Flow")!
        assertThat(socialAccountRepository.findByUserId(dstUserId).stream()
                .filter(a -> a.getPlatform() == SocialAccount.Platform.GOOGLE_DRIVE).count()).isEqualTo(1L);
        mockMvc.perform(get("/api/media/storage/status?scope=MOTION").header("Authorization", "Bearer " + dstToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reachable").value(true))
                .andExpect(jsonPath("$.bucket").value("toonsrivaansh@gmail.com"))
                .andExpect(jsonPath("$.folderName").value("Social Studio"));
        mockMvc.perform(get("/api/media/storage/status?scope=FLOW").header("Authorization", "Bearer " + dstToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reachable").value(true))
                .andExpect(jsonPath("$.bucket").value("toonsrivaansh@gmail.com"))
                .andExpect(jsonPath("$.folderName").value("Social Studio - Google Flow"))
                .andExpect(jsonPath("$.sharedDrive").value(true));

        // Source (brainora_src) still has its Motion Studio video & Motion Drive untouched, and ZERO Flow accounts/videos!
        mockMvc.perform(get("/api/media?scope=MOTION").header("Authorization", "Bearer " + srcToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].fileName").value("Teachers_9x16.mp4"));
        mockMvc.perform(get("/api/media?scope=FLOW").header("Authorization", "Bearer " + srcToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        assertThat(socialAccountRepository.findByUserId(srcUserId)).hasSize(1);
        assertThat(socialAccountRepository.findByUserId(srcUserId).get(0).getAccountName()).isEqualTo("brainora@gmail.com");
    }

    @Test
    void transferFlowStudioClearTargetExistingFlowReplacesOldFlowChatAndKeepsMotionIntact() throws Exception {
        String adminToken = login("admin", "admin123");

        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"math_src\",\"password\":\"secret123\",\"channelName\":\"Rivaansh_Prep_Math\"}"))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"prep_dst\",\"password\":\"secret123\",\"channelName\":\"RivaanshPrep\"}"))
                .andExpect(status().isCreated());

        String srcId = userRepository.findByUsername("math_src").orElseThrow().getId();
        String dstId = userRepository.findByUsername("prep_dst").orElseThrow().getId();
        String dstToken = login("prep_dst", "secret123");

        // Enable Flow on BOTH source and target, and provision chats on both
        mockMvc.perform(patch("/api/admin/users/" + srcId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"flowStudioEnabled\":true}"))
                .andExpect(status().isOk());
        mockMvc.perform(patch("/api/admin/users/" + dstId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"flowStudioEnabled\":true}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"math-base\",\"title\":\"Math Video\",\"userId\":\"" + srcId + "\",\"watchedVideoDir\":\"/workspace/Rivaansh_Prep_Math/output\"}"))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/conversations/link")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agyConversationId\":\"prep-base\",\"title\":\"Prep Video\",\"userId\":\"" + dstId + "\",\"watchedVideoDir\":\"/workspace/RivaanshPrep/output\"}"))
                .andExpect(status().isCreated());

        mockMvc.perform(get("/api/admin/conversations/by-user/" + srcId).header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/admin/conversations/by-user/" + dstId).header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk());

        // Seed OLD Flow message & asset on target, PLUS target Motion asset
        UserConversation dstFlowPrompt = conversationRepository.findByAgyConversationId("flow-prompt-prep-base").orElseThrow();
        ChatMessage oldMsg = new ChatMessage();
        oldMsg.setConversation(dstFlowPrompt);
        oldMsg.setRole(ChatMessage.Role.USER);
        oldMsg.setContent("Old Everest video prompt");
        oldMsg.setSourceTurnId("old-turn-1");
        chatMessageRepository.save(oldMsg);

        connectorHubService.registerDetectedMedia(
                "flow-video-prep-base", "/workspace/RivaanshPrep/google_flow/2026-12_old_everest/final/Old_Everest.mp4",
                600, "1920x1080", "16:9", 200_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );
        connectorHubService.registerDetectedMedia(
                "prep-base", "/workspace/RivaanshPrep/motion_studio/2026-12_reel/output/Keep_Motion_9x16.mp4",
                45, "1080x1920", "9:16", 9_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );

        // Seed NEW Math Flow message & asset on source
        UserConversation srcFlowPrompt = conversationRepository.findByAgyConversationId("flow-prompt-math-base").orElseThrow();
        ChatMessage newMsg = new ChatMessage();
        newMsg.setConversation(srcFlowPrompt);
        newMsg.setRole(ChatMessage.Role.USER);
        newMsg.setContent("Ch 8 Trigonometry NCERT Part 1");
        newMsg.setSourceTurnId("math-turn-1");
        chatMessageRepository.save(newMsg);

        connectorHubService.registerDetectedMedia(
                "flow-video-math-base", "/workspace/Rivaansh_Prep_Math/google_flow/2026-12_ch8_trig/final/Ch8_Trig.mp4",
                880, "1920x1080", "16:9", 450_000_000L, 30.0, "h264", "aac", System.currentTimeMillis()
        );

        // Transfer with clearTargetExistingFlow=true & moveSocialAccounts=false
        mockMvc.perform(post("/api/admin/users/transfer-flow-studio")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceUserId\":\"math_src\",\"targetUserId\":\"prep_dst\",\"clearTargetExistingFlow\":true,\"moveSocialAccounts\":false,\"disableFlowOnSource\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.movedConversations").value(3))
                .andExpect(jsonPath("$.movedMessages").value(1))
                .andExpect(jsonPath("$.movedMediaAssets").value(1));

        // Target Flow prompt chat has ONLY new Math message (old Everest message removed!)
        List<ChatMessage> merged = chatMessageRepository.findByConversationIdOrderByCreatedAtAsc(
                conversationRepository.findByAgyConversationId("flow-prompt-prep-base").orElseThrow().getId()
        );
        assertThat(merged).hasSize(1);
        assertThat(merged.get(0).getContent()).isEqualTo("Ch 8 Trigonometry NCERT Part 1");

        // Target FLOW gallery has ONLY Ch8_Trig.mp4 (rewritten to /workspace/RivaanshPrep/), while MOTION keeps Keep_Motion_9x16.mp4!
        mockMvc.perform(get("/api/media?scope=FLOW").header("Authorization", "Bearer " + dstToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].fileName").value("Ch8_Trig.mp4"));
        mockMvc.perform(get("/api/media?scope=MOTION").header("Authorization", "Bearer " + dstToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].fileName").value("Keep_Motion_9x16.mp4"));
    }

    @Test
    void motionHybridFlowSupportsOmni12FlashTextToVideoAndStrict1To5ClipCap() throws Exception {
        String adminToken = login("admin", "admin123");

        // Model & mode normalization for Omni 1.2 Flash + Text to Video
        assertThat(FlowConfigService.normalizeModel("Omni 1.2 Flash")).isEqualTo(FlowConfigService.MODEL_OMNI_1_2_FLASH);
        assertThat(FlowConfigService.normalizeModel("omini 1.2 flash")).isEqualTo(FlowConfigService.MODEL_OMNI_1_2_FLASH);
        assertThat(FlowConfigService.normalizeModel("Omni 1.2")).isEqualTo(FlowConfigService.MODEL_OMNI_1_2);
        assertThat(FlowConfigService.normalizeGenerationMode("Text to Video")).isEqualTo(FlowConfigService.GEN_TEXT_TO_VIDEO);
        assertThat(FlowConfigService.normalizeGenerationMode("TEXT_TO_VIDEO")).isEqualTo(FlowConfigService.GEN_TEXT_TO_VIDEO);

        MvcResult created = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"motion_hybrid_creator\",\"password\":\"secret123\",\"channelName\":\"BrainoraTest\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.motionFlowEnabled").value(false))
                .andReturn();
        String creatorId = extract(ID_PATTERN, created.getResponse().getContentAsString());

        // Enable Motion Hybrid Google Flow with Omni 1.2 Flash + Text to Video + max 5 clips
        mockMvc.perform(patch("/api/admin/users/" + creatorId)
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"motionFlowEnabled\":true,\"motionFlowModel\":\"OMNI_1_2_FLASH\",\"motionFlowGenerationMode\":\"TEXT_TO_VIDEO\",\"motionFlowMaxClips\":5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.motionFlowEnabled").value(true))
                .andExpect(jsonPath("$.motionFlowModel").value("OMNI_1_2_FLASH"))
                .andExpect(jsonPath("$.motionFlowGenerationMode").value("TEXT_TO_VIDEO"))
                .andExpect(jsonPath("$.motionFlowMaxClips").value(5));

        User updated = userRepository.findById(creatorId).orElseThrow();

        // When balance >= 750 cr * 3 = 2250 -> maxScenes is capped at min(5, 3) = 3, imageOnly=false
        Map<String, Object> cfgLowBal = flowConfigService.buildWorkerMotionFlowConfig(updated, 2250L, false);
        assertThat(cfgLowBal).isNotNull();
        assertThat(cfgLowBal.get("hybridMotion")).isEqualTo(true);
        assertThat(cfgLowBal.get("imageOnly")).isEqualTo(false);
        assertThat(cfgLowBal.get("model")).isEqualTo("OMNI_1_2_FLASH");
        assertThat(cfgLowBal.get("generationMode")).isEqualTo("TEXT_TO_VIDEO");
        assertThat(cfgLowBal.get("maxClips")).isEqualTo(5);
        assertThat(cfgLowBal.get("maxScenes")).isEqualTo(3);

        // When balance is huge -> maxScenes is STILL strictly capped at 5
        Map<String, Object> cfgHighBal = flowConfigService.buildWorkerMotionFlowConfig(updated, 100_000L, false);
        assertThat(cfgHighBal.get("maxScenes")).isEqualTo(5);

        // When balance < 1 clip (e.g. 400 cr TTS-only) -> falls back gracefully to imageOnly=true
        Map<String, Object> cfgTtsOnly = flowConfigService.buildWorkerMotionFlowConfig(updated, 400L, false);
        assertThat(cfgTtsOnly.get("imageOnly")).isEqualTo(true);
        assertThat(cfgTtsOnly.get("maxScenes")).isEqualTo(0);

        String wrappedWithHybrid = promptSafetyService.wrapForSafeExecution(
                "Govt job first salary short", 0, 50_000L, false, null, cfgHighBal
        );
        assertThat(wrappedWithHybrid)
                .contains("MOTION STUDIO + HYBRID GOOGLE FLOW VIDEO B-ROLL ENABLED")
                .contains("Omni 1.2 Flash")
                .contains("TEXT_TO_VIDEO")
                .contains("1-5");

        String wrappedWithoutHybrid = promptSafetyService.wrapForSafeExecution(
                "Govt job first salary short", 0, 50_000L, false, null, null
        );
        assertThat(wrappedWithoutHybrid).doesNotContain("MOTION STUDIO + HYBRID GOOGLE FLOW VIDEO B-ROLL ENABLED");

        // Viral Scriptwriter Engine v2 prompt verification (both Motion ANALYZE and Flow FLOW_ANALYZE)
        String analyzeWrapped = promptSafetyService.wrapForAnalyzerExecution("Top 5 govt jobs salary", 0);
        assertThat(analyzeWrapped)
                .contains("VIRAL_SCRIPTWRITER_ENGINE_V2")
                .contains("VIRAL_SCRIPT_PLAYBOOK.md")
                .contains("HARD AI-SLOP BLACKLIST")
                .contains("5-Line Viral Retention Scoreboard");

        String flowAnalyzeWrapped = promptSafetyService.wrapForFlowAnalyzerExecution("Bihar Home Guard 9668", 0);
        assertThat(flowAnalyzeWrapped)
                .contains("VIRAL_SCRIPTWRITER_ENGINE_V2")
                .contains("VIRAL_SCRIPT_PLAYBOOK.md")
                .contains("90-SECOND RE-HOOKS")
                .contains("5-Line Viral Retention Scoreboard");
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
