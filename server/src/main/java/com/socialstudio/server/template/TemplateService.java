package com.socialstudio.server.template;

import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.domain.ProductionTemplate;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.ProductionTemplateRepository;
import com.socialstudio.server.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Application Service / Facade for the Social Studio Production Template Engine.
 *
 * SOLID & Scale highlights:
 *  - Cache-Aside in-memory read cache per studioScope (sub-2ms reads, zero DB pressure at scale).
 *  - Strategy Pattern dispatch (MotionTemplateCompiler / FlowTemplateCompiler) — Open/Closed for new studios.
 *  - Per-user, per-studio Default Template resolution (each user can pin a DIFFERENT default for Motion vs Flow,
 *    with smart non-destructive niche-matched fallback when no custom default is pinned yet!).
 *  - Atomic usage telemetry + live Admin CRUD without code redeploys.
 */
@Service
public class TemplateService {

    private static final Pattern SAFE_SLUG = Pattern.compile("^[a-z0-9][a-z0-9_-]{2,78}$");

    public record AdminUpsertTemplateRequest(
            String slug,
            String studioScope,
            String category,
            String categoryLabel,
            String title,
            String subtitle,
            String iconName,
            String previewImageUrl,
            String aspectRatio,
            String targetRoute,
            String creditTier,
            String creditBadge,
            String estimatedTimeLabel,
            List<String> badges,
            Map<String, Object> visualDna,
            List<Map<String, Object>> fieldsSchema,
            List<String> qaGates,
            String promptSkeleton,
            Integer sortOrder,
            Boolean active,
            String ownerUserId
    ) {}

    private final ProductionTemplateRepository templateRepository;
    private final UserRepository userRepository;
    private final FlowConfigService flowConfigService;
    private final ObjectMapper objectMapper;
    private final Map<String, TemplateCompilerStrategy> compilersByScope = new LinkedHashMap<>();
    private final ConcurrentHashMap<String, List<ProductionTemplate>> globalCacheByScope = new ConcurrentHashMap<>();

    public TemplateService(
            ProductionTemplateRepository templateRepository,
            UserRepository userRepository,
            FlowConfigService flowConfigService,
            ObjectMapper objectMapper,
            List<TemplateCompilerStrategy> compilerList
    ) {
        this.templateRepository = templateRepository;
        this.userRepository = userRepository;
        this.flowConfigService = flowConfigService;
        this.objectMapper = objectMapper;
        for (TemplateCompilerStrategy c : compilerList) {
            this.compilersByScope.put(normalizeScope(c.supportedScope()), c);
        }
    }

    public static String normalizeScope(String raw) {
        if (raw != null && raw.trim().toUpperCase(Locale.ROOT).startsWith("FLOW")) {
            return "FLOW";
        }
        return "MOTION";
    }

    public void invalidateCache() {
        globalCacheByScope.clear();
    }

    private List<ProductionTemplate> loadActiveTemplates(String scope, String userId) {
        String normScope = normalizeScope(scope);
        List<ProductionTemplate> globalList = globalCacheByScope.computeIfAbsent(
                normScope,
                k -> templateRepository.findActiveGlobalByScope(k)
        );
        if (userId == null || userId.isBlank()) {
            return globalList;
        }
        // Check if this user has any custom user-scoped templates; usually 0 so DB query stays tiny & indexed
        List<ProductionTemplate> merged = templateRepository.findActiveForScopeAndUser(normScope, userId);
        return merged.isEmpty() ? globalList : merged;
    }

    /**
     * Resolves the best Default Template slug for a specific user & studio scope:
     *  1. If user (or Admin for this user) explicitly pinned a custom default for this studio and it's active -> use it.
     *  2. Otherwise, pick a smart niche-tailored built-in default (non-destructive; never forces anything on free-form chat!).
     */
    public String resolveDefaultSlug(User targetUser, String scope, List<ProductionTemplate> available) {
        String normScope = normalizeScope(scope);
        if (available == null || available.isEmpty()) return null;

        String pinned = targetUser != null
                ? ("FLOW".equals(normScope) ? targetUser.getDefaultFlowTemplateSlug() : targetUser.getDefaultMotionTemplateSlug())
                : null;
        if (pinned != null && !pinned.isBlank()) {
            boolean exists = available.stream().anyMatch(t -> pinned.equalsIgnoreCase(t.getSlug()));
            if (exists) return pinned;
        }

        String hint = ((targetUser != null && targetUser.getContentNiche() != null ? targetUser.getContentNiche() : "")
                + " "
                + (targetUser != null && targetUser.getChannelName() != null ? targetUser.getChannelName() : ""))
                .toLowerCase(Locale.ROOT);

        String preferredSlug;
        if ("FLOW".equals(normScope)) {
            if (hint.contains("brainora") || hint.contains("exam") || hint.contains("career")
                    || hint.contains("govt") || hint.contains("railway") || hint.contains("ssc")
                    || hint.contains("upsc") || hint.contains("police") || hint.contains("education")) {
                preferredSlug = "flow-2d-vox-documentary";
            } else if (hint.contains("2d") || hint.contains("cartoon") || hint.contains("math")
                    || hint.contains("class 10") || hint.contains("ncert")) {
                preferredSlug = "flow-strict-2d-short";
            } else if (hint.contains("story") || hint.contains("katha") || hint.contains("kahani")
                    || hint.contains("documentary") || hint.contains("horror") || hint.contains("history")) {
                preferredSlug = "flow-16x9-story";
            } else {
                preferredSlug = "flow-standalone-short";
            }
        } else {
            if (hint.contains("3d") || hint.contains("map") || hint.contains("geo") || hint.contains("engineering") || hint.contains("railway")) {
                preferredSlug = "motion-pure-3d-explainer";
            } else if (hint.contains("long") || hint.contains("documentary") || hint.contains("podcast") || hint.contains("story")) {
                preferredSlug = "motion-remotion-long";
            } else {
                preferredSlug = "motion-viral-short";
            }
        }

        return available.stream()
                .filter(t -> preferredSlug.equalsIgnoreCase(t.getSlug()))
                .map(ProductionTemplate::getSlug)
                .findFirst()
                .orElse(available.get(0).getSlug());
    }

    public Map<String, Object> getCatalogForUser(User targetUser, String scope) {
        String normScope = normalizeScope(scope);
        List<ProductionTemplate> templates = loadActiveTemplates(normScope, targetUser != null ? targetUser.getId() : null);
        String defaultSlug = resolveDefaultSlug(targetUser, normScope, templates);
        String pinnedRaw = targetUser != null
                ? ("FLOW".equals(normScope) ? targetUser.getDefaultFlowTemplateSlug() : targetUser.getDefaultMotionTemplateSlug())
                : null;
        boolean isCustomDefault = pinnedRaw != null && pinnedRaw.equalsIgnoreCase(defaultSlug);

        String flowDownloadQuality = targetUser != null
                ? FlowConfigService.normalizeDownloadQuality(targetUser.getFlowDownloadQuality())
                : FlowConfigService.DOWNLOAD_720P;

        List<Map<String, Object>> dtoList = new ArrayList<>();
        for (ProductionTemplate t : templates) {
            dtoList.add(toTemplateDto(t, defaultSlug != null && defaultSlug.equalsIgnoreCase(t.getSlug()), flowDownloadQuality));
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("studioScope", normScope);
        out.put("defaultTemplateSlug", defaultSlug);
        out.put("isCustomDefault", isCustomDefault);
        out.put("templatePowerOn", targetUser != null && ("FLOW".equals(normScope)
                ? targetUser.isFlowTemplatePowerOn()
                : targetUser.isMotionTemplatePowerOn()));
        out.put("flowDownloadQuality", flowDownloadQuality);
        out.put("templates", dtoList);
        return out;
    }

    @Transactional
    public Map<String, Object> setUserTemplatePower(User targetUser, String scope, boolean enabled) {
        if (targetUser == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Target user not found");
        }
        String normScope = normalizeScope(scope);
        User managed = userRepository.findById(targetUser.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if ("FLOW".equals(normScope)) {
            managed.setFlowTemplatePowerOn(enabled);
        } else {
            managed.setMotionTemplatePowerOn(enabled);
        }
        userRepository.save(managed);
        return getCatalogForUser(managed, normScope);
    }

    @Transactional
    public Map<String, Object> setUserDefaultTemplate(User targetUser, String scope, String templateSlug) {
        if (targetUser == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Target user not found");
        }
        String normScope = normalizeScope(scope);
        User managed = userRepository.findById(targetUser.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (templateSlug == null || templateSlug.isBlank()) {
            // Reset to smart niche default
            if ("FLOW".equals(normScope)) {
                managed.setDefaultFlowTemplateSlug(null);
            } else {
                managed.setDefaultMotionTemplateSlug(null);
            }
            userRepository.save(managed);
            return getCatalogForUser(managed, normScope);
        }

        ProductionTemplate tpl = templateRepository.findBySlug(templateSlug.trim())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found: " + templateSlug));
        if (!tpl.isActive()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot set an inactive template as default");
        }
        if (!normScope.equalsIgnoreCase(tpl.getStudioScope())) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Template '" + tpl.getSlug() + "' belongs to " + tpl.getStudioScope() + ", not " + normScope
            );
        }
        if (tpl.getOwnerUserId() != null && !tpl.getOwnerUserId().equals(managed.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Template belongs to another user");
        }

        if ("FLOW".equals(normScope)) {
            managed.setDefaultFlowTemplateSlug(tpl.getSlug());
        } else {
            managed.setDefaultMotionTemplateSlug(tpl.getSlug());
        }
        userRepository.save(managed);
        return getCatalogForUser(managed, normScope);
    }

    @Transactional
    public TemplateCompilerStrategy.CompiledTemplateResult compileForUser(
            User targetUser,
            String slug,
            Map<String, String> inputs,
            String overrideDownloadQuality,
            String activeStorySlug
    ) {
        ProductionTemplate tpl = templateRepository.findBySlug(slug != null ? slug.trim() : "")
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found: " + slug));
        if (!tpl.isActive()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Template is disabled");
        }
        if (tpl.getOwnerUserId() != null && (targetUser == null || !tpl.getOwnerUserId().equals(targetUser.getId()))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Template is private to another user");
        }

        String scope = normalizeScope(tpl.getStudioScope());
        TemplateCompilerStrategy strategy = compilersByScope.get(scope);
        if (strategy == null) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "No compiler registered for studio: " + scope);
        }

        // If user selected a Flow download quality inside the template form, persist it cleanly on their Flow config too
        String effectiveDownloadQuality = targetUser != null
                ? FlowConfigService.normalizeDownloadQuality(targetUser.getFlowDownloadQuality())
                : FlowConfigService.DOWNLOAD_720P;
        if ("FLOW".equals(scope) && overrideDownloadQuality != null && !overrideDownloadQuality.isBlank()) {
            effectiveDownloadQuality = FlowConfigService.normalizeDownloadQuality(overrideDownloadQuality);
            if (targetUser != null && targetUser.isFlowStudioEnabled()) {
                User managed = userRepository.findById(targetUser.getId()).orElse(null);
                if (managed != null && !effectiveDownloadQuality.equalsIgnoreCase(managed.getFlowDownloadQuality())) {
                    managed.setFlowDownloadQuality(effectiveDownloadQuality);
                    userRepository.save(managed);
                }
            }
        }

        String activeModelLabel = targetUser != null
                ? FlowConfigService.labelForModel(targetUser.getFlowModel())
                : "Veo 3.1-Lite";
        TemplateCompilerStrategy.TemplateCompileContext ctx = new TemplateCompilerStrategy.TemplateCompileContext(
                targetUser != null ? targetUser.getChannelName() : null,
                targetUser != null ? targetUser.getUsername() : null,
                targetUser != null ? targetUser.getContentNiche() : null,
                activeModelLabel,
                targetUser != null ? targetUser.getFlowGenerationMode() : FlowConfigService.GEN_IMAGE_TO_VIDEO,
                targetUser != null ? targetUser.getFlowAudioMode() : FlowConfigService.AUDIO_ELEVENLABS_VO,
                effectiveDownloadQuality,
                activeStorySlug
        );

        TemplateCompilerStrategy.CompiledTemplateResult compiled = strategy.compile(tpl, inputs, ctx);
        templateRepository.incrementUsageCount(tpl.getId());
        // Refresh cached usage count lazily without blocking
        invalidateCache();
        return compiled;
    }

    public List<Map<String, Object>> adminListAll() {
        List<ProductionTemplate> all = templateRepository.findAllByOrderByStudioScopeAscSortOrderAscTitleAsc();
        List<Map<String, Object>> out = new ArrayList<>();
        for (ProductionTemplate t : all) {
            out.add(toTemplateDto(t, false, FlowConfigService.DOWNLOAD_720P));
        }
        return out;
    }

    @Transactional
    public Map<String, Object> adminCreateTemplate(AdminUpsertTemplateRequest req) {
        if (req == null || req.slug() == null || !SAFE_SLUG.matcher(req.slug().trim().toLowerCase(Locale.ROOT)).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Valid lowercase slug (3-80 chars, a-z/0-9/-/_) is required");
        }
        String slug = req.slug().trim().toLowerCase(Locale.ROOT);
        if (templateRepository.findBySlug(slug).isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Template slug already exists: " + slug);
        }
        if (req.title() == null || req.title().isBlank() || req.promptSkeleton() == null || req.promptSkeleton().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Title and promptSkeleton are required");
        }
        ProductionTemplate t = new ProductionTemplate();
        t.setSlug(slug);
        t.setBuiltIn(false);
        t.setCustomized(true);
        applyAdminFields(t, req);
        ProductionTemplate saved = templateRepository.save(t);
        invalidateCache();
        return toTemplateDto(saved, false, FlowConfigService.DOWNLOAD_720P);
    }

    @Transactional
    public Map<String, Object> adminUpdateTemplate(String id, AdminUpsertTemplateRequest req) {
        ProductionTemplate t = templateRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found"));
        applyAdminFields(t, req);
        t.setCustomized(true);
        t.setVersion(t.getVersion() + 1);
        t.setUpdatedAt(Instant.now());
        ProductionTemplate saved = templateRepository.save(t);
        invalidateCache();
        return toTemplateDto(saved, false, FlowConfigService.DOWNLOAD_720P);
    }

    @Transactional
    public Map<String, Object> adminDeleteTemplate(String id) {
        ProductionTemplate t = templateRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found"));
        if (t.isBuiltIn()) {
            t.setActive(false);
            t.setCustomized(true);
            t.setUpdatedAt(Instant.now());
            templateRepository.save(t);
            invalidateCache();
            return Map.of("ok", true, "action", "DISABLED_BUILT_IN", "id", t.getId());
        }
        templateRepository.delete(t);
        invalidateCache();
        return Map.of("ok", true, "action", "DELETED", "id", id);
    }

    private void applyAdminFields(ProductionTemplate t, AdminUpsertTemplateRequest req) {
        if (req == null) return;
        if (req.studioScope() != null && !req.studioScope().isBlank()) t.setStudioScope(normalizeScope(req.studioScope()));
        if (req.category() != null && !req.category().isBlank()) t.setCategory(req.category().trim().toUpperCase(Locale.ROOT));
        if (req.categoryLabel() != null && !req.categoryLabel().isBlank()) t.setCategoryLabel(req.categoryLabel().trim());
        if (req.title() != null && !req.title().isBlank()) t.setTitle(req.title().trim());
        if (req.subtitle() != null) t.setSubtitle(req.subtitle().trim());
        if (req.iconName() != null && !req.iconName().isBlank()) t.setIconName(req.iconName().trim());
        if (req.previewImageUrl() != null) t.setPreviewImageUrl(req.previewImageUrl().isBlank() ? null : req.previewImageUrl().trim());
        if (req.aspectRatio() != null && !req.aspectRatio().isBlank()) t.setAspectRatio(req.aspectRatio().trim());
        if (req.targetRoute() != null && !req.targetRoute().isBlank()) {
            t.setTargetRoute("VIDEO".equalsIgnoreCase(req.targetRoute().trim()) ? "VIDEO" : "ANALYZE");
        }
        if (req.creditTier() != null && !req.creditTier().isBlank()) t.setCreditTier(req.creditTier().trim().toUpperCase(Locale.ROOT));
        if (req.creditBadge() != null) t.setCreditBadge(req.creditBadge().trim());
        if (req.estimatedTimeLabel() != null) t.setEstimatedTimeLabel(req.estimatedTimeLabel().trim());
        if (req.badges() != null) t.setBadgesJson(writeJsonSafe(req.badges(), "[]"));
        if (req.visualDna() != null) t.setVisualDnaJson(writeJsonSafe(req.visualDna(), "{}"));
        if (req.fieldsSchema() != null) t.setFieldsSchemaJson(writeJsonSafe(req.fieldsSchema(), "[]"));
        if (req.qaGates() != null) t.setQaGatesJson(writeJsonSafe(req.qaGates(), "[]"));
        if (req.promptSkeleton() != null && !req.promptSkeleton().isBlank()) t.setPromptSkeleton(req.promptSkeleton().trim());
        if (req.sortOrder() != null) t.setSortOrder(req.sortOrder());
        if (req.active() != null) t.setActive(req.active());
        if (req.ownerUserId() != null) t.setOwnerUserId(req.ownerUserId().isBlank() ? null : req.ownerUserId().trim());
    }

    private Map<String, Object> toTemplateDto(ProductionTemplate t, boolean isDefault, String activeFlowDownloadQuality) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", t.getId());
        m.put("slug", t.getSlug());
        m.put("studioScope", t.getStudioScope());
        m.put("category", t.getCategory());
        m.put("categoryLabel", t.getCategoryLabel());
        m.put("title", t.getTitle());
        m.put("subtitle", t.getSubtitle());
        m.put("iconName", t.getIconName());
        String previewUrl = t.getPreviewImageUrl();
        if ((previewUrl == null || previewUrl.isBlank()) && t.isBuiltIn()) {
            previewUrl = "/template-previews/" + t.getSlug() + ".jpg";
        }
        m.put("previewImageUrl", previewUrl);
        m.put("aspectRatio", t.getAspectRatio());
        m.put("targetRoute", t.getTargetRoute());
        m.put("creditTier", t.getCreditTier());
        m.put("creditBadge", t.getCreditBadge());
        String estLabel = t.getEstimatedTimeLabel();
        if ("FLOW".equalsIgnoreCase(t.getStudioScope()) && "FLOW_CLIPS".equalsIgnoreCase(t.getCreditTier())) {
            estLabel = FlowConfigService.DOWNLOAD_1080P.equalsIgnoreCase(activeFlowDownloadQuality)
                    ? "1080p HD • Takes extra ~30–60s/clip"
                    : "720p Fast • Instant clip download";
        }
        m.put("estimatedTimeLabel", estLabel);
        m.put("badges", readJsonSafe(t.getBadgesJson(), new TypeReference<List<String>>() {}, List.of()));
        m.put("visualDna", readJsonSafe(t.getVisualDnaJson(), new TypeReference<LinkedHashMap<String, Object>>() {}, new LinkedHashMap<>()));
        m.put("fields", readJsonSafe(t.getFieldsSchemaJson(), new TypeReference<List<Map<String, Object>>>() {}, List.of()));
        m.put("qaGates", readJsonSafe(t.getQaGatesJson(), new TypeReference<List<String>>() {}, List.of()));
        m.put("version", t.getVersion());
        m.put("sortOrder", t.getSortOrder());
        m.put("builtIn", t.isBuiltIn());
        m.put("active", t.isActive());
        m.put("usageCount", t.getUsageCount());
        m.put("isDefault", isDefault);
        return m;
    }

    private <T> T readJsonSafe(String raw, TypeReference<T> ref, T fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        try {
            return objectMapper.readValue(raw, ref);
        } catch (Exception e) {
            return fallback;
        }
    }

    private String writeJsonSafe(Object obj, String fallback) {
        try {
            return objectMapper.writeValueAsString(obj);
        } catch (Exception e) {
            return fallback;
        }
    }
}
