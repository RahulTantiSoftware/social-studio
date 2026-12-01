package com.socialstudio.server.repository;

import com.socialstudio.server.domain.PromoCoupon;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface PromoCouponRepository extends JpaRepository<PromoCoupon, String> {
    Optional<PromoCoupon> findByCodeIgnoreCase(String code);
    List<PromoCoupon> findAllByOrderByCreatedAtDesc();

    /**
     * Atomic coupon redemption increment respecting maxRedemptions and expiry.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE PromoCoupon c SET c.redemptionCount = c.redemptionCount + 1 " +
           "WHERE UPPER(c.code) = UPPER(:code) AND c.active = true " +
           "AND (c.expiresAt IS NULL OR c.expiresAt > :now) " +
           "AND (c.maxRedemptions IS NULL OR c.redemptionCount < c.maxRedemptions)")
    int atomicIncrementRedemption(@Param("code") String code, @Param("now") Instant now);
}
