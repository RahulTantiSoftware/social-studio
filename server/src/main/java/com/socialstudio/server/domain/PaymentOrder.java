package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "payment_orders",
        indexes = {
                @Index(name = "idx_payment_order_user", columnList = "user_id, createdAt")
        }
)
public class PaymentOrder {

    public enum Status {
        CREATED, PAID, FAILED
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Column(nullable = false, length = 32)
    private String packCode;

    @Column(nullable = false, length = 80)
    private String packName;

    @Column(nullable = false)
    private long creditsToGrant;

    @Column(nullable = false)
    private int regularAmountPaise;

    @Column(nullable = false)
    private int finalAmountPaise;

    @Column(length = 32)
    private String couponCode;

    @Column(nullable = false, unique = true, length = 64)
    private String razorpayOrderId;

    @Column(unique = true, length = 64)
    private String razorpayPaymentId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 24)
    private Status status = Status.CREATED;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column
    private Instant paidAt;

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public User getUser() { return user; }
    public void setUser(User user) { this.user = user; }

    public String getPackCode() { return packCode; }
    public void setPackCode(String packCode) { this.packCode = packCode; }

    public String getPackName() { return packName; }
    public void setPackName(String packName) { this.packName = packName; }

    public long getCreditsToGrant() { return creditsToGrant; }
    public void setCreditsToGrant(long creditsToGrant) { this.creditsToGrant = creditsToGrant; }

    public int getRegularAmountPaise() { return regularAmountPaise; }
    public void setRegularAmountPaise(int regularAmountPaise) { this.regularAmountPaise = regularAmountPaise; }

    public int getFinalAmountPaise() { return finalAmountPaise; }
    public void setFinalAmountPaise(int finalAmountPaise) { this.finalAmountPaise = finalAmountPaise; }

    public String getCouponCode() { return couponCode; }
    public void setCouponCode(String couponCode) { this.couponCode = couponCode; }

    public String getRazorpayOrderId() { return razorpayOrderId; }
    public void setRazorpayOrderId(String razorpayOrderId) { this.razorpayOrderId = razorpayOrderId; }

    public String getRazorpayPaymentId() { return razorpayPaymentId; }
    public void setRazorpayPaymentId(String razorpayPaymentId) { this.razorpayPaymentId = razorpayPaymentId; }

    public Status getStatus() { return status; }
    public void setStatus(Status status) { this.status = status; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getPaidAt() { return paidAt; }
    public void setPaidAt(Instant paidAt) { this.paidAt = paidAt; }
}
