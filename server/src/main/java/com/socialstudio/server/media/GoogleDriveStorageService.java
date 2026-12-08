package com.socialstudio.server.media;

import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.social.SocialOAuthService;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class GoogleDriveStorageService {

    public static final String GDRIVE_PREFIX = "gdrive:";
    public static final String MOTION_ROOT_FOLDER = "Social Studio";
    public static final String FLOW_ROOT_FOLDER = "Social Studio - Google Flow";
    private static final Logger log = LoggerFactory.getLogger(GoogleDriveStorageService.class);

    public static String studioRootFolderName(String studioScope) {
        return SocialAccount.SCOPE_FLOW.equals(SocialAccount.normalizeScope(studioScope))
                ? FLOW_ROOT_FOLDER
                : MOTION_ROOT_FOLDER;
    }

    private final SocialAccountRepository socialAccountRepository;
    private final SocialOAuthService oauthService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Map<String, String> folderCache = new ConcurrentHashMap<>();
    private final Map<String, Object> folderLocks = new ConcurrentHashMap<>();

    public GoogleDriveStorageService(
            SocialAccountRepository socialAccountRepository,
            SocialOAuthService oauthService,
            ObjectMapper objectMapper
    ) {
        this.socialAccountRepository = socialAccountRepository;
        this.oauthService = oauthService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(20)).build();
    }

    public static boolean isDriveKey(String key) {
        return key != null && key.startsWith(GDRIVE_PREFIX) && key.length() > GDRIVE_PREFIX.length();
    }

    public static String extractFileId(String key) {
        return isDriveKey(key) ? key.substring(GDRIVE_PREFIX.length()) : null;
    }

    public static String viewUrl(String fileId) {
        return fileId == null || fileId.isBlank()
                ? null
                : "https://drive.google.com/file/d/" + fileId + "/view";
    }

    public static String folderUrl(String folderId) {
        return folderId == null || folderId.isBlank()
                ? null
                : "https://drive.google.com/drive/folders/" + folderId;
    }

    public record NestedFolderResult(String leafFolderId, String videoRootFolderId, String videoRootFolderUrl) {}

    public record DriveFileUploadResult(
            String fileId,
            String fileUrl,
            String videoFolderId,
            String videoFolderUrl,
            boolean updated
    ) {}

    public static String sanitizeFolderSegment(String raw) {
        if (raw == null) return "";
        String cleaned = raw.trim()
                .replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]+", "_")
                .replaceAll("\\s+", " ")
                .replaceAll("^\\.+|\\.+$", "")
                .trim();
        if (cleaned.length() > 96) {
            cleaned = cleaned.substring(0, 96).trim();
        }
        return cleaned;
    }

    /**
     * Derives the organized Google Drive folder path segments beneath the Studio root folder
     * so EVERY video (and all its related assets) gets its own dedicated folder:
     *   - Google Flow story (`.../google_flow/<story_folder>/final/Video.mp4`)
     *       -> [<story_folder>, "06_Final_Video"]
     *   - Motion Studio project (`.../motion_studio/<video_slug>/output/Video.mp4`)
     *       -> [<video_slug>, "06_Final_Video"]
     *   - Standalone legacy Motion output (`.../output/My_Topic_v2.mp4`)
     *       -> [<clean_video_stem>]
     */
    public static List<String> extractVideoFolderSegments(String localFilePath, String studioScope) {
        if (localFilePath == null || localFilePath.isBlank()) return List.of();
        String norm = localFilePath.replace('\\', '/');
        String[] parts = norm.split("/");
        for (int i = 0; i < parts.length - 1; i++) {
            String seg = parts[i].trim().toLowerCase();
            if ("google_flow".equals(seg)
                    || "flow_projects".equals(seg)
                    || "flow_stories".equals(seg)
                    || "motion_studio".equals(seg)
                    || "motion_projects".equals(seg)) {
                if (i + 1 < parts.length - 1) {
                    String storyFolder = sanitizeFolderSegment(parts[i + 1]);
                    if (!storyFolder.isBlank() && !storyFolder.startsWith("_")) {
                        return List.of(storyFolder, "06_Final_Video");
                    }
                }
            }
        }
        String fileName = parts[parts.length - 1].trim();
        String stem = fileName.replaceAll("\\.[^.]+$", "");
        String cleanVideoFolder = sanitizeFolderSegment(stem);
        if (cleanVideoFolder.isBlank()) {
            cleanVideoFolder = "Video_" + Instant.now().getEpochSecond();
        }
        if (SocialAccount.SCOPE_FLOW.equals(SocialAccount.normalizeScope(studioScope))) {
            return List.of(cleanVideoFolder, "06_Final_Video");
        }
        return List.of(cleanVideoFolder);
    }

    private static String escapeDriveQueryLiteral(String value) {
        return value.replace("\\", "\\\\").replace("'", "\\'");
    }

    public List<SocialAccount> findAllDriveAccounts(String userId) {
        return socialAccountRepository.findByUserId(userId).stream()
                .filter(a -> a.getPlatform() == SocialAccount.Platform.GOOGLE_DRIVE
                        && a.getStatus() == SocialAccount.Status.CONNECTED)
                .toList();
    }

    public Optional<SocialAccount> findDriveAccount(String userId) {
        return findDriveAccount(userId, SocialAccount.SCOPE_MOTION);
    }

    /**
     * Resolves the connected Google Drive account for the requested studioScope ("MOTION" or "FLOW"),
     * gracefully falling back to the user's other connected Google Drive if the dedicated studio Drive
     * has not been connected yet.
     */
    public Optional<SocialAccount> findDriveAccount(String userId, String studioScope) {
        List<SocialAccount> drives = findAllDriveAccounts(userId);
        if (drives.isEmpty()) return Optional.empty();
        String target = SocialAccount.normalizeScope(studioScope);
        return drives.stream()
                .filter(a -> target.equals(a.getStudioScope()))
                .findFirst()
                .or(() -> drives.stream().findFirst());
    }

    public Optional<SocialAccount> findDriveAccountStrict(String userId, String studioScope) {
        String target = SocialAccount.normalizeScope(studioScope);
        return findAllDriveAccounts(userId).stream()
                .filter(a -> target.equals(a.getStudioScope()))
                .findFirst();
    }

    /**
     * Resolves an ordered, deduplicated list of ALL connected Google Drive accounts for a MediaAsset:
     *   1. Recorded driveAccountId (exact Drive where this video was uploaded)
     *   2. Studio-matching Drive (FLOW vs MOTION)
     *   3. Any other connected Drive of the owner (automatic fallback for older Flow videos uploaded
     *      to the user's Motion Drive before a separate Google Flow Drive was connected!)
     */
    public List<SocialAccount> findDriveAccountsOrderedForAsset(MediaAsset asset) {
        if (asset == null || asset.getUser() == null) return List.of();
        Map<String, SocialAccount> ordered = new LinkedHashMap<>();
        if (asset.getDriveAccountId() != null && !asset.getDriveAccountId().isBlank()) {
            socialAccountRepository.findById(asset.getDriveAccountId())
                    .filter(a -> a.getPlatform() == SocialAccount.Platform.GOOGLE_DRIVE
                            && a.getStatus() == SocialAccount.Status.CONNECTED)
                    .ifPresent(a -> ordered.put(a.getId(), a));
        }
        String scope = asset.resolveStudioScope();
        List<SocialAccount> all = findAllDriveAccounts(asset.getUser().getId());
        for (SocialAccount a : all) {
            if (scope.equals(a.getStudioScope())) {
                ordered.putIfAbsent(a.getId(), a);
            }
        }
        for (SocialAccount a : all) {
            ordered.putIfAbsent(a.getId(), a);
        }
        return new ArrayList<>(ordered.values());
    }

    public Optional<SocialAccount> findDriveAccountForAsset(MediaAsset asset) {
        List<SocialAccount> ordered = findDriveAccountsOrderedForAsset(asset);
        return ordered.isEmpty() ? Optional.empty() : Optional.of(ordered.get(0));
    }

    public String ensureStudioFolder(SocialAccount driveAcc, String accessToken) throws Exception {
        return ensureStudioFolder(driveAcc, accessToken, driveAcc.getStudioScope());
    }

    public String ensureStudioFolder(SocialAccount driveAcc, String accessToken, String studioScope) throws Exception {
        String normalizedScope = (studioScope != null && !studioScope.isBlank())
                ? SocialAccount.normalizeScope(studioScope)
                : driveAcc.getStudioScope();
        String cacheKey = driveAcc.getId() + "::ROOT::" + normalizedScope;
        String cached = folderCache.get(cacheKey);
        if (cached != null) return cached;

        Object lock = folderLocks.computeIfAbsent(cacheKey, k -> new Object());
        synchronized (lock) {
            cached = folderCache.get(cacheKey);
            if (cached != null) return cached;

            String folderName = studioRootFolderName(normalizedScope);
            String q = "name='" + escapeDriveQueryLiteral(folderName)
                    + "' and mimeType='application/vnd.google-apps.folder' and trashed=false";
            String searchUrl = "https://www.googleapis.com/drive/v3/files?q="
                    + URLEncoder.encode(q, StandardCharsets.UTF_8)
                    + "&fields=files(id,name)&pageSize=5";
            HttpRequest searchReq = HttpRequest.newBuilder(URI.create(searchUrl))
                    .header("Authorization", "Bearer " + accessToken)
                    .GET()
                    .build();
            HttpResponse<String> searchRes = httpClient.send(searchReq, HttpResponse.BodyHandlers.ofString());
            if (searchRes.statusCode() < 300) {
                JsonNode files = objectMapper.readTree(searchRes.body()).path("files");
                if (files.isArray() && !files.isEmpty()) {
                    String id = files.get(0).path("id").asString("");
                    if (!id.isBlank()) {
                        folderCache.put(cacheKey, id);
                        return id;
                    }
                }
            }

            String metaJson = objectMapper.writeValueAsString(Map.of(
                    "name", folderName,
                    "mimeType", "application/vnd.google-apps.folder"
            ));
            HttpRequest createReq = HttpRequest.newBuilder(URI.create("https://www.googleapis.com/drive/v3/files?fields=id"))
                    .header("Authorization", "Bearer " + accessToken)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(metaJson))
                    .build();
            HttpResponse<String> createRes = httpClient.send(createReq, HttpResponse.BodyHandlers.ofString());
            if (createRes.statusCode() >= 300) {
                throw new IllegalStateException("Failed to create " + folderName + " folder in Drive (" + createRes.statusCode() + ")");
            }
            String folderId = objectMapper.readTree(createRes.body()).path("id").asString("");
            if (!folderId.isBlank()) {
                folderCache.put(cacheKey, folderId);
            }
            return folderId;
        }
    }

    /**
     * Finds or creates a single child folder inside parentFolderId, synchronized per key
     * so concurrent image uploads never create duplicate Drive folders.
     */
    public String ensureChildFolder(
            SocialAccount driveAcc,
            String accessToken,
            String parentFolderId,
            String rawChildName
    ) throws Exception {
        String childName = sanitizeFolderSegment(rawChildName);
        if (childName.isBlank()) return parentFolderId;
        String cacheKey = driveAcc.getId() + "::" + parentFolderId + "::" + childName.toLowerCase();
        String cached = folderCache.get(cacheKey);
        if (cached != null) return cached;

        Object lock = folderLocks.computeIfAbsent(cacheKey, k -> new Object());
        synchronized (lock) {
            cached = folderCache.get(cacheKey);
            if (cached != null) return cached;

            String q = "name='" + escapeDriveQueryLiteral(childName)
                    + "' and '" + escapeDriveQueryLiteral(parentFolderId)
                    + "' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false";
            String searchUrl = "https://www.googleapis.com/drive/v3/files?q="
                    + URLEncoder.encode(q, StandardCharsets.UTF_8)
                    + "&fields=files(id,name)&pageSize=5";
            HttpRequest searchReq = HttpRequest.newBuilder(URI.create(searchUrl))
                    .header("Authorization", "Bearer " + accessToken)
                    .GET()
                    .build();
            HttpResponse<String> searchRes = httpClient.send(searchReq, HttpResponse.BodyHandlers.ofString());
            if (searchRes.statusCode() < 300) {
                JsonNode files = objectMapper.readTree(searchRes.body()).path("files");
                if (files.isArray() && !files.isEmpty()) {
                    String id = files.get(0).path("id").asString("");
                    if (!id.isBlank()) {
                        folderCache.put(cacheKey, id);
                        return id;
                    }
                }
            }

            String metaJson = objectMapper.writeValueAsString(Map.of(
                    "name", childName,
                    "mimeType", "application/vnd.google-apps.folder",
                    "parents", List.of(parentFolderId)
            ));
            HttpRequest createReq = HttpRequest.newBuilder(URI.create("https://www.googleapis.com/drive/v3/files?fields=id"))
                    .header("Authorization", "Bearer " + accessToken)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(metaJson))
                    .build();
            HttpResponse<String> createRes = httpClient.send(createReq, HttpResponse.BodyHandlers.ofString());
            if (createRes.statusCode() >= 300) {
                throw new IllegalStateException("Failed to create folder '" + childName + "' in Drive (" + createRes.statusCode() + ")");
            }
            String folderId = objectMapper.readTree(createRes.body()).path("id").asString("");
            if (folderId.isBlank()) {
                throw new IllegalStateException("Google Drive returned blank id creating folder '" + childName + "'");
            }
            folderCache.put(cacheKey, folderId);
            return folderId;
        }
    }

    public NestedFolderResult ensureNestedFolderPath(
            SocialAccount driveAcc,
            String accessToken,
            List<String> segments
    ) throws Exception {
        return ensureNestedFolderPath(driveAcc, accessToken, segments, driveAcc.getStudioScope());
    }

    public NestedFolderResult ensureNestedFolderPath(
            SocialAccount driveAcc,
            String accessToken,
            List<String> segments,
            String studioScope
    ) throws Exception {
        String currentId = ensureStudioFolder(driveAcc, accessToken, studioScope);
        String videoRootId = currentId;
        int depth = 0;
        if (segments != null) {
            for (String rawSeg : segments) {
                String seg = sanitizeFolderSegment(rawSeg);
                if (seg.isBlank()) continue;
                currentId = ensureChildFolder(driveAcc, accessToken, currentId, seg);
                if (depth == 0) {
                    videoRootId = currentId;
                }
                depth++;
            }
        }
        return new NestedFolderResult(currentId, videoRootId, folderUrl(videoRootId));
    }

    /**
     * Initiates a Google Drive Resumable Upload session so pc-connector can PUT
     * the video/thumbnail directly to the user's Google Drive without sending
     * OAuth tokens to the PC or buffering large files on the GCP VM.
     */
    public String initiateResumableUpload(SocialAccount driveAcc, String fileName, String mimeType) throws Exception {
        return initiateResumableUploadInFolder(driveAcc, List.of(), fileName, mimeType, driveAcc.getStudioScope());
    }

    public String initiateResumableUploadInFolder(
            SocialAccount driveAcc,
            List<String> subFolders,
            String fileName,
            String mimeType
    ) throws Exception {
        return initiateResumableUploadInFolder(driveAcc, subFolders, fileName, mimeType, driveAcc.getStudioScope());
    }

    public String initiateResumableUploadInFolder(
            SocialAccount driveAcc,
            List<String> subFolders,
            String fileName,
            String mimeType,
            String studioScope
    ) throws Exception {
        String accessToken = oauthService.getValidAccessToken(driveAcc);
        NestedFolderResult folderRes = ensureNestedFolderPath(driveAcc, accessToken, subFolders, studioScope);
        String folderId = folderRes.leafFolderId();

        Map<String, Object> metadata = folderId != null && !folderId.isBlank()
                ? Map.of("name", fileName, "mimeType", mimeType, "parents", List.of(folderId))
                : Map.of("name", fileName, "mimeType", mimeType);
        String metaJson = objectMapper.writeValueAsString(metadata);

        HttpRequest initReq = HttpRequest.newBuilder(
                        URI.create("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id"))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", "application/json; charset=UTF-8")
                .header("X-Upload-Content-Type", mimeType)
                .POST(HttpRequest.BodyPublishers.ofString(metaJson))
                .build();

        HttpResponse<String> res = httpClient.send(initReq, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() >= 300) {
            throw new IllegalStateException("Google Drive resumable init failed (" + res.statusCode() + "): " + res.body());
        }
        return res.headers().firstValue("location")
                .orElseThrow(() -> new IllegalStateException("Google Drive did not return resumable upload Location"));
    }

    /**
     * Uploads or updates-in-place a story asset (character sheet, environment plate, QA sheet,
     * start frame, script, bible, or manifest) inside its organized per-video folder on Drive.
     * Re-uploading a regenerated sheet replaces the existing file in place (zero duplicates).
     */
    public DriveFileUploadResult upsertFileInFolder(
            SocialAccount driveAcc,
            List<String> subFolders,
            String rawFileName,
            String mimeType,
            byte[] bytes
    ) throws Exception {
        return upsertFileInFolder(driveAcc, subFolders, rawFileName, mimeType, bytes, driveAcc.getStudioScope());
    }

    public DriveFileUploadResult upsertFileInFolder(
            SocialAccount driveAcc,
            List<String> subFolders,
            String rawFileName,
            String mimeType,
            byte[] bytes,
            String studioScope
    ) throws Exception {
        String fileName = sanitizeFolderSegment(rawFileName);
        if (fileName.isBlank()) {
            throw new IllegalArgumentException("fileName is required");
        }
        String ct = (mimeType != null && !mimeType.isBlank()) ? mimeType : "application/octet-stream";
        String accessToken = oauthService.getValidAccessToken(driveAcc);
        NestedFolderResult folderRes = ensureNestedFolderPath(driveAcc, accessToken, subFolders, studioScope);
        String leafFolderId = folderRes.leafFolderId();

        // Check if this exact filename already exists in this organized subfolder -> update in place!
        String existingId = findFileInFolder(accessToken, leafFolderId, fileName);
        if (existingId != null && !existingId.isBlank()) {
            HttpRequest patchReq = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/upload/drive/v3/files/"
                                    + URLEncoder.encode(existingId, StandardCharsets.UTF_8)
                                    + "?uploadType=media&fields=id"))
                    .header("Authorization", "Bearer " + accessToken)
                    .header("Content-Type", ct)
                    .timeout(Duration.ofSeconds(60))
                    .method("PATCH", HttpRequest.BodyPublishers.ofByteArray(bytes != null ? bytes : new byte[0]))
                    .build();
            HttpResponse<String> patchRes = httpClient.send(patchReq, HttpResponse.BodyHandlers.ofString());
            if (patchRes.statusCode() < 300) {
                String updatedId = objectMapper.readTree(patchRes.body()).path("id").asString(existingId);
                return new DriveFileUploadResult(
                        updatedId,
                        viewUrl(updatedId),
                        folderRes.videoRootFolderId(),
                        folderRes.videoRootFolderUrl(),
                        true
                );
            }
            log.warn("Drive PATCH update for {} returned {}; falling back to multipart create", fileName, patchRes.statusCode());
        }

        // Create new file inside leafFolderId via multipart/related upload
        String boundary = "socialstudio_" + java.util.UUID.randomUUID().toString().replace("-", "");
        String metaJson = objectMapper.writeValueAsString(Map.of(
                "name", fileName,
                "mimeType", ct,
                "parents", List.of(leafFolderId)
        ));
        byte[] headBytes = ("--" + boundary + "\r\n"
                + "Content-Type: application/json; charset=UTF-8\r\n\r\n"
                + metaJson + "\r\n"
                + "--" + boundary + "\r\n"
                + "Content-Type: " + ct + "\r\n\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] payloadBytes = bytes != null ? bytes : new byte[0];
        byte[] tailBytes = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);

        byte[] multipartBody = new byte[headBytes.length + payloadBytes.length + tailBytes.length];
        System.arraycopy(headBytes, 0, multipartBody, 0, headBytes.length);
        System.arraycopy(payloadBytes, 0, multipartBody, headBytes.length, payloadBytes.length);
        System.arraycopy(tailBytes, 0, multipartBody, headBytes.length + payloadBytes.length, tailBytes.length);

        HttpRequest createReq = HttpRequest.newBuilder(
                        URI.create("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id"))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", "multipart/related; boundary=" + boundary)
                .timeout(Duration.ofSeconds(60))
                .POST(HttpRequest.BodyPublishers.ofByteArray(multipartBody))
                .build();
        HttpResponse<String> createRes = httpClient.send(createReq, HttpResponse.BodyHandlers.ofString());
        if (createRes.statusCode() >= 300) {
            throw new IllegalStateException("Google Drive upload failed for " + fileName + " (" + createRes.statusCode() + "): " + createRes.body());
        }
        String fileId = objectMapper.readTree(createRes.body()).path("id").asString("");
        return new DriveFileUploadResult(
                fileId,
                viewUrl(fileId),
                folderRes.videoRootFolderId(),
                folderRes.videoRootFolderUrl(),
                false
        );
    }

    private String findFileInFolder(String accessToken, String parentFolderId, String fileName) {
        try {
            String q = "name='" + escapeDriveQueryLiteral(fileName)
                    + "' and '" + escapeDriveQueryLiteral(parentFolderId)
                    + "' in parents and mimeType!='application/vnd.google-apps.folder' and trashed=false";
            String searchUrl = "https://www.googleapis.com/drive/v3/files?q="
                    + URLEncoder.encode(q, StandardCharsets.UTF_8)
                    + "&fields=files(id)&pageSize=1";
            HttpRequest req = HttpRequest.newBuilder(URI.create(searchUrl))
                    .header("Authorization", "Bearer " + accessToken)
                    .GET()
                    .build();
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() < 300) {
                JsonNode files = objectMapper.readTree(res.body()).path("files");
                if (files.isArray() && !files.isEmpty()) {
                    return files.get(0).path("id").asString("");
                }
            }
        } catch (Exception e) {
            log.debug("Drive findFileInFolder lookup failed for {}: {}", fileName, e.getMessage());
        }
        return null;
    }

    public record DownloadedDriveAsset(byte[] bytes, String contentType) {}

    public DownloadedDriveAsset downloadAssetWithFallback(
            List<SocialAccount> driveAccounts,
            String fileId,
            String defaultContentType
    ) throws Exception {
        if (driveAccounts == null || driveAccounts.isEmpty()) {
            throw new IllegalStateException("Google Drive account is not connected for this user");
        }
        int lastStatus = 404;
        Exception lastErr = null;
        for (int i = 0; i < driveAccounts.size(); i++) {
            SocialAccount driveAcc = driveAccounts.get(i);
            boolean hasNext = (i + 1) < driveAccounts.size();
            String accessToken;
            try {
                accessToken = oauthService.getValidAccessToken(driveAcc);
            } catch (Exception e) {
                lastErr = e;
                if (hasNext) {
                    log.debug("Drive {} token failed for {}: {}; trying next connected Drive",
                            driveAcc.getAccountName(), fileId, e.getMessage());
                    continue;
                }
                throw e;
            }
            HttpRequest req = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media"))
                    .header("Authorization", "Bearer " + accessToken)
                    .timeout(Duration.ofSeconds(30))
                    .GET()
                    .build();
            HttpResponse<byte[]> res = httpClient.send(req, HttpResponse.BodyHandlers.ofByteArray());
            lastStatus = res.statusCode();
            if (lastStatus < 300) {
                String ct = res.headers().firstValue("content-type").orElse("");
                if (ct.isBlank() || "application/octet-stream".equalsIgnoreCase(ct)) {
                    ct = defaultContentType != null && !defaultContentType.isBlank() ? defaultContentType : "image/jpeg";
                }
                return new DownloadedDriveAsset(res.body(), ct);
            }
            if ((lastStatus == 404 || lastStatus == 403 || lastStatus == 401) && hasNext) {
                log.debug("Drive {} returned {} downloading asset {}; trying next connected Drive",
                        driveAcc.getAccountName(), lastStatus, fileId);
                continue;
            }
            break;
        }
        if (lastErr != null && lastStatus == 404) {
            throw lastErr;
        }
        throw new IllegalStateException("Google Drive image fetch failed (" + lastStatus + ")");
    }

    public byte[] downloadBytes(SocialAccount driveAcc, String fileId) throws Exception {
        return downloadBytesWithFallback(List.of(driveAcc), fileId);
    }

    public byte[] downloadBytesWithFallback(List<SocialAccount> driveAccounts, String fileId) throws Exception {
        if (driveAccounts == null || driveAccounts.isEmpty()) {
            throw new IllegalStateException("Google Drive account is not connected for this user");
        }
        int lastStatus = 404;
        for (int i = 0; i < driveAccounts.size(); i++) {
            SocialAccount driveAcc = driveAccounts.get(i);
            String accessToken = oauthService.getValidAccessToken(driveAcc);
            HttpRequest req = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media"))
                    .header("Authorization", "Bearer " + accessToken)
                    .GET()
                    .build();
            HttpResponse<byte[]> res = httpClient.send(req, HttpResponse.BodyHandlers.ofByteArray());
            lastStatus = res.statusCode();
            if (lastStatus < 300) {
                return res.body();
            }
            if ((lastStatus == 404 || lastStatus == 403) && i + 1 < driveAccounts.size()) {
                log.debug("Drive {} returned {} downloading {}; trying next connected Drive",
                        driveAcc.getAccountName(), lastStatus, fileId);
                continue;
            }
            break;
        }
        throw new IllegalStateException("Google Drive download failed (" + lastStatus + ")");
    }

    /**
     * Streams a Google Drive file directly to a local file on disk using constant ~64 KB RAM
     * (safe for 500 MB - 2 GB+ 16:9 long-form videos on small VMs), with automatic 404/403
     * fallback across all connected Drive accounts of the user.
     */
    public SocialAccount downloadToFileWithFallback(
            List<SocialAccount> driveAccounts,
            String fileId,
            Path destPath
    ) throws Exception {
        if (driveAccounts == null || driveAccounts.isEmpty()) {
            throw new IllegalStateException("Google Drive account is not connected for this user");
        }
        int lastStatus = 404;
        for (int i = 0; i < driveAccounts.size(); i++) {
            SocialAccount driveAcc = driveAccounts.get(i);
            String accessToken = oauthService.getValidAccessToken(driveAcc);
            HttpRequest req = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media"))
                    .header("Authorization", "Bearer " + accessToken)
                    .timeout(Duration.ofMinutes(15))
                    .GET()
                    .build();
            HttpResponse<InputStream> res = httpClient.send(req, HttpResponse.BodyHandlers.ofInputStream());
            lastStatus = res.statusCode();
            try (InputStream in = res.body()) {
                if (lastStatus < 300) {
                    Files.copy(in, destPath, StandardCopyOption.REPLACE_EXISTING);
                    return driveAcc;
                }
            }
            if ((lastStatus == 404 || lastStatus == 403) && i + 1 < driveAccounts.size()) {
                log.debug("Drive {} returned {} streaming {} to disk; trying next connected Drive",
                        driveAcc.getAccountName(), lastStatus, fileId);
                continue;
            }
            break;
        }
        throw new IllegalStateException("Google Drive streaming download failed (" + lastStatus + ")");
    }

    public void streamToResponse(
            SocialAccount driveAcc,
            String fileId,
            String rangeHeader,
            String defaultContentType,
            HttpServletResponse response
    ) throws Exception {
        streamToResponseWithFallback(List.of(driveAcc), fileId, rangeHeader, defaultContentType, response, false);
    }

    public void streamToResponse(
            SocialAccount driveAcc,
            String fileId,
            String rangeHeader,
            String defaultContentType,
            HttpServletResponse response,
            boolean headOnly
    ) throws Exception {
        streamToResponseWithFallback(List.of(driveAcc), fileId, rangeHeader, defaultContentType, response, headOnly);
    }

    /**
     * Streams a Google Drive file cleanly with automatic 404/403 fallback across all connected Drive
     * accounts of the user (so pre-migration Flow videos stored on the Motion Drive continue playing
     * seamlessly after connecting a dedicated Google Flow Drive). Returns the winning Drive account
     * on success so callers can persist driveAccountId for instant future playback.
     */
    public Optional<SocialAccount> streamToResponseWithFallback(
            List<SocialAccount> driveAccounts,
            String fileId,
            String rangeHeader,
            String defaultContentType,
            HttpServletResponse response,
            boolean headOnly
    ) throws Exception {
        if (driveAccounts == null || driveAccounts.isEmpty()) {
            response.setStatus(HttpServletResponse.SC_BAD_REQUEST);
            return Optional.empty();
        }
        for (int i = 0; i < driveAccounts.size(); i++) {
            SocialAccount driveAcc = driveAccounts.get(i);
            boolean hasNext = (i + 1) < driveAccounts.size();
            String accessToken;
            try {
                accessToken = oauthService.getValidAccessToken(driveAcc);
            } catch (Exception tokenErr) {
                if (hasNext) {
                    log.debug("Drive {} token refresh failed for {}: {}; trying next connected Drive",
                            driveAcc.getAccountName(), fileId, tokenErr.getMessage());
                    continue;
                }
                throw tokenErr;
            }

            if (headOnly) {
                HttpRequest metaReq = HttpRequest.newBuilder(
                                URI.create("https://www.googleapis.com/drive/v3/files/" + fileId + "?fields=size,mimeType"))
                        .header("Authorization", "Bearer " + accessToken)
                        .GET()
                        .build();
                HttpResponse<String> metaRes = httpClient.send(metaReq, HttpResponse.BodyHandlers.ofString());
                int status = metaRes.statusCode();
                if ((status == 404 || status == 403 || status == 401) && hasNext) {
                    log.debug("Drive {} returned {} on HEAD {}; trying next connected Drive",
                            driveAcc.getAccountName(), status, fileId);
                    continue;
                }
                if (status >= 300) {
                    response.setStatus(status);
                    return Optional.empty();
                }
                JsonNode meta = objectMapper.readTree(metaRes.body());
                String mime = meta.path("mimeType").asString("");
                if (mime.isBlank() || "application/octet-stream".equalsIgnoreCase(mime)) {
                    mime = defaultContentType;
                }
                long size = parseLong(meta.path("size").asString("0"));
                response.setStatus(HttpServletResponse.SC_OK);
                response.setHeader("Accept-Ranges", "bytes");
                response.setHeader("Cache-Control", "private, max-age=1800");
                response.setContentType(mime);
                if (size > 0) {
                    response.setHeader("Content-Length", String.valueOf(size));
                }
                return Optional.of(driveAcc);
            }

            var builder = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media"))
                    .header("Authorization", "Bearer " + accessToken)
                    .GET();
            if (rangeHeader != null && !rangeHeader.isBlank()) {
                builder.header("Range", rangeHeader);
            }

            HttpResponse<InputStream> res = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofInputStream());
            int status = res.statusCode();
            if ((status == 404 || status == 403 || status == 401) && hasNext) {
                try (InputStream ignored = res.body()) {
                    // close upstream stream cleanly before trying next Drive
                } catch (Exception ignored) {
                }
                log.debug("Drive {} returned {} on GET {}; trying next connected Drive",
                        driveAcc.getAccountName(), status, fileId);
                continue;
            }

            response.setStatus(status);
            response.setHeader("Accept-Ranges", "bytes");
            response.setHeader("Cache-Control", "private, max-age=3600");
            String contentType = res.headers().firstValue("content-type").orElse("");
            if (status < 300 && (contentType.isBlank() || "application/octet-stream".equalsIgnoreCase(contentType))) {
                contentType = defaultContentType;
            }
            response.setContentType(!contentType.isBlank() ? contentType : defaultContentType);
            res.headers().firstValue("content-range").ifPresent(v -> response.setHeader("Content-Range", v));
            res.headers().firstValue("content-length").ifPresent(v -> response.setHeader("Content-Length", v));

            try (InputStream in = res.body(); var out = response.getOutputStream()) {
                in.transferTo(out);
                out.flush();
            } catch (Exception e) {
                log.debug("Client closed Drive stream early for {}: {}", fileId, e.getMessage());
            }
            return status < 300 ? Optional.of(driveAcc) : Optional.empty();
        }
        return Optional.empty();
    }

    public record DriveQuota(
            long totalBytes,
            long usedBytes,
            long remainingBytes,
            long usedInDriveBytes,
            long usedInTrashBytes
    ) {}

    public Optional<DriveQuota> getStorageQuota(SocialAccount driveAcc) {
        try {
            String accessToken = oauthService.getValidAccessToken(driveAcc);
            HttpRequest req = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/drive/v3/about?fields=storageQuota"))
                    .header("Authorization", "Bearer " + accessToken)
                    .GET()
                    .build();
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() >= 300) {
                log.warn("Google Drive quota check failed ({}): {}", res.statusCode(), res.body());
                return Optional.empty();
            }
            JsonNode q = objectMapper.readTree(res.body()).path("storageQuota");
            long limit = parseLong(q.path("limit").asString("0"));
            long usage = parseLong(q.path("usage").asString("0"));
            long usageInDrive = parseLong(q.path("usageInDrive").asString("0"));
            long usageInTrash = parseLong(q.path("usageInDriveTrash").asString("0"));
            long remaining = limit > 0 ? Math.max(0L, limit - usage) : 0L;
            return Optional.of(new DriveQuota(limit, usage, remaining, usageInDrive, usageInTrash));
        } catch (Exception e) {
            log.warn("Failed to read Google Drive storageQuota: {}", e.getMessage());
            return Optional.empty();
        }
    }

    /**
     * Permanently deletes a file from Google Drive (immediately freeing quota).
     * Returns true if deleted or already missing (404).
     */
    public boolean deleteFile(SocialAccount driveAcc, String fileId) {
        if (fileId == null || fileId.isBlank()) return false;
        try {
            String accessToken = oauthService.getValidAccessToken(driveAcc);
            HttpRequest req = HttpRequest.newBuilder(
                            URI.create("https://www.googleapis.com/drive/v3/files/" + fileId))
                    .header("Authorization", "Bearer " + accessToken)
                    .DELETE()
                    .build();
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() < 300 || res.statusCode() == 404) {
                return true;
            }
            log.warn("Google Drive delete failed for {} ({}): {}", fileId, res.statusCode(), res.body());
            return false;
        } catch (Exception e) {
            log.warn("Failed to delete Google Drive file {}: {}", fileId, e.getMessage());
            return false;
        }
    }

    public record FolderInfo(String id, String name, List<String> parents) {}

    public record DriveMediaItem(
            String videoFileId,
            String thumbFileId,
            String fileName,
            Long fileSizeBytes,
            Integer durationSec,
            String resolution,
            String aspectRatio,
            Instant createdAt,
            String studioScope
    ) {}

    /**
     * Walks a Google Drive file's ancestor folder chain to determine whether it lives inside
     * `"Social Studio - Google Flow"` (FLOW) or `"Social Studio"` (MOTION), ensuring strict
     * per-chat video separation even when Motion Studio and Google Flow share the exact same
     * Google Drive account.
     */
    public static String resolveScopeFromAncestors(
            List<String> directParentIds,
            Map<String, FolderInfo> folderIndex,
            String fallbackScope
    ) {
        if (directParentIds != null && !directParentIds.isEmpty() && folderIndex != null && !folderIndex.isEmpty()) {
            java.util.ArrayDeque<String> queue = new java.util.ArrayDeque<>(directParentIds);
            java.util.Set<String> visited = new java.util.HashSet<>();
            boolean sawMotionRoot = false;
            int steps = 0;
            while (!queue.isEmpty() && steps < 64) {
                steps++;
                String fid = queue.poll();
                if (fid == null || fid.isBlank() || !visited.add(fid)) continue;
                FolderInfo info = folderIndex.get(fid);
                if (info == null) continue;
                String name = info.name() != null ? info.name().trim() : "";
                if (FLOW_ROOT_FOLDER.equalsIgnoreCase(name)) {
                    return SocialAccount.SCOPE_FLOW;
                }
                if (MOTION_ROOT_FOLDER.equalsIgnoreCase(name)) {
                    sawMotionRoot = true;
                }
                if (info.parents() != null) {
                    for (String p : info.parents()) {
                        if (p != null && !p.isBlank() && !visited.contains(p)) {
                            queue.add(p);
                        }
                    }
                }
            }
            if (sawMotionRoot) {
                return SocialAccount.SCOPE_MOTION;
            }
        }
        return SocialAccount.normalizeScope(fallbackScope);
    }

    private Map<String, FolderInfo> listStudioFolders(String accessToken) {
        Map<String, FolderInfo> index = new HashMap<>();
        try {
            String q = "trashed=false and mimeType='application/vnd.google-apps.folder'";
            String pageToken = null;
            for (int page = 0; page < 5; page++) {
                String url = "https://www.googleapis.com/drive/v3/files?q="
                        + URLEncoder.encode(q, StandardCharsets.UTF_8)
                        + "&pageSize=200"
                        + "&fields=" + URLEncoder.encode("nextPageToken,files(id,name,parents)", StandardCharsets.UTF_8)
                        + (pageToken != null && !pageToken.isBlank()
                            ? "&pageToken=" + URLEncoder.encode(pageToken, StandardCharsets.UTF_8)
                            : "");
                HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                        .header("Authorization", "Bearer " + accessToken)
                        .GET()
                        .build();
                HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() >= 300) {
                    log.debug("Google Drive listStudioFolders returned {}", res.statusCode());
                    break;
                }
                JsonNode root = objectMapper.readTree(res.body());
                JsonNode files = root.path("files");
                if (files.isArray()) {
                    for (JsonNode f : files) {
                        String id = f.path("id").asString("").trim();
                        if (id.isBlank()) continue;
                        String name = f.path("name").asString("").trim();
                        List<String> parents = extractParents(f);
                        index.put(id, new FolderInfo(id, name, parents));
                    }
                }
                pageToken = root.path("nextPageToken").asString("");
                if (pageToken.isBlank()) break;
            }
        } catch (Exception e) {
            log.debug("Failed listing Google Drive studio folders: {}", e.getMessage());
        }
        return index;
    }

    private static List<String> extractParents(JsonNode node) {
        JsonNode pNode = node.path("parents");
        if (!pNode.isArray() || pNode.isEmpty()) return List.of();
        List<String> out = new ArrayList<>(pNode.size());
        for (JsonNode p : pNode) {
            String s = p.asString("").trim();
            if (!s.isBlank()) out.add(s);
        }
        return out;
    }

    public List<DriveMediaItem> listStudioVideos(SocialAccount driveAcc) {
        return listStudioVideos(driveAcc, null);
    }

    /**
     * Lists non-trashed videos (and pairs matching *_thumb.* thumbnails) created by Social Studio
     * inside the user's connected Google Drive, tagging each video with its exact studioScope
     * ("MOTION" under "Social Studio" vs "FLOW" under "Social Studio - Google Flow").
     * When filterScopeOrNull is provided, returns ONLY videos belonging to that studio's folder tree.
     */
    public List<DriveMediaItem> listStudioVideos(SocialAccount driveAcc, String filterScopeOrNull) {
        List<JsonNode> allFiles = new ArrayList<>();
        Map<String, FolderInfo> folderIndex;
        try {
            String accessToken = oauthService.getValidAccessToken(driveAcc);
            folderIndex = listStudioFolders(accessToken);
            // With drive.file scope, Drive already restricts results to Social Studio-created files.
            // Filter to videos & *_thumb.* so organized per-video story images/QA sheets never push
            // videos off paginated results.
            String q = "trashed=false and mimeType!='application/vnd.google-apps.folder'"
                    + " and (mimeType contains 'video/' or name contains '.mp4' or name contains '.mov'"
                    + " or name contains '.webm' or name contains '.mkv' or name contains '_thumb.')";
            String pageToken = null;
            for (int page = 0; page < 5; page++) {
                String url = "https://www.googleapis.com/drive/v3/files?q="
                        + URLEncoder.encode(q, StandardCharsets.UTF_8)
                        + "&orderBy=" + URLEncoder.encode("createdTime desc", StandardCharsets.UTF_8)
                        + "&pageSize=100"
                        + "&fields=" + URLEncoder.encode(
                                "nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,videoMediaMetadata(width,height,durationMillis))",
                                StandardCharsets.UTF_8)
                        + (pageToken != null && !pageToken.isBlank()
                            ? "&pageToken=" + URLEncoder.encode(pageToken, StandardCharsets.UTF_8)
                            : "");
                HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                        .header("Authorization", "Bearer " + accessToken)
                        .GET()
                        .build();
                HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() >= 300) {
                    log.warn("Google Drive listStudioVideos failed ({}): {}", res.statusCode(), res.body());
                    break;
                }
                JsonNode root = objectMapper.readTree(res.body());
                JsonNode files = root.path("files");
                if (files.isArray()) {
                    for (JsonNode f : files) {
                        allFiles.add(f);
                    }
                }
                pageToken = root.path("nextPageToken").asString("");
                if (pageToken.isBlank()) break;
            }
        } catch (Exception e) {
            log.warn("Failed listing Google Drive studio videos: {}", e.getMessage());
            return List.of();
        }

        // Index thumbnails by lowercase filename stem (strip "_thumb.<ext>")
        Map<String, String> thumbByStem = new HashMap<>();
        for (JsonNode f : allFiles) {
            String id = f.path("id").asString("").trim();
            String name = f.path("name").asString("").trim();
            String lower = name.toLowerCase();
            if (!id.isBlank() && lower.matches(".*_thumb\\.(jpg|jpeg|png|webp)$")) {
                String stem = lower.replaceAll("_thumb\\.(jpg|jpeg|png|webp)$", "");
                thumbByStem.putIfAbsent(stem, id);
            }
        }

        String normalizedFilter = (filterScopeOrNull != null && !filterScopeOrNull.isBlank())
                ? SocialAccount.normalizeScope(filterScopeOrNull)
                : null;

        List<DriveMediaItem> videos = new ArrayList<>();
        for (JsonNode f : allFiles) {
            String id = f.path("id").asString("").trim();
            String name = f.path("name").asString("").trim();
            String mime = f.path("mimeType").asString("").toLowerCase();
            String lower = name.toLowerCase();
            boolean isVideo = mime.startsWith("video/")
                    || lower.endsWith(".mp4")
                    || lower.endsWith(".mov")
                    || lower.endsWith(".webm")
                    || lower.endsWith(".mkv");
            if (id.isBlank() || name.isBlank() || !isVideo) continue;

            long size = parseLong(f.path("size").asString("0"));
            if (size <= 0L) continue;

            String resolvedScope = resolveScopeFromAncestors(
                    extractParents(f), folderIndex, driveAcc.getStudioScope());
            if (normalizedFilter != null && !normalizedFilter.equals(resolvedScope)) {
                continue;
            }

            String stem = lower.replaceAll("\\.[^.]+$", "");
            String thumbId = thumbByStem.get(stem);

            Instant created = parseInstantOrNow(
                    f.path("createdTime").asString(""),
                    f.path("modifiedTime").asString("")
            );

            JsonNode vmeta = f.path("videoMediaMetadata");
            Integer width = vmeta.has("width") && !vmeta.get("width").isNull() ? vmeta.get("width").asInt() : null;
            Integer height = vmeta.has("height") && !vmeta.get("height").isNull() ? vmeta.get("height").asInt() : null;
            long durMs = parseLong(vmeta.path("durationMillis").asString("0"));
            Integer durationSec = durMs > 0 ? (int) Math.max(1L, Math.round(durMs / 1000.0)) : null;

            String resolution = (width != null && height != null && width > 0 && height > 0)
                    ? width + "x" + height
                    : null;
            String aspectRatio = null;
            if (width != null && height != null && width > 0 && height > 0) {
                if (height > width) aspectRatio = "9:16";
                else if (width > height) aspectRatio = "16:9";
                else aspectRatio = "1:1";
            }

            videos.add(new DriveMediaItem(id, thumbId, name, size, durationSec, resolution, aspectRatio, created, resolvedScope));
        }

        log.info("Google Drive listStudioVideos for {} (filter={}): {} non-folder files -> {} videos",
                driveAcc.getAccountName(), normalizedFilter != null ? normalizedFilter : "ALL", allFiles.size(), videos.size());
        return videos;
    }

    private static Instant parseInstantOrNow(String primary, String fallback) {
        for (String candidate : List.of(primary != null ? primary : "", fallback != null ? fallback : "")) {
            if (!candidate.isBlank()) {
                try {
                    return Instant.parse(candidate.trim());
                } catch (Exception ignored) {
                }
            }
        }
        return Instant.now();
    }

    private static long parseLong(String value) {
        if (value == null || value.isBlank()) return 0L;
        try {
            return Long.parseLong(value.trim());
        } catch (NumberFormatException e) {
            return 0L;
        }
    }
}
