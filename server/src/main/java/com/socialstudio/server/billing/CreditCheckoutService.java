package com.socialstudio.server.billing;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.PaymentOrder;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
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
 * coupon redemption tracking, and automatic first-purchase 3-chat studio provisioning.
 */
@Service
public class CreditCheckoutService {

    private static final Logger log = LoggerFactory.getLogger(CreditCheckoutService.class);

    public record FulfillmentResult(
            boolean alreadyFulfilled,
            long creditsGranted,
            User user,
            PaymentOrder order
    ) {}

    private final PaymentOrderRepository paymentOrderRepository;
    private final PromoCouponRepository promoCouponRepository;
    private final UserRepository userRepository;
    private final UserConversationRepository conversationRepository;
    private final ConnectorHubService connectorHubService;
    private final CreditService creditService;

    public CreditCheckoutService(
            PaymentOrderRepository paymentOrderRepository,
            PromoCouponRepository promoCouponRepository,
            UserRepository userRepository,
            UserConversationRepository conversationRepository,
            ConnectorHubService connectorHubService,
            CreditService creditService
    ) {
        this.paymentOrderRepository = paymentOrderRepository;
        this.promoCouponRepository = promoCouponRepository;
        this.userRepository = userRepository;
        this.conversationRepository = conversationRepository;
        this.connectorHubService = connectorHubService;
        this.creditService = creditService;
    }

    /**
     * Atomically marks a PaymentOrder PAID and grants credits AT MOST ONCE.
     * Safe under simultaneous /api/credits/verify + Razorpay webhook delivery and server restarts.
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

        provisionStudioIfNeeded(updatedUser);
        log.info("Fulfilled credit pack {} (+{} credits, ₹{}) for user @{} (order={}, payment={})",
                order.getPackCode(), order.getCreditsToGrant(), paidInr,
                updatedUser.getUsername(), razorpayOrderId, safePaymentId);

        PaymentOrder freshOrder = paymentOrderRepository.findByRazorpayOrderId(razorpayOrderId).orElse(order);
        return new FulfillmentResult(false, order.getCreditsToGrant(), updatedUser, freshOrder);
    }

    public void provisionStudioIfNeeded(User user) {
        List<UserConversation> existing = conversationRepository.findByUserIdOrderByLinkedAtDesc(user.getId());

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

        String brand = (user.getChannelName() != null && !user.getChannelName().isBlank())
                ? user.getChannelName().trim()
                : user.getUsername();
        String safeFolder = sanitizeWorkspaceFolder(brand, user.getUsername());
        String watchedOutputDir = "/workspace/" + safeFolder + "/output";

        boolean createdAnyChat = false;

        if (videoConv == null) {
            UserConversation created = new UserConversation();
            created.setUser(user);
            created.setAgyConversationId("studio-" + user.getId());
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
                created.setUser(user);
                created.setAgyConversationId(analyzeId);
                created.setTitle(brand + " — Script & Analyze");
                created.setChatType("ANALYZE");
                created.setExecutionMode("LOCAL");
                created.setModel("gemini-4-neon-medium");
                created.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
                conversationRepository.save(created);
                createdAnyChat = true;
            }
        }

        if (promptEngConv == null) {
            String engId = "prompt-eng-" + baseAgyId;
            if (!conversationRepository.existsByAgyConversationId(engId)) {
                UserConversation created = new UserConversation();
                created.setUser(user);
                created.setAgyConversationId(engId);
                created.setTitle(brand + " — Prompt Engineer");
                created.setChatType("PROMPT_ENGINEER");
                created.setExecutionMode("LOCAL");
                created.setModel("gemini-4-neon-low");
                created.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
                conversationRepository.save(created);
                createdAnyChat = true;
            }
        }

        if (createdAnyChat) {
            conversationRepository.flush();
            connectorHubService.sendSyncConfig();
            connectorHubService.sendToConnector(Map.of(
                    "type", "workspace.provision",
                    "conversationId", baseAgyId,
                    "folderName", safeFolder,
                    "channelName", brand,
                    "username", user.getUsername(),
                    "contentNiche", user.getContentNiche() != null ? user.getContentNiche() : "",
                    "trainChats", true,
                    "upgradeRules", false
            ));
        }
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
