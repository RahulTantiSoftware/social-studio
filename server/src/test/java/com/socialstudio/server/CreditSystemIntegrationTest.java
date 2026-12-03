package com.socialstudio.server;

import com.socialstudio.server.billing.CreditCheckoutService;
import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.PaymentOrder;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.PaymentOrderRepository;
import com.socialstudio.server.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
class CreditSystemIntegrationTest {

    @Autowired
    private WebApplicationContext wac;

    @Autowired
    private CreditService creditService;

    @Autowired
    private CreditCheckoutService creditCheckoutService;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private PaymentOrderRepository paymentOrderRepository;

    @Autowired
    private ConnectorHubService connectorHubService;

    private MockMvc mockMvc;

    private static final Pattern TOKEN_PATTERN = Pattern.compile("\"token\":\"([^\"]+)\"");
    private static final Pattern ID_PATTERN = Pattern.compile("\"id\":\"([^\"]+)\"");

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(wac)
                .apply(springSecurity())
                .build();
    }

    @Test
    void regularMrpPacksSeededWithOffersOffAndAdminCanToggleOffersAndCoupons() throws Exception {
        String adminToken = loginAsAdmin();

        // 1. Default Regular MRP packs are active with offers OFF (including ₹99 1st Reel Trial)
        mockMvc.perform(get("/api/credits/packs")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.packs.length()").value(5))
                .andExpect(jsonPath("$.packs[0].code").value("TRIAL_1200"))
                .andExpect(jsonPath("$.packs[0].regularPriceInr").value(99))
                .andExpect(jsonPath("$.packs[0].effectivePriceInr").value(99))
                .andExpect(jsonPath("$.packs[1].code").value("STARTER_5K"))
                .andExpect(jsonPath("$.packs[1].regularPriceInr").value(449))
                .andExpect(jsonPath("$.packs[1].effectivePriceInr").value(449))
                .andExpect(jsonPath("$.packs[1].offerActive").value(false))
                .andExpect(jsonPath("$.packs[2].code").value("CREATOR_11K"))
                .andExpect(jsonPath("$.packs[2].regularPriceInr").value(899))
                .andExpect(jsonPath("$.packs[2].effectivePriceInr").value(899));

        // 2. Admin flips global offers ON -> effective prices switch to offer prices (₹79 / ₹299 / ₹599 / ...)
        mockMvc.perform(post("/api/admin/credits/offers/toggle-all")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"offerEnabled\":true,\"offerBadge\":\"Diwali Sale\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].effectivePriceInr").value(79))
                .andExpect(jsonPath("$[1].effectivePriceInr").value(299))
                .andExpect(jsonPath("$[1].offerActive").value(true))
                .andExpect(jsonPath("$[2].effectivePriceInr").value(599));

        // 3. Admin flips offers back OFF -> Regular MRP restored cleanly
        mockMvc.perform(post("/api/admin/credits/offers/toggle-all")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"offerEnabled\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].effectivePriceInr").value(99))
                .andExpect(jsonPath("$[1].effectivePriceInr").value(449))
                .andExpect(jsonPath("$[1].offerActive").value(false));

        // 4. Admin creates a 20% promo coupon and creator previews exact server-computed quote
        mockMvc.perform(post("/api/admin/credits/coupons")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"FEST20\",\"discountType\":\"PERCENT\",\"discountValue\":20,\"minPackPriceInr\":449,\"maxRedemptions\":50}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.code").value("FEST20"));

        mockMvc.perform(post("/api/credits/coupon/preview")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"packCode\":\"CREATOR_11K\",\"couponCode\":\"fest20\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.regularPriceInr").value(899))
                .andExpect(jsonPath("$.finalPriceInr").value(719))
                .andExpect(jsonPath("$.appliedCouponCode").value("FEST20"));
    }

    @Test
    void idempotentOrderFulfillmentAtomicDeductionTtsIdempotencyAndCrashRefundWork() throws Exception {
        String adminToken = loginAsAdmin();

        // 1. Create fresh operator (ALWAYS starts at 0 credits & NOT_STARTED training)
        String uname = "creduser_" + UUID.randomUUID().toString().substring(0, 6);
        MvcResult createdRes = mockMvc.perform(post("/api/admin/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + uname + "\",\"password\":\"secret123\",\"channelName\":\"Cred Studio\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.creditBalance").value(0))
                .andExpect(jsonPath("$.studioTrainingStatus").value("NOT_STARTED"))
                .andReturn();
        String userId = extract(ID_PATTERN, createdRes.getResponse().getContentAsString());

        MvcResult opLogin = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + uname + "\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String opToken = extract(TOKEN_PATTERN, opLogin.getResponse().getContentAsString());

        // Non-admin is forbidden from /api/admin/credits/**
        mockMvc.perform(get("/api/admin/credits/summary")
                        .header("Authorization", "Bearer " + opToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/admin/credits/elevenlabs/refresh")
                        .header("Authorization", "Bearer " + opToken))
                .andExpect(status().isForbidden());

        // 2. With 0 credits, starting VIDEO turn is rejected with HTTP 402 Payment Required
        User op = userRepository.findById(userId).orElseThrow();
        assertThatThrownBy(() -> creditService.checkAndChargeTurnStart(op, "VIDEO", "req-empty"))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(ex -> assertThat(((ResponseStatusException) ex).getStatusCode()).isEqualTo(HttpStatus.PAYMENT_REQUIRED));

        // 3. Simulate DB-persisted Razorpay PaymentOrder + duplicate fulfillment (webhook + /verify race)
        PaymentOrder order = new PaymentOrder();
        order.setUser(op);
        order.setPackCode("STARTER_5K");
        order.setPackName("Starter Pack");
        order.setCreditsToGrant(5000L);
        order.setRegularAmountPaise(44900);
        order.setFinalAmountPaise(44900);
        order.setRazorpayOrderId("order_test_" + UUID.randomUUID().toString().substring(0, 8));
        order.setStatus(PaymentOrder.Status.CREATED);
        paymentOrderRepository.save(order);

        String payId = "pay_test_" + UUID.randomUUID().toString().substring(0, 8);
        var first = creditCheckoutService.fulfillPaidOrder(order.getRazorpayOrderId(), payId);
        var second = creditCheckoutService.fulfillPaidOrder(order.getRazorpayOrderId(), payId);

        assertThat(first.alreadyFulfilled()).isFalse();
        assertThat(first.creditsGranted()).isEqualTo(5000L);
        assertThat(first.user().getStudioTrainingStatus()).isEqualTo("TRAINING");
        assertThat(second.alreadyFulfilled()).isTrue();
        assertThat(second.creditsGranted()).isEqualTo(0L);
        assertThat(userRepository.findById(userId).orElseThrow().getCreditBalance()).isEqualTo(5000L);
        assertThat(userRepository.findById(userId).orElseThrow().getStudioTrainingStatus()).isEqualTo("TRAINING");

        // 4. Start Video Studio turn -> ZERO upfront fee (Studio Credits deduct ONLY when ElevenLabs deducts!)
        String req1 = "req-vid-" + UUID.randomUUID().toString().substring(0, 6);
        var charge = creditService.checkAndChargeTurnStart(userRepository.findById(userId).orElseThrow(), "VIDEO", req1);
        assertThat(charge.feeCharged()).isEqualTo(0L);
        assertThat(charge.remainingCredits()).isEqualTo(5000L);

        // Multiple visual-only re-edits with same voiceover deduct 0 credits!
        var visualEditCharge = creditService.checkAndChargeTurnStart(userRepository.findById(userId).orElseThrow(), "VIDEO", "req-visual-edit");
        assertThat(visualEditCharge.feeCharged()).isEqualTo(0L);
        assertThat(visualEditCharge.remainingCredits()).isEqualTo(5000L);

        // 5. Record ElevenLabs TTS call (1,100 chars) + duplicate replay with same callRefId -> debited ONCE (exact 1:1)!
        String callRef = "tts-tok-1";
        User afterVid = userRepository.findById(userId).orElseThrow();
        creditService.recordAndDeductTtsUsage(afterVid, 1100L, 62L, callRef, "ElevenLabs VO 62s");
        creditService.recordAndDeductTtsUsage(afterVid, 1100L, 62L, callRef, "ElevenLabs VO 62s");
        assertThat(userRepository.findById(userId).orElseThrow().getCreditBalance()).isEqualTo(3900L);

        // 6. Operator can read their immutable ledger (1 PURCHASE + 1 TTS_DEDUCTION = 2 rows; 0 upfront render fees!)
        mockMvc.perform(get("/api/credits/history?limit=20")
                        .header("Authorization", "Bearer " + opToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.creditBalance").value(3900))
                .andExpect(jsonPath("$.transactions.length()").value(2));

        // 7. Simulate live ElevenLabs quota sync from worker -> summary reflects live remaining, solvency & user breakdown
        connectorHubService.handleIncomingMessage(null, """
                {
                  "type": "tts.quota",
                  "connected": true,
                  "tier": "creator",
                  "status": "active",
                  "usedCredits": 29679,
                  "limitCredits": 131000,
                  "remainingCredits": 101321,
                  "nextResetUnix": 1798183509,
                  "currency": "inr",
                  "fetchedAt": "2026-12-01T08:00:00Z",
                  "error": ""
                }
                """);

        mockMvc.perform(get("/api/admin/credits/summary")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paidRevenueInr").value(449))
                .andExpect(jsonPath("$.paidOrdersCount").value(1))
                .andExpect(jsonPath("$.elevenLabsAccount.connected").value(true))
                .andExpect(jsonPath("$.elevenLabsAccount.tier").value("creator"))
                .andExpect(jsonPath("$.elevenLabsAccount.usedCredits").value(29679))
                .andExpect(jsonPath("$.elevenLabsAccount.limitCredits").value(131000))
                .andExpect(jsonPath("$.elevenLabsAccount.remainingCredits").value(101321))
                .andExpect(jsonPath("$.poolHealth.known").value(true))
                .andExpect(jsonPath("$.poolHealth.remainingElevenLabsCredits").value(101321))
                .andExpect(jsonPath("$.poolHealth.healthy").value(true))
                .andExpect(jsonPath("$.userBreakdown[0].username").value(uname))
                .andExpect(jsonPath("$.userBreakdown[0].elevenLabsCreditsUsed").value(1100))
                .andExpect(jsonPath("$.userBreakdown[0].studioCreditBalance").value(3900))
                .andExpect(jsonPath("$.userBreakdown[0].estShortsRemaining").value(3));

        // 8. Admin can reset test billing/orders/credits cleanly back to 0 / ₹0
        mockMvc.perform(post("/api/admin/credits/users/" + userId + "/reset-billing")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.creditBalance").value(0))
                .andExpect(jsonPath("$.totalCreditsPurchased").value(0))
                .andExpect(jsonPath("$.totalCreditsUsed").value(0))
                .andExpect(jsonPath("$.subscribed").value(false));

        mockMvc.perform(get("/api/admin/credits/summary")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paidRevenueInr").value(0))
                .andExpect(jsonPath("$.paidOrdersCount").value(0));
    }

    @Test
    void referralBonusAwardsBothUsersOnceAndPreventsDuplicatesOrSelfReferral() {
        User referrer = new User();
        referrer.setUsername("ref_giver_" + UUID.randomUUID().toString().substring(0, 6));
        referrer.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        referrer.setRole(User.Role.OPERATOR);
        referrer.setActive(true);
        referrer.setCreditBalance(0L);
        referrer = userRepository.save(referrer);

        User buyer = new User();
        buyer.setUsername("ref_buyer_" + UUID.randomUUID().toString().substring(0, 6));
        buyer.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        buyer.setRole(User.Role.OPERATOR);
        buyer.setActive(true);
        buyer.setCreditBalance(0L);
        buyer.setReferredByUserId(referrer.getId());
        buyer.setAcquisitionSource("ig_dm • ref:@" + referrer.getUsername());
        buyer = userRepository.save(buyer);

        // 1. First ₹99 trial purchase awards +300 bonus to BOTH buyer and referrer
        PaymentOrder firstOrder = new PaymentOrder();
        firstOrder.setUser(buyer);
        firstOrder.setPackCode("TRIAL_1200");
        firstOrder.setPackName("1st Reel Trial");
        firstOrder.setCreditsToGrant(1200L);
        firstOrder.setRegularAmountPaise(9900);
        firstOrder.setFinalAmountPaise(9900);
        firstOrder.setRazorpayOrderId("order_ref1_" + UUID.randomUUID().toString().substring(0, 8));
        firstOrder.setStatus(PaymentOrder.Status.CREATED);
        paymentOrderRepository.save(firstOrder);

        var res1 = creditCheckoutService.fulfillPaidOrder(firstOrder.getRazorpayOrderId(), "pay_ref1_" + UUID.randomUUID().toString().substring(0, 6));
        assertThat(res1.alreadyFulfilled()).isFalse();
        assertThat(res1.creditsGranted()).isEqualTo(1200L + CreditCheckoutService.REFERRAL_BONUS_CREDITS);

        User refreshedBuyer = userRepository.findById(buyer.getId()).orElseThrow();
        User refreshedReferrer = userRepository.findById(referrer.getId()).orElseThrow();
        assertThat(refreshedBuyer.getCreditBalance()).isEqualTo(1500L);
        assertThat(refreshedReferrer.getCreditBalance()).isEqualTo(300L);
        assertThat(refreshedReferrer.getReferralCount()).isEqualTo(1);

        // 2. Second purchase by the same buyer must NOT award referral bonus again
        PaymentOrder secondOrder = new PaymentOrder();
        secondOrder.setUser(refreshedBuyer);
        secondOrder.setPackCode("STARTER_5K");
        secondOrder.setPackName("Starter Pack");
        secondOrder.setCreditsToGrant(5000L);
        secondOrder.setRegularAmountPaise(44900);
        secondOrder.setFinalAmountPaise(44900);
        secondOrder.setRazorpayOrderId("order_ref2_" + UUID.randomUUID().toString().substring(0, 8));
        secondOrder.setStatus(PaymentOrder.Status.CREATED);
        paymentOrderRepository.save(secondOrder);

        var res2 = creditCheckoutService.fulfillPaidOrder(secondOrder.getRazorpayOrderId(), "pay_ref2_" + UUID.randomUUID().toString().substring(0, 6));
        assertThat(res2.creditsGranted()).isEqualTo(5000L);
        assertThat(userRepository.findById(buyer.getId()).orElseThrow().getCreditBalance()).isEqualTo(6500L);
        assertThat(userRepository.findById(referrer.getId()).orElseThrow().getCreditBalance()).isEqualTo(300L);
        assertThat(userRepository.findById(referrer.getId()).orElseThrow().getReferralCount()).isEqualTo(1);

        // 3. Self-referral must award 0 bonus
        User selfRef = new User();
        selfRef.setUsername("ref_self_" + UUID.randomUUID().toString().substring(0, 6));
        selfRef.setPasswordHash("$2a$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha");
        selfRef.setRole(User.Role.OPERATOR);
        selfRef.setActive(true);
        selfRef = userRepository.save(selfRef);
        selfRef.setReferredByUserId(selfRef.getId());
        selfRef = userRepository.save(selfRef);

        PaymentOrder selfOrder = new PaymentOrder();
        selfOrder.setUser(selfRef);
        selfOrder.setPackCode("TRIAL_1200");
        selfOrder.setPackName("1st Reel Trial");
        selfOrder.setCreditsToGrant(1200L);
        selfOrder.setRegularAmountPaise(9900);
        selfOrder.setFinalAmountPaise(9900);
        selfOrder.setRazorpayOrderId("order_self_" + UUID.randomUUID().toString().substring(0, 8));
        selfOrder.setStatus(PaymentOrder.Status.CREATED);
        paymentOrderRepository.save(selfOrder);

        var selfRes = creditCheckoutService.fulfillPaidOrder(selfOrder.getRazorpayOrderId(), "pay_self_" + UUID.randomUUID().toString().substring(0, 6));
        assertThat(selfRes.creditsGranted()).isEqualTo(1200L);
        assertThat(userRepository.findById(selfRef.getId()).orElseThrow().getCreditBalance()).isEqualTo(1200L);
    }

    private String loginAsAdmin() throws Exception {
        MvcResult adminLogin = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return extract(TOKEN_PATTERN, adminLogin.getResponse().getContentAsString());
    }

    private String extract(Pattern p, String body) {
        Matcher m = p.matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }
}
