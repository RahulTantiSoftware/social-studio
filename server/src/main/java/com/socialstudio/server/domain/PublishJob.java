package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "publish_jobs")
public class PublishJob {

    public enum Visibility {
        PUBLIC, UNLISTED, PRIVATE
    }

    public enum Status {
        QUEUED, UPLOADING, PROCESSING, PUBLISHED, FAILED
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @ManyToOne(fetch = FetchType.EAGER, optional = false)
    @JoinColumn(name = "media_asset_id", nullable = false)
    private MediaAsset mediaAsset;

    @ManyToOne(fetch = FetchType.EAGER, optional = false)
    @JoinColumn(name = "social_account_id", nullable = false)
    private SocialAccount socialAccount;

    @Column(length = 200)
    private String title;

    @Lob
    private String caption;

    @Lob
    private String tags;

    @Column(length = 16)
    private String categoryId = "27";

    @Column(length = 16)
    private String defaultLanguage = "hi";

    private Boolean madeForKids = false;

    private Boolean containsSyntheticMedia = false;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Visibility visibility = Visibility.PUBLIC;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.QUEUED;

    @Column(length = 128)
    private String platformPostId;

    @Column(length = 500)
    private String platformPostUrl;

    @Lob
    private String errorMessage;

    @Column(nullable = false)
    private int retryCount = 0;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    private Instant publishedAt;

    private Instant scheduledAt;

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public MediaAsset getMediaAsset() { return mediaAsset; }
    public void setMediaAsset(MediaAsset mediaAsset) { this.mediaAsset = mediaAsset; }

    public SocialAccount getSocialAccount() { return socialAccount; }
    public void setSocialAccount(SocialAccount socialAccount) { this.socialAccount = socialAccount; }

    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }

    public String getCaption() { return caption; }
    public void setCaption(String caption) { this.caption = caption; }

    public String getTags() { return tags; }
    public void setTags(String tags) { this.tags = tags; }

    public String getCategoryId() { return categoryId; }
    public void setCategoryId(String categoryId) { this.categoryId = categoryId; }

    public String getDefaultLanguage() { return defaultLanguage; }
    public void setDefaultLanguage(String defaultLanguage) { this.defaultLanguage = defaultLanguage; }

    public Boolean getMadeForKids() { return madeForKids; }
    public void setMadeForKids(Boolean madeForKids) { this.madeForKids = madeForKids; }

    public Boolean getContainsSyntheticMedia() { return containsSyntheticMedia; }
    public void setContainsSyntheticMedia(Boolean containsSyntheticMedia) { this.containsSyntheticMedia = containsSyntheticMedia; }

    public Visibility getVisibility() { return visibility; }
    public void setVisibility(Visibility visibility) { this.visibility = visibility; }

    public Status getStatus() { return status; }
    public void setStatus(Status status) { this.status = status; }

    public String getPlatformPostId() { return platformPostId; }
    public void setPlatformPostId(String platformPostId) { this.platformPostId = platformPostId; }

    public String getPlatformPostUrl() { return platformPostUrl; }
    public void setPlatformPostUrl(String platformPostUrl) { this.platformPostUrl = platformPostUrl; }

    public String getErrorMessage() { return errorMessage; }
    public void setErrorMessage(String errorMessage) { this.errorMessage = errorMessage; }

    public int getRetryCount() { return retryCount; }
    public void setRetryCount(int retryCount) { this.retryCount = retryCount; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getPublishedAt() { return publishedAt; }
    public void setPublishedAt(Instant publishedAt) { this.publishedAt = publishedAt; }

    public Instant getScheduledAt() { return scheduledAt; }
    public void setScheduledAt(Instant scheduledAt) { this.scheduledAt = scheduledAt; }
}
