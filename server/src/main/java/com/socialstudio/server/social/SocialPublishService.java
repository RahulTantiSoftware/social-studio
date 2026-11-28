package com.socialstudio.server.social;

import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.PublishJob;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.media.GoogleDriveStorageService;
import com.socialstudio.server.media.R2StorageService;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.PublishJobRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;

@Service
public class SocialPublishService {

    private static final Logger log = LoggerFactory.getLogger(SocialPublishService.class);

    private final PublishJobRepository publishJobRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final SocialOAuthService oauthService;
    private final R2StorageService r2StorageService;
    private final GoogleDriveStorageService googleDriveStorageService;
    private final SseHubService sseHubService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public SocialPublishService(
            PublishJobRepository publishJobRepository,
            ChatMessageRepository chatMessageRepository,
            SocialOAuthService oauthService,
            R2StorageService r2StorageService,
            GoogleDriveStorageService googleDriveStorageService,
            SseHubService sseHubService,
            ObjectMapper objectMapper
    ) {
        this.publishJobRepository = publishJobRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.oauthService = oauthService;
        this.r2StorageService = r2StorageService;
        this.googleDriveStorageService = googleDriveStorageService;
        this.sseHubService = sseHubService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(30)).build();
    }

    @Async
    public void executeJobAsync(String jobId) {
        PublishJob job = publishJobRepository.findById(jobId).orElse(null);
        if (job == null) return;

        try {
            updateStatus(job, PublishJob.Status.UPLOADING, null, null, null);
            SocialAccount account = job.getSocialAccount();
            MediaAsset media = job.getMediaAsset();
            String accessToken = oauthService.getValidAccessToken(account);

            switch (account.getPlatform()) {
                case YOUTUBE -> publishToYouTube(job, media, accessToken);
                case INSTAGRAM -> publishToInstagram(job, media, account.getPlatformAccountId(), accessToken);
                case FACEBOOK -> publishToFacebook(job, media, account.getPlatformAccountId(), accessToken);
                case GOOGLE_DRIVE -> throw new IllegalStateException("Google Drive is cloud storage, not a social publishing target");
            }
        } catch (Exception e) {
            log.error("Publish job {} failed: {}", jobId, e.getMessage());
            updateStatus(job, PublishJob.Status.FAILED, null, null, e.getMessage());
        }
    }

    private void publishToYouTube(PublishJob job, MediaAsset media, String accessToken) throws Exception {
        byte[] videoBytes;
        if (GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())) {
            String fileId = GoogleDriveStorageService.extractFileId(media.getR2VideoKey());
            SocialAccount driveAcc = googleDriveStorageService.findDriveAccount(media.getUser().getId())
                    .orElseThrow(() -> new IllegalStateException("Google Drive account is not connected for this user"));
            videoBytes = googleDriveStorageService.downloadBytes(driveAcc, fileId);
        } else {
            if (!r2StorageService.isConfigured() || media.getR2VideoKey() == null) {
                throw new IllegalStateException("Video storage is not ready");
            }
            videoBytes = r2StorageService.getS3Client().getObjectAsBytes(
                    GetObjectRequest.builder()
                            .bucket(r2StorageService.getBucket())
                            .key(media.getR2VideoKey())
                            .build()
            ).asByteArray();
        }

        String privacy = job.getVisibility().name().toLowerCase();
        Map<String, Object> metadata = Map.of(
                "snippet", Map.of(
                        "title", job.getTitle() != null && !job.getTitle().isBlank() ? job.getTitle() : "New Video",
                        "description", job.getCaption() != null ? job.getCaption() : ""
                ),
                "status", Map.of("privacyStatus", privacy)
        );
        String metaJson = objectMapper.writeValueAsString(metadata);

        // Step 1: Initiate YouTube Resumable Upload session
        HttpRequest initReq = HttpRequest.newBuilder(
                        URI.create("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", "application/json; charset=UTF-8")
                .header("X-Upload-Content-Length", String.valueOf(videoBytes.length))
                .header("X-Upload-Content-Type", "video/mp4")
                .POST(HttpRequest.BodyPublishers.ofString(metaJson))
                .build();

        HttpResponse<String> initRes = httpClient.send(initReq, HttpResponse.BodyHandlers.ofString());
        if (initRes.statusCode() < 200 || initRes.statusCode() >= 300) {
            throw new IllegalStateException("YouTube upload init failed (" + initRes.statusCode() + "): " + initRes.body());
        }
        String uploadUrl = initRes.headers().firstValue("location")
                .orElseThrow(() -> new IllegalStateException("YouTube did not return resumable upload Location"));

        // Step 2: Upload MP4 bytes
        updateStatus(job, PublishJob.Status.PROCESSING, null, null, null);
        HttpRequest putReq = HttpRequest.newBuilder(URI.create(uploadUrl))
                .header("Content-Type", "video/mp4")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(videoBytes))
                .build();

        HttpResponse<String> putRes = httpClient.send(putReq, HttpResponse.BodyHandlers.ofString());
        if (putRes.statusCode() < 200 || putRes.statusCode() >= 300) {
            throw new IllegalStateException("YouTube video upload failed (" + putRes.statusCode() + "): " + putRes.body());
        }

        JsonNode body = objectMapper.readTree(putRes.body());
        String videoId = body.path("id").asString("");
        if (videoId.isBlank()) {
            throw new IllegalStateException("YouTube response missing video id");
        }
        updateStatus(job, PublishJob.Status.PUBLISHED, videoId, "https://www.youtube.com/watch?v=" + videoId, null);
    }

    private void publishToInstagram(PublishJob job, MediaAsset media, String igUserId, String accessToken) throws Exception {
        String signedVideoUrl = r2StorageService.presignGetUrl(media.getR2VideoKey(), Duration.ofHours(1));
        if (signedVideoUrl == null) {
            throw new IllegalStateException("Could not generate Cloudflare R2 video URL for Instagram");
        }

        String graphBase = oauthService.isDirectInstagramLoginConfigured()
                ? "https://graph.instagram.com/v21.0/"
                : "https://graph.facebook.com/v21.0/";

        String caption = buildCaption(job);
        String createForm = "media_type=REELS"
                + "&video_url=" + enc(signedVideoUrl)
                + "&caption=" + enc(caption)
                + "&access_token=" + enc(accessToken);

        JsonNode container = postForm(graphBase + igUserId + "/media", createForm);
        String creationId = container.path("id").asString("");
        if (creationId.isBlank()) {
            throw new IllegalStateException("Instagram container creation failed: " + container);
        }

        updateStatus(job, PublishJob.Status.PROCESSING, null, null, null);

        // Poll container status up to 2 minutes
        for (int attempt = 0; attempt < 24; attempt++) {
            Thread.sleep(5000);
            JsonNode statusNode = getJson(graphBase + creationId
                    + "?fields=status_code&access_token=" + enc(accessToken));
            String code = statusNode.path("status_code").asString("");
            if ("FINISHED".equalsIgnoreCase(code)) break;
            if ("ERROR".equalsIgnoreCase(code)) {
                throw new IllegalStateException("Instagram media processing failed: " + statusNode);
            }
        }

        String publishForm = "creation_id=" + enc(creationId) + "&access_token=" + enc(accessToken);
        JsonNode pubRes = postForm(graphBase + igUserId + "/media_publish", publishForm);
        String mediaId = pubRes.path("id").asString("");
        if (mediaId.isBlank()) {
            throw new IllegalStateException("Instagram publish failed: " + pubRes);
        }
        updateStatus(job, PublishJob.Status.PUBLISHED, mediaId, "https://www.instagram.com/", null);
    }

    private void publishToFacebook(PublishJob job, MediaAsset media, String pageId, String accessToken) throws Exception {
        String signedVideoUrl = r2StorageService.presignGetUrl(media.getR2VideoKey(), Duration.ofHours(1));
        if (signedVideoUrl == null) {
            throw new IllegalStateException("Could not generate Cloudflare R2 video URL for Facebook");
        }

        String form = "file_url=" + enc(signedVideoUrl)
                + "&title=" + enc(job.getTitle() != null ? job.getTitle() : "New Video")
                + "&description=" + enc(job.getCaption() != null ? job.getCaption() : "")
                + "&access_token=" + enc(accessToken);

        JsonNode res = postForm("https://graph.facebook.com/v21.0/" + pageId + "/videos", form);
        String videoId = res.path("id").asString("");
        if (videoId.isBlank()) {
            throw new IllegalStateException("Facebook video upload failed: " + res);
        }
        updateStatus(job, PublishJob.Status.PUBLISHED, videoId, "https://www.facebook.com/watch/?v=" + videoId, null);
    }

    private void updateStatus(
            PublishJob job,
            PublishJob.Status status,
            String postId,
            String postUrl,
            String error
    ) {
        job.setStatus(status);
        if (postId != null) job.setPlatformPostId(postId);
        if (postUrl != null) job.setPlatformPostUrl(postUrl);
        if (error != null) job.setErrorMessage(error);
        if (status == PublishJob.Status.PUBLISHED) job.setPublishedAt(Instant.now());
        PublishJob saved = publishJobRepository.save(job);

        sseHubService.sendToUserOrAdmin(saved.getSocialAccount().getUser().getId(), "publish.status", Map.of(
                "jobId", saved.getId(),
                "mediaAssetId", saved.getMediaAsset().getId(),
                "platform", saved.getSocialAccount().getPlatform().name(),
                "status", saved.getStatus().name(),
                "platformPostUrl", saved.getPlatformPostUrl() != null ? saved.getPlatformPostUrl() : "",
                "errorMessage", saved.getErrorMessage() != null ? saved.getErrorMessage() : ""
        ));

        // Post final PUBLISHED / FAILED update straight into the linked Chat!
        UserConversation conv = saved.getMediaAsset().getConversation();
        if (conv != null && (status == PublishJob.Status.PUBLISHED || status == PublishJob.Status.FAILED)) {
            ChatMessage updateMsg = new ChatMessage();
            updateMsg.setConversation(conv);
            updateMsg.setRole(ChatMessage.Role.ASSISTANT);
            updateMsg.setMediaAssetId(saved.getMediaAsset().getId());
            if (status == PublishJob.Status.PUBLISHED) {
                updateMsg.setContent("✅ Published to " + saved.getSocialAccount().getPlatform().name()
                        + " (" + saved.getSocialAccount().getAccountName() + "): " + saved.getPlatformPostUrl());
            } else {
                updateMsg.setContent("❌ Upload to " + saved.getSocialAccount().getPlatform().name()
                        + " failed: " + (saved.getErrorMessage() != null ? saved.getErrorMessage() : "Unknown error"));
            }
            ChatMessage savedMsg = chatMessageRepository.save(updateMsg);
            sseHubService.sendToUserOrAdmin(conv.getUser().getId(), "chat.message", Map.of(
                    "conversationId", conv.getId(),
                    "agyConversationId", conv.getAgyConversationId(),
                    "id", savedMsg.getId(),
                    "role", savedMsg.getRole().name(),
                    "content", savedMsg.getContent(),
                    "mediaAssetId", saved.getMediaAsset().getId(),
                    "createdAt", savedMsg.getCreatedAt().toString()
            ));
        }
    }

    private String buildCaption(PublishJob job) {
        String t = job.getTitle() != null ? job.getTitle().trim() : "";
        String c = job.getCaption() != null ? job.getCaption().trim() : "";
        if (t.isEmpty()) return c;
        if (c.isEmpty()) return t;
        return t + "\n\n" + c;
    }

    private JsonNode postForm(String url, String body) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
        return objectMapper.readTree(res.body());
    }

    private JsonNode getJson(String url) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).GET().build();
        HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
        return objectMapper.readTree(res.body());
    }

    private String enc(String v) {
        return URLEncoder.encode(v, StandardCharsets.UTF_8);
    }
}
