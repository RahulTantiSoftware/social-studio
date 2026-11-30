package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.domain.User;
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
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Direct 1-tap Razorpay Checkout integration (works identically in Test Mode `rzp_test_*`
 * and Live Mode `rzp_live_*`) with HMAC-SHA256 signature verification and instant 30-day activation.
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
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final String keyId;
    private final String keySecret;
    private final int monthlyPriceInr;
    private final int maxUsers;

    private final Map<String, PendingOrder> pendingOrders = new ConcurrentHashMap<>();

    public PaymentController(
            UserRepository userRepository,
            ObjectMapper objectMapper,
            @Value("${app.razorpay.key-id:}") String keyId,
            @Value("${app.razorpay.key-secret:}") String keySecret,
            @Value("${app.studio.monthly-price-inr:2999}") int monthlyPriceInr,
            @Value("${app.studio.max-users:50}") int maxUsers
    ) {
        this.userRepository = userRepository;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.keyId = keyId == null ? "" : keyId.trim();
        this.keySecret = keySecret == null ? "" : keySecret.trim();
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
        long usedSlots = userRepository.countByRoleAndSubscriptionStatusNot(User.Role.OPERATOR, "WAITLIST");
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

        long usedSlots = userRepository.countByRoleAndSubscriptionStatusNot(User.Role.OPERATOR, "WAITLIST");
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

            String contact = user.getContactInfo() != null ? user.getContactInfo().trim() : "";
            String prefillEmail = contact.contains("@") ? contact : "";
            String prefillPhone = !contact.contains("@") ? contact.replaceAll("[^0-9+]", "") : "";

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

        PendingOrder pending = pendingOrders.get(orderId);
        if (pending == null || !pending.userId().equals(principal.getId())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Order not found or does not belong to your account");
        }

        String expectedSig = hmacSha256Hex(orderId + "|" + paymentId, keySecret);
        if (!MessageDigest.isEqual(
                expectedSig.getBytes(StandardCharsets.UTF_8),
                providedSig.getBytes(StandardCharsets.UTF_8))) {
            log.warn("Razorpay signature mismatch for user={} order={}", principal.getUsername(), orderId);
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Payment signature verification failed");
        }

        // Consume pending order so it cannot be replayed
        pendingOrders.remove(orderId);

        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        Instant base = (user.getSubscriptionExpiresAt() != null && user.getSubscriptionExpiresAt().isAfter(Instant.now()))
                ? user.getSubscriptionExpiresAt()
                : Instant.now();

        user.setSubscriptionStatus("ACTIVE");
        user.setSubscriptionPlan("PRO_" + monthlyPriceInr);
        user.setSubscriptionExpiresAt(base.plus(30, ChronoUnit.DAYS));
        User saved = userRepository.save(user);

        log.info("Razorpay payment verified! user={} paymentId={} orderId={} testMode={}",
                saved.getUsername(), paymentId, orderId, isTestMode());

        return Map.of(
                "verified", true,
                "paymentId", paymentId,
                "testMode", isTestMode(),
                "user", UserDto.from(saved)
        );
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
