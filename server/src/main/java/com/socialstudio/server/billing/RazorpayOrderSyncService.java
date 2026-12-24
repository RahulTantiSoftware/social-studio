package com.socialstudio.server.billing;

import com.socialstudio.server.domain.PaymentOrder;
import com.socialstudio.server.repository.PaymentOrderRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * Authoritative Razorpay payment verification & pending-order auto-reconciliation service.
 * Prevents UPI "processing / wait" orders from staying stuck when mobile tabs drop or banks confirm asynchronously.
 */
@Service
public class RazorpayOrderSyncService {

    private static final Logger log = LoggerFactory.getLogger(RazorpayOrderSyncService.class);

    public enum VerifyCheckStatus {
        CAPTURED,
        PENDING
    }

    public record OrderSyncSummary(
            int reconciledCount,
            long creditsGranted,
            int pendingCount
    ) {}

    private final PaymentOrderRepository paymentOrderRepository;
    private final CreditCheckoutService creditCheckoutService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final String keyId;
    private final String keySecret;

    public RazorpayOrderSyncService(
            PaymentOrderRepository paymentOrderRepository,
            CreditCheckoutService creditCheckoutService,
            ObjectMapper objectMapper,
            @Value("${app.razorpay.key-id:}") String keyId,
            @Value("${app.razorpay.key-secret:}") String keySecret
    ) {
        this.paymentOrderRepository = paymentOrderRepository;
        this.creditCheckoutService = creditCheckoutService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.keyId = keyId == null ? "" : keyId.trim();
        this.keySecret = keySecret == null ? "" : keySecret.trim();
    }

    public boolean isConfigured() {
        return !keyId.isEmpty() && !keySecret.isEmpty();
    }

    private String basicAuthHeader() {
        return "Basic " + Base64.getEncoder()
                .encodeToString((keyId + ":" + keySecret).getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Queries Razorpay Payments API directly to confirm payment status, order match, and exact amount.
     * Auto-captures if status is "authorized"; returns PENDING for transient UPI "created"/"pending" states;
     * strictly rejects "failed" / "refunded" / mismatched payments.
     */
    public VerifyCheckStatus verifyPaymentCapturedOrPending(
            String paymentId,
            String expectedOrderId,
            int expectedAmountPaise
    ) {
        if (!isConfigured()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Razorpay is not configured");
        }
        try {
            String safePaymentId = URLEncoder.encode(paymentId.trim(), StandardCharsets.UTF_8);
            HttpRequest getReq = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.razorpay.com/v1/payments/" + safePaymentId))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", basicAuthHeader())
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
                return VerifyCheckStatus.CAPTURED;
            }

            if ("authorized".equals(status)) {
                if (tryCapturePayment(paymentId, expectedAmountPaise)) {
                    return VerifyCheckStatus.CAPTURED;
                }
                throw new ResponseStatusException(HttpStatus.PAYMENT_REQUIRED,
                        "Payment could not be captured. No credits were added.");
            }

            if ("created".equals(status) || "pending".equals(status)) {
                log.info("Razorpay payment={} order={} is still processing (status={}) — asking client to poll",
                        paymentId, expectedOrderId, status);
                return VerifyCheckStatus.PENDING;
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

    /**
     * Checks a creator's recent CREATED orders (last 24h, up to 5) against Razorpay Orders/Payments API
     * and atomically fulfills any captured/authorized payment.
     */
    public OrderSyncSummary syncUserPendingOrders(String userId) {
        if (!isConfigured() || userId == null || userId.isBlank()) {
            return new OrderSyncSummary(0, 0L, 0);
        }
        Instant cutoff = Instant.now().minus(24, ChronoUnit.HOURS);
        List<PaymentOrder> recentCreated = paymentOrderRepository
                .findTop10ByUserIdAndStatusOrderByCreatedAtDesc(userId, PaymentOrder.Status.CREATED)
                .stream()
                .filter(o -> o.getCreatedAt() != null && o.getCreatedAt().isAfter(cutoff))
                .limit(5)
                .toList();

        int reconciled = 0;
        long totalGranted = 0L;
        int stillPending = 0;

        for (PaymentOrder order : recentCreated) {
            Map<String, Object> res = reconcileOrderInternal(order);
            String st = String.valueOf(res.getOrDefault("status", "NOT_PAID"));
            if ("PAID".equals(st)) {
                reconciled++;
                Object granted = res.get("creditsGranted");
                if (granted instanceof Number num) {
                    totalGranted += num.longValue();
                }
            } else if ("PENDING".equals(st)) {
                stillPending++;
            }
        }
        return new OrderSyncSummary(reconciled, totalGranted, stillPending);
    }

    /**
     * Reconciles a single PaymentOrder by razorpayOrderId against Razorpay's API (for Admin 1-click reconcile).
     */
    public Map<String, Object> reconcileOrderByRazorpayId(String razorpayOrderId) {
        if (!isConfigured()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Razorpay is not configured");
        }
        PaymentOrder order = paymentOrderRepository.findByRazorpayOrderId(razorpayOrderId.trim())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
        if (order.getStatus() == PaymentOrder.Status.PAID) {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("status", "ALREADY_PAID");
            out.put("razorpayOrderId", order.getRazorpayOrderId());
            out.put("razorpayPaymentId", order.getRazorpayPaymentId());
            out.put("creditsGranted", 0L);
            out.put("message", "Order was already fulfilled.");
            return out;
        }
        return reconcileOrderInternal(order);
    }

    private Map<String, Object> reconcileOrderInternal(PaymentOrder order) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("razorpayOrderId", order.getRazorpayOrderId());
        try {
            String safeOrderId = URLEncoder.encode(order.getRazorpayOrderId(), StandardCharsets.UTF_8);
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.razorpay.com/v1/orders/" + safeOrderId + "/payments"))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", basicAuthHeader())
                    .GET()
                    .build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
                log.warn("Razorpay order payments fetch failed for order={} (HTTP {})", order.getRazorpayOrderId(), resp.statusCode());
                out.put("status", "ERROR");
                out.put("message", "Razorpay API returned HTTP " + resp.statusCode());
                return out;
            }

            JsonNode root = objectMapper.readTree(resp.body());
            JsonNode items = root.path("items");
            String lastStatus = "none";
            if (items.isArray()) {
                for (JsonNode p : items) {
                    String pid = p.path("id").asString("");
                    String status = p.path("status").asString("").toLowerCase();
                    int amount = p.path("amount").asInt(-1);
                    String currency = p.path("currency").asString("");
                    lastStatus = status;

                    if (amount != order.getFinalAmountPaise() || !"INR".equalsIgnoreCase(currency)) {
                        continue;
                    }
                    if ("captured".equals(status) || ("authorized".equals(status) && tryCapturePayment(pid, order.getFinalAmountPaise()))) {
                        CreditCheckoutService.FulfillmentResult fulfilled =
                                creditCheckoutService.fulfillPaidOrder(order.getRazorpayOrderId(), pid);
                        out.put("status", "PAID");
                        out.put("razorpayPaymentId", pid);
                        out.put("creditsGranted", fulfilled.creditsGranted());
                        out.put("alreadyFulfilled", fulfilled.alreadyFulfilled());
                        out.put("message", fulfilled.alreadyFulfilled()
                                ? "Order was already fulfilled."
                                : "Reconciled & granted +" + fulfilled.creditsGranted() + " credits!");
                        return out;
                    }
                }
                for (JsonNode p : items) {
                    String status = p.path("status").asString("").toLowerCase();
                    if ("created".equals(status) || "pending".equals(status)) {
                        out.put("status", "PENDING");
                        out.put("paymentStatus", status);
                        out.put("message", "UPI/Bank payment is still processing at Razorpay.");
                        return out;
                    }
                }
            }
            out.put("status", "NOT_PAID");
            out.put("paymentStatus", lastStatus);
            out.put("message", "No captured payment found on Razorpay yet (last status: " + lastStatus + ").");
            return out;
        } catch (Exception e) {
            log.warn("Error reconciling Razorpay order {}: {}", order.getRazorpayOrderId(), e.getMessage());
            out.put("status", "ERROR");
            out.put("message", "Could not reach Razorpay API: " + e.getMessage());
            return out;
        }
    }

    private boolean tryCapturePayment(String paymentId, int expectedAmountPaise) {
        try {
            String safePaymentId = URLEncoder.encode(paymentId.trim(), StandardCharsets.UTF_8);
            String captureBody = objectMapper.writeValueAsString(Map.of(
                    "amount", expectedAmountPaise,
                    "currency", "INR"
            ));
            HttpRequest capReq = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.razorpay.com/v1/payments/" + safePaymentId + "/capture"))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", basicAuthHeader())
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(captureBody))
                    .build();
            HttpResponse<String> capResp = httpClient.send(capReq, HttpResponse.BodyHandlers.ofString());
            if (capResp.statusCode() >= 200 && capResp.statusCode() < 300) {
                JsonNode capJson = objectMapper.readTree(capResp.body());
                return "captured".equalsIgnoreCase(capJson.path("status").asString(""));
            }
            log.warn("Razorpay auto-capture failed for payment={} (HTTP {}): {}", paymentId, capResp.statusCode(), capResp.body());
            return false;
        } catch (Exception e) {
            log.warn("Razorpay auto-capture exception for payment={}: {}", paymentId, e.getMessage());
            return false;
        }
    }
}
