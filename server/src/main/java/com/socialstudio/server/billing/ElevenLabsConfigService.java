package com.socialstudio.server.billing;

import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.StudioSettingsRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.TokenCryptoService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Manages Studio-default and per-creator ElevenLabs voice & synthesis settings,
 * plus AES-256-GCM encrypted storage for optional Admin ElevenLabs API key overrides.
 */
@Service
public class ElevenLabsConfigService {

    public static final String BUILTIN_VOICE_ID = "FZkK3TvQ0pjyDmT8fzIW";
    public static final String BUILTIN_MODEL_ID = "eleven_multilingual_v2";
    public static final double BUILTIN_STABILITY = 0.46;
    public static final double BUILTIN_SIMILARITY_BOOST = 0.86;
    public static final double BUILTIN_STYLE = 0.30;
    public static final boolean BUILTIN_SPEAKER_BOOST = true;
    public static final String BUILTIN_OUTPUT_FORMAT = "mp3_44100_192";

    private static final Pattern VOICE_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_-]{8,64}$");
    private static final Pattern MODEL_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_.-]{4,64}$");
    private static final Set<String> ALLOWED_OUTPUT_FORMATS = Set.of(
            "mp3_44100_192",
            "mp3_44100_128",
            "mp3_44100_96",
            "mp3_22050_32"
    );

    public record ElevenLabsVoiceConfig(
            String voiceId,
            String modelId,
            double stability,
            double similarityBoost,
            double style,
            boolean useSpeakerBoost,
            String outputFormat
    ) {
        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("voiceId", voiceId);
            m.put("modelId", modelId);
            m.put("stability", stability);
            m.put("similarityBoost", similarityBoost);
            m.put("style", style);
            m.put("useSpeakerBoost", useSpeakerBoost);
            m.put("outputFormat", outputFormat);
            return m;
        }
    }

    public record UserOverrideView(
            String voiceId,
            String modelId,
            Double stability,
            Double similarityBoost,
            Double style,
            Boolean useSpeakerBoost,
            String outputFormat
    ) {
        public boolean hasAnyOverride() {
            return voiceId != null
                    || modelId != null
                    || stability != null
                    || similarityBoost != null
                    || style != null
                    || useSpeakerBoost != null
                    || outputFormat != null;
        }
    }

    public record UpdateVoiceConfigInput(
            String voiceId,
            String modelId,
            Double stability,
            Double similarityBoost,
            Double style,
            Boolean useSpeakerBoost,
            String outputFormat,
            Boolean resetToDefault
    ) {}

    public record UpdateAdminConfigInput(
            String voiceId,
            String modelId,
            Double stability,
            Double similarityBoost,
            Double style,
            Boolean useSpeakerBoost,
            String outputFormat,
            String apiKey,
            Boolean clearCustomApiKey
    ) {}

    public record AdminUpdateResult(
            StudioSettings settings,
            boolean apiKeyChanged,
            String newPlaintextApiKey,
            boolean clearedCustomApiKey
    ) {}

    private final StudioSettingsRepository studioSettingsRepository;
    private final UserRepository userRepository;
    private final TokenCryptoService tokenCryptoService;

    public ElevenLabsConfigService(
            StudioSettingsRepository studioSettingsRepository,
            UserRepository userRepository,
            TokenCryptoService tokenCryptoService
    ) {
        this.studioSettingsRepository = studioSettingsRepository;
        this.userRepository = userRepository;
        this.tokenCryptoService = tokenCryptoService;
    }

    @Transactional
    public StudioSettings getOrCreateStudioSettings() {
        return studioSettingsRepository.findById(StudioSettings.SINGLETON_ID)
                .orElseGet(() -> {
                    StudioSettings s = new StudioSettings();
                    s.setId(StudioSettings.SINGLETON_ID);
                    s.setDefaultVoiceId(BUILTIN_VOICE_ID);
                    s.setDefaultModelId(BUILTIN_MODEL_ID);
                    s.setDefaultStability(BUILTIN_STABILITY);
                    s.setDefaultSimilarityBoost(BUILTIN_SIMILARITY_BOOST);
                    s.setDefaultStyle(BUILTIN_STYLE);
                    s.setDefaultUseSpeakerBoost(BUILTIN_SPEAKER_BOOST);
                    s.setDefaultOutputFormat(BUILTIN_OUTPUT_FORMAT);
                    s.setUpdatedAt(Instant.now());
                    return studioSettingsRepository.save(s);
                });
    }

    @Transactional(readOnly = true)
    public ElevenLabsVoiceConfig getStudioDefaultConfig() {
        StudioSettings s = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElse(null);
        return fromStudioSettings(s);
    }

    public ElevenLabsVoiceConfig fromStudioSettings(StudioSettings s) {
        if (s == null) {
            return new ElevenLabsVoiceConfig(
                    BUILTIN_VOICE_ID,
                    BUILTIN_MODEL_ID,
                    BUILTIN_STABILITY,
                    BUILTIN_SIMILARITY_BOOST,
                    BUILTIN_STYLE,
                    BUILTIN_SPEAKER_BOOST,
                    BUILTIN_OUTPUT_FORMAT
            );
        }
        return new ElevenLabsVoiceConfig(
                safeOrDefault(s.getDefaultVoiceId(), BUILTIN_VOICE_ID),
                safeOrDefault(s.getDefaultModelId(), BUILTIN_MODEL_ID),
                s.getDefaultStability() != null ? clampUnit(s.getDefaultStability()) : BUILTIN_STABILITY,
                s.getDefaultSimilarityBoost() != null ? clampUnit(s.getDefaultSimilarityBoost()) : BUILTIN_SIMILARITY_BOOST,
                s.getDefaultStyle() != null ? clampUnit(s.getDefaultStyle()) : BUILTIN_STYLE,
                s.getDefaultUseSpeakerBoost() != null ? s.getDefaultUseSpeakerBoost() : BUILTIN_SPEAKER_BOOST,
                safeOrDefault(s.getDefaultOutputFormat(), BUILTIN_OUTPUT_FORMAT)
        );
    }

    @Transactional(readOnly = true)
    public ElevenLabsVoiceConfig resolveForUser(User user) {
        ElevenLabsVoiceConfig base = getStudioDefaultConfig();
        if (user == null) return base;
        return new ElevenLabsVoiceConfig(
                safeOrDefault(user.getElevenLabsVoiceId(), base.voiceId()),
                safeOrDefault(user.getElevenLabsModelId(), base.modelId()),
                user.getElevenLabsStability() != null ? clampUnit(user.getElevenLabsStability()) : base.stability(),
                user.getElevenLabsSimilarityBoost() != null ? clampUnit(user.getElevenLabsSimilarityBoost()) : base.similarityBoost(),
                user.getElevenLabsStyle() != null ? clampUnit(user.getElevenLabsStyle()) : base.style(),
                user.getElevenLabsUseSpeakerBoost() != null ? user.getElevenLabsUseSpeakerBoost() : base.useSpeakerBoost(),
                safeOrDefault(user.getElevenLabsOutputFormat(), base.outputFormat())
        );
    }

    public UserOverrideView getUserOverrideView(User user) {
        if (user == null) {
            return new UserOverrideView(null, null, null, null, null, null, null);
        }
        return new UserOverrideView(
                blankToNull(user.getElevenLabsVoiceId()),
                blankToNull(user.getElevenLabsModelId()),
                user.getElevenLabsStability(),
                user.getElevenLabsSimilarityBoost(),
                user.getElevenLabsStyle(),
                user.getElevenLabsUseSpeakerBoost(),
                blankToNull(user.getElevenLabsOutputFormat())
        );
    }

    @Transactional
    public User updateUserConfig(String userId, UpdateVoiceConfigInput input) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (Boolean.TRUE.equals(input.resetToDefault())) {
            user.setElevenLabsVoiceId(null);
            user.setElevenLabsModelId(null);
            user.setElevenLabsStability(null);
            user.setElevenLabsSimilarityBoost(null);
            user.setElevenLabsStyle(null);
            user.setElevenLabsUseSpeakerBoost(null);
            user.setElevenLabsOutputFormat(null);
            return userRepository.save(user);
        }

        if (input.voiceId() != null) {
            String trimmed = input.voiceId().trim();
            user.setElevenLabsVoiceId(trimmed.isEmpty() ? null : validateVoiceId(trimmed));
        }
        if (input.modelId() != null) {
            String trimmed = input.modelId().trim();
            user.setElevenLabsModelId(trimmed.isEmpty() ? null : validateModelId(trimmed));
        }
        if (input.stability() != null) {
            user.setElevenLabsStability(validateUnitRange(input.stability(), "stability"));
        }
        if (input.similarityBoost() != null) {
            user.setElevenLabsSimilarityBoost(validateUnitRange(input.similarityBoost(), "similarityBoost"));
        }
        if (input.style() != null) {
            user.setElevenLabsStyle(validateUnitRange(input.style(), "style"));
        }
        if (input.useSpeakerBoost() != null) {
            user.setElevenLabsUseSpeakerBoost(input.useSpeakerBoost());
        }
        if (input.outputFormat() != null) {
            String trimmed = input.outputFormat().trim();
            user.setElevenLabsOutputFormat(trimmed.isEmpty() ? null : validateOutputFormat(trimmed));
        }

        return userRepository.save(user);
    }

    @Transactional
    public AdminUpdateResult updateStudioConfig(UpdateAdminConfigInput input) {
        StudioSettings s = getOrCreateStudioSettings();
        if (input.voiceId() != null && !input.voiceId().isBlank()) {
            s.setDefaultVoiceId(validateVoiceId(input.voiceId().trim()));
        }
        if (input.modelId() != null && !input.modelId().isBlank()) {
            s.setDefaultModelId(validateModelId(input.modelId().trim()));
        }
        if (input.stability() != null) {
            s.setDefaultStability(validateUnitRange(input.stability(), "stability"));
        }
        if (input.similarityBoost() != null) {
            s.setDefaultSimilarityBoost(validateUnitRange(input.similarityBoost(), "similarityBoost"));
        }
        if (input.style() != null) {
            s.setDefaultStyle(validateUnitRange(input.style(), "style"));
        }
        if (input.useSpeakerBoost() != null) {
            s.setDefaultUseSpeakerBoost(input.useSpeakerBoost());
        }
        if (input.outputFormat() != null && !input.outputFormat().isBlank()) {
            s.setDefaultOutputFormat(validateOutputFormat(input.outputFormat().trim()));
        }

        boolean apiKeyChanged = false;
        String newPlaintextKey = null;
        boolean cleared = false;

        if (Boolean.TRUE.equals(input.clearCustomApiKey())) {
            s.setElevenLabsApiKeyEnc(null);
            s.setElevenLabsApiKeyHint(null);
            apiKeyChanged = true;
            cleared = true;
        } else if (input.apiKey() != null && !input.apiKey().isBlank()) {
            String cleaned = validateApiKey(input.apiKey().trim());
            s.setElevenLabsApiKeyEnc(tokenCryptoService.encrypt(cleaned));
            s.setElevenLabsApiKeyHint(buildApiKeyHint(cleaned));
            apiKeyChanged = true;
            newPlaintextKey = cleaned;
        }

        s.setUpdatedAt(Instant.now());
        StudioSettings saved = studioSettingsRepository.save(s);
        return new AdminUpdateResult(saved, apiKeyChanged, newPlaintextKey, cleared);
    }

    @Transactional(readOnly = true)
    public String getDecryptedCustomApiKeyOrNull() {
        return studioSettingsRepository.findById(StudioSettings.SINGLETON_ID)
                .map(StudioSettings::getElevenLabsApiKeyEnc)
                .filter(enc -> enc != null && !enc.isBlank())
                .map(enc -> {
                    try {
                        return tokenCryptoService.decrypt(enc);
                    } catch (Exception e) {
                        return null;
                    }
                })
                .filter(k -> k != null && !k.isBlank())
                .orElse(null);
    }

    public String validateVoiceId(String voiceId) {
        if (!VOICE_ID_PATTERN.matcher(voiceId).matches()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid ElevenLabs Voice ID. Copy the 8-64 character alphanumeric Voice ID from ElevenLabs (letters, numbers, _ or - only)."
            );
        }
        return voiceId;
    }

    public String validateModelId(String modelId) {
        if (!MODEL_ID_PATTERN.matcher(modelId).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid ElevenLabs model ID.");
        }
        return modelId;
    }

    public String validateOutputFormat(String outputFormat) {
        if (!ALLOWED_OUTPUT_FORMATS.contains(outputFormat)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Unsupported output format. Allowed: " + String.join(", ", ALLOWED_OUTPUT_FORMATS)
            );
        }
        return outputFormat;
    }

    public double validateUnitRange(Double val, String fieldName) {
        if (val == null || Double.isNaN(val) || Double.isInfinite(val) || val < 0.0 || val > 1.0) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    fieldName + " must be between 0.0 and 1.0"
            );
        }
        return Math.round(val * 100.0) / 100.0;
    }

    private String validateApiKey(String key) {
        if (key.length() < 16 || key.length() > 200 || key.chars().anyMatch(Character::isWhitespace)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid ElevenLabs API key format (must be 16-200 characters with no spaces)."
            );
        }
        return key;
    }

    public static String buildApiKeyHint(String key) {
        if (key == null || key.length() < 8) return "••••";
        String prefix = key.startsWith("sk_") ? "sk_" : key.substring(0, 3);
        String suffix = key.substring(key.length() - 4);
        return prefix + "••••" + suffix;
    }

    private static double clampUnit(double v) {
        return Math.round(Math.max(0.0, Math.min(1.0, v)) * 100.0) / 100.0;
    }

    private static String safeOrDefault(String val, String fallback) {
        return (val != null && !val.isBlank()) ? val.trim() : fallback;
    }

    private static String blankToNull(String val) {
        return (val != null && !val.isBlank()) ? val.trim() : null;
    }
}
