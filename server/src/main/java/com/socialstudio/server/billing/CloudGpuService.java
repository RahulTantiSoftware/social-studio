package com.socialstudio.server.billing;

import com.socialstudio.server.connector.ConnectorHubService;
import com.socialstudio.server.domain.StudioSettings;
import com.socialstudio.server.realtime.SseHubService;
import com.socialstudio.server.repository.StudioSettingsRepository;
import com.socialstudio.server.security.TokenCryptoService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Admin-only Cloud GPU Power Control & No-Waste Auto-Stop Service.
 *
 * Supports:
 *  - RUNPOD  (GraphQL API: podResume / podStop / pod status)
 *  - VASTAI  (REST API: PUT /api/v0/instances/{id}/ state=running|stopped)
 *  - WEBHOOK (Any custom HTTPS start/stop webhook — e.g. GCP VM / Kaggle / n8n / Cloudflare Worker)
 *
 * Security invariants:
 *  - API keys encrypted at rest via AES-256-GCM (TokenCryptoService); UI receives ONLY masked hint.
 *  - Custom webhooks enforce HTTPS + block private/loopback/link-local SSRF targets.
 *  - Auto-stop idle watchdog checks ConnectorHubService.getActiveTurnCount() so active renders are NEVER killed.
 */
@Service
public class CloudGpuService {

    private static final Logger log = LoggerFactory.getLogger(CloudGpuService.class);
    private static final Set<String> VALID_PROVIDERS = Set.of("NONE", "COLAB_ULTRA_L4", "RUNPOD", "VASTAI", "WEBHOOK");
    private static final Set<String> VALID_RENDER_PROFILES = Set.of("AUTO", "TURBO", "QUALITY");
    private static final Pattern SAFE_INSTANCE_ID = Pattern.compile("^[A-Za-z0-9._-]{1,120}$");
    private static final long COLAB_HEARTBEAT_STALE_SECONDS = 120L;

    private record ColabWorkerState(
            String workerId,
            String gpuName,
            String tier,
            int vramTotalMb,
            int vramUsedMb,
            int utilizationPct,
            int queueDepth,
            int completedJobs,
            String state,
            String activeJobLabel,
            Instant lastHeartbeatAt
    ) {}

    private final ConcurrentHashMap<String, ColabWorkerState> colabWorkers = new ConcurrentHashMap<>();
    private volatile Instant colabLastHeartbeatAt = null;
    private volatile String colabGpuName = null;
    private volatile int colabVramTotalMb = 0;
    private volatile int colabVramUsedMb = 0;
    private volatile int colabUtilizationPct = 0;
    private volatile int colabQueueDepth = 0;
    private volatile int colabCompletedJobs = 0;
    private volatile String colabActiveJobLabel = null;
    private volatile String colabPendingCommand = "CONTINUE";
    private volatile String colabStopTargetTier = null;
    private volatile Instant colabStopRequestedAt = null;

    public record UpdateCloudGpuConfigRequest(
            String provider,
            String instanceId,
            String label,
            String apiKey,
            Boolean clearApiKey,
            String startWebhookUrl,
            String stopWebhookUrl,
            String colabT4NotebookUrl,
            String renderProfile,
            Double hourlyRateInr,
            Integer autoStopMinutes
    ) {}

    private final StudioSettingsRepository settingsRepository;
    private final TokenCryptoService tokenCryptoService;
    private final ConnectorHubService connectorHubService;
    private final ObjectMapper objectMapper;
    private final SseHubService sseHubService;
    private final HttpClient httpClient;
    private volatile String lastBroadcastRuntimeKey = "";

    public CloudGpuService(
            StudioSettingsRepository settingsRepository,
            TokenCryptoService tokenCryptoService,
            ConnectorHubService connectorHubService,
            ObjectMapper objectMapper
    ) {
        this(settingsRepository, tokenCryptoService, connectorHubService, objectMapper, null);
    }

    @Autowired
    public CloudGpuService(
            StudioSettingsRepository settingsRepository,
            TokenCryptoService tokenCryptoService,
            ConnectorHubService connectorHubService,
            ObjectMapper objectMapper,
            SseHubService sseHubService
    ) {
        this.settingsRepository = settingsRepository;
        this.tokenCryptoService = tokenCryptoService;
        this.connectorHubService = connectorHubService;
        this.objectMapper = objectMapper;
        this.sseHubService = sseHubService;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    @Transactional
    public StudioSettings getOrCreateSettings() {
        return settingsRepository.findById(StudioSettings.SINGLETON_ID)
                .orElseGet(() -> {
                    StudioSettings s = new StudioSettings();
                    s.setId(StudioSettings.SINGLETON_ID);
                    s.setUpdatedAt(Instant.now());
                    return settingsRepository.save(s);
                });
    }

    public static String maskApiKey(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String clean = raw.trim();
        if (clean.length() <= 8) return "••••" + clean.substring(Math.max(0, clean.length() - 2));
        return clean.substring(0, 4) + "••••" + clean.substring(clean.length() - 4);
    }

    public static String validateHttpsWebhookUrl(String rawUrl, String fieldLabel) {
        if (rawUrl == null || rawUrl.isBlank()) return null;
        String trimmed = rawUrl.trim();
        URI uri;
        try {
            uri = URI.create(trimmed);
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, fieldLabel + " is not a valid URL");
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, fieldLabel + " must use https://");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, fieldLabel + " must include a valid host");
        }
        String lowerHost = host.toLowerCase(Locale.ROOT);
        if (lowerHost.equals("localhost") || lowerHost.endsWith(".local") || lowerHost.endsWith(".internal")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, fieldLabel + " cannot target localhost or internal hosts");
        }
        try {
            InetAddress[] addrs = InetAddress.getAllByName(host);
            for (InetAddress addr : addrs) {
                if (addr.isAnyLocalAddress()
                        || addr.isLoopbackAddress()
                        || addr.isLinkLocalAddress()
                        || addr.isSiteLocalAddress()
                        || addr.isMulticastAddress()) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, fieldLabel + " cannot target private or loopback IPs");
                }
            }
        } catch (ResponseStatusException rse) {
            throw rse;
        } catch (Exception ignored) {
            // Allow saving unresolvable hostnames in offline unit tests; runtime HTTP call will validate again
        }
        return trimmed;
    }

    @Transactional
    public Map<String, Object> updateConfig(UpdateCloudGpuConfigRequest req) {
        StudioSettings s = getOrCreateSettings();
        if (req.provider() != null) {
            String p = req.provider().trim().toUpperCase(Locale.ROOT);
            if (!VALID_PROVIDERS.contains(p)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported Cloud GPU provider: " + p);
            }
            s.setCloudGpuProvider(p);
        }
        if (req.instanceId() != null) {
            String iid = req.instanceId().trim();
            if (!iid.isEmpty() && !SAFE_INSTANCE_ID.matcher(iid).matches()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid Instance / Pod ID format");
            }
            s.setCloudGpuInstanceId(iid.isEmpty() ? null : iid);
        }
        if (req.label() != null) {
            String lbl = req.label().trim();
            s.setCloudGpuLabel(lbl.isEmpty() ? "Cloud GPU Render Node" : lbl.substring(0, Math.min(lbl.length(), 96)));
        }
        if (Boolean.TRUE.equals(req.clearApiKey())) {
            s.setCloudGpuApiKeyEnc(null);
            s.setCloudGpuApiKeyHint(null);
        } else if (req.apiKey() != null && !req.apiKey().isBlank()) {
            String cleanKey = req.apiKey().trim();
            s.setCloudGpuApiKeyEnc(tokenCryptoService.encrypt(cleanKey));
            s.setCloudGpuApiKeyHint(maskApiKey(cleanKey));
        }
        if (req.startWebhookUrl() != null) {
            s.setCloudGpuStartWebhookUrl(validateHttpsWebhookUrl(req.startWebhookUrl(), "Start Webhook URL"));
        }
        if (req.stopWebhookUrl() != null) {
            s.setCloudGpuStopWebhookUrl(validateHttpsWebhookUrl(req.stopWebhookUrl(), "Stop Webhook URL"));
        }
        if (req.colabT4NotebookUrl() != null) {
            s.setCloudGpuColabT4Url(validateHttpsWebhookUrl(req.colabT4NotebookUrl(), "Colab T4 Notebook URL"));
        }
        if ("COLAB_ULTRA_L4".equals(s.getCloudGpuProvider())
                && s.getCloudGpuStartWebhookUrl() != null && !s.getCloudGpuStartWebhookUrl().isBlank()
                && s.getCloudGpuColabT4Url() != null && !s.getCloudGpuColabT4Url().isBlank()
                && s.getCloudGpuStartWebhookUrl().trim().equalsIgnoreCase(s.getCloudGpuColabT4Url().trim())) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Colab T4 Notebook URL must be a separate .ipynb file from your L4 Notebook URL"
            );
        }
        if (req.renderProfile() != null && !req.renderProfile().isBlank()) {
            String rp = req.renderProfile().trim().toUpperCase(Locale.ROOT);
            if (!VALID_RENDER_PROFILES.contains(rp)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Render profile must be AUTO, TURBO, or QUALITY");
            }
            s.setCloudGpuRenderProfile(rp);
        }
        if (req.hourlyRateInr() != null) {
            if (req.hourlyRateInr() < 0.0 || req.hourlyRateInr() > 5000.0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Hourly rate must be between ₹0 and ₹5,000");
            }
            s.setCloudGpuHourlyRateInr(req.hourlyRateInr());
        }
        if (req.autoStopMinutes() != null) {
            if (req.autoStopMinutes() < 0 || req.autoStopMinutes() > 480) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Auto-stop timer must be 0 (off) to 480 minutes");
            }
            s.setCloudGpuAutoStopMinutes(req.autoStopMinutes());
        }

        if (!isConfigured(s)) {
            s.setCloudGpuLastStatus("UNCONFIGURED");
            s.setCloudGpuDesiredState("OFF");
        } else if ("UNCONFIGURED".equalsIgnoreCase(s.getCloudGpuLastStatus())) {
            s.setCloudGpuLastStatus("STOPPED");
        }
        s.setCloudGpuLastActionMsg("Configuration saved (" + s.getCloudGpuProvider() + ")");
        s.setUpdatedAt(Instant.now());
        settingsRepository.save(s);
        return buildStatusPayload(s, false);
    }

    @Transactional
    public Map<String, Object> getStatus(boolean pollLive) {
        StudioSettings s = getOrCreateSettings();
        if (pollLive && isConfigured(s)) {
            pollRemoteProviderStatus(s);
            s.setUpdatedAt(Instant.now());
            settingsRepository.save(s);
        }
        return buildStatusPayload(s, pollLive);
    }

    @Transactional
    public Map<String, Object> setPower(String actionRaw, boolean force) {
        String action = actionRaw != null ? actionRaw.trim().toUpperCase(Locale.ROOT) : "";
        if (!"ON".equals(action) && !"OFF".equals(action)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Action must be ON or OFF");
        }
        if ("ON".equals(action)) {
            return startGpu("Started manually by Admin");
        }
        return stopGpu(force, "Stopped manually by Admin");
    }

    @Transactional
    public Map<String, Object> resetUsageStats() {
        StudioSettings s = getOrCreateSettings();
        s.setCloudGpuTotalSecondsUsed(0L);
        if ("ON".equalsIgnoreCase(s.getCloudGpuDesiredState()) && s.getCloudGpuStartedAt() != null) {
            s.setCloudGpuStartedAt(Instant.now());
        }
        s.setCloudGpuLastActionMsg("Usage counter reset by Admin");
        s.setUpdatedAt(Instant.now());
        settingsRepository.save(s);
        return buildStatusPayload(s, false);
    }

    private static boolean isAutoStopPausedNow(StudioSettings s, Instant now) {
        if (s.isCloudGpuAutoStopPaused()) {
            Instant until = s.getCloudGpuAutoStopPausedUntil();
            return until == null || now.isBefore(until);
        }
        Instant until = s.getCloudGpuAutoStopPausedUntil();
        return until != null && now.isBefore(until);
    }

    /**
     * Pauses or resumes idle Auto-Stop for the Cloud GPU / Colab Ultra L4:
     *  - paused=true (default, durationMinutes=null): pauses indefinitely — GPU will NOT auto-stop
     *    until Admin manually clicks Resume (or Stop).
     *  - paused=false (Resume): re-enables Auto-Stop (defaulting to 60m / 1 hour if disabled) and
     *    restarts the idle countdown cleanly from now.
     */
    @Transactional
    public Map<String, Object> setAutoStopPause(boolean paused, Integer durationMinutes) {
        StudioSettings s = getOrCreateSettings();
        if (!isConfigured(s)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cloud GPU is not configured.");
        }
        Instant now = Instant.now();
        if (paused) {
            s.setCloudGpuAutoStopPaused(true);
            if (durationMinutes != null && durationMinutes > 0) {
                if (durationMinutes < 5 || durationMinutes > 240) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Pause duration must be between 5 and 240 minutes");
                }
                Instant until = now.plus(Duration.ofMinutes(durationMinutes));
                s.setCloudGpuAutoStopPausedUntil(until);
                s.setCloudGpuLastActionMsg("Auto-Stop paused for " + durationMinutes + "m");
            } else {
                s.setCloudGpuAutoStopPausedUntil(null);
                s.setCloudGpuLastActionMsg("Auto-Stop paused — GPU will stay ON until you click Resume");
            }
            s.setCloudGpuLastActivityAt(now);
            if ("COLAB_ULTRA_L4".equals(s.getCloudGpuProvider()) && "ON".equalsIgnoreCase(s.getCloudGpuDesiredState())) {
                this.colabPendingCommand = "CONTINUE";
            }
            log.info("[cloud-gpu] Auto-Stop paused by Admin (indefinite={})", s.getCloudGpuAutoStopPausedUntil() == null);
        } else {
            s.setCloudGpuAutoStopPaused(false);
            s.setCloudGpuAutoStopPausedUntil(null);
            if (s.getCloudGpuAutoStopMinutes() <= 0) {
                s.setCloudGpuAutoStopMinutes(60);
            }
            s.setCloudGpuLastActivityAt(now);
            s.setCloudGpuLastActionMsg("Auto-Stop resumed — will auto-off after " + s.getCloudGpuAutoStopMinutes() + "m idle");
            log.info("[cloud-gpu] Auto-Stop resumed by Admin ({}m idle)", s.getCloudGpuAutoStopMinutes());
        }
        s.setUpdatedAt(now);
        settingsRepository.save(s);
        return buildStatusPayload(s, false);
    }

    @Transactional
    public Map<String, Object> setRenderProfile(String profileRaw) {
        StudioSettings s = getOrCreateSettings();
        String rp = profileRaw != null ? profileRaw.trim().toUpperCase(Locale.ROOT) : "";
        if (!VALID_RENDER_PROFILES.contains(rp)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Render profile must be AUTO, TURBO, or QUALITY");
        }
        s.setCloudGpuRenderProfile(rp);
        s.setCloudGpuLastActionMsg("Render profile switched to " + rp + " (syncs live to Colab on next heartbeat)");
        s.setUpdatedAt(Instant.now());
        settingsRepository.save(s);
        broadcastRuntimeIfChanged(s, true);
        return buildStatusPayload(s, false);
    }

    /**
     * Safe read-only live render speed snapshot for ALL authenticated users (Motion & Flow chat timers).
     * Never exposes API keys, webhook URLs, or billing details.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getPublicRuntimeSnapshot() {
        StudioSettings s = settingsRepository.findById(StudioSettings.SINGLETON_ID).orElse(null);
        return buildPublicRuntimeSnapshot(s);
    }

    public Map<String, Object> buildPublicRuntimeSnapshot(StudioSettings s) {
        Instant now = Instant.now();
        boolean configured = s != null && isConfigured(s);
        boolean isColab = s != null && "COLAB_ULTRA_L4".equals(s.getCloudGpuProvider());
        boolean gpuOnline = configured && (isColab ? isColabLiveNow(s, now) : "ON".equalsIgnoreCase(s.getCloudGpuDesiredState()));
        String renderProfile = s != null ? s.getCloudGpuRenderProfile() : "AUTO";

        String gpuTier = "CPU";
        String gpuName = "Cloud VM CPU";
        int vramTotalGb = 0;
        String activeMode = "CPU_FAST";
        double speedMultiplier = 1.0;
        String state = "CPU_ONLY";
        int activeWorkers = 0;

        if (gpuOnline) {
            if (isColab) {
                List<ColabWorkerState> liveWorkers = getLiveColabWorkers(now);
                activeWorkers = Math.max(1, liveWorkers.size());
                ColabWorkerState primary = liveWorkers.isEmpty() ? null : liveWorkers.get(0);
                gpuTier = primary != null ? primary.tier() : detectColabTier(this.colabGpuName, this.colabVramTotalMb);
                if (liveWorkers.size() >= 2) {
                    String tiers = liveWorkers.stream().map(ColabWorkerState::tier).reduce((a, b) -> a + " + " + b).orElse(gpuTier);
                    gpuName = liveWorkers.size() + "× Colab GPUs (" + tiers + ")";
                    int sumVramMb = liveWorkers.stream().mapToInt(ColabWorkerState::vramTotalMb).sum();
                    vramTotalGb = sumVramMb > 0 ? (int) Math.round(sumVramMb / 1024.0) : liveWorkers.size() * 16;
                    boolean anyRendering = liveWorkers.stream().anyMatch(w -> "RENDERING".equalsIgnoreCase(w.state()) || w.activeJobLabel() != null);
                    state = anyRendering ? "RENDERING" : "IDLE";
                } else {
                    String rawName = primary != null ? primary.gpuName() : this.colabGpuName;
                    int rawVram = primary != null ? primary.vramTotalMb() : this.colabVramTotalMb;
                    gpuName = rawName != null && !rawName.isBlank() ? rawName : ("T4".equals(gpuTier) ? "Tesla T4" : "NVIDIA L4");
                    vramTotalGb = rawVram > 0 ? (int) Math.round(rawVram / 1024.0) : ("T4".equals(gpuTier) ? 15 : 24);
                    state = ("RENDERING".equalsIgnoreCase(s.getCloudGpuLastStatus()) || this.colabActiveJobLabel != null) ? "RENDERING" : "IDLE";
                }
                if ("QUALITY".equals(renderProfile)) {
                    activeMode = ("L4".equals(gpuTier) || "A100".equals(gpuTier)) ? "CYCLES_QUALITY" : "T4_QUALITY";
                } else {
                    activeMode = "T4".equals(gpuTier) ? "T4_TURBO" : ("A100".equals(gpuTier) ? "A100_TURBO" : "L4_TURBO");
                }
                if (liveWorkers.size() >= 2) {
                    double combined = 0.0;
                    for (int i = 0; i < liveWorkers.size(); i++) {
                        double m = computeSpeedMultiplier(liveWorkers.get(i).tier(), renderProfile);
                        combined += (i == 0 ? m : m * 0.85);
                    }
                    speedMultiplier = Math.round(combined * 10.0) / 10.0;
                } else {
                    speedMultiplier = computeSpeedMultiplier(gpuTier, renderProfile);
                }
            } else {
                activeWorkers = 1;
                gpuTier = "GPU";
                gpuName = s.getCloudGpuLabel();
                vramTotalGb = 24;
                state = "RUNNING".equalsIgnoreCase(s.getCloudGpuLastStatus()) ? "IDLE" : "RENDERING";
                activeMode = "QUALITY".equals(renderProfile) ? "CYCLES_QUALITY" : "L4_TURBO";
                speedMultiplier = computeSpeedMultiplier(gpuTier, renderProfile);
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("gpuOnline", gpuOnline);
        out.put("gpuTier", gpuTier);
        out.put("gpuName", gpuName);
        out.put("vramTotalGb", vramTotalGb);
        out.put("activeWorkers", activeWorkers);
        out.put("renderProfile", renderProfile);
        out.put("activeMode", activeMode);
        out.put("speedMultiplier", speedMultiplier);
        out.put("queueDepth", gpuOnline && isColab ? this.colabQueueDepth : 0);
        out.put("state", state);
        out.put("updatedAtEpochMs", now.toEpochMilli());
        return out;
    }

    private static double computeSpeedMultiplier(String gpuTier, String renderProfile) {
        String tier = gpuTier != null ? gpuTier.toUpperCase(Locale.ROOT) : "CPU";
        String profile = renderProfile != null ? renderProfile.toUpperCase(Locale.ROOT) : "AUTO";
        return switch (tier) {
            case "A100" -> switch (profile) {
                case "TURBO" -> 6.0;
                case "QUALITY" -> 3.8;
                default -> 5.2;
            };
            case "L4" -> switch (profile) {
                case "TURBO" -> 4.8;
                case "QUALITY" -> 3.0;
                default -> 4.2;
            };
            case "T4" -> switch (profile) {
                case "TURBO" -> 3.1;
                case "QUALITY" -> 1.9;
                default -> 2.6;
            };
            case "GPU" -> switch (profile) {
                case "TURBO" -> 4.0;
                case "QUALITY" -> 2.5;
                default -> 3.5;
            };
            default -> 1.0;
        };
    }

    private void broadcastRuntimeIfChanged(StudioSettings s, boolean force) {
        if (sseHubService == null) return;
        try {
            Map<String, Object> snap = buildPublicRuntimeSnapshot(s);
            String key = snap.get("gpuOnline") + "|" + snap.get("gpuTier") + "|" + snap.get("activeWorkers")
                    + "|" + snap.get("renderProfile") + "|" + snap.get("state") + "|" + snap.get("queueDepth");
            if (force || !key.equals(this.lastBroadcastRuntimeKey)) {
                this.lastBroadcastRuntimeKey = key;
                sseHubService.broadcastAll("gpu.runtime", snap);
            }
        } catch (Exception e) {
            log.debug("[cloud-gpu] Runtime SSE broadcast skipped: {}", e.getMessage());
        }
    }

    /**
     * Fast 20s heartbeat-staleness detector so if Colab GPU disconnects silently mid-render,
     * all open Motion Studio & Google Flow chat timers automatically switch to CPU Mode ETA!
     */
    @Scheduled(fixedDelay = 20_000L, initialDelay = 25_000L)
    public void monitorRuntimeTransitions() {
        try {
            StudioSettings s = settingsRepository.findById(StudioSettings.SINGLETON_ID).orElse(null);
            if (s != null) {
                broadcastRuntimeIfChanged(s, false);
            }
        } catch (Exception ignored) {
            // non-fatal
        }
    }

    /**
     * 1-Click T4 <-> L4 Colab GPU Tier Switcher:
     *  - If Colab is currently online on a DIFFERENT tier, queues remote STOP (zero double units!)
     *    and returns the target pre-configured notebook URL so Admin just clicks Run all.
     *  - If Colab is sleeping or already on the target tier, arms CONTINUE and returns launchUrl.
     */
    @Transactional
    public Map<String, Object> switchColabTier(String targetTierRaw, boolean force) {
        StudioSettings s = getOrCreateSettings();
        if (!"COLAB_ULTRA_L4".equals(s.getCloudGpuProvider())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Tier switching is only available for Google Colab Ultra.");
        }
        String tier = targetTierRaw != null ? targetTierRaw.trim().toUpperCase(Locale.ROOT) : "";
        if (!"T4".equals(tier) && !"L4".equals(tier)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "targetTier must be T4 or L4");
        }

        String l4Url = s.getCloudGpuStartWebhookUrl() != null ? s.getCloudGpuStartWebhookUrl().trim() : "";
        String t4Url = s.getCloudGpuColabT4Url() != null ? s.getCloudGpuColabT4Url().trim() : "";
        String launchUrl = "T4".equals(tier) ? t4Url : l4Url;
        if (launchUrl.isBlank()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Save your separate Colab " + tier + " Notebook URL in Setup first."
            );
        }
        if ("T4".equals(tier) && !l4Url.isBlank() && launchUrl.equalsIgnoreCase(l4Url)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Colab T4 Notebook URL cannot be the same file as L4. Save a separate T4 notebook URL in Setup."
            );
        }

        Instant now = Instant.now();
        boolean colabLive = isColabLiveNow(s, now);
        String currentTier = colabLive ? detectColabTier(this.colabGpuName, this.colabVramTotalMb) : null;
        boolean switchingLiveTier = colabLive && currentTier != null && !currentTier.equalsIgnoreCase(tier);

        if (switchingLiveTier) {
            boolean busy = this.colabActiveJobLabel != null || this.colabQueueDepth > 0 || connectorHubService.getActiveTurnCount() > 0;
            if (busy && !force) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Active render running on " + currentTier + ". Wait for finish or confirm Force Switch to " + tier + "."
                );
            }
            this.colabPendingCommand = force ? "STOP_NOW" : "STOP_AFTER_CURRENT";
            this.colabStopTargetTier = currentTier;
            this.colabStopRequestedAt = now;
            s.setCloudGpuLastActionMsg("Switching " + currentTier + " -> " + tier + ": sent remote STOP to old " + currentTier + " & opened " + tier + " notebook");
        } else {
            this.colabPendingCommand = "CONTINUE";
            this.colabStopTargetTier = null;
            this.colabStopRequestedAt = null;
            s.setCloudGpuLastActionMsg("Opened Colab " + tier + " notebook — click Runtime -> Run all");
        }

        s.setUpdatedAt(now);
        settingsRepository.save(s);

        Map<String, Object> payload = buildStatusPayload(s, false);
        payload.put("targetTier", tier);
        payload.put("launchUrl", launchUrl);
        payload.put("switchedFromTier", switchingLiveTier ? currentTier : null);
        return payload;
    }

    private boolean isColabLiveNow(StudioSettings s, Instant now) {
        if (!"COLAB_ULTRA_L4".equals(s.getCloudGpuProvider())) {
            return false;
        }
        if (!getLiveColabWorkers(now).isEmpty()) {
            return true;
        }
        if (this.colabLastHeartbeatAt == null) {
            return false;
        }
        long ageSec = Math.max(0L, Duration.between(this.colabLastHeartbeatAt, now).getSeconds());
        return ageSec <= COLAB_HEARTBEAT_STALE_SECONDS
                && ("RUNNING".equalsIgnoreCase(s.getCloudGpuLastStatus())
                    || "RENDERING".equalsIgnoreCase(s.getCloudGpuLastStatus()));
    }

    private static int tierPriority(String tier) {
        if ("A100".equalsIgnoreCase(tier)) return 0;
        if ("L4".equalsIgnoreCase(tier)) return 1;
        if ("T4".equalsIgnoreCase(tier)) return 2;
        return 3;
    }

    private List<ColabWorkerState> getLiveColabWorkers(Instant now) {
        List<ColabWorkerState> live = new ArrayList<>();
        for (Map.Entry<String, ColabWorkerState> e : this.colabWorkers.entrySet()) {
            ColabWorkerState w = e.getValue();
            if (w == null || w.lastHeartbeatAt() == null) {
                this.colabWorkers.remove(e.getKey());
                continue;
            }
            long ageSec = Math.max(0L, Duration.between(w.lastHeartbeatAt(), now).getSeconds());
            if (ageSec > COLAB_HEARTBEAT_STALE_SECONDS
                    || "SLEEPING".equalsIgnoreCase(w.state())
                    || "STOPPED".equalsIgnoreCase(w.state())) {
                this.colabWorkers.remove(e.getKey());
            } else {
                live.add(w);
            }
        }
        live.sort(Comparator.comparingInt((ColabWorkerState w) -> tierPriority(w.tier()))
                .thenComparing(ColabWorkerState::workerId));
        return live;
    }

    private static String detectColabTier(String gpuName, int vramMb) {
        String upper = gpuName != null ? gpuName.toUpperCase(Locale.ROOT) : "";
        if (upper.contains("A100") || vramMb >= 38000) return "A100";
        if (upper.contains("L4") || vramMb >= 20000) return "L4";
        if (upper.contains("T4") || (vramMb >= 12000 && vramMb < 20000)) return "T4";
        return "GPU";
    }

    @Transactional
    public Map<String, Object> startGpu(String reason) {
        StudioSettings s = getOrCreateSettings();
        if (!isConfigured(s)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Configure Cloud GPU Provider (RunPod, Vast.ai, or HTTPS Webhook) + credentials first."
            );
        }
        try {
            String providerMsg = invokeProviderPower(s, true);
            Instant now = Instant.now();
            s.setCloudGpuDesiredState("ON");
            s.setCloudGpuLastStatus("RUNNING");
            if (s.getCloudGpuStartedAt() == null) {
                s.setCloudGpuStartedAt(now);
            }
            s.setCloudGpuLastActivityAt(now);
            s.setCloudGpuLastActionMsg(truncate(reason + " • " + providerMsg, 250));
            s.setUpdatedAt(now);
            settingsRepository.save(s);
            broadcastRuntimeIfChanged(s, true);
            log.info("[cloud-gpu] ON ({}) -> {}", s.getCloudGpuProvider(), providerMsg);
            return buildStatusPayload(s, false);
        } catch (ResponseStatusException rse) {
            throw rse;
        } catch (Exception e) {
            s.setCloudGpuLastStatus("ERROR");
            s.setCloudGpuLastActionMsg(truncate("Start failed: " + e.getMessage(), 250));
            s.setUpdatedAt(Instant.now());
            settingsRepository.save(s);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Failed to start Cloud GPU: " + e.getMessage());
        }
    }

    @Transactional
    public Map<String, Object> stopGpu(boolean force, String reason) {
        StudioSettings s = getOrCreateSettings();
        if (!isConfigured(s)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cloud GPU is not configured.");
        }
        int activeTurns = connectorHubService.getActiveTurnCount();
        if (activeTurns > 0 && !force) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    activeTurns + " active render/chat turn(s) running right now. Wait for finish or confirm Force Stop."
            );
        }
        try {
            String providerMsg = invokeProviderPower(s, false);
            Instant now = Instant.now();
            if (s.getCloudGpuStartedAt() != null) {
                long elapsedSec = Math.max(0L, Duration.between(s.getCloudGpuStartedAt(), now).getSeconds());
                s.setCloudGpuTotalSecondsUsed(s.getCloudGpuTotalSecondsUsed() + elapsedSec);
            }
            s.setCloudGpuDesiredState("OFF");
            s.setCloudGpuLastStatus("STOPPED");
            s.setCloudGpuStartedAt(null);
            s.setCloudGpuAutoStopPaused(false);
            s.setCloudGpuAutoStopPausedUntil(null);
            s.setCloudGpuLastActionMsg(truncate(reason + " • " + providerMsg, 250));
            s.setUpdatedAt(now);
            settingsRepository.save(s);
            broadcastRuntimeIfChanged(s, true);
            log.info("[cloud-gpu] OFF ({}) -> {}", s.getCloudGpuProvider(), providerMsg);
            return buildStatusPayload(s, false);
        } catch (ResponseStatusException rse) {
            throw rse;
        } catch (Exception e) {
            s.setCloudGpuLastStatus("ERROR");
            s.setCloudGpuLastActionMsg(truncate("Stop failed: " + e.getMessage(), 250));
            s.setUpdatedAt(Instant.now());
            settingsRepository.save(s);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Failed to stop Cloud GPU: " + e.getMessage());
        }
    }

    /**
     * No-Waste Watchdog: runs every 60s.
     *  - If Admin enabled the 1-hour Auto-Stop Pause window, keeps the GPU awake until that window
     *    expires, then automatically powers OFF the GPU once idle (re-enabling normal Auto-Stop).
     *  - If any chat/video turn is active, refreshes lastActivityAt so active renders are NEVER interrupted.
     *  - Otherwise, if idle for >= autoStopMinutes with 0 active turns, automatically powers OFF the Cloud GPU!
     */
    @Scheduled(fixedDelay = 60_000L, initialDelay = 45_000L)
    public void enforceIdleAutoStop() {
        try {
            StudioSettings s = settingsRepository.findById(StudioSettings.SINGLETON_ID).orElse(null);
            if (s == null || !isConfigured(s)) return;
            if (!"ON".equalsIgnoreCase(s.getCloudGpuDesiredState())) return;

            int autoMins = s.getCloudGpuAutoStopMinutes();
            int activeTurns = connectorHubService.getActiveTurnCount();
            boolean colabBusy = "COLAB_ULTRA_L4".equals(s.getCloudGpuProvider())
                    && (this.colabActiveJobLabel != null || this.colabQueueDepth > 0);
            Instant now = Instant.now();
            Instant pausedUntil = s.getCloudGpuAutoStopPausedUntil();

            // 1. Auto-Stop is PAUSED (indefinite until Admin clicks Resume, or active timed hold) -> NEVER auto-stop!
            if (isAutoStopPausedNow(s, now)) {
                if (activeTurns > 0 || colabBusy) {
                    s.setCloudGpuLastActivityAt(now);
                    s.setUpdatedAt(now);
                    settingsRepository.save(s);
                }
                return;
            }

            // 2. Timed Auto-Stop pause expired -> auto-power OFF as soon as no render is active!
            if (pausedUntil != null && !now.isBefore(pausedUntil)) {
                s.setCloudGpuAutoStopPaused(false);
                s.setCloudGpuAutoStopPausedUntil(null);
                if (activeTurns > 0 || colabBusy) {
                    // Finish active render safely, then normal Auto-Stop resumes
                    s.setCloudGpuLastActivityAt(now);
                    s.setCloudGpuLastActionMsg("1-hour Auto-Stop hold ended (finishing active render first)");
                    s.setUpdatedAt(now);
                    settingsRepository.save(s);
                    return;
                }
                s.setUpdatedAt(now);
                settingsRepository.save(s);
                log.info("[cloud-gpu] 1-hour Auto-Stop pause expired with 0 active renders — powering OFF Cloud GPU.");
                stopGpu(true, "1-hour Auto-Stop pause expired — powered off automatically");
                return;
            }

            if (activeTurns > 0 || colabBusy) {
                s.setCloudGpuLastActivityAt(now);
                s.setUpdatedAt(now);
                settingsRepository.save(s);
                return;
            }

            if (autoMins <= 0) return;

            Instant refTime = s.getCloudGpuLastActivityAt() != null
                    ? s.getCloudGpuLastActivityAt()
                    : (s.getCloudGpuStartedAt() != null ? s.getCloudGpuStartedAt() : now);
            long idleMins = Duration.between(refTime, now).toMinutes();
            if (idleMins >= autoMins) {
                log.info("[cloud-gpu] Auto-stopping idle Cloud GPU after {}m (limit={}m, activeTurns=0)", idleMins, autoMins);
                stopGpu(true, "Auto-stopped after " + idleMins + "m idle (0 active turns)");
            }
        } catch (Exception e) {
            log.warn("[cloud-gpu] Auto-stop watchdog notice: {}", e.getMessage());
        }
    }

    @Transactional
    public Map<String, Object> recordColabHeartbeat(String headerToken, Map<String, Object> body) {
        StudioSettings s = getOrCreateSettings();
        if (!"COLAB_ULTRA_L4".equals(s.getCloudGpuProvider())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Cloud GPU provider is not configured as COLAB_ULTRA_L4");
        }
        String expectedToken = decryptKeyOrNull(s);
        if (expectedToken == null || expectedToken.isBlank() || headerToken == null || headerToken.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing or invalid Colab GPU heartbeat token");
        }
        if (!MessageDigest.isEqual(
                expectedToken.trim().getBytes(StandardCharsets.UTF_8),
                headerToken.trim().getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid Colab GPU heartbeat token");
        }

        Map<String, Object> safeBody = body != null ? body : Map.of();
        String workerIdRaw = safeBody.get("workerId") != null ? String.valueOf(safeBody.get("workerId")).trim() : "";
        String workerId = workerIdRaw.isBlank() ? "default" : truncate(workerIdRaw, 64);
        String state = String.valueOf(safeBody.getOrDefault("state", "IDLE")).trim().toUpperCase(Locale.ROOT);
        String gpuNameRaw = String.valueOf(safeBody.getOrDefault("gpuName", "NVIDIA L4")).trim();
        String gpuName = gpuNameRaw.isBlank() ? "NVIDIA L4" : truncate(gpuNameRaw, 80);
        int vramMb = parseIntSafe(safeBody.get("vramTotalMb"), 0);
        int vramUsedMb = parseIntSafe(safeBody.get("vramUsedMb"), 0);
        int utilPct = parseIntSafe(safeBody.get("utilizationPct"), 0);
        int queueDepth = parseIntSafe(safeBody.get("queueDepth"), 0);
        int completed = parseIntSafe(safeBody.get("completedJobs"), 0);
        String activeLabel = safeBody.get("activeJobLabel") != null ? String.valueOf(safeBody.get("activeJobLabel")).trim() : null;
        if (activeLabel != null && activeLabel.isBlank()) activeLabel = null;
        if (activeLabel != null) activeLabel = truncate(activeLabel, 96);

        Instant now = Instant.now();
        String tierLabel = detectColabTier(gpuName, vramMb);
        int uptimeSec = parseIntSafe(safeBody.get("uptimeSec"), -1);
        boolean freshBoot = Boolean.TRUE.equals(safeBody.get("freshBoot")) || (uptimeSec >= 0 && uptimeSec < 20);

        String commandToReturn = this.colabPendingCommand != null ? this.colabPendingCommand : "CONTINUE";

        if ("SLEEPING".equals(state) || "STOPPED".equals(state)) {
            this.colabWorkers.remove(workerId);
            List<ColabWorkerState> remaining = getLiveColabWorkers(now);
            if (remaining.isEmpty()) {
                this.colabLastHeartbeatAt = now;
                this.colabActiveJobLabel = null;
                this.colabQueueDepth = queueDepth;
                if (s.getCloudGpuStartedAt() != null) {
                    long elapsedSec = Math.max(0L, Duration.between(s.getCloudGpuStartedAt(), now).getSeconds());
                    s.setCloudGpuTotalSecondsUsed(s.getCloudGpuTotalSecondsUsed() + elapsedSec);
                }
                s.setCloudGpuDesiredState("OFF");
                s.setCloudGpuLastStatus("STOPPED");
                s.setCloudGpuStartedAt(null);
                s.setCloudGpuAutoStopPaused(false);
                s.setCloudGpuAutoStopPausedUntil(null);
                String stopReason = String.valueOf(safeBody.getOrDefault("stopReason", "Colab " + tierLabel + " unassigned (0 units used)")).trim();
                s.setCloudGpuLastActionMsg(truncate("Colab Ultra " + tierLabel + " sleeping • " + stopReason, 250));
                this.colabPendingCommand = "CONTINUE";
                this.colabStopTargetTier = null;
                this.colabStopRequestedAt = null;
            } else {
                // Another parallel GPU worker is STILL alive — keep the pool ONLINE!
                syncAggregatedColabTelemetry(remaining, now);
                if (this.colabStopTargetTier != null
                        && remaining.stream().noneMatch(w -> this.colabStopTargetTier.equalsIgnoreCase(w.tier()))) {
                    this.colabPendingCommand = "CONTINUE";
                    this.colabStopTargetTier = null;
                    this.colabStopRequestedAt = null;
                }
                boolean anyRendering = remaining.stream().anyMatch(w -> "RENDERING".equalsIgnoreCase(w.state()) || w.activeJobLabel() != null);
                s.setCloudGpuLastStatus(anyRendering ? "RENDERING" : "RUNNING");
                s.setCloudGpuLastActionMsg(truncate(
                        "Worker " + workerId + " slept • " + remaining.size() + " GPU(s) still online (" + this.colabGpuName + ")",
                        250
                ));
            }
            commandToReturn = "CONTINUE";
        } else {
            this.colabWorkers.put(workerId, new ColabWorkerState(
                    workerId,
                    gpuName,
                    tierLabel,
                    vramMb,
                    vramUsedMb,
                    utilPct,
                    queueDepth,
                    completed,
                    state,
                    activeLabel,
                    now
            ));
            List<ColabWorkerState> liveWorkers = getLiveColabWorkers(now);
            syncAggregatedColabTelemetry(liveWorkers, now);

            // Stale-STOP & tier-targeted STOP protection:
            //  - If STOP is targeted at a specific tier (e.g. switch T4 -> L4), ONLY return STOP to workers of that tier.
            //  - Never kill a brand-new runtime with an old STOP command from a previous dead/disconnected session.
            if ("STOP_AFTER_CURRENT".equals(commandToReturn) || "STOP_NOW".equals(commandToReturn)) {
                boolean wrongTier = this.colabStopTargetTier != null
                        && !this.colabStopTargetTier.equalsIgnoreCase(tierLabel);
                boolean bootedAfterStop = freshBoot
                        && this.colabStopRequestedAt != null
                        && Duration.between(this.colabStopRequestedAt, now).getSeconds() >= 15;
                if (wrongTier) {
                    boolean targetStillOnline = liveWorkers.stream()
                            .anyMatch(w -> this.colabStopTargetTier.equalsIgnoreCase(w.tier()));
                    if (!targetStillOnline) {
                        log.info("[cloud-gpu] Clearing stale {} meant for {} — new {} runtime is live (uptime={}s)",
                                commandToReturn, this.colabStopTargetTier, tierLabel, uptimeSec);
                        this.colabPendingCommand = "CONTINUE";
                        this.colabStopTargetTier = null;
                        this.colabStopRequestedAt = null;
                    }
                    commandToReturn = "CONTINUE";
                } else if (bootedAfterStop) {
                    log.info("[cloud-gpu] Clearing stale {} after fresh {} boot (uptime={}s)",
                            commandToReturn, tierLabel, uptimeSec);
                    this.colabPendingCommand = "CONTINUE";
                    this.colabStopTargetTier = null;
                    this.colabStopRequestedAt = null;
                    commandToReturn = "CONTINUE";
                }
            }

            boolean isRendering = liveWorkers.stream()
                    .anyMatch(w -> "RENDERING".equalsIgnoreCase(w.state()) || w.activeJobLabel() != null);
            if (!"STOP_AFTER_CURRENT".equals(commandToReturn) && !"STOP_NOW".equals(commandToReturn)) {
                s.setCloudGpuDesiredState("ON");
            }
            s.setCloudGpuLastStatus(isRendering ? "RENDERING" : "RUNNING");
            if (s.getCloudGpuStartedAt() == null) {
                s.setCloudGpuStartedAt(now);
            }
            if (isRendering || this.colabQueueDepth > 0) {
                s.setCloudGpuLastActivityAt(now);
            }
            if (liveWorkers.size() >= 2) {
                String tiers = liveWorkers.stream().map(ColabWorkerState::tier).reduce((a, b) -> a + " + " + b).orElse(tierLabel);
                int totalGb = (int) Math.round(this.colabVramTotalMb / 1024.0);
                String jobPart = this.colabActiveJobLabel != null ? " • Active: " + this.colabActiveJobLabel : " • Idle";
                s.setCloudGpuLastActionMsg(truncate(
                        liveWorkers.size() + "× GPUs LIVE (" + tiers + ", " + totalGb + "GB)" + jobPart
                                + " • Queue: " + this.colabQueueDepth + " • Done: " + this.colabCompletedJobs,
                        250
                ));
            } else {
                String vramLabel = vramMb > 0 ? " (" + Math.round(vramMb / 1024.0) + "GB VRAM)" : "";
                String jobPart = activeLabel != null ? " • Active: " + activeLabel : " • Idle";
                s.setCloudGpuLastActionMsg(truncate(
                        this.colabGpuName + vramLabel + jobPart + " • Queue: " + this.colabQueueDepth + " • Done: " + this.colabCompletedJobs,
                        250
                ));
            }
        }

        s.setUpdatedAt(now);
        settingsRepository.save(s);
        broadcastRuntimeIfChanged(s, false);

        Instant pausedUntil = s.getCloudGpuAutoStopPausedUntil();
        boolean autoStopPaused = isAutoStopPausedNow(s, now);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("command", commandToReturn);
        resp.put("autoStopPaused", autoStopPaused);
        resp.put("autoStopPausedUntilEpoch", (autoStopPaused && pausedUntil != null) ? pausedUntil.getEpochSecond() : null);
        resp.put("autoStopMinutes", s.getCloudGpuAutoStopMinutes());
        resp.put("renderProfile", s.getCloudGpuRenderProfile());
        resp.put("serverTime", now.toString());
        return resp;
    }

    private void syncAggregatedColabTelemetry(List<ColabWorkerState> liveWorkers, Instant now) {
        if (liveWorkers.isEmpty()) return;
        ColabWorkerState primary = liveWorkers.get(0);
        this.colabLastHeartbeatAt = now;
        this.colabGpuName = primary.gpuName();
        this.colabVramTotalMb = liveWorkers.stream().mapToInt(ColabWorkerState::vramTotalMb).sum();
        this.colabVramUsedMb = liveWorkers.stream().mapToInt(ColabWorkerState::vramUsedMb).sum();
        this.colabUtilizationPct = (int) Math.round(
                liveWorkers.stream().mapToInt(ColabWorkerState::utilizationPct).average().orElse(0.0)
        );
        this.colabQueueDepth = liveWorkers.stream().mapToInt(ColabWorkerState::queueDepth).max().orElse(0);
        this.colabCompletedJobs = liveWorkers.stream().mapToInt(ColabWorkerState::completedJobs).sum();
        this.colabActiveJobLabel = liveWorkers.stream()
                .map(ColabWorkerState::activeJobLabel)
                .filter(lbl -> lbl != null && !lbl.isBlank())
                .findFirst()
                .orElse(null);
    }

    private static int parseIntSafe(Object val, int fallback) {
        if (val == null) return fallback;
        if (val instanceof Number n) return n.intValue();
        try {
            return Integer.parseInt(String.valueOf(val).trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private boolean isConfigured(StudioSettings s) {
        String p = s.getCloudGpuProvider();
        if ("COLAB_ULTRA_L4".equals(p)) {
            return s.getCloudGpuStartWebhookUrl() != null && !s.getCloudGpuStartWebhookUrl().isBlank()
                    && s.getCloudGpuApiKeyEnc() != null && !s.getCloudGpuApiKeyEnc().isBlank();
        }
        if ("RUNPOD".equals(p) || "VASTAI".equals(p)) {
            return s.getCloudGpuInstanceId() != null && !s.getCloudGpuInstanceId().isBlank()
                    && s.getCloudGpuApiKeyEnc() != null && !s.getCloudGpuApiKeyEnc().isBlank();
        }
        if ("WEBHOOK".equals(p)) {
            return s.getCloudGpuStartWebhookUrl() != null && !s.getCloudGpuStartWebhookUrl().isBlank()
                    && s.getCloudGpuStopWebhookUrl() != null && !s.getCloudGpuStopWebhookUrl().isBlank();
        }
        return false;
    }

    private String decryptKeyOrNull(StudioSettings s) {
        if (s.getCloudGpuApiKeyEnc() == null || s.getCloudGpuApiKeyEnc().isBlank()) return null;
        return tokenCryptoService.decrypt(s.getCloudGpuApiKeyEnc());
    }

    private String invokeProviderPower(StudioSettings s, boolean turnOn) throws Exception {
        String provider = s.getCloudGpuProvider();
        String apiKey = decryptKeyOrNull(s);

        if ("COLAB_ULTRA_L4".equals(provider)) {
            if (turnOn) {
                this.colabPendingCommand = "CONTINUE";
                this.colabStopTargetTier = null;
                this.colabStopRequestedAt = null;
                return "Colab Ultra GPU armed — click Runtime -> Run all in Colab notebook (connects live via heartbeat)";
            } else {
                this.colabPendingCommand = "STOP_AFTER_CURRENT";
                this.colabStopTargetTier = null;
                this.colabStopRequestedAt = Instant.now();
                return "Sent STOP_AFTER_CURRENT to Colab Ultra GPU (finishes active render & calls runtime.unassign())";
            }
        }

        if ("RUNPOD".equals(provider)) {
            String podId = s.getCloudGpuInstanceId();
            String query = turnOn
                    ? "mutation($id: String!) { podResume(input: { podId: $id, gpuCount: 1 }) { id desiredStatus } }"
                    : "mutation($id: String!) { podStop(input: { podId: $id }) { id desiredStatus } }";
            String body = objectMapper.writeValueAsString(Map.of(
                    "query", query,
                    "variables", Map.of("id", podId)
            ));
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.runpod.io/graphql"))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(body))
                    .build();
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() < 200 || res.statusCode() >= 300) {
                throw new IllegalStateException("RunPod HTTP " + res.statusCode() + ": " + truncate(res.body(), 140));
            }
            JsonNode root = objectMapper.readTree(res.body());
            if (root.has("errors") && root.path("errors").isArray() && !root.path("errors").isEmpty()) {
                throw new IllegalStateException("RunPod API error: " + root.path("errors").get(0).path("message").asText("unknown"));
            }
            return "RunPod Pod " + podId + " -> " + (turnOn ? "RUNNING" : "STOPPED");
        }

        if ("VASTAI".equals(provider)) {
            String instId = s.getCloudGpuInstanceId();
            String body = objectMapper.writeValueAsString(Map.of("state", turnOn ? "running" : "stopped"));
            HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create("https://console.vast.ai/api/v0/instances/" + instId + "/"))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json")
                    .header("Authorization", "Bearer " + apiKey)
                    .PUT(HttpRequest.BodyPublishers.ofString(body))
                    .build();
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() < 200 || res.statusCode() >= 300) {
                throw new IllegalStateException("Vast.ai HTTP " + res.statusCode() + ": " + truncate(res.body(), 140));
            }
            return "Vast.ai Instance #" + instId + " -> " + (turnOn ? "running" : "stopped");
        }

        if ("WEBHOOK".equals(provider)) {
            String url = turnOn ? s.getCloudGpuStartWebhookUrl() : s.getCloudGpuStopWebhookUrl();
            validateHttpsWebhookUrl(url, turnOn ? "Start Webhook URL" : "Stop Webhook URL");
            String body = objectMapper.writeValueAsString(Map.of(
                    "action", turnOn ? "start" : "stop",
                    "instanceId", s.getCloudGpuInstanceId() != null ? s.getCloudGpuInstanceId() : "",
                    "label", s.getCloudGpuLabel(),
                    "source", "social-studio-admin",
                    "timestamp", Instant.now().toString()
            ));
            HttpRequest.Builder rb = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body));
            if (apiKey != null && !apiKey.isBlank()) {
                rb.header("Authorization", "Bearer " + apiKey);
            }
            HttpResponse<String> res = httpClient.send(rb.build(), HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() < 200 || res.statusCode() >= 300) {
                throw new IllegalStateException("Webhook HTTP " + res.statusCode() + ": " + truncate(res.body(), 140));
            }
            return "Webhook " + (turnOn ? "START" : "STOP") + " acknowledged (HTTP " + res.statusCode() + ")";
        }

        throw new IllegalStateException("Provider is NONE");
    }

    private void pollRemoteProviderStatus(StudioSettings s) {
        try {
            String provider = s.getCloudGpuProvider();
            String apiKey = decryptKeyOrNull(s);
            if ("COLAB_ULTRA_L4".equals(provider)) {
                Instant now = Instant.now();
                boolean fresh = isColabLiveNow(s, now);
                if (!fresh) {
                    if (s.getCloudGpuStartedAt() != null) {
                        long elapsedSec = Math.max(0L, Duration.between(s.getCloudGpuStartedAt(), now).getSeconds());
                        s.setCloudGpuTotalSecondsUsed(s.getCloudGpuTotalSecondsUsed() + elapsedSec);
                    }
                    s.setCloudGpuDesiredState("OFF");
                    s.setCloudGpuLastStatus("STOPPED");
                    s.setCloudGpuStartedAt(null);
                    s.setCloudGpuLastActionMsg("Colab Ultra L4 sleeping (0 Ultra Compute Units used)");
                }
                return;
            }
            if ("RUNPOD".equals(provider) && apiKey != null) {
                String body = objectMapper.writeValueAsString(Map.of(
                        "query", "query($id: String!) { pod(input: { podId: $id }) { id desiredStatus runtime { uptimeInSeconds } } }",
                        "variables", Map.of("id", s.getCloudGpuInstanceId())
                ));
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create("https://api.runpod.io/graphql"))
                        .timeout(Duration.ofSeconds(10))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + apiKey)
                        .POST(HttpRequest.BodyPublishers.ofString(body))
                        .build();
                HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() >= 200 && res.statusCode() < 300) {
                    JsonNode pod = objectMapper.readTree(res.body()).path("data").path("pod");
                    String desired = pod.path("desiredStatus").asText("");
                    if ("RUNNING".equalsIgnoreCase(desired)) {
                        s.setCloudGpuLastStatus("RUNNING");
                        s.setCloudGpuDesiredState("ON");
                        if (s.getCloudGpuStartedAt() == null) s.setCloudGpuStartedAt(Instant.now());
                    } else if (!desired.isBlank()) {
                        s.setCloudGpuLastStatus("STOPPED");
                        s.setCloudGpuDesiredState("OFF");
                        s.setCloudGpuStartedAt(null);
                    }
                    s.setCloudGpuLastActionMsg("Live RunPod status: " + (desired.isBlank() ? "UNKNOWN" : desired));
                }
            } else if ("VASTAI".equals(provider) && apiKey != null) {
                HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create("https://console.vast.ai/api/v0/instances/" + s.getCloudGpuInstanceId() + "/"))
                        .timeout(Duration.ofSeconds(10))
                        .header("Accept", "application/json")
                        .header("Authorization", "Bearer " + apiKey)
                        .GET()
                        .build();
                HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() >= 200 && res.statusCode() < 300) {
                    JsonNode inst = objectMapper.readTree(res.body()).path("instances");
                    String actual = inst.path("actual_status").asText(inst.path("cur_state").asText(""));
                    if ("running".equalsIgnoreCase(actual) || "loading".equalsIgnoreCase(actual)) {
                        s.setCloudGpuLastStatus("running".equalsIgnoreCase(actual) ? "RUNNING" : "STARTING");
                        s.setCloudGpuDesiredState("ON");
                        if (s.getCloudGpuStartedAt() == null) s.setCloudGpuStartedAt(Instant.now());
                    } else if (!actual.isBlank()) {
                        s.setCloudGpuLastStatus("STOPPED");
                        s.setCloudGpuDesiredState("OFF");
                        s.setCloudGpuStartedAt(null);
                    }
                    s.setCloudGpuLastActionMsg("Live Vast.ai status: " + (actual.isBlank() ? "UNKNOWN" : actual));
                }
            }
        } catch (Exception e) {
            log.warn("[cloud-gpu] Live status poll failed: {}", e.getMessage());
            s.setCloudGpuLastActionMsg(truncate("Status check error: " + e.getMessage(), 250));
        }
    }

    private Map<String, Object> buildStatusPayload(StudioSettings s, boolean livePolled) {
        boolean configured = isConfigured(s);
        Instant now = Instant.now();
        boolean isColab = "COLAB_ULTRA_L4".equals(s.getCloudGpuProvider());
        List<ColabWorkerState> liveColabWorkers = isColab ? getLiveColabWorkers(now) : List.of();
        Long colabHeartbeatAgeSec = (isColab && this.colabLastHeartbeatAt != null)
                ? Math.max(0L, Duration.between(this.colabLastHeartbeatAt, now).getSeconds())
                : null;
        boolean colabLive = isColab && isColabLiveNow(s, now);
        List<Map<String, Object>> colabWorkerDtos = new ArrayList<>();
        for (ColabWorkerState w : liveColabWorkers) {
            Map<String, Object> wm = new LinkedHashMap<>();
            wm.put("workerId", w.workerId());
            wm.put("gpuName", w.gpuName());
            wm.put("gpuTier", w.tier());
            wm.put("vramTotalMb", w.vramTotalMb());
            wm.put("vramUsedMb", w.vramUsedMb());
            wm.put("utilizationPct", w.utilizationPct());
            wm.put("state", w.state());
            wm.put("activeJobLabel", w.activeJobLabel());
            wm.put("completedJobs", w.completedJobs());
            wm.put("heartbeatAgeSec", Math.max(0L, Duration.between(w.lastHeartbeatAt(), now).getSeconds()));
            colabWorkerDtos.add(wm);
        }
        int colabActiveWorkers = colabLive ? Math.max(1, liveColabWorkers.size()) : 0;
        int colabTotalVramMb = liveColabWorkers.isEmpty()
                ? this.colabVramTotalMb
                : liveColabWorkers.stream().mapToInt(ColabWorkerState::vramTotalMb).sum();
        boolean isOn = configured && (isColab ? colabLive : "ON".equalsIgnoreCase(s.getCloudGpuDesiredState()));
        String effectiveStatus = !configured
                ? "UNCONFIGURED"
                : (isColab && !colabLive ? "STOPPED" : s.getCloudGpuLastStatus());
        long currentSessionSec = (isOn && s.getCloudGpuStartedAt() != null)
                ? Math.max(0L, Duration.between(s.getCloudGpuStartedAt(), now).getSeconds())
                : 0L;
        long totalSec = s.getCloudGpuTotalSecondsUsed() + currentSessionSec;
        double rate = s.getCloudGpuHourlyRateInr();
        double sessionCostInr = Math.round((currentSessionSec / 3600.0) * rate * 100.0) / 100.0;
        double totalCostInr = Math.round((totalSec / 3600.0) * rate * 100.0) / 100.0;

        int activeTurns = connectorHubService.getActiveTurnCount();
        ConnectorHubService.ConnectorStatusDto conn = connectorHubService.getStatus();

        Instant pausedUntil = s.getCloudGpuAutoStopPausedUntil();
        boolean autoStopPaused = isAutoStopPausedNow(s, now);
        Long autoStopPausedRemainingSeconds = (autoStopPaused && pausedUntil != null)
                ? Math.max(0L, Duration.between(now, pausedUntil).getSeconds())
                : null;

        Long autoStopInSeconds = null;
        if (isOn) {
            if (autoStopPaused) {
                autoStopInSeconds = autoStopPausedRemainingSeconds;
            } else if (s.getCloudGpuAutoStopMinutes() > 0 && activeTurns == 0) {
                Instant ref = s.getCloudGpuLastActivityAt() != null ? s.getCloudGpuLastActivityAt() : s.getCloudGpuStartedAt();
                if (ref != null) {
                    long rem = (s.getCloudGpuAutoStopMinutes() * 60L) - Duration.between(ref, now).getSeconds();
                    autoStopInSeconds = Math.max(0L, rem);
                }
            }
        }

        String colabTier = colabLive
                ? (!liveColabWorkers.isEmpty() ? liveColabWorkers.get(0).tier() : detectColabTier(this.colabGpuName, this.colabVramTotalMb))
                : null;
        String renderProfile = s.getCloudGpuRenderProfile();
        String colabActiveMode = null;
        String colabEstUnitsPerHr = null;
        if (colabTier != null) {
            if ("QUALITY".equals(renderProfile)) {
                colabActiveMode = "L4".equals(colabTier) || "A100".equals(colabTier) ? "CYCLES_QUALITY" : "T4_QUALITY";
            } else {
                colabActiveMode = "L4".equals(colabTier) || "A100".equals(colabTier) ? "L4_TURBO" : "T4_TURBO";
            }
            if (liveColabWorkers.size() >= 2) {
                double estSum = liveColabWorkers.stream()
                        .mapToDouble(w -> "T4".equals(w.tier()) ? 1.32 : ("A100".equals(w.tier()) ? 11.0 : 2.73))
                        .sum();
                colabEstUnitsPerHr = String.format(Locale.ROOT, "~%.1f u/hr (%d× GPUs)", estSum, liveColabWorkers.size());
            } else {
                colabEstUnitsPerHr = "T4".equals(colabTier) ? "~1.32 u/hr" : ("A100".equals(colabTier) ? "~11 u/hr" : "~2.0–4.8 u/hr");
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("configured", configured);
        out.put("provider", s.getCloudGpuProvider());
        out.put("instanceId", s.getCloudGpuInstanceId());
        out.put("label", s.getCloudGpuLabel());
        out.put("apiKeySet", s.getCloudGpuApiKeyEnc() != null && !s.getCloudGpuApiKeyEnc().isBlank());
        out.put("apiKeyHint", s.getCloudGpuApiKeyHint());
        out.put("startWebhookUrl", s.getCloudGpuStartWebhookUrl());
        out.put("stopWebhookUrl", s.getCloudGpuStopWebhookUrl());
        out.put("colabT4NotebookUrl", s.getCloudGpuColabT4Url());
        out.put("renderProfile", renderProfile);
        out.put("hourlyRateInr", rate);
        out.put("autoStopMinutes", s.getCloudGpuAutoStopMinutes());
        out.put("autoStopPaused", autoStopPaused);
        out.put("autoStopPausedUntil", (autoStopPaused && pausedUntil != null) ? pausedUntil.toString() : null);
        out.put("autoStopPausedRemainingSeconds", autoStopPausedRemainingSeconds);
        out.put("desiredState", isOn ? "ON" : "OFF");
        out.put("status", effectiveStatus);
        out.put("colabLive", colabLive);
        out.put("colabActiveWorkers", colabActiveWorkers);
        out.put("colabTotalVramMb", colabTotalVramMb);
        out.put("colabWorkers", colabWorkerDtos);
        out.put("colabHeartbeatAgeSec", colabHeartbeatAgeSec);
        out.put("colabGpuName", this.colabGpuName);
        out.put("colabGpuTier", colabTier);
        out.put("colabActiveMode", colabActiveMode);
        out.put("colabEstUnitsPerHr", colabEstUnitsPerHr);
        out.put("colabVramTotalMb", this.colabVramTotalMb);
        out.put("colabVramUsedMb", this.colabVramUsedMb);
        out.put("colabUtilizationPct", this.colabUtilizationPct);
        out.put("colabQueueDepth", this.colabQueueDepth);
        out.put("colabCompletedJobs", this.colabCompletedJobs);
        out.put("colabActiveJobLabel", this.colabActiveJobLabel);
        out.put("colabPendingCommand", this.colabPendingCommand);
        out.put("startedAt", s.getCloudGpuStartedAt() != null ? s.getCloudGpuStartedAt().toString() : null);
        out.put("currentSessionSeconds", currentSessionSec);
        out.put("totalSecondsUsed", totalSec);
        out.put("estimatedSessionCostInr", sessionCostInr);
        out.put("estimatedTotalCostInr", totalCostInr);
        out.put("autoStopInSeconds", autoStopInSeconds);
        out.put("activeTurns", activeTurns);
        out.put("workerOnline", conn.online());
        out.put("workerPcName", conn.pcName());
        out.put("lastActionMsg", s.getCloudGpuLastActionMsg());
        out.put("livePolled", livePolled);
        return out;
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 3) + "...";
    }
}
