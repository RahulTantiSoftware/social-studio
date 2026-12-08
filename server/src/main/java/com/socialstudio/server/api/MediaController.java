package com.socialstudio.server.api;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.ChatMessage;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.media.GoogleDriveStorageService;
import com.socialstudio.server.media.R2StorageService;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.ChatMessageRepository;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.PublishJobRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.social.SocialOAuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

@RestController
@RequestMapping("/api/media")
public class MediaController {

    public record MediaAssetDto(
            String id,
            String userId,
            String conversationId,
            String studioScope,
            String fileName,
            String displayTitle,
            String storageProvider,
            Integer durationSec,
            Long fileSizeBytes,
            Double fps,
            String videoCodec,
            String audioCodec,
            String resolution,
            String aspectRatio,
            String syncStatus,
            String videoUrl,
            String thumbUrl,
            String driveUrl,
            Instant createdAt,
            Instant updatedAt
    ) {
        public static MediaAssetDto from(MediaAsset m, R2StorageService r2) {
            String fileName = "video.mp4";
            if (m.getLocalFilePath() != null && !m.getLocalFilePath().isBlank()) {
                String normalized = m.getLocalFilePath().replace('\\', '/');
                int slash = normalized.lastIndexOf('/');
                fileName = slash >= 0 ? normalized.substring(slash + 1) : normalized;
            }
            String title = m.getDisplayTitle();
            if (title == null || title.isBlank()) {
                title = fileName.replaceAll("\\.[^.]+$", "")
                        .replaceFirst("^(?:RivaanshPrep|GramGyanKendra|BrainoraSP|Brainora)[_-]+", "")
                        .replaceAll("[_-]+(?:1080x1920|1920x1080|9x16|16x9)$", "")
                        .replaceAll("[_-]+", " ")
                        .trim();
                if (title.isBlank()) title = fileName;
            }
            boolean ready = m.getSyncStatus() == MediaAsset.SyncStatus.READY;
            boolean inDrive = GoogleDriveStorageService.isDriveKey(m.getR2VideoKey());
            boolean inBundled = isBundledKey(m.getR2VideoKey());
            String provider = m.getStorageProvider() != null
                    ? m.getStorageProvider()
                    : (inDrive ? "GOOGLE_DRIVE" : (inBundled ? "STUDIO_DEMO" : "CLOUD"));
            String videoUrl = null;
            String thumbUrl = null;
            String driveUrl = m.getDriveWebUrl();
            if (ready) {
                if (inDrive) {
                    videoUrl = "/api/media/" + m.getId() + "/stream";
                    thumbUrl = GoogleDriveStorageService.isDriveKey(m.getR2ThumbKey())
                            ? "/api/media/" + m.getId() + "/thumb"
                            : null;
                    if (driveUrl == null || driveUrl.isBlank()) {
                        driveUrl = GoogleDriveStorageService.viewUrl(
                                GoogleDriveStorageService.extractFileId(m.getR2VideoKey()));
                    }
                } else if (inBundled) {
                    videoUrl = "/api/media/" + m.getId() + "/stream";
                    thumbUrl = isBundledKey(m.getR2ThumbKey())
                            ? "/api/media/" + m.getId() + "/thumb"
                            : null;
                } else {
                    videoUrl = r2.presignGetUrl(m.getR2VideoKey(), Duration.ofHours(1));
                    thumbUrl = r2.presignGetUrl(m.getR2ThumbKey(), Duration.ofHours(1));
                }
            }
            return new MediaAssetDto(
                    m.getId(),
                    m.getUser().getId(),
                    m.getConversation() != null ? m.getConversation().getId() : null,
                    m.resolveStudioScope(),
                    fileName,
                    title,
                    provider,
                    m.getDurationSec(),
                    m.getFileSizeBytes(),
                    m.getFps(),
                    m.getVideoCodec(),
                    m.getAudioCodec(),
                    m.getResolution(),
                    m.getAspectRatio(),
                    m.getSyncStatus().name(),
                    videoUrl,
                    thumbUrl,
                    driveUrl,
                    m.getCreatedAt(),
                    m.getUpdatedAt() != null ? m.getUpdatedAt() : m.getCreatedAt()
            );
        }
    }

    public record PresignUploadRequest(
            @NotBlank String fileName,
            String conversationId,
            Integer durationSec,
            Long fileSizeBytes,
            String resolution,
            String aspectRatio
    ) {}

    public static final String BUNDLED_PREFIX = "bundled:";

    public static boolean isBundledKey(String key) {
        return key != null
                && key.startsWith(BUNDLED_PREFIX + "demo/")
                && !key.contains("..")
                && key.length() > (BUNDLED_PREFIX + "demo/").length();
    }

    public static String extractBundledPath(String key) {
        return isBundledKey(key) ? key.substring(BUNDLED_PREFIX.length()) : null;
    }

    private static final Logger log = LoggerFactory.getLogger(MediaController.class);

    private final MediaAssetRepository mediaAssetRepository;
    private final PublishJobRepository publishJobRepository;
    private final UserConversationRepository conversationRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final UserRepository userRepository;
    private final R2StorageService r2StorageService;
    private final GoogleDriveStorageService googleDriveStorageService;
    private final SocialOAuthService oauthService;
    private final SseHubService sseHubService;
    private final ConnectorHubService connectorHubService;
    private final Map<String, Instant> lastAutoDriveSync = new ConcurrentHashMap<>();

    public MediaController(
            MediaAssetRepository mediaAssetRepository,
            PublishJobRepository publishJobRepository,
            UserConversationRepository conversationRepository,
            ChatMessageRepository chatMessageRepository,
            UserRepository userRepository,
            R2StorageService r2StorageService,
            GoogleDriveStorageService googleDriveStorageService,
            SocialOAuthService oauthService,
            SseHubService sseHubService,
            ConnectorHubService connectorHubService
    ) {
        this.mediaAssetRepository = mediaAssetRepository;
        this.publishJobRepository = publishJobRepository;
        this.conversationRepository = conversationRepository;
        this.chatMessageRepository = chatMessageRepository;
        this.userRepository = userRepository;
        this.r2StorageService = r2StorageService;
        this.googleDriveStorageService = googleDriveStorageService;
        this.oauthService = oauthService;
        this.sseHubService = sseHubService;
        this.connectorHubService = connectorHubService;
    }

    @PostMapping("/presign-upload")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> presignUpload(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody PresignUploadRequest req
    ) {
        MediaAsset asset = new MediaAsset();
        asset.setUser(user);
        if (req.conversationId() != null && !req.conversationId().isBlank()) {
            conversationRepository.findById(req.conversationId()).ifPresent(asset::setConversation);
        }
        asset.setLocalFilePath(req.fileName().trim());
        asset.setDurationSec(req.durationSec());
        asset.setFileSizeBytes(req.fileSizeBytes());
        asset.setResolution(req.resolution());
        asset.setAspectRatio(req.aspectRatio());
        asset.setSyncStatus(MediaAsset.SyncStatus.UPLOADING);

        String videoKey = r2StorageService.buildKey("videos", user.getId(), asset.getId() + ".mp4");
        String thumbKey = r2StorageService.buildKey("thumbs", user.getId(), asset.getId() + ".jpg");
        asset.setR2VideoKey(videoKey);
        asset.setR2ThumbKey(thumbKey);
        MediaAsset saved = mediaAssetRepository.save(asset);

        return Map.of(
                "mediaId", saved.getId(),
                "videoPutUrl", r2StorageService.presignPutUrl(videoKey, "video/mp4", Duration.ofMinutes(15)),
                "thumbPutUrl", r2StorageService.presignPutUrl(thumbKey, "image/jpeg", Duration.ofMinutes(15))
        );
    }

    @PostMapping("/{id}/complete")
    public MediaAssetDto completeUpload(@AuthenticationPrincipal User user, @PathVariable String id) {
        MediaAsset asset = requireAccess(user, id);
        asset.setSyncStatus(MediaAsset.SyncStatus.READY);
        MediaAsset saved = mediaAssetRepository.save(asset);
        sseHubService.sendToUserOrAdmin(user.getId(), "media.ready", Map.of("mediaId", saved.getId()));
        return MediaAssetDto.from(saved, r2StorageService);
    }

    @GetMapping("/storage/status")
    public Map<String, Object> storageStatus(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String userId
    ) {
        User targetUser = user != null ? resolveTargetUser(user, userId) : null;
        String targetScope = (scope != null && !scope.isBlank())
                ? SocialAccount.normalizeScope(scope)
                : SocialAccount.SCOPE_MOTION;
        Optional<SocialAccount> drive = targetUser != null
                ? googleDriveStorageService.findDriveAccount(targetUser.getId(), targetScope)
                : Optional.empty();
        boolean sharedDrive = drive.isPresent() && !targetScope.equals(drive.get().getStudioScope());
        String folderName = GoogleDriveStorageService.studioRootFolderName(targetScope);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("provider", "Google Drive");
        out.put("studioScope", targetScope);
        out.put("folderName", folderName);
        out.put("sharedDrive", sharedDrive);
        out.put("configured", true);
        if (drive.isPresent()) {
            out.put("reachable", true);
            out.put("bucket", drive.get().getAccountName() != null ? drive.get().getAccountName() : "Social Studio");
            out.put("error", "");
            googleDriveStorageService.getStorageQuota(drive.get()).ifPresent(q -> {
                out.put("totalBytes", q.totalBytes());
                out.put("usedBytes", q.usedBytes());
                out.put("remainingBytes", q.remainingBytes());
                out.put("usedInDriveBytes", q.usedInDriveBytes());
                out.put("usedInTrashBytes", q.usedInTrashBytes());
            });
            return out;
        }
        out.put("reachable", false);
        out.put("bucket", "");
        out.put("error", "Connect Google Drive in the Social tab to store & sync videos");
        return out;
    }

    public record CleanDriveRequest(Integer keepLatest, String scope, String userId) {}

    @PostMapping("/storage/clean")
    @Transactional
    public Map<String, Object> cleanDrive(
            @AuthenticationPrincipal User user,
            @RequestBody(required = false) CleanDriveRequest req
    ) {
        User targetUser = resolveTargetUser(user, req != null ? req.userId() : null);
        int keepLatest = req != null && req.keepLatest() != null ? Math.max(0, req.keepLatest()) : 0;
        String scopeParam = req != null && req.scope() != null && !req.scope().isBlank()
                ? SocialAccount.normalizeScope(req.scope())
                : null;
        List<MediaAsset> all = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(targetUser.getId());
        if (scopeParam != null) {
            all = all.stream()
                    .filter(a -> scopeParam.equals(a.resolveStudioScope()))
                    .toList();
        }

        int deletedVideos = 0;
        int deletedDriveFiles = 0;
        long freedBytes = 0L;

        for (int i = keepLatest; i < all.size(); i++) {
            MediaAsset asset = all.get(i);
            deletedDriveFiles += deleteAssetFromConnectedDrives(asset);
            if (asset.getFileSizeBytes() != null && asset.getFileSizeBytes() > 0) {
                freedBytes += asset.getFileSizeBytes();
            }
            publishJobRepository.deleteByMediaAssetId(asset.getId());
            mediaAssetRepository.delete(asset);
            deletedVideos++;
        }

        sseHubService.sendToUserOrAdmin(targetUser.getId(), "media.cleaned", Map.of(
                "deletedVideos", deletedVideos,
                "freedBytes", freedBytes
        ));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("deletedVideos", deletedVideos);
        out.put("deletedDriveFiles", deletedDriveFiles);
        out.put("freedBytes", freedBytes);
        out.put("remainingVideos", Math.min(keepLatest, all.size()));
        out.put("storage", storageStatus(user, scopeParam, targetUser.getId()));
        return out;
    }

    /**
     * Short-lived HMAC-SHA256 signed media stream endpoint used exclusively by Meta's
     * Instagram Reels async ingestion crawler (`video_url` / `cover_url`).
     * Supports both HEAD (probe) and Range GET directly from the user's Google Drive.
     */
    @RequestMapping(
            value = "/meta-fetch/{id}/{exp}/{sig}/{fileName}",
            method = {RequestMethod.GET, RequestMethod.HEAD}
    )
    public void metaSignedFetch(
            @PathVariable String id,
            @PathVariable long exp,
            @PathVariable String sig,
            @PathVariable String fileName,
            @RequestHeader(value = "Range", required = false) String rangeHeader,
            HttpServletRequest request,
            HttpServletResponse response
    ) throws Exception {
        String kind = fileName != null && fileName.toLowerCase().endsWith(".jpg") ? "thumb" : "video";
        if (!oauthService.verifyMetaMediaSignature(id, kind, exp, sig)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Invalid or expired media signature");
        }
        MediaAsset asset = mediaAssetRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Media not found"));
        if (asset.getSyncStatus() != MediaAsset.SyncStatus.READY) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Media not ready");
        }

        String key = "thumb".equals(kind) ? asset.getR2ThumbKey() : asset.getR2VideoKey();
        String defaultContentType = "thumb".equals(kind) ? "image/jpeg" : "video/mp4";
        boolean headOnly = "HEAD".equalsIgnoreCase(request.getMethod());

        if (isBundledKey(key)) {
            response.setHeader("Content-Disposition", "inline; filename=\"" + ("thumb".equals(kind) ? "cover.jpg" : "reel.mp4") + "\"");
            streamBundledResource(key, rangeHeader, defaultContentType, response, headOnly);
            return;
        }

        if (GoogleDriveStorageService.isDriveKey(key)) {
            String fileId = GoogleDriveStorageService.extractFileId(key);
            List<SocialAccount> drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(asset);
            if (drives.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Google Drive not connected");
            }
            response.setHeader("Content-Disposition", "inline; filename=\"" + ("thumb".equals(kind) ? "cover.jpg" : "reel.mp4") + "\"");
            googleDriveStorageService.streamToResponseWithFallback(drives, fileId, rangeHeader, defaultContentType, response, headOnly)
                    .ifPresent(win -> persistResolvedDriveAccount(asset, win));
            return;
        }

        String presigned = r2StorageService.presignGetUrl(key, Duration.ofMinutes(15));
        if (presigned != null) {
            response.sendRedirect(presigned);
            return;
        }
        throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Media file unavailable");
    }

    @RequestMapping(value = "/{id}/stream", method = {RequestMethod.GET, RequestMethod.HEAD})
    public void streamVideo(
            @AuthenticationPrincipal User user,
            @PathVariable String id,
            @RequestParam(defaultValue = "false") boolean download,
            @RequestHeader(value = "Range", required = false) String rangeHeader,
            HttpServletRequest request,
            HttpServletResponse response
    ) throws Exception {
        MediaAsset asset = requireAccess(user, id);
        boolean headOnly = "HEAD".equalsIgnoreCase(request.getMethod());
        if (download) {
            String downloadName = sanitizeDownloadFileName(extractFileName(asset.getLocalFilePath()), "video.mp4");
            response.setHeader("Content-Disposition", "attachment; filename=\"" + downloadName + "\"");
        }
        if (isBundledKey(asset.getR2VideoKey())) {
            streamBundledResource(asset.getR2VideoKey(), rangeHeader, "video/mp4", response, headOnly);
            return;
        }
        String fileId = GoogleDriveStorageService.extractFileId(asset.getR2VideoKey());
        if ((fileId == null || fileId.isBlank()) && asset.getDriveFileId() != null && !asset.getDriveFileId().isBlank()) {
            fileId = asset.getDriveFileId().trim();
        }
        if (fileId != null && !fileId.isBlank()) {
            List<SocialAccount> drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(asset);
            if (drives.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Google Drive not connected");
            }
            googleDriveStorageService.streamToResponseWithFallback(drives, fileId, rangeHeader, "video/mp4", response, headOnly)
                    .ifPresent(win -> persistResolvedDriveAccount(asset, win));
            return;
        }
        String presigned = r2StorageService.presignGetUrl(asset.getR2VideoKey(), Duration.ofMinutes(15));
        if (presigned != null) {
            response.sendRedirect(presigned);
            return;
        }
        throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Video is not available for streaming");
    }

    /**
     * Authenticated direct stream by Google Drive fileId for inline chat video playback & downloads
     * (handles messages whose Google Drive review link has no MediaAsset ID or whose older draft row was replaced).
     * Strictly scoped to the authenticated user's own connected Google Drive (or target creator's Drive for ADMIN).
     */
    @RequestMapping(value = "/drive/{fileId}/stream", method = {RequestMethod.GET, RequestMethod.HEAD})
    public void streamDriveVideo(
            @AuthenticationPrincipal User user,
            @PathVariable String fileId,
            @RequestParam(value = "userId", required = false) String ownerUserId,
            @RequestParam(defaultValue = "false") boolean download,
            @RequestParam(required = false) String fileName,
            @RequestHeader(value = "Range", required = false) String rangeHeader,
            HttpServletRequest request,
            HttpServletResponse response
    ) throws Exception {
        if (fileId == null || !fileId.matches("^[a-zA-Z0-9_-]{8,128}$")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid Google Drive file ID");
        }
        boolean headOnly = "HEAD".equalsIgnoreCase(request.getMethod());

        // Resolve owner securely: if a MediaAsset owns this Drive ID, enforce access & use its owner's Drive account
        Optional<MediaAsset> matchingAsset = mediaAssetRepository.findFirstByDriveFileIdOrderByCreatedAtDesc(fileId)
                .or(() -> mediaAssetRepository.findFirstByR2VideoKeyOrderByCreatedAtDesc(GoogleDriveStorageService.GDRIVE_PREFIX + fileId));

        String targetUserId;
        if (matchingAsset.isPresent()) {
            MediaAsset asset = matchingAsset.get();
            if (user.getRole() != User.Role.ADMIN && !asset.getUser().getId().equals(user.getId())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
            }
            targetUserId = asset.getUser().getId();
        } else if (user.getRole() == User.Role.ADMIN && ownerUserId != null && !ownerUserId.isBlank()) {
            targetUserId = ownerUserId.trim();
        } else {
            targetUserId = user.getId();
        }

        List<SocialAccount> candidateDrives = new ArrayList<>();
        if (matchingAsset.isPresent()) {
            candidateDrives.addAll(googleDriveStorageService.findDriveAccountsOrderedForAsset(matchingAsset.get()));
        } else {
            candidateDrives.addAll(googleDriveStorageService.findAllDriveAccounts(targetUserId));
        }
        if (user.getRole() == User.Role.ADMIN && !targetUserId.equals(user.getId())) {
            for (SocialAccount adminDrive : googleDriveStorageService.findAllDriveAccounts(user.getId())) {
                if (candidateDrives.stream().noneMatch(d -> d.getId().equals(adminDrive.getId()))) {
                    candidateDrives.add(adminDrive);
                }
            }
        }
        if (candidateDrives.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Google Drive not connected");
        }
        if (download) {
            String assetName = matchingAsset.map(a -> extractFileName(a.getLocalFilePath())).orElse("");
            String downloadName = sanitizeDownloadFileName(!assetName.isBlank() ? assetName : fileName, "video.mp4");
            response.setHeader("Content-Disposition", "attachment; filename=\"" + downloadName + "\"");
        }
        googleDriveStorageService.streamToResponseWithFallback(candidateDrives, fileId, rangeHeader, "video/mp4", response, headOnly)
                .ifPresent(win -> matchingAsset.ifPresent(a -> persistResolvedDriveAccount(a, win)));
    }

    @GetMapping("/{id}/thumb")
    public void streamThumb(
            @AuthenticationPrincipal User user,
            @PathVariable String id,
            HttpServletResponse response
    ) throws Exception {
        MediaAsset asset = requireAccess(user, id);
        if (isBundledKey(asset.getR2ThumbKey())) {
            streamBundledResource(asset.getR2ThumbKey(), null, "image/jpeg", response, false);
            return;
        }
        String fileId = GoogleDriveStorageService.extractFileId(asset.getR2ThumbKey());
        if (fileId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Thumbnail not found on Google Drive");
        }
        List<SocialAccount> drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(asset);
        if (drives.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Google Drive not connected");
        }
        googleDriveStorageService.streamToResponseWithFallback(drives, fileId, null, "image/jpeg", response, false)
                .ifPresent(win -> persistResolvedDriveAccount(asset, win));
    }

    @GetMapping
    public List<MediaAssetDto> listMedia(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String userId
    ) {
        User targetUser = resolveTargetUser(user, userId);
        List<MediaAsset> list = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(targetUser.getId());
        Instant staleCutoff = Instant.now().minusSeconds(60);
        boolean hasStuckUpload = list.stream().anyMatch(m ->
                (m.getSyncStatus() == MediaAsset.SyncStatus.UPLOADING || m.getSyncStatus() == MediaAsset.SyncStatus.FAILED)
                        && (m.getUpdatedAt() != null ? m.getUpdatedAt() : m.getCreatedAt()).isBefore(staleCutoff));
        if (list.isEmpty() || hasStuckUpload) {
            Instant last = lastAutoDriveSync.get(targetUser.getId());
            long cooldownSec = hasStuckUpload ? 60 : 120;
            if (last == null || last.isBefore(Instant.now().minusSeconds(cooldownSec))) {
                lastAutoDriveSync.put(targetUser.getId(), Instant.now());
                try {
                    int imported = syncUserVideosFromDrive(targetUser, null);
                    if (imported > 0) {
                        list = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(targetUser.getId());
                    }
                } catch (Exception e) {
                    log.debug("Auto Drive video sync skipped for {}: {}", targetUser.getUsername(), e.getMessage());
                }
            }
        }
        if (scope != null && !scope.isBlank()) {
            String targetScope = SocialAccount.normalizeScope(scope);
            list = list.stream().filter(m -> targetScope.equals(m.resolveStudioScope())).toList();
        }
        return list.stream().map(m -> MediaAssetDto.from(m, r2StorageService)).toList();
    }

    @PostMapping("/sync-drive")
    public Map<String, Object> syncFromDrive(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String userId
    ) {
        User targetUser = resolveTargetUser(user, userId);
        String scopeParam = (scope != null && !scope.isBlank()) ? SocialAccount.normalizeScope(scope) : null;
        if (scopeParam != null) {
            if (googleDriveStorageService.findDriveAccount(targetUser.getId(), scopeParam).isEmpty()) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "Connect Google Drive in the Social tab first"
                );
            }
        } else if (googleDriveStorageService.findAllDriveAccounts(targetUser.getId()).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Connect Google Drive in the Social tab first");
        }
        lastAutoDriveSync.put(targetUser.getId(), Instant.now());
        int imported = syncUserVideosFromDrive(targetUser, scopeParam);
        // Also trigger an immediate worker rescan so any local PC videos waiting for this Drive start uploading right away!
        boolean rescanSent = connectorHubService.requestMediaRescanForUser(targetUser.getId());
        List<MediaAssetDto> all = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(targetUser.getId())
                .stream()
                .map(m -> MediaAssetDto.from(m, r2StorageService))
                .toList();
        return Map.of(
                "importedCount", imported,
                "totalVideos", all.size(),
                "rescanTriggered", rescanSent,
                "videos", all
        );
    }

    private int syncUserVideosFromDrive(User user, String scopeOrNull) {
        if (googleDriveStorageService.findAllDriveAccounts(user.getId()).isEmpty()) return 0;

        List<MediaAsset> existing = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(user.getId());
        Map<String, MediaAsset> readyByDriveId = new LinkedHashMap<>();
        Set<String> readyScopedFileNames = new HashSet<>();
        Map<String, MediaAsset> stuckByFileName = new LinkedHashMap<>();
        for (MediaAsset m : existing) {
            String baseName = extractFileName(m.getLocalFilePath()).toLowerCase();
            String resolvedScope = m.resolveStudioScope();
            if (m.getSyncStatus() == MediaAsset.SyncStatus.READY) {
                if (m.getDriveFileId() != null && !m.getDriveFileId().isBlank()) {
                    readyByDriveId.putIfAbsent(m.getDriveFileId().trim(), m);
                }
                String extracted = GoogleDriveStorageService.extractFileId(m.getR2VideoKey());
                if (extracted != null && !extracted.isBlank()) {
                    readyByDriveId.putIfAbsent(extracted.trim(), m);
                }
                if (!baseName.isBlank()) {
                    readyScopedFileNames.add(resolvedScope + "::" + baseName);
                }
            } else if ((m.getSyncStatus() == MediaAsset.SyncStatus.UPLOADING || m.getSyncStatus() == MediaAsset.SyncStatus.FAILED)
                    && !baseName.isBlank()) {
                stuckByFileName.putIfAbsent(baseName, m);
            }
        }

        List<UserConversation> userConvs = conversationRepository.findByUserIdOrderByLinkedAtDesc(user.getId());
        UserConversation motionVideoConv = userConvs.stream()
                .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);
        UserConversation flowVideoConv = userConvs.stream()
                .filter(c -> "FLOW_VIDEO".equalsIgnoreCase(c.getChatType())
                        || (c.getAgyConversationId() != null && c.getAgyConversationId().startsWith("flow-video-")))
                .findFirst()
                .orElse(motionVideoConv);

        boolean includeFlowScope = user.isFlowStudioEnabled()
                || userConvs.stream().anyMatch(UserConversation::isFlowChat)
                || googleDriveStorageService.findDriveAccountStrict(user.getId(), SocialAccount.SCOPE_FLOW).isPresent();
        List<String> scopesToSync = scopeOrNull != null
                ? List.of(SocialAccount.normalizeScope(scopeOrNull))
                : (includeFlowScope
                    ? List.of(SocialAccount.SCOPE_MOTION, SocialAccount.SCOPE_FLOW)
                    : List.of(SocialAccount.SCOPE_MOTION));

        int imported = 0;
        int healed = 0;
        for (String targetScope : scopesToSync) {
            Optional<SocialAccount> driveOpt = googleDriveStorageService.findDriveAccount(user.getId(), targetScope);
            if (driveOpt.isEmpty()) continue;
            SocialAccount driveAcc = driveOpt.get();
            UserConversation targetConv = SocialAccount.SCOPE_FLOW.equals(targetScope) ? flowVideoConv : motionVideoConv;
            List<GoogleDriveStorageService.DriveMediaItem> driveItems =
                    googleDriveStorageService.listStudioVideos(driveAcc, targetScope);
            for (GoogleDriveStorageService.DriveMediaItem item : driveItems) {
                String itemScope = (item.studioScope() != null && !item.studioScope().isBlank())
                        ? SocialAccount.normalizeScope(item.studioScope())
                        : targetScope;
                UserConversation itemConv = SocialAccount.SCOPE_FLOW.equals(itemScope) ? flowVideoConv : motionVideoConv;
                String itemBaseName = extractFileName(item.fileName()).toLowerCase();

                // 0. If this Drive video already exists in DB, self-heal scope/conversation if it was previously mis-tagged on a shared Drive
                MediaAsset already = readyByDriveId.get(item.videoFileId());
                if (already != null) {
                    boolean dirty = false;
                    if (!itemScope.equals(already.resolveStudioScope()) || !itemScope.equals(already.getStudioScope())) {
                        already.setStudioScope(itemScope);
                        if (itemConv != null) {
                            already.setConversation(itemConv);
                        }
                        dirty = true;
                    }
                    if (already.getDriveAccountId() == null || already.getDriveAccountId().isBlank()) {
                        already.setDriveAccountId(driveAcc.getId());
                        dirty = true;
                    }
                    if (dirty) {
                        mediaAssetRepository.save(already);
                        healed++;
                    }
                    continue;
                }

                // 1. Heal any stuck UPLOADING / FAILED row whose video already landed in Google Drive
                MediaAsset stuck = !itemBaseName.isBlank() ? stuckByFileName.remove(itemBaseName) : null;
                if (stuck != null) {
                    stuck.setStorageProvider("GOOGLE_DRIVE");
                    stuck.setDriveAccountId(driveAcc.getId());
                    stuck.setStudioScope(itemScope);
                    if (itemConv != null) {
                        stuck.setConversation(itemConv);
                    }
                    stuck.setDriveFileId(item.videoFileId());
                    stuck.setDriveWebUrl(GoogleDriveStorageService.viewUrl(item.videoFileId()));
                    stuck.setR2VideoKey(GoogleDriveStorageService.GDRIVE_PREFIX + item.videoFileId());
                    if (item.thumbFileId() != null && !item.thumbFileId().isBlank()) {
                        stuck.setR2ThumbKey(GoogleDriveStorageService.GDRIVE_PREFIX + item.thumbFileId());
                    }
                    if (item.fileSizeBytes() != null && item.fileSizeBytes() > 0) {
                        stuck.setFileSizeBytes(item.fileSizeBytes());
                    }
                    if (stuck.getDurationSec() == null && item.durationSec() != null) {
                        stuck.setDurationSec(item.durationSec());
                    }
                    if (stuck.getResolution() == null && item.resolution() != null) {
                        stuck.setResolution(item.resolution());
                    }
                    if (stuck.getAspectRatio() == null && item.aspectRatio() != null) {
                        stuck.setAspectRatio(item.aspectRatio());
                    }
                    stuck.setSyncStatus(MediaAsset.SyncStatus.READY);
                    stuck.setUpdatedAt(Instant.now());
                    MediaAsset saved = mediaAssetRepository.save(stuck);
                    mirrorVideoReadyCardToChats(saved, itemConv);
                    readyByDriveId.put(item.videoFileId(), saved);
                    if (!itemBaseName.isBlank()) {
                        readyScopedFileNames.add(itemScope + "::" + itemBaseName);
                    }
                    healed++;
                    imported++;
                    continue;
                }

                // 2. Skip importing older duplicate Drive copies when a READY video with the same filename already exists in this studio scope
                if (!itemBaseName.isBlank() && readyScopedFileNames.contains(itemScope + "::" + itemBaseName)) {
                    continue;
                }

                MediaAsset asset = new MediaAsset();
                asset.setUser(user);
                asset.setConversation(itemConv);
                asset.setStudioScope(itemScope);
                asset.setDriveAccountId(driveAcc.getId());
                asset.setLocalFilePath(item.fileName());
                asset.setDisplayTitle(prettyTitleFromFileName(item.fileName()));
                asset.setStorageProvider("GOOGLE_DRIVE");
                asset.setDriveFileId(item.videoFileId());
                asset.setDriveWebUrl(GoogleDriveStorageService.viewUrl(item.videoFileId()));
                asset.setR2VideoKey(GoogleDriveStorageService.GDRIVE_PREFIX + item.videoFileId());
                if (item.thumbFileId() != null && !item.thumbFileId().isBlank()) {
                    asset.setR2ThumbKey(GoogleDriveStorageService.GDRIVE_PREFIX + item.thumbFileId());
                }
                asset.setFileSizeBytes(item.fileSizeBytes());
                asset.setDurationSec(item.durationSec());
                asset.setResolution(item.resolution());
                asset.setAspectRatio(item.aspectRatio());
                asset.setSyncStatus(MediaAsset.SyncStatus.READY);
                Instant ts = item.createdAt() != null ? item.createdAt() : Instant.now();
                asset.setCreatedAt(ts);
                asset.setUpdatedAt(ts);
                MediaAsset saved = mediaAssetRepository.save(asset);
                readyByDriveId.put(item.videoFileId(), saved);
                if (!itemBaseName.isBlank()) {
                    readyScopedFileNames.add(itemScope + "::" + itemBaseName);
                }
                imported++;
            }
        }

        if (imported > 0 || healed > 0) {
            log.info("Synced {} Google Drive video(s) ({} healed) into library for user @{}", imported, healed, user.getUsername());
        }
        return imported;
    }

    private void mirrorVideoReadyCardToChats(MediaAsset saved, UserConversation fallbackVideoConv) {
        UserConversation primaryConv = saved.getConversation() != null ? saved.getConversation() : fallbackVideoConv;
        if (primaryConv == null) return;

        String fileName = extractFileName(saved.getLocalFilePath());
        if (fileName.isBlank()) fileName = "video.mp4";
        String driveId = saved.getDriveFileId();
        if (driveId == null || driveId.isBlank()) {
            driveId = GoogleDriveStorageService.extractFileId(saved.getR2VideoKey());
        }
        String driveUrl = (driveId != null && !driveId.isBlank())
                ? GoogleDriveStorageService.viewUrl(driveId)
                : null;
        String turnId = "media-" + saved.getId() + "-" + (driveId != null && !driveId.isBlank() ? driveId : "r2");
        String cardContent = driveUrl != null
                ? "🎬 Video ready on Google Drive: **" + fileName + "**\nReview link: " + driveUrl
                : "Video ready: " + fileName;

        List<UserConversation> targets = new ArrayList<>();
        targets.add(primaryConv);
        String baseAgy = primaryConv.getAgyConversationId();
        if (baseAgy != null && baseAgy.startsWith("flow-video-")) {
            String rawBase = baseAgy.substring("flow-video-".length());
            conversationRepository.findByAgyConversationId("flow-prompt-" + rawBase)
                    .ifPresent(targets::add);
        } else if (baseAgy != null && !baseAgy.startsWith("prompt-eng-") && !baseAgy.startsWith("analyze-")
                && !baseAgy.startsWith("flow-prompt-") && !baseAgy.startsWith("flow-analyze-")) {
            conversationRepository.findByAgyConversationId("prompt-eng-" + baseAgy)
                    .ifPresent(targets::add);
        }

        for (UserConversation targetConv : targets) {
            if (!chatMessageRepository.existsByConversationIdAndSourceTurnId(targetConv.getId(), turnId)) {
                ChatMessage msg = new ChatMessage();
                msg.setConversation(targetConv);
                msg.setRole(ChatMessage.Role.ASSISTANT);
                msg.setContent(cardContent);
                msg.setMediaAssetId(saved.getId());
                msg.setSourceTurnId(turnId);
                ChatMessage savedMsg = chatMessageRepository.save(msg);

                sseHubService.sendToUserOrAdmin(saved.getUser().getId(), "chat.message", Map.of(
                        "conversationId", targetConv.getId(),
                        "agyConversationId", targetConv.getAgyConversationId(),
                        "id", savedMsg.getId(),
                        "role", savedMsg.getRole().name(),
                        "content", savedMsg.getContent(),
                        "mediaAssetId", saved.getId(),
                        "createdAt", savedMsg.getCreatedAt().toString()
                ));
            }
        }

        sseHubService.sendToUserOrAdmin(saved.getUser().getId(), "media.ready", Map.of(
                "mediaId", saved.getId(),
                "fileName", fileName
        ));
    }

    private String extractFileName(String filePath) {
        if (filePath == null || filePath.isBlank()) return "";
        String normalized = filePath.replace('\\', '/').trim();
        int slash = normalized.lastIndexOf('/');
        return slash >= 0 ? normalized.substring(slash + 1) : normalized;
    }

    private String prettyTitleFromFileName(String fileName) {
        if (fileName == null || fileName.isBlank()) return "Video";
        String title = fileName.replaceAll("\\.[^.]+$", "")
                .replaceFirst("^(?:RivaanshPrep|GramGyanKendra|BrainoraSP|Brainora)[_-]+", "")
                .replaceAll("[_-]+(?:1080x1920|1920x1080|9x16|16x9)$", "")
                .replaceAll("[_-]+", " ")
                .trim();
        return title.isBlank() ? fileName : title;
    }

    @GetMapping("/{id}")
    public MediaAssetDto getMedia(@AuthenticationPrincipal User user, @PathVariable String id) {
        MediaAsset asset = requireAccess(user, id);
        return MediaAssetDto.from(asset, r2StorageService);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void deleteMedia(@AuthenticationPrincipal User user, @PathVariable String id) {
        MediaAsset asset = requireAccess(user, id);
        deleteAssetFromConnectedDrives(asset);
        publishJobRepository.deleteByMediaAssetId(asset.getId());
        mediaAssetRepository.delete(asset);
    }

    private void persistResolvedDriveAccount(MediaAsset asset, SocialAccount winningDrive) {
        if (asset == null || winningDrive == null) return;
        if (!winningDrive.getId().equals(asset.getDriveAccountId())) {
            try {
                asset.setDriveAccountId(winningDrive.getId());
                mediaAssetRepository.save(asset);
            } catch (Exception e) {
                log.debug("Could not backfill driveAccountId for {}: {}", asset.getId(), e.getMessage());
            }
        }
    }

    private int deleteAssetFromConnectedDrives(MediaAsset asset) {
        if (isBundledKey(asset.getR2VideoKey())) {
            return 0;
        }
        List<SocialAccount> drives = googleDriveStorageService.findDriveAccountsOrderedForAsset(asset);
        int deleted = 0;
        for (SocialAccount driveAcc : drives) {
            int c = deleteAssetFromDrive(driveAcc, asset);
            deleted += c;
            if (c > 0) break;
        }
        return deleted;
    }

    private int deleteAssetFromDrive(SocialAccount driveAcc, MediaAsset asset) {
        int count = 0;
        String videoFileId = asset.getDriveFileId();
        if (videoFileId == null || videoFileId.isBlank()) {
            videoFileId = GoogleDriveStorageService.extractFileId(asset.getR2VideoKey());
        }
        if (videoFileId != null && googleDriveStorageService.deleteFile(driveAcc, videoFileId)) {
            count++;
        }
        String thumbFileId = GoogleDriveStorageService.extractFileId(asset.getR2ThumbKey());
        if (thumbFileId != null && !thumbFileId.equals(videoFileId)
                && googleDriveStorageService.deleteFile(driveAcc, thumbFileId)) {
            count++;
        }
        return count;
    }

    private void streamBundledResource(
            String key,
            String rangeHeader,
            String contentType,
            HttpServletResponse response,
            boolean headOnly
    ) throws Exception {
        String path = extractBundledPath(key);
        if (path == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Bundled asset not found");
        }
        ClassPathResource res = new ClassPathResource(path);
        if (!res.exists()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Bundled asset unavailable");
        }
        byte[] bytes;
        try (java.io.InputStream in = res.getInputStream()) {
            bytes = in.readAllBytes();
        }
        int total = bytes.length;
        response.setContentType(contentType);
        response.setHeader("Accept-Ranges", "bytes");
        response.setHeader("Cache-Control", "public, max-age=3600");

        int start = 0;
        int end = total - 1;
        boolean partial = false;
        if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
            String spec = rangeHeader.substring("bytes=".length()).split(",")[0].trim();
            String[] parts = spec.split("-", 2);
            try {
                if (!parts[0].isBlank()) {
                    start = Math.max(0, Integer.parseInt(parts[0].trim()));
                    end = (parts.length > 1 && !parts[1].isBlank())
                            ? Math.min(total - 1, Integer.parseInt(parts[1].trim()))
                            : total - 1;
                } else if (parts.length > 1 && !parts[1].isBlank()) {
                    int suffix = Integer.parseInt(parts[1].trim());
                    start = Math.max(0, total - suffix);
                    end = total - 1;
                }
                if (start <= end && start < total) {
                    partial = true;
                } else {
                    response.setStatus(HttpServletResponse.SC_REQUESTED_RANGE_NOT_SATISFIABLE);
                    response.setHeader("Content-Range", "bytes */" + total);
                    return;
                }
            } catch (NumberFormatException ignored) {
                start = 0;
                end = total - 1;
            }
        }

        int len = Math.max(0, end - start + 1);
        if (partial) {
            response.setStatus(HttpServletResponse.SC_PARTIAL_CONTENT);
            response.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + total);
        } else {
            response.setStatus(HttpServletResponse.SC_OK);
        }
        response.setContentLength(len);
        if (!headOnly && len > 0) {
            response.getOutputStream().write(bytes, start, len);
            response.getOutputStream().flush();
        }
    }

    private User resolveTargetUser(User principal, String requestedUserId) {
        if (requestedUserId == null || requestedUserId.isBlank() || requestedUserId.trim().equals(principal.getId())) {
            return principal;
        }
        if (principal.getRole() != User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins can view another user's media");
        }
        return userRepository.findById(requestedUserId.trim())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
    }

    private String sanitizeDownloadFileName(String rawName, String fallback) {
        String base = rawName != null ? rawName.trim() : "";
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0) {
            base = base.substring(slash + 1);
        }
        base = base.replaceAll("[^a-zA-Z0-9._ -]", "_").trim();
        if (base.isBlank() || "Video Preview".equalsIgnoreCase(base)) {
            base = fallback;
        }
        if (!base.toLowerCase().endsWith(".mp4") && !base.toLowerCase().endsWith(".mov") && !base.toLowerCase().endsWith(".webm")) {
            base = base + ".mp4";
        }
        return base;
    }

    private MediaAsset requireAccess(User user, String mediaId) {
        MediaAsset asset = mediaAssetRepository.findById(mediaId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Media not found"));
        if (user.getRole() != User.Role.ADMIN && !asset.getUser().getId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Access denied");
        }
        return asset;
    }
}
