package com.socialstudio.server.billing;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.PaymentOrder;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.CreditTransactionRepository;
import com.socialstudio.server.repository.PaymentOrderRepository;
import com.socialstudio.server.repository.PromoCouponRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Handles idempotent Razorpay PaymentOrder fulfillment, credit wallet top-up,
 * coupon redemption tracking, and mandatory first-payment 3-chat studio provisioning & training.
 */
@Service
public class CreditCheckoutService {

    private static final Logger log = LoggerFactory.getLogger(CreditCheckoutService.class);

    public static final long REFERRAL_BONUS_CREDITS = 300L;
    public static final int REFERRAL_MIN_PAID_INR = 99;

    public record FulfillmentResult(
            boolean alreadyFulfilled,
            long creditsGranted,
            User user,
            PaymentOrder order
    ) {}

    private final PaymentOrderRepository paymentOrderRepository;
    private final PromoCouponRepository promoCouponRepository;
    private final CreditTransactionRepository creditTransactionRepository;
    private final UserRepository userRepository;
    private final UserConversationRepository conversationRepository;
    private final ConnectorHubService connectorHubService;
    private final CreditService creditService;
    private final SseHubService sseHubService;

    public CreditCheckoutService(
            PaymentOrderRepository paymentOrderRepository,
            PromoCouponRepository promoCouponRepository,
            CreditTransactionRepository creditTransactionRepository,
            UserRepository userRepository,
            UserConversationRepository conversationRepository,
            ConnectorHubService connectorHubService,
            CreditService creditService,
            SseHubService sseHubService
    ) {
        this.paymentOrderRepository = paymentOrderRepository;
        this.promoCouponRepository = promoCouponRepository;
        this.creditTransactionRepository = creditTransactionRepository;
        this.userRepository = userRepository;
        this.conversationRepository = conversationRepository;
        this.connectorHubService = connectorHubService;
        this.creditService = creditService;
        this.sseHubService = sseHubService;
    }

    /**
     * Atomically marks a PaymentOrder PAID and grants credits AT MOST ONCE.
     * On first successful payment for a new user, creates all 3 chats, marks studioTrainingStatus=TRAINING,
     * and dispatches mandatory 3-chat training to the worker before the user's first prompt.
     */
    @Transactional
    public FulfillmentResult fulfillPaidOrder(String razorpayOrderId, String razorpayPaymentId) {
        PaymentOrder order = paymentOrderRepository.findByRazorpayOrderId(razorpayOrderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Payment order not found"));

        String safePaymentId = (razorpayPaymentId != null && !razorpayPaymentId.isBlank())
                ? razorpayPaymentId.trim()
                : ("order-" + razorpayOrderId);

        int marked = paymentOrderRepository.atomicMarkPaid(razorpayOrderId, safePaymentId, Instant.now());
        if (marked == 0) {
            User existingUser = userRepository.findById(order.getUser().getId())
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
            PaymentOrder freshOrder = paymentOrderRepository.findByRazorpayOrderId(razorpayOrderId).orElse(order);
            return new FulfillmentResult(true, 0L, existingUser, freshOrder);
        }

        if (order.getCouponCode() != null && !order.getCouponCode().isBlank()) {
            promoCouponRepository.atomicIncrementRedemption(order.getCouponCode(), Instant.now());
        }

        int paidInr = Math.round(order.getFinalAmountPaise() / 100.0f);
        String desc = order.getPackName() + " (₹" + paidInr + ")"
                + (order.getCouponCode() != null ? " • Code " + order.getCouponCode() : "");

        User updatedUser = creditService.adjustCredits(
                order.getUser().getId(),
                order.getCreditsToGrant(),
                CreditTransaction.TxType.PURCHASE,
                safePaymentId,
                desc,
                true
        );

        long referralBonusForBuyer = grantReferralBonusIfEligible(updatedUser, paidInr);
        if (referralBonusForBuyer > 0L) {
            updatedUser = userRepository.findById(updatedUser.getId()).orElse(updatedUser);
        }

        User provisioned = provisionStudioIfNeeded(updatedUser, false);
        long totalGrantedToBuyer = order.getCreditsToGrant() + referralBonusForBuyer;
        log.info("Fulfilled credit pack {} (+{} credits, refBonus={}, ₹{}) for user @{} (order={}, payment={}, training={})",
                order.getPackCode(), order.getCreditsToGrant(), referralBonusForBuyer, paidInr,
                provisioned.getUsername(), razorpayOrderId, safePaymentId, provisioned.getStudioTrainingStatus());

        PaymentOrder freshOrder = paymentOrderRepository.findByRazorpayOrderId(razorpayOrderId).orElse(order);
        return new FulfillmentResult(false, totalGrantedToBuyer, provisioned, freshOrder);
    }

    /**
     * Awards a one-time +300 Studio Credits referral bonus to BOTH the referred creator and their referrer
     * when the referred creator completes their first qualifying paid order (>= ₹99).
     * Strictly idempotent and blocks self-referrals or deleted/disabled referrers.
     */
    private long grantReferralBonusIfEligible(User buyer, int paidInr) {
        if (buyer == null || paidInr < REFERRAL_MIN_PAID_INR) return 0L;
        String referrerId = buyer.getReferredByUserId();
        if (referrerId == null || referrerId.isBlank() || referrerId.equals(buyer.getId())) {
            return 0L;
        }
        String buyerRefKey = "ref-welcome-" + buyer.getId();
        if (creditTransactionRepository.existsByReferenceIdAndType(buyerRefKey, CreditTransaction.TxType.REFERRAL_BONUS)) {
            return 0L;
        }
        User referrer = userRepository.findById(referrerId)
                .filter(r -> r.isActive() && !r.isPendingDeletion())
                .orElse(null);
        if (referrer == null) {
            return 0L;
        }

        creditService.adjustCredits(
                buyer.getId(),
                REFERRAL_BONUS_CREDITS,
                CreditTransaction.TxType.REFERRAL_BONUS,
                buyerRefKey,
                "Referral Welcome Bonus (invited by @" + referrer.getUsername() + ")",
                false
        );

        String referrerRefKey = "ref-from-" + buyer.getId();
        if (!creditTransactionRepository.existsByReferenceIdAndType(referrerRefKey, CreditTransaction.TxType.REFERRAL_BONUS)) {
            creditService.adjustCredits(
                    referrer.getId(),
                    REFERRAL_BONUS_CREDITS,
                    CreditTransaction.TxType.REFERRAL_BONUS,
                    referrerRefKey,
                    "Referral Reward — @" + buyer.getUsername() + " completed 1st top-up",
                    false
            );
            userRepository.atomicIncrementReferralCount(referrer.getId());
        }

        log.info("Awarded +{} REFERRAL_BONUS credits each to buyer @{} and referrer @{}",
                REFERRAL_BONUS_CREDITS, buyer.getUsername(), referrer.getUsername());
        return REFERRAL_BONUS_CREDITS;
    }

    public User provisionStudioIfNeeded(User user) {
        return provisionStudioIfNeeded(user, false);
    }

    /**
     * Ensures all 3 DB chats (VIDEO, ANALYZE, PROMPT_ENGINEER) exist for the creator.
     * If this is a new/untrained user (studioTrainingStatus != READY) or forceRetrain is true,
     * marks studioTrainingStatus = TRAINING, notifies UI via SSE, and dispatches full
     * AGENTS.md + GEMINI.md + 3-chat training to the Docker worker.
     */
    @Transactional
    public User provisionStudioIfNeeded(User user, boolean forceRetrain) {
        User fresh = userRepository.findById(user.getId()).orElse(user);
        List<UserConversation> existing = conversationRepository.findByUserIdOrderByLinkedAtDesc(fresh.getId());

        UserConversation videoConv = existing.stream()
                .filter(c -> "VIDEO".equalsIgnoreCase(c.getChatType()) || c.getChatType() == null || c.getChatType().isBlank())
                .findFirst()
                .orElse(null);
        UserConversation analyzeConv = existing.stream()
                .filter(c -> "ANALYZE".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);
        UserConversation promptEngConv = existing.stream()
                .filter(c -> "PROMPT_ENGINEER".equalsIgnoreCase(c.getChatType()))
                .findFirst()
                .orElse(null);

        String brand = (fresh.getChannelName() != null && !fresh.getChannelName().isBlank())
                ? fresh.getChannelName().trim()
                : fresh.getUsername();
        String safeFolder = sanitizeWorkspaceFolder(brand, fresh.getUsername());
        String watchedOutputDir = "/workspace/" + safeFolder + "/output";

        boolean createdAnyChat = false;

        if (videoConv == null) {
            UserConversation created = new UserConversation();
            created.setUser(fresh);
            created.setAgyConversationId("studio-" + fresh.getId());
            created.setTitle(brand + " — Video Studio");
            created.setChatType("VIDEO");
            created.setExecutionMode("LOCAL");
            created.setModel("gemini-4-neon-xhigh");
            created.setWatchedVideoDir(watchedOutputDir);
            videoConv = conversationRepository.save(created);
            createdAnyChat = true;
        }

        String baseAgyId = videoConv.getAgyConversationId();

        if (analyzeConv == null) {
            String analyzeId = "analyze-" + baseAgyId;
            if (!conversationRepository.existsByAgyConversationId(analyzeId)) {
                UserConversation created = new UserConversation();
                created.setUser(fresh);
                created.setAgyConversationId(analyzeId);
                created.setTitle(brand + " — Script & Analyze");
                created.setChatType("ANALYZE");
                created.setExecutionMode("LOCAL");
                created.setModel("gemini-4-neon-high");
                created.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
                conversationRepository.save(created);
                createdAnyChat = true;
            }
        }

        if (promptEngConv == null) {
            String engId = "prompt-eng-" + baseAgyId;
            if (!conversationRepository.existsByAgyConversationId(engId)) {
                UserConversation created = new UserConversation();
                created.setUser(fresh);
                created.setAgyConversationId(engId);
                created.setTitle(brand + " — Prompt Engineer");
                created.setChatType("PROMPT_ENGINEER");
                created.setExecutionMode("LOCAL");
                created.setModel("gemini-4-neon-medium");
                created.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
                conversationRepository.save(created);
                createdAnyChat = true;
            }
        }

        if (createdAnyChat) {
            conversationRepository.flush();
            connectorHubService.sendSyncConfig();
        }

        boolean needsTraining = forceRetrain
                || createdAnyChat
                || (fresh.getRole() != User.Role.ADMIN && !fresh.isStudioTrained());

        if (needsTraining && fresh.getRole() != User.Role.ADMIN) {
            fresh.setStudioTrainingStatus("TRAINING");
            fresh = userRepository.save(fresh);

            sseHubService.sendToUserOrAdmin(fresh.getId(), "studio.training", Map.of(
                    "userId", fresh.getId(),
                    "status", "TRAINING",
                    "completedChats", 0,
                    "totalChats", 3,
                    "currentChat", "PROMPT_ENGINEER",
                    "message", "Setting up your studio workspace & training all 3 AI chats..."
            ));

            java.util.Map<String, Object> provisionPayload = new java.util.LinkedHashMap<>();
            provisionPayload.put("type", "workspace.provision");
            provisionPayload.put("conversationId", baseAgyId);
            provisionPayload.put("folderName", safeFolder);
            provisionPayload.put("channelName", brand);
            provisionPayload.put("username", fresh.getUsername());
            provisionPayload.put("contentNiche", fresh.getContentNiche() != null ? fresh.getContentNiche() : "");
            provisionPayload.put("trainChats", true);
            provisionPayload.put("upgradeRules", true);
            provisionPayload.put("flowStudioEnabled", fresh.isFlowStudioEnabled());
            provisionPayload.put("upgradeFlowRules", false);
            connectorHubService.sendToConnector(provisionPayload);
            log.info("Dispatched mandatory 3-chat studio training for @{} (conv={}, folder={})",
                    fresh.getUsername(), baseAgyId, safeFolder);
        }

        return fresh;
    }

    private String sanitizeWorkspaceFolder(String channelName, String username) {
        String raw = (channelName != null && !channelName.isBlank()) ? channelName : username;
        String clean = raw.replaceAll("[^a-zA-Z0-9_-]+", "_").replaceAll("^_+|_+$", "");
        if (clean.isBlank()) {
            clean = "Channel_" + username.replaceAll("[^a-zA-Z0-9]", "");
        }
        return clean.length() > 40 ? clean.substring(0, 40) : clean;
    }
}
