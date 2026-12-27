"use client";

import { useEffect, useState } from "react";
import { authApi, type UserVidiqConfigDto } from "@/lib/api";
import {
  X,
  TrendingUp,
  CheckCircle2,
  Loader2,
  KeyRound,
  Eye,
  EyeOff,
  ExternalLink,
  Trash2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

export function VidiqConfigModal({
  initialConfig = null,
  targetUserId,
  channelLabel,
  onClose,
  onSaved,
}: {
  initialConfig?: UserVidiqConfigDto | null;
  targetUserId?: string;
  channelLabel?: string;
  onClose: () => void;
  onSaved: (updated: UserVidiqConfigDto) => void;
}) {
  const [config, setConfig] = useState<UserVidiqConfigDto | null>(initialConfig);
  const [loading, setLoading] = useState(!initialConfig);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<{
    balance?: string | null;
    channels?: string | null;
  } | null>(
    initialConfig?.balanceSummary || initialConfig?.channelsSummary
      ? {
          balance: initialConfig.balanceSummary,
          channels: initialConfig.channelsSummary,
        }
      : null
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    authApi
      .getVidiqConfig(targetUserId)
      .then((res) => {
        if (!active) return;
        setConfig(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load vidIQ status");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [targetUserId]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = apiKey.trim();
    if (!cleaned) {
      setError("Paste your vidIQ API key (starting with vidiq_).");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await authApi.updateVidiqConfig(
        { apiKey: cleaned, verify: true },
        targetUserId
      );
      setConfig(updated);
      setApiKey("");
      setDiagnostics({
        balance: updated.balanceSummary || null,
        channels: updated.channelsSummary || null,
      });
      setSuccessMsg("vidIQ connected & verified! Both Motion Studio & Google Flow chats can now use vidIQ data.");
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify vidIQ API key");
    } finally {
      setSaving(false);
    }
  }

  async function handleVerifyStored() {
    setVerifying(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authApi.verifyVidiqConfig(targetUserId);
      setConfig(res);
      setDiagnostics({
        balance: res.balanceSummary || null,
        channels: res.channelsSummary || null,
      });
      if (res.verified) {
        setSuccessMsg("Live vidIQ MCP connection is healthy (0 credits used for check).");
      } else {
        setError(res.error || "vidIQ verification failed. Try linking a fresh API key.");
      }
      onSaved(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification check failed");
    } finally {
      setVerifying(false);
    }
  }

  async function handleUnlink() {
    setRemoving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await authApi.deleteVidiqConfig(targetUserId);
      setConfig(updated);
      setDiagnostics(null);
      setApiKey("");
      setSuccessMsg("vidIQ API key unlinked for this channel.");
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unlink vidIQ");
    } finally {
      setRemoving(false);
    }
  }

  const displayChannel =
    channelLabel || config?.channelName || config?.username || "This Channel";

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-modal flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-300">
              <TrendingUp className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h3 className="truncate text-sm font-semibold text-white">
                  vidIQ Integration
                </h3>
                <span className="max-w-[115px] shrink-0 truncate whitespace-nowrap rounded-full border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                  {displayChannel}
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                Live YouTube outliers, hooks &amp; title scoring
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-white/[0.08] bg-white/[0.04] p-1.5 text-zinc-400 hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] text-xs">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Checking vidIQ status...</span>
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
                  {error}
                </div>
              )}
              {successMsg && (
                <div className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* Current Status Card */}
              <div
                className={`rounded-2xl border p-3 ${
                  config?.linked
                    ? "border-emerald-500/35 bg-emerald-500/10"
                    : "border-zinc-800 bg-zinc-900/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          config?.linked ? "bg-emerald-400" : "bg-zinc-500"
                        }`}
                      />
                      <span className="font-semibold text-white">
                        {config?.linked ? "vidIQ Connected" : "Not Linked Yet"}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-400">
                      {config?.linked
                        ? `Key ${config.keyHint || "vidiq_••••"} • Active in Motion & Google Flow`
                        : "Connect a vidIQ key to unlock channel analytics & outlier research."}
                    </p>
                  </div>

                  {config?.linked && (
                    <button
                      type="button"
                      disabled={verifying || removing}
                      onClick={handleVerifyStored}
                      className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      {verifying ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      <span>Test</span>
                    </button>
                  )}
                </div>

                {diagnostics && (diagnostics.balance || diagnostics.channels) && (
                  <div className="mt-2.5 space-y-1.5 rounded-xl border border-emerald-500/25 bg-zinc-950/70 p-2.5 text-[11px] text-zinc-300">
                    {diagnostics.balance && (
                      <div className="whitespace-pre-wrap break-words text-emerald-200">
                        {diagnostics.balance}
                      </div>
                    )}
                    {diagnostics.channels && (
                      <div className="whitespace-pre-wrap break-words text-zinc-400">
                        {diagnostics.channels}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Scope Info */}
              <div className="flex items-start gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-2.5 text-[11px] text-zinc-400">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                <div>
                  Works across <span className="font-semibold text-zinc-200">Motion Studio</span> &amp;{" "}
                  <span className="font-semibold text-fuchsia-300">Google Flow</span> (<code className="text-zinc-300">Analyze</code> +{" "}
                  <code className="text-zinc-300">Video</code> chats). Credits come from your own vidIQ plan when AI runs outlier/keyword lookups (balance &amp; idea starters cost 0).
                </div>
              </div>

              {/* API Key Form */}
              <form onSubmit={handleSave} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-zinc-200">
                    {config?.linked ? "Replace vidIQ API Key" : "Paste vidIQ API Key"}
                  </label>
                  <a
                    href="https://app.vidiq.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium text-sky-400 hover:text-sky-300"
                  >
                    <span>Get key at vidIQ</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type={showKey ? "text" : "password"}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="vidiq_b_..."
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 py-2.5 pl-9 pr-10 font-mono text-xs text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    title={showKey ? "Hide key" : "Show key"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  >
                    {showKey ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                <p className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>
                    Encrypted AES-256-GCM at rest • Strictly isolated to{" "}
                    <strong className="text-zinc-300">{displayChannel}</strong>
                  </span>
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={saving || removing || !apiKey.trim()}
                    className="inline-flex min-w-[140px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-45"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>
                      {saving
                        ? "Verifying..."
                        : config?.linked
                        ? "Update & Verify Key"
                        : "Verify & Link vidIQ"}
                    </span>
                  </button>

                  {config?.linked && (
                    <button
                      type="button"
                      disabled={saving || removing}
                      onClick={handleUnlink}
                      className="inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-45"
                    >
                      {removing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      <span>Unlink</span>
                    </button>
                  )}
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
