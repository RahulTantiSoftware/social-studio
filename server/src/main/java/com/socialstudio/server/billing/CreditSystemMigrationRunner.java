package com.socialstudio.server.billing;

import com.socialstudio.server.domain.CreditPack;
import com.socialstudio.server.domain.CreditTransaction;
import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.CreditPackRepository;
import com.socialstudio.server.repository.CreditTransactionRepository;
import com.socialstudio.server.repository.StudioSettingsRepository;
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
import java.util.Map;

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
    private final StudioSettingsRepository studioSettingsRepository;
    private final CreditService creditService;
    private final long existingActiveMigrationCredits;

    public CreditSystemMigrationRunner(
            CreditPackRepository creditPackRepository,
            UserRepository userRepository,
            CreditTransactionRepository creditTransactionRepository,
            StudioSettingsRepository studioSettingsRepository,
            CreditService creditService,
            @Value("${app.credits.existing-active-migration-credits:11000}") long existingActiveMigrationCredits
    ) {
        this.creditPackRepository = creditPackRepository;
        this.userRepository = userRepository;
        this.creditTransactionRepository = creditTransactionRepository;
        this.studioSettingsRepository = studioSettingsRepository;
        this.creditService = creditService;
        this.existingActiveMigrationCredits = Math.max(0L, existingActiveMigrationCredits);
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        seedDefaultPacks();
        migrateExistingActiveCreators();
        upgradeLegacyElevenLabsDefaultsToV4();
    }

    private void seedDefaultPacks() {
        if (creditPackRepository.count() > 0) {
            // Ensure ₹99 3-Video Trial Pack exists on already-seeded production DBs too
            if (creditPackRepository.findByCodeIgnoreCase("TRIAL_1200").isEmpty()) {
                creditPackRepository.save(buildPack(
                        "TRIAL_1200", "3-Video Trial", "3 complete HD Shorts • Free visual re-edits",
                        1200L, 99, 79, "3 Shorts Trial", false, 0
                ));
                log.info("Added ₹99 3-Video Trial Pack (TRIAL_1200 • 1,200 credits)");
            }
            // Keep default taglines aligned with ~400 cr/Short (100 cr Motion base + ElevenLabs v4 TTS, 0 cr visual re-edits)
            Map<String, String> upgradedTaglines = Map.of(
                    "TRIAL_1200", "3 complete HD Shorts • Free visual re-edits",
                    "STARTER_5K", "~12 HD Shorts • Free visual re-edits",
                    "CREATOR_11K", "~27 HD Shorts (1 Month Daily!) • Free visual re-edits",
                    "PRO_24K", "~60 HD Shorts • Free visual re-edits",
                    "STUDIO_55K", "~135 HD Shorts • Free visual re-edits"
            );
            List<CreditPack> existing = creditPackRepository.findAll();
            boolean dirty = false;
            for (CreditPack p : existing) {
                String oldTag = p.getTagline() != null ? p.getTagline() : "";
                if ("TRIAL_1200".equalsIgnoreCase(p.getCode())
                        && ("1st Reel Trial".equalsIgnoreCase(p.getName()) || oldTag.startsWith("1 complete 1-min HD Reel"))) {
                    p.setName("3-Video Trial");
                    p.setTagline(upgradedTaglines.get("TRIAL_1200"));
                    if ("Try 1st Reel".equalsIgnoreCase(p.getOfferBadge())) {
                        p.setOfferBadge("3 Shorts Trial");
                    }
                    dirty = true;
                    continue;
                }
                if (oldTag.startsWith("~3 Shorts") || oldTag.startsWith("~4–5 Shorts")
                        || oldTag.startsWith("~6–7 Shorts") || oldTag.startsWith("~10 Shorts")
                        || oldTag.startsWith("~14–15 Shorts") || oldTag.startsWith("~22–23 Shorts")
                        || oldTag.startsWith("~33 Shorts") || oldTag.startsWith("~52 Shorts")) {
                    String nextTag = upgradedTaglines.get(p.getCode());
                    if (nextTag != null) {
                        p.setTagline(nextTag);
                        dirty = true;
                    }
                }
            }
            if (dirty) {
                creditPackRepository.saveAll(existing);
            }
            return;
        }

        List<CreditPack> defaults = List.of(
                buildPack("TRIAL_1200", "3-Video Trial", "3 complete HD Shorts • Free visual re-edits",
                        1200L, 99, 79, "3 Shorts Trial", false, 0),
                buildPack("STARTER_5K", "Starter Pack", "~12 HD Shorts • Free visual re-edits",
                        5000L, 449, 299, "Launch Offer • 33% OFF", false, 1),
                buildPack("CREATOR_11K", "Creator Pack", "~27 HD Shorts (1 Month Daily!) • Free visual re-edits",
                        11000L, 899, 599, "Most Popular • 33% OFF", true, 2),
                buildPack("PRO_24K", "Pro Pack", "~60 HD Shorts • Free visual re-edits",
                        24000L, 1799, 1199, "Save 33%", false, 3),
                buildPack("STUDIO_55K", "Studio Bulk", "~135 HD Shorts • Free visual re-edits",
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

    /**
     * One-time idempotent upgrade from legacy ElevenLabs v2 defaults (0.46 / 0.86)
     * to Eleven v4 (stability=0.50, similarity_boost=0.85, voiceEnergy=HIGH_ENERGY)
     * so all existing studio chats receive the new defaults while remaining user-configurable.
     */
    private void upgradeLegacyElevenLabsDefaultsToV4() {
        studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).ifPresent(s -> {
            if (s.getDefaultVoiceEnergy() != null && !s.getDefaultVoiceEnergy().isBlank()) {
                return; // Already migrated or explicitly configured post-v4 release
            }
            s.setDefaultVoiceEnergy(ElevenLabsConfigService.BUILTIN_VOICE_ENERGY);
            String currentModel = s.getDefaultModelId() != null ? s.getDefaultModelId().trim() : "";
            if (currentModel.isEmpty() || "eleven_multilingual_v2".equalsIgnoreCase(currentModel)) {
                s.setDefaultModelId(ElevenLabsConfigService.BUILTIN_MODEL_ID);
                s.setDefaultStability(ElevenLabsConfigService.BUILTIN_STABILITY);
                s.setDefaultSimilarityBoost(ElevenLabsConfigService.BUILTIN_SIMILARITY_BOOST);
            }
            s.setUpdatedAt(java.time.Instant.now());
            studioSettingsRepository.save(s);
            log.info("Upgraded Studio ElevenLabs default config to {} (stability={}, similarity={}, energy={})",
                    s.getDefaultModelId(), s.getDefaultStability(), s.getDefaultSimilarityBoost(), s.getDefaultVoiceEnergy());
        });

        // Clear any stale legacy v2 default copies saved on individual users (never touching custom voices or non-default models)
        List<User> users = userRepository.findAll();
        boolean anyUserUpdated = false;
        for (User u : users) {
            if (u.getElevenLabsVoiceEnergy() != null && !u.getElevenLabsVoiceEnergy().isBlank()) {
                continue;
            }
            boolean isExactLegacyV2Copy = "eleven_multilingual_v2".equalsIgnoreCase(
                    u.getElevenLabsModelId() != null ? u.getElevenLabsModelId().trim() : "")
                    && u.getElevenLabsStability() != null && Math.abs(u.getElevenLabsStability() - 0.46) < 0.001
                    && u.getElevenLabsSimilarityBoost() != null && Math.abs(u.getElevenLabsSimilarityBoost() - 0.86) < 0.001;
            if (isExactLegacyV2Copy) {
                u.setElevenLabsModelId(null);
                u.setElevenLabsStability(null);
                u.setElevenLabsSimilarityBoost(null);
                anyUserUpdated = true;
            }
        }
        if (anyUserUpdated) {
            userRepository.saveAll(users);
            log.info("Cleared redundant legacy v2 default copies on users so they inherit Studio Eleven v4 defaults");
        }
    }
}
