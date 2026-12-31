package com.socialstudio.server.template;

import com.socialstudio.server.domain.ProductionTemplate;

import java.util.List;
import java.util.Map;

/**
 * Strategy interface (SOLID OCP + DIP) for compiling a ProductionTemplate + guided user inputs
 * into a deterministic, zero-drift studio execution contract.
 */
public interface TemplateCompilerStrategy {

    String supportedScope();

    record TemplateCompileContext(
            String channelName,
            String username,
            String contentNiche,
            String activeFlowModelLabel,
            String activeFlowGenerationMode,
            String activeFlowAudioMode,
            String activeFlowDownloadQuality,
            String activeStorySlug
    ) {}

    record CompiledTemplateResult(
            String templateSlug,
            int templateVersion,
            String studioScope,
            String targetRoute,
            String creditTier,
            String estimatedTimeNote,
            String compiledPrompt,
            List<String> qaGates
    ) {}

    CompiledTemplateResult compile(
            ProductionTemplate template,
            Map<String, String> inputs,
            TemplateCompileContext ctx
    );
}
