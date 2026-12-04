package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "media_assets")
public class MediaAsset {

    public enum SyncStatus {
        PENDING, UPLOADING, READY, FAILED
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @ManyToOne(fetch = FetchType.EAGER, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "conversation_id")
    private UserConversation conversation;

    @Column(length = 600)
    private String localFilePath;

    @Column(length = 300)
    private String r2VideoKey;

    @Column(length = 300)
    private String r2ThumbKey;

    @Column(length = 240)
    private String displayTitle;

    @Column(length = 32)
    private String storageProvider;

    @Column(length = 128)
    private String driveFileId;

    @Column(length = 500)
    private String driveWebUrl;

    @Column(length = 36)
    private String driveAccountId;

    @Column(length = 16)
    private String studioScope;

    private Integer durationSec;

    private Long fileSizeBytes;

    private Double fps;

    @Column(length = 32)
    private String videoCodec;

    @Column(length = 32)
    private String audioCodec;

    @Column(length = 32)
    private String resolution;

    @Column(length = 16)
    private String aspectRatio;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private SyncStatus syncStatus = SyncStatus.PENDING;

    @Column(nullable = false)
    private Instant createdAt = Instant.now();

    private Instant updatedAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public User getUser() { return user; }
    public void setUser(User user) { this.user = user; }

    public UserConversation getConversation() { return conversation; }
    public void setConversation(UserConversation conversation) { this.conversation = conversation; }

    public String getLocalFilePath() { return localFilePath; }
    public void setLocalFilePath(String localFilePath) { this.localFilePath = localFilePath; }

    public String getR2VideoKey() { return r2VideoKey; }
    public void setR2VideoKey(String r2VideoKey) { this.r2VideoKey = r2VideoKey; }

    public String getR2ThumbKey() { return r2ThumbKey; }
    public void setR2ThumbKey(String r2ThumbKey) { this.r2ThumbKey = r2ThumbKey; }

    public String getDisplayTitle() { return displayTitle; }
    public void setDisplayTitle(String displayTitle) { this.displayTitle = displayTitle; }

    public String getStorageProvider() { return storageProvider; }
    public void setStorageProvider(String storageProvider) { this.storageProvider = storageProvider; }

    public String getDriveFileId() { return driveFileId; }
    public void setDriveFileId(String driveFileId) { this.driveFileId = driveFileId; }

    public String getDriveWebUrl() { return driveWebUrl; }
    public void setDriveWebUrl(String driveWebUrl) { this.driveWebUrl = driveWebUrl; }

    public String getDriveAccountId() { return driveAccountId; }
    public void setDriveAccountId(String driveAccountId) { this.driveAccountId = driveAccountId; }

    public String getStudioScope() { return studioScope; }
    public void setStudioScope(String studioScope) {
        this.studioScope = studioScope == null || studioScope.isBlank()
                ? null
                : SocialAccount.normalizeScope(studioScope);
    }

    public String resolveStudioScope() {
        if (SocialAccount.SCOPE_FLOW.equalsIgnoreCase(this.studioScope)) {
            return SocialAccount.SCOPE_FLOW;
        }
        if (this.conversation != null) {
            String ct = this.conversation.getChatType();
            String agyId = this.conversation.getAgyConversationId();
            if ((ct != null && ct.toUpperCase().startsWith("FLOW_"))
                    || (agyId != null && agyId.startsWith("flow-"))) {
                return SocialAccount.SCOPE_FLOW;
            }
        }
        if (this.localFilePath != null) {
            String norm = this.localFilePath.replace('\\', '/').toLowerCase();
            if (norm.contains("/google_flow/") || norm.contains("/flow_projects/")
                    || norm.contains("/flow_output/") || norm.contains("/flow_outputs/")
                    || norm.contains("/flow_videos/")) {
                return SocialAccount.SCOPE_FLOW;
            }
        }
        return SocialAccount.SCOPE_MOTION;
    }

    public Integer getDurationSec() { return durationSec; }
    public void setDurationSec(Integer durationSec) { this.durationSec = durationSec; }

    public Long getFileSizeBytes() { return fileSizeBytes; }
    public void setFileSizeBytes(Long fileSizeBytes) { this.fileSizeBytes = fileSizeBytes; }

    public Double getFps() { return fps; }
    public void setFps(Double fps) { this.fps = fps; }

    public String getVideoCodec() { return videoCodec; }
    public void setVideoCodec(String videoCodec) { this.videoCodec = videoCodec; }

    public String getAudioCodec() { return audioCodec; }
    public void setAudioCodec(String audioCodec) { this.audioCodec = audioCodec; }

    public String getResolution() { return resolution; }
    public void setResolution(String resolution) { this.resolution = resolution; }

    public String getAspectRatio() { return aspectRatio; }
    public void setAspectRatio(String aspectRatio) { this.aspectRatio = aspectRatio; }

    public SyncStatus getSyncStatus() { return syncStatus; }
    public void setSyncStatus(SyncStatus syncStatus) { this.syncStatus = syncStatus; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
