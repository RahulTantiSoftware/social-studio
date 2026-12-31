package com.socialstudio.server.api;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.PublishJob;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.media.R2StorageService;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.PublishJobRepository;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.security.PromptSafetyService;
import com.socialstudio.server.social.SocialPublishService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api")
public class PublishController {

    public record PublishRequest(
            @NotEmpty List<String> socialAccountIds,
            String title,
            String caption,
            String description,
            List<String> tags,
            List<String> hashtags,
            String categoryId,
            String defaultLanguage,
            Boolean madeForKids,
            Boolean containsSyntheticMedia,
            Instant scheduledAt,
            PublishJob.Visibility visibility
    ) {}

    public record PublishViaChatRequest(
            List<String> socialAccountIds,
            List<String> platforms,
            @NotBlank String prompt,
            String conversationId,
            Boolean containsSyntheticMedia,
            Instant scheduledAt,
            PublishJob.Visibility visibility
    ) {}

    public record YouTubeThumbnailRequest(
            String conversationId,
            String publishJobId,
            String youtubeVideoId,
            String studioScope,
            @NotBlank String imageBase64,
            String contentType
    ) {}

    public record PublishJobDto(
            String id,
            String mediaAssetId,
            String socialAccountId,
            String platform,
            String accountName,
            String title,
            String caption,
            String visibility,
            String status,
            String platformPostId,
            String platformPostUrl,
            String errorMessage,
            int retryCount,
            Instant createdAt,
            Instant publishedAt,
            Instant scheduledAt
    ) {
        public static PublishJobDto from(PublishJob j) {
            return new PublishJobDto(
                    j.getId(),
                    j.getMediaAsset().getId(),
                    j.getSocialAccount().getId(),
                    j.getSocialAccount().getPlatform().name(),
                    j.getSocialAccount().getAccountName(),
                    j.getTitle(),
                    j.getCaption(),
                    j.getVisibility().name(),
                    j.getStatus().name(),
                    j.getPlatformPostId(),
                    j.getPlatformPostUrl(),
                    j.getErrorMessage(),
                    j.getRetryCount(),
                    j.getCreatedAt(),
                    j.getPublishedAt(),
                    j.getScheduledAt()
            );
        }
    }

    private final MediaAssetRepository mediaAssetRepository;
    private final SocialAccountRepository socialAccountRepository;
    private final PublishJobRepository publishJobRepository;
    private final UserConversationRepository conversationRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final PromptSafetyService promptSafetyService;
    private final SseHubService sseHubService;
    private final SocialPublishService publishService;
    private final ConnectorHubService connectorHubService;
    private final R2StorageService r2StorageService;

    public PublishController(
            MediaAssetRepository mediaAssetRepository,
            SocialAccountRepository socialAccountRepository,
            PublishJobRepository publishJobRepository,
            UserConversationRepository conversationRepository,
            ChatMessageRepository chatMessageRepository,
            PromptSafetyService promptSafetyService,
            SseHubService sseHubService,
            SocialPublishService publishService,
            ConnectorHubService connectorHubService,
            R2StorageService r2StorageService
    ) {
        this.mediaAssetRepository = mediaAssetRepository;
        this.socialAccountRepository = socialAccountRepository;
        this.publishJobRepository = publishJobRepository;
        this.conversationRepository = conversationRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.promptSafetyService = promptSafetyService;
        this.sseHubService = sseHubService;
        this.publishService = publishService;
        this.connectorHubService = connectorHubService;
        this.r2StorageService = r2StorageService;
    }

    /**
     * "Upload Now" button ONLY sends a message into the user's linked Antigravity Chat.
     * The Chat itself crafts the title, description, hashtags, and handles uploading to
     * the selected YouTube / Facebook / Instagram accounts.
     */
    @PostMapping("/media/{mediaId}/publish-via-chat")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String, Object> publishViaChat(
            @AuthenticationPrincipal User user,
            @PathVariable String mediaId,
            @Valid @RequestBody PublishViaChatRequest req
    ) {
        var safety = promptSafetyService.checkPrompt(req.prompt());
        if (!safety.safe()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsafe prompt blocked: " + safety.reason());
        }

        MediaAsset media = mediaAssetRepository.findById(mediaId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Video not found"));
        if (user.getRole() != User.Role.ADMIN && !media.getUser().getId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied to video");
        }
        if (media.getSyncStatus() != MediaAsset.SyncStatus.READY) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Video is not synced to Google Drive yet");
        }

        // Resolve base VIDEO conversation (for workspace & Video CLI) AND front-door PROMPT_ENGINEER hub chat
        UserConversation videoConv = null;
        if (req.conversationId() != null && !req.conversationId().isBlank()) {
            UserConversation candidate = conversationRepository.findById(req.conversationId()).orElse(null);
            if (isVideoConversation(candidate)) {
                videoConv = candidate;
            }
        }
        if (videoConv == null && isVideoConversation(media.getConversation())) {
            videoConv = media.getConversation();
        }
        if (videoConv == null && media.getUser() != null) {
            videoConv = findVideoConversationForUser(media.getUser().getId());
        }
        if (videoConv == null) {
            videoConv = findVideoConversationForUser(user.getId());
        }
        if (videoConv == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "No Video Studio conversation linked yet. Link a Video chat in the Chats tab first.");
        }
        if (media.getConversation() == null || !isVideoConversation(media.getConversation())) {
            media.setConversation(videoConv);
            mediaAssetRepository.save(media);
        }

        // Route Upload Now into the matching Studio's Prompt Hub chat (`flow-prompt-<rawBase>` for Flow videos,
        // `prompt-eng-<baseId>` for Motion videos) so Creators & Admin see progress and live links in the exact studio!
        String baseVideoAgyId = videoConv.getAgyConversationId();
        boolean isFlowMedia = SocialAccount.SCOPE_FLOW.equals(media.resolveStudioScope())
                || (baseVideoAgyId != null && baseVideoAgyId.startsWith("flow-video-"));
        String rawBaseId = (baseVideoAgyId != null && baseVideoAgyId.startsWith("flow-video-"))
                ? baseVideoAgyId.substring("flow-video-".length())
                : baseVideoAgyId;
        final String ownerId = videoConv.getUser().getId();
        UserConversation promptHubConv = isFlowMedia
                ? conversationRepository.findByAgyConversationId("flow-prompt-" + rawBaseId)
                    .orElseGet(() -> conversationRepository.findByUserIdOrderByLinkedAtDesc(ownerId).stream()
                            .filter(c -> "FLOW_PROMPT".equalsIgnoreCase(c.getChatType())
                                    || (c.getAgyConversationId() != null && c.getAgyConversationId().startsWith("flow-prompt-")))
                            .findFirst()
                            .orElse(null))
                : conversationRepository.findByAgyConversationId("prompt-eng-" + baseVideoAgyId)
                    .orElseGet(() -> conversationRepository.findByUserIdOrderByLinkedAtDesc(ownerId).stream()
                            .filter(c -> "PROMPT_ENGINEER".equalsIgnoreCase(c.getChatType())
                                    || (c.getAgyConversationId() != null && c.getAgyConversationId().startsWith("prompt-eng-")))
                            .findFirst()
                            .orElse(null));
        boolean usePromptHub = promptHubConv != null;
        UserConversation conv = usePromptHub ? promptHubConv : videoConv;
        String mediaStudioScope = isFlowMedia ? SocialAccount.SCOPE_FLOW : SocialAccount.SCOPE_MOTION;

        List<String> targetLabels = new ArrayList<>();
        List<String> targetPlatforms = new ArrayList<>();
        List<String> validAccountIds = new ArrayList<>();

        if (req.socialAccountIds() != null) {
            for (String accId : req.socialAccountIds()) {
                SocialAccount account = socialAccountRepository.findById(accId)
                        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Social account not found"));
                if (!account.getUser().getId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
                    throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Cannot use another user's social account");
                }
                String pName = account.getPlatform().name();
                if (!targetPlatforms.contains(pName)) {
                    targetPlatforms.add(pName);
                }
                targetLabels.add(pName + " (" + account.getAccountName() + ", accountId=" + account.getId() + ")");
                validAccountIds.add(account.getId());
            }
        }

        if (req.platforms() != null) {
            List<SocialAccount> userAccounts = socialAccountRepository.findByUserId(ownerId);
            for (String rawPlatform : req.platforms()) {
                if (rawPlatform == null || rawPlatform.isBlank()) continue;
                String normalized = rawPlatform.trim().toUpperCase();
                if (targetPlatforms.contains(normalized)) continue;
                targetPlatforms.add(normalized);

                // Strictly prefer the social account connected under this video's studioScope (FLOW vs MOTION)
                SocialAccount matched = userAccounts.stream()
                        .filter(a -> a.getPlatform().name().equalsIgnoreCase(normalized)
                                && mediaStudioScope.equals(a.getStudioScope()))
                        .findFirst()
                        .orElse(null);
                if (matched != null) {
                    targetLabels.add(normalized + " (" + matched.getAccountName() + ", accountId=" + matched.getId() + ")");
                    if (!validAccountIds.contains(matched.getId())) {
                        validAccountIds.add(matched.getId());
                    }
                } else {
                    targetLabels.add(normalized);
                }
            }
        }

        if (targetPlatforms.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select at least one platform (YouTube, Facebook, or Instagram)");
        }

        String visibility = (req.visibility() != null ? req.visibility() : PublishJob.Visibility.PRIVATE).name();
        String scheduledIso = req.scheduledAt() != null ? req.scheduledAt().toString() : null;
        String videoUrl = media.getDriveWebUrl() != null && !media.getDriveWebUrl().isBlank()
                ? media.getDriveWebUrl()
                : r2StorageService.presignGetUrl(media.getR2VideoKey(), Duration.ofHours(2));
        String userVisibleMsg = (scheduledIso != null ? "🗓️ Schedule Upload (" : "📤 Upload Request (")
                + String.join(", ", targetPlatforms) + "): " + req.prompt().trim();

        // 1. Save user's upload message in Chat
        String requestId = UUID.randomUUID().toString();
        ChatMessage userMsg = new ChatMessage();
        userMsg.setConversation(conv);
        userMsg.setRole(ChatMessage.Role.USER);
        userMsg.setContent(userVisibleMsg);
        userMsg.setMediaAssetId(media.getId());
        userMsg.setSourceTurnId("upload-chat-" + requestId);
        ChatMessage savedUserMsg = chatMessageRepository.save(userMsg);
        emitChatMessage(conv, savedUserMsg);

        // 2. Dispatch structured upload task to the linked Antigravity Chat over WebSocket
        boolean isLongVideo = SocialPublishService.isLongFormVideo(media);
        boolean onlyInstagram = targetPlatforms.size() == 1 && targetPlatforms.contains("INSTAGRAM");
        boolean includesInstagram = targetPlatforms.contains("INSTAGRAM");
        String scheduleField = scheduledIso != null ? ", scheduledAt:\"" + scheduledIso + "\"" : "";
        String aiDisclosureRule;
        String aiDisclosureJsonField;
        if (req.containsSyntheticMedia() != null) {
            boolean flag = Boolean.TRUE.equals(req.containsSyntheticMedia());
            aiDisclosureRule = "EXPLICIT USER SETTING: set `containsSyntheticMedia`: " + flag;
            aiDisclosureJsonField = ", containsSyntheticMedia:" + flag;
        } else {
            aiDisclosureRule = "EXPLICIT `containsSyntheticMedia` boolean (MANDATORY — NEVER omit!): set `true` if the video contains photorealistic AI humans/officers/military/real-world scenes or AI music as the main focus; set `false` if purely stylized 2D cartoon / chalkboard / Vox archival paper / flat infographic graphics";
            aiDisclosureJsonField = ", containsSyntheticMedia:<true|false>";
        }
        String seoChecklist;
        if (onlyInstagram) {
            seoChecklist = "0) FIRST read `AGENTS.md` / `FLOW_AGENTS.md` in your workspace to lock the exact channel Brand Name, Handle, Disclaimer (if required), and policy rules (ZERO legacy brand handles!).\n"
                    + "1) Punchy Instagram Hook Line (<=70 chars, honest curiosity/value, NO #shorts, NO < or >, no broken trailing commas)\n"
                    + "2) Mobile-Style Instagram Caption (<=1,800 chars: 2-line scroll-stopping hook, key highlights, Save + Share + Comment + Follow CTA — never 'Subscribe' — and 4-6 laser-targeted niche hashtags ending with channel brand hashtag)\n"
                    + "3) Keep language clean Hindi/Hinglish matching the voiceover (Social Studio publishes to BOTH Reels tab + Main Grid with share_to_feed=true & hero cover frame automatically)\n";
        } else if (isLongVideo) {
            seoChecklist = "0) FIRST read `FLOW_AGENTS.md` / `AGENTS.md` in your workspace to enforce the exact channel Brand Lock (ZERO legacy brand names/handles!), mandatory 2-line Independent Disclaimer (for career/govt/educational channels), exact verified official URLs & figures (NO exaggerated clickbait salaries/promises), and Green-$ brand-safe language (avoid Scam/Fraud/Murder/Suicide trigger words in titles).\n"
                    + "1) High-CTR YouTube Long-Form Title (<=90 chars, compelling factual curiosity hook, NO '<' or '>', NO broken trailing commas or stray '#', STRICTLY NO #shorts / #short)\n"
                    + "2) Full YouTube Long-Form SEO Description (strong 2-line hook, topic/story summary, Chapter Timestamps starting at 00:00 if multi-scene, verified official portal references if applicable, Like + Comment + Subscribe CTA, exact channel Disclaimer at bottom, and STRICTLY 4-6 clean niche #hashtags ending with channel brand hashtag — NEVER copy a Shorts 'Related Video' line, NEVER dump keyword walls, STRICTLY NO #shorts or #kids tags"
                    + (includesInstagram ? ", <=1,900 chars total so it fits Instagram cleanly" : "") + ")\n"
                    + "3) 12-15 high-search YouTube SEO `tags` (mix of Hindi, Hinglish, and English keywords without '#', NO 'shorts' tag, NO '#kids'/'kidscartoon' tags)\n"
                    + "4) Accurate YouTube `categoryId` ('27' Education for exams/careers/tutorials/math, '1' Film & Animation or '24' Entertainment for animated stories — NEVER leave '22' People & Blogs unless truly a vlog!), `defaultLanguage` ('hi' for Hindi/Hinglish or 'en'), `madeForKids`: false, and " + aiDisclosureRule + "\n";
        } else {
            seoChecklist = "0) FIRST read `AGENTS.md` / `FLOW_AGENTS.md` in your workspace to enforce the exact channel Brand Lock (ZERO legacy brand names/handles!), mandatory 2-line Independent Disclaimer (for career/govt/educational channels), honest verified figures (NO exaggerated clickbait), and Green-$ brand-safe wording.\n"
                    + "1) High-CTR curiosity/hook Title (<=70 chars, NO '<' or '>', NO broken trailing commas or stray '#', max 1 #shorts tag for YouTube Shorts — Instagram auto-strips #shorts)\n"
                    + "2) Clean YPP-Safe SEO Description/Caption (strong 2-line hook, key takeaways, Comment/Subscribe CTA, exact channel Disclaimer at bottom, and STRICTLY 4-6 focused niche #hashtags ending with channel brand hashtag — NEVER 10-15 spam hashtags, NEVER keyword-stuffing walls, ZERO #kids/#kidscartoon tags"
                    + (includesInstagram ? ", <=1,900 chars total so it fits Instagram Reels cleanly" : "") + ")\n"
                    + "3) 12-15 high-search YouTube SEO `tags` (mix of Hindi, Hinglish, and English keywords without '#', ZERO 'kids'/'kidscartoon' tags)\n"
                    + "4) Accurate YouTube `categoryId` ('27' Education for exams/careers/math/tutorials, '1' Film & Animation or '24' Entertainment for animated stories — NEVER '22' People & Blogs!), `defaultLanguage` ('hi' for Hindi/Hinglish or 'en'), `madeForKids`: false, and " + aiDisclosureRule + "\n";
        }
        String linkReminder = isLongVideo
                ? "Reply ONLY with the final Title, Description/Caption, Tags, Category, AI Disclosure (containsSyntheticMedia), and live video link(s) (youtube.com/watch?v=... — NOT a Shorts link)."
                : "Reply ONLY with the final Title, Description/Caption, Tags, Category, AI Disclosure (containsSyntheticMedia), and live post link(s).";
        String publishAction = validAccountIds.isEmpty()
                ? "Prepare a FULL YPP-policy-safe viral SEO package for " + String.join(", ", targetPlatforms) + ":\n"
                  + seoChecklist
                  + "and proceed with uploading using your configured channel tools."
                : "Create a FULL YPP-policy-safe viral SEO package for " + String.join(", ", targetPlatforms) + ":\n"
                  + seoChecklist
                  + "Then trigger the upload via POST https://studio.rivaanshprep.com/api/media/" + media.getId()
                  + "/publish with header 'Authorization: Bearer $CONNECTOR_TOKEN' and JSON body "
                  + "{socialAccountIds:" + validAccountIds + ", title, caption, tags, categoryId, defaultLanguage, madeForKids:false"
                  + aiDisclosureJsonField
                  + scheduleField + ", visibility:\"" + visibility
                  + "\"}. " + linkReminder;

        String chatPrompt = promptSafetyService.wrapForSafeExecution(
                "UPLOAD VIDEO TASK:\n"
                        + "- Media ID: " + media.getId() + "\n"
                        + "- Video Format: " + (isLongVideo ? "LONG-FORM WIDESCREEN VIDEO (16:9 / >3m — NEVER treat as YouTube Shorts, ZERO #shorts)" : "SHORT-FORM VERTICAL REEL/SHORT (9:16)") + "\n"
                        + "- File: " + media.getLocalFilePath() + " (" + media.getResolution() + ", " + media.getDurationSec() + "s)\n"
                        + "- Google Drive Review URL: " + (videoUrl != null ? videoUrl : "N/A") + "\n"
                        + "- Selected Platforms: " + String.join(", ", targetPlatforms) + "\n"
                        + "- Target Accounts: " + String.join("; ", targetLabels) + "\n"
                        + "- Visibility: " + visibility + "\n"
                        + (scheduledIso != null ? "- Scheduled Publish Time (UTC ISO-8601): " + scheduledIso + "\n" : "")
                        + "- User Request: " + req.prompt().trim() + "\n\n"
                        + publishAction
        );

        boolean dispatched = false;
        if (connectorHubService.getStatus().online() && conv.getRunState() != UserConversation.RunState.RUNNING) {
            conv.setRunState(UserConversation.RunState.RUNNING);
            conversationRepository.save(conv);
            connectorHubService.markTurnStarted(conv.getAgyConversationId(), "Preparing upload...");
            String videoModel = videoConv.getModel() != null && !videoConv.getModel().isBlank()
                    ? videoConv.getModel()
                    : "gemini-helium-xhigh";
            java.util.Map<String, Object> payload = new java.util.LinkedHashMap<>();
            payload.put("type", "chat.send");
            payload.put("requestId", requestId);
            payload.put("conversationId", conv.getAgyConversationId());
            payload.put("prompt", chatPrompt);
            payload.put("executionMode", videoConv.getExecutionMode() != null ? videoConv.getExecutionMode() : conv.getExecutionMode());
            payload.put("model", conv.getModel() != null ? conv.getModel() : "");
            payload.put("promptHubMode", usePromptHub);
            payload.put("autoRoute", usePromptHub);
            if (usePromptHub) {
                payload.put("baseVideoConversationId", baseVideoAgyId);
                payload.put("videoModel", videoModel);
                payload.put("analyzeConversationId", isFlowMedia ? ("flow-analyze-" + rawBaseId) : ("analyze-" + baseVideoAgyId));
                if (isFlowMedia) {
                    payload.put("flowMode", true);
                }
            }
            dispatched = connectorHubService.sendToConnector(payload);
            if (!dispatched) {
                conv.setRunState(UserConversation.RunState.IDLE);
                conversationRepository.save(conv);
            }
        }

        return Map.of(
                "conversationId", conv.getId(),
                "dispatchedToChat", dispatched,
                "requestId", requestId,
                "jobs", List.of()
        );
    }

    private void emitChatMessage(UserConversation conv, ChatMessage msg) {
        sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.message", Map.of(
                "conversationId", conv.getId(),
                "agyConversationId", conv.getAgyConversationId(),
                "id", msg.getId(),
                "role", msg.getRole().name(),
                "content", msg.getContent(),
                "mediaAssetId", msg.getMediaAssetId() != null ? msg.getMediaAssetId() : "",
                "createdAt", msg.getCreatedAt().toString()
        ));
    }

    @PostMapping("/media/{mediaId}/publish")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public List<PublishJobDto> publishNow(
            @AuthenticationPrincipal User user,
            @PathVariable String mediaId,
            @Valid @RequestBody PublishRequest req
    ) {
        MediaAsset media = mediaAssetRepository.findById(mediaId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Video not found"));
        if (user.getRole() != User.Role.ADMIN && !media.getUser().getId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied to video");
        }
        if (media.getSyncStatus() != MediaAsset.SyncStatus.READY) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Video is not synced to Google Drive yet");
        }

        List<PublishJobDto> created = new ArrayList<>();
        for (String accId : req.socialAccountIds()) {
            SocialAccount account = socialAccountRepository.findById(accId)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Social account not found: " + accId));
            // Strict per-user isolation: users can only publish to their own connected accounts
            if (!account.getUser().getId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Cannot publish to another user's social account");
            }

            PublishJob job = new PublishJob();
            job.setMediaAsset(media);
            job.setSocialAccount(account);
            job.setTitle(req.title() != null ? req.title().trim() : "New Video");
            String bodyCaption = req.caption() != null && !req.caption().isBlank()
                    ? req.caption().trim()
                    : (req.description() != null ? req.description().trim() : "");
            job.setCaption(bodyCaption);

            List<String> mergedTags = new ArrayList<>();
            if (req.tags() != null) mergedTags.addAll(req.tags());
            if (req.hashtags() != null) mergedTags.addAll(req.hashtags());
            String cleanTagsCsv = mergedTags.stream()
                    .filter(t -> t != null && !t.isBlank())
                    .map(t -> t.trim().replaceFirst("^#+", ""))
                    .filter(t -> !t.isBlank())
                    .distinct()
                    .reduce((a, b) -> a + "," + b)
                    .orElse(null);
            job.setTags(cleanTagsCsv);
            String defaultCategoryId = (SocialAccount.SCOPE_FLOW.equals(media.resolveStudioScope())
                    && SocialPublishService.isLongFormVideo(media)) ? "1" : "27";
            job.setCategoryId(req.categoryId() != null && !req.categoryId().isBlank()
                    ? req.categoryId().trim()
                    : defaultCategoryId);
            job.setDefaultLanguage(req.defaultLanguage() != null && !req.defaultLanguage().isBlank() ? req.defaultLanguage().trim() : "hi");
            job.setMadeForKids(req.madeForKids() != null ? req.madeForKids() : Boolean.FALSE);
            job.setContainsSyntheticMedia(req.containsSyntheticMedia() != null ? req.containsSyntheticMedia() : Boolean.FALSE);
            job.setScheduledAt(req.scheduledAt());
            job.setVisibility(req.visibility() != null ? req.visibility() : PublishJob.Visibility.PUBLIC);
            job.setStatus(PublishJob.Status.QUEUED);
            PublishJob saved = publishJobRepository.save(job);

            publishService.executeJobAsync(saved.getId());
            created.add(PublishJobDto.from(saved));
        }
        return created;
    }

    @GetMapping("/publish-jobs")
    public List<PublishJobDto> listJobs(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) String conversationId,
            @RequestParam(required = false) String userId
    ) {
        String targetUserId = user.getId();
        if (userId != null && !userId.isBlank() && !userId.trim().equals(user.getId())) {
            if (user.getRole() != User.Role.ADMIN) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can view another user's publish jobs");
            }
            targetUserId = userId.trim();
        }
        if (conversationId != null && !conversationId.isBlank()) {
            UserConversation conv = resolveConversationByAgyOrDbId(conversationId.trim());
            if (conv == null) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Conversation not found");
            }
            if (!conv.getUser().getId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
            }
            targetUserId = conv.getUser().getId();
        }
        List<PublishJob> jobs = publishJobRepository.findBySocialAccountUserIdOrderByCreatedAtDesc(targetUserId);
        return jobs.stream().map(PublishJobDto::from).toList();
    }

    /**
     * 1-click Web UI endpoint to upload/update a custom YouTube thumbnail (JPEG/PNG <= 2 MB)
     * on any live or scheduled YouTube PublishJob.
     */
    @PostMapping(value = "/publish-jobs/{id}/thumbnail", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> uploadPublishJobThumbnail(
            @AuthenticationPrincipal User user,
            @PathVariable String id,
            @RequestParam("file") MultipartFile file
    ) {
        PublishJob job = publishJobRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Publish job not found"));
        if (!job.getSocialAccount().getUser().getId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        if (job.getSocialAccount().getPlatform() != SocialAccount.Platform.YOUTUBE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Custom thumbnail upload is supported for YouTube jobs only");
        }
        if (job.getPlatformPostId() == null || job.getPlatformPostId().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Video does not have a YouTube video ID yet");
        }
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please select a JPG or PNG thumbnail image");
        }
        try {
            return publishService.uploadCustomYouTubeThumbnail(
                    job.getSocialAccount(),
                    job.getPlatformPostId(),
                    job,
                    file.getBytes(),
                    file.getContentType()
            );
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, e.getMessage());
        }
    }

    /**
     * Sanctioned JSON endpoint (used by the workspace-jailed local worker proxy and direct API callers)
     * to upload/replace a custom YouTube thumbnail (JPEG/PNG <= 2 MB) on an existing live or scheduled
     * YouTube video. Strictly isolates each user/studioScope to their own connected YouTube channel.
     */
    @PostMapping("/youtube/thumbnail")
    public Map<String, Object> uploadYouTubeThumbnailJson(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody YouTubeThumbnailRequest req
    ) {
        byte[] imageBytes;
        try {
            String rawB64 = req.imageBase64().trim();
            int commaIdx = rawB64.indexOf(',');
            if (rawB64.startsWith("data:") && commaIdx > 0) {
                rawB64 = rawB64.substring(commaIdx + 1);
            }
            imageBytes = Base64.getDecoder().decode(rawB64.replaceAll("\\s+", ""));
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid base64 image data");
        }

        PublishJob matchedJob = null;
        SocialAccount ytAccount = null;
        String youtubeVideoId = req.youtubeVideoId() != null ? req.youtubeVideoId().trim() : "";

        if (req.publishJobId() != null && !req.publishJobId().isBlank()) {
            matchedJob = publishJobRepository.findById(req.publishJobId().trim())
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Publish job not found"));
            if (!matchedJob.getSocialAccount().getUser().getId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
            }
            ytAccount = matchedJob.getSocialAccount();
            if (youtubeVideoId.isBlank() && matchedJob.getPlatformPostId() != null) {
                youtubeVideoId = matchedJob.getPlatformPostId().trim();
            }
        } else {
            User targetOwner = user;
            String inferredScope = null;
            if (req.conversationId() != null && !req.conversationId().isBlank()) {
                UserConversation conv = resolveConversationByAgyOrDbId(req.conversationId().trim());
                if (conv == null) {
                    throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Conversation not found");
                }
                if (!conv.getUser().getId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
                    throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
                }
                targetOwner = conv.getUser();
                String agyId = conv.getAgyConversationId();
                if (agyId != null && agyId.startsWith("flow-")) {
                    inferredScope = SocialAccount.SCOPE_FLOW;
                } else {
                    inferredScope = SocialAccount.SCOPE_MOTION;
                }
            }
            String targetScope = (req.studioScope() != null && !req.studioScope().isBlank())
                    ? SocialAccount.normalizeScope(req.studioScope())
                    : (inferredScope != null ? inferredScope : SocialAccount.SCOPE_MOTION);

            List<PublishJob> userJobs = publishJobRepository.findBySocialAccountUserIdOrderByCreatedAtDesc(targetOwner.getId());
            if (!youtubeVideoId.isBlank()) {
                final String targetVid = youtubeVideoId;
                matchedJob = userJobs.stream()
                        .filter(j -> j.getSocialAccount().getPlatform() == SocialAccount.Platform.YOUTUBE
                                && targetVid.equals(j.getPlatformPostId()))
                        .findFirst()
                        .orElse(null);
            } else {
                // Auto-pick the latest PUBLISHED/SCHEDULED YouTube job matching this studioScope (fallback: latest YT job)
                matchedJob = userJobs.stream()
                        .filter(j -> j.getSocialAccount().getPlatform() == SocialAccount.Platform.YOUTUBE
                                && j.getStatus() == PublishJob.Status.PUBLISHED
                                && j.getPlatformPostId() != null && !j.getPlatformPostId().isBlank()
                                && targetScope.equals(j.getSocialAccount().getStudioScope()))
                        .findFirst()
                        .orElseGet(() -> userJobs.stream()
                                .filter(j -> j.getSocialAccount().getPlatform() == SocialAccount.Platform.YOUTUBE
                                        && j.getStatus() == PublishJob.Status.PUBLISHED
                                        && j.getPlatformPostId() != null && !j.getPlatformPostId().isBlank())
                                .findFirst()
                                .orElse(null));
                if (matchedJob != null) {
                    youtubeVideoId = matchedJob.getPlatformPostId().trim();
                }
            }

            if (matchedJob != null) {
                ytAccount = matchedJob.getSocialAccount();
            } else if (!youtubeVideoId.isBlank()) {
                List<SocialAccount> accounts = socialAccountRepository.findByUserId(targetOwner.getId());
                ytAccount = accounts.stream()
                        .filter(a -> a.getPlatform() == SocialAccount.Platform.YOUTUBE
                                && targetScope.equals(a.getStudioScope()))
                        .findFirst()
                        .orElseGet(() -> accounts.stream()
                                .filter(a -> a.getPlatform() == SocialAccount.Platform.YOUTUBE)
                                .findFirst()
                                .orElse(null));
            }
        }

        if (ytAccount == null || youtubeVideoId.isBlank()) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_FOUND,
                    "No published or scheduled YouTube video found for this channel. Upload or schedule the video on YouTube first, or pass youtubeVideoId."
            );
        }

        try {
            return publishService.uploadCustomYouTubeThumbnail(
                    ytAccount,
                    youtubeVideoId,
                    matchedJob,
                    imageBytes,
                    req.contentType()
            );
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, e.getMessage());
        }
    }

    /**
     * Sanctioned read-only YouTube Video Info endpoint (YouTube Data API v3 + oEmbed fallback)
     * used by the worker's `studio-yt-inspect` CLI to fetch exact title, channel, full description,
     * parsed chapters, tags, duration, and stats with 0 credits and zero anti-bot friction.
     */
    @GetMapping("/youtube/video-info")
    public Map<String, Object> inspectYouTubeVideo(
            @AuthenticationPrincipal User user,
            @RequestParam("videoId") String videoId,
            @RequestParam(name = "conversationId", required = false) String conversationId,
            @RequestParam(name = "studioScope", required = false) String studioScope
    ) {
        User targetOwner = user;
        String inferredScope = null;
        if (conversationId != null && !conversationId.isBlank()) {
            UserConversation conv = resolveConversationByAgyOrDbId(conversationId.trim());
            if (conv != null && (conv.getUser().getId().equals(user.getId()) || user.getRole() == User.Role.ADMIN)) {
                targetOwner = conv.getUser();
                String agyId = conv.getAgyConversationId();
                inferredScope = (agyId != null && agyId.startsWith("flow-"))
                        ? SocialAccount.SCOPE_FLOW
                        : SocialAccount.SCOPE_MOTION;
            }
        }
        String targetScope = (studioScope != null && !studioScope.isBlank())
                ? SocialAccount.normalizeScope(studioScope)
                : (inferredScope != null ? inferredScope : SocialAccount.SCOPE_MOTION);

        SocialAccount ytAccount = null;
        if (targetOwner != null) {
            List<SocialAccount> userAccounts = socialAccountRepository.findByUserId(targetOwner.getId());
            ytAccount = userAccounts.stream()
                    .filter(a -> a.getPlatform() == SocialAccount.Platform.YOUTUBE
                            && targetScope.equals(a.getStudioScope()))
                    .findFirst()
                    .orElseGet(() -> userAccounts.stream()
                            .filter(a -> a.getPlatform() == SocialAccount.Platform.YOUTUBE)
                            .findFirst()
                            .orElse(null));
        }
        if (ytAccount == null) {
            // Public read-only videos.list metadata can use any connected studio YouTube OAuth token cleanly
            ytAccount = socialAccountRepository.findAll().stream()
                    .filter(a -> a.getPlatform() == SocialAccount.Platform.YOUTUBE)
                    .findFirst()
                    .orElse(null);
        }

        try {
            return publishService.inspectYouTubeVideo(ytAccount, videoId);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
    }

    private UserConversation resolveConversationByAgyOrDbId(String idOrAgyId) {
        return conversationRepository.findByAgyConversationId(idOrAgyId)
                .orElseGet(() -> conversationRepository.findById(idOrAgyId).orElse(null));
    }

    @PostMapping("/publish-jobs/{id}/retry")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public PublishJobDto retryJob(@AuthenticationPrincipal User user, @PathVariable String id) {
        PublishJob job = publishJobRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Publish job not found"));
        if (!job.getSocialAccount().getUser().getId().equals(user.getId()) && user.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        job.setRetryCount(job.getRetryCount() + 1);
        job.setStatus(PublishJob.Status.QUEUED);
        job.setErrorMessage(null);
        PublishJob saved = publishJobRepository.save(job);
        publishService.executeJobAsync(saved.getId());
        return PublishJobDto.from(saved);
    }

    private boolean isVideoConversation(UserConversation conv) {
        if (conv == null) return false;
        String agyId = conv.getAgyConversationId();
        if (agyId != null && (agyId.startsWith("analyze-") || agyId.startsWith("prompt-eng-")
                || agyId.startsWith("flow-analyze-") || agyId.startsWith("flow-prompt-"))) {
            return false;
        }
        String type = conv.getChatType();
        return type == null || type.isBlank()
                || "VIDEO".equalsIgnoreCase(type)
                || "FLOW_VIDEO".equalsIgnoreCase(type);
    }

    private UserConversation findVideoConversationForUser(String userId) {
        if (userId == null || userId.isBlank()) return null;
        return conversationRepository.findByUserIdOrderByLinkedAtDesc(userId).stream()
                .filter(this::isVideoConversation)
                .findFirst()
                .orElse(null);
    }
}
