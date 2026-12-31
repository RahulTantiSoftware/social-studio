package com.socialstudio.server.billing;

import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.StudioSettingsRepository;
import com.socialstudio.server.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Manages Google Flow Studio model catalog, Admin-configurable per-scene credit rates,
 * per-user model/audio/generation-mode preferences, and the hard flowStudioEnabled access gate.
 *
 * Defaults:
 *  - Video Model: VEO_3_1_LITE (500 Studio credits / 6-8s scene)
 *  - Upgradeable Models: OMNI_1_1 (900 cr / scene), OMNI_1_2 (1,200 cr / scene)
 *  - Character / Start-Frame Images: 0 Studio credits (FREE)
 *  - Generation Mode: IMAGE_TO_VIDEO (high-quality FREE start-frame keyframe -> 6-8s Flow video)
 *  - Audio Mode: ELEVENLABS_VO (default) or NATIVE_LIPSYNC
 */
@Service
public class FlowConfigService {

    public static final String MODEL_VEO_3_1_LITE = "VEO_3_1_LITE";
    public static final String MODEL_OMNI_1_1 = "OMNI_1_1";
    public static final String MODEL_OMNI_1_2 = "OMNI_1_2";
    public static final String MODEL_OMNI_1_2_FLASH = "OMNI_1_2_FLASH";

    public static final String AUDIO_ELEVENLABS_VO = "ELEVENLABS_VO";
    public static final String AUDIO_NATIVE_LIPSYNC = "NATIVE_LIPSYNC";

    public static final String GEN_IMAGE_TO_VIDEO = "IMAGE_TO_VIDEO";
    public static final String GEN_TEXT_TO_VIDEO = "TEXT_TO_VIDEO";
    public static final String GEN_INGREDIENTS_TO_VIDEO = "INGREDIENTS_TO_VIDEO";

    public static final String DOWNLOAD_720P = "720P";
    public static final String DOWNLOAD_1080P = "1080P";

    public static final long IMAGE_CREDITS_COST = 0L;
    /** Safety ceiling per turn — supports 20–30 min long-form stories (170–225 clips + QA retakes) while real credit balance still gates every clip. */
    public static final long MAX_SCENES_PER_TURN = 250L;

    public record FlowModelOption(
            String id,
            String label,
            String flowUiLabel,
            long creditsPerScene,
            String badge,
            String description
    ) {}

    public record FlowPricingConfig(
            long veo31LiteCredits,
            long omni11Credits,
            long omni12Credits,
            long omni12FlashCredits,
            long imageCredits
    ) {
        public long creditsForModel(String model) {
            return switch (normalizeModel(model)) {
                case MODEL_OMNI_1_2_FLASH -> omni12FlashCredits;
                case MODEL_OMNI_1_2 -> omni12Credits;
                case MODEL_OMNI_1_1 -> omni11Credits;
                default -> veo31LiteCredits;
            };
        }
    }

    public record UpdateFlowPricingInput(
            Long veo31LiteCredits,
            Long omni11Credits,
            Long omni12Credits,
            Long omni12FlashCredits
    ) {
        public UpdateFlowPricingInput(Long veo31LiteCredits, Long omni11Credits, Long omni12Credits) {
            this(veo31LiteCredits, omni11Credits, omni12Credits, null);
        }
    }

    public record UpdateUserFlowConfigInput(
            String model,
            String audioMode,
            String generationMode,
            String downloadQuality
    ) {
        public UpdateUserFlowConfigInput(String model, String audioMode, String generationMode) {
            this(model, audioMode, generationMode, null);
        }
    }

    private final StudioSettingsRepository settingsRepository;
    private final UserRepository userRepository;

    public FlowConfigService(StudioSettingsRepository settingsRepository, UserRepository userRepository) {
        this.settingsRepository = settingsRepository;
        this.userRepository = userRepository;
    }

    public static String normalizeModel(String raw) {
        if (raw == null || raw.isBlank()) return MODEL_VEO_3_1_LITE;
        String norm = raw.trim().toUpperCase(Locale.ROOT).replace('-', '_').replace('.', '_').replace(' ', '_');
        if (norm.contains("FLASH") && (norm.contains("OMNI_1_2") || norm.contains("OMNI12") || norm.contains("OMNI_12") || norm.contains("OMINI"))) {
            return MODEL_OMNI_1_2_FLASH;
        }
        if (norm.contains("OMNI_1_2") || norm.contains("OMNI12") || norm.equals("OMNI1_2")) return MODEL_OMNI_1_2;
        if (norm.contains("OMNI_1_1") || norm.contains("OMNI11") || norm.equals("OMNI1_1")) return MODEL_OMNI_1_1;
        if (norm.contains("VEO") || norm.contains("LITE")) return MODEL_VEO_3_1_LITE;
        throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "Invalid Flow model. Allowed values: VEO_3_1_LITE, OMNI_1_2_FLASH, OMNI_1_1, OMNI_1_2"
        );
    }

    public static String normalizeAudioMode(String raw) {
        if (raw == null || raw.isBlank()) return AUDIO_ELEVENLABS_VO;
        return "NATIVE_LIPSYNC".equalsIgnoreCase(raw.trim()) ? AUDIO_NATIVE_LIPSYNC : AUDIO_ELEVENLABS_VO;
    }

    public static String normalizeGenerationMode(String raw) {
        if (raw == null || raw.isBlank()) return GEN_IMAGE_TO_VIDEO;
        String norm = raw.trim().toUpperCase(Locale.ROOT).replace('-', '_').replace(' ', '_');
        if (norm.contains("INGREDIENTS")) return GEN_INGREDIENTS_TO_VIDEO;
        if (norm.contains("TEXT")) return GEN_TEXT_TO_VIDEO;
        return GEN_IMAGE_TO_VIDEO;
    }

    public static String normalizeDownloadQuality(String raw) {
        if (raw == null || raw.isBlank()) return DOWNLOAD_720P;
        String norm = raw.trim().toUpperCase(Locale.ROOT).replace('-', '_').replace(' ', '_');
        if (norm.contains("1080") || norm.equals("HD") || norm.equals("FULL_HD")) {
            return DOWNLOAD_1080P;
        }
        return DOWNLOAD_720P;
    }

    public static String labelForModel(String model) {
        return switch (normalizeModel(model)) {
            case MODEL_OMNI_1_2_FLASH -> "Omni 1.2 Flash";
            case MODEL_OMNI_1_2 -> "Omni 1.2";
            case MODEL_OMNI_1_1 -> "Omni 1.1";
            default -> "Veo 3.1-Lite";
        };
    }

    public static String uiLabelForModel(String model) {
        return switch (normalizeModel(model)) {
            case MODEL_OMNI_1_2_FLASH -> "Omni 1.2 Flash";
            case MODEL_OMNI_1_2 -> "Omni 1.2";
            case MODEL_OMNI_1_1 -> "Omni 1.1";
            default -> "Veo 3.1 - Lite";
        };
    }

    public void assertFlowEnabled(User user) {
        if (user == null || !user.isFlowStudioEnabled()) {
            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Google Flow Studio is locked for your account. Ask Admin to enable Google Flow Studio access."
            );
        }
    }

    public FlowPricingConfig getPricingConfig() {
        StudioSettings s = settingsRepository.findById(StudioSettings.SINGLETON_ID)
                .orElseGet(StudioSettings::new);
        return new FlowPricingConfig(
                s.getFlowVeo31LiteCredits(),
                s.getFlowOmni11Credits(),
                s.getFlowOmni12Credits(),
                s.getFlowOmni12FlashCredits(),
                IMAGE_CREDITS_COST
        );
    }

    @Transactional
    public FlowPricingConfig updatePricingConfig(UpdateFlowPricingInput req) {
        StudioSettings s = settingsRepository.findById(StudioSettings.SINGLETON_ID)
                .orElseGet(() -> {
                    StudioSettings created = new StudioSettings();
                    created.setId(StudioSettings.SINGLETON_ID);
                    return created;
                });
        if (req != null) {
            if (req.veo31LiteCredits() != null) {
                validateRate("veo31LiteCredits", req.veo31LiteCredits());
                s.setFlowVeo31LiteCredits(req.veo31LiteCredits());
            }
            if (req.omni11Credits() != null) {
                validateRate("omni11Credits", req.omni11Credits());
                s.setFlowOmni11Credits(req.omni11Credits());
            }
            if (req.omni12Credits() != null) {
                validateRate("omni12Credits", req.omni12Credits());
                s.setFlowOmni12Credits(req.omni12Credits());
            }
            if (req.omni12FlashCredits() != null) {
                validateRate("omni12FlashCredits", req.omni12FlashCredits());
                s.setFlowOmni12FlashCredits(req.omni12FlashCredits());
            }
        }
        s.setUpdatedAt(Instant.now());
        settingsRepository.save(s);
        return getPricingConfig();
    }

    public List<FlowModelOption> getModelsCatalog() {
        FlowPricingConfig p = getPricingConfig();
        return List.of(
                new FlowModelOption(
                        MODEL_VEO_3_1_LITE,
                        "Veo 3.1-Lite",
                        "Veo 3.1 - Lite",
                        p.veo31LiteCredits(),
                        "Default • Best Value",
                        "Fast 6-8s Image-to-Video with crisp motion & lowest credit cost"
                ),
                new FlowModelOption(
                        MODEL_OMNI_1_2_FLASH,
                        "Omni 1.2 Flash",
                        "Omni 1.2 Flash",
                        p.omni12FlashCredits(),
                        "Fast Flash • T2V & B-Roll",
                        "High-speed 6-8s Omni 1.2 Flash for Text-to-Video & Motion hybrid B-roll"
                ),
                new FlowModelOption(
                        MODEL_OMNI_1_1,
                        "Omni 1.1",
                        "Omni 1.1",
                        p.omni11Credits(),
                        "High Consistency",
                        "Stronger character & wardrobe lock across multi-angle 6-8s cuts"
                ),
                new FlowModelOption(
                        MODEL_OMNI_1_2,
                        "Omni 1.2",
                        "Omni 1.2",
                        p.omni12Credits(),
                        "Flagship Cinematic",
                        "Highest Omni character, dress & full-body motion realism"
                )
        );
    }

    @Transactional
    public User updateUserFlowConfig(String userId, UpdateUserFlowConfigInput req) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        assertFlowEnabled(user);
        if (req != null) {
            if (req.model() != null && !req.model().isBlank()) {
                user.setFlowModel(normalizeModel(req.model()));
            }
            if (req.audioMode() != null && !req.audioMode().isBlank()) {
                user.setFlowAudioMode(normalizeAudioMode(req.audioMode()));
            }
            if (req.generationMode() != null && !req.generationMode().isBlank()) {
                user.setFlowGenerationMode(normalizeGenerationMode(req.generationMode()));
            }
            if (req.downloadQuality() != null && !req.downloadQuality().isBlank()) {
                user.setFlowDownloadQuality(normalizeDownloadQuality(req.downloadQuality()));
            }
        }
        return userRepository.save(user);
    }

    public Map<String, Object> buildUserFlowPayload(User user) {
        FlowPricingConfig pricing = getPricingConfig();
        String model = normalizeModel(user != null ? user.getFlowModel() : MODEL_VEO_3_1_LITE);
        String audioMode = normalizeAudioMode(user != null ? user.getFlowAudioMode() : AUDIO_ELEVENLABS_VO);
        String generationMode = normalizeGenerationMode(user != null ? user.getFlowGenerationMode() : GEN_IMAGE_TO_VIDEO);
        String downloadQuality = normalizeDownloadQuality(user != null ? user.getFlowDownloadQuality() : DOWNLOAD_720P);
        boolean enabled = user != null && user.isFlowStudioEnabled();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("enabled", enabled);
        out.put("model", model);
        out.put("modelLabel", labelForModel(model));
        out.put("audioMode", audioMode);
        out.put("generationMode", generationMode);
        out.put("downloadQuality", downloadQuality);
        out.put("creditsPerScene", pricing.creditsForModel(model));
        out.put("imageCredits", IMAGE_CREDITS_COST);
        out.put("flowScenesGenerated", user != null ? user.getFlowScenesGenerated() : 0L);
        out.put("flowCreditsUsed", user != null ? user.getFlowCreditsUsed() : 0L);
        out.put("pricing", pricing);
        out.put("models", getModelsCatalog());
        return out;
    }

    public Map<String, Object> buildWorkerFlowConfig(User user, long remainingCredits, boolean unlimited) {
        boolean enabled = user != null && user.isFlowStudioEnabled();
        FlowPricingConfig pricing = getPricingConfig();
        String model = normalizeModel(user != null ? user.getFlowModel() : MODEL_VEO_3_1_LITE);
        long creditsPerScene = pricing.creditsForModel(model);
        int maxScenes;
        if (!enabled) {
            maxScenes = 0;
        } else if (unlimited) {
            maxScenes = (int) MAX_SCENES_PER_TURN;
        } else {
            maxScenes = (int) Math.min(MAX_SCENES_PER_TURN, Math.max(0L, remainingCredits / Math.max(1L, creditsPerScene)));
        }

        Map<String, Object> cfg = new LinkedHashMap<>();
        cfg.put("enabled", enabled);
        cfg.put("model", model);
        cfg.put("modelLabel", labelForModel(model));
        cfg.put("flowUiLabel", uiLabelForModel(model));
        cfg.put("audioMode", normalizeAudioMode(user != null ? user.getFlowAudioMode() : AUDIO_ELEVENLABS_VO));
        cfg.put("generationMode", normalizeGenerationMode(user != null ? user.getFlowGenerationMode() : GEN_IMAGE_TO_VIDEO));
        cfg.put("downloadQuality", normalizeDownloadQuality(user != null ? user.getFlowDownloadQuality() : DOWNLOAD_720P));
        cfg.put("creditsPerScene", creditsPerScene);
        cfg.put("imageCredits", IMAGE_CREDITS_COST);
        cfg.put("remainingCredits", remainingCredits);
        cfg.put("unlimited", unlimited);
        cfg.put("maxScenes", maxScenes);
        return cfg;
    }

    /**
     * Builds the hybrid Motion Studio Google Flow worker config when a creator has
     * motionFlowEnabled = true (e.g. 1-5 Omni 1.2 Flash Text-to-Video clips embedded inside Motion videos).
     * If credits are temporarily below 1 clip cost, falls back cleanly to imageOnly=true so pure Motion TTS never breaks.
     */
    public Map<String, Object> buildWorkerMotionFlowConfig(User user, long remainingCredits, boolean unlimited) {
        if (user == null || !user.isMotionFlowEnabled()) {
            return null;
        }
        FlowPricingConfig pricing = getPricingConfig();
        String model = normalizeModel(user.getMotionFlowModel());
        String generationMode = normalizeGenerationMode(user.getMotionFlowGenerationMode());
        long creditsPerScene = pricing.creditsForModel(model);
        int maxClips = Math.max(1, Math.min(10, user.getMotionFlowMaxClips()));
        int affordableClips = unlimited
                ? maxClips
                : (int) Math.min(maxClips, Math.max(0L, remainingCredits / Math.max(1L, creditsPerScene)));
        boolean imageOnlyFallback = !unlimited && affordableClips <= 0;

        Map<String, Object> cfg = new LinkedHashMap<>();
        cfg.put("enabled", true);
        cfg.put("hybridMotion", true);
        cfg.put("imageOnly", imageOnlyFallback);
        cfg.put("model", imageOnlyFallback ? "NANO_BANANA_3_IMAGE_ONLY" : model);
        cfg.put("modelLabel", imageOnlyFallback ? "Nano Banana 3 (Free Image Mode)" : labelForModel(model));
        cfg.put("flowUiLabel", uiLabelForModel(model));
        cfg.put("audioMode", AUDIO_ELEVENLABS_VO);
        cfg.put("generationMode", generationMode);
        cfg.put("downloadQuality", normalizeDownloadQuality(user.getFlowDownloadQuality()));
        cfg.put("creditsPerScene", imageOnlyFallback ? 0L : creditsPerScene);
        cfg.put("imageCredits", IMAGE_CREDITS_COST);
        cfg.put("remainingCredits", remainingCredits);
        cfg.put("unlimited", unlimited);
        cfg.put("minClips", 1);
        cfg.put("maxClips", maxClips);
        cfg.put("maxScenes", imageOnlyFallback ? 0 : affordableClips);
        return cfg;
    }

    private void validateRate(String field, long rate) {
        if (rate < 50L || rate > 50_000L) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, field + " must be between 50 and 50,000 Studio credits per scene");
        }
    }
}
