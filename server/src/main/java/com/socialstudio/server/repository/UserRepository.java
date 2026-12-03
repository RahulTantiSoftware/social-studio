package com.socialstudio.server.repository;

import com.socialstudio.server.domain.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface UserRepository extends JpaRepository<User, String> {
    Optional<User> findByUsername(String username);
    Optional<User> findByUsernameIgnoreCase(String username);
    Optional<User> findByGoogleSub(String googleSub);
    Optional<User> findByEmailIgnoreCase(String email);
    List<User> findAllByGoogleSubOrderByCreatedAtAsc(String googleSub);
    List<User> findAllByEmailIgnoreCaseOrderByCreatedAtAsc(String email);
    boolean existsByUsername(String username);
    boolean existsByUsernameIgnoreCase(String username);
    long countByRoleAndSubscriptionStatusNot(User.Role role, String excludedStatus);

    @Query("SELECT COUNT(u) FROM User u WHERE u.role = :role AND u.deletedAt IS NULL AND (u.subscriptionStatus IS NULL OR UPPER(u.subscriptionStatus) <> UPPER(:excludedStatus))")
    long countActiveSlots(@Param("role") User.Role role, @Param("excludedStatus") String excludedStatus);

    List<User> findByPurgeAtBefore(Instant cutoff);

    /**
     * Atomic debit preventing race-condition overdraft under concurrent requests.
     * Returns 1 if balance was sufficient and debited, 0 otherwise.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET u.creditBalance = COALESCE(u.creditBalance, 0) - :amount, " +
           "u.totalCreditsUsed = COALESCE(u.totalCreditsUsed, 0) + :amount " +
           "WHERE u.id = :userId AND COALESCE(u.creditBalance, 0) >= :amount")
    int atomicDeductCredits(@Param("userId") String userId, @Param("amount") long amount);

    /**
     * Atomic clamped debit used for post-call ElevenLabs TTS settlement (never goes negative).
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET " +
           "u.creditBalance = CASE WHEN COALESCE(u.creditBalance, 0) > :amount THEN COALESCE(u.creditBalance, 0) - :amount ELSE 0 END, " +
           "u.totalCreditsUsed = COALESCE(u.totalCreditsUsed, 0) + :amount " +
           "WHERE u.id = :userId")
    int atomicDeductCreditsClamped(@Param("userId") String userId, @Param("amount") long amount);

    /**
     * Atomic usage counter increment for Unlimited (Admin) accounts without touching creditBalance.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET u.totalCreditsUsed = COALESCE(u.totalCreditsUsed, 0) + :amount WHERE u.id = :userId")
    int atomicAddUsageOnly(@Param("userId") String userId, @Param("amount") long amount);

    /**
     * Atomic credit addition (purchase or bonus).
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET u.creditBalance = COALESCE(u.creditBalance, 0) + :amount, " +
           "u.totalCreditsPurchased = COALESCE(u.totalCreditsPurchased, 0) + :purchasedDelta " +
           "WHERE u.id = :userId")
    int atomicAddCredits(
            @Param("userId") String userId,
            @Param("amount") long amount,
            @Param("purchasedDelta") long purchasedDelta
    );

    /**
     * Atomic refund that restores balance and reduces totalCreditsUsed (never below 0).
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET u.creditBalance = COALESCE(u.creditBalance, 0) + :amount, " +
           "u.totalCreditsUsed = CASE WHEN COALESCE(u.totalCreditsUsed, 0) > :amount THEN COALESCE(u.totalCreditsUsed, 0) - :amount ELSE 0 END " +
           "WHERE u.id = :userId")
    int atomicRefundCredits(@Param("userId") String userId, @Param("amount") long amount);

    /**
     * Atomic ElevenLabs vendor usage tracking.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET " +
           "u.elevenLabsCreditsUsed = COALESCE(u.elevenLabsCreditsUsed, 0) + :credits, " +
           "u.elevenLabsAudioSeconds = COALESCE(u.elevenLabsAudioSeconds, 0) + :audioSeconds " +
           "WHERE u.id = :userId")
    int atomicRecordElevenLabsUsage(
            @Param("userId") String userId,
            @Param("credits") long credits,
            @Param("audioSeconds") long audioSeconds
    );

    /**
     * Atomic Google Flow scene & credit usage tracking.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET " +
           "u.flowCreditsUsed = COALESCE(u.flowCreditsUsed, 0) + :credits, " +
           "u.flowScenesGenerated = COALESCE(u.flowScenesGenerated, 0) + :scenes " +
           "WHERE u.id = :userId")
    int atomicRecordFlowUsage(
            @Param("userId") String userId,
            @Param("credits") long credits,
            @Param("scenes") long scenes
    );

    /**
     * Atomic increment of verified paid referrals credited to a referrer.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE User u SET u.referralCount = COALESCE(u.referralCount, 0) + 1 WHERE u.id = :userId")
    int atomicIncrementReferralCount(@Param("userId") String userId);

    @Query("SELECT COALESCE(SUM(COALESCE(u.creditBalance, 0)), 0) FROM User u WHERE u.deletedAt IS NULL AND u.role <> 'ADMIN'")
    long sumAllCreatorCreditBalances();

    @Query("SELECT COALESCE(SUM(COALESCE(u.totalCreditsPurchased, 0)), 0) FROM User u WHERE u.deletedAt IS NULL")
    long sumAllCreditsPurchased();

    @Query("SELECT COALESCE(SUM(COALESCE(u.totalCreditsUsed, 0)), 0) FROM User u WHERE u.deletedAt IS NULL")
    long sumAllCreditsUsed();

    @Query("SELECT COALESCE(SUM(COALESCE(u.elevenLabsCreditsUsed, 0)), 0) FROM User u WHERE u.deletedAt IS NULL")
    long sumAllElevenLabsCreditsUsed();

    @Query("SELECT COALESCE(SUM(COALESCE(u.elevenLabsAudioSeconds, 0)), 0) FROM User u WHERE u.deletedAt IS NULL")
    long sumAllElevenLabsAudioSeconds();
}
