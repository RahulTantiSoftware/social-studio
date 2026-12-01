package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "credit_packs")
public class CreditPack {

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false, unique = true, length = 32)
    private String code;

    @Column(nullable = false, length = 80)
    private String name;

    @Column(length = 160)
    private String tagline;

    @Column(nullable = false)
    private long credits;

    @Column(nullable = false)
    private long bonusCredits = 0L;

    @Column(nullable = false)
    private int regularPriceInr;

    @Column
    private Integer offerPriceInr;

    @Column(nullable = false)
    private boolean offerEnabled = false;

    @Column(length = 64)
    private String offerBadge;

    @Column
    private Instant offerEndsAt;

    @Column(nullable = false)
    private boolean popular = false;

    @Column(nullable = false)
    private boolean active = true;

    @Column(nullable = false)
    private int sortOrder = 0;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    public boolean isOfferCurrentlyActive() {
        if (!offerEnabled || offerPriceInr == null || offerPriceInr <= 0 || offerPriceInr >= regularPriceInr) {
            return false;
        }
        return offerEndsAt == null || offerEndsAt.isAfter(Instant.now());
    }

    public int getEffectivePriceInr() {
        return isOfferCurrentlyActive() ? offerPriceInr : regularPriceInr;
    }

    public long getEffectiveCredits() {
        return credits + (isOfferCurrentlyActive() ? Math.max(0L, bonusCredits) : 0L);
    }

    public int getDiscountPercent() {
        if (!isOfferCurrentlyActive() || regularPriceInr <= 0) return 0;
        return (int) Math.round(((regularPriceInr - offerPriceInr) * 100.0) / regularPriceInr);
    }

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }

    public String getName() { return name; }
    public void setName(String name) { this.name = name; }

    public String getTagline() { return tagline; }
    public void setTagline(String tagline) { this.tagline = tagline; }

    public long getCredits() { return credits; }
    public void setCredits(long credits) { this.credits = Math.max(0L, credits); }

    public long getBonusCredits() { return bonusCredits; }
    public void setBonusCredits(long bonusCredits) { this.bonusCredits = Math.max(0L, bonusCredits); }

    public int getRegularPriceInr() { return regularPriceInr; }
    public void setRegularPriceInr(int regularPriceInr) { this.regularPriceInr = Math.max(1, regularPriceInr); }

    public Integer getOfferPriceInr() { return offerPriceInr; }
    public void setOfferPriceInr(Integer offerPriceInr) { this.offerPriceInr = offerPriceInr; }

    public boolean isOfferEnabled() { return offerEnabled; }
    public void setOfferEnabled(boolean offerEnabled) { this.offerEnabled = offerEnabled; }

    public String getOfferBadge() { return offerBadge; }
    public void setOfferBadge(String offerBadge) { this.offerBadge = offerBadge; }

    public Instant getOfferEndsAt() { return offerEndsAt; }
    public void setOfferEndsAt(Instant offerEndsAt) { this.offerEndsAt = offerEndsAt; }

    public boolean isPopular() { return popular; }
    public void setPopular(boolean popular) { this.popular = popular; }

    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public int getSortOrder() { return sortOrder; }
    public void setSortOrder(int sortOrder) { this.sortOrder = sortOrder; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
