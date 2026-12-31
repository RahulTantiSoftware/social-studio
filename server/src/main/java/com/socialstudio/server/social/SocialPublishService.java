package com.socialstudio.server.social;

import com.socialstudio.server.api.MediaController;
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
import org.springframework.core.io.ClassPathResource;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class SocialPublishService {

    private static final Logger log = LoggerFactory.getLogger(SocialPublishService.class);
    static final int YOUTUBE_RESUMABLE_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB (multiple of 256 KiB)
    private static final Pattern WIDESCREEN_FILENAME_PATTERN = Pattern.compile(
            "(?:^|[_\\-\\s])(16x9|1920x1080|1280x720|landscape|widescreen)(?:[_\\-\\s.]|$)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern RESOLUTION_PATTERN = Pattern.compile("^(\\d+)\\s*[xX]\\s*(\\d+)$");
    private static final Pattern SHORTS_HASHTAG_PATTERN = Pattern.compile(
            "(?i)(?:^|[ \\t])#(?:shorts?|ytshorts|youtubeshorts)\\b"
    );
    private static final Pattern RANGE_END_PATTERN = Pattern.compile("bytes=0-(\\d+)");
    private static final Set<String> SHORTS_ONLY_TAGS = Set.of(
            "shorts", "short", "ytshorts", "ytshort", "youtubeshorts", "youtubeshort"
    );
    private static final Set<String> KIDS_ONLY_TAGS = Set.of(
            "kids", "kidscartoon", "kids cartoon", "cartoonforkids", "cartoon for kids",
            "kidsvideo", "kids video", "nurseryrhymes", "nursery rhymes",
            "bachchonkikahani", "bachchon ki kahani", "forkids", "for kids"
    );
    private static final Pattern KIDS_HASHTAG_PATTERN = Pattern.compile(
            "(?i)(?:^|[ \\t])#(?:kids|kidscartoon|cartoonforkids|kidsvideo|nurseryrhymes|bachchonkikahani|forkids)\\b"
    );
    private static final Pattern SHORTS_RELATED_VIDEO_LINE_PATTERN = Pattern.compile(
            "(?im)^.*\\bRelated\\s+Video\\b.*(?:\\r?\\n|$)"
    );
    private static final int YOUTUBE_MAX_HASHTAGS = 6;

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
                case FACEBOOK -> publishToFacebook(
                        job,
                        media,
                        account.getPlatformAccountId(),
                        oauthService.resolvePageAccessToken(account.getPlatformAccountId(), accessToken)
                );
                case GOOGLE_DRIVE -> throw new IllegalStateException("Google Drive is cloud storage, not a social publishing target");
            }
        } catch (Exception e) {
            log.error("Publish job {} failed: {}", jobId, e.getMessage());
            updateStatus(job, PublishJob.Status.FAILED, null, null, e.getMessage());
        }
    }

    /**
     * Returns true when a MediaAsset is a widescreen (16:9 / landscape) or long-form (>3 min) video
     * that must be published as a standard YouTube/Facebook long video (NEVER as YouTube Shorts).
     */
    public static boolean isLongFormVideo(MediaAsset media) {
        if (media == null) return false;
        String ar = media.getAspectRatio() != null ? media.getAspectRatio().trim() : "";
        if ("16:9".equals(ar) || "16:10".equals(ar) || "21:9".equals(ar) || "4:3".equals(ar)) {
            return true;
        }
        String res = media.getResolution() != null ? media.getResolution().trim() : "";
        Matcher rm = RESOLUTION_PATTERN.matcher(res);
        if (rm.matches()) {
            try {
                int w = Integer.parseInt(rm.group(1));
                int h = Integer.parseInt(rm.group(2));
                if (w > 0 && h > 0 && w > h) return true;
            } catch (NumberFormatException ignored) {}
        }
        String fileName = media.getLocalFilePath() != null ? media.getLocalFilePath() : "";
        if (WIDESCREEN_FILENAME_PATTERN.matcher(fileName).find()) {
            return true;
        }
        Integer dur = media.getDurationSec();
        if (dur != null && dur > 180) {
            return true;
        }
        return SocialAccount.SCOPE_FLOW.equals(media.resolveStudioScope())
                && !"9:16".equals(ar)
                && (dur == null || dur > 60);
    }

    public static boolean isShortFormVideo(MediaAsset media) {
        if (media == null || isLongFormVideo(media)) return false;
        String ar = media.getAspectRatio() != null ? media.getAspectRatio().trim() : "";
        if ("9:16".equals(ar)) return true;
        Integer dur = media.getDurationSec();
        return dur != null && dur > 0 && dur <= 60;
    }

    /**
     * Strips YouTube Shorts hashtags (#shorts, #short, #ytshorts, #youtubeshorts) cleanly
     * without collapsing line breaks or paragraphs.
     */
    public static String stripShortsHashtags(String input) {
        if (input == null || input.isBlank()) return input == null ? "" : "";
        String cleaned = SHORTS_HASHTAG_PATTERN.matcher(input).replaceAll(" ");
        cleaned = cleaned.replaceAll("[ \\t]{2,}", " ");
        cleaned = cleaned.replaceAll("[ \\t]+\\r?\\n", "\n");
        cleaned = cleaned.replaceAll("\\r?\\n[ \\t]+", "\n");
        cleaned = cleaned.replaceAll("\\n{3,}", "\n\n");
        return cleaned.trim();
    }

    private Path downloadVideoToTempFile(MediaAsset media, String prefix) throws Exception {
        Path tempFile = Files.createTempFile(prefix, ".mp4");
        try {
            if (MediaController.isBundledKey(media.getR2VideoKey())) {
                String resPath = MediaController.extractBundledPath(media.getR2VideoKey());
                ClassPathResource res = new ClassPathResource(resPath);
                try (InputStream in = res.getInputStream()) {
                    Files.copy(in, tempFile, StandardCopyOption.REPLACE_EXISTING);
                }
                return tempFile;
            }
            if (GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())) {
                String fileId = GoogleDriveStorageService.extractFileId(media.getR2VideoKey());
                var drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(media);
                if (drives.isEmpty()) {
                    throw new IllegalStateException("Google Drive account is not connected for this user");
                }
                googleDriveStorageService.downloadToFileWithFallback(drives, fileId, tempFile);
                return tempFile;
            }
            if (!r2StorageService.isConfigured() || media.getR2VideoKey() == null) {
                throw new IllegalStateException("Video storage is not ready");
            }
            try (InputStream in = r2StorageService.getS3Client().getObject(
                    GetObjectRequest.builder()
                            .bucket(r2StorageService.getBucket())
                            .key(media.getR2VideoKey())
                            .build()
            )) {
                Files.copy(in, tempFile, StandardCopyOption.REPLACE_EXISTING);
            }
            return tempFile;
        } catch (Exception e) {
            Files.deleteIfExists(tempFile);
            throw e;
        }
    }

    private void publishToYouTube(PublishJob job, MediaAsset media, String accessToken) throws Exception {
        Path tempFile = downloadVideoToTempFile(media, "social-studio-yt-");
        try {
            long fileSize = Files.size(tempFile);
            if (fileSize <= 0) {
                throw new IllegalStateException("Downloaded video file is empty");
            }

            String privacy = job.getVisibility().name().toLowerCase();
            boolean isShort = isShortFormVideo(media);
            boolean madeForKids = Boolean.TRUE.equals(job.getMadeForKids());
            boolean containsSyntheticMedia = Boolean.TRUE.equals(job.getContainsSyntheticMedia());

            String rawTitle = job.getTitle() != null && !job.getTitle().isBlank() ? job.getTitle() : "New Video";
            String rawDesc = job.getCaption() != null ? job.getCaption() : "";

            String cleanTitle = sanitizeYouTubeTitle(rawTitle, isShort);
            String cleanDesc = sanitizeYouTubeDescription(rawDesc, isShort, madeForKids);
            if (isShort && !cleanDesc.toLowerCase(Locale.ROOT).contains("#shorts")) {
                cleanDesc = (cleanDesc.isBlank() ? "" : cleanDesc + "\n\n") + "#shorts";
            }
            List<String> ytTags = buildYouTubeTags(job.getTags(), cleanDesc, isShort, madeForKids);
            String defaultCat = (SocialAccount.SCOPE_FLOW.equals(media.resolveStudioScope()) && !isShort) ? "1" : "27";
            String categoryId = job.getCategoryId() != null && !job.getCategoryId().isBlank()
                    ? job.getCategoryId().trim() : defaultCat;
            String lang = job.getDefaultLanguage() != null && !job.getDefaultLanguage().isBlank()
                    ? job.getDefaultLanguage().trim() : "hi";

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
            statusMap.put("containsSyntheticMedia", containsSyntheticMedia);
            statusMap.put("embeddable", true);
            statusMap.put("publicStatsViewable", true);

            Map<String, Object> metadata = Map.of("snippet", snippet, "status", statusMap);

            // Step 1: Initiate YouTube Resumable Upload session
            HttpResponse<String> initRes = initYouTubeResumable(accessToken, fileSize, metadata);
            // Safe fallback if a channel/API version rejects containsSyntheticMedia
            if (initRes.statusCode() == 400 && initRes.body() != null
                    && initRes.body().contains("containsSyntheticMedia")) {
                log.warn("YouTube rejected containsSyntheticMedia for job {}; retrying without that field", job.getId());
                statusMap.remove("containsSyntheticMedia");
                initRes = initYouTubeResumable(accessToken, fileSize, Map.of("snippet", snippet, "status", statusMap));
            }
            // Auto-fallback if YouTube rejects tags (400 invalidTags): retry with safe ASCII tags
            if (initRes.statusCode() == 400 && initRes.body() != null && initRes.body().contains("invalidTags")) {
                log.warn("YouTube rejected tags for job {}; retrying with simplified ASCII tags", job.getId());
                snippet.put("tags", ytTags.stream()
                        .map(t -> t.replaceAll("[^a-zA-Z0-9 ]", "").replaceAll("\\s+", " ").trim())
                        .filter(t -> t.length() >= 2 && t.length() <= 30)
                        .distinct()
                        .limit(12)
                        .toList());
                initRes = initYouTubeResumable(accessToken, fileSize, Map.of("snippet", snippet, "status", statusMap));
                if (initRes.statusCode() == 400 && initRes.body() != null && initRes.body().contains("invalidTags")) {
                    snippet.remove("tags");
                    initRes = initYouTubeResumable(accessToken, fileSize, Map.of("snippet", snippet, "status", statusMap));
                }
            }
            if (initRes.statusCode() < 200 || initRes.statusCode() >= 300) {
                throw new IllegalStateException("YouTube upload init failed (" + initRes.statusCode() + "): " + initRes.body());
            }
            String uploadUrl = initRes.headers().firstValue("location")
                    .orElseThrow(() -> new IllegalStateException("YouTube did not return resumable upload Location"));

            // Step 2: Stream MP4 in 16 MiB resumable chunks (constant ~16 MiB RAM even for 2 GB 16:9 movies!)
            updateStatus(job, PublishJob.Status.PROCESSING, null, null, null);
            log.info("Uploading {} ({} MB) to YouTube in {} MiB resumable chunks (job={}, isShort={})",
                    media.getLocalFilePath(), fileSize / (1024 * 1024),
                    YOUTUBE_RESUMABLE_CHUNK_BYTES / (1024 * 1024), job.getId(), isShort);
            String finalBody = uploadFileChunkedResumable(uploadUrl, tempFile, fileSize, YOUTUBE_RESUMABLE_CHUNK_BYTES);

            JsonNode body = objectMapper.readTree(finalBody);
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
        } finally {
            Files.deleteIfExists(tempFile);
        }
    }

    /**
     * Uploads a local file to a Google/YouTube resumable session URI in chunkSizeBytes slices
     * (must be a multiple of 256 KiB). Handles 308 Resume Incomplete, Range offset progression,
     * and transient 408/429/5xx/IOException retries with automatic offset probing (bytes *&#47;total).
     */
    String uploadFileChunkedResumable(
            String uploadUrl,
            Path filePath,
            long fileSize,
            int chunkSizeBytes
    ) throws Exception {
        if (fileSize <= 0) {
            throw new IllegalStateException("Cannot upload empty video file");
        }
        int effectiveChunk = Math.max(256 * 1024, chunkSizeBytes);
        long offset = 0;
        long lastLoggedMb = -1;

        try (FileChannel channel = FileChannel.open(filePath, StandardOpenOption.READ)) {
            while (offset < fileSize) {
                int len = (int) Math.min(effectiveChunk, fileSize - offset);
                byte[] chunk = readExactBytes(channel, offset, len);
                long end = offset + len - 1;
                String contentRange = "bytes " + offset + "-" + end + "/" + fileSize;

                boolean advanced = false;
                Exception lastErr = null;
                for (int attempt = 0; attempt < 6; attempt++) {
                    try {
                        HttpRequest putReq = HttpRequest.newBuilder(URI.create(uploadUrl))
                                .timeout(Duration.ofMinutes(3))
                                .header("Content-Type", "video/mp4")
                                .header("Content-Range", contentRange)
                                .PUT(HttpRequest.BodyPublishers.ofByteArray(chunk))
                                .build();
                        HttpResponse<String> putRes = httpClient.send(putReq, HttpResponse.BodyHandlers.ofString());
                        int status = putRes.statusCode();

                        if (status == 200 || status == 201) {
                            return putRes.body();
                        }
                        if (status == 308) {
                            offset = parseResumeOffset(putRes.headers().firstValue("range").orElse(null), end + 1);
                            long uploadedMb = offset / (1024 * 1024);
                            if (uploadedMb - lastLoggedMb >= 64 || offset >= fileSize) {
                                log.info("YouTube resumable upload progress: {}/{} MB ({}%)",
                                        uploadedMb, Math.max(1, fileSize / (1024 * 1024)),
                                        Math.min(100, (int) ((offset * 100) / fileSize)));
                                lastLoggedMb = uploadedMb;
                            }
                            advanced = true;
                            break;
                        }
                        if (status == 408 || status == 429 || (status >= 500 && status < 600)) {
                            lastErr = new IllegalStateException("YouTube transient upload HTTP " + status + ": " + putRes.body());
                            log.warn("YouTube chunk retry {}/6 at offset {} (HTTP {})", attempt + 1, offset, status);
                        } else {
                            throw new IllegalStateException("YouTube video upload failed (" + status + "): " + putRes.body());
                        }
                    } catch (IOException ioEx) {
                        lastErr = ioEx;
                        log.warn("YouTube chunk network error retry {}/6 at offset {}: {}",
                                attempt + 1, offset, ioEx.getMessage());
                    }

                    // Backoff and probe exact server offset before resending
                    Thread.sleep(Math.min(15_000L, 1_000L * (1L << Math.min(attempt, 4))));
                    HttpResponse<String> probeRes = probeYouTubeResumableOffset(uploadUrl, fileSize);
                    if (probeRes != null) {
                        int pStatus = probeRes.statusCode();
                        if (pStatus == 200 || pStatus == 201) {
                            return probeRes.body();
                        }
                        if (pStatus == 308) {
                            long serverOffset = parseResumeOffset(probeRes.headers().firstValue("range").orElse(null), 0L);
                            if (serverOffset != offset) {
                                offset = serverOffset;
                                advanced = true;
                                break;
                            }
                        }
                    }
                }

                if (!advanced) {
                    throw new IllegalStateException(
                            "YouTube chunked upload failed at offset " + offset + "/" + fileSize
                                    + (lastErr != null ? ": " + lastErr.getMessage() : ""),
                            lastErr
                    );
                }
            }
        }
        throw new IllegalStateException("YouTube resumable upload reached EOF without final response");
    }

    private HttpResponse<String> probeYouTubeResumableOffset(String uploadUrl, long fileSize) {
        try {
            HttpRequest probeReq = HttpRequest.newBuilder(URI.create(uploadUrl))
                    .timeout(Duration.ofSeconds(30))
                    .header("Content-Range", "bytes */" + fileSize)
                    .PUT(HttpRequest.BodyPublishers.noBody())
                    .build();
            return httpClient.send(probeReq, HttpResponse.BodyHandlers.ofString());
        } catch (Exception e) {
            log.debug("YouTube offset probe failed: {}", e.getMessage());
            return null;
        }
    }

    private static long parseResumeOffset(String rangeHeader, long fallbackOffset) {
        if (rangeHeader != null && !rangeHeader.isBlank()) {
            Matcher m = RANGE_END_PATTERN.matcher(rangeHeader);
            if (m.find()) {
                return Long.parseLong(m.group(1)) + 1L;
            }
        }
        return fallbackOffset;
    }

    private static byte[] readExactBytes(FileChannel channel, long position, int length) throws IOException {
        byte[] data = new byte[length];
        ByteBuffer buf = ByteBuffer.wrap(data);
        long pos = position;
        while (buf.hasRemaining()) {
            int n = channel.read(buf, pos);
            if (n < 0) {
                throw new IOException("Unexpected EOF while reading video chunk at offset " + pos);
            }
            pos += n;
        }
        return data;
    }

    private static final int YOUTUBE_MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
    private static final Pattern YOUTUBE_VIDEO_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_-]{6,20}$");

    /**
     * Uploads a custom thumbnail (JPEG or PNG, <= 2 MB) directly to an existing live or scheduled
     * YouTube video via YouTube Data API v3 (`thumbnails.set`), automatically refreshing OAuth tokens
     * and mirroring a clean confirmation into the creator's video + Prompt Hub chats.
     */
    public Map<String, Object> uploadCustomYouTubeThumbnail(
            SocialAccount ytAccount,
            String youtubeVideoId,
            PublishJob job,
            byte[] imageBytes,
            String contentType
    ) throws Exception {
        if (ytAccount == null || ytAccount.getPlatform() != SocialAccount.Platform.YOUTUBE) {
            throw new IllegalStateException("Connected YouTube account is required to upload a thumbnail");
        }
        String cleanVideoId = youtubeVideoId != null ? youtubeVideoId.trim() : "";
        if (!YOUTUBE_VIDEO_ID_PATTERN.matcher(cleanVideoId).matches()) {
            throw new IllegalArgumentException("Invalid YouTube video ID: " + cleanVideoId);
        }
        if (imageBytes == null || imageBytes.length == 0) {
            throw new IllegalArgumentException("Thumbnail image is empty");
        }
        if (imageBytes.length > YOUTUBE_MAX_THUMBNAIL_BYTES) {
            throw new IllegalArgumentException(
                    "Thumbnail exceeds YouTube's 2 MB limit (" + (imageBytes.length / 1024) + " KB). Please compress under 2 MB."
            );
        }

        String resolvedContentType = detectImageContentType(imageBytes, contentType);
        String accessToken = oauthService.getValidAccessToken(ytAccount);
        String endpoint = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId="
                + enc(cleanVideoId) + "&uploadType=media";

        HttpRequest thumbReq = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(Duration.ofSeconds(60))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", resolvedContentType)
                .POST(HttpRequest.BodyPublishers.ofByteArray(imageBytes))
                .build();
        HttpResponse<String> thumbRes = httpClient.send(thumbReq, HttpResponse.BodyHandlers.ofString());
        if (thumbRes.statusCode() == 403) {
            throw new IllegalStateException(
                    "YouTube rejected custom thumbnail (403): please verify your YouTube channel phone number at https://www.youtube.com/verify to enable custom thumbnails. Details: "
                            + thumbRes.body()
            );
        }
        if (thumbRes.statusCode() < 200 || thumbRes.statusCode() >= 300) {
            throw new IllegalStateException(
                    "YouTube custom thumbnail upload failed (" + thumbRes.statusCode() + "): " + thumbRes.body()
            );
        }

        String thumbnailUrl = "";
        try {
            JsonNode root = objectMapper.readTree(thumbRes.body());
            JsonNode item = root.path("items").isArray() && !root.path("items").isEmpty()
                    ? root.path("items").get(0)
                    : null;
            if (item != null) {
                for (String key : List.of("maxres", "standard", "high", "medium", "default")) {
                    String candidate = item.path(key).path("url").asString("");
                    if (!candidate.isBlank()) {
                        thumbnailUrl = candidate;
                        break;
                    }
                }
            }
        } catch (Exception ignored) {
        }

        String postUrl = (job != null && job.getPlatformPostUrl() != null && !job.getPlatformPostUrl().isBlank())
                ? job.getPlatformPostUrl()
                : "https://www.youtube.com/watch?v=" + cleanVideoId;

        if (job != null && job.getMediaAsset() != null && job.getMediaAsset().getConversation() != null) {
            String note = "🖼️ Custom YouTube thumbnail updated for " + postUrl
                    + " (" + ytAccount.getAccountName() + ")";
            postAssistantUpdateToVideoAndHub(job.getMediaAsset().getConversation(), job.getMediaAsset().getId(), note);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("ok", true);
        result.put("youtubeVideoId", cleanVideoId);
        result.put("publishJobId", job != null ? job.getId() : "");
        result.put("accountName", ytAccount.getAccountName());
        result.put("postUrl", postUrl);
        result.put("thumbnailUrl", thumbnailUrl);
        result.put("contentType", resolvedContentType);
        result.put("sizeBytes", imageBytes.length);
        return result;
    }

    public static String detectImageContentType(byte[] bytes, String hintedType) {
        if (bytes != null && bytes.length >= 8
                && (bytes[0] & 0xFF) == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47) {
            return "image/png";
        }
        if (bytes != null && bytes.length >= 3
                && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        String hint = hintedType != null ? hintedType.trim().toLowerCase(Locale.ROOT) : "";
        if (hint.contains("png")) return "image/png";
        return "image/jpeg";
    }

    private void tryUploadYouTubeThumbnail(MediaAsset media, String videoId, String accessToken) {
        if (!GoogleDriveStorageService.isDriveKey(media.getR2ThumbKey())) return;
        try {
            String thumbFileId = GoogleDriveStorageService.extractFileId(media.getR2ThumbKey());
            var drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(media);
            if (drives.isEmpty() || thumbFileId == null) return;
            byte[] thumbBytes = googleDriveStorageService.downloadBytesWithFallback(drives, thumbFileId);
            if (thumbBytes == null || thumbBytes.length == 0 || thumbBytes.length > YOUTUBE_MAX_THUMBNAIL_BYTES) return;
            String mime = detectImageContentType(thumbBytes, "image/jpeg");

            HttpRequest thumbReq = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=" + enc(videoId) + "&uploadType=media"))
                    .header("Authorization", "Bearer " + accessToken)
                    .header("Content-Type", mime)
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

    /**
     * Policy-hardened YouTube Title sanitizer:
     * - Strips < and > (YouTube rejects them)
     * - Strips #shorts / #ytshorts on 16:9 long-form videos
     * - Removes stray standalone '#' characters and broken trailing punctuation (e.g. '...ISRO,')
     * - Trims cleanly to <= 100 chars without mid-word clipping when possible
     */
    public static String sanitizeYouTubeTitle(String rawTitle, boolean isShort) {
        String working = rawTitle != null ? rawTitle : "";
        if (!isShort) {
            working = stripShortsHashtags(working);
        }
        working = working.replace("<", "").replace(">", "")
                .replaceAll("(?<=^|\\s)#+(?=\\s|$)", " ")
                .replaceAll("[ \\t]{2,}", " ")
                .trim();
        if (working.length() > 100) {
            int cut = working.lastIndexOf(' ', 100);
            working = (cut >= 60 ? working.substring(0, cut) : working.substring(0, 100)).trim();
        }
        // Strip dangling trailing separators (e.g., "...ISRO," or "Title |")
        working = working.replaceAll("[,;:|\\-–—]+\\s*$", "").trim();
        return working.isBlank() ? "New Video" : working;
    }

    /**
     * Policy-hardened YouTube Description sanitizer:
     * - Strips #shorts / #ytshorts AND copy-pasted Shorts "Related Video" CTA lines on 16:9 long-form videos
     * - Strips #kids / #kidscartoon / #nurseryrhymes hashtags when madeForKids=false (COPPA safety)
     * - Deduplicates and caps total hashtags at YOUTUBE_MAX_HASHTAGS (6) so descriptions never hit YouTube's
     *   15-hashtag spam/ignore limit
     */
    public static String sanitizeYouTubeDescription(String rawDesc, boolean isShort, boolean madeForKids) {
        if (rawDesc == null || rawDesc.isBlank()) return "";
        String working = rawDesc.replace("<", "").replace(">", "");
        if (!isShort) {
            working = stripShortsHashtags(working);
            working = SHORTS_RELATED_VIDEO_LINE_PATTERN.matcher(working).replaceAll("");
        }
        if (!madeForKids) {
            working = KIDS_HASHTAG_PATTERN.matcher(working).replaceAll(" ");
        }
        // Cap unique hashtags at YOUTUBE_MAX_HASHTAGS (6)
        Matcher m = HASHTAG_PATTERN.matcher(working);
        StringBuffer sb = new StringBuffer();
        Set<String> seen = new LinkedHashSet<>();
        while (m.find()) {
            String lower = m.group(1).toLowerCase(Locale.ROOT);
            if (seen.size() < YOUTUBE_MAX_HASHTAGS && seen.add(lower)) {
                m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
            } else {
                m.appendReplacement(sb, "");
            }
        }
        m.appendTail(sb);
        working = sb.toString()
                .replaceAll("[ \\t]{2,}", " ")
                .replaceAll("[ \\t]+\\r?\\n", "\n")
                .replaceAll("\\r?\\n[ \\t]+", "\n")
                .replaceAll("\\n{3,}", "\n\n")
                .trim();
        return sanitizeYouTubeText(working, 4900);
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

    public static List<String> buildYouTubeTags(String csvTags, String description, boolean isShort) {
        return buildYouTubeTags(csvTags, description, isShort, false);
    }

    public static List<String> buildYouTubeTags(String csvTags, String description, boolean isShort, boolean madeForKids) {
        Set<String> set = new LinkedHashSet<>();
        if (isShort) set.add("shorts");
        if (csvTags != null && !csvTags.isBlank()) {
            for (String raw : csvTags.split(",")) {
                String t = cleanTag(raw);
                String lower = t.toLowerCase(Locale.ROOT);
                if (!isShort && SHORTS_ONLY_TAGS.contains(lower)) continue;
                if (!madeForKids && KIDS_ONLY_TAGS.contains(lower)) continue;
                if (t.length() >= 2 && t.length() <= 40) set.add(t);
            }
        }
        if (description != null && !description.isBlank()) {
            Matcher m = HASHTAG_PATTERN.matcher(description);
            while (m.find()) {
                String t = cleanTag(m.group(1));
                String lower = t.toLowerCase(Locale.ROOT);
                if (!isShort && SHORTS_ONLY_TAGS.contains(lower)) continue;
                if (!madeForKids && KIDS_ONLY_TAGS.contains(lower)) continue;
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
        boolean signedMetaEligible = GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())
                || MediaController.isBundledKey(media.getR2VideoKey());
        if (signedMetaEligible) {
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
                if (!signedMetaEligible) {
                    throw new IllegalStateException("Instagram container creation failed: " + extractMetaError(container));
                }
            } else {
                log.info("Instagram Reels async video_url container created for job {} (id={})", job.getId(), creationId);
            }
        }

        // Tier 2 (Fallback for localhost dev or if async URL fetch couldn't initialize): Direct Resumable File Upload (HTTP/1.1)
        if (creationId == null || creationId.isBlank()) {
            Path tempFile = downloadVideoToTempFile(media, "social-studio-ig-");
            try {
                long fileSize = Files.size(tempFile);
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
                        .timeout(Duration.ofMinutes(10))
                        .header("Authorization", "OAuth " + accessToken)
                        .header("offset", "0")
                        .header("file_size", String.valueOf(fileSize))
                        .header("Content-Type", "application/octet-stream")
                        .POST(HttpRequest.BodyPublishers.ofFile(tempFile))
                        .build();
                HttpResponse<String> uploadRes = httpClient.send(uploadReq, HttpResponse.BodyHandlers.ofString());
                if (uploadRes.statusCode() >= 300) {
                    throw new IllegalStateException("Instagram video upload failed (" + uploadRes.statusCode() + "): " + uploadRes.body());
                }
            } finally {
                Files.deleteIfExists(tempFile);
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
        String title = stripShortsHashtags(job.getTitle() != null ? job.getTitle() : "New Video");
        if (title.isBlank()) title = "New Video";
        String description = stripShortsHashtags(job.getCaption() != null ? job.getCaption() : "");
        boolean isScheduled = job.getScheduledAt() != null && job.getScheduledAt().isAfter(Instant.now().plusSeconds(600));

        JsonNode res = null;
        // Tier 1 (Zero VM RAM/Disk): Let Meta pull directly via signed HTTPS stream URL
        String pullVideoUrl = (GoogleDriveStorageService.isDriveKey(media.getR2VideoKey())
                || MediaController.isBundledKey(media.getR2VideoKey()))
                ? oauthService.buildSignedMetaMediaUrl(media.getId(), "video", 3600)
                : (r2StorageService.isConfigured() && media.getR2VideoKey() != null
                        ? r2StorageService.presignGetUrl(media.getR2VideoKey(), Duration.ofHours(1))
                        : null);
        if (pullVideoUrl != null && !pullVideoUrl.isBlank()) {
            updateStatus(job, PublishJob.Status.PROCESSING, null, null, null);
            String form = "file_url=" + enc(pullVideoUrl)
                    + "&title=" + enc(title)
                    + "&description=" + enc(description)
                    + "&access_token=" + enc(accessToken);
            if (isScheduled) {
                form += "&published=false&scheduled_publish_time=" + job.getScheduledAt().getEpochSecond();
            }
            res = postForm("https://graph.facebook.com/v21.0/" + pageId + "/videos", form);
            if (!res.path("id").asString("").isBlank()) {
                String videoId = res.path("id").asString("");
                updateStatus(job, PublishJob.Status.PUBLISHED, videoId, "https://www.facebook.com/watch/?v=" + videoId, null);
                return;
            }
            log.warn("Facebook file_url pull failed for job {}: {} — falling back to chunked resumable upload",
                    job.getId(), res);
        }

        // Tier 2 (Fallback — Zero OOM): Facebook Graph Video 3-phase Resumable Chunked Upload
        Path tempFile = downloadVideoToTempFile(media, "social-studio-fb-");
        try {
            long fileSize = Files.size(tempFile);
            updateStatus(job, PublishJob.Status.PROCESSING, null, null, null);
            String uploadEndpoint = "https://graph-video.facebook.com/v21.0/" + pageId + "/videos";

            JsonNode startRes = postForm(uploadEndpoint,
                    "upload_phase=start&file_size=" + fileSize + "&access_token=" + enc(accessToken));
            String sessionId = startRes.path("upload_session_id").asString("");
            String videoId = startRes.path("video_id").asString("");
            long startOffset = startRes.path("start_offset").asLong(0);
            long endOffset = startRes.path("end_offset").asLong(0);
            if (sessionId.isBlank()) {
                throw new IllegalStateException("Facebook resumable upload start failed: " + extractMetaError(startRes));
            }

            try (FileChannel channel = FileChannel.open(tempFile, StandardOpenOption.READ)) {
                while (startOffset < fileSize && endOffset > startOffset) {
                    int chunkLen = (int) Math.min(endOffset - startOffset, fileSize - startOffset);
                    byte[] chunk = readExactBytes(channel, startOffset, chunkLen);
                    String boundary = "----SocialStudioFB" + UUID.randomUUID().toString().replace("-", "");
                    ByteArrayOutputStream baos = new ByteArrayOutputStream(chunkLen + 1024);
                    writeFormField(baos, boundary, "access_token", accessToken);
                    writeFormField(baos, boundary, "upload_phase", "transfer");
                    writeFormField(baos, boundary, "upload_session_id", sessionId);
                    writeFormField(baos, boundary, "start_offset", String.valueOf(startOffset));
                    baos.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
                    baos.write("Content-Disposition: form-data; name=\"video_file_chunk\"; filename=\"chunk.mp4\"\r\n".getBytes(StandardCharsets.UTF_8));
                    baos.write("Content-Type: application/octet-stream\r\n\r\n".getBytes(StandardCharsets.UTF_8));
                    baos.write(chunk);
                    baos.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

                    HttpRequest chunkReq = HttpRequest.newBuilder(URI.create(uploadEndpoint))
                            .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                            .timeout(Duration.ofMinutes(3))
                            .POST(HttpRequest.BodyPublishers.ofByteArray(baos.toByteArray()))
                            .build();
                    HttpResponse<String> chunkHttp = httpClient.send(chunkReq, HttpResponse.BodyHandlers.ofString());
                    JsonNode chunkRes = objectMapper.readTree(chunkHttp.body());
                    if (chunkHttp.statusCode() >= 300 || !chunkRes.path("error").isMissingNode()) {
                        throw new IllegalStateException("Facebook chunk transfer failed: " + extractMetaError(chunkRes));
                    }
                    long nextStart = chunkRes.path("start_offset").asLong(fileSize);
                    long nextEnd = chunkRes.path("end_offset").asLong(fileSize);
                    if (nextStart <= startOffset) break;
                    startOffset = nextStart;
                    endOffset = nextEnd;
                }
            }

            String finishForm = "upload_phase=finish"
                    + "&upload_session_id=" + enc(sessionId)
                    + "&title=" + enc(title)
                    + "&description=" + enc(description)
                    + "&access_token=" + enc(accessToken);
            if (isScheduled) {
                finishForm += "&published=false&scheduled_publish_time=" + job.getScheduledAt().getEpochSecond();
            }
            JsonNode finishRes = postForm(uploadEndpoint, finishForm);
            if (!finishRes.path("success").asBoolean(false) && finishRes.path("id").asString("").isBlank()) {
                throw new IllegalStateException("Facebook upload finish failed: " + extractMetaError(finishRes));
            }
            String finalVideoId = !videoId.isBlank() ? videoId : finishRes.path("id").asString("");
            if (finalVideoId.isBlank()) {
                throw new IllegalStateException("Facebook video upload succeeded without video id: " + finishRes);
            }
            updateStatus(job, PublishJob.Status.PUBLISHED, finalVideoId, "https://www.facebook.com/watch/?v=" + finalVideoId, null);
        } finally {
            Files.deleteIfExists(tempFile);
        }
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

            postAssistantUpdateToVideoAndHub(conv, saved.getMediaAsset().getId(), statusText);
        }
    }

    private void postAssistantUpdateToVideoAndHub(UserConversation conv, String mediaAssetId, String text) {
        List<UserConversation> targets = new ArrayList<>();
        targets.add(conv);
        String agyId = conv.getAgyConversationId();
        if (agyId != null) {
            if (agyId.startsWith("flow-video-")) {
                String rawBase = agyId.substring("flow-video-".length());
                conversationRepository.findByAgyConversationId("flow-prompt-" + rawBase)
                        .ifPresent(targets::add);
            } else if (!agyId.startsWith("prompt-eng-") && !agyId.startsWith("analyze-")
                    && !agyId.startsWith("flow-prompt-") && !agyId.startsWith("flow-analyze-")) {
                conversationRepository.findByAgyConversationId("prompt-eng-" + agyId)
                        .ifPresent(targets::add);
            }
        }

        for (UserConversation targetConv : targets) {
            ChatMessage updateMsg = new ChatMessage();
            updateMsg.setConversation(targetConv);
            updateMsg.setRole(ChatMessage.Role.ASSISTANT);
            updateMsg.setMediaAssetId(mediaAssetId);
            updateMsg.setContent(text);
            ChatMessage savedMsg = chatMessageRepository.save(updateMsg);
            sseHubService.sendToUserOrAdmin(targetConv.getUser().getId(), "chat.message", Map.of(
                    "conversationId", targetConv.getId(),
                    "agyConversationId", targetConv.getAgyConversationId(),
                    "id", savedMsg.getId(),
                    "role", savedMsg.getRole().name(),
                    "content", savedMsg.getContent(),
                    "mediaAssetId", mediaAssetId != null ? mediaAssetId : "",
                    "createdAt", savedMsg.getCreatedAt().toString()
            ));
        }
    }

    private static final Pattern CHAPTER_LINE_PATTERN = Pattern.compile(
            "(?m)^\\s*((?:\\d{1,2}:)?\\d{1,2}:\\d{2})\\s+[-–—:|]?\\s*(.+?)\\s*$"
    );

    /**
     * Fetches official YouTube video metadata, full description, parsed chapter timestamps,
     * tags, duration, and statistics via YouTube Data API v3 (using the channel's authenticated
     * OAuth token when connected) with automatic fallback to official public YouTube oEmbed.
     */
    public Map<String, Object> inspectYouTubeVideo(SocialAccount ytAccount, String rawVideoId) {
        String videoId = rawVideoId != null ? rawVideoId.trim() : "";
        if (!videoId.matches("^[a-zA-Z0-9_-]{11}$")) {
            throw new IllegalArgumentException("Invalid YouTube video ID");
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("ok", true);
        result.put("videoId", videoId);
        result.put("url", "https://www.youtube.com/watch?v=" + videoId);
        result.put("source", "oembed");

        // 1. Official YouTube Data API v3 (videos.list — full snippet, description/chapters, contentDetails, statistics)
        if (ytAccount != null) {
            try {
                String accessToken = oauthService.getValidAccessToken(ytAccount);
                String apiUrl = "https://www.googleapis.com/youtube/v3/videos"
                        + "?part=snippet,contentDetails,statistics"
                        + "&id=" + enc(videoId);
                HttpRequest req = HttpRequest.newBuilder(URI.create(apiUrl))
                        .header("Authorization", "Bearer " + accessToken)
                        .header("Accept", "application/json")
                        .timeout(Duration.ofSeconds(15))
                        .GET()
                        .build();
                HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() >= 200 && res.statusCode() < 300) {
                    JsonNode root = objectMapper.readTree(res.body());
                    JsonNode items = root.path("items");
                    if (items.isArray() && !items.isEmpty()) {
                        JsonNode item = items.get(0);
                        JsonNode snippet = item.path("snippet");
                        JsonNode details = item.path("contentDetails");
                        JsonNode stats = item.path("statistics");

                        String title = snippet.path("title").asText("");
                        String channelTitle = snippet.path("channelTitle").asText("");
                        String description = snippet.path("description").asText("");
                        String publishedAt = snippet.path("publishedAt").asText("");
                        String durationIso = details.path("duration").asText("");

                        List<String> tags = new ArrayList<>();
                        JsonNode tagsNode = snippet.path("tags");
                        if (tagsNode.isArray()) {
                            for (JsonNode t : tagsNode) {
                                if (t.isTextual() && !t.asText().isBlank()) tags.add(t.asText());
                            }
                        }

                        List<Map<String, String>> chapters = parseChaptersFromDescription(description);

                        result.put("source", "youtube_data_api_v3");
                        result.put("title", title);
                        result.put("channelTitle", channelTitle);
                        result.put("publishedAt", publishedAt);
                        result.put("durationIso", durationIso);
                        result.put("description", description);
                        result.put("chapters", chapters);
                        result.put("tags", tags);
                        result.put("viewCount", stats.path("viewCount").asText(""));
                        result.put("likeCount", stats.path("likeCount").asText(""));
                        result.put("commentCount", stats.path("commentCount").asText(""));
                        return result;
                    }
                }
            } catch (Exception e) {
                log.debug("YouTube Data API inspect fallback to oEmbed for {}: {}", videoId, e.getMessage());
            }
        }

        // 2. Official Public YouTube oEmbed fallback (always works without OAuth)
        try {
            String oembedUrl = "https://www.youtube.com/oembed?url="
                    + enc("https://www.youtube.com/watch?v=" + videoId)
                    + "&format=json";
            HttpRequest req = HttpRequest.newBuilder(URI.create(oembedUrl))
                    .timeout(Duration.ofSeconds(12))
                    .GET()
                    .build();
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() >= 200 && res.statusCode() < 300) {
                JsonNode json = objectMapper.readTree(res.body());
                result.put("title", json.path("title").asText(""));
                result.put("channelTitle", json.path("author_name").asText(""));
                result.put("channelUrl", json.path("author_url").asText(""));
                result.put("thumbnailUrl", json.path("thumbnail_url").asText(""));
                result.put("chapters", List.of());
                result.put("tags", List.of());
                return result;
            }
        } catch (Exception e) {
            log.debug("YouTube oEmbed failed for {}: {}", videoId, e.getMessage());
        }

        result.put("chapters", List.of());
        result.put("tags", List.of());
        return result;
    }

    private List<Map<String, String>> parseChaptersFromDescription(String description) {
        List<Map<String, String>> chapters = new ArrayList<>();
        if (description == null || description.isBlank()) return chapters;
        Matcher m = CHAPTER_LINE_PATTERN.matcher(description);
        while (m.find()) {
            String ts = m.group(1).trim();
            String label = m.group(2).trim();
            if (!label.isBlank()) {
                chapters.add(Map.of("timestamp", ts, "title", label));
            }
        }
        return chapters;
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
