package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "users")
public class User {

    public enum Role {
        ADMIN, OPERATOR
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false, unique = true, length = 64)
    private String username;

    @Column(nullable = false)
    private String passwordHash;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Role role = Role.OPERATOR;

    @Column(length = 120)
    private String channelName;

    @Column(nullable = false)
    private boolean active = true;

    @Column(length = 24)
    private String subscriptionStatus = "ACTIVE";

    @Column(length = 32)
    private String subscriptionPlan = "PRO";

    @Column
    private Instant subscriptionExpiresAt;

    @Column(length = 160)
    private String contactInfo;

    @Column(length = 160)
    private String email;

    @Column(length = 128)
    private String googleSub;

    @Column(length = 160)
    private String fullName;

    @Column(length = 512)
    private String avatarUrl;

    @Column(length = 32)
    private String mobileNumber;

    @Column(length = 80)
    private String contentNiche;

    @Column
    private Boolean onboardingCompleted = true;

    @Column
    private Integer dailyVideoLimit = 4;

    /**
     * Max allowed video duration in minutes (enforced in chat & ElevenLabs TTS proxy).
     * null / 3 = 0-3 min default for creators; 0 = unlimited (long videos allowed).
     */
    @Column
    private Integer maxVideoMinutes;

    @Column
    private Long elevenLabsCreditsUsed = 0L;

    @Column
    private Long elevenLabsAudioSeconds = 0L;

    /** Optional per-creator ElevenLabs voice & synthesis overrides (null -> inherits Studio Default). */
    @Column(length = 64)
    private String elevenLabsVoiceId;

    @Column(length = 64)
    private String elevenLabsModelId;

    @Column
    private Double elevenLabsStability;

    @Column
    private Double elevenLabsSimilarityBoost;

    @Column
    private Double elevenLabsStyle;

    @Column
    private Boolean elevenLabsUseSpeakerBoost;

    @Column(length = 32)
    private String elevenLabsOutputFormat;

    @Column(length = 24)
    private String elevenLabsVoiceEnergy;

    /** Prepaid Studio Credit wallet balance (1 credit = 1 ElevenLabs char; 500 = render; 100 = analyze). */
    @Column
    private Long creditBalance = 0L;

    @Column
    private Long totalCreditsPurchased = 0L;

    @Column
    private Long totalCreditsUsed = 0L;

    /**
     * Post-payment 3-chat AI training lifecycle: NOT_STARTED -> TRAINING -> READY (or FAILED).
     * Blocks first user prompt until all 3 chats (Prompt Engineer, Analyze, Video Studio) are trained.
     */
    @Column(length = 24)
    private String studioTrainingStatus = "NOT_STARTED";

    @Column
    private Instant studioTrainedAt;

    /** Organic growth attribution & creator referral tracking (nullable, auto-migrated). */
    @Column(length = 36)
    private String referredByUserId;

    @Column(length = 120)
    private String acquisitionSource;

    @Column
    private Integer referralCount = 0;

    @Column
    private Integer tokenVersion = 1;

    @Column
    private Instant deletedAt;

    @Column
    private Instant purgeAt;

    /** Hard security gate for Google Flow Studio: strictly OFF for creators unless explicitly enabled by Admin. */
    @Column
    private Boolean flowStudioEnabled = false;

    /** Selected Google Flow video model: VEO_3_1_LITE (default), OMNI_1_1, OMNI_1_2, or OMNI_1_2_FLASH. */
    @Column(length = 32)
    private String flowModel = "VEO_3_1_LITE";

    /** Selected Google Flow audio mode: ELEVENLABS_VO (default) or NATIVE_LIPSYNC. */
    @Column(length = 24)
    private String flowAudioMode = "ELEVENLABS_VO";

    /** Selected Google Flow generation mode: IMAGE_TO_VIDEO (default), TEXT_TO_VIDEO, or INGREDIENTS_TO_VIDEO. */
    @Column(length = 32)
    private String flowGenerationMode = "IMAGE_TO_VIDEO";

    /** Selected Google Flow clip download quality: 720P (fast original default) or 1080P (HD upscaled, takes extra time). */
    @Column(length = 16)
    private String flowDownloadQuality = "720P";

    /** Per-user pinned default Motion Studio template slug (null = smart niche-matched built-in default). */
    @Column(length = 80)
    private String defaultMotionTemplateSlug;

    /** Per-user pinned default Google Flow template slug (null = smart niche-matched built-in default). */
    @Column(length = 80)
    private String defaultFlowTemplateSlug;

    /** Per-user Motion Studio Template Power switch (default false = existing active chats stay 100% untouched). */
    @Column
    private Boolean motionTemplatePowerOn;

    /** Per-user Google Flow Template Power switch (default false = existing active chats stay 100% untouched). */
    @Column
    private Boolean flowTemplatePowerOn;

    /** Per-user Motion Studio hybrid Google Flow B-roll gate (1-5 clips blended into Motion Studio videos). */
    @Column
    private Boolean motionFlowEnabled;

    @Column(length = 32)
    private String motionFlowModel = "OMNI_1_2_FLASH";

    @Column(length = 32)
    private String motionFlowGenerationMode = "TEXT_TO_VIDEO";

    @Column
    private Integer motionFlowMaxClips = 5;

    @Column
    private Long flowScenesGenerated = 0L;

    @Column
    private Long flowCreditsUsed = 0L;

    /** Separate Google Flow Studio ElevenLabs voice config (null = inherit Motion Studio / Studio default). */
    @Column(length = 80)
    private String flowElevenLabsVoiceId;

    @Column(length = 64)
    private String flowElevenLabsModelId;

    @Column
    private Double flowElevenLabsStability;

    @Column
    private Double flowElevenLabsSimilarityBoost;

    @Column
    private Double flowElevenLabsStyle;

    @Column
    private Boolean flowElevenLabsUseSpeakerBoost;

    @Column(length = 32)
    private String flowElevenLabsOutputFormat;

    @Column(length = 24)
    private String flowElevenLabsVoiceEnergy;

    /** Per-user encrypted vidIQ MCP API key (`https://mcp.vidiq.com/mcp`) + safe masked hint. */
    @Column(length = 512)
    private String vidiqApiKeyEnc;

    @Column(length = 48)
    private String vidiqApiKeyHint;

    @Column
    private Instant vidiqLinkedAt;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getUsername() { return username; }
    public void setUsername(String username) { this.username = username; }

    public String getPasswordHash() { return passwordHash; }
    public void setPasswordHash(String passwordHash) { this.passwordHash = passwordHash; }

    public Role getRole() { return role; }
    public void setRole(Role role) { this.role = role; }

    public String getChannelName() { return channelName; }
    public void setChannelName(String channelName) { this.channelName = channelName; }

    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public String getSubscriptionStatus() {
        return subscriptionStatus != null ? subscriptionStatus : "ACTIVE";
    }
    public void setSubscriptionStatus(String subscriptionStatus) { this.subscriptionStatus = subscriptionStatus; }

    public String getSubscriptionPlan() {
        return subscriptionPlan != null ? subscriptionPlan : "PRO";
    }
    public void setSubscriptionPlan(String subscriptionPlan) { this.subscriptionPlan = subscriptionPlan; }

    public Instant getSubscriptionExpiresAt() { return subscriptionExpiresAt; }
    public void setSubscriptionExpiresAt(Instant subscriptionExpiresAt) { this.subscriptionExpiresAt = subscriptionExpiresAt; }

    public String getContactInfo() { return contactInfo; }
    public void setContactInfo(String contactInfo) { this.contactInfo = contactInfo; }

    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }

    public String getGoogleSub() { return googleSub; }
    public void setGoogleSub(String googleSub) { this.googleSub = googleSub; }

    public String getFullName() { return fullName; }
    public void setFullName(String fullName) { this.fullName = fullName; }

    public String getAvatarUrl() { return avatarUrl; }
    public void setAvatarUrl(String avatarUrl) { this.avatarUrl = avatarUrl; }

    public String getMobileNumber() { return mobileNumber; }
    public void setMobileNumber(String mobileNumber) { this.mobileNumber = mobileNumber; }

    public String getContentNiche() { return contentNiche; }
    public void setContentNiche(String contentNiche) { this.contentNiche = contentNiche; }

    public boolean isOnboardingCompleted() {
        return onboardingCompleted == null || onboardingCompleted;
    }
    public void setOnboardingCompleted(Boolean onboardingCompleted) {
        this.onboardingCompleted = onboardingCompleted;
    }

    public int getDailyVideoLimit() {
        return dailyVideoLimit != null && dailyVideoLimit > 0 ? dailyVideoLimit : 4;
    }
    public void setDailyVideoLimit(Integer dailyVideoLimit) {
        this.dailyVideoLimit = (dailyVideoLimit != null && dailyVideoLimit > 0) ? dailyVideoLimit : 4;
    }

    /**
     * Max allowed video duration in minutes. 0 = unlimited (long videos allowed).
     * ADMIN is always 0 (unlimited); OPERATOR creators default to 3 (0-3 min).
     */
    public int getMaxVideoMinutes() {
        if (this.role == Role.ADMIN) {
            return 0;
        }
        if (maxVideoMinutes == null) return 3;
        return Math.max(0, maxVideoMinutes);
    }
    public void setMaxVideoMinutes(Integer maxVideoMinutes) {
        if (maxVideoMinutes == null) {
            this.maxVideoMinutes = (this.role == Role.ADMIN) ? 0 : 3;
        } else {
            this.maxVideoMinutes = Math.max(0, maxVideoMinutes);
        }
    }

    public long getElevenLabsCreditsUsed() {
        return elevenLabsCreditsUsed != null && elevenLabsCreditsUsed > 0 ? elevenLabsCreditsUsed : 0L;
    }
    public void setElevenLabsCreditsUsed(Long elevenLabsCreditsUsed) {
        this.elevenLabsCreditsUsed = (elevenLabsCreditsUsed != null && elevenLabsCreditsUsed > 0) ? elevenLabsCreditsUsed : 0L;
    }

    public long getElevenLabsAudioSeconds() {
        return elevenLabsAudioSeconds != null && elevenLabsAudioSeconds > 0 ? elevenLabsAudioSeconds : 0L;
    }
    public void setElevenLabsAudioSeconds(Long elevenLabsAudioSeconds) {
        this.elevenLabsAudioSeconds = (elevenLabsAudioSeconds != null && elevenLabsAudioSeconds > 0) ? elevenLabsAudioSeconds : 0L;
    }

    public void addElevenLabsUsage(long credits, long audioSeconds) {
        if (credits > 0) {
            this.elevenLabsCreditsUsed = getElevenLabsCreditsUsed() + credits;
        }
        if (audioSeconds > 0) {
            this.elevenLabsAudioSeconds = getElevenLabsAudioSeconds() + audioSeconds;
        }
    }

    public long getCreditBalance() {
        return creditBalance != null && creditBalance > 0 ? creditBalance : 0L;
    }
    public void setCreditBalance(Long creditBalance) {
        this.creditBalance = (creditBalance != null && creditBalance > 0) ? creditBalance : 0L;
    }

    public long getTotalCreditsPurchased() {
        return totalCreditsPurchased != null && totalCreditsPurchased > 0 ? totalCreditsPurchased : 0L;
    }
    public void setTotalCreditsPurchased(Long totalCreditsPurchased) {
        this.totalCreditsPurchased = (totalCreditsPurchased != null && totalCreditsPurchased > 0) ? totalCreditsPurchased : 0L;
    }

    public long getTotalCreditsUsed() {
        return totalCreditsUsed != null && totalCreditsUsed > 0 ? totalCreditsUsed : 0L;
    }
    public void setTotalCreditsUsed(Long totalCreditsUsed) {
        this.totalCreditsUsed = (totalCreditsUsed != null && totalCreditsUsed > 0) ? totalCreditsUsed : 0L;
    }

    public boolean isUnlimitedCredits() {
        return this.role == Role.ADMIN;
    }

    public String getStudioTrainingStatus() {
        if (this.role == Role.ADMIN) return "READY";
        if (studioTrainingStatus == null || studioTrainingStatus.isBlank()) return "NOT_STARTED";
        return studioTrainingStatus;
    }
    public void setStudioTrainingStatus(String studioTrainingStatus) {
        this.studioTrainingStatus = studioTrainingStatus;
    }

    public Instant getStudioTrainedAt() { return studioTrainedAt; }
    public void setStudioTrainedAt(Instant studioTrainedAt) { this.studioTrainedAt = studioTrainedAt; }

    public String getReferredByUserId() { return referredByUserId; }
    public void setReferredByUserId(String referredByUserId) { this.referredByUserId = referredByUserId; }

    public String getAcquisitionSource() { return acquisitionSource; }
    public void setAcquisitionSource(String acquisitionSource) { this.acquisitionSource = acquisitionSource; }

    public int getReferralCount() {
        return referralCount != null && referralCount > 0 ? referralCount : 0;
    }
    public void setReferralCount(Integer referralCount) {
        this.referralCount = (referralCount != null && referralCount > 0) ? referralCount : 0;
    }

    public boolean isStudioTrained() {
        return "READY".equalsIgnoreCase(getStudioTrainingStatus());
    }

    public int getTokenVersion() {
        return tokenVersion != null && tokenVersion > 0 ? tokenVersion : 1;
    }
    public void bumpTokenVersion() {
        this.tokenVersion = getTokenVersion() + 1;
    }

    public Instant getDeletedAt() { return deletedAt; }
    public void setDeletedAt(Instant deletedAt) { this.deletedAt = deletedAt; }

    public Instant getPurgeAt() { return purgeAt; }
    public void setPurgeAt(Instant purgeAt) { this.purgeAt = purgeAt; }

    public boolean isPendingDeletion() {
        return deletedAt != null;
    }

    public boolean isSubscribed() {
        if (this.role == Role.ADMIN) return true;
        if (getCreditBalance() > 0) return true;
        String status = getSubscriptionStatus();
        if (!"ACTIVE".equalsIgnoreCase(status)) return false;
        return subscriptionExpiresAt == null || subscriptionExpiresAt.isAfter(Instant.now());
    }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public String getElevenLabsVoiceId() { return elevenLabsVoiceId; }
    public void setElevenLabsVoiceId(String elevenLabsVoiceId) { this.elevenLabsVoiceId = elevenLabsVoiceId; }

    public String getElevenLabsModelId() { return elevenLabsModelId; }
    public void setElevenLabsModelId(String elevenLabsModelId) { this.elevenLabsModelId = elevenLabsModelId; }

    public Double getElevenLabsStability() { return elevenLabsStability; }
    public void setElevenLabsStability(Double elevenLabsStability) { this.elevenLabsStability = elevenLabsStability; }

    public Double getElevenLabsSimilarityBoost() { return elevenLabsSimilarityBoost; }
    public void setElevenLabsSimilarityBoost(Double elevenLabsSimilarityBoost) { this.elevenLabsSimilarityBoost = elevenLabsSimilarityBoost; }

    public Double getElevenLabsStyle() { return elevenLabsStyle; }
    public void setElevenLabsStyle(Double elevenLabsStyle) { this.elevenLabsStyle = elevenLabsStyle; }

    public Boolean getElevenLabsUseSpeakerBoost() { return elevenLabsUseSpeakerBoost; }
    public void setElevenLabsUseSpeakerBoost(Boolean elevenLabsUseSpeakerBoost) { this.elevenLabsUseSpeakerBoost = elevenLabsUseSpeakerBoost; }

    public String getElevenLabsOutputFormat() { return elevenLabsOutputFormat; }
    public void setElevenLabsOutputFormat(String elevenLabsOutputFormat) { this.elevenLabsOutputFormat = elevenLabsOutputFormat; }

    public String getElevenLabsVoiceEnergy() { return elevenLabsVoiceEnergy; }
    public void setElevenLabsVoiceEnergy(String elevenLabsVoiceEnergy) { this.elevenLabsVoiceEnergy = elevenLabsVoiceEnergy; }

    /**
     * Hard access gate for Google Flow AI Video Studio.
     * ADMIN always has access; OPERATOR accounts ONLY when explicitly enabled by Admin.
     */
    public boolean isFlowStudioEnabled() {
        if (this.role == Role.ADMIN) return true;
        return Boolean.TRUE.equals(flowStudioEnabled);
    }
    public void setFlowStudioEnabled(Boolean flowStudioEnabled) {
        this.flowStudioEnabled = Boolean.TRUE.equals(flowStudioEnabled);
    }

    public String getFlowModel() {
        if (flowModel == null || flowModel.isBlank()) return "VEO_3_1_LITE";
        return flowModel.trim().toUpperCase();
    }
    public void setFlowModel(String flowModel) {
        this.flowModel = (flowModel != null && !flowModel.isBlank()) ? flowModel.trim().toUpperCase() : "VEO_3_1_LITE";
    }

    public String getFlowAudioMode() {
        return "NATIVE_LIPSYNC".equalsIgnoreCase(flowAudioMode) ? "NATIVE_LIPSYNC" : "ELEVENLABS_VO";
    }
    public void setFlowAudioMode(String flowAudioMode) {
        this.flowAudioMode = "NATIVE_LIPSYNC".equalsIgnoreCase(flowAudioMode) ? "NATIVE_LIPSYNC" : "ELEVENLABS_VO";
    }

    public String getFlowGenerationMode() {
        if ("INGREDIENTS_TO_VIDEO".equalsIgnoreCase(flowGenerationMode)) return "INGREDIENTS_TO_VIDEO";
        if ("TEXT_TO_VIDEO".equalsIgnoreCase(flowGenerationMode)) return "TEXT_TO_VIDEO";
        return "IMAGE_TO_VIDEO";
    }
    public void setFlowGenerationMode(String flowGenerationMode) {
        if ("INGREDIENTS_TO_VIDEO".equalsIgnoreCase(flowGenerationMode)) {
            this.flowGenerationMode = "INGREDIENTS_TO_VIDEO";
        } else if ("TEXT_TO_VIDEO".equalsIgnoreCase(flowGenerationMode)) {
            this.flowGenerationMode = "TEXT_TO_VIDEO";
        } else {
            this.flowGenerationMode = "IMAGE_TO_VIDEO";
        }
    }

    public String getFlowDownloadQuality() {
        return "1080P".equalsIgnoreCase(flowDownloadQuality) ? "1080P" : "720P";
    }
    public void setFlowDownloadQuality(String flowDownloadQuality) {
        this.flowDownloadQuality = "1080P".equalsIgnoreCase(flowDownloadQuality) ? "1080P" : "720P";
    }

    public String getDefaultMotionTemplateSlug() { return defaultMotionTemplateSlug; }
    public void setDefaultMotionTemplateSlug(String defaultMotionTemplateSlug) {
        this.defaultMotionTemplateSlug = (defaultMotionTemplateSlug != null && !defaultMotionTemplateSlug.isBlank())
                ? defaultMotionTemplateSlug.trim() : null;
    }

    public String getDefaultFlowTemplateSlug() { return defaultFlowTemplateSlug; }
    public void setDefaultFlowTemplateSlug(String defaultFlowTemplateSlug) {
        this.defaultFlowTemplateSlug = (defaultFlowTemplateSlug != null && !defaultFlowTemplateSlug.isBlank())
                ? defaultFlowTemplateSlug.trim() : null;
    }

    public Boolean getMotionFlowEnabledRaw() {
        return motionFlowEnabled;
    }

    public boolean isMotionFlowEnabled() {
        return Boolean.TRUE.equals(motionFlowEnabled);
    }

    public void setMotionFlowEnabled(Boolean motionFlowEnabled) {
        this.motionFlowEnabled = Boolean.TRUE.equals(motionFlowEnabled);
    }

    public String getMotionFlowModel() {
        if (motionFlowModel == null || motionFlowModel.isBlank()) return "OMNI_1_2_FLASH";
        return motionFlowModel.trim().toUpperCase();
    }

    public void setMotionFlowModel(String motionFlowModel) {
        this.motionFlowModel = (motionFlowModel != null && !motionFlowModel.isBlank())
                ? motionFlowModel.trim().toUpperCase()
                : "OMNI_1_2_FLASH";
    }

    public String getMotionFlowGenerationMode() {
        if ("INGREDIENTS_TO_VIDEO".equalsIgnoreCase(motionFlowGenerationMode)) return "INGREDIENTS_TO_VIDEO";
        if ("IMAGE_TO_VIDEO".equalsIgnoreCase(motionFlowGenerationMode)) return "IMAGE_TO_VIDEO";
        return "TEXT_TO_VIDEO";
    }

    public void setMotionFlowGenerationMode(String motionFlowGenerationMode) {
        if ("INGREDIENTS_TO_VIDEO".equalsIgnoreCase(motionFlowGenerationMode)) {
            this.motionFlowGenerationMode = "INGREDIENTS_TO_VIDEO";
        } else if ("IMAGE_TO_VIDEO".equalsIgnoreCase(motionFlowGenerationMode)) {
            this.motionFlowGenerationMode = "IMAGE_TO_VIDEO";
        } else {
            this.motionFlowGenerationMode = "TEXT_TO_VIDEO";
        }
    }

    public int getMotionFlowMaxClips() {
        if (motionFlowMaxClips == null || motionFlowMaxClips <= 0) return 5;
        return Math.max(1, Math.min(10, motionFlowMaxClips));
    }

    public void setMotionFlowMaxClips(Integer motionFlowMaxClips) {
        if (motionFlowMaxClips == null) {
            this.motionFlowMaxClips = 5;
        } else {
            this.motionFlowMaxClips = Math.max(1, Math.min(10, motionFlowMaxClips));
        }
    }

    public long getFlowScenesGenerated() {
        return flowScenesGenerated != null && flowScenesGenerated > 0 ? flowScenesGenerated : 0L;
    }
    public void setFlowScenesGenerated(Long flowScenesGenerated) {
        this.flowScenesGenerated = (flowScenesGenerated != null && flowScenesGenerated > 0) ? flowScenesGenerated : 0L;
    }

    public long getFlowCreditsUsed() {
        return flowCreditsUsed != null && flowCreditsUsed > 0 ? flowCreditsUsed : 0L;
    }
    public void setFlowCreditsUsed(Long flowCreditsUsed) {
        this.flowCreditsUsed = (flowCreditsUsed != null && flowCreditsUsed > 0) ? flowCreditsUsed : 0L;
    }

    public String getFlowElevenLabsVoiceId() { return flowElevenLabsVoiceId; }
    public void setFlowElevenLabsVoiceId(String flowElevenLabsVoiceId) { this.flowElevenLabsVoiceId = flowElevenLabsVoiceId; }

    public String getFlowElevenLabsModelId() { return flowElevenLabsModelId; }
    public void setFlowElevenLabsModelId(String flowElevenLabsModelId) { this.flowElevenLabsModelId = flowElevenLabsModelId; }

    public Double getFlowElevenLabsStability() { return flowElevenLabsStability; }
    public void setFlowElevenLabsStability(Double flowElevenLabsStability) { this.flowElevenLabsStability = flowElevenLabsStability; }

    public Double getFlowElevenLabsSimilarityBoost() { return flowElevenLabsSimilarityBoost; }
    public void setFlowElevenLabsSimilarityBoost(Double flowElevenLabsSimilarityBoost) { this.flowElevenLabsSimilarityBoost = flowElevenLabsSimilarityBoost; }

    public Double getFlowElevenLabsStyle() { return flowElevenLabsStyle; }
    public void setFlowElevenLabsStyle(Double flowElevenLabsStyle) { this.flowElevenLabsStyle = flowElevenLabsStyle; }

    public Boolean getFlowElevenLabsUseSpeakerBoost() { return flowElevenLabsUseSpeakerBoost; }
    public void setFlowElevenLabsUseSpeakerBoost(Boolean flowElevenLabsUseSpeakerBoost) { this.flowElevenLabsUseSpeakerBoost = flowElevenLabsUseSpeakerBoost; }

    public String getFlowElevenLabsOutputFormat() { return flowElevenLabsOutputFormat; }
    public void setFlowElevenLabsOutputFormat(String flowElevenLabsOutputFormat) { this.flowElevenLabsOutputFormat = flowElevenLabsOutputFormat; }

    public String getFlowElevenLabsVoiceEnergy() { return flowElevenLabsVoiceEnergy; }
    public void setFlowElevenLabsVoiceEnergy(String flowElevenLabsVoiceEnergy) { this.flowElevenLabsVoiceEnergy = flowElevenLabsVoiceEnergy; }

    public String getVidiqApiKeyEnc() { return vidiqApiKeyEnc; }
    public void setVidiqApiKeyEnc(String vidiqApiKeyEnc) { this.vidiqApiKeyEnc = vidiqApiKeyEnc; }

    public String getVidiqApiKeyHint() { return vidiqApiKeyHint; }
    public void setVidiqApiKeyHint(String vidiqApiKeyHint) { this.vidiqApiKeyHint = vidiqApiKeyHint; }

    public Instant getVidiqLinkedAt() { return vidiqLinkedAt; }
    public void setVidiqLinkedAt(Instant vidiqLinkedAt) { this.vidiqLinkedAt = vidiqLinkedAt; }

    public boolean isVidiqLinked() {
        return vidiqApiKeyEnc != null && !vidiqApiKeyEnc.isBlank();
    }

    public boolean isMotionTemplatePowerOn() {
        return Boolean.TRUE.equals(motionTemplatePowerOn);
    }
    public void setMotionTemplatePowerOn(Boolean motionTemplatePowerOn) {
        this.motionTemplatePowerOn = Boolean.TRUE.equals(motionTemplatePowerOn);
    }

    public boolean isFlowTemplatePowerOn() {
        return Boolean.TRUE.equals(flowTemplatePowerOn);
    }
    public void setFlowTemplatePowerOn(Boolean flowTemplatePowerOn) {
        this.flowTemplatePowerOn = Boolean.TRUE.equals(flowTemplatePowerOn);
    }
}
