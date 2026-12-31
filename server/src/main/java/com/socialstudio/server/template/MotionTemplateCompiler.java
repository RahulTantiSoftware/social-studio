package com.socialstudio.server.template;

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
 * Motion Studio Blueprint Compiler (Remotion 4 / Pure-3D / HyperFrames / studio-edit V6).
 * Enforces deterministic Visual DNA (typography floor >=28px, parallax depth, watch_speed >=90,
 * zero-blur speed lock, 0-credit voice reuse on visual edits, and strict Linked vs Standalone isolation).
 */
@Component
public class MotionTemplateCompiler implements TemplateCompilerStrategy {

    private final ObjectMapper objectMapper;

    public MotionTemplateCompiler(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public String supportedScope() {
        return "MOTION";
    }

    @Override
    public CompiledTemplateResult compile(
            ProductionTemplate template,
            Map<String, String> rawInputs,
            TemplateCompileContext ctx
    ) {
        Map<String, String> safe = sanitizeInputs(rawInputs);
        String stageMode = safe.getOrDefault("stageMode", "").toUpperCase(Locale.ROOT);
        String resolvedRoute = template.getTargetRoute();
        if (stageMode.contains("DIRECT") || stageMode.contains("RENDER")) {
            resolvedRoute = "VIDEO";
        } else if (stageMode.contains("SCRIPT")) {
            resolvedRoute = "ANALYZE";
        }

        String skeleton = substitutePlaceholders(template.getPromptSkeleton(), safe, ctx);
        Map<String, Object> dna = parseJsonMap(template.getVisualDnaJson());
        List<String> qaGates = parseJsonList(template.getQaGatesJson());

        StringBuilder out = new StringBuilder();
        out.append("[STUDIO_TEMPLATE_CONTRACT id=\"").append(template.getSlug())
                .append("\" studio=\"MOTION\" v=").append(template.getVersion())
                .append(" route=\"").append(resolvedRoute).append("\"]\n");
        out.append("BLUEPRINT: ").append(template.getTitle()).append(" (").append(template.getAspectRatio()).append(")\n");
        if (ctx.channelName() != null && !ctx.channelName().isBlank()) {
            out.append("CHANNEL: ").append(ctx.channelName()).append("\n");
        }
        out.append("\n").append(skeleton.trim()).append("\n");

        if (!dna.isEmpty()) {
            out.append("\n[VISUAL & ENGINE DNA — MANDATORY QUALITY UPGRADE OVER FREE-FORM]\n");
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

        String estTime = "ANALYZE".equalsIgnoreCase(resolvedRoute)
                ? "Instant script (~20–35s • 0 credits)"
                : template.getEstimatedTimeLabel();

        return new CompiledTemplateResult(
                template.getSlug(),
                template.getVersion(),
                "MOTION",
                resolvedRoute,
                "ANALYZE".equalsIgnoreCase(resolvedRoute) ? "FREE_0_CR" : template.getCreditTier(),
                estTime,
                out.toString().trim(),
                qaGates
        );
    }

    static Map<String, String> sanitizeInputs(Map<String, String> rawInputs) {
        Map<String, String> out = new LinkedHashMap<>();
        if (rawInputs == null) return out;
        for (Map.Entry<String, String> e : rawInputs.entrySet()) {
            if (e.getKey() == null) continue;
            String k = e.getKey().trim();
            String v = e.getValue() != null ? e.getValue().trim() : "";
            if (v.length() > 2000) v = v.substring(0, 2000);
            out.put(k, v);
        }
        return out;
    }

    static String substitutePlaceholders(String skeleton, Map<String, String> inputs, TemplateCompileContext ctx) {
        String text = skeleton != null ? skeleton : "";
        for (Map.Entry<String, String> e : inputs.entrySet()) {
            String val = e.getValue().isBlank() ? "<fill here>" : e.getValue();
            text = text.replace("{{" + e.getKey() + "}}", val);
        }
        text = text.replace("{{activeStorySlug}}",
                (ctx.activeStorySlug() != null && !ctx.activeStorySlug().isBlank()) ? ctx.activeStorySlug() : "<active_video_slug>");
        text = text.replace("{{channelName}}",
                (ctx.channelName() != null && !ctx.channelName().isBlank()) ? ctx.channelName() : "this channel");
        // Clean any remaining optional placeholders gracefully
        text = text.replaceAll("\\{\\{[A-Za-z0-9_]+}}", "Standard channel lock");
        return text;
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
