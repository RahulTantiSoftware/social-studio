package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.billing.CreditCheckoutService;
import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.billing.ElevenLabsConfigService;
import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.billing.RazorpayOrderSyncService;
import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.CreditPack;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.PaymentOrder;
import com.socialstudio.server.domain.PromoCoupon;
import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.CreditPackRepository;
import com.socialstudio.server.repository.PaymentOrderRepository;
import com.socialstudio.server.repository.PromoCouponRepository;
import com.socialstudio.server.repository.UserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Admin-only Studio Credit Management, Live Offer Switch, Pack Pricing, and Promo Coupon APIs.
 * Protected by SecurityConfig `/api/admin/**` -> hasRole("ADMIN").
 */
@RestController
@RequestMapping("/api/admin/credits")
public class AdminCreditController {

    public record AdjustCreditsRequest(
            long delta,
            String reason
    ) {}

    public record UpdatePackRequest(
            String name,
            String tagline,
            Long credits,
            Long bonusCredits,
            Integer regularPriceInr,
            Integer offerPriceInr,
            Boolean offerEnabled,
            String offerBadge,
            String offerEndsAt,
            Boolean clearOfferEndsAt,
            Boolean popular,
            Boolean active,
            Integer sortOrder
    ) {}

    public record ToggleAllOffersRequest(
            boolean offerEnabled,
            String offerBadge,
            String offerEndsAt,
            Boolean clearOfferEndsAt
    ) {}

    public record CreateCouponRequest(
            @NotBlank String code,
            @NotBlank String discountType,
            int discountValue,
            Integer minPackPriceInr,
            Integer maxRedemptions,
            String expiresAt,
            Boolean active
    ) {}

    public record UpdateCouponRequest(
            Boolean active,
            Integer discountValue,
            Integer minPackPriceInr,
            Integer maxRedemptions,
            String expiresAt,
            Boolean clearExpiresAt
    ) {}

    public record AddElevenLabsKeyRequest(
            String label,
            @NotBlank String apiKey,
            Boolean activateNow
    ) {}

    private final CreditService creditService;
    private final CreditCheckoutService creditCheckoutService;
    private final RazorpayOrderSyncService razorpayOrderSyncService;
    private final CreditPackRepository creditPackRepository;
    private final PaymentOrderRepository paymentOrderRepository;
    private final PromoCouponRepository promoCouponRepository;
    private final ConnectorHubService connectorHubService;
    private final UserRepository userRepository;
    private final ElevenLabsConfigService elevenLabsConfigService;
    private final FlowConfigService flowConfigService;

    public AdminCreditController(
            CreditService creditService,
            CreditCheckoutService creditCheckoutService,
            RazorpayOrderSyncService razorpayOrderSyncService,
            CreditPackRepository creditPackRepository,
            PaymentOrderRepository paymentOrderRepository,
            PromoCouponRepository promoCouponRepository,
            ConnectorHubService connectorHubService,
            UserRepository userRepository,
            ElevenLabsConfigService elevenLabsConfigService,
            FlowConfigService flowConfigService
    ) {
        this.creditService = creditService;
        this.creditCheckoutService = creditCheckoutService;
        this.razorpayOrderSyncService = razorpayOrderSyncService;
        this.creditPackRepository = creditPackRepository;
        this.paymentOrderRepository = paymentOrderRepository;
        this.promoCouponRepository = promoCouponRepository;
        this.connectorHubService = connectorHubService;
        this.userRepository = userRepository;
        this.elevenLabsConfigService = elevenLabsConfigService;
        this.flowConfigService = flowConfigService;
    }

    @GetMapping("/summary")
    public Map<String, Object> summary() {
        return buildEnrichedSummary(false);
    }

    /**
     * Triggers an on-demand live ElevenLabs subscription refresh from the sandboxed worker
     * (never exposes ELEVENLABS_API_KEY) and waits briefly for the fresh snapshot.
     */
    @PostMapping("/elevenlabs/refresh")
    public Map<String, Object> refreshElevenLabsQuota() {
        ConnectorHubService.ElevenLabsQuotaDto before = connectorHubService.getLatestElevenLabsQuota();
        String prevFetchedAt = before != null ? before.fetchedAt() : null;
        boolean requested = connectorHubService.requestElevenLabsQuotaRefresh();
        boolean refreshed = false;
        if (requested) {
            for (int i = 0; i < 16; i++) {
                try {
                    Thread.sleep(150L);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    break;
                }
                ConnectorHubService.ElevenLabsQuotaDto after = connectorHubService.getLatestElevenLabsQuota();
                if (after != null && after.fetchedAt() != null && !after.fetchedAt().equals(prevFetchedAt)) {
                    refreshed = true;
                    break;
                }
            }
        }
        return buildEnrichedSummary(refreshed);
    }

    @GetMapping("/elevenlabs/config")
    public Map<String, Object> getAdminElevenLabsConfig() {
        StudioSettings settings = elevenLabsConfigService.getOrCreateStudioSettings();
        return buildAdminElevenLabsPayload(settings, false);
    }

    @GetMapping("/elevenlabs/keys")
    public Map<String, Object> listElevenLabsKeys() {
        return buildApiKeysPayload(false, false);
    }

    @PostMapping("/elevenlabs/keys")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> addElevenLabsKey(@Valid @RequestBody AddElevenLabsKeyRequest req) {
        boolean activateNow = req.activateNow() == null || Boolean.TRUE.equals(req.activateNow());
        ElevenLabsConfigService.KeySwitchResult res = elevenLabsConfigService.addApiKey(
                req.label(),
                req.apiKey(),
                activateNow
        );
        boolean pushed = false;
        boolean refreshed = false;
        if (res.workerPushRequired()) {
            pushed = connectorHubService.pushElevenLabsWorkerConfig(res.plaintextApiKey(), res.clearCustomApiKey());
            refreshed = pushed && waitForFreshQuotaSync();
        }
        return buildApiKeysPayload(pushed, refreshed);
    }

    @PostMapping("/elevenlabs/keys/{id}/activate")
    public Map<String, Object> activateElevenLabsKey(@PathVariable String id) {
        ElevenLabsConfigService.KeySwitchResult res = elevenLabsConfigService.activateApiKey(id);
        boolean pushed = connectorHubService.pushElevenLabsWorkerConfig(res.plaintextApiKey(), false);
        boolean refreshed = pushed && waitForFreshQuotaSync();
        return buildApiKeysPayload(pushed, refreshed);
    }

    @PostMapping("/elevenlabs/keys/use-worker-default")
    public Map<String, Object> useWorkerDefaultElevenLabsKey() {
        elevenLabsConfigService.useWorkerDefaultApiKey();
        boolean pushed = connectorHubService.pushElevenLabsWorkerConfig(null, true);
        boolean refreshed = pushed && waitForFreshQuotaSync();
        return buildApiKeysPayload(pushed, refreshed);
    }

    @DeleteMapping("/elevenlabs/keys/{id}")
    public Map<String, Object> deleteElevenLabsKey(@PathVariable String id) {
        ElevenLabsConfigService.KeySwitchResult res = elevenLabsConfigService.deleteApiKey(id);
        boolean pushed = false;
        boolean refreshed = false;
        if (res.workerPushRequired()) {
            pushed = connectorHubService.pushElevenLabsWorkerConfig(null, true);
            refreshed = pushed && waitForFreshQuotaSync();
        }
        return buildApiKeysPayload(pushed, refreshed);
    }

    private boolean waitForFreshQuotaSync() {
        ConnectorHubService.ElevenLabsQuotaDto before = connectorHubService.getLatestElevenLabsQuota();
        String prevFetchedAt = before != null ? before.fetchedAt() : null;
        for (int i = 0; i < 16; i++) {
            try {
                Thread.sleep(150L);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                break;
            }
            ConnectorHubService.ElevenLabsQuotaDto after = connectorHubService.getLatestElevenLabsQuota();
            if (after != null && after.fetchedAt() != null && !after.fetchedAt().equals(prevFetchedAt)) {
                return true;
            }
        }
        return false;
    }

    private Map<String, Object> buildApiKeysPayload(boolean syncedToWorker, boolean quotaRefreshed) {
        List<ElevenLabsConfigService.ApiKeySummaryView> keys = elevenLabsConfigService.listApiKeys();
        ElevenLabsConfigService.ApiKeySummaryView activeKey = keys.stream()
                .filter(ElevenLabsConfigService.ApiKeySummaryView::active)
                .findFirst()
                .orElse(null);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("keys", keys);
        out.put("activeKeyId", activeKey != null ? activeKey.id() : null);
        out.put("activeKeyLabel", activeKey != null ? activeKey.label() : "Worker Default (.env)");
        out.put("activeKeyHint", activeKey != null ? activeKey.apiKeyHint() : "");
        out.put("usingWorkerDefault", activeKey == null);
        out.put("workerOnline", connectorHubService.getStatus().online());
        out.put("syncedToWorker", syncedToWorker);
        out.put("summary", buildEnrichedSummary(quotaRefreshed));
        return out;
    }

    @PatchMapping("/elevenlabs/config")
    public Map<String, Object> updateAdminElevenLabsConfig(
            @RequestBody ElevenLabsConfigService.UpdateAdminConfigInput req
    ) {
        ElevenLabsConfigService.AdminUpdateResult res = elevenLabsConfigService.updateStudioConfig(
                req != null ? req : new ElevenLabsConfigService.UpdateAdminConfigInput(null, null, null, null, null, null, null, null, null, false)
        );
        boolean pushedToWorker = false;
        if (res.apiKeyChanged()) {
            pushedToWorker = connectorHubService.pushElevenLabsWorkerConfig(
                    res.newPlaintextApiKey(),
                    res.clearedCustomApiKey()
            );
            if (pushedToWorker) {
                try {
                    Thread.sleep(600L);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                }
            }
        }
        return buildAdminElevenLabsPayload(res.settings(), pushedToWorker);
    }

    private Map<String, Object> buildAdminElevenLabsPayload(StudioSettings s, boolean syncedToWorker) {
        ElevenLabsConfigService.ElevenLabsVoiceConfig studioDefault = elevenLabsConfigService.fromStudioSettings(s);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("studioDefault", studioDefault);
        out.put("hasCustomApiKey", s.getElevenLabsApiKeyEnc() != null && !s.getElevenLabsApiKeyEnc().isBlank());
        out.put("apiKeyHint", s.getElevenLabsApiKeyHint() != null ? s.getElevenLabsApiKeyHint() : "");
        out.put("updatedAt", s.getUpdatedAt() != null ? s.getUpdatedAt().toString() : null);
        out.put("voices", connectorHubService.getCachedElevenLabsVoices());
        out.put("voicesFetchedAt", connectorHubService.getVoicesFetchedAt());
        out.put("workerOnline", connectorHubService.getStatus().online());
        out.put("syncedToWorker", syncedToWorker);
        return out;
    }

    private Map<String, Object> buildEnrichedSummary(boolean refreshed) {
        Map<String, Object> out = new LinkedHashMap<>(creditService.getPlatformSummary());
        ConnectorHubService.ConnectorStatusDto status = connectorHubService.getStatus();
        ConnectorHubService.ElevenLabsQuotaDto quota = connectorHubService.getLatestElevenLabsQuota();

        boolean workerOnline = status.online();
        boolean known = quota != null && quota.connected();
        long liveUsed = known ? quota.usedCredits() : 0L;
        long liveLimit = known ? quota.limitCredits() : 0L;
        long liveRemaining = known ? quota.remainingCredits() : 0L;
        double liveUsedPct = known ? quota.usedPercent() : 0.0;

        Map<String, Object> elevenAccount = new LinkedHashMap<>();
        elevenAccount.put("connected", known);
        elevenAccount.put("workerOnline", workerOnline);
        elevenAccount.put("tier", quota != null ? quota.tier() : "");
        elevenAccount.put("status", quota != null ? quota.status() : (workerOnline ? "syncing" : "offline"));
        elevenAccount.put("usedCredits", liveUsed);
        elevenAccount.put("limitCredits", liveLimit);
        elevenAccount.put("remainingCredits", liveRemaining);
        elevenAccount.put("usedPercent", liveUsedPct);
        elevenAccount.put("estAudioMinutesLeft", quota != null ? quota.estAudioMinutesLeft() : 0.0);
        elevenAccount.put("nextResetAt", quota != null ? quota.nextResetAt() : null);
        elevenAccount.put("currency", quota != null ? quota.currency() : "");
        elevenAccount.put("fetchedAt", quota != null ? quota.fetchedAt() : null);
        elevenAccount.put("error", quota != null && quota.error() != null && !quota.error().isBlank()
                ? quota.error()
                : (known ? "" : (workerOnline
                    ? "Waiting for worker to sync live ElevenLabs quota..."
                    : "PC worker offline — reconnect worker to fetch live ElevenLabs quota")));
        elevenAccount.put("refreshed", refreshed);
        out.put("elevenLabsAccount", elevenAccount);

        long totalCreatorLiability = ((Number) out.getOrDefault("totalCreatorBalanceLiability", 0L)).longValue();
        long trackedElevenCredits = ((Number) out.getOrDefault("totalElevenLabsCreditsUsed", 0L)).longValue();
        long unattributedUsed = known ? Math.max(0L, liveUsed - trackedElevenCredits) : 0L;
        long surplusOrDeficit = known ? (liveRemaining - totalCreatorLiability) : 0L;
        long estVideosLeftOnPool = known ? Math.max(0L, liveRemaining / 1050L) : 0L;
        boolean belowLiability = known && liveRemaining < totalCreatorLiability;
        boolean highUsage = known && liveUsedPct >= 80.0;
        boolean lowAlert = belowLiability || highUsage;
        boolean healthy = known && !lowAlert;

        String alertMessage;
        if (!known) {
            alertMessage = workerOnline
                    ? "Syncing live ElevenLabs quota from worker..."
                    : "Worker offline — live ElevenLabs pool health unavailable";
        } else if (belowLiability) {
            alertMessage = "Top up ElevenLabs soon! Remaining pool (" + String.format("%,d", liveRemaining)
                    + " cr) is below unspent creator wallets (" + String.format("%,d", totalCreatorLiability) + " cr).";
        } else if (highUsage) {
            alertMessage = "ElevenLabs quota is " + liveUsedPct + "% used (" + String.format("%,d", liveRemaining)
                    + " cr left) — plan your next refill.";
        } else {
            alertMessage = "Healthy pool: live ElevenLabs covers all creator wallets with +"
                    + String.format("%,d", surplusOrDeficit) + " cr buffer.";
        }

        Map<String, Object> poolHealth = new LinkedHashMap<>();
        poolHealth.put("known", known);
        poolHealth.put("remainingElevenLabsCredits", liveRemaining);
        poolHealth.put("limitElevenLabsCredits", liveLimit);
        poolHealth.put("usedElevenLabsCredits", liveUsed);
        poolHealth.put("trackedUserElevenLabsCredits", trackedElevenCredits);
        poolHealth.put("unattributedElevenLabsCredits", unattributedUsed);
        poolHealth.put("totalCreatorWalletLiability", totalCreatorLiability);
        poolHealth.put("surplusOrDeficit", surplusOrDeficit);
        poolHealth.put("estVideosLeftOnPool", estVideosLeftOnPool);
        poolHealth.put("healthy", healthy);
        poolHealth.put("lowAlert", lowAlert);
        poolHealth.put("alertMessage", alertMessage);
        out.put("poolHealth", poolHealth);

        List<User> activeUsers = userRepository.findAll().stream()
                .filter(u -> u.getDeletedAt() == null)
                .sorted(Comparator
                        .comparingLong(User::getElevenLabsCreditsUsed).reversed()
                        .thenComparing(Comparator.comparingLong(User::getTotalCreditsUsed).reversed())
                        .thenComparing(Comparator.comparingLong(User::getCreditBalance).reversed())
                        .thenComparing(u -> u.getUsername() != null ? u.getUsername() : "", String.CASE_INSENSITIVE_ORDER))
                .toList();

        List<Map<String, Object>> userBreakdown = activeUsers.stream().map(u -> {
            long elUsed = u.getElevenLabsCreditsUsed();
            long elSecs = u.getElevenLabsAudioSeconds();
            long bal = u.getCreditBalance();
            long purchased = u.getTotalCreditsPurchased();
            long totalUsed = u.getTotalCreditsUsed();
            double shareTracked = trackedElevenCredits > 0
                    ? Math.round((elUsed * 1000.0) / trackedElevenCredits) / 10.0
                    : 0.0;
            double shareLimit = liveLimit > 0
                    ? Math.min(100.0, Math.round((elUsed * 1000.0) / liveLimit) / 10.0)
                    : 0.0;
            double walletUsedPct = purchased > 0
                    ? Math.min(100.0, Math.round((totalUsed * 1000.0) / purchased) / 10.0)
                    : 0.0;
            long estShortsRemaining = u.isUnlimitedCredits() ? -1L : Math.max(0L, bal / 1050L);

            Map<String, Object> row = new LinkedHashMap<>();
            row.put("userId", u.getId());
            row.put("username", u.getUsername());
            row.put("channelName", u.getChannelName());
            row.put("role", u.getRole().name());
            row.put("unlimited", u.isUnlimitedCredits());
            row.put("elevenLabsCreditsUsed", elUsed);
            row.put("elevenLabsAudioSeconds", elSecs);
            row.put("shareOfTrackedPercent", shareTracked);
            row.put("shareOfElevenLabsLimitPercent", shareLimit);
            row.put("studioCreditBalance", bal);
            row.put("totalCreditsPurchased", purchased);
            row.put("totalCreditsUsed", totalUsed);
            row.put("walletUsedPercent", walletUsedPct);
            row.put("estShortsRemaining", estShortsRemaining);
            row.put("maxVideoMinutes", u.getMaxVideoMinutes());
            row.put("studioTrainingStatus", u.getStudioTrainingStatus());
            return row;
        }).toList();

        out.put("userBreakdown", userBreakdown);
        return out;
    }

    @PostMapping("/users/{userId}/adjust")
    @Transactional
    public UserDto adjustUserCredits(
            @AuthenticationPrincipal User admin,
            @PathVariable String userId,
            @Valid @RequestBody AdjustCreditsRequest req
    ) {
        if (req.delta() == 0 || Math.abs(req.delta()) > 5_000_000L) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Credit adjustment must be non-zero and within ±5,000,000");
        }
        String reason = (req.reason() != null && !req.reason().isBlank())
                ? req.reason().trim()
                : (req.delta() > 0 ? "Admin manual credit top-up" : "Admin manual credit deduction");
        String adminTag = admin != null ? (" (by @" + admin.getUsername() + ")") : "";

        User updated = creditService.adjustCredits(
                userId,
                req.delta(),
                CreditTransaction.TxType.ADMIN_ADJUSTMENT,
                "admin-" + System.currentTimeMillis(),
                reason + adminTag,
                req.delta() > 0
        );
        if (req.delta() > 0) {
            creditCheckoutService.provisionStudioIfNeeded(updated);
        }
        return UserDto.from(updated);
    }

    /**
     * Clears a creator's test payment orders, revenue contribution, credit transactions,
     * and resets their Studio Credit balance back to 0 (Admin-only).
     */
    @PostMapping("/users/{userId}/reset-billing")
    @Transactional
    public UserDto resetUserBilling(@PathVariable String userId) {
        return UserDto.from(creditService.resetUserBilling(userId));
    }

    @GetMapping("/users/{userId}/history")
    public List<Map<String, Object>> userHistory(
            @PathVariable String userId,
            @RequestParam(defaultValue = "50") int limit
    ) {
        return creditService.getRecentTransactions(userId, limit)
                .stream()
                .map(creditService::toTxDto)
                .toList();
    }

    @GetMapping("/packs")
    public List<Map<String, Object>> listAllPacks() {
        return creditPackRepository.findAllByOrderBySortOrderAsc()
                .stream()
                .map(creditService::toPackDto)
                .toList();
    }

    @PatchMapping("/packs/{id}")
    @Transactional
    public Map<String, Object> updatePack(
            @PathVariable String id,
            @RequestBody UpdatePackRequest req
    ) {
        CreditPack pack = creditPackRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Credit pack not found"));

        if (req.name() != null && !req.name().isBlank()) pack.setName(req.name().trim());
        if (req.tagline() != null) pack.setTagline(req.tagline().trim());
        if (req.credits() != null) {
            if (req.credits() < 100 || req.credits() > 10_000_000L) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "credits must be between 100 and 10,000,000");
            }
            pack.setCredits(req.credits());
        }
        if (req.bonusCredits() != null) {
            pack.setBonusCredits(Math.max(0L, req.bonusCredits()));
        }
        if (req.regularPriceInr() != null) {
            if (req.regularPriceInr() < 1 || req.regularPriceInr() > 500_000) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "regularPriceInr must be between 1 and 500,000");
            }
            pack.setRegularPriceInr(req.regularPriceInr());
        }
        if (req.offerPriceInr() != null) {
            if (req.offerPriceInr() < 1 || req.offerPriceInr() >= pack.getRegularPriceInr()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "offerPriceInr must be >= 1 and lower than regularPriceInr");
            }
            pack.setOfferPriceInr(req.offerPriceInr());
        }
        if (req.offerEnabled() != null) pack.setOfferEnabled(req.offerEnabled());
        if (req.offerBadge() != null) pack.setOfferBadge(req.offerBadge().trim());
        if (Boolean.TRUE.equals(req.clearOfferEndsAt())) {
            pack.setOfferEndsAt(null);
        } else if (req.offerEndsAt() != null && !req.offerEndsAt().isBlank()) {
            try {
                pack.setOfferEndsAt(Instant.parse(req.offerEndsAt().trim()));
            } catch (Exception e) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid offerEndsAt ISO timestamp");
            }
        }
        if (req.popular() != null) pack.setPopular(req.popular());
        if (req.active() != null) pack.setActive(req.active());
        if (req.sortOrder() != null) pack.setSortOrder(req.sortOrder());

        return creditService.toPackDto(creditPackRepository.save(pack));
    }

    /**
     * 1-click global switch to turn Promotional / Festival Offers ON or OFF across all credit packs.
     */
    @PostMapping("/offers/toggle-all")
    @Transactional
    public List<Map<String, Object>> toggleAllOffers(@RequestBody ToggleAllOffersRequest req) {
        Instant parsedEnd = null;
        if (!Boolean.TRUE.equals(req.clearOfferEndsAt()) && req.offerEndsAt() != null && !req.offerEndsAt().isBlank()) {
            try {
                parsedEnd = Instant.parse(req.offerEndsAt().trim());
            } catch (Exception e) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid offerEndsAt ISO timestamp");
            }
        }
        List<CreditPack> packs = creditPackRepository.findAllByOrderBySortOrderAsc();
        for (CreditPack p : packs) {
            p.setOfferEnabled(req.offerEnabled());
            if (req.offerBadge() != null && !req.offerBadge().isBlank()) {
                p.setOfferBadge(req.offerBadge().trim());
            }
            if (Boolean.TRUE.equals(req.clearOfferEndsAt())) {
                p.setOfferEndsAt(null);
            } else if (parsedEnd != null) {
                p.setOfferEndsAt(parsedEnd);
            }
        }
        return creditPackRepository.saveAll(packs).stream().map(creditService::toPackDto).toList();
    }

    @GetMapping("/coupons")
    public List<Map<String, Object>> listCoupons() {
        return promoCouponRepository.findAllByOrderByCreatedAtDesc().stream().map(this::toCouponDto).toList();
    }

    @PostMapping("/coupons")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Map<String, Object> createCoupon(@Valid @RequestBody CreateCouponRequest req) {
        String code = req.code().trim().toUpperCase().replaceAll("[^A-Z0-9_-]", "");
        if (code.length() < 3 || code.length() > 32) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Coupon code must be 3–32 alphanumeric characters");
        }
        if (promoCouponRepository.findByCodeIgnoreCase(code).isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Coupon code already exists");
        }
        PromoCoupon.DiscountType dtype;
        try {
            dtype = PromoCoupon.DiscountType.valueOf(req.discountType().trim().toUpperCase());
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "discountType must be PERCENT, FLAT_INR, or BONUS_CREDITS");
        }
        if (req.discountValue() <= 0 || (dtype == PromoCoupon.DiscountType.PERCENT && req.discountValue() > 90)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid discountValue");
        }

        PromoCoupon c = new PromoCoupon();
        c.setCode(code);
        c.setDiscountType(dtype);
        c.setDiscountValue(req.discountValue());
        c.setMinPackPriceInr(req.minPackPriceInr() != null ? Math.max(0, req.minPackPriceInr()) : 0);
        c.setMaxRedemptions(req.maxRedemptions() != null && req.maxRedemptions() > 0 ? req.maxRedemptions() : null);
        if (req.expiresAt() != null && !req.expiresAt().isBlank()) {
            try {
                c.setExpiresAt(Instant.parse(req.expiresAt().trim()));
            } catch (Exception e) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid expiresAt ISO timestamp");
            }
        }
        c.setActive(req.active() == null || req.active());
        return toCouponDto(promoCouponRepository.save(c));
    }

    @PatchMapping("/coupons/{id}")
    @Transactional
    public Map<String, Object> updateCoupon(@PathVariable String id, @RequestBody UpdateCouponRequest req) {
        PromoCoupon c = promoCouponRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Coupon not found"));
        if (req.active() != null) c.setActive(req.active());
        if (req.discountValue() != null && req.discountValue() > 0) c.setDiscountValue(req.discountValue());
        if (req.minPackPriceInr() != null) c.setMinPackPriceInr(Math.max(0, req.minPackPriceInr()));
        if (req.maxRedemptions() != null) c.setMaxRedemptions(req.maxRedemptions() > 0 ? req.maxRedemptions() : null);
        if (Boolean.TRUE.equals(req.clearExpiresAt())) {
            c.setExpiresAt(null);
        } else if (req.expiresAt() != null && !req.expiresAt().isBlank()) {
            try {
                c.setExpiresAt(Instant.parse(req.expiresAt().trim()));
            } catch (Exception e) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid expiresAt ISO timestamp");
            }
        }
        return toCouponDto(promoCouponRepository.save(c));
    }

    @DeleteMapping("/coupons/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void deleteCoupon(@PathVariable String id) {
        if (!promoCouponRepository.existsById(id)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Coupon not found");
        }
        promoCouponRepository.deleteById(id);
    }

    private Map<String, Object> toCouponDto(PromoCoupon c) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", c.getId());
        m.put("code", c.getCode());
        m.put("discountType", c.getDiscountType().name());
        m.put("discountValue", c.getDiscountValue());
        m.put("minPackPriceInr", c.getMinPackPriceInr());
        m.put("maxRedemptions", c.getMaxRedemptions());
        m.put("redemptionCount", c.getRedemptionCount());
        m.put("expiresAt", c.getExpiresAt() != null ? c.getExpiresAt().toString() : null);
        m.put("active", c.isActive());
        m.put("usableNow", c.isUsableNow());
        m.put("createdAt", c.getCreatedAt().toString());
        return m;
    }

    @GetMapping("/flow-pricing")
    public Map<String, Object> getFlowPricing() {
        return Map.of(
                "pricing", flowConfigService.getPricingConfig(),
                "models", flowConfigService.getModelsCatalog(),
                "imageCredits", FlowConfigService.IMAGE_CREDITS_COST
        );
    }

    @PatchMapping("/flow-pricing")
    public Map<String, Object> updateFlowPricing(@RequestBody FlowConfigService.UpdateFlowPricingInput req) {
        FlowConfigService.FlowPricingConfig updated = flowConfigService.updatePricingConfig(req);
        return Map.of(
                "pricing", updated,
                "models", flowConfigService.getModelsCatalog(),
                "imageCredits", FlowConfigService.IMAGE_CREDITS_COST
        );
    }

    @GetMapping("/orders/pending")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listPendingOrders() {
        return paymentOrderRepository.findTop20ByStatusOrderByCreatedAtDesc(PaymentOrder.Status.CREATED)
                .stream()
                .map(o -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", o.getId());
                    m.put("razorpayOrderId", o.getRazorpayOrderId());
                    m.put("userId", o.getUser().getId());
                    m.put("username", o.getUser().getUsername());
                    m.put("channelName", o.getUser().getChannelName());
                    m.put("packCode", o.getPackCode());
                    m.put("packName", o.getPackName());
                    m.put("creditsToGrant", o.getCreditsToGrant());
                    m.put("amountInr", Math.round(o.getFinalAmountPaise() / 100.0f));
                    m.put("status", o.getStatus().name());
                    m.put("createdAt", o.getCreatedAt() != null ? o.getCreatedAt().toString() : null);
                    return m;
                })
                .toList();
    }

    @PostMapping("/orders/{razorpayOrderId}/reconcile")
    public Map<String, Object> reconcilePendingOrder(@PathVariable String razorpayOrderId) {
        return razorpayOrderSyncService.reconcileOrderByRazorpayId(razorpayOrderId);
    }
}
