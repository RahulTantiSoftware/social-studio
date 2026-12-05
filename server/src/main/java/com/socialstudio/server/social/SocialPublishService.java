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
import com.socialstudio.server.repository.UserConversationRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class SocialPublishService {

    private static final Logger log = LoggerFactory.getLogger(SocialPublishService.class);

    private final PublishJobRepository publishJobRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final UserConversationRepository conversationRepository;
    private final SocialOAuthService oauthService;
    private final R2StorageService r2StorageService;
    private final GoogleDriveStorageService googleDriveStorageService;
    private final SseHubService sseHubService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public SocialPublishService(
            PublishJobRepository publishJobRepository,
            ChatMessageRepository chatMessageRepository,
            UserConversationRepository conversationRepository,
            SocialOAuthService oauthService,
            R2StorageService r2StorageService,
            GoogleDriveStorageService googleDriveStorageService,
            SseHubService sseHubService,
            ObjectMapper objectMapper
    ) {
        this.publishJobRepository = publishJobRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.conversationRepository = conversationRepository;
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
                case INSTAGRAM -> publishToInstagram(job, media, account, accessToken);
                case FACEBOOK -> publishToFacebook(job, media, account.getPlatformAccountId(), accessToken);
                case GOOGLE_DRIVE -> throw new IllegalStateException("Google Drive is cloud storage, not a social publishing target");
            }
        } catch (Exception e) {
            log.error("Publish job {} failed: {}", jobId, e.getMessage());
            updateStatus(job, PublishJob.Status.FAILED, null, null, e.getMessage());
        }
    }

    private byte[] loadVideoBytes(MediaAsset media) throws Exception {
        if (GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())) {
            String fileId = GoogleDriveStorageService.extractFileId(media.getR2VideoKey());
            var drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(media);
            if (drives.isEmpty()) {
                throw new IllegalStateException("Google Drive account is not connected for this user");
            }
            return googleDriveStorageService.downloadBytesWithFallback(drives, fileId);
        }
        if (!r2StorageService.isConfigured() || media.getR2VideoKey() == null) {
            throw new IllegalStateException("Video storage is not ready");
        }
        return r2StorageService.getS3Client().getObjectAsBytes(
                GetObjectRequest.builder()
                        .bucket(r2StorageService.getBucket())
                        .key(media.getR2VideoKey())
                        .build()
        ).asByteArray();
    }

    private void publishToYouTube(PublishJob job, MediaAsset media, String accessToken) throws Exception {
        byte[] videoBytes = loadVideoBytes(media);

        String privacy = job.getVisibility().name().toLowerCase();
        boolean isShort = "9:16".equals(media.getAspectRatio())
                || (media.getDurationSec() != null && media.getDurationSec() > 0 && media.getDurationSec() <= 60);

        String cleanTitle = sanitizeYouTubeText(
                job.getTitle() != null && !job.getTitle().isBlank() ? job.getTitle() : "New Video",
                100
        );
        String cleanDesc = sanitizeYouTubeText(job.getCaption() != null ? job.getCaption() : "", 4900);
        if (isShort && !cleanDesc.toLowerCase().contains("#shorts")) {
            cleanDesc = (cleanDesc.isBlank() ? "" : cleanDesc + "\n\n") + "#shorts";
        }
        List<String> ytTags = buildYouTubeTags(job.getTags(), cleanDesc, isShort);
        String categoryId = job.getCategoryId() != null && !job.getCategoryId().isBlank()
                ? job.getCategoryId().trim() : "27";
        String lang = job.getDefaultLanguage() != null && !job.getDefaultLanguage().isBlank()
                ? job.getDefaultLanguage().trim() : "hi";
        boolean madeForKids = Boolean.TRUE.equals(job.getMadeForKids());

        Map<String, Object> snippet = new LinkedHashMap<>();
        snippet.put("title", cleanTitle);
        snippet.put("description", cleanDesc);
        snippet.put("categoryId", categoryId);
        snippet.put("defaultLanguage", lang);
        snippet.put("defaultAudioLanguage", lang);
        if (!ytTags.isEmpty()) {
            snippet.put("tags", ytTags);
        }

        Map<String, Object> statusMap = new LinkedHashMap<>();
        boolean isScheduled = job.getScheduledAt() != null && job.getScheduledAt().isAfter(Instant.now().plusSeconds(60));
        if (isScheduled) {
            // YouTube Data API v3 requires privacyStatus="private" when publishAt is set
            statusMap.put("privacyStatus", "private");
            statusMap.put("publishAt", job.getScheduledAt().toString());
        } else {
            statusMap.put("privacyStatus", privacy);
        }
        statusMap.put("selfDeclaredMadeForKids", madeForKids);
        statusMap.put("embeddable", true);
        statusMap.put("publicStatsViewable", true);

        Map<String, Object> metadata = Map.of("snippet", snippet, "status", statusMap);
        String metaJson = objectMapper.writeValueAsString(metadata);

        // Step 1: Initiate YouTube Resumable Upload session
        HttpResponse<String> initRes = initYouTubeResumable(accessToken, videoBytes.length, metadata);
        // Auto-fallback if YouTube rejects tags (400 invalidTags): retry with safe ASCII tags
        if (initRes.statusCode() == 400 && initRes.body() != null && initRes.body().contains("invalidTags")) {
            log.warn("YouTube rejected tags for job {}; retrying with simplified ASCII tags", job.getId());
            snippet.put("tags", ytTags.stream()
                    .map(t -> t.replaceAll("[^a-zA-Z0-9 ]", "").replaceAll("\\s+", " ").trim())
                    .filter(t -> t.length() >= 2 && t.length() <= 30)
                    .distinct()
                    .limit(12)
                    .toList());
            initRes = initYouTubeResumable(accessToken, videoBytes.length, Map.of("snippet", snippet, "status", statusMap));
            if (initRes.statusCode() == 400 && initRes.body() != null && initRes.body().contains("invalidTags")) {
                snippet.remove("tags");
                initRes = initYouTubeResumable(accessToken, videoBytes.length, Map.of("snippet", snippet, "status", statusMap));
            }
        }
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

        // Step 3: Best-effort custom thumbnail upload from Drive (especially helpful for 16:9 videos)
        tryUploadYouTubeThumbnail(media, videoId, accessToken);

        String postUrl = isShort
                ? "https://www.youtube.com/shorts/" + videoId
                : "https://www.youtube.com/watch?v=" + videoId;
        updateStatus(job, PublishJob.Status.PUBLISHED, videoId, postUrl, null);
    }

    private void tryUploadYouTubeThumbnail(MediaAsset media, String videoId, String accessToken) {
        if (!GoogleDriveStorageService.isDriveKey(media.getR2ThumbKey())) return;
        try {
            String thumbFileId = GoogleDriveStorageService.extractFileId(media.getR2ThumbKey());
            var drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(media);
            if (drives.isEmpty() || thumbFileId == null) return;
            byte[] thumbBytes = googleDriveStorageService.downloadBytesWithFallback(drives, thumbFileId);
            if (thumbBytes == null || thumbBytes.length == 0) return;

            HttpRequest thumbReq = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=" + enc(videoId) + "&uploadType=media"))
                    .header("Authorization", "Bearer " + accessToken)
                    .header("Content-Type", "image/jpeg")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(thumbBytes))
                    .build();
            HttpResponse<String> thumbRes = httpClient.send(thumbReq, HttpResponse.BodyHandlers.ofString());
            if (thumbRes.statusCode() >= 300) {
                log.debug("YouTube custom thumbnail skipped for {} ({}): {}", videoId, thumbRes.statusCode(), thumbRes.body());
            }
        } catch (Exception e) {
            log.debug("YouTube custom thumbnail best-effort failed for {}: {}", videoId, e.getMessage());
        }
    }

    private static String sanitizeYouTubeText(String input, int maxLen) {
        if (input == null) return "";
        String cleaned = input.replace("<", "").replace(">", "").trim();
        if (cleaned.length() > maxLen) {
            cleaned = cleaned.substring(0, maxLen).trim();
        }
        return cleaned;
    }

    private static final Pattern HASHTAG_PATTERN = Pattern.compile("#([\\p{L}\\p{N}_]{2,40})");

    private HttpResponse<String> initYouTubeResumable(
            String accessToken,
            long contentLength,
            Map<String, Object> metadata
    ) throws Exception {
        String metaJson = objectMapper.writeValueAsString(metadata);
        HttpRequest initReq = HttpRequest.newBuilder(
                        URI.create("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", "application/json; charset=UTF-8")
                .header("X-Upload-Content-Length", String.valueOf(contentLength))
                .header("X-Upload-Content-Type", "video/mp4")
                .POST(HttpRequest.BodyPublishers.ofString(metaJson))
                .build();
        return httpClient.send(initReq, HttpResponse.BodyHandlers.ofString());
    }

    private static List<String> buildYouTubeTags(String csvTags, String description, boolean isShort) {
        Set<String> set = new LinkedHashSet<>();
        if (isShort) set.add("shorts");
        if (csvTags != null && !csvTags.isBlank()) {
            for (String raw : csvTags.split(",")) {
                String t = cleanTag(raw);
                if (t.length() >= 2 && t.length() <= 40) set.add(t);
            }
        }
        if (description != null && !description.isBlank()) {
            Matcher m = HASHTAG_PATTERN.matcher(description);
            while (m.find()) {
                String t = cleanTag(m.group(1));
                if (t.length() >= 2 && t.length() <= 40) set.add(t);
            }
        }
        // Respect YouTube's strict 500-char limit (multi-word tags add 2 quote chars + UTF-8 byte safety)
        List<String> result = new ArrayList<>();
        int totalCost = 0;
        for (String tag : set) {
            int utf8Bytes = tag.getBytes(StandardCharsets.UTF_8).length;
            int quotedCost = Math.max(tag.length(), utf8Bytes) + (tag.contains(" ") ? 2 : 0);
            int nextCost = quotedCost + (result.isEmpty() ? 0 : 1);
            if (totalCost + nextCost > 380) break;
            result.add(tag);
            totalCost += nextCost;
        }
        return result;
    }

    private static String cleanTag(String raw) {
        if (raw == null) return "";
        return raw.trim()
                .replaceFirst("^#+", "")
                .replaceAll("[<>\"'`|\\\\]", "")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private void publishToInstagram(PublishJob job, MediaAsset media, SocialAccount account, String accessToken) throws Exception {
        String igUserId = account.getPlatformAccountId();
        // Match exact Meta Graph host to the token type (IG* = Instagram Login API; EAA* = Facebook Login Graph API)
        boolean isDirectIgToken = accessToken != null && accessToken.startsWith("IG");
        String graphBase = (isDirectIgToken || (oauthService.isDirectInstagramLoginConfigured() && !isFacebookToken(accessToken)))
                ? "https://graph.instagram.com/v21.0/"
                : "https://graph.facebook.com/v21.0/";

        String caption = buildInstagramCaption(job);
        int thumbOffsetMs = (media.getDurationSec() != null && media.getDurationSec() > 0 && media.getDurationSec() <= 2)
                ? 500
                : 2000;
        String audioName = buildInstagramAudioName(account);
        String creationId = null;

        // Tier 1 (Primary in Production): Async HTTPS video_url pull (avoids Meta rupload.facebook.com 400 ProcessingFailedError on 40s+ Reels!)
        String publicVideoUrl = null;
        if (GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())) {
            publicVideoUrl = oauthService.buildSignedMetaMediaUrl(media.getId(), "video", 1800);
        } else if (r2StorageService.isConfigured() && media.getR2VideoKey() != null) {
            publicVideoUrl = r2StorageService.presignGetUrl(media.getR2VideoKey(), Duration.ofHours(1));
        }

        if (publicVideoUrl != null && !publicVideoUrl.isBlank()) {
            JsonNode container = createInstagramUrlContainer(
                    graphBase, igUserId, publicVideoUrl, caption, thumbOffsetMs, audioName, accessToken
            );
            creationId = container.path("id").asString("");
            if (creationId.isBlank()) {
                log.warn("Instagram async video_url container failed for job {}: {} — checking resumable fallback",
                        job.getId(), container);
                if (!GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())) {
                    throw new IllegalStateException("Instagram container creation failed: " + extractMetaError(container));
                }
            } else {
                log.info("Instagram Reels async video_url container created for job {} (id={})", job.getId(), creationId);
            }
        }

        // Tier 2 (Fallback for localhost dev or if async URL fetch couldn't initialize): Direct Resumable Binary Upload (HTTP/1.1)
        if (creationId == null || creationId.isBlank()) {
            byte[] videoBytes = loadVideoBytes(media);
            JsonNode container = createInstagramResumableContainer(
                    graphBase, igUserId, caption, thumbOffsetMs, audioName, accessToken
            );
            creationId = container.path("id").asString("");
            String uploadUri = container.path("uri").asString("https://rupload.facebook.com/ig-api-upload/v21.0/" + creationId);
            if (creationId.isBlank()) {
                throw new IllegalStateException("Instagram resumable container creation failed: " + extractMetaError(container));
            }
            HttpRequest uploadReq = HttpRequest.newBuilder(URI.create(uploadUri))
                    .version(HttpClient.Version.HTTP_1_1)
                    .timeout(Duration.ofMinutes(5))
                    .header("Authorization", "OAuth " + accessToken)
                    .header("offset", "0")
                    .header("file_size", String.valueOf(videoBytes.length))
                    .header("Content-Type", "application/octet-stream")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(videoBytes))
                    .build();
            HttpResponse<String> uploadRes = httpClient.send(uploadReq, HttpResponse.BodyHandlers.ofString());
            if (uploadRes.statusCode() >= 300) {
                throw new IllegalStateException("Instagram video upload failed (" + uploadRes.statusCode() + "): " + uploadRes.body());
            }
        }

        updateStatus(job, PublishJob.Status.PROCESSING, null, null, null);

        // Poll container status up to 4 minutes (48 x 5s) and NEVER call media_publish until FINISHED
        String lastStatusCode = "IN_PROGRESS";
        String lastStatusDetail = "";
        boolean readyToPublish = false;
        boolean alreadyPublished = false;
        for (int attempt = 0; attempt < 48; attempt++) {
            Thread.sleep(5000);
            JsonNode statusNode = getJson(graphBase + creationId
                    + "?fields=status_code,status&access_token=" + enc(accessToken));
            lastStatusCode = statusNode.path("status_code").asString("");
            lastStatusDetail = statusNode.path("status").asString("");
            if ("FINISHED".equalsIgnoreCase(lastStatusCode)) {
                readyToPublish = true;
                break;
            }
            if ("PUBLISHED".equalsIgnoreCase(lastStatusCode)) {
                alreadyPublished = true;
                break;
            }
            if ("ERROR".equalsIgnoreCase(lastStatusCode) || "EXPIRED".equalsIgnoreCase(lastStatusCode)) {
                throw new IllegalStateException("Instagram media processing failed (" + lastStatusCode + "): "
                        + (!lastStatusDetail.isBlank() ? lastStatusDetail : statusNode.toString()));
            }
        }

        if (!readyToPublish && !alreadyPublished) {
            throw new IllegalStateException(
                    "Instagram is still processing this Reel after 4 minutes (status=" + lastStatusCode + "). Please retry."
            );
        }

        String mediaId = creationId;
        if (!alreadyPublished) {
            String publishForm = "creation_id=" + enc(creationId) + "&access_token=" + enc(accessToken);
            JsonNode pubRes = postForm(graphBase + igUserId + "/media_publish", publishForm);
            mediaId = pubRes.path("id").asString("");
            if (mediaId.isBlank()) {
                throw new IllegalStateException("Instagram publish failed: " + extractMetaError(pubRes));
            }
        }

        String permalink = fetchInstagramPermalink(graphBase, mediaId, accessToken, account.getAccountName());
        updateStatus(job, PublishJob.Status.PUBLISHED, mediaId, permalink, null);
    }

    private JsonNode createInstagramUrlContainer(
            String graphBase,
            String igUserId,
            String videoUrl,
            String caption,
            int thumbOffsetMs,
            String audioName,
            String accessToken
    ) throws Exception {
        String baseForm = "media_type=REELS"
                + "&video_url=" + enc(videoUrl)
                + "&share_to_feed=true"
                + "&thumb_offset=" + thumbOffsetMs
                + "&caption=" + enc(caption)
                + "&access_token=" + enc(accessToken);
        if (audioName != null && !audioName.isBlank()) {
            JsonNode withAudio = postForm(graphBase + igUserId + "/media", baseForm + "&audio_name=" + enc(audioName));
            if (!withAudio.path("id").asString("").isBlank()) {
                return withAudio;
            }
            // Retry once cleanly without audio_name if Meta rejects audio_name for this account type
            log.debug("Retrying Instagram URL container without audio_name: {}", withAudio);
        }
        return postForm(graphBase + igUserId + "/media", baseForm);
    }

    private JsonNode createInstagramResumableContainer(
            String graphBase,
            String igUserId,
            String caption,
            int thumbOffsetMs,
            String audioName,
            String accessToken
    ) throws Exception {
        String baseForm = "media_type=REELS"
                + "&upload_type=resumable"
                + "&share_to_feed=true"
                + "&thumb_offset=" + thumbOffsetMs
                + "&caption=" + enc(caption)
                + "&access_token=" + enc(accessToken);
        if (audioName != null && !audioName.isBlank()) {
            JsonNode withAudio = postForm(graphBase + igUserId + "/media", baseForm + "&audio_name=" + enc(audioName));
            if (!withAudio.path("id").asString("").isBlank()) {
                return withAudio;
            }
        }
        return postForm(graphBase + igUserId + "/media", baseForm);
    }

    private String fetchInstagramPermalink(String graphBase, String mediaId, String accessToken, String accountName) {
        try {
            JsonNode info = getJson(graphBase + mediaId + "?fields=permalink,shortcode&access_token=" + enc(accessToken));
            String permalink = info.path("permalink").asString("");
            if (!permalink.isBlank()) return permalink;
            String shortcode = info.path("shortcode").asString("");
            if (!shortcode.isBlank()) return "https://www.instagram.com/reel/" + shortcode + "/";
        } catch (Exception e) {
            log.debug("Could not fetch Instagram permalink for {}: {}", mediaId, e.getMessage());
        }
        String handle = accountName != null ? accountName.replaceFirst("^@", "").trim() : "";
        return !handle.isBlank() ? "https://www.instagram.com/" + handle + "/reels/" : "https://www.instagram.com/";
    }

    private static boolean isFacebookToken(String token) {
        return token != null && token.startsWith("EAA");
    }

    private static String buildInstagramAudioName(SocialAccount account) {
        if (account == null || account.getAccountName() == null) return "";
        String clean = account.getAccountName().replaceFirst("^@", "").replaceAll("[^a-zA-Z0-9._ -]", "").trim();
        if (clean.isBlank()) return "";
        String label = clean + " - Original Audio";
        return label.length() > 60 ? label.substring(0, 60).trim() : label;
    }

    private static String extractMetaError(JsonNode node) {
        if (node == null) return "Unknown Meta API error";
        JsonNode err = node.path("error");
        if (!err.isMissingNode() && !err.isNull()) {
            String msg = err.path("error_user_msg").asString("");
            if (msg.isBlank()) msg = err.path("message").asString("");
            int code = err.path("code").asInt(0);
            int sub = err.path("error_subcode").asInt(0);
            if (!msg.isBlank()) {
                return msg + (code > 0 ? " (code=" + code + (sub > 0 ? ", subcode=" + sub : "") + ")" : "");
            }
        }
        return node.toString();
    }

    /**
     * Formats an Instagram-native Reels caption following Meta best practices:
     * - Strips YouTube-only tags (#shorts, #ytshorts, #youtubeshorts)
     * - Avoids duplicate title if caption already begins with it
     * - Caps hashtags at 30 (Instagram hard API limit) and caption length at 2,200 chars
     */
    public static String buildInstagramCaption(PublishJob job) {
        String raw = buildCaptionStatic(job != null ? job.getTitle() : null, job != null ? job.getCaption() : null);
        // Strip YouTube-only tags that hurt Instagram Reels quality
        String cleaned = raw.replaceAll("(?i)(?:^|\\s)#(?:shorts|ytshorts|youtubeshorts)\\b", " ")
                .replaceAll("[ \\t]{2,}", " ")
                .replaceAll(" *\\n *", "\n")
                .trim();

        // Enforce Instagram's hard limit of 30 hashtags (deduplicated)
        Matcher m = HASHTAG_PATTERN.matcher(cleaned);
        StringBuffer sb = new StringBuffer();
        Set<String> seenTags = new LinkedHashSet<>();
        while (m.find()) {
            String lower = m.group(1).toLowerCase();
            if (seenTags.size() < 30 && seenTags.add(lower)) {
                m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
            } else {
                m.appendReplacement(sb, "");
            }
        }
        m.appendTail(sb);
        cleaned = sb.toString()
                .replaceAll("[ \\t]{2,}", " ")
                .replaceAll("\\n{3,}", "\n\n")
                .trim();

        // Enforce Instagram's hard 2,200-character caption limit cleanly
        if (cleaned.length() > 2180) {
            int cut = cleaned.lastIndexOf('\n', 2180);
            if (cut < 1800) cut = cleaned.lastIndexOf(' ', 2180);
            if (cut < 1800) cut = 2180;
            cleaned = cleaned.substring(0, cut).trim();
        }
        return cleaned;
    }

    private static String buildCaptionStatic(String title, String caption) {
        String t = title != null ? title.trim() : "";
        String c = caption != null ? caption.trim() : "";
        if (t.isEmpty()) return c;
        if (c.isEmpty()) return t;
        String tClean = t.replaceAll("(?i)#shorts\\b", "").trim();
        if (!tClean.isEmpty() && c.toLowerCase().startsWith(tClean.toLowerCase())) {
            return c;
        }
        return tClean.isEmpty() ? c : tClean + "\n\n" + c;
    }

    private void publishToFacebook(PublishJob job, MediaAsset media, String pageId, String accessToken) throws Exception {
        String title = job.getTitle() != null ? job.getTitle() : "New Video";
        String description = job.getCaption() != null ? job.getCaption() : "";
        boolean isScheduled = job.getScheduledAt() != null && job.getScheduledAt().isAfter(Instant.now().plusSeconds(600));

        JsonNode res;
        if (GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())) {
            // Direct multipart binary upload from Google Drive bytes to graph-video.facebook.com
            byte[] videoBytes = loadVideoBytes(media);
            updateStatus(job, PublishJob.Status.PROCESSING, null, null, null);

            String boundary = "----SocialStudioFB" + UUID.randomUUID().toString().replace("-", "");
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            writeFormField(baos, boundary, "access_token", accessToken);
            writeFormField(baos, boundary, "title", title);
            writeFormField(baos, boundary, "description", description);
            if (isScheduled) {
                writeFormField(baos, boundary, "published", "false");
                writeFormField(baos, boundary, "scheduled_publish_time", String.valueOf(job.getScheduledAt().getEpochSecond()));
            }
            String fileName = media.getDisplayTitle() != null && !media.getDisplayTitle().isBlank()
                    ? media.getDisplayTitle().replaceAll("[^a-zA-Z0-9._-]", "_") + ".mp4"
                    : "video.mp4";
            baos.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
            baos.write(("Content-Disposition: form-data; name=\"source\"; filename=\"" + fileName + "\"\r\n").getBytes(StandardCharsets.UTF_8));
            baos.write("Content-Type: video/mp4\r\n\r\n".getBytes(StandardCharsets.UTF_8));
            baos.write(videoBytes);
            baos.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

            HttpRequest req = HttpRequest.newBuilder(
                            URI.create("https://graph-video.facebook.com/v21.0/" + pageId + "/videos"))
                    .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                    .timeout(Duration.ofMinutes(5))
                    .POST(HttpRequest.BodyPublishers.ofByteArray(baos.toByteArray()))
                    .build();
            HttpResponse<String> httpRes = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            res = objectMapper.readTree(httpRes.body());
        } else {
            String signedVideoUrl = r2StorageService.presignGetUrl(media.getR2VideoKey(), Duration.ofHours(1));
            if (signedVideoUrl == null) {
                throw new IllegalStateException("Could not generate video URL for Facebook");
            }
            String form = "file_url=" + enc(signedVideoUrl)
                    + "&title=" + enc(title)
                    + "&description=" + enc(description)
                    + "&access_token=" + enc(accessToken);
            if (isScheduled) {
                form += "&published=false&scheduled_publish_time=" + job.getScheduledAt().getEpochSecond();
            }
            res = postForm("https://graph.facebook.com/v21.0/" + pageId + "/videos", form);
        }

        String videoId = res.path("id").asString("");
        if (videoId.isBlank()) {
            throw new IllegalStateException("Facebook video upload failed: " + res);
        }
        updateStatus(job, PublishJob.Status.PUBLISHED, videoId, "https://www.facebook.com/watch/?v=" + videoId, null);
    }

    private static void writeFormField(ByteArrayOutputStream out, String boundary, String name, String value) throws Exception {
        out.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        out.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        out.write((value != null ? value : "").getBytes(StandardCharsets.UTF_8));
        out.write("\r\n".getBytes(StandardCharsets.UTF_8));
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

        // Post final PUBLISHED / FAILED update straight into BOTH the Video chat AND main Prompt Hub chat!
        UserConversation conv = saved.getMediaAsset().getConversation();
        if (conv != null && (status == PublishJob.Status.PUBLISHED || status == PublishJob.Status.FAILED)) {
            String statusText;
            if (status == PublishJob.Status.PUBLISHED) {
                if (saved.getScheduledAt() != null && saved.getScheduledAt().isAfter(Instant.now())) {
                    statusText = "🗓️ Scheduled on " + saved.getSocialAccount().getPlatform().name()
                            + " (" + saved.getSocialAccount().getAccountName() + ") for " + saved.getScheduledAt()
                            + ": " + saved.getPlatformPostUrl();
                } else {
                    statusText = "✅ Published to " + saved.getSocialAccount().getPlatform().name()
                            + " (" + saved.getSocialAccount().getAccountName() + "): " + saved.getPlatformPostUrl();
                }
            } else {
                statusText = "❌ Upload to " + saved.getSocialAccount().getPlatform().name()
                        + " failed: " + (saved.getErrorMessage() != null ? saved.getErrorMessage() : "Unknown error");
            }

            List<UserConversation> targets = new ArrayList<>();
            targets.add(conv);
            String agyId = conv.getAgyConversationId();
            if (agyId != null && !agyId.startsWith("prompt-eng-") && !agyId.startsWith("analyze-")) {
                conversationRepository.findByAgyConversationId("prompt-eng-" + agyId)
                        .ifPresent(targets::add);
            }

            for (UserConversation targetConv : targets) {
                ChatMessage updateMsg = new ChatMessage();
                updateMsg.setConversation(targetConv);
                updateMsg.setRole(ChatMessage.Role.ASSISTANT);
                updateMsg.setMediaAssetId(saved.getMediaAsset().getId());
                updateMsg.setContent(statusText);
                ChatMessage savedMsg = chatMessageRepository.save(updateMsg);
                sseHubService.sendToUserOrAdmin(targetConv.getUser().getId(), "chat.message", Map.of(
                        "conversationId", targetConv.getId(),
                        "agyConversationId", targetConv.getAgyConversationId(),
                        "id", savedMsg.getId(),
                        "role", savedMsg.getRole().name(),
                        "content", savedMsg.getContent(),
                        "mediaAssetId", saved.getMediaAsset().getId(),
                        "createdAt", savedMsg.getCreatedAt().toString()
                ));
            }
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
