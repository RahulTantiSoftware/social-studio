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

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
