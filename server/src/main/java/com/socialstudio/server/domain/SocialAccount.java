package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "social_accounts")
public class SocialAccount {

    public static final String SCOPE_MOTION = "MOTION";
    public static final String SCOPE_FLOW = "FLOW";

    public static String normalizeScope(String raw) {
        return SCOPE_FLOW.equalsIgnoreCase(raw == null ? "" : raw.trim()) ? SCOPE_FLOW : SCOPE_MOTION;
    }

    public enum Platform {
        YOUTUBE, INSTAGRAM, FACEBOOK, GOOGLE_DRIVE
    }

    public enum Status {
        CONNECTED, EXPIRED
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @ManyToOne(fetch = FetchType.EAGER, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32, columnDefinition = "varchar(32)")
    private Platform platform;

    @Column(nullable = false, length = 128)
    private String platformAccountId;

    @Column(length = 160)
    private String accountName;

    @Lob
    @Column(nullable = false)
    private String accessTokenEnc;

    @Lob
    private String refreshTokenEnc;

    private Instant tokenExpiresAt;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status = Status.CONNECTED;

    @Column(length = 16)
    private String studioScope = SCOPE_MOTION;

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public User getUser() { return user; }
    public void setUser(User user) { this.user = user; }

    public Platform getPlatform() { return platform; }
    public void setPlatform(Platform platform) { this.platform = platform; }

    public String getPlatformAccountId() { return platformAccountId; }
    public void setPlatformAccountId(String platformAccountId) { this.platformAccountId = platformAccountId; }

    public String getAccountName() { return accountName; }
    public void setAccountName(String accountName) { this.accountName = accountName; }

    public String getAccessTokenEnc() { return accessTokenEnc; }
    public void setAccessTokenEnc(String accessTokenEnc) { this.accessTokenEnc = accessTokenEnc; }

    public String getRefreshTokenEnc() { return refreshTokenEnc; }
    public void setRefreshTokenEnc(String refreshTokenEnc) { this.refreshTokenEnc = refreshTokenEnc; }

    public Instant getTokenExpiresAt() { return tokenExpiresAt; }
    public void setTokenExpiresAt(Instant tokenExpiresAt) { this.tokenExpiresAt = tokenExpiresAt; }

    public Status getStatus() { return status; }
    public void setStatus(Status status) { this.status = status; }

    public String getStudioScope() { return normalizeScope(studioScope); }
    public void setStudioScope(String studioScope) { this.studioScope = normalizeScope(studioScope); }
}
