package com.socialstudio.server.api;

import com.socialstudio.server.billing.CloudGpuService;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * Admin-only Cloud GPU Worker ON/OFF & No-Waste Auto-Stop endpoints.
 * Protected by SecurityConfig: /api/admin/** -> hasRole("ADMIN").
 */
@RestController
@RequestMapping("/api/admin/cloud-gpu")
public class AdminCloudGpuController {

    public record PowerToggleRequest(String action, Boolean force) {}
    public record AutoStopPauseRequest(Boolean paused, Integer durationMinutes) {}
    public record SwitchTierRequest(String targetTier, Boolean force) {}
    public record RenderProfileRequest(String profile) {}

    private final CloudGpuService cloudGpuService;

    public AdminCloudGpuController(CloudGpuService cloudGpuService) {
        this.cloudGpuService = cloudGpuService;
    }

    @GetMapping("/status")
    public Map<String, Object> status(@RequestParam(name = "live", defaultValue = "false") boolean live) {
        return cloudGpuService.getStatus(live);
    }

    @PatchMapping("/config")
    public Map<String, Object> updateConfig(@RequestBody CloudGpuService.UpdateCloudGpuConfigRequest request) {
        return cloudGpuService.updateConfig(request);
    }

    @PostMapping("/power")
    public Map<String, Object> power(@RequestBody PowerToggleRequest request) {
        return cloudGpuService.setPower(
                request != null ? request.action() : null,
                request != null && Boolean.TRUE.equals(request.force())
        );
    }

    @PostMapping("/reset-usage")
    public Map<String, Object> resetUsage() {
        return cloudGpuService.resetUsageStats();
    }

    @PostMapping("/auto-stop-pause")
    public Map<String, Object> setAutoStopPause(@RequestBody(required = false) AutoStopPauseRequest request) {
        boolean paused = request == null || !Boolean.FALSE.equals(request.paused());
        Integer durationMinutes = request != null ? request.durationMinutes() : null;
        return cloudGpuService.setAutoStopPause(paused, durationMinutes);
    }

    @PostMapping("/switch-tier")
    public Map<String, Object> switchColabTier(@RequestBody SwitchTierRequest request) {
        return cloudGpuService.switchColabTier(
                request != null ? request.targetTier() : null,
                request != null && Boolean.TRUE.equals(request.force())
        );
    }

    @PostMapping("/render-profile")
    public Map<String, Object> setRenderProfile(@RequestBody RenderProfileRequest request) {
        return cloudGpuService.setRenderProfile(request != null ? request.profile() : null);
    }
}
