package com.socialstudio.server.billing;

import com.socialstudio.server.domain.ElevenLabsApiKey;
import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.ElevenLabsApiKeyRepository;
import com.socialstudio.server.repository.StudioSettingsRepository;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.TokenCryptoService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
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
    public static final String BUILTIN_MODEL_ID = "eleven_v4";
    public static final double BUILTIN_STABILITY = 0.50;
    public static final double BUILTIN_SIMILARITY_BOOST = 0.85;
    public static final double BUILTIN_STYLE = 0.30;
    public static final boolean BUILTIN_SPEAKER_BOOST = true;
    public static final String BUILTIN_OUTPUT_FORMAT = "mp3_44100_192";
    public static final String BUILTIN_VOICE_ENERGY = "HIGH_ENERGY";

    private static final Pattern VOICE_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_-]{8,64}$");
    private static final Pattern MODEL_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_.-]{4,64}$");
    private static final Set<String> ALLOWED_OUTPUT_FORMATS = Set.of(
            "mp3_44100_192",
            "mp3_44100_128",
            "mp3_44100_96",
            "mp3_22050_32"
    );
    private static final Set<String> ALLOWED_VOICE_ENERGIES = Set.of(
            "HIGH_ENERGY",
            "BALANCED",
            "CALM",
            "CUSTOM"
    );

    public record ElevenLabsVoiceConfig(
            String voiceId,
            String modelId,
            double stability,
            double similarityBoost,
            double style,
            boolean useSpeakerBoost,
            String outputFormat,
            String voiceEnergy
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
            m.put("voiceEnergy", voiceEnergy);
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
            String outputFormat,
            String voiceEnergy
    ) {
        public boolean hasAnyOverride() {
            return voiceId != null
                    || modelId != null
                    || stability != null
                    || similarityBoost != null
                    || style != null
                    || useSpeakerBoost != null
                    || outputFormat != null
                    || voiceEnergy != null;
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
            String voiceEnergy,
            Boolean resetToDefault,
            String scope,
            Boolean applyToBoth
    ) {
        public UpdateVoiceConfigInput(
                String voiceId,
                String modelId,
                Double stability,
                Double similarityBoost,
                Double style,
                Boolean useSpeakerBoost,
                String outputFormat,
                String voiceEnergy,
                Boolean resetToDefault
        ) {
            this(voiceId, modelId, stability, similarityBoost, style, useSpeakerBoost, outputFormat, voiceEnergy, resetToDefault, "MOTION", false);
        }
    }

    public record UpdateAdminConfigInput(
            String voiceId,
            String modelId,
            Double stability,
            Double similarityBoost,
            Double style,
            Boolean useSpeakerBoost,
            String outputFormat,
            String voiceEnergy,
            String apiKey,
            Boolean clearCustomApiKey
    ) {}

    public record AdminUpdateResult(
            StudioSettings settings,
            boolean apiKeyChanged,
            String newPlaintextApiKey,
            boolean clearedCustomApiKey
    ) {}

    public record ApiKeySummaryView(
            String id,
            String label,
            String apiKeyHint,
            boolean active,
            String createdAt,
            String lastActivatedAt
    ) {}

    public record KeySwitchResult(
            ElevenLabsApiKey key,
            boolean workerPushRequired,
            String plaintextApiKey,
            boolean clearCustomApiKey
    ) {}

    private final StudioSettingsRepository studioSettingsRepository;
    private final ElevenLabsApiKeyRepository elevenLabsApiKeyRepository;
    private final UserRepository userRepository;
    private final TokenCryptoService tokenCryptoService;

    public ElevenLabsConfigService(
            StudioSettingsRepository studioSettingsRepository,
            ElevenLabsApiKeyRepository elevenLabsApiKeyRepository,
            UserRepository userRepository,
            TokenCryptoService tokenCryptoService
    ) {
        this.studioSettingsRepository = studioSettingsRepository;
        this.elevenLabsApiKeyRepository = elevenLabsApiKeyRepository;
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
                    s.setDefaultVoiceEnergy(BUILTIN_VOICE_ENERGY);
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
                    BUILTIN_OUTPUT_FORMAT,
                    BUILTIN_VOICE_ENERGY
            );
        }
        return new ElevenLabsVoiceConfig(
                safeOrDefault(s.getDefaultVoiceId(), BUILTIN_VOICE_ID),
                safeOrDefault(s.getDefaultModelId(), BUILTIN_MODEL_ID),
                s.getDefaultStability() != null ? clampUnit(s.getDefaultStability()) : BUILTIN_STABILITY,
                s.getDefaultSimilarityBoost() != null ? clampUnit(s.getDefaultSimilarityBoost()) : BUILTIN_SIMILARITY_BOOST,
                s.getDefaultStyle() != null ? clampUnit(s.getDefaultStyle()) : BUILTIN_STYLE,
                s.getDefaultUseSpeakerBoost() != null ? s.getDefaultUseSpeakerBoost() : BUILTIN_SPEAKER_BOOST,
                safeOrDefault(s.getDefaultOutputFormat(), BUILTIN_OUTPUT_FORMAT),
                safeOrDefault(s.getDefaultVoiceEnergy(), BUILTIN_VOICE_ENERGY)
        );
    }

    @Transactional(readOnly = true)
    public ElevenLabsVoiceConfig resolveForUser(User user) {
        return resolveForUser(user, false);
    }

    @Transactional(readOnly = true)
    public ElevenLabsVoiceConfig resolveForUser(User user, boolean flowScope) {
        ElevenLabsVoiceConfig base = getStudioDefaultConfig();
        if (user == null) return base;
        ElevenLabsVoiceConfig motionCfg = new ElevenLabsVoiceConfig(
                safeOrDefault(user.getElevenLabsVoiceId(), base.voiceId()),
                safeOrDefault(user.getElevenLabsModelId(), base.modelId()),
                user.getElevenLabsStability() != null ? clampUnit(user.getElevenLabsStability()) : base.stability(),
                user.getElevenLabsSimilarityBoost() != null ? clampUnit(user.getElevenLabsSimilarityBoost()) : base.similarityBoost(),
                user.getElevenLabsStyle() != null ? clampUnit(user.getElevenLabsStyle()) : base.style(),
                user.getElevenLabsUseSpeakerBoost() != null ? user.getElevenLabsUseSpeakerBoost() : base.useSpeakerBoost(),
                safeOrDefault(user.getElevenLabsOutputFormat(), base.outputFormat()),
                safeOrDefault(user.getElevenLabsVoiceEnergy(), base.voiceEnergy())
        );
        if (!flowScope) {
            return motionCfg;
        }
        return new ElevenLabsVoiceConfig(
                safeOrDefault(user.getFlowElevenLabsVoiceId(), motionCfg.voiceId()),
                safeOrDefault(user.getFlowElevenLabsModelId(), motionCfg.modelId()),
                user.getFlowElevenLabsStability() != null ? clampUnit(user.getFlowElevenLabsStability()) : motionCfg.stability(),
                user.getFlowElevenLabsSimilarityBoost() != null ? clampUnit(user.getFlowElevenLabsSimilarityBoost()) : motionCfg.similarityBoost(),
                user.getFlowElevenLabsStyle() != null ? clampUnit(user.getFlowElevenLabsStyle()) : motionCfg.style(),
                user.getFlowElevenLabsUseSpeakerBoost() != null ? user.getFlowElevenLabsUseSpeakerBoost() : motionCfg.useSpeakerBoost(),
                safeOrDefault(user.getFlowElevenLabsOutputFormat(), motionCfg.outputFormat()),
                safeOrDefault(user.getFlowElevenLabsVoiceEnergy(), motionCfg.voiceEnergy())
        );
    }

    public UserOverrideView getUserOverrideView(User user) {
        if (user == null) {
            return new UserOverrideView(null, null, null, null, null, null, null, null);
        }
        return new UserOverrideView(
                blankToNull(user.getElevenLabsVoiceId()),
                blankToNull(user.getElevenLabsModelId()),
                user.getElevenLabsStability(),
                user.getElevenLabsSimilarityBoost(),
                user.getElevenLabsStyle(),
                user.getElevenLabsUseSpeakerBoost(),
                blankToNull(user.getElevenLabsOutputFormat()),
                blankToNull(user.getElevenLabsVoiceEnergy())
        );
    }

    public UserOverrideView getUserFlowOverrideView(User user) {
        if (user == null) {
            return new UserOverrideView(null, null, null, null, null, null, null, null);
        }
        return new UserOverrideView(
                blankToNull(user.getFlowElevenLabsVoiceId()),
                blankToNull(user.getFlowElevenLabsModelId()),
                user.getFlowElevenLabsStability(),
                user.getFlowElevenLabsSimilarityBoost(),
                user.getFlowElevenLabsStyle(),
                user.getFlowElevenLabsUseSpeakerBoost(),
                blankToNull(user.getFlowElevenLabsOutputFormat()),
                blankToNull(user.getFlowElevenLabsVoiceEnergy())
        );
    }

    @Transactional
    public User updateUserConfig(String userId, UpdateVoiceConfigInput input) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        String rawScope = input.scope() != null ? input.scope().trim().toUpperCase() : "MOTION";
        boolean both = Boolean.TRUE.equals(input.applyToBoth()) || "BOTH".equals(rawScope);
        boolean updateFlow = both || "FLOW".equals(rawScope);
        boolean updateMotion = both || !"FLOW".equals(rawScope);

        if (Boolean.TRUE.equals(input.resetToDefault())) {
            if (updateMotion) {
                user.setElevenLabsVoiceId(null);
                user.setElevenLabsModelId(null);
                user.setElevenLabsStability(null);
                user.setElevenLabsSimilarityBoost(null);
                user.setElevenLabsStyle(null);
                user.setElevenLabsUseSpeakerBoost(null);
                user.setElevenLabsOutputFormat(null);
                user.setElevenLabsVoiceEnergy(null);
            }
            if (updateFlow) {
                user.setFlowElevenLabsVoiceId(null);
                user.setFlowElevenLabsModelId(null);
                user.setFlowElevenLabsStability(null);
                user.setFlowElevenLabsSimilarityBoost(null);
                user.setFlowElevenLabsStyle(null);
                user.setFlowElevenLabsUseSpeakerBoost(null);
                user.setFlowElevenLabsOutputFormat(null);
                user.setFlowElevenLabsVoiceEnergy(null);
            }
            return userRepository.save(user);
        }

        String validatedVoice = null;
        boolean hasVoice = input.voiceId() != null;
        if (hasVoice) {
            String trimmed = input.voiceId().trim();
            validatedVoice = trimmed.isEmpty() ? null : validateVoiceId(trimmed);
        }
        String validatedModel = null;
        boolean hasModel = input.modelId() != null;
        if (hasModel) {
            String trimmed = input.modelId().trim();
            validatedModel = trimmed.isEmpty() ? null : validateModelId(trimmed);
        }
        Double validatedStability = input.stability() != null ? validateUnitRange(input.stability(), "stability") : null;
        Double validatedSimilarity = input.similarityBoost() != null ? validateUnitRange(input.similarityBoost(), "similarityBoost") : null;
        Double validatedStyle = input.style() != null ? validateUnitRange(input.style(), "style") : null;
        String validatedFormat = null;
        boolean hasFormat = input.outputFormat() != null;
        if (hasFormat) {
            String trimmed = input.outputFormat().trim();
            validatedFormat = trimmed.isEmpty() ? null : validateOutputFormat(trimmed);
        }
        String validatedEnergy = null;
        boolean hasEnergy = input.voiceEnergy() != null;
        if (hasEnergy) {
            String trimmed = input.voiceEnergy().trim();
            validatedEnergy = trimmed.isEmpty() ? null : validateVoiceEnergy(trimmed);
        }

        if (updateMotion) {
            if (hasVoice) user.setElevenLabsVoiceId(validatedVoice);
            if (hasModel) user.setElevenLabsModelId(validatedModel);
            if (validatedStability != null) user.setElevenLabsStability(validatedStability);
            if (validatedSimilarity != null) user.setElevenLabsSimilarityBoost(validatedSimilarity);
            if (validatedStyle != null) user.setElevenLabsStyle(validatedStyle);
            if (input.useSpeakerBoost() != null) user.setElevenLabsUseSpeakerBoost(input.useSpeakerBoost());
            if (hasFormat) user.setElevenLabsOutputFormat(validatedFormat);
            if (hasEnergy) user.setElevenLabsVoiceEnergy(validatedEnergy);
        }
        if (updateFlow) {
            if (hasVoice) user.setFlowElevenLabsVoiceId(validatedVoice);
            if (hasModel) user.setFlowElevenLabsModelId(validatedModel);
            if (validatedStability != null) user.setFlowElevenLabsStability(validatedStability);
            if (validatedSimilarity != null) user.setFlowElevenLabsSimilarityBoost(validatedSimilarity);
            if (validatedStyle != null) user.setFlowElevenLabsStyle(validatedStyle);
            if (input.useSpeakerBoost() != null) user.setFlowElevenLabsUseSpeakerBoost(input.useSpeakerBoost());
            if (hasFormat) user.setFlowElevenLabsOutputFormat(validatedFormat);
            if (hasEnergy) user.setFlowElevenLabsVoiceEnergy(validatedEnergy);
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
        if (input.voiceEnergy() != null && !input.voiceEnergy().isBlank()) {
            s.setDefaultVoiceEnergy(validateVoiceEnergy(input.voiceEnergy().trim()));
        }

        boolean apiKeyChanged = false;
        String newPlaintextKey = null;
        boolean cleared = false;

        if (Boolean.TRUE.equals(input.clearCustomApiKey())) {
            deactivateAllSavedKeys();
            s.setElevenLabsApiKeyEnc(null);
            s.setElevenLabsApiKeyHint(null);
            apiKeyChanged = true;
            cleared = true;
        } else if (input.apiKey() != null && !input.apiKey().isBlank()) {
            String cleaned = validateApiKey(input.apiKey().trim());
            String enc = tokenCryptoService.encrypt(cleaned);
            String hint = buildApiKeyHint(cleaned);
            deactivateAllSavedKeys();
            ElevenLabsApiKey savedKey = new ElevenLabsApiKey();
            savedKey.setLabel("Key " + hint.substring(Math.max(0, hint.length() - 4)));
            savedKey.setApiKeyEnc(enc);
            savedKey.setApiKeyHint(hint);
            savedKey.setActive(true);
            savedKey.setLastActivatedAt(Instant.now());
            elevenLabsApiKeyRepository.save(savedKey);
            s.setElevenLabsApiKeyEnc(enc);
            s.setElevenLabsApiKeyHint(hint);
            apiKeyChanged = true;
            newPlaintextKey = cleaned;
        }

        s.setUpdatedAt(Instant.now());
        StudioSettings saved = studioSettingsRepository.save(s);
        return new AdminUpdateResult(saved, apiKeyChanged, newPlaintextKey, cleared);
    }

    @Transactional
    public List<ApiKeySummaryView> listApiKeys() {
        migrateLegacyStudioKeyIfNeeded();
        return elevenLabsApiKeyRepository.findAllByOrderByActiveDescCreatedAtDesc()
                .stream()
                .map(this::toKeyView)
                .toList();
    }

    @Transactional
    public KeySwitchResult addApiKey(String rawLabel, String rawApiKey, boolean activateNow) {
        migrateLegacyStudioKeyIfNeeded();
        if (rawApiKey == null || rawApiKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ElevenLabs API key is required.");
        }
        String cleaned = validateApiKey(rawApiKey.trim());
        String hint = buildApiKeyHint(cleaned);
        String label = sanitizeKeyLabel(rawLabel, hint);
        String encrypted = tokenCryptoService.encrypt(cleaned);

        if (activateNow) {
            deactivateAllSavedKeys();
        }

        ElevenLabsApiKey entry = new ElevenLabsApiKey();
        entry.setLabel(label);
        entry.setApiKeyEnc(encrypted);
        entry.setApiKeyHint(hint);
        entry.setActive(activateNow);
        if (activateNow) {
            entry.setLastActivatedAt(Instant.now());
        }
        ElevenLabsApiKey saved = elevenLabsApiKeyRepository.save(entry);

        if (activateNow) {
            syncStudioSettingsKey(encrypted, hint);
            return new KeySwitchResult(saved, true, cleaned, false);
        }
        return new KeySwitchResult(saved, false, null, false);
    }

    @Transactional
    public KeySwitchResult activateApiKey(String keyId) {
        migrateLegacyStudioKeyIfNeeded();
        ElevenLabsApiKey target = elevenLabsApiKeyRepository.findById(keyId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ElevenLabs API key not found"));
        String plaintext;
        try {
            plaintext = tokenCryptoService.decrypt(target.getApiKeyEnc());
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Could not decrypt saved API key");
        }
        if (plaintext == null || plaintext.isBlank()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Saved API key is empty");
        }

        deactivateAllSavedKeys();
        target.setActive(true);
        target.setLastActivatedAt(Instant.now());
        ElevenLabsApiKey saved = elevenLabsApiKeyRepository.save(target);
        syncStudioSettingsKey(saved.getApiKeyEnc(), saved.getApiKeyHint());
        return new KeySwitchResult(saved, true, plaintext.trim(), false);
    }

    @Transactional
    public KeySwitchResult useWorkerDefaultApiKey() {
        migrateLegacyStudioKeyIfNeeded();
        deactivateAllSavedKeys();
        syncStudioSettingsKey(null, null);
        return new KeySwitchResult(null, true, null, true);
    }

    @Transactional
    public KeySwitchResult deleteApiKey(String keyId) {
        migrateLegacyStudioKeyIfNeeded();
        ElevenLabsApiKey target = elevenLabsApiKeyRepository.findById(keyId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ElevenLabs API key not found"));
        boolean wasActive = target.isActive();
        elevenLabsApiKeyRepository.delete(target);
        if (wasActive) {
            syncStudioSettingsKey(null, null);
            return new KeySwitchResult(null, true, null, true);
        }
        return new KeySwitchResult(null, false, null, false);
    }

    @Transactional(readOnly = true)
    public String getDecryptedCustomApiKeyOrNull() {
        String fromVault = elevenLabsApiKeyRepository.findFirstByActiveTrue()
                .map(ElevenLabsApiKey::getApiKeyEnc)
                .filter(enc -> enc != null && !enc.isBlank())
                .map(this::safeDecrypt)
                .filter(k -> k != null && !k.isBlank())
                .orElse(null);
        if (fromVault != null) {
            return fromVault;
        }
        return studioSettingsRepository.findById(StudioSettings.SINGLETON_ID)
                .map(StudioSettings::getElevenLabsApiKeyEnc)
                .filter(enc -> enc != null && !enc.isBlank())
                .map(this::safeDecrypt)
                .filter(k -> k != null && !k.isBlank())
                .orElse(null);
    }

    private String safeDecrypt(String enc) {
        try {
            return tokenCryptoService.decrypt(enc);
        } catch (Exception e) {
            return null;
        }
    }

    private void deactivateAllSavedKeys() {
        List<ElevenLabsApiKey> all = elevenLabsApiKeyRepository.findAll();
        boolean dirty = false;
        for (ElevenLabsApiKey k : all) {
            if (k.isActive()) {
                k.setActive(false);
                dirty = true;
            }
        }
        if (dirty) {
            elevenLabsApiKeyRepository.saveAll(all);
        }
    }

    private void syncStudioSettingsKey(String encrypted, String hint) {
        StudioSettings s = getOrCreateStudioSettings();
        s.setElevenLabsApiKeyEnc(encrypted);
        s.setElevenLabsApiKeyHint(hint);
        s.setUpdatedAt(Instant.now());
        studioSettingsRepository.save(s);
    }

    private void migrateLegacyStudioKeyIfNeeded() {
        if (elevenLabsApiKeyRepository.count() > 0) return;
        StudioSettings s = studioSettingsRepository.findById(StudioSettings.SINGLETON_ID).orElse(null);
        if (s == null || s.getElevenLabsApiKeyEnc() == null || s.getElevenLabsApiKeyEnc().isBlank()) return;
        String hint = (s.getElevenLabsApiKeyHint() != null && !s.getElevenLabsApiKeyHint().isBlank())
                ? s.getElevenLabsApiKeyHint()
                : "sk_••••";
        ElevenLabsApiKey migrated = new ElevenLabsApiKey();
        migrated.setLabel("Saved Studio Key");
        migrated.setApiKeyEnc(s.getElevenLabsApiKeyEnc());
        migrated.setApiKeyHint(hint);
        migrated.setActive(true);
        migrated.setLastActivatedAt(s.getUpdatedAt() != null ? s.getUpdatedAt() : Instant.now());
        elevenLabsApiKeyRepository.save(migrated);
    }

    private ApiKeySummaryView toKeyView(ElevenLabsApiKey k) {
        return new ApiKeySummaryView(
                k.getId(),
                k.getLabel(),
                k.getApiKeyHint(),
                k.isActive(),
                k.getCreatedAt() != null ? k.getCreatedAt().toString() : null,
                k.getLastActivatedAt() != null ? k.getLastActivatedAt().toString() : null
        );
    }

    private String sanitizeKeyLabel(String rawLabel, String hint) {
        String clean = rawLabel == null ? "" : rawLabel.trim().replaceAll("\\s+", " ");
        if (clean.isBlank()) {
            String suffix = hint != null && hint.length() >= 4 ? hint.substring(hint.length() - 4) : "Key";
            return "ElevenLabs " + suffix;
        }
        return clean.length() > 80 ? clean.substring(0, 80) : clean;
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

    public String validateVoiceEnergy(String energy) {
        String normalized = energy.trim().toUpperCase();
        if (!ALLOWED_VOICE_ENERGIES.contains(normalized)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Unsupported voice energy. Allowed: " + String.join(", ", ALLOWED_VOICE_ENERGIES)
            );
        }
        return normalized;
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
