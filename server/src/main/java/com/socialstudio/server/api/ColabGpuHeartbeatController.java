package com.socialstudio.server.api;

import com.socialstudio.server.billing.CloudGpuService;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * Token-authenticated heartbeat endpoint for Google Colab Ultra (NVIDIA L4) GPU worker.
 * Security: Authenticated via constant-time X-Colab-Token comparison against AES-256 stored secret.
 */
@RestController
@RequestMapping("/api/cloud-gpu/colab")
public class ColabGpuHeartbeatController {

    private final CloudGpuService cloudGpuService;

    public ColabGpuHeartbeatController(CloudGpuService cloudGpuService) {
        this.cloudGpuService = cloudGpuService;
    }

    @PostMapping("/heartbeat")
    public Map<String, Object> heartbeat(
            @RequestHeader(name = "X-Colab-Token", required = false) String colabToken,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        return cloudGpuService.recordColabHeartbeat(colabToken, payload);
    }
}
