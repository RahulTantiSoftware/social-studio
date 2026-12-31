package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Singleton studio-wide configuration persisted in H2 (row id = "default").
 * Stores Admin-configurable ElevenLabs defaults and optional AES-256-GCM encrypted API key override.
 */
@Entity
@Table(name = "studio_settings")
public class StudioSettings {

    public static final String SINGLETON_ID = "default";

    @Id
    @Column(length = 32)
    private String id = SINGLETON_ID;

    @Column(length = 64)
    private String defaultVoiceId = "FZkK3TvQ0pjyDmT8fzIW";

    @Column(length = 64)
    private String defaultModelId = "eleven_v4";

    @Column
    private Double defaultStability = 0.50;

    @Column
    private Double defaultSimilarityBoost = 0.85;

    @Column
    private Double defaultStyle = 0.30;

    @Column
    private Boolean defaultUseSpeakerBoost = true;

    @Column(length = 32)
    private String defaultOutputFormat = "mp3_44100_192";

    /** Default voice energy preset for Eleven v4 & Reels delivery: HIGH_ENERGY, BALANCED, CALM, CUSTOM. */
    @Column(length = 24)
    private String defaultVoiceEnergy = "HIGH_ENERGY";

    /** AES-256-GCM encrypted custom ElevenLabs API key (nullable -> falls back to worker env var). */
    @Column(length = 1024)
    private String elevenLabsApiKeyEnc;

    /** Non-sensitive display hint (e.g. "sk_••••a9f2") so Admin can verify key rotation without exposing secret. */
    @Column(length = 32)
    private String elevenLabsApiKeyHint;

    /** Admin-configurable Google Flow Studio credit cost per 6-8s video scene (images are always 0 / FREE). */
    @Column
    private Long flowVeo31LiteCredits = 500L;

    @Column
    private Long flowOmni11Credits = 900L;

    @Column
    private Long flowOmni12Credits = 1200L;

    @Column
    private Long flowOmni12FlashCredits = 750L;

    /** Admin-controlled Cloud GPU Worker Power Switch (RunPod / Vast.ai / Custom HTTPS Webhook). */
    @Column(length = 24)
    private String cloudGpuProvider = "NONE";

    @Column(length = 128)
    private String cloudGpuInstanceId;

    @Column(length = 96)
    private String cloudGpuLabel = "Cloud GPU Render Node";

    /** AES-256-GCM encrypted provider API key / bearer token (never returned to UI). */
    @Column(length = 1024)
    private String cloudGpuApiKeyEnc;

    @Column(length = 32)
    private String cloudGpuApiKeyHint;

    @Column(length = 512)
    private String cloudGpuStartWebhookUrl;

    @Column(length = 512)
    private String cloudGpuStopWebhookUrl;

    /** Dedicated pre-configured Colab Tesla T4 Budget notebook URL (while startWebhookUrl holds L4 Turbo URL). */
    @Column(length = 512)
    private String cloudGpuColabT4Url;

    /** Live Colab render speed/quality profile pushed via heartbeat: AUTO | TURBO | QUALITY. */
    @Column(length = 24)
    private String cloudGpuRenderProfile = "AUTO";

    /** Estimated hourly cost in INR for live no-waste spend tracking (e.g. ₹12/hr Vast RTX 4060). */
    @Column
    private Double cloudGpuHourlyRateInr = 12.0;

    /** Auto-stop after N minutes of zero active render turns (0 = disabled; default 60m = 1 hour). */
    @Column
    private Integer cloudGpuAutoStopMinutes = 60;

    /** When true, idle Auto-Stop is paused indefinitely until Admin manually clicks Resume (or stops GPU). */
    @Column
    private Boolean cloudGpuAutoStopPaused = false;

    /** Optional timed pause deadline (null = indefinite pause until manual Resume). */
    @Column
    private Instant cloudGpuAutoStopPausedUntil;

    @Column(length = 16)
    private String cloudGpuDesiredState = "OFF";

    @Column(length = 32)
    private String cloudGpuLastStatus = "UNCONFIGURED";

    @Column
    private Instant cloudGpuStartedAt;

    @Column
    private Instant cloudGpuLastActivityAt;

    @Column(length = 256)
    private String cloudGpuLastActionMsg;

    @Column
    private Long cloudGpuTotalSecondsUsed = 0L;

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getDefaultVoiceId() { return defaultVoiceId; }
    public void setDefaultVoiceId(String defaultVoiceId) { this.defaultVoiceId = defaultVoiceId; }

    public String getDefaultModelId() { return defaultModelId; }
    public void setDefaultModelId(String defaultModelId) { this.defaultModelId = defaultModelId; }

    public Double getDefaultStability() { return defaultStability; }
    public void setDefaultStability(Double defaultStability) { this.defaultStability = defaultStability; }

    public Double getDefaultSimilarityBoost() { return defaultSimilarityBoost; }
    public void setDefaultSimilarityBoost(Double defaultSimilarityBoost) { this.defaultSimilarityBoost = defaultSimilarityBoost; }

    public Double getDefaultStyle() { return defaultStyle; }
    public void setDefaultStyle(Double defaultStyle) { this.defaultStyle = defaultStyle; }

    public Boolean getDefaultUseSpeakerBoost() { return defaultUseSpeakerBoost; }
    public void setDefaultUseSpeakerBoost(Boolean defaultUseSpeakerBoost) { this.defaultUseSpeakerBoost = defaultUseSpeakerBoost; }

    public String getDefaultOutputFormat() { return defaultOutputFormat; }
    public void setDefaultOutputFormat(String defaultOutputFormat) { this.defaultOutputFormat = defaultOutputFormat; }

    public String getDefaultVoiceEnergy() { return defaultVoiceEnergy; }
    public void setDefaultVoiceEnergy(String defaultVoiceEnergy) { this.defaultVoiceEnergy = defaultVoiceEnergy; }

    public String getElevenLabsApiKeyEnc() { return elevenLabsApiKeyEnc; }
    public void setElevenLabsApiKeyEnc(String elevenLabsApiKeyEnc) { this.elevenLabsApiKeyEnc = elevenLabsApiKeyEnc; }

    public String getElevenLabsApiKeyHint() { return elevenLabsApiKeyHint; }
    public void setElevenLabsApiKeyHint(String elevenLabsApiKeyHint) { this.elevenLabsApiKeyHint = elevenLabsApiKeyHint; }

    public long getFlowVeo31LiteCredits() {
        return flowVeo31LiteCredits != null && flowVeo31LiteCredits > 0 ? flowVeo31LiteCredits : 500L;
    }
    public void setFlowVeo31LiteCredits(Long flowVeo31LiteCredits) {
        this.flowVeo31LiteCredits = (flowVeo31LiteCredits != null && flowVeo31LiteCredits > 0) ? flowVeo31LiteCredits : 500L;
    }

    public long getFlowOmni11Credits() {
        return flowOmni11Credits != null && flowOmni11Credits > 0 ? flowOmni11Credits : 900L;
    }
    public void setFlowOmni11Credits(Long flowOmni11Credits) {
        this.flowOmni11Credits = (flowOmni11Credits != null && flowOmni11Credits > 0) ? flowOmni11Credits : 900L;
    }

    public long getFlowOmni12Credits() {
        return flowOmni12Credits != null && flowOmni12Credits > 0 ? flowOmni12Credits : 1200L;
    }
    public void setFlowOmni12Credits(Long flowOmni12Credits) {
        this.flowOmni12Credits = (flowOmni12Credits != null && flowOmni12Credits > 0) ? flowOmni12Credits : 1200L;
    }

    public long getFlowOmni12FlashCredits() {
        return flowOmni12FlashCredits != null && flowOmni12FlashCredits > 0 ? flowOmni12FlashCredits : 750L;
    }
    public void setFlowOmni12FlashCredits(Long flowOmni12FlashCredits) {
        this.flowOmni12FlashCredits = (flowOmni12FlashCredits != null && flowOmni12FlashCredits > 0) ? flowOmni12FlashCredits : 750L;
    }

    public String getCloudGpuProvider() {
        return cloudGpuProvider != null && !cloudGpuProvider.isBlank() ? cloudGpuProvider : "NONE";
    }
    public void setCloudGpuProvider(String cloudGpuProvider) {
        this.cloudGpuProvider = (cloudGpuProvider != null && !cloudGpuProvider.isBlank()) ? cloudGpuProvider.trim().toUpperCase() : "NONE";
    }

    public String getCloudGpuInstanceId() { return cloudGpuInstanceId; }
    public void setCloudGpuInstanceId(String cloudGpuInstanceId) { this.cloudGpuInstanceId = cloudGpuInstanceId; }

    public String getCloudGpuLabel() {
        return cloudGpuLabel != null && !cloudGpuLabel.isBlank() ? cloudGpuLabel : "Cloud GPU Render Node";
    }
    public void setCloudGpuLabel(String cloudGpuLabel) { this.cloudGpuLabel = cloudGpuLabel; }

    public String getCloudGpuApiKeyEnc() { return cloudGpuApiKeyEnc; }
    public void setCloudGpuApiKeyEnc(String cloudGpuApiKeyEnc) { this.cloudGpuApiKeyEnc = cloudGpuApiKeyEnc; }

    public String getCloudGpuApiKeyHint() { return cloudGpuApiKeyHint; }
    public void setCloudGpuApiKeyHint(String cloudGpuApiKeyHint) { this.cloudGpuApiKeyHint = cloudGpuApiKeyHint; }

    public String getCloudGpuStartWebhookUrl() { return cloudGpuStartWebhookUrl; }
    public void setCloudGpuStartWebhookUrl(String cloudGpuStartWebhookUrl) { this.cloudGpuStartWebhookUrl = cloudGpuStartWebhookUrl; }

    public String getCloudGpuStopWebhookUrl() { return cloudGpuStopWebhookUrl; }
    public void setCloudGpuStopWebhookUrl(String cloudGpuStopWebhookUrl) { this.cloudGpuStopWebhookUrl = cloudGpuStopWebhookUrl; }

    public String getCloudGpuColabT4Url() { return cloudGpuColabT4Url; }
    public void setCloudGpuColabT4Url(String cloudGpuColabT4Url) { this.cloudGpuColabT4Url = cloudGpuColabT4Url; }

    public String getCloudGpuRenderProfile() {
        return cloudGpuRenderProfile != null && !cloudGpuRenderProfile.isBlank() ? cloudGpuRenderProfile : "AUTO";
    }
    public void setCloudGpuRenderProfile(String cloudGpuRenderProfile) {
        this.cloudGpuRenderProfile = (cloudGpuRenderProfile != null && !cloudGpuRenderProfile.isBlank())
                ? cloudGpuRenderProfile.trim().toUpperCase()
                : "AUTO";
    }

    public double getCloudGpuHourlyRateInr() {
        return cloudGpuHourlyRateInr != null && cloudGpuHourlyRateInr >= 0.0 ? cloudGpuHourlyRateInr : 12.0;
    }
    public void setCloudGpuHourlyRateInr(Double cloudGpuHourlyRateInr) {
        this.cloudGpuHourlyRateInr = (cloudGpuHourlyRateInr != null && cloudGpuHourlyRateInr >= 0.0) ? cloudGpuHourlyRateInr : 12.0;
    }

    public int getCloudGpuAutoStopMinutes() {
        return cloudGpuAutoStopMinutes != null && cloudGpuAutoStopMinutes >= 0 ? cloudGpuAutoStopMinutes : 60;
    }
    public void setCloudGpuAutoStopMinutes(Integer cloudGpuAutoStopMinutes) {
        this.cloudGpuAutoStopMinutes = (cloudGpuAutoStopMinutes != null && cloudGpuAutoStopMinutes >= 0) ? cloudGpuAutoStopMinutes : 60;
    }

    public boolean isCloudGpuAutoStopPaused() { return Boolean.TRUE.equals(cloudGpuAutoStopPaused); }
    public void setCloudGpuAutoStopPaused(Boolean cloudGpuAutoStopPaused) { this.cloudGpuAutoStopPaused = Boolean.TRUE.equals(cloudGpuAutoStopPaused); }

    public Instant getCloudGpuAutoStopPausedUntil() { return cloudGpuAutoStopPausedUntil; }
    public void setCloudGpuAutoStopPausedUntil(Instant cloudGpuAutoStopPausedUntil) { this.cloudGpuAutoStopPausedUntil = cloudGpuAutoStopPausedUntil; }

    public String getCloudGpuDesiredState() {
        return cloudGpuDesiredState != null ? cloudGpuDesiredState : "OFF";
    }
    public void setCloudGpuDesiredState(String cloudGpuDesiredState) { this.cloudGpuDesiredState = cloudGpuDesiredState; }

    public String getCloudGpuLastStatus() {
        return cloudGpuLastStatus != null ? cloudGpuLastStatus : "UNCONFIGURED";
    }
    public void setCloudGpuLastStatus(String cloudGpuLastStatus) { this.cloudGpuLastStatus = cloudGpuLastStatus; }

    public Instant getCloudGpuStartedAt() { return cloudGpuStartedAt; }
    public void setCloudGpuStartedAt(Instant cloudGpuStartedAt) { this.cloudGpuStartedAt = cloudGpuStartedAt; }

    public Instant getCloudGpuLastActivityAt() { return cloudGpuLastActivityAt; }
    public void setCloudGpuLastActivityAt(Instant cloudGpuLastActivityAt) { this.cloudGpuLastActivityAt = cloudGpuLastActivityAt; }

    public String getCloudGpuLastActionMsg() { return cloudGpuLastActionMsg; }
    public void setCloudGpuLastActionMsg(String cloudGpuLastActionMsg) { this.cloudGpuLastActionMsg = cloudGpuLastActionMsg; }

    public long getCloudGpuTotalSecondsUsed() {
        return cloudGpuTotalSecondsUsed != null && cloudGpuTotalSecondsUsed >= 0 ? cloudGpuTotalSecondsUsed : 0L;
    }
    public void setCloudGpuTotalSecondsUsed(Long cloudGpuTotalSecondsUsed) {
        this.cloudGpuTotalSecondsUsed = (cloudGpuTotalSecondsUsed != null && cloudGpuTotalSecondsUsed >= 0) ? cloudGpuTotalSecondsUsed : 0L;
    }

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
