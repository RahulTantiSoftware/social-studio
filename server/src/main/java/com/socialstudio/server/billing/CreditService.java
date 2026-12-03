package com.socialstudio.server.billing;

import com.socialstudio.server.domain.CreditPack;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.PromoCoupon;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.CreditPackRepository;
import com.socialstudio.server.repository.CreditTransactionRepository;
import com.socialstudio.server.repository.PaymentOrderRepository;
import com.socialstudio.server.repository.PromoCouponRepository;
import com.socialstudio.server.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Core atomic billing & credit ledger service (ElevenLabs-style Studio Credits).
 * All balance checks and mutations use atomic DB updates to eliminate race-condition overdrafts.
 */
@Service
public class CreditService {

    private static final Logger log = LoggerFactory.getLogger(CreditService.class);

    public static final long VIDEO_RENDER_FEE = 0L;
    public static final long VIDEO_MIN_BALANCE = 0L;
    public static final long ANALYZE_FEE = 0L;
    public static final long ANALYZE_MIN_BALANCE = 0L;

    public record PackQuote(
            String packCode,
            String packName,
            long baseCredits,
            long bonusCredits,
            long totalCredits,
            int regularPriceInr,
            int basePayableInr,
            int finalPriceInr,
            int discountInr,
            boolean offerActive,
            String offerBadge,
            String appliedCouponCode,
            String couponSummary
    ) {}

    public record ChargeResult(long remainingCredits, boolean unlimited, long feeCharged) {}

    private final UserRepository userRepository;
    private final CreditPackRepository creditPackRepository;
    private final PromoCouponRepository promoCouponRepository;
    private final PaymentOrderRepository paymentOrderRepository;
    private final CreditTransactionRepository creditTransactionRepository;
    private final SseHubService sseHubService;

    public CreditService(
            UserRepository userRepository,
            CreditPackRepository creditPackRepository,
            PromoCouponRepository promoCouponRepository,
            PaymentOrderRepository paymentOrderRepository,
            CreditTransactionRepository creditTransactionRepository,
            SseHubService sseHubService
    ) {
        this.userRepository = userRepository;
        this.creditPackRepository = creditPackRepository;
        this.promoCouponRepository = promoCouponRepository;
        this.paymentOrderRepository = paymentOrderRepository;
        this.creditTransactionRepository = creditTransactionRepository;
        this.sseHubService = sseHubService;
    }

    /**
     * Pure server-side price & credit calculation for a CreditPack + optional PromoCoupon.
     * Never trusts client-provided amounts or discounts.
     */
    public PackQuote computeQuote(CreditPack pack, String rawCouponCode) {
        if (pack == null || !pack.isActive()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Credit pack not found or inactive");
        }
        boolean offerActive = pack.isOfferCurrentlyActive();
        int regularInr = pack.getRegularPriceInr();
        int basePayableInr = pack.getEffectivePriceInr();
        long baseCredits = pack.getCredits();
        long bonusCredits = offerActive ? Math.max(0L, pack.getBonusCredits()) : 0L;

        int finalInr = basePayableInr;
        String appliedCoupon = null;
        String couponSummary = null;

        if (rawCouponCode != null && !rawCouponCode.isBlank()) {
            String normalized = rawCouponCode.trim().toUpperCase();
            PromoCoupon coupon = promoCouponRepository.findByCodeIgnoreCase(normalized)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid promo code"));
            if (!coupon.isUsableNow()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "This promo code has expired or reached its limit");
            }
            if (basePayableInr < coupon.getMinPackPriceInr()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Promo code requires a pack of at least ₹" + coupon.getMinPackPriceInr());
            }
            appliedCoupon = coupon.getCode();
            switch (coupon.getDiscountType()) {
                case PERCENT -> {
                    int pct = Math.min(90, Math.max(1, coupon.getDiscountValue()));
                    int off = (int) Math.round(basePayableInr * (pct / 100.0));
                    finalInr = Math.max(1, basePayableInr - off);
                    couponSummary = pct + "% off (-₹" + (basePayableInr - finalInr) + ")";
                }
                case FLAT_INR -> {
                    int off = Math.min(basePayableInr - 1, Math.max(1, coupon.getDiscountValue()));
                    finalInr = Math.max(1, basePayableInr - off);
                    couponSummary = "₹" + (basePayableInr - finalInr) + " off";
                }
                case BONUS_CREDITS -> {
                    long extra = Math.max(1L, coupon.getDiscountValue());
                    bonusCredits += extra;
                    couponSummary = "+" + extra + " bonus credits";
                }
            }
        }

        int totalDiscountInr = Math.max(0, regularInr - finalInr);
        String badge = offerActive
                ? (pack.getOfferBadge() != null && !pack.getOfferBadge().isBlank()
                        ? pack.getOfferBadge()
                        : pack.getDiscountPercent() + "% OFF")
                : null;

        return new PackQuote(
                pack.getCode(),
                pack.getName(),
                baseCredits,
                bonusCredits,
                baseCredits + bonusCredits,
                regularInr,
                basePayableInr,
                finalInr,
                totalDiscountInr,
                offerActive,
                badge,
                appliedCoupon,
                couponSummary
        );
    }

    /**
     * Verifies studio credit access before dispatching a chat turn.
     * Studio Credits are deducted strictly 1:1 ONLY when ElevenLabs TTS generates voiceover audio —
     * NEVER upfront on chat/render turns, so creators can edit visuals and re-render with the same
     * voiceover as many times as they want for 0 credits.
     * - ADMIN: unlimited (never blocked).
     * - Brand-new unpaid user (0 balance & 0 purchased, or inactive): rejected with HTTP 402.
     * - Paid creator: 0 upfront deduction; exact live balance is passed to ttsProxy so any new
     *   ElevenLabs voiceover is strictly gated before calling ElevenLabs.
     */
    @Transactional
    public ChargeResult checkAndChargeTurnStart(User owner, String chatType, String requestId) {
        if (owner == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "User not found");
        }
        if (owner.isUnlimitedCredits()) {
            return new ChargeResult(Long.MAX_VALUE, true, 0L);
        }

        User fresh = userRepository.findById(owner.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        long currentBalance = fresh.getCreditBalance();
        boolean neverPurchased = fresh.getTotalCreditsPurchased() <= 0L && currentBalance <= 0L;
        if (neverPurchased || !fresh.isSubscribed()) {
            throw new ResponseStatusException(
                    HttpStatus.PAYMENT_REQUIRED,
                    "Insufficient Studio Credits. Your balance is " + currentBalance
                            + " credits. Please purchase a Studio Credit pack to activate your AI Studio."
            );
        }

        // Zero upfront deduction: Studio Credits deduct 1:1 ONLY when ElevenLabs TTS credits deduct.
        return new ChargeResult(currentBalance, false, 0L);
    }

    /**
     * Hard 2-layer pre-flight gate for Google Flow Studio turns:
     * 1. Requires user.isFlowStudioEnabled() == true (403 Forbidden otherwise).
     * 2. For FLOW_PROMPT / FLOW_VIDEO non-Admin accounts, requires balance >= creditsPerScene
     *    for at least 1 full 6-8s scene of the selected Flow model (402 Payment Required otherwise).
     *    FLOW_ANALYZE (script-only) and Character/Start-Frame Images remain 0 credits (FREE).
     */
    @Transactional
    public ChargeResult checkFlowTurnStart(User owner, String chatType, String flowModel, long creditsPerScene) {
        if (owner == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "User not found");
        }
        User fresh = userRepository.findById(owner.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if (!fresh.isFlowStudioEnabled()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Google Flow Studio is locked for your account. Ask Admin to enable Google Flow Studio access."
            );
        }
        if (fresh.isUnlimitedCredits()) {
            return new ChargeResult(Long.MAX_VALUE, true, 0L);
        }

        long currentBalance = fresh.getCreditBalance();
        boolean neverPurchased = fresh.getTotalCreditsPurchased() <= 0L && currentBalance <= 0L;
        if (neverPurchased || !fresh.isSubscribed()) {
            throw new ResponseStatusException(
                    HttpStatus.PAYMENT_REQUIRED,
                    "Insufficient Studio Credits. Please purchase a Studio Credit pack to use Google Flow Studio."
            );
        }

        boolean isAnalyze = "FLOW_ANALYZE".equalsIgnoreCase(chatType);
        if (!isAnalyze && creditsPerScene > 0 && currentBalance < creditsPerScene) {
            throw new ResponseStatusException(
                    HttpStatus.PAYMENT_REQUIRED,
                    "Insufficient Studio Credits for Google Flow (" + FlowConfigService.labelForModel(flowModel)
                            + " requires " + creditsPerScene + " credits per 6-8s scene; your balance is "
                            + currentBalance + " credits). Images are FREE, but video generation requires top-up."
            );
        }
        return new ChargeResult(currentBalance, false, 0L);
    }

    /**
     * Atomically deducts Studio Credits for a single generated 6-8s Google Flow video scene.
     * Strictly idempotent per callRefId so WebSocket retries never double-charge.
     * Character/start-frame image generation is FREE (0 credits) and never calls this method.
     */
    @Transactional
    public long recordAndDeductFlowSceneUsage(
            User owner,
            String flowModel,
            long creditsPerScene,
            int sceneIndex,
            int durationSec,
            String callRefId
    ) {
        if (owner == null || creditsPerScene <= 0) return owner != null ? owner.getCreditBalance() : 0L;

        if (callRefId != null && !callRefId.isBlank()
                && creditTransactionRepository.existsByReferenceIdAndType(callRefId, CreditTransaction.TxType.FLOW_VIDEO_USAGE)) {
            log.debug("Skipping duplicate Google Flow scene charge for ref={}", callRefId);
            return userRepository.findById(owner.getId()).map(User::getCreditBalance).orElse(0L);
        }

        String modelLabel = FlowConfigService.labelForModel(flowModel);
        String desc = "Google Flow " + modelLabel + " Scene #" + Math.max(1, sceneIndex)
                + " (" + Math.max(4, durationSec) + "s Image-to-Video)";

        userRepository.atomicRecordFlowUsage(owner.getId(), creditsPerScene, 1L);

        long afterBalance;
        if (owner.isUnlimitedCredits()) {
            userRepository.atomicAddUsageOnly(owner.getId(), creditsPerScene);
            afterBalance = Long.MAX_VALUE;
            appendLedger(owner.getId(), -creditsPerScene, 0L, CreditTransaction.TxType.FLOW_VIDEO_USAGE,
                    callRefId, desc + " (Admin)");
        } else {
            userRepository.atomicDeductCreditsClamped(owner.getId(), creditsPerScene);
            afterBalance = userRepository.findById(owner.getId()).map(User::getCreditBalance).orElse(0L);
            appendLedger(owner.getId(), -creditsPerScene, afterBalance, CreditTransaction.TxType.FLOW_VIDEO_USAGE,
                    callRefId, desc);
        }
        broadcastCreditUpdate(owner.getId());
        return afterBalance;
    }

    /**
     * Records exact ElevenLabs TTS usage and deducts 1 Studio Credit per ElevenLabs character.
     * Idempotent via callRefId so WebSocket reconnect retries never double-charge.
     */
    @Transactional
    public void recordAndDeductTtsUsage(User owner, long credits, long audioSeconds, String callRefId, String description) {
        if (owner == null || credits <= 0) return;

        if (callRefId != null && !callRefId.isBlank()
                && creditTransactionRepository.existsByReferenceIdAndType(callRefId, CreditTransaction.TxType.TTS_DEDUCTION)) {
            log.debug("Skipping duplicate TTS usage credit charge for ref={}", callRefId);
            return;
        }

        long safeSecs = Math.max(0L, audioSeconds);
        userRepository.atomicRecordElevenLabsUsage(owner.getId(), credits, safeSecs);

        if (owner.isUnlimitedCredits()) {
            userRepository.atomicAddUsageOnly(owner.getId(), credits);
            appendLedger(owner.getId(), -credits, 0L, CreditTransaction.TxType.TTS_DEDUCTION,
                    callRefId, description + " (Admin)");
        } else {
            userRepository.atomicDeductCreditsClamped(owner.getId(), credits);
            long afterBalance = userRepository.findById(owner.getId()).map(User::getCreditBalance).orElse(0L);
            appendLedger(owner.getId(), -credits, afterBalance, CreditTransaction.TxType.TTS_DEDUCTION,
                    callRefId, description);
        }
        broadcastCreditUpdate(owner.getId());
    }

    /**
     * Auto-refunds the base turn fee if the worker fails before any ElevenLabs TTS call or output.
     * Strictly idempotent per requestId.
     */
    @Transactional
    public void refundFailedTurnIfEligible(User owner, String requestId, int ttsCalls) {
        if (owner == null || owner.isUnlimitedCredits() || requestId == null || requestId.isBlank()) return;
        if (ttsCalls > 0) return;

        String refundRef = "refund-" + requestId;
        if (creditTransactionRepository.existsByReferenceIdAndType(refundRef, CreditTransaction.TxType.REFUND_CRASH)) {
            return;
        }

        long refundAmt = 0L;
        if (creditTransactionRepository.existsByReferenceIdAndType(requestId, CreditTransaction.TxType.VIDEO_RENDER_FEE)) {
            refundAmt = VIDEO_RENDER_FEE;
        } else if (creditTransactionRepository.existsByReferenceIdAndType(requestId, CreditTransaction.TxType.ANALYZE_FEE)) {
            refundAmt = ANALYZE_FEE;
        }
        if (refundAmt <= 0) return;

        userRepository.atomicRefundCredits(owner.getId(), refundAmt);
        long afterBalance = userRepository.findById(owner.getId()).map(User::getCreditBalance).orElse(0L);
        appendLedger(owner.getId(), refundAmt, afterBalance, CreditTransaction.TxType.REFUND_CRASH,
                refundRef, "Auto-refund for failed turn (zero output generated)");
        log.info("Auto-refunded {} credits to @{} for crashed turn {}", refundAmt, owner.getUsername(), requestId);
        broadcastCreditUpdate(owner.getId());
    }

    /**
     * Atomically grants (positive) or deducts (negative) Studio Credits and appends a ledger row.
     */
    @Transactional
    public User adjustCredits(
            String userId,
            long delta,
            CreditTransaction.TxType type,
            String referenceId,
            String description,
            boolean countAsPurchased
    ) {
        if (delta == 0) {
            return userRepository.findById(userId)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        }
        User existing = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (delta > 0) {
            userRepository.atomicAddCredits(userId, delta, countAsPurchased ? delta : 0L);
            User reloaded = userRepository.findById(userId).orElse(existing);
            if (!"ACTIVE".equalsIgnoreCase(reloaded.getSubscriptionStatus())) {
                reloaded.setSubscriptionStatus("ACTIVE");
            }
            if (reloaded.getSubscriptionPlan() == null || reloaded.getSubscriptionPlan().isBlank()
                    || "FREE".equalsIgnoreCase(reloaded.getSubscriptionPlan())) {
                reloaded.setSubscriptionPlan("CREDITS");
            }
            reloaded.setSubscriptionExpiresAt(null);
            userRepository.save(reloaded);
        } else {
            long abs = Math.abs(delta);
            userRepository.atomicDeductCreditsClamped(userId, abs);
        }

        User updated = userRepository.findById(userId).orElse(existing);
        appendLedger(userId, delta, updated.getCreditBalance(), type, referenceId, description);
        broadcastCreditUpdate(userId);
        return updated;
    }

    /**
     * Admin-only full billing reset for a creator account (e.g., clearing Test Mode orders & credits before going Live).
     * Deletes the user's PaymentOrders and CreditTransactions, resets balance/purchased/used/ElevenLabs counters to 0,
     * and sets subscriptionStatus = INACTIVE (0 credits) while keeping their workspace & trained chats intact.
     */
    @Transactional
    public User resetUserBilling(String userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if (user.getRole() == User.Role.ADMIN) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot reset billing for an ADMIN account");
        }
        paymentOrderRepository.deleteByUserId(userId);
        creditTransactionRepository.deleteByUserId(userId);
        user.setCreditBalance(0L);
        user.setTotalCreditsPurchased(0L);
        user.setTotalCreditsUsed(0L);
        user.setElevenLabsCreditsUsed(0L);
        user.setElevenLabsAudioSeconds(0L);
        user.setSubscriptionStatus("INACTIVE");
        user.setSubscriptionPlan("FREE");
        user.setSubscriptionExpiresAt(null);
        User saved = userRepository.save(user);
        log.info("Admin reset billing/orders/credits to 0 for @{}", saved.getUsername());
        broadcastCreditUpdate(saved.getId());
        return saved;
    }

    public List<CreditTransaction> getRecentTransactions(String userId, int limit) {
        int clamped = Math.max(1, Math.min(200, limit));
        return creditTransactionRepository.findByUserIdOrderByCreatedAtDesc(userId, PageRequest.of(0, clamped));
    }

    public Map<String, Object> getPlatformSummary() {
        long paidRevenuePaise = paymentOrderRepository.sumPaidRevenuePaise();
        long paidOrders = paymentOrderRepository.countPaidOrders();
        long totalPurchased = userRepository.sumAllCreditsPurchased();
        long totalUsed = userRepository.sumAllCreditsUsed();
        long totalRemainingCreatorLiability = userRepository.sumAllCreatorCreditBalances();
        long totalElevenCredits = userRepository.sumAllElevenLabsCreditsUsed();
        long totalElevenSecs = userRepository.sumAllElevenLabsAudioSeconds();

        // Conservative real ElevenLabs vendor cost estimate @ ₹21 per 1,000 credits (no offer)
        long estElevenCostInr = Math.round((totalElevenCredits / 1000.0) * 21.0);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("paidRevenueInr", Math.round(paidRevenuePaise / 100.0));
        out.put("paidOrdersCount", paidOrders);
        out.put("totalCreditsPurchased", totalPurchased);
        out.put("totalCreditsUsed", totalUsed);
        out.put("totalCreatorBalanceLiability", totalRemainingCreatorLiability);
        out.put("totalElevenLabsCreditsUsed", totalElevenCredits);
        out.put("totalElevenLabsAudioSeconds", totalElevenSecs);
        out.put("estElevenLabsCostInr", estElevenCostInr);
        out.put("videoRenderFeeCredits", VIDEO_RENDER_FEE);
        out.put("analyzeFeeCredits", ANALYZE_FEE);
        return out;
    }

    public Map<String, Object> toPackDto(CreditPack p) {
        Map<String, Object> m = new LinkedHashMap<>();
        boolean offerActive = p.isOfferCurrentlyActive();
        m.put("id", p.getId());
        m.put("code", p.getCode());
        m.put("name", p.getName());
        m.put("tagline", p.getTagline());
        m.put("credits", p.getCredits());
        m.put("bonusCredits", p.getBonusCredits());
        m.put("effectiveCredits", p.getEffectiveCredits());
        m.put("regularPriceInr", p.getRegularPriceInr());
        m.put("offerPriceInr", p.getOfferPriceInr());
        m.put("effectivePriceInr", p.getEffectivePriceInr());
        m.put("offerEnabled", p.isOfferEnabled());
        m.put("offerActive", offerActive);
        m.put("offerBadge", p.getOfferBadge());
        m.put("offerEndsAt", p.getOfferEndsAt() != null ? p.getOfferEndsAt().toString() : null);
        m.put("discountPercent", p.getDiscountPercent());
        m.put("popular", p.isPopular());
        m.put("active", p.isActive());
        m.put("sortOrder", p.getSortOrder());
        return m;
    }

    public Map<String, Object> toTxDto(CreditTransaction tx) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", tx.getId());
        m.put("delta", tx.getDelta());
        m.put("balanceAfter", tx.getBalanceAfter());
        m.put("type", tx.getType().name());
        m.put("referenceId", tx.getReferenceId());
        m.put("description", tx.getDescription());
        m.put("createdAt", tx.getCreatedAt().toString());
        return m;
    }

    private void appendLedger(
            String userId,
            long delta,
            long balanceAfter,
            CreditTransaction.TxType type,
            String referenceId,
            String description
    ) {
        User ref = userRepository.getReferenceById(userId);
        CreditTransaction tx = new CreditTransaction();
        tx.setUser(ref);
        tx.setDelta(delta);
        tx.setBalanceAfter(balanceAfter);
        tx.setType(type);
        tx.setReferenceId(referenceId != null && referenceId.length() > 80 ? referenceId.substring(0, 80) : referenceId);
        tx.setDescription(description != null && description.length() > 240 ? description.substring(0, 240) : description);
        creditTransactionRepository.save(tx);
    }

    private void broadcastCreditUpdate(String userId) {
        userRepository.findById(userId).ifPresent(u ->
                sseHubService.sendToUserOrAdmin(userId, "credit.updated", Map.of(
                        "userId", u.getId(),
                        "creditBalance", u.getCreditBalance(),
                        "totalCreditsPurchased", u.getTotalCreditsPurchased(),
                        "totalCreditsUsed", u.getTotalCreditsUsed(),
                        "elevenLabsCreditsUsed", u.getElevenLabsCreditsUsed(),
                        "elevenLabsAudioSeconds", u.getElevenLabsAudioSeconds(),
                        "unlimited", u.isUnlimitedCredits()
                ))
        );
    }
}
