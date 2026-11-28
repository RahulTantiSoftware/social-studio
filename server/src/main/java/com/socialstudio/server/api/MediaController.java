package com.socialstudio.server.api;

import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.media.GoogleDriveStorageService;
import com.socialstudio.server.media.R2StorageService;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/media")
public class MediaController {

    public record MediaAssetDto(
            String id,
            String userId,
            String conversationId,
            String fileName,
            Integer durationSec,
            Long fileSizeBytes,
            String resolution,
            String aspectRatio,
            String syncStatus,
            String videoUrl,
            String thumbUrl,
            String driveUrl,
            Instant createdAt
    ) {
        public static MediaAssetDto from(MediaAsset m, R2StorageService r2) {
            String fileName = "video.mp4";
            if (m.getLocalFilePath() != null && !m.getLocalFilePath().isBlank()) {
                String normalized = m.getLocalFilePath().replace('\\', '/');
                int slash = normalized.lastIndexOf('/');
                fileName = slash >= 0 ? normalized.substring(slash + 1) : normalized;
            }
            boolean ready = m.getSyncStatus() == MediaAsset.SyncStatus.READY;
            boolean inDrive = GoogleDriveStorageService.isDriveKey(m.getR2VideoKey());
            String videoUrl = null;
            String thumbUrl = null;
            String driveUrl = null;
            if (ready) {
                if (inDrive) {
                    videoUrl = "/api/media/" + m.getId() + "/stream";
                    thumbUrl = GoogleDriveStorageService.isDriveKey(m.getR2ThumbKey())
                            ? "/api/media/" + m.getId() + "/thumb"
                            : null;
                    driveUrl = GoogleDriveStorageService.viewUrl(
                            GoogleDriveStorageService.extractFileId(m.getR2VideoKey()));
                } else {
                    videoUrl = r2.presignGetUrl(m.getR2VideoKey(), Duration.ofHours(1));
                    thumbUrl = r2.presignGetUrl(m.getR2ThumbKey(), Duration.ofHours(1));
                }
            }
            return new MediaAssetDto(
                    m.getId(),
                    m.getUser().getId(),
                    m.getConversation() != null ? m.getConversation().getId() : null,
                    fileName,
                    m.getDurationSec(),
                    m.getFileSizeBytes(),
                    m.getResolution(),
                    m.getAspectRatio(),
                    m.getSyncStatus().name(),
                    videoUrl,
                    thumbUrl,
                    driveUrl,
                    m.getCreatedAt()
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

    private final MediaAssetRepository mediaAssetRepository;
    private final UserConversationRepository conversationRepository;
    private final R2StorageService r2StorageService;
    private final GoogleDriveStorageService googleDriveStorageService;
    private final SseHubService sseHubService;

    public MediaController(
            MediaAssetRepository mediaAssetRepository,
            UserConversationRepository conversationRepository,
            R2StorageService r2StorageService,
            GoogleDriveStorageService googleDriveStorageService,
            SseHubService sseHubService
    ) {
        this.mediaAssetRepository = mediaAssetRepository;
        this.conversationRepository = conversationRepository;
        this.r2StorageService = r2StorageService;
        this.googleDriveStorageService = googleDriveStorageService;
        this.sseHubService = sseHubService;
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
    public Map<String, Object> storageStatus(@AuthenticationPrincipal User user) {
        Optional<SocialAccount> drive = user != null
                ? googleDriveStorageService.findDriveAccount(user.getId())
                : Optional.empty();
        if (drive.isPresent()) {
            return Map.of(
                    "provider", "Google Drive",
                    "configured", true,
                    "reachable", true,
                    "bucket", drive.get().getAccountName() != null ? drive.get().getAccountName() : "Social Studio",
                    "error", ""
            );
        }
        return Map.of(
                "provider", "Google Drive",
                "configured", true,
                "reachable", false,
                "bucket", "",
                "error", "Connect Google Drive in the Social tab to store & review videos"
        );
    }

    @GetMapping("/{id}/stream")
    public void streamVideo(
            @AuthenticationPrincipal User user,
            @PathVariable String id,
            @RequestHeader(value = "Range", required = false) String rangeHeader,
            HttpServletResponse response
    ) throws Exception {
        MediaAsset asset = requireAccess(user, id);
        String fileId = GoogleDriveStorageService.extractFileId(asset.getR2VideoKey());
        if (fileId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Video is not stored on Google Drive");
        }
        SocialAccount driveAcc = googleDriveStorageService.findDriveAccount(asset.getUser().getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Google Drive not connected"));
        googleDriveStorageService.streamToResponse(driveAcc, fileId, rangeHeader, "video/mp4", response);
    }

    @GetMapping("/{id}/thumb")
    public void streamThumb(
            @AuthenticationPrincipal User user,
            @PathVariable String id,
            HttpServletResponse response
    ) throws Exception {
        MediaAsset asset = requireAccess(user, id);
        String fileId = GoogleDriveStorageService.extractFileId(asset.getR2ThumbKey());
        if (fileId == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Thumbnail not found on Google Drive");
        }
        SocialAccount driveAcc = googleDriveStorageService.findDriveAccount(asset.getUser().getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Google Drive not connected"));
        googleDriveStorageService.streamToResponse(driveAcc, fileId, null, "image/jpeg", response);
    }

    @GetMapping
    public List<MediaAssetDto> listMedia(@AuthenticationPrincipal User user) {
        List<MediaAsset> list = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(user.getId());
        return list.stream().map(m -> MediaAssetDto.from(m, r2StorageService)).toList();
    }

    @GetMapping("/{id}")
    public MediaAssetDto getMedia(@AuthenticationPrincipal User user, @PathVariable String id) {
        MediaAsset asset = requireAccess(user, id);
        return MediaAssetDto.from(asset, r2StorageService);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteMedia(@AuthenticationPrincipal User user, @PathVariable String id) {
        MediaAsset asset = requireAccess(user, id);
        mediaAssetRepository.delete(asset);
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
