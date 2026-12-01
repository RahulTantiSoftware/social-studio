package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.billing.CreditCheckoutService;
import com.socialstudio.server.billing.CreditService;
import com.socialstudio.server.domain.CreditPack;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.PromoCoupon;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.CreditPackRepository;
import com.socialstudio.server.repository.PromoCouponRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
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

    private final CreditService creditService;
    private final CreditCheckoutService creditCheckoutService;
    private final CreditPackRepository creditPackRepository;
    private final PromoCouponRepository promoCouponRepository;

    public AdminCreditController(
            CreditService creditService,
            CreditCheckoutService creditCheckoutService,
            CreditPackRepository creditPackRepository,
            PromoCouponRepository promoCouponRepository
    ) {
        this.creditService = creditService;
        this.creditCheckoutService = creditCheckoutService;
        this.creditPackRepository = creditPackRepository;
        this.promoCouponRepository = promoCouponRepository;
    }

    @GetMapping("/summary")
    public Map<String, Object> summary() {
        return creditService.getPlatformSummary();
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
}
