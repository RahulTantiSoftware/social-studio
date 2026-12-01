package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "promo_coupons")
public class PromoCoupon {

    public enum DiscountType {
        PERCENT, FLAT_INR, BONUS_CREDITS
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false, unique = true, length = 32)
    private String code;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 24)
    private DiscountType discountType = DiscountType.PERCENT;

    @Column(nullable = false)
    private int discountValue;

    @Column(nullable = false)
    private int minPackPriceInr = 0;

    @Column
    private Integer maxRedemptions;

    @Column(nullable = false)
    private int redemptionCount = 0;

    @Column
    private Instant expiresAt;

    @Column(nullable = false)
    private boolean active = true;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    public boolean isUsableNow() {
        if (!active) return false;
        if (expiresAt != null && !expiresAt.isAfter(Instant.now())) return false;
        return maxRedemptions == null || redemptionCount < maxRedemptions;
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getCode() { return code; }
    public void setCode(String code) { this.code = code != null ? code.trim().toUpperCase() : null; }

    public DiscountType getDiscountType() { return discountType; }
    public void setDiscountType(DiscountType discountType) { this.discountType = discountType; }

    public int getDiscountValue() { return discountValue; }
    public void setDiscountValue(int discountValue) { this.discountValue = Math.max(0, discountValue); }

    public int getMinPackPriceInr() { return minPackPriceInr; }
    public void setMinPackPriceInr(int minPackPriceInr) { this.minPackPriceInr = Math.max(0, minPackPriceInr); }

    public Integer getMaxRedemptions() { return maxRedemptions; }
    public void setMaxRedemptions(Integer maxRedemptions) { this.maxRedemptions = maxRedemptions; }

    public int getRedemptionCount() { return redemptionCount; }
    public void setRedemptionCount(int redemptionCount) { this.redemptionCount = Math.max(0, redemptionCount); }

    public Instant getExpiresAt() { return expiresAt; }
    public void setExpiresAt(Instant expiresAt) { this.expiresAt = expiresAt; }

    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
