package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.billing.CreditCheckoutService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.domain.UserConversation;
import com.socialstudio.server.repository.PaymentOrderRepository;
import com.socialstudio.server.repository.UserConversationRepository;
import com.socialstudio.server.repository.UserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Direct 1-tap Razorpay Checkout + Server-to-Server Webhook integration
 * (works identically in Test Mode `rzp_test_*` and Live Mode `rzp_live_*`).
 * On payment success, activates 30 days, auto-provisions all 3 chats
 * (VIDEO, ANALYZE, PROMPT_ENGINEER), and triggers workspace AGENTS.md training on the worker.
 */
@RestController
@RequestMapping("/api/payments")
public class PaymentController {

    private static final Logger log = LoggerFactory.getLogger(PaymentController.class);

    public record VerifyPaymentRequest(
            @NotBlank String razorpayOrderId,
            @NotBlank String razorpayPaymentId,
            @NotBlank String razorpaySignature
    ) {}

    private record PendingOrder(String userId, int amountPaise, Instant createdAt) {}

    private final UserRepository userRepository;
    private final UserConversationRepository conversationRepository;
    private final PaymentOrderRepository paymentOrderRepository;
    private final CreditCheckoutService creditCheckoutService;
    private final ConnectorHubService connectorHubService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final String keyId;
    private final String keySecret;
    private final String webhookSecret;
    private final int monthlyPriceInr;
    private final int maxUsers;

    private final Map<String, PendingOrder> pendingOrders = new ConcurrentHashMap<>();
    private final Set<String> processedPaymentIds = ConcurrentHashMap.newKeySet();

    public PaymentController(
            UserRepository userRepository,
            UserConversationRepository conversationRepository,
            PaymentOrderRepository paymentOrderRepository,
            CreditCheckoutService creditCheckoutService,
            ConnectorHubService connectorHubService,
            ObjectMapper objectMapper,
            @Value("${app.razorpay.key-id:}") String keyId,
            @Value("${app.razorpay.key-secret:}") String keySecret,
            @Value("${app.razorpay.webhook-secret:}") String webhookSecret,
            @Value("${app.studio.monthly-price-inr:2999}") int monthlyPriceInr,
            @Value("${app.studio.max-users:50}") int maxUsers
    ) {
        this.userRepository = userRepository;
        this.conversationRepository = conversationRepository;
        this.paymentOrderRepository = paymentOrderRepository;
        this.creditCheckoutService = creditCheckoutService;
        this.connectorHubService = connectorHubService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.keyId = keyId == null ? "" : keyId.trim();
        this.keySecret = keySecret == null ? "" : keySecret.trim();
        this.webhookSecret = webhookSecret == null ? "" : webhookSecret.trim();
        this.monthlyPriceInr = Math.max(1, monthlyPriceInr);
        this.maxUsers = Math.max(1, maxUsers);
    }

    private boolean isConfigured() {
        return !keyId.isEmpty() && !keySecret.isEmpty();
    }

    private boolean isTestMode() {
        return keyId.startsWith("rzp_test_");
    }

    @GetMapping("/config")
    public Map<String, Object> config(@AuthenticationPrincipal User principal) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        long usedSlots = userRepository.countActiveSlots(User.Role.OPERATOR, "WAITLIST");
        long remaining = Math.max(0, maxUsers - usedSlots);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("enabled", isConfigured());
        out.put("testMode", isTestMode());
        out.put("keyId", isConfigured() ? keyId : "");
        out.put("amountInr", monthlyPriceInr);
        out.put("amountPaise", monthlyPriceInr * 100);
        out.put("currency", "INR");
        out.put("planId", "PRO_" + monthlyPriceInr);
        out.put("planName", "Founding Creator Pro");
        out.put("spotsRemaining", remaining);
        out.put("waitlistOpen", remaining == 0);
        return out;
    }

    @PostMapping("/razorpay/order")
    public Map<String, Object> createOrder(@AuthenticationPrincipal User principal) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        if (!isConfigured()) {
            throw new ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "Razorpay is not configured yet. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server."
            );
        }

        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        long usedSlots = userRepository.countActiveSlots(User.Role.OPERATOR, "WAITLIST");
        if ("WAITLIST".equalsIgnoreCase(user.getSubscriptionStatus()) && usedSlots >= maxUsers) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "All " + maxUsers + " Founding Creator spots are currently full. You are on the Priority Waiting List!"
            );
        }

        purgeOldPendingOrders();

        int amountPaise = monthlyPriceInr * 100;
        String shortUid = user.getId().replaceAll("[^a-zA-Z0-9]", "");
        if (shortUid.length() > 10) shortUid = shortUid.substring(0, 10);
        String receipt = "ss_" + shortUid + "_" + Instant.now().getEpochSecond();

        try {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("amount", amountPaise);
            payload.put("currency", "INR");
            payload.put("receipt", receipt);
            payload.put("notes", Map.of(
                    "userId", user.getId(),
                    "username", user.getUsername(),
                    "plan", "PRO_" + monthlyPriceInr
            ));

            String basicAuth = Base64.getEncoder()
                    .encodeToString((keyId + ":" + keySecret).getBytes(StandardCharsets.UTF_8));

            HttpRequest httpReq = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.razorpay.com/v1/orders"))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", "Basic " + basicAuth)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(payload)))
                    .build();

            HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                log.warn("Razorpay order creation failed (status={}): {}", resp.statusCode(), resp.body());
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Could not initialize Razorpay checkout. Please try again.");
            }

            JsonNode json = objectMapper.readTree(resp.body());
            String orderId = json.path("id").asString("");
            if (orderId.isBlank()) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Invalid Razorpay order response");
            }

            pendingOrders.put(orderId, new PendingOrder(user.getId(), amountPaise, Instant.now()));

            String prefillEmail = (user.getEmail() != null && user.getEmail().contains("@"))
                    ? user.getEmail().trim()
                    : "";
            String prefillPhone = (user.getMobileNumber() != null && !user.getMobileNumber().isBlank())
                    ? user.getMobileNumber().replaceAll("[^0-9+]", "")
                    : "";
            if (prefillEmail.isEmpty() || prefillPhone.isEmpty()) {
                String contact = user.getContactInfo() != null ? user.getContactInfo().trim() : "";
                for (String part : contact.split("[•,|\\s]+")) {
                    String p = part.trim();
                    if (prefillEmail.isEmpty() && p.contains("@") && p.contains(".")) {
                        prefillEmail = p;
                    } else if (prefillPhone.isEmpty() && p.replaceAll("[^0-9]", "").length() >= 10) {
                        prefillPhone = p.replaceAll("[^0-9+]", "");
                    }
                }
            }

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("orderId", orderId);
            out.put("keyId", keyId);
            out.put("testMode", isTestMode());
            out.put("amountPaise", amountPaise);
            out.put("amountInr", monthlyPriceInr);
            out.put("currency", "INR");
            out.put("name", "Social Studio");
            out.put("description", "Founding Creator Pro • 30 Days");
            out.put("prefillName", user.getChannelName() != null && !user.getChannelName().isBlank()
                    ? user.getChannelName()
                    : user.getUsername());
            out.put("prefillEmail", prefillEmail);
            out.put("prefillContact", prefillPhone);
            return out;
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Razorpay order error: {}", e.getMessage());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Payment gateway temporarily unavailable");
        }
    }

    @PostMapping("/razorpay/verify")
    public Map<String, Object> verifyPayment(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody VerifyPaymentRequest req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        if (!isConfigured()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Razorpay is not configured");
        }

        String orderId = req.razorpayOrderId().trim();
        String paymentId = req.razorpayPaymentId().trim();
        String providedSig = req.razorpaySignature().trim().toLowerCase();

        String expectedSig = hmacSha256Hex(orderId + "|" + paymentId, keySecret);
        if (!MessageDigest.isEqual(
                expectedSig.getBytes(StandardCharsets.UTF_8),
                providedSig.getBytes(StandardCharsets.UTF_8))) {
            log.warn("Razorpay signature mismatch for user={} order={}", principal.getUsername(), orderId);
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment signature verification failed");
        }

        // Verify order belongs to this user (check in-memory cache first, fallback to Razorpay Orders API if server restarted)
        PendingOrder pending = pendingOrders.get(orderId);
        if (pending != null) {
            if (!pending.userId().equals(principal.getId())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Order does not belong to your account");
            }
        } else if (!verifyOrderOwnershipWithRazorpay(orderId, principal.getId())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Order could not be verified for your account");
        }

        pendingOrders.remove(orderId);

        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        User saved = activateAndProvisionStudio(user, paymentId);

        return Map.of(
                "verified", true,
                "paymentId", paymentId,
                "testMode", isTestMode(),
                "user", UserDto.from(saved)
        );
    }

    /**
     * Server-to-server Razorpay Webhook endpoint (`payment.captured` / `order.paid`).
     * Guarantees activation + 3-chat provisioning even if the user's phone drops internet
     * right after UPI/Card payment succeeds.
     */
    @PostMapping("/razorpay/webhook")
    public Map<String, Object> handleWebhook(
            @RequestBody String rawBody,
            @RequestHeader(value = "X-Razorpay-Signature", required = false) String signature
    ) {
        String secretToUse = !webhookSecret.isEmpty() ? webhookSecret : keySecret;
        if (secretToUse.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Razorpay webhook secret not configured");
        }
        if (signature == null || signature.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Missing X-Razorpay-Signature header");
        }
        String expected = hmacSha256Hex(rawBody, secretToUse);
        if (!MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                signature.trim().toLowerCase().getBytes(StandardCharsets.UTF_8))) {
            log.warn("Rejected Razorpay webhook with invalid signature");
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid webhook signature");
        }

        try {
            JsonNode root = objectMapper.readTree(rawBody);
            String event = root.path("event").asString("");
            if (!"payment.captured".equals(event) && !"order.paid".equals(event)) {
                return Map.of("ok", true, "ignored", event);
            }

            JsonNode paymentEntity = root.path("payload").path("payment").path("entity");
            JsonNode orderEntity = root.path("payload").path("order").path("entity");
            String paymentId = paymentEntity.path("id").asString("");
            String orderId = !paymentEntity.path("order_id").asString("").isBlank()
                    ? paymentEntity.path("order_id").asString("")
                    : orderEntity.path("id").asString("");

            // First check DB-persisted Prepaid Credit Pack PaymentOrders (atomic & restart-safe!)
            if (!orderId.isBlank()) {
                var orderOpt = paymentOrderRepository.findByRazorpayOrderId(orderId);
                if (orderOpt.isPresent()) {
                    var po = orderOpt.get();
                    if ("payment.captured".equals(event)) {
                        String payStatus = paymentEntity.path("status").asString("").toLowerCase();
                        int payAmount = paymentEntity.path("amount").asInt(-1);
                        if (!"captured".equals(payStatus) || payAmount != po.getFinalAmountPaise()) {
                            log.warn("Rejected webhook payment.captured for order={}: status={} amount={} expected={}",
                                    orderId, payStatus, payAmount, po.getFinalAmountPaise());
                            return Map.of("ok", true, "ignored", "status_or_amount_mismatch");
                        }
                    } else if ("order.paid".equals(event)) {
                        String ordStatus = orderEntity.path("status").asString("").toLowerCase();
                        int amountPaid = orderEntity.path("amount_paid").asInt(-1);
                        if (!"paid".equals(ordStatus) || amountPaid < po.getFinalAmountPaise()) {
                            log.warn("Rejected webhook order.paid for order={}: status={} amount_paid={} expected={}",
                                    orderId, ordStatus, amountPaid, po.getFinalAmountPaise());
                            return Map.of("ok", true, "ignored", "order_not_paid_or_amount_mismatch");
                        }
                    }
                    CreditCheckoutService.FulfillmentResult res = creditCheckoutService.fulfillPaidOrder(orderId, paymentId);
                    log.info("Razorpay webhook {} fulfilled credit order={} (alreadyFulfilled={}, +{} credits) for user={}",
                            event, orderId, res.alreadyFulfilled(), res.creditsGranted(), res.user().getUsername());
                    return Map.of(
                            "ok", true,
                            "event", event,
                            "orderId", orderId,
                            "creditsGranted", res.creditsGranted(),
                            "alreadyFulfilled", res.alreadyFulfilled()
                    );
                }
            }

            String userId = paymentEntity.path("notes").path("userId").asString("");
            if (userId.isBlank()) {
                userId = orderEntity.path("notes").path("userId").asString("");
            }
            if (userId.isBlank() && !orderId.isBlank()) {
                PendingOrder po = pendingOrders.get(orderId);
                if (po != null) userId = po.userId();
            }

            if (userId.isBlank()) {
                log.warn("Razorpay webhook {} missing userId in notes (orderId={}, paymentId={})", event, orderId, paymentId);
                return Map.of("ok", true, "skipped", "missing_user_id");
            }

            User user = userRepository.findById(userId).orElse(null);
            if (user == null) {
                return Map.of("ok", true, "skipped", "user_not_found");
            }

            if (!orderId.isBlank()) {
                pendingOrders.remove(orderId);
            }

            String dedupKey = !paymentId.isBlank() ? paymentId : ("order:" + orderId);
            activateAndProvisionStudio(user, dedupKey);
            log.info("Razorpay webhook {} activated & provisioned studio for user={} ({})", event, user.getUsername(), dedupKey);
            return Map.of("ok", true, "event", event, "userId", user.getId());
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Failed to process Razorpay webhook: {}", e.getMessage());
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid webhook payload");
        }
    }

    /**
     * Idempotently activates 30-day subscription, creates all 3 linked chats
     * (VIDEO, ANALYZE, PROMPT_ENGINEER) if not yet provisioned, and instructs
     * the Docker worker to create & train the user's isolated workspace AGENTS.md.
     */
    private User activateAndProvisionStudio(User user, String paymentId) {
        User saved = user;
        if (paymentId == null || paymentId.isBlank() || processedPaymentIds.add(paymentId)) {
            Instant base = (user.getSubscriptionExpiresAt() != null && user.getSubscriptionExpiresAt().isAfter(Instant.now()))
                    ? user.getSubscriptionExpiresAt()
                    : Instant.now();
            user.setSubscriptionStatus("ACTIVE");
            user.setSubscriptionPlan("PRO_" + monthlyPriceInr);
            user.setSubscriptionExpiresAt(base.plus(30, ChronoUnit.DAYS));
            saved = userRepository.save(user);
        }

        provisionAllThreeChatsAndWorkspace(saved);
        return saved;
    }

    private void provisionAllThreeChatsAndWorkspace(User user) {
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

        boolean syncNeeded = false;

        if (videoConv == null) {
            String baseId = "studio-" + user.getId();
            UserConversation created = new UserConversation();
            created.setUser(user);
            created.setAgyConversationId(baseId);
            created.setTitle(brand + " — Video Studio");
            created.setChatType("VIDEO");
            created.setExecutionMode("LOCAL");
            created.setModel("gemini-helium-xhigh");
            created.setWatchedVideoDir(watchedOutputDir);
            videoConv = conversationRepository.save(created);
            syncNeeded = true;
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
                created.setModel("gemini-helium-high");
                created.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
                conversationRepository.save(created);
                syncNeeded = true;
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
                created.setModel("gemini-helium-high");
                created.setWatchedVideoDir(videoConv.getWatchedVideoDir() != null ? videoConv.getWatchedVideoDir() : watchedOutputDir);
                conversationRepository.save(created);
                syncNeeded = true;
            }
        }

        if (syncNeeded) {
            connectorHubService.sendSyncConfig();
        }

        // Ask worker to ensure isolated workspace folder, production AGENTS.md + GEMINI.md + skills,
        // and background pre-training of all 3 persistent CLI chats (VIDEO, ANALYZE, PROMPT_ENGINEER)
        java.util.Map<String, Object> provisionPayload = new java.util.LinkedHashMap<>();
        provisionPayload.put("type", "workspace.provision");
        provisionPayload.put("conversationId", baseAgyId);
        provisionPayload.put("folderName", safeFolder);
        provisionPayload.put("channelName", brand);
        provisionPayload.put("username", user.getUsername());
        provisionPayload.put("contentNiche", user.getContentNiche() != null ? user.getContentNiche() : "");
        provisionPayload.put("trainChats", true);
        provisionPayload.put("upgradeRules", false);
        provisionPayload.put("flowStudioEnabled", user.isFlowStudioEnabled());
        provisionPayload.put("upgradeFlowRules", false);
        connectorHubService.sendToConnector(provisionPayload);
    }

    private boolean verifyOrderOwnershipWithRazorpay(String orderId, String expectedUserId) {
        try {
            String basicAuth = Base64.getEncoder()
                    .encodeToString((keyId + ":" + keySecret).getBytes(StandardCharsets.UTF_8));
            HttpRequest httpReq = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.razorpay.com/v1/orders/" + java.net.URLEncoder.encode(orderId, StandardCharsets.UTF_8)))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", "Basic " + basicAuth)
                    .GET()
                    .build();
            HttpResponse<String> resp = httpClient.send(httpReq, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                return false;
            }
            JsonNode json = objectMapper.readTree(resp.body());
            String notesUserId = json.path("notes").path("userId").asString("");
            int amount = json.path("amount").asInt(0);
            return expectedUserId.equals(notesUserId) && amount >= monthlyPriceInr * 100;
        } catch (Exception e) {
            log.warn("Failed to verify order {} with Razorpay API: {}", orderId, e.getMessage());
            return false;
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

    private void purgeOldPendingOrders() {
        Instant cutoff = Instant.now().minus(2, ChronoUnit.HOURS);
        pendingOrders.entrySet().removeIf(e -> e.getValue().createdAt().isBefore(cutoff));
    }

    private String hmacSha256Hex(String data, String secret) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] raw = mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(raw.length * 2);
            for (byte b : raw) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException("HMAC calculation failed", e);
        }
    }
}
