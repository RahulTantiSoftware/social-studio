package com.socialstudio.server.template;

import com.socialstudio.server.billing.FlowConfigService;
import com.socialstudio.server.domain.ProductionTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Google Flow Studio Blueprint Compiler (Veo 3.1 / Omni / Nano Banana 3 & Pro / Master Continuity v4).
 * Automatically injects active Flow video model, generation pipeline, audio mode, AND the exact
 * user-selected clip download quality (720P Original Fast vs 1080P HD Upscaled + time indicator).
 */
@Component
public class FlowTemplateCompiler implements TemplateCompilerStrategy {

    private final ObjectMapper objectMapper;

    public FlowTemplateCompiler(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public String supportedScope() {
        return "FLOW";
    }

    @Override
    public CompiledTemplateResult compile(
            ProductionTemplate template,
            Map<String, String> rawInputs,
            TemplateCompileContext ctx
    ) {
        Map<String, String> safe = MotionTemplateCompiler.sanitizeInputs(rawInputs);
        String stageMode = safe.getOrDefault("stageMode", "").toUpperCase(Locale.ROOT);
        String resolvedRoute = template.getTargetRoute();
        if (stageMode.contains("STAGE 2") || stageMode.contains("STAGE_2") || stageMode.contains("SHEETS") || stageMode.contains("RENDER")) {
            resolvedRoute = "VIDEO";
        } else if (stageMode.contains("SCRIPT")) {
            resolvedRoute = "ANALYZE";
        }

        String rawQuality = safe.getOrDefault("downloadQuality", ctx.activeFlowDownloadQuality());
        String downloadQuality = FlowConfigService.normalizeDownloadQuality(rawQuality);
        boolean is1080p = FlowConfigService.DOWNLOAD_1080P.equals(downloadQuality);
        String downloadDirective = is1080p
                ? "1080p HD Upscaled (1920x1080 / 1080x1920 — triggers Flow 1080p upscaler, takes ~30–60s extra per clip)"
                : "720p Original FAST (1280x720 / 720x1280 — instant native download, ZERO 1080p/4K upscale wait; final master still exports crisp 1080p30 via studio-edit V6)";

        safe.put("downloadQualityLabel", is1080p ? "1080p HD Upscaled (Takes Extra Time)" : "720p Original (Fast Download)");
        safe.put("downloadQualityRule", downloadDirective);

        String skeleton = MotionTemplateCompiler.substitutePlaceholders(template.getPromptSkeleton(), safe, ctx);
        Map<String, Object> dna = parseJsonMap(template.getVisualDnaJson());
        List<String> qaGates = new ArrayList<>(parseJsonList(template.getQaGatesJson()));
        if ("VIDEO".equalsIgnoreCase(resolvedRoute) && "FLOW_CLIPS".equalsIgnoreCase(template.getCreditTier())) {
            qaGates.add("Flow Clip Download Quality Lock: " + downloadDirective);
        }

        StringBuilder out = new StringBuilder();
        out.append("[STUDIO_TEMPLATE_CONTRACT id=\"").append(template.getSlug())
                .append("\" studio=\"FLOW\" v=").append(template.getVersion())
                .append(" route=\"").append(resolvedRoute)
                .append("\" downloadQuality=\"").append(downloadQuality).append("\"]\n");
        out.append("BLUEPRINT: ").append(template.getTitle()).append(" (").append(template.getAspectRatio()).append(")\n");
        out.append("ACTIVE FLOW LOCKS: Model=")
                .append(ctx.activeFlowModelLabel() != null ? ctx.activeFlowModelLabel() : "Veo 3.1-Lite")
                .append(" | Mode=").append(ctx.activeFlowGenerationMode() != null ? ctx.activeFlowGenerationMode() : "IMAGE_TO_VIDEO")
                .append(" | Clip Download=").append(is1080p ? "1080p HD (Takes Extra Time)" : "720p Original (Fast)")
                .append("\n\n").append(skeleton.trim()).append("\n");

        if (!dna.isEmpty()) {
            out.append("\n[CINEMA & CONTINUITY DNA — MANDATORY QUALITY UPGRADE OVER FREE-FORM]\n");
            for (Map.Entry<String, Object> e : dna.entrySet()) {
                out.append("- ").append(e.getKey()).append(": ").append(e.getValue()).append("\n");
            }
        }
        if (!qaGates.isEmpty()) {
            out.append("\n[MANDATORY QA ACCEPTANCE GATES]\n");
            for (String g : qaGates) {
                out.append("- ").append(g).append("\n");
            }
        }

        String estTime;
        if ("ANALYZE".equalsIgnoreCase(resolvedRoute)) {
            estTime = "Instant script (~20–35s • 0 credits)";
        } else if ("FLOW_CLIPS".equalsIgnoreCase(template.getCreditTier())) {
            estTime = is1080p
                    ? "1080p HD Upscaled • Takes extra ~30–60s/clip"
                    : "720p Original • Fast download (0 upscale wait)";
        } else {
            estTime = template.getEstimatedTimeLabel();
        }

        return new CompiledTemplateResult(
                template.getSlug(),
                template.getVersion(),
                "FLOW",
                resolvedRoute,
                "ANALYZE".equalsIgnoreCase(resolvedRoute) ? "FREE_0_CR" : template.getCreditTier(),
                estTime,
                out.toString().trim(),
                qaGates
        );
    }

    private Map<String, Object> parseJsonMap(String raw) {
        if (raw == null || raw.isBlank()) return Map.of();
        try {
            return objectMapper.readValue(raw, new TypeReference<LinkedHashMap<String, Object>>() {});
        } catch (Exception e) {
            return Map.of();
        }
    }

    private List<String> parseJsonList(String raw) {
        if (raw == null || raw.isBlank()) return List.of();
        try {
            return objectMapper.readValue(raw, new TypeReference<ArrayList<String>>() {});
        } catch (Exception e) {
            return List.of();
        }
    }
}
