package com.socialstudio.server.api;

import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.template.TemplateCompilerStrategy;
import com.socialstudio.server.template.TemplateService;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

/**
 * Studio-isolated Production Templates API:
 *  - Authenticated Creators/Admin: list studio catalog, set per-user/per-studio default template, compile guided blueprints.
 *  - Admin Only (/api/admin/templates/**): live CRUD to evolve/tune templates without redeploying the server JAR.
 */
@RestController
@RequestMapping("/api")
public class TemplateController {

    public record SetDefaultTemplateRequest(
            String studioScope,
            String templateSlug,
            String userId
    ) {}

    public record SetTemplatePowerRequest(
            String studioScope,
            Boolean enabled,
            String userId
    ) {}

    public record CompileTemplateRequest(
            Map<String, String> inputs,
            String downloadQuality,
            String activeStorySlug,
            String userId
    ) {}

    private final TemplateService templateService;
    private final UserRepository userRepository;

    public TemplateController(TemplateService templateService, UserRepository userRepository) {
        this.templateService = templateService;
        this.userRepository = userRepository;
    }

    private User resolveTargetUser(User currentUser, String requestedUserId) {
        if (currentUser == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        String targetId = currentUser.getId();
        if (requestedUserId != null && !requestedUserId.isBlank() && currentUser.getRole() == User.Role.ADMIN) {
            targetId = requestedUserId.trim();
        }
        return userRepository.findById(targetId).orElse(currentUser);
    }

    @GetMapping("/templates")
    public Map<String, Object> listTemplates(
            @AuthenticationPrincipal User currentUser,
            @RequestParam(name = "scope", defaultValue = "MOTION") String scope,
            @RequestParam(name = "userId", required = false) String userId
    ) {
        User target = resolveTargetUser(currentUser, userId);
        return templateService.getCatalogForUser(target, scope);
    }

    @PutMapping("/templates/default")
    public Map<String, Object> setDefaultTemplate(
            @AuthenticationPrincipal User currentUser,
            @RequestBody SetDefaultTemplateRequest request
    ) {
        if (request == null || request.studioScope() == null || request.studioScope().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "studioScope (MOTION or FLOW) is required");
        }
        User target = resolveTargetUser(currentUser, request.userId());
        return templateService.setUserDefaultTemplate(target, request.studioScope(), request.templateSlug());
    }

    @PutMapping("/templates/power")
    public Map<String, Object> setTemplatePower(
            @AuthenticationPrincipal User currentUser,
            @RequestBody SetTemplatePowerRequest request
    ) {
        if (request == null || request.studioScope() == null || request.studioScope().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "studioScope (MOTION or FLOW) is required");
        }
        User target = resolveTargetUser(currentUser, request.userId());
        return templateService.setUserTemplatePower(target, request.studioScope(), Boolean.TRUE.equals(request.enabled()));
    }

    @PostMapping("/templates/{slug}/compile")
    public TemplateCompilerStrategy.CompiledTemplateResult compileTemplate(
            @AuthenticationPrincipal User currentUser,
            @PathVariable String slug,
            @RequestBody(required = false) CompileTemplateRequest request
    ) {
        User target = resolveTargetUser(currentUser, request != null ? request.userId() : null);
        return templateService.compileForUser(
                target,
                slug,
                request != null ? request.inputs() : Map.of(),
                request != null ? request.downloadQuality() : null,
                request != null ? request.activeStorySlug() : null
        );
    }

    @GetMapping("/admin/templates")
    public List<Map<String, Object>> adminListTemplates() {
        return templateService.adminListAll();
    }

    @PostMapping("/admin/templates")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> adminCreateTemplate(@RequestBody TemplateService.AdminUpsertTemplateRequest request) {
        return templateService.adminCreateTemplate(request);
    }

    @PatchMapping("/admin/templates/{id}")
    public Map<String, Object> adminUpdateTemplate(
            @PathVariable String id,
            @RequestBody TemplateService.AdminUpsertTemplateRequest request
    ) {
        return templateService.adminUpdateTemplate(id, request);
    }

    @DeleteMapping("/admin/templates/{id}")
    public Map<String, Object> adminDeleteTemplate(@PathVariable String id) {
        return templateService.adminDeleteTemplate(id);
    }
}
