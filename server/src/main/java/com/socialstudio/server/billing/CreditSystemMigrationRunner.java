package com.socialstudio.server.billing;

import com.socialstudio.server.domain.CreditPack;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.CreditPackRepository;
import com.socialstudio.server.repository.CreditTransactionRepository;
import com.socialstudio.server.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Idempotently seeds the 4 Regular MRP Credit Packs (offers OFF by default, ready for Admin 1-click toggle)
 * and migrates existing active paid creators with starting Studio Credits so zero active chats break.
 */
@Component
@Order(20)
public class CreditSystemMigrationRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(CreditSystemMigrationRunner.class);

    private final CreditPackRepository creditPackRepository;
    private final UserRepository userRepository;
    private final CreditTransactionRepository creditTransactionRepository;
    private final CreditService creditService;
    private final long existingActiveMigrationCredits;

    public CreditSystemMigrationRunner(
            CreditPackRepository creditPackRepository,
            UserRepository userRepository,
            CreditTransactionRepository creditTransactionRepository,
            CreditService creditService,
            @Value("${app.credits.existing-active-migration-credits:11000}") long existingActiveMigrationCredits
    ) {
        this.creditPackRepository = creditPackRepository;
        this.userRepository = userRepository;
        this.creditTransactionRepository = creditTransactionRepository;
        this.creditService = creditService;
        this.existingActiveMigrationCredits = Math.max(0L, existingActiveMigrationCredits);
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        seedDefaultPacks();
        migrateExistingActiveCreators();
    }

    private void seedDefaultPacks() {
        if (creditPackRepository.count() > 0) return;

        List<CreditPack> defaults = List.of(
                buildPack("STARTER_5K", "Starter Pack", "~3 Shorts (1-min) or 1× 3-min Video",
                        5000L, 449, 299, "Launch Offer • 33% OFF", false, 1),
                buildPack("CREATOR_11K", "Creator Pack", "~6–7 Shorts or 3× 3-min Videos",
                        11000L, 899, 599, "Most Popular • 33% OFF", true, 2),
                buildPack("PRO_24K", "Pro Pack", "~14–15 Shorts or 2× 10-min Long Videos",
                        24000L, 1799, 1199, "Save 33%", false, 3),
                buildPack("STUDIO_55K", "Studio Bulk", "~33 Shorts or 5× 10-min Long Videos",
                        55000L, 3799, 2499, "Best Value • 34% OFF", false, 4)
        );
        creditPackRepository.saveAll(defaults);
        log.info("Seeded {} default Regular MRP Credit Packs (offers OFF by default)", defaults.size());
    }

    private CreditPack buildPack(
            String code,
            String name,
            String tagline,
            long credits,
            int regularPriceInr,
            int offerPriceInr,
            String offerBadge,
            boolean popular,
            int sortOrder
    ) {
        CreditPack p = new CreditPack();
        p.setCode(code);
        p.setName(name);
        p.setTagline(tagline);
        p.setCredits(credits);
        p.setBonusCredits(0L);
        p.setRegularPriceInr(regularPriceInr);
        p.setOfferPriceInr(offerPriceInr);
        p.setOfferEnabled(false); // Regular MRP active today; Admin turns offers ON later!
        p.setOfferBadge(offerBadge);
        p.setPopular(popular);
        p.setActive(true);
        p.setSortOrder(sortOrder);
        return p;
    }

    private void migrateExistingActiveCreators() {
        if (existingActiveMigrationCredits <= 0) return;
        List<User> allUsers = userRepository.findAll();
        for (User u : allUsers) {
            if (u.getRole() == User.Role.ADMIN) {
                if (!"READY".equalsIgnoreCase(u.getStudioTrainingStatus())) {
                    u.setStudioTrainingStatus("READY");
                    if (u.getStudioTrainedAt() == null) u.setStudioTrainedAt(java.time.Instant.now());
                    userRepository.save(u);
                }
                continue;
            }
            if (u.getDeletedAt() != null || !u.isActive()) continue;
            if (!"ACTIVE".equalsIgnoreCase(u.getSubscriptionStatus())) continue;
            // Existing active creators before credit system launch already have trained chats -> mark READY!
            if (!"READY".equalsIgnoreCase(u.getStudioTrainingStatus()) && !"TRAINING".equalsIgnoreCase(u.getStudioTrainingStatus())) {
                u.setStudioTrainingStatus("READY");
                if (u.getStudioTrainedAt() == null) u.setStudioTrainedAt(java.time.Instant.now());
                userRepository.save(u);
            }
            if (u.getCreditBalance() > 0 || u.getTotalCreditsPurchased() > 0) continue;
            if (creditTransactionRepository.existsByUserIdAndType(u.getId(), CreditTransaction.TxType.MIGRATION_BONUS)) {
                continue;
            }
            if (creditTransactionRepository.existsByUserIdAndType(u.getId(), CreditTransaction.TxType.PURCHASE)) {
                continue;
            }
            creditService.adjustCredits(
                    u.getId(),
                    existingActiveMigrationCredits,
                    CreditTransaction.TxType.MIGRATION_BONUS,
                    "migration-" + u.getId(),
                    "Credit System Launch — Welcome credits for existing active creator",
                    true
            );
            log.info("Migrated existing active creator @{} with {} starting Studio Credits",
                    u.getUsername(), existingActiveMigrationCredits);
        }
    }
}
