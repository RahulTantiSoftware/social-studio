package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.billing.CreditCheckoutService;
import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.domain.CreditPack;
import com.socialstudio.server.domain.PaymentOrder;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.CreditPackRepository;
import com.socialstudio.server.repository.PaymentOrderRepository;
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
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Creator-facing Studio Credits API:
 * - Lists active Regular MRP / Offer credit packs
 * - Validates promo coupon codes with burst throttling
 * - Creates DB-persisted Razorpay orders (100% server-computed pricing)
 * - Verifies HMAC-SHA256 signatures and atomically credits wallet
 * - Returns ElevenLabs-style immutable credit ledger history
 */
@RestController
@RequestMapping("/api/credits")
public class CreditController {

    private static final Logger log = LoggerFactory.getLogger(CreditController.class);

    public record CouponPreviewRequest(
            @NotBlank String packCode,
            String couponCode
    ) {}

    public record CreateOrderRequest(
            @NotBlank String packCode,
            String couponCode
    ) {}

    public record VerifyCreditOrderRequest(
            @NotBlank String razorpayOrderId,
            @NotBlank String razorpayPaymentId,
            @NotBlank String razorpaySignature
    ) {}

    private record RateWindow(long minuteBucket, AtomicInteger count) {}

    private final CreditPackRepository creditPackRepository;
    private final PaymentOrderRepository paymentOrderRepository;
    private final UserRepository userRepository;
    private final CreditService creditService;
    private final CreditCheckoutService creditCheckoutService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final String keyId;
    private final String keySecret;

    private final Map<String, RateWindow> couponRateLimits = new ConcurrentHashMap<>();

    public CreditController(
            CreditPackRepository creditPackRepository,
            PaymentOrderRepository paymentOrderRepository,
            UserRepository userRepository,
            CreditService creditService,
            CreditCheckoutService creditCheckoutService,
            ObjectMapper objectMapper,
            @Value("${app.razorpay.key-id:}") String keyId,
            @Value("${app.razorpay.key-secret:}") String keySecret
    ) {
        this.creditPackRepository = creditPackRepository;
        this.paymentOrderRepository = paymentOrderRepository;
        this.userRepository = userRepository;
        this.creditService = creditService;
        this.creditCheckoutService = creditCheckoutService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.keyId = keyId == null ? "" : keyId.trim();
        this.keySecret = keySecret == null ? "" : keySecret.trim();
        if (isRazorpayConfigured()) {
            String mode = this.keyId.startsWith("rzp_live_") ? "LIVE MODE" : (this.keyId.startsWith("rzp_test_") ? "TEST MODE" : "CUSTOM MODE");
            String maskedKey = this.keyId.length() > 14 ? this.keyId.substring(0, 14) + "..." : this.keyId;
            log.info("Razorpay Credit Checkout initialized in {} (key={})", mode, maskedKey);
        } else {
            log.warn("Razorpay Credit Checkout NOT configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET missing)");
        }
    }

    private boolean isRazorpayConfigured() {
        return !keyId.isEmpty() && !keySecret.isEmpty();
    }

    @GetMapping("/packs")
    public Map<String, Object> listPacks(@AuthenticationPrincipal User principal) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User fresh = userRepository.findById(principal.getId()).orElse(principal);
        List<Map<String, Object>> packs = creditPackRepository.findByActiveTrueOrderBySortOrderAsc()
                .stream()
                .map(creditService::toPackDto)
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("enabled", isRazorpayConfigured());
        out.put("testMode", keyId.startsWith("rzp_test_"));
        out.put("keyId", isRazorpayConfigured() ? keyId : "");
        out.put("currency", "INR");
        out.put("creditBalance", fresh.getCreditBalance());
        out.put("unlimited", fresh.isUnlimitedCredits());
        out.put("videoRenderFeeCredits", CreditService.VIDEO_RENDER_FEE);
        out.put("videoMinBalanceCredits", CreditService.VIDEO_MIN_BALANCE);
        out.put("analyzeFeeCredits", CreditService.ANALYZE_FEE);
        out.put("packs", packs);
        return out;
    }

    @PostMapping("/coupon/preview")
    public CreditService.PackQuote previewCoupon(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody CouponPreviewRequest req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        enforceCouponRateLimit(principal.getId());
        CreditPack pack = creditPackRepository.findByCodeIgnoreCase(req.packCode().trim())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Credit pack not found"));
        return creditService.computeQuote(pack, req.couponCode());
    }

    @PostMapping("/order")
    public Map<String, Object> createOrder(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody CreateOrderRequest req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        if (!isRazorpayConfigured()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Razorpay checkout is not configured yet. Please contact Admin.");
        }

        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        CreditPack pack = creditPackRepository.findByCodeIgnoreCase(req.packCode().trim())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Credit pack not found"));

        if (req.couponCode() != null && !req.couponCode().isBlank()) {
            enforceCouponRateLimit(user.getId());
        }

        CreditService.PackQuote quote = creditService.computeQuote(pack, req.couponCode());
        int finalAmountPaise = quote.finalPriceInr() * 100;
        int regularAmountPaise = quote.regularPriceInr() * 100;
        String receipt = "sc_" + user.getId().substring(0, Math.min(8, user.getId().length())) + "_" + (System.currentTimeMillis() / 1000);

        try {
            Map<String, Object> notes = new LinkedHashMap<>();
            notes.put("userId", user.getId());
            notes.put("username", user.getUsername());
            notes.put("packCode", quote.packCode());
            notes.put("creditsToGrant", String.valueOf(quote.totalCredits()));
            if (quote.appliedCouponCode() != null) {
                notes.put("couponCode", quote.appliedCouponCode());
            }

            Map<String, Object> payload = Map.of(
                    "amount", finalAmountPaise,
                    "currency", "INR",
                    "receipt", receipt,
                    "notes", notes
            );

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
                log.error("Razorpay credit order creation failed ({}): {}", resp.statusCode(), resp.body());
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Could not create Razorpay order");
            }

            JsonNode json = objectMapper.readTree(resp.body());
            String razorpayOrderId = json.path("id").asString("");
            if (razorpayOrderId.isBlank()) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Invalid Razorpay order response");
            }

            PaymentOrder order = new PaymentOrder();
            order.setUser(user);
            order.setPackCode(quote.packCode());
            order.setPackName(quote.packName());
            order.setCreditsToGrant(quote.totalCredits());
            order.setRegularAmountPaise(regularAmountPaise);
            order.setFinalAmountPaise(finalAmountPaise);
            order.setCouponCode(quote.appliedCouponCode());
            order.setRazorpayOrderId(razorpayOrderId);
            order.setStatus(PaymentOrder.Status.CREATED);
            paymentOrderRepository.save(order);

            Map<String, Object> out = new LinkedHashMap<>();
            out.put("orderId", razorpayOrderId);
            out.put("keyId", keyId);
            out.put("testMode", keyId.startsWith("rzp_test_"));
            out.put("amountPaise", finalAmountPaise);
            out.put("amountInr", quote.finalPriceInr());
            out.put("regularPriceInr", quote.regularPriceInr());
            out.put("currency", "INR");
            out.put("packCode", quote.packCode());
            out.put("packName", quote.packName());
            out.put("creditsToGrant", quote.totalCredits());
            out.put("appliedCouponCode", quote.appliedCouponCode());
            out.put("prefillName", user.getFullName() != null && !user.getFullName().isBlank() ? user.getFullName() : user.getUsername());
            out.put("prefillEmail", user.getEmail() != null ? user.getEmail() : "");
            out.put("prefillContact", user.getMobileNumber() != null ? user.getMobileNumber() : "");
            return out;
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Error creating Razorpay credit order: {}", e.getMessage());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Payment gateway temporarily unavailable");
        }
    }

    @PostMapping("/verify")
    public Map<String, Object> verifyPayment(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody VerifyCreditOrderRequest req
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        if (!isRazorpayConfigured()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Razorpay is not configured");
        }

        String orderId = req.razorpayOrderId().trim();
        String paymentId = req.razorpayPaymentId().trim();
        String signature = req.razorpaySignature().trim();

        String expectedSig = hmacSha256Hex(orderId + "|" + paymentId, keySecret);
        if (!MessageDigest.isEqual(
                expectedSig.getBytes(StandardCharsets.UTF_8),
                signature.getBytes(StandardCharsets.UTF_8))) {
            log.warn("Invalid Razorpay credit payment signature for user={} order={}", principal.getUsername(), orderId);
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment signature verification failed");
        }

        PaymentOrder order = paymentOrderRepository.findByRazorpayOrderId(orderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
        if (!order.getUser().getId().equals(principal.getId())) {
            log.warn("Order ownership mismatch: user={} tried to verify order {} belonging to {}",
                    principal.getId(), orderId, order.getUser().getId());
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Order does not belong to current user");
        }

        // Authoritative server-to-Razorpay check: NEVER grant credits unless Razorpay confirms
        // payment status == "captured", order_id matches, and exact amount matches!
        verifyPaymentCapturedWithRazorpay(paymentId, orderId, order.getFinalAmountPaise());

        CreditCheckoutService.FulfillmentResult result = creditCheckoutService.fulfillPaidOrder(orderId, paymentId);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", "PAID");
        out.put("alreadyFulfilled", result.alreadyFulfilled());
        out.put("creditsGranted", result.creditsGranted());
        out.put("packName", result.order().getPackName());
        out.put("user", UserDto.from(result.user()));
        return out;
    }

    /**
     * Queries Razorpay Payments API directly to confirm the payment is truly captured,
     * belongs to the exact orderId, and matches the exact expected amount in paise.
     * Auto-captures if status is "authorized"; strictly rejects "failed" / "created" / mismatched payments.
     */
    private void verifyPaymentCapturedWithRazorpay(String paymentId, String expectedOrderId, int expectedAmountPaise) {
        try {
            String basicAuth = Base64.getEncoder()
                    .encodeToString((keyId + ":" + keySecret).getBytes(StandardCharsets.UTF_8));
            HttpRequest getReq = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.razorpay.com/v1/payments/" + paymentId))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", "Basic " + basicAuth)
                    .GET()
                    .build();

            HttpResponse<String> resp = httpClient.send(getReq, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                log.error("Razorpay payment fetch failed for payment={} (HTTP {}): {}", paymentId, resp.statusCode(), resp.body());
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY,
                        "Could not confirm payment status with Razorpay. Please retry or wait for webhook confirmation.");
            }

            JsonNode payment = objectMapper.readTree(resp.body());
            String rzpOrderId = payment.path("order_id").asString("");
            String status = payment.path("status").asString("").toLowerCase();
            int amount = payment.path("amount").asInt(-1);
            String currency = payment.path("currency").asString("");

            if (!expectedOrderId.equals(rzpOrderId)) {
                log.warn("Razorpay payment order mismatch: payment={} has order_id={} expected={}", paymentId, rzpOrderId, expectedOrderId);
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment does not match this order");
            }
            if (amount != expectedAmountPaise || !"INR".equalsIgnoreCase(currency)) {
                log.warn("Razorpay payment amount/currency mismatch: payment={} amount={} {} expected={} INR",
                        paymentId, amount, currency, expectedAmountPaise);
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment amount mismatch");
            }

            if ("captured".equals(status)) {
                return;
            }

            if ("authorized".equals(status)) {
                String captureBody = objectMapper.writeValueAsString(Map.of(
                        "amount", expectedAmountPaise,
                        "currency", "INR"
                ));
                HttpRequest capReq = HttpRequest.newBuilder()
                        .uri(URI.create("https://api.razorpay.com/v1/payments/" + paymentId + "/capture"))
                        .timeout(Duration.ofSeconds(15))
                        .header("Authorization", "Basic " + basicAuth)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(captureBody))
                        .build();
                HttpResponse<String> capResp = httpClient.send(capReq, HttpResponse.BodyHandlers.ofString());
                if (capResp.statusCode() >= 200 && capResp.statusCode() < 300) {
                    JsonNode capJson = objectMapper.readTree(capResp.body());
                    if ("captured".equalsIgnoreCase(capJson.path("status").asString(""))) {
                        return;
                    }
                }
                log.warn("Razorpay auto-capture failed for payment={} (HTTP {}): {}", paymentId, capResp.statusCode(), capResp.body());
                throw new ResponseStatusException(HttpStatus.PAYMENT_REQUIRED,
                        "Payment could not be captured. No credits were added.");
            }

            String errDesc = payment.path("error_description").asString("");
            log.warn("Rejected non-captured Razorpay payment={} order={} status={} error={}",
                    paymentId, expectedOrderId, status, errDesc);
            throw new ResponseStatusException(HttpStatus.PAYMENT_REQUIRED,
                    "Payment failed or was not completed (status: " + status + "). No credits were added.");
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            log.error("Error verifying payment {} with Razorpay: {}", paymentId, e.getMessage());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY,
                    "Could not verify payment with Razorpay right now. Please try again.");
        }
    }

    @GetMapping("/history")
    public Map<String, Object> creditHistory(
            @AuthenticationPrincipal User principal,
            @RequestParam(defaultValue = "50") int limit
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User fresh = userRepository.findById(principal.getId()).orElse(principal);
        List<Map<String, Object>> items = creditService.getRecentTransactions(fresh.getId(), limit)
                .stream()
                .map(creditService::toTxDto)
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("creditBalance", fresh.getCreditBalance());
        out.put("totalCreditsPurchased", fresh.getTotalCreditsPurchased());
        out.put("totalCreditsUsed", fresh.getTotalCreditsUsed());
        out.put("unlimited", fresh.isUnlimitedCredits());
        out.put("transactions", items);
        return out;
    }

    private void enforceCouponRateLimit(String userId) {
        long currentMinute = System.currentTimeMillis() / 60_000L;
        RateWindow win = couponRateLimits.compute(userId, (k, prev) -> {
            if (prev == null || prev.minuteBucket() != currentMinute) {
                return new RateWindow(currentMinute, new AtomicInteger(1));
            }
            prev.count().incrementAndGet();
            return prev;
        });
        if (win.count().get() > 20) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "Too many promo code attempts. Please wait a minute and try again.");
        }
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
