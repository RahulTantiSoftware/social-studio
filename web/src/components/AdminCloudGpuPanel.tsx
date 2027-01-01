"use client";

import { useEffect, useState } from "react";
import {
  adminCloudGpuApi,
  AdminCloudGpuStatusDto,
  CloudGpuProvider,
  CloudGpuRenderProfile,
} from "@/lib/api";
import {
  Cpu,
  Power,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Clock,
  IndianRupee,
  AlertTriangle,
  Loader2,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Wifi,
  WifiOff,
  ExternalLink,
  Zap,
  Rocket,
  Gauge,
  Plus,
  Copy,
  Check,
} from "lucide-react";

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${s}s`;
}

export function AdminCloudGpuPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<AdminCloudGpuStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyPower, setBusyPower] = useState(false);
  const [busyRefresh, setBusyRefresh] = useState(false);
  const [busyAutoStop, setBusyAutoStop] = useState(false);
  const [busyTier, setBusyTier] = useState<"T4" | "L4" | null>(null);
  const [busyProfile, setBusyProfile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [forceStopPrompt, setForceStopPrompt] = useState<string | null>(null);
  const [forceSwitchTarget, setForceSwitchTarget] = useState<"T4" | "L4" | null>(null);
  const [lastLaunchUrl, setLastLaunchUrl] = useState<string | null>(null);
  const [copiedLaunchUrl, setCopiedLaunchUrl] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form fields
  const [provider, setProvider] = useState<CloudGpuProvider>("COLAB_ULTRA_L4");
  const [label, setLabel] = useState("Google Colab Ultra GPU");
  const [instanceId, setInstanceId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [startWebhookUrl, setStartWebhookUrl] = useState("");
  const [colabT4NotebookUrl, setColabT4NotebookUrl] = useState("");
  const [stopWebhookUrl, setStopWebhookUrl] = useState("");
  const [hourlyRateInr, setHourlyRateInr] = useState("0");
  const [autoStopMinutes, setAutoStopMinutes] = useState("60");

  function syncForm(d: AdminCloudGpuStatusDto) {
    setProvider(d.provider === "NONE" ? "COLAB_ULTRA_L4" : d.provider);
    setLabel(d.label || "Google Colab Ultra GPU");
    setInstanceId(d.instanceId || "");
    setStartWebhookUrl(d.startWebhookUrl || "");
    setColabT4NotebookUrl(d.colabT4NotebookUrl || "");
    setStopWebhookUrl(d.stopWebhookUrl || "");
    setHourlyRateInr(String(d.hourlyRateInr ?? (d.provider === "COLAB_ULTRA_L4" ? 0 : 12)));
    setAutoStopMinutes(String(d.autoStopMinutes ?? 60));
  }

  async function loadStatus(live = false) {
    if (live) setBusyRefresh(true);
    try {
      const res = await adminCloudGpuApi.status(live);
      setData(res);
      if (!configOpen) syncForm(res);
      if (live) {
        setNotice(res.lastActionMsg || "Synced live Cloud GPU status.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Cloud GPU status");
    } finally {
      setLoading(false);
      setBusyRefresh(false);
    }
  }

  useEffect(() => {
    loadStatus(false);
    // Refresh uptime/auto-stop countdown every 20s while panel is open
    const id = setInterval(() => {
      adminCloudGpuApi
        .status(false)
        .then((res) => setData(res))
        .catch(() => {});
    }, 20000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  async function handlePower(target: "ON" | "OFF", force = false) {
    setBusyPower(true);
    setError(null);
    setNotice(null);
    setForceStopPrompt(null);
    try {
      const isColabLaunch = target === "ON" && data?.provider === "COLAB_ULTRA_L4";
      if (isColabLaunch && data?.startWebhookUrl) {
        window.open(data.startWebhookUrl, "_blank", "noopener,noreferrer");
      }
      const res = await adminCloudGpuApi.setPower(target, force);
      setData(res);
      setNotice(
        isColabLaunch
          ? "Opened Colab Ultra L4 notebook — click Runtime -> Run all (auto-connects & auto-sleeps when idle)."
          : target === "ON"
            ? `Cloud GPU turned ON (${res.label}). Worker will connect within ~30–60s.`
            : data?.provider === "COLAB_ULTRA_L4"
              ? "Sent remote STOP signal to Colab Ultra L4 — will finish active render and call runtime.unassign() (0 units used)."
              : `Cloud GPU turned OFF — zero billing while stopped.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Power toggle failed";
      if (target === "OFF" && !force && /active render|force stop/i.test(msg)) {
        setForceStopPrompt(msg);
      } else {
        setError(msg);
      }
    } finally {
      setBusyPower(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminCloudGpuApi.updateConfig({
        provider,
        label: label.trim(),
        instanceId: instanceId.trim(),
        apiKey: apiKey.trim() || undefined,
        startWebhookUrl:
          provider === "WEBHOOK" || provider === "COLAB_ULTRA_L4"
            ? startWebhookUrl.trim()
            : undefined,
        colabT4NotebookUrl:
          provider === "COLAB_ULTRA_L4" ? colabT4NotebookUrl.trim() : undefined,
        stopWebhookUrl: provider === "WEBHOOK" ? stopWebhookUrl.trim() : undefined,
        hourlyRateInr: provider === "COLAB_ULTRA_L4" ? 0 : Number(hourlyRateInr) || 0,
        autoStopMinutes: Number(autoStopMinutes) || 0,
      });
      setData(res);
      setApiKey("");
      setConfigOpen(false);
      setNotice(`Saved ${res.provider} Cloud GPU settings (API key AES-256 encrypted).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save Cloud GPU settings");
    } finally {
      setSaving(false);
    }
  }

  async function handleClearKey() {
    setSaving(true);
    setError(null);
    try {
      const res = await adminCloudGpuApi.updateConfig({ clearApiKey: true });
      setData(res);
      setApiKey("");
      setNotice("Cleared stored Cloud GPU API key.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear API key");
    } finally {
      setSaving(false);
    }
  }

  async function handleResetUsage() {
    setError(null);
    try {
      const res = await adminCloudGpuApi.resetUsage();
      setData(res);
      setNotice("Reset Cloud GPU usage counter to ₹0.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset usage");
    }
  }

  async function handleToggleAutoStopPause() {
    if (!data?.configured) return;
    const currentlyPaused = Boolean(data.autoStopPaused);
    setBusyAutoStop(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminCloudGpuApi.setAutoStopPause(!currentlyPaused);
      setData(res);
      setNotice(
        !currentlyPaused
          ? "Auto-Stop PAUSED — GPU will stay ON until you click Resume (or Stop)."
          : `Auto-Stop ON — GPU will turn OFF automatically after ${res.autoStopMinutes}m idle.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle Auto-Stop pause");
    } finally {
      setBusyAutoStop(false);
    }
  }

  async function handleSwitchTier(targetTier: "T4" | "L4", force = false) {
    if (!data?.configured) return;
    const expectedUrl =
      targetTier === "T4"
        ? (data.colabT4NotebookUrl || "").trim()
        : (data.startWebhookUrl || "").trim();
    const otherUrl =
      targetTier === "T4"
        ? (data.startWebhookUrl || "").trim()
        : (data.colabT4NotebookUrl || "").trim();
    if (!expectedUrl || (targetTier === "T4" && otherUrl && expectedUrl.toLowerCase() === otherUrl.toLowerCase())) {
      syncForm(data);
      setConfigOpen(true);
      setNotice(null);
      setError(
        `Save a separate Colab ${targetTier} Notebook URL in Setup first (must be a different .ipynb file from ${targetTier === "T4" ? "L4" : "T4"}).`
      );
      return;
    }
    setBusyTier(targetTier);
    setError(null);
    setNotice(null);
    setForceStopPrompt(null);
    setForceSwitchTarget(null);
    setLastLaunchUrl(null);
    setCopiedLaunchUrl(false);
    // Open tab synchronously on user click so mobile/desktop browsers never block popup
    const popup = window.open("about:blank", "_blank", "noopener,noreferrer");
    try {
      const res = await adminCloudGpuApi.switchTier(targetTier, force);
      setData(res);
      const url = res.launchUrl || expectedUrl || null;
      if (url) {
        setLastLaunchUrl(url);
        if (popup) {
          popup.location.href = url;
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      } else if (popup) {
        popup.close();
      }
      setNotice(
        res.switchedFromTier
          ? `Sent remote STOP to old ${res.switchedFromTier} runtime (zero double units!) & opened Colab ${targetTier} notebook — click Runtime -> Run all.`
          : `Opened Colab ${targetTier} notebook — click Runtime -> Run all (token loads automatically from Drive!).`
      );
    } catch (err) {
      if (popup) popup.close();
      const msg = err instanceof Error ? err.message : `Failed to switch to ${targetTier}`;
      if (!force && /active render|force switch/i.test(msg)) {
        setForceStopPrompt(msg);
        setForceSwitchTarget(targetTier);
      } else {
        if (/separate|setup first|notebook url/i.test(msg)) {
          syncForm(data);
          setConfigOpen(true);
        }
        setError(msg);
      }
    } finally {
      setBusyTier(null);
    }
  }

  async function handleRenderProfile(profile: CloudGpuRenderProfile) {
    if (!data?.configured || data.renderProfile === profile) return;
    setBusyProfile(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminCloudGpuApi.setRenderProfile(profile);
      setData(res);
      setNotice(`Colab render profile set to ${profile} — syncs live on next heartbeat (no restart needed).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update render profile");
    } finally {
      setBusyProfile(false);
    }
  }

  if (loading && !data) {
    return (
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
          Loading Cloud GPU Power Control...
        </div>
      </section>
    );
  }

  const isColab = data?.provider === "COLAB_ULTRA_L4";
  const isOn = data?.desiredState === "ON" && Boolean(data?.configured);
  const isConfigured = Boolean(data?.configured);
  const colabWorkers = data?.colabWorkers ?? [];
  const activeWorkersCount = isColab && isOn ? Math.max(1, data?.colabActiveWorkers ?? colabWorkers.length ?? 1) : 0;
  const liveTier = isColab && isOn
    ? (data?.colabGpuTier || (data?.colabGpuName?.toUpperCase().includes("T4") ? "T4" : data?.colabGpuName?.toUpperCase().includes("L4") ? "L4" : "GPU"))
    : null;
  const vramTotalGb = (data?.colabTotalVramMb || data?.colabVramTotalMb)
    ? Math.round((data?.colabTotalVramMb || data?.colabVramTotalMb || 0) / 1024)
    : 0;
  const vramUsedGb = data?.colabVramUsedMb ? (data.colabVramUsedMb / 1024).toFixed(1) : "0.0";
  const activeProfile: CloudGpuRenderProfile = data?.renderProfile || "AUTO";
  const secondGpuTier: "T4" | "L4" = liveTier === "T4" ? "L4" : "T4";
  const l4UrlClean = (data?.startWebhookUrl || "").trim();
  const t4UrlClean = (data?.colabT4NotebookUrl || "").trim();
  const hasDistinctSecondUrl =
    secondGpuTier === "T4"
      ? Boolean(t4UrlClean && t4UrlClean.toLowerCase() !== l4UrlClean.toLowerCase())
      : Boolean(l4UrlClean && l4UrlClean.toLowerCase() !== t4UrlClean.toLowerCase());
  const secondGpuUrl = hasDistinctSecondUrl
    ? secondGpuTier === "T4"
      ? t4UrlClean
      : l4UrlClean
    : null;

  function handleLaunchParallelSecondGpu() {
    if (!secondGpuUrl) {
      if (data) syncForm(data);
      setConfigOpen(true);
      setNotice(null);
      setError(
        `Save a separate Colab ${secondGpuTier} Notebook URL in Setup first — never open the same ${liveTier || "L4"} notebook twice (Colab locks 1 session per file & 1 GPU per Gmail!).`
      );
      return;
    }
    setError(null);
    setCopiedLaunchUrl(false);
    setLastLaunchUrl(secondGpuUrl);
    window.open(secondGpuUrl, "_blank", "noopener,noreferrer");
    setNotice(
      `Opened separate Colab ${secondGpuTier} notebook (1st ${liveTier || "GPU"} stays ON!). Note: Google Colab allows 1 GPU per Gmail — for 2× parallel GPUs, copy & open this ${secondGpuTier} URL in a 2nd Gmail profile (with StudioGPU_Queue shared) and click Runtime -> Run all.`
    );
  }

  async function handleCopyLaunchUrl() {
    if (!lastLaunchUrl) return;
    try {
      await navigator.clipboard.writeText(lastLaunchUrl);
      setCopiedLaunchUrl(true);
      setTimeout(() => setCopiedLaunchUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  const statusBadge = !isConfigured
    ? { label: "NOT SETUP", cls: "border-amber-500/30 bg-amber-500/10 text-amber-300" }
    : isOn
      ? {
          label:
            activeWorkersCount >= 2
              ? `${activeWorkersCount}× GPUs LIVE`
              : data?.status === "RENDERING"
                ? `${liveTier || "GPU"} RENDERING`
                : isColab
                  ? `${liveTier || "GPU"} ONLINE`
                  : "GPU ON",
          cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
        }
      : { label: isColab ? "COLAB SLEEPING" : "GPU OFF", cls: "border-zinc-700 bg-zinc-800/80 text-zinc-300" };

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/75 p-4 space-y-3">
      {/* Top Row: Title + Live Status + 1-Tap ON/OFF Switch (375px mobile safe) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
              isOn
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                : "border-zinc-700 bg-zinc-800 text-zinc-400"
            }`}
          >
            <Cpu className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-white">
                {data?.label || "Cloud GPU Power"}
              </h3>
              <span
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide ${statusBadge.cls}`}
              >
                {isOn && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
                {statusBadge.label}
              </span>
            </div>
            <p className="truncate text-[11px] text-zinc-400">
              {isConfigured
                ? isColab
                  ? isOn
                    ? `${data?.colabGpuName || "Colab GPU"}${vramTotalGb ? ` (${vramTotalGb} GB)` : ""} • ${data?.colabActiveMode || `${liveTier}_TURBO`} • ${data?.colabEstUnitsPerHr || "~1.3–4.8 u/hr"} • ₹0 Ultra`
                    : "Colab Ultra (T4 ~1.3 u/hr • L4 24GB Fast) • ₹0/hr (2,000 Units/mo Included)"
                  : `${data?.provider} • ${data?.instanceId || "Webhook"} • ₹${data?.hourlyRateInr ?? 12}/hr`
                : "Connect Google Colab Ultra (₹0/hr) or Cloud GPU — zero waste when idle"}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isConfigured ? (
            <button
              type="button"
              disabled={busyPower}
              onClick={() => handlePower(isOn ? "OFF" : "ON", false)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                isOn
                  ? "bg-red-600 text-white hover:bg-red-500"
                  : "bg-emerald-600 text-white hover:bg-emerald-500"
              }`}
            >
              {busyPower ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isColab && !isOn ? (
                <ExternalLink className="h-3.5 w-3.5" />
              ) : (
                <Power className="h-3.5 w-3.5" />
              )}
              {isOn ? (isColab ? `Stop ${liveTier || "GPU"}` : "Turn OFF") : isColab ? "Launch L4" : "Turn ON"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfigOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Connect GPU
            </button>
          )}

          {isConfigured && (
            <button
              type="button"
              disabled={busyRefresh}
              onClick={() => loadStatus(true)}
              title="Poll live provider status"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800/80 text-zinc-300 hover:border-zinc-600 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busyRefresh ? "animate-spin" : ""}`} />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (!configOpen && data) syncForm(data);
              setConfigOpen((v) => !v);
            }}
            title="Cloud GPU settings"
            className="inline-flex h-8 items-center gap-1 shrink-0 whitespace-nowrap rounded-xl border border-zinc-700 bg-zinc-800/80 px-2.5 text-[11px] font-medium text-zinc-300 hover:border-zinc-600 hover:text-white"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Setup</span>
            {configOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {/* Compact No-Waste Telemetry Strip */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-400">
            <span className="inline-flex items-center gap-1 truncate">
              <IndianRupee className="h-3 w-3 shrink-0 text-amber-400" />
              Spend
            </span>
            {(data?.totalSecondsUsed ?? 0) > 0 && (
              <button
                type="button"
                onClick={handleResetUsage}
                title="Reset usage counter"
                className="text-zinc-500 hover:text-zinc-300"
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
          <div className="mt-1 truncate text-xs font-bold text-white">
            {isColab ? (
              <>
                ₹0
                <span className="ml-1 text-[10px] font-normal text-emerald-400">
                  (Ultra Plan)
                </span>
              </>
            ) : (
              <>
                ₹{(data?.estimatedSessionCostInr ?? 0).toFixed(2)}
                <span className="ml-1 text-[10px] font-normal text-zinc-400">
                  ({fmtDuration(data?.currentSessionSeconds ?? 0)})
                </span>
              </>
            )}
          </div>
          <div className="truncate text-[10px] text-zinc-500">
            {isColab
              ? isOn && vramTotalGb > 0
                ? `VRAM ${vramUsedGb}/${vramTotalGb}GB • Done: ${data?.colabCompletedJobs ?? 0} • Q: ${data?.colabQueueDepth ?? 0}`
                : `Done: ${data?.colabCompletedJobs ?? 0} • Queue: ${data?.colabQueueDepth ?? 0}`
              : `Total: ₹${(data?.estimatedTotalCostInr ?? 0).toFixed(2)} (${fmtDuration(data?.totalSecondsUsed ?? 0)})`}
          </div>
        </div>

        <div
          className={`rounded-xl border p-2.5 min-w-0 transition ${
            data?.autoStopPaused
              ? "border-amber-500/40 bg-amber-500/10"
              : "border-zinc-800 bg-zinc-950/70"
          }`}
        >
          <div className="flex items-center justify-between gap-1.5 text-[10px] text-zinc-400">
            <span className="inline-flex min-w-0 items-center gap-1 truncate">
              <Clock
                className={`h-3 w-3 shrink-0 ${
                  data?.autoStopPaused ? "text-amber-400" : "text-indigo-400"
                }`}
              />
              Auto-Stop
            </span>
            {isConfigured && (
              <button
                type="button"
                disabled={busyAutoStop}
                onClick={handleToggleAutoStopPause}
                title={
                  data?.autoStopPaused
                    ? "Auto-Stop is PAUSED (GPU won't auto-stop). Click Resume to turn Auto-Stop back ON."
                    : "Pause Auto-Stop — GPU stays ON indefinitely until you click Resume."
                }
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9.5px] font-semibold transition disabled:opacity-50 ${
                  data?.autoStopPaused
                    ? "border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                    : "border-zinc-700 bg-zinc-800/90 text-zinc-300 hover:border-indigo-500/60 hover:text-white"
                }`}
              >
                {busyAutoStop ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                ) : (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      data?.autoStopPaused ? "bg-amber-400 animate-pulse" : "bg-emerald-400"
                    }`}
                  />
                )}
                {data?.autoStopPaused ? "Resume" : "Pause"}
              </button>
            )}
          </div>
          <div
            className={`mt-1 truncate text-xs font-bold ${
              data?.autoStopPaused ? "text-amber-300" : "text-white"
            }`}
          >
            {data?.autoStopPaused
              ? "Paused"
              : !data?.autoStopMinutes
                ? "Manual Only"
                : !isOn
                  ? `${data.autoStopMinutes}m idle`
                  : (data.activeTurns ?? 0) > 0
                    ? "Paused (Busy)"
                    : data.autoStopInSeconds != null
                      ? `Off in ${fmtDuration(data.autoStopInSeconds)}`
                      : `${data.autoStopMinutes}m idle`}
          </div>
          <div className="truncate text-[10px] text-zinc-500">
            {data?.autoStopPaused
              ? "Won't stop until Resume"
              : (data?.activeTurns ?? 0) > 0
                ? `${data?.activeTurns} active render(s)`
                : data?.autoStopMinutes
                  ? `Auto-off after ${data.autoStopMinutes}m idle`
                  : "Protects zero waste"}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 min-w-0">
          <div className="flex items-center gap-1 text-[10px] text-zinc-400 truncate">
            {data?.workerOnline ? (
              <Wifi className="h-3 w-3 shrink-0 text-emerald-400" />
            ) : (
              <WifiOff className="h-3 w-3 shrink-0 text-zinc-500" />
            )}
            Worker Link
          </div>
          <div
            className={`mt-1 truncate text-xs font-bold ${
              data?.workerOnline ? "text-emerald-300" : "text-zinc-400"
            }`}
          >
            {data?.workerOnline ? "ONLINE" : "OFFLINE"}
          </div>
          <div className="truncate text-[10px] text-zinc-500">
            {data?.workerPcName || "No node connected"}
          </div>
        </div>
      </div>

      {/* Colab Ultra 1-Click GPU Switcher (T4 Budget <-> L4 Turbo) + Live Render Profile */}
      {isColab && isConfigured && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800/90 bg-zinc-950/75 px-3 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mr-1">
              GPU Tier:
            </span>
            <button
              type="button"
              disabled={busyTier !== null}
              onClick={() => handleSwitchTier("T4", false)}
              title="Launch pre-configured Tesla T4 Budget notebook (~1.32 u/hr, ₹0 Ultra). Auto-stops L4 if running."
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                liveTier === "T4"
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                  : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-amber-500/60 hover:text-amber-200"
              }`}
            >
              {busyTier === "T4" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Zap className="h-3 w-3 text-amber-400" />
              )}
              <span>{liveTier === "T4" ? "T4 Active (~1.3 u/hr)" : "Switch to T4 (~1.3 u/hr)"}</span>
            </button>

            <button
              type="button"
              disabled={busyTier !== null}
              onClick={() => handleSwitchTier("L4", false)}
              title="Launch pre-configured NVIDIA L4 Turbo notebook (24GB VRAM, 12 vCPU, OptiX + NVENC, ₹0 Ultra). Auto-stops T4 if running."
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                liveTier === "L4"
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                  : "border-indigo-500/40 bg-indigo-500/15 text-indigo-200 hover:border-indigo-400 hover:bg-indigo-500/25"
              }`}
            >
              {busyTier === "L4" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Rocket className="h-3 w-3 text-indigo-400" />
              )}
              <span>{liveTier === "L4" ? "L4 Active (24GB)" : "Switch to L4 (24GB Fast)"}</span>
            </button>

            {isOn && (
              <button
                type="button"
                onClick={handleLaunchParallelSecondGpu}
                title={
                  secondGpuUrl
                    ? `Open separate Colab ${secondGpuTier} notebook alongside your running ${liveTier || "GPU"} (run in a 2nd Gmail profile for 2× parallel GPUs!)`
                    : `Setup a separate Colab ${secondGpuTier} Notebook URL first`
                }
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  secondGpuUrl
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400 hover:bg-emerald-500/20"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-300 hover:border-amber-400 hover:bg-amber-500/20"
                }`}
              >
                <Plus className="h-3 w-3" />
                <span>
                  {secondGpuUrl
                    ? `Add 2nd GPU (${secondGpuTier === "T4" ? "T4 ~1.3 u/hr" : "L4 24GB"})`
                    : `Setup 2nd GPU (${secondGpuTier})`}
                </span>
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Gauge className="h-3.5 w-3.5 text-zinc-500 mr-0.5" />
            {(["AUTO", "TURBO", "QUALITY"] as CloudGpuRenderProfile[]).map((p) => (
              <button
                key={p}
                type="button"
                disabled={busyProfile}
                onClick={() => handleRenderProfile(p)}
                title={
                  p === "TURBO"
                    ? "Fastest possible renders (lowest samples + max speed)"
                    : p === "QUALITY"
                      ? "Cinema quality (higher Cycles samples + OptiX)"
                      : "Auto-tuned per detected GPU (T4_TURBO / L4_TURBO)"
                }
                className={`rounded-lg border px-2 py-1 text-[10px] font-semibold whitespace-nowrap transition disabled:opacity-50 ${
                  activeProfile === p
                    ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-200"
                    : "border-zinc-800 bg-zinc-900/90 text-zinc-400 hover:text-white"
                }`}
              >
                {p === "AUTO" ? "Auto" : p === "TURBO" ? "Turbo" : "Quality"}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Multi-GPU Live Worker Pool Strip (shows every parallel Colab worker + active job) */}
      {isColab && isOn && colabWorkers.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2">
          <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Pool ({colabWorkers.length}):
          </span>
          {colabWorkers.map((w) => {
            const busy = w.state === "RENDERING" || Boolean(w.activeJobLabel);
            const gb = w.vramTotalMb > 0 ? Math.round(w.vramTotalMb / 1024) : 0;
            return (
              <span
                key={w.workerId}
                className={`inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] font-medium ${
                  busy
                    ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                    : "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    busy ? "animate-pulse bg-indigo-400" : "bg-emerald-400"
                  }`}
                />
                <span className="shrink-0 whitespace-nowrap font-bold">
                  {w.gpuTier}{gb ? ` ${gb}GB` : ""}
                </span>
                <span className="truncate text-zinc-300">
                  {busy ? (w.activeJobLabel || "Rendering") : "Idle"}
                </span>
                <span className="shrink-0 whitespace-nowrap text-[9.5px] text-zinc-400">
                  • {w.completedJobs} done
                </span>
              </span>
            );
          })}
        </div>
      )}

      {/* Active Render Safety Prompt (prevents accidental mid-render shutdown) */}
      {forceStopPrompt && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{forceStopPrompt}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setForceStopPrompt(null);
                setForceSwitchTarget(null);
              }}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyPower || busyTier !== null}
              onClick={() =>
                forceSwitchTarget
                  ? handleSwitchTier(forceSwitchTarget, true)
                  : handlePower("OFF", true)
              }
              className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
            >
              {forceSwitchTarget ? `Force Switch to ${forceSwitchTarget}` : "Force Stop"}
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          <span className="min-w-0 flex-1">{notice}</span>
          {lastLaunchUrl && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyLaunchUrl}
                title="Copy notebook URL to paste in a 2nd Gmail Chrome profile"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-400/40 bg-zinc-900/60 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/20"
              >
                {copiedLaunchUrl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedLaunchUrl ? "Copied!" : "Copy URL"}
              </button>
              <a
                href={lastLaunchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/30"
              >
                <ExternalLink className="h-3 w-3" />
                Open Colab
              </a>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {data?.lastActionMsg && !notice && !error && (
        <div className="truncate text-[11px] text-zinc-500">
          Last: {data.lastActionMsg}
        </div>
      )}

      {/* Collapsible Provider Setup Form */}
      {configOpen && (
        <form
          onSubmit={handleSaveConfig}
          className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Cloud GPU Provider &amp; No-Waste Auto-Stop Settings
            </div>
            {data?.apiKeySet && (
              <button
                type="button"
                onClick={handleClearKey}
                className="text-[11px] text-red-400 hover:text-red-300"
              >
                Clear Key ({data.apiKeyHint})
              </button>
            )}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1 text-[11px] text-zinc-400">
              <span>Cloud Provider</span>
              <select
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as CloudGpuProvider;
                  setProvider(next);
                  if (next === "COLAB_ULTRA_L4") {
                    setHourlyRateInr("0");
                    if (!label || label.includes("Vast") || label === "Cloud GPU Render Node") {
                      setLabel("Google Colab Ultra L4 (24GB)");
                    }
                  }
                }}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="COLAB_ULTRA_L4">Google Colab Ultra (NVIDIA L4 24GB • ₹0/hr Included!)</option>
                <option value="VASTAI">Vast.ai (Lowest Paid Cost • ~₹10–14/hr)</option>
                <option value="RUNPOD">RunPod (Instant Pod Resume/Stop)</option>
                <option value="WEBHOOK">Custom HTTPS Webhook (GCP / Kaggle / n8n)</option>
                <option value="NONE">Disabled (CPU Cloud VM Only)</option>
              </select>
            </label>

            <label className="space-y-1 text-[11px] text-zinc-400">
              <span>Display Name</span>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Vast.ai RTX 4060"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          </div>

          {provider !== "NONE" && (
            <>
              {provider === "COLAB_ULTRA_L4" ? (
                <div className="space-y-2.5">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="space-y-1 text-[11px] text-zinc-400">
                      <span>Colab L4 Turbo Notebook URL (24GB Fast)</span>
                      <input
                        type="url"
                        value={startWebhookUrl}
                        onChange={(e) => setStartWebhookUrl(e.target.value)}
                        placeholder="https://colab.research.google.com/drive/..."
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-zinc-400">
                      <span>Colab T4 Budget Notebook URL (15GB ~1.3 u/hr)</span>
                      <input
                        type="url"
                        value={colabT4NotebookUrl}
                        onChange={(e) => setColabT4NotebookUrl(e.target.value)}
                        placeholder="https://colab.research.google.com/drive/..."
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1 text-[11px] text-zinc-400">
                    <span>Colab Heartbeat Secret Token (AES-256 encrypted)</span>
                    <input
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={
                        data?.apiKeySet
                          ? `Saved (${data.apiKeyHint}) — paste to replace`
                          : "Paste secret token used in Colab Cell 2..."
                      }
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                </div>
              ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>
                    {provider === "RUNPOD"
                      ? "RunPod Pod ID"
                      : provider === "VASTAI"
                        ? "Vast.ai Instance ID"
                        : "Instance / Job ID (optional)"}
                  </span>
                  <input
                    type="text"
                    value={instanceId}
                    onChange={(e) => setInstanceId(e.target.value)}
                    placeholder={provider === "VASTAI" ? "e.g. 14829310" : "e.g. x7k9m2p4q8"}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>
                    {provider === "WEBHOOK"
                      ? "Bearer Token (optional, AES-256 encrypted)"
                      : "Provider API Key (AES-256 encrypted)"}
                  </span>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={
                      data?.apiKeySet
                        ? `Saved (${data.apiKeyHint}) — paste to replace`
                        : "Paste API key..."
                    }
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>
              )}

              {provider === "WEBHOOK" && (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1 text-[11px] text-zinc-400">
                    <span>Start Webhook URL (https://)</span>
                    <input
                      type="url"
                      value={startWebhookUrl}
                      onChange={(e) => setStartWebhookUrl(e.target.value)}
                      placeholder="https://.../gpu-start"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1 text-[11px] text-zinc-400">
                    <span>Stop Webhook URL (https://)</span>
                    <input
                      type="url"
                      value={stopWebhookUrl}
                      onChange={(e) => setStopWebhookUrl(e.target.value)}
                      placeholder="https://.../gpu-stop"
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                </div>
              )}

              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>Auto-Stop When Idle (0 Active Turns)</span>
                  <select
                    value={autoStopMinutes}
                    onChange={(e) => setAutoStopMinutes(e.target.value)}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="10">10 minutes idle (Strictest Savings)</option>
                    <option value="15">15 minutes idle</option>
                    <option value="20">20 minutes idle</option>
                    <option value="30">30 minutes idle</option>
                    <option value="60">60 minutes / 1 hour idle (Recommended)</option>
                    <option value="0">Disabled (Manual OFF only)</option>
                  </select>
                </label>

                <label className="space-y-1 text-[11px] text-zinc-400">
                  <span>Estimated Rate (₹ / hour)</span>
                  <input
                    type="number"
                    min="0"
                    max="5000"
                    step="0.5"
                    value={hourlyRateInr}
                    onChange={(e) => setHourlyRateInr(e.target.value)}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Cloud GPU Config
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
