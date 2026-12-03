package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "credit_transactions",
        indexes = {
                @Index(name = "idx_credit_tx_user_created", columnList = "user_id, createdAt"),
                @Index(name = "idx_credit_tx_ref", columnList = "referenceId")
        }
)
public class CreditTransaction {

    public enum TxType {
        PURCHASE,
        TTS_DEDUCTION,
        FLOW_VIDEO_USAGE,
        VIDEO_RENDER_FEE,
        ANALYZE_FEE,
        REFUND_CRASH,
        ADMIN_ADJUSTMENT,
        MIGRATION_BONUS,
        COUPON_BONUS,
        REFERRAL_BONUS
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Column(nullable = false)
    private long delta;

    @Column(nullable = false)
    private long balanceAfter;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private TxType type;

    @Column(length = 80)
    private String referenceId;

    @Column(length = 240)
    private String description;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public User getUser() { return user; }
    public void setUser(User user) { this.user = user; }

    public long getDelta() { return delta; }
    public void setDelta(long delta) { this.delta = delta; }

    public long getBalanceAfter() { return balanceAfter; }
    public void setBalanceAfter(long balanceAfter) { this.balanceAfter = balanceAfter; }

    public TxType getType() { return type; }
    public void setType(TxType type) { this.type = type; }

    public String getReferenceId() { return referenceId; }
    public void setReferenceId(String referenceId) { this.referenceId = referenceId; }

    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
