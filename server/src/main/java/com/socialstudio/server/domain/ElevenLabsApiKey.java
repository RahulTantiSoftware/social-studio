package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * Admin-managed vault of saved ElevenLabs API keys (AES-256-GCM encrypted at rest).
 * At most one saved key is marked active at a time; when none are active, the worker
 * falls back to its own ELEVENLABS_API_KEY environment variable.
 */
@Entity
@Table(name = "elevenlabs_api_keys")
public class ElevenLabsApiKey {

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false, length = 80)
    private String label;

    /** AES-256-GCM encrypted ElevenLabs API key — never serialized in API responses. */
    @Column(nullable = false, length = 1024)
    private String apiKeyEnc;

    /** Non-sensitive masked hint (e.g. "sk_••••2a47") shown in Admin UI. */
    @Column(nullable = false, length = 32)
    private String apiKeyHint;

    @Column(nullable = false)
    private boolean active = false;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column
    private Instant lastActivatedAt;

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getLabel() { return label; }
    public void setLabel(String label) { this.label = label; }

    public String getApiKeyEnc() { return apiKeyEnc; }
    public void setApiKeyEnc(String apiKeyEnc) { this.apiKeyEnc = apiKeyEnc; }

    public String getApiKeyHint() { return apiKeyHint; }
    public void setApiKeyHint(String apiKeyHint) { this.apiKeyHint = apiKeyHint; }

    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getLastActivatedAt() { return lastActivatedAt; }
    public void setLastActivatedAt(Instant lastActivatedAt) { this.lastActivatedAt = lastActivatedAt; }
}
