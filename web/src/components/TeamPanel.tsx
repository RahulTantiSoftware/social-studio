"use client";

import { useEffect, useState } from "react";
import {
  adminCreditsApi,
  adminUsersApi,
  ConnectorStatusDto,
  ConversationDto,
  conversationsApi,
  UserDto,
} from "@/lib/api";
import { AdminPricingPanel } from "./AdminPricingPanel";
import { AdminCloudGpuPanel } from "./AdminCloudGpuPanel";
import {
  UserPlus,
  Trash2,
  Shield,
  Smartphone,
  CheckCircle2,
  Ban,
  Link2,
  Laptop,
  Cloud,
  Crown,
  Search,
  Clock,
  AlertTriangle,
  Loader2,
  X,
  RotateCcw,
  Zap,
  Eye,
} from "lucide-react";

const MODEL_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Auto (PC Default)" },
  { value: "gemini-helium-xhigh", label: "Gemini Helium (XHigh)" },
  { value: "gemini-helium-high", label: "Gemini Helium (High)" },
  { value: "gemini-helium-medium", label: "Gemini Helium (Medium)" },
  { value: "gemini-helium-low", label: "Gemini Helium (Low)" },
  { value: "gemini-4-hydrogen-xhigh", label: "Gemini 4 Hydrogen (XHigh)" },
  { value: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)" },
  { value: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)" },
  { value: "gemini-4-hydrogen-low", label: "Gemini 4 Hydrogen (Low)" },
  { value: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
  { value: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  { value: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)" },
  { value: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
  { value: "claude-sonnet-5-5-medium", label: "Claude Sonnet 5.5 (Medium)" },
  { value: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
  { value: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)" },
  { value: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (XHigh)" },
  { value: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
  { value: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { value: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
  { value: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" },
  { value: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)" },
  { value: "gemini-pro-orchestrator-argon", label: "Orchestrator (Argon)" },
];

export function TeamPanel({
  currentUserId,
  viewingUserId = null,
  onViewAsUser,
  connectorStatus,
  liveRefreshSignal = 0,
}: {
  currentUserId: string;
  viewingUserId?: string | null;
  onViewAsUser?: (user: UserDto, asUserUi?: boolean) => void;
  connectorStatus: ConnectorStatusDto | null;
  liveRefreshSignal?: number;
}) {
  const [users, setUsers] = useState<UserDto[]>([]);
  const [allConvs, setAllConvs] = useState<ConversationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create user + optional conversationId
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [channelName, setChannelName] = useState("");
  const [newConvId, setNewConvId] = useState("");
  const [creating, setCreating] = useState(false);

  // Inline assign conversationId per user
  const [assigningUserId, setAssigningUserId] = useState<string | null>(null);
  const [assignConvId, setAssignConvId] = useState("");
  const [savingAssign, setSavingAssign] = useState(false);
  const [assignConflict, setAssignConflict] = useState<{
    userId: string;
    message: string;
    needsReplace: boolean;
    needsReassign: boolean;
  } | null>(null);
  const [restoringConvId, setRestoringConvId] = useState<string | null>(null);
  const [trainingUserId, setTrainingUserId] = useState<string | null>(null);

  // Admin Google Email linking for existing accounts
  const [editingEmailUserId, setEditingEmailUserId] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState("");

  // Nice Delete User confirmation modal state (supports 4h soft-delete & immediate permanent purge)
  const [deletingUser, setDeletingUser] = useState<UserDto | null>(null);
  const [deletingPermanent, setDeletingPermanent] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Admin Google Flow chat transfer modal state
  const [transferSourceUser, setTransferSourceUser] = useState<UserDto | null>(null);
  const [transferTargetId, setTransferTargetId] = useState("");
  const [transferClearTargetFlow, setTransferClearTargetFlow] = useState(true);
  const [transferMoveSocial, setTransferMoveSocial] = useState(false);
  const [transferDisableSource, setTransferDisableSource] = useState(true);
  const [transferringFlow, setTransferringFlow] = useState(false);

  // Admin filters & subscription management
  const [searchQuery, setSearchQuery] = useState("");
  const [subFilter, setSubFilter] = useState<"ALL" | "PENDING" | "ACTIVE" | "INACTIVE">("ALL");
  const [updatingSubId, setUpdatingSubId] = useState<string | null>(null);

  async function updateSubscription(
    u: UserDto,
    status: "ACTIVE" | "INACTIVE",
    days?: number
  ) {
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.update(u.id, {
        subscriptionStatus: status,
        subscriptionPlan: u.subscriptionPlan && u.subscriptionPlan !== "FREE" ? u.subscriptionPlan : "PRO",
        subscriptionDays: days,
      });
      setNotice(
        status === "ACTIVE"
          ? `Activated subscription for @${u.username}${days && days > 0 ? ` (${days} days)` : " (unlimited)"}.`
          : `Paused subscription for @${u.username}.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update subscription");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function updateDailyLimit(u: UserDto, nextLimit: number) {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(nextLimit)));
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.update(u.id, { dailyVideoLimit: safeLimit });
      setNotice(`Updated @${u.username} daily priority video limit to ${safeLimit}/day.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update daily limit");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function updateMaxVideoMinutes(u: UserDto, nextMinutes: number) {
    const safeMins = Math.max(0, Math.min(120, Math.floor(nextMinutes)));
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.update(u.id, { maxVideoMinutes: safeMins });
      setNotice(
        safeMins === 0
          ? `Enabled Unlimited (Long Videos) for @${u.username} (ElevenLabs duration cap removed).`
          : `Set @${u.username} max video length to 0–${safeMins} min (validated on ElevenLabs TTS calls).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update max video length");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function toggleFlowStudio(u: UserDto) {
    const nextEnabled = !Boolean(u.flowStudioEnabled);
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.update(u.id, { flowStudioEnabled: nextEnabled });
      setNotice(
        nextEnabled
          ? `Enabled Google Flow Studio & auto-training all 3 Flow chats (3-Zone Broadcast + Style-Agnostic 2D/3D/Realistic/Original pipeline) for @${u.username}.`
          : `Locked Google Flow Studio for @${u.username} — Flow chats & generation disabled.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update Google Flow access");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function toggleMotionHybridFlow(u: UserDto) {
    const nextEnabled = !Boolean(u.motionFlowEnabled);
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.update(u.id, {
        motionFlowEnabled: nextEnabled,
        ...(nextEnabled
          ? {
              motionFlowModel: u.motionFlowModel || "OMNI_1_2_FLASH",
              motionFlowGenerationMode: u.motionFlowGenerationMode || "TEXT_TO_VIDEO",
              motionFlowMaxClips: u.motionFlowMaxClips || 5,
            }
          : {}),
      });
      setNotice(
        nextEnabled
          ? `Enabled Hybrid Google Flow inside Motion Chat for @${u.username} (Omni 1.2 Flash • Text-to-Video • 1–5 clips).`
          : `Disabled Hybrid Google Flow in Motion Chat for @${u.username}.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update Motion Hybrid Flow");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function trainFlowStudioForUser(u: UserDto) {
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      const res = await adminUsersApi.trainFlowStudio(u.id, false);
      setNotice(
        `Started universal 3-chat Google Flow training (FLOW_PROMPT, FLOW_ANALYZE, FLOW_VIDEO) for @${u.username} (${res.folderName}).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start Google Flow training");
    } finally {
      setUpdatingSubId(null);
    }
  }

  function openTransferFlowModal(u: UserDto) {
    const fallbackTarget = users.find(
      (candidate) =>
        candidate.id !== u.id &&
        candidate.role !== "ADMIN" &&
        candidate.username.toLowerCase().includes("rivaanshprep")
    ) || users.find((candidate) => candidate.id !== u.id);
    setTransferSourceUser(u);
    setTransferTargetId(fallbackTarget?.id || "");
    setTransferClearTargetFlow(true);
    setTransferMoveSocial(false);
    setTransferDisableSource(true);
  }

  async function confirmTransferFlowStudio() {
    if (!transferSourceUser || !transferTargetId) return;
    setTransferringFlow(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminUsersApi.transferFlowStudio({
        sourceUserId: transferSourceUser.id,
        targetUserId: transferTargetId,
        clearTargetExistingFlow: transferClearTargetFlow,
        moveSocialAccounts: transferMoveSocial,
        disableFlowOnSource: transferDisableSource,
      });
      const movedMsgs = Number(res.movedMessages ?? 0);
      const movedMedia = Number(res.movedMediaAssets ?? 0);
      const targetName = String(res.targetUsername ?? "target");
      setNotice(
        `Moved Google Flow Studio from @${transferSourceUser.username} → @${targetName} (${movedMsgs} msgs, ${movedMedia} Flow assets${transferClearTargetFlow ? ", replaced old Flow chat" : ""}).`
      );
      setTransferSourceUser(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to transfer Google Flow Studio");
    } finally {
      setTransferringFlow(false);
    }
  }

  const [pricingRefresh, setPricingRefresh] = useState(0);
  const [confirmResetBillingId, setConfirmResetBillingId] = useState<string | null>(null);

  async function adjustUserCredits(u: UserDto, delta: number, reason?: string) {
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminCreditsApi.adjustUser(u.id, delta, reason);
      setNotice(
        `${delta > 0 ? "Added +" : "Deducted "}${delta.toLocaleString()} Studio Credits for @${u.username} (new balance: ${(updated.creditBalance ?? 0).toLocaleString()} cr).`
      );
      setPricingRefresh((n) => n + 1);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to adjust credits");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function resetUserBilling(u: UserDto) {
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminCreditsApi.resetUserBilling(u.id);
      setConfirmResetBillingId(null);
      setNotice(
        `Cleared all test orders, revenue & credits for @${u.username} back to 0 cr / ₹0.`
      );
      setPricingRefresh((n) => n + 1);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear billing");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function resetUserElevenLabsCredits(u: UserDto) {
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.update(u.id, { resetElevenLabsCredits: true });
      setNotice(`Reset ElevenLabs credits counter for @${u.username} to 0.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset credits");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function saveGoogleEmail(u: UserDto) {
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.update(u.id, { email: emailInput.trim() });
      setNotice(
        emailInput.trim()
          ? `Linked Google login "${emailInput.trim()}" to @${u.username} (previous Google session revoked). Only this Gmail can sign in.`
          : `Cleared linked Google email & revoked Google Sign-In for @${u.username}.`
      );
      setEditingEmailUserId(null);
      setEmailInput("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save Google email");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [u, c] = await Promise.all([
        adminUsersApi.list(),
        conversationsApi.listAllAdmin(),
      ]);
      setUsers(u);
      setAllConvs(c);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load team");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const created = await adminUsersApi.create({
        username: username.trim(),
        password,
        channelName: channelName.trim() || username.trim(),
        role: "OPERATOR",
      });
      if (newConvId.trim()) {
        await conversationsApi.link({
          agyConversationId: newConvId.trim(),
          title: `${created.channelName || created.username} Chat`,
          userId: created.id,
        });
      }
      setNotice(
        `Created @${created.username}. Give them their username & password to log in.`
      );
      setUsername("");
      setPassword("");
      setChannelName("");
      setNewConvId("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    } finally {
      setCreating(false);
    }
  }

  async function handleAssignConv(
    u: UserDto,
    opts?: { replaceExisting?: boolean; reassign?: boolean }
  ) {
    if (!assignConvId.trim()) return;
    setSavingAssign(true);
    setError(null);
    setNotice(null);
    setAssignConflict(null);
    try {
      await conversationsApi.link({
        agyConversationId: assignConvId.trim(),
        title: `${u.channelName || u.username} Chat`,
        userId: u.id,
        replaceExisting: opts?.replaceExisting,
        reassign: opts?.reassign,
      });
      setAssigningUserId(null);
      setAssignConvId("");
      setAssignConflict(null);
      setNotice(
        `Linked conversation ${assignConvId.trim().slice(0, 8)}... to @${u.username} & triggered history sync!`
      );
      await loadAll();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to assign conversation ID";
      const needsReassign = /already linked to @/i.test(msg);
      const needsReplace = /already has a linked Video chat/i.test(msg);
      if (needsReassign || needsReplace) {
        setAssignConflict({
          userId: u.id,
          message: msg,
          needsReplace,
          needsReassign,
        });
      } else {
        setError(msg);
      }
    } finally {
      setSavingAssign(false);
    }
  }

  async function handleRestoreChatHistory(conv: ConversationDto, u: UserDto) {
    setRestoringConvId(conv.id);
    setError(null);
    setNotice(null);
    try {
      const res = await conversationsApi.restoreHistory(conv.id);
      setNotice(
        `Restoring saved transcript history for @${u.username} (${res.conversationIds.length} chat(s)) — messages will appear in Chats within 2–3 seconds!`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to trigger history restore"
      );
    } finally {
      setRestoringConvId(null);
    }
  }

  async function handleTrainStudio(u: UserDto) {
    setTrainingUserId(u.id);
    setError(null);
    setNotice(null);
    try {
      const res = await adminUsersApi.trainStudio(u.id);
      setNotice(
        `Training all 3 chats (Video, Analyze, Prompt Engineer) + AGENTS.md/GEMINI.md for @${u.username} in /workspace/${res.folderName} (~30s in background)!`
      );
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to start 3-chat training"
      );
    } finally {
      setTrainingUserId(null);
    }
  }

  async function handleSetExecMode(convId: string, mode: "LOCAL" | "REMOTE") {
    setError(null);
    try {
      const updated = await conversationsApi.setExecutionMode(convId, mode);
      setAllConvs((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update execution mode"
      );
    }
  }

  async function handleSetModel(convId: string, model: string, chatLabel?: string) {
    setError(null);
    try {
      const updated = await conversationsApi.setModel(convId, model);
      setAllConvs((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setNotice(
        `${chatLabel ? `${chatLabel} model` : "Model"} updated to ${
          MODEL_OPTIONS.find((m) => m.value === model)?.label || model || "Auto"
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update model");
    }
  }

  async function handleSetBulkModels(
    convs: ConversationDto[],
    model: string,
    scopeLabel: string
  ) {
    const valid = convs.filter((c) => Boolean(c?.id));
    if (valid.length === 0) return;
    setError(null);
    try {
      const updatedList = await Promise.all(
        valid.map((c) => conversationsApi.setModel(c.id, model))
      );
      const updatedById = new Map(updatedList.map((u) => [u.id, u]));
      setAllConvs((prev) => prev.map((c) => updatedById.get(c.id) || c));
      setNotice(
        `${scopeLabel} (${valid.length} chats) switched to ${
          MODEL_OPTIONS.find((m) => m.value === model)?.label || model || "Auto"
        }.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to bulk update chat models");
    }
  }

  async function toggleActive(u: UserDto) {
    try {
      await adminUsersApi.update(u.id, { active: !u.active });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  }

  function handleDelete(u: UserDto, permanent = false) {
    setError(null);
    setDeletingPermanent(permanent);
    setDeletingUser(u);
  }

  async function handleRestore(u: UserDto) {
    setUpdatingSubId(u.id);
    setError(null);
    setNotice(null);
    try {
      await adminUsersApi.restore(u.id);
      setNotice(`Restored @${u.username} — all chats, videos & social accounts are active again!`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restore failed");
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function confirmDeleteUser() {
    if (!deletingUser) return;
    setConfirmingDelete(true);
    setError(null);
    setNotice(null);
    try {
      const target = deletingUser;
      const isPerm = deletingPermanent;
      await adminUsersApi.remove(target.id, isPerm);
      setDeletingUser(null);
      setDeletingPermanent(false);
      setNotice(
        isPerm
          ? `Permanently purged @${target.username} and all their chats, videos, social tokens, and publish jobs.`
          : `Moved @${target.username} to 4-hour recovery trash. You can Restore anytime within 4 hours before permanent deletion.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
      setDeletingUser(null);
    } finally {
      setConfirmingDelete(false);
    }
  }

  function formatPurgeCountdown(purgeAt?: string | null): string {
    if (!purgeAt) return "within 4 hours";
    const ms = new Date(purgeAt).getTime() - Date.now();
    if (Number.isNaN(ms) || ms <= 0) return "shortly";
    const totalMins = Math.ceil(ms / 60000);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return hrs > 0 ? `in ${hrs}h ${mins}m` : `in ${mins}m`;
  }

  const available = connectorStatus?.availableConversations || [];

  return (
    <div className="space-y-5">
      <AdminCloudGpuPanel refreshKey={pricingRefresh + liveRefreshSignal} />
      <AdminPricingPanel refreshKey={pricingRefresh + liveRefreshSignal} />

      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <UserPlus className="h-4 w-4 text-indigo-400" />
          Create User &amp; Assign Antigravity Conversation ID
        </div>
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <input
              type="text"
              required
              minLength={3}
              placeholder="Username (e.g. phone1)"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password (min 6 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="text"
              placeholder="Channel Name (e.g. Gyan Gram)"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          {available.length > 0 && (
            <select
              value={newConvId}
              onChange={(e) => setNewConvId(e.target.value)}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">
                Pick Antigravity conversation from PC (optional)...
              </option>
              {available.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.id.slice(0, 8)}...)
                </option>
              ))}
            </select>
          )}

          <input
            type="text"
            placeholder="Or paste Antigravity conversationId (optional)"
            value={newConvId}
            onChange={(e) => setNewConvId(e.target.value)}
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />

          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {creating ? "Creating..." : "Create Operator Account"}
          </button>
        </form>
      </section>

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      <section className="space-y-3">
        {/* Admin Subscription KPI Summary */}
        {(() => {
          const activeCount = users.filter((u) => u.subscribed !== false).length;
          const pendingCount = users.filter((u) => u.subscriptionStatus === "PENDING").length;
          const inactiveCount = users.filter((u) => u.subscribed === false && u.subscriptionStatus !== "PENDING").length;
          return (
            <div className="grid grid-cols-4 gap-2">
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-2.5 text-center">
                <div className="text-base font-bold text-white">{users.length}</div>
                <div className="text-[10px] text-zinc-400">Total</div>
              </div>
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-center">
                <div className="text-base font-bold text-emerald-300">{activeCount}</div>
                <div className="text-[10px] text-emerald-200/80">Active</div>
              </div>
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-2.5 text-center">
                <div className="text-base font-bold text-amber-300">{pendingCount}</div>
                <div className="text-[10px] text-amber-200/80">Pending</div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 text-center">
                <div className="text-base font-bold text-zinc-300">{inactiveCount}</div>
                <div className="text-[10px] text-zinc-500">Free</div>
              </div>
            </div>
          );
        })()}

        {/* Search + Filter Pills */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search username, channel, or WhatsApp..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2 pl-8 pr-3 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1 overflow-x-auto">
            {(["ALL", "PENDING", "ACTIVE", "INACTIVE"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setSubFilter(f)}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[10px] font-semibold transition ${
                  subFilter === f
                    ? "bg-indigo-600 text-white"
                    : "border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white"
                }`}
              >
                {f === "ALL" ? "All" : f === "PENDING" ? "Pending" : f === "ACTIVE" ? "Subscribed" : "Free"}
              </button>
            ))}
          </div>
        </div>

        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Users, Subscriptions &amp; Assigned Chats ({users.length})
        </h2>
        {loading ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-400">
            Loading accounts...
          </div>
        ) : (
          users
            .filter((u) => {
              const q = searchQuery.trim().toLowerCase();
              if (q) {
                const hay = `${u.username} ${u.channelName || ""} ${u.contactInfo || ""}`.toLowerCase();
                if (!hay.includes(q)) return false;
              }
              if (subFilter === "PENDING") return u.subscriptionStatus === "PENDING";
              if (subFilter === "ACTIVE") return u.subscribed !== false;
              if (subFilter === "INACTIVE") return u.subscribed === false && u.subscriptionStatus !== "PENDING";
              return true;
            })
            .map((u) => {
            const userConvs = allConvs.filter((c) => c.userId === u.id);
            const promptConv = userConvs.find(
              (c) =>
                c.chatType === "PROMPT_ENGINEER" ||
                c.agyConversationId.startsWith("prompt-eng-")
            );
            const analyzeConv = userConvs.find(
              (c) =>
                c.chatType === "ANALYZE" ||
                c.agyConversationId.startsWith("analyze-")
            );
            const videoConv = userConvs.find(
              (c) =>
                (c.chatType || "VIDEO") === "VIDEO" &&
                !c.agyConversationId.startsWith("analyze-") &&
                !c.agyConversationId.startsWith("prompt-eng-") &&
                !c.agyConversationId.startsWith("flow-")
            );
            const flowPromptConv = userConvs.find(
              (c) =>
                c.chatType === "FLOW_PROMPT" ||
                c.agyConversationId.startsWith("flow-prompt-")
            );
            const flowAnalyzeConv = userConvs.find(
              (c) =>
                c.chatType === "FLOW_ANALYZE" ||
                c.agyConversationId.startsWith("flow-analyze-")
            );
            const flowVideoConv = userConvs.find(
              (c) =>
                c.chatType === "FLOW_VIDEO" ||
                c.agyConversationId.startsWith("flow-video-")
            );
            const motionModelRows = [
              {
                key: "PROMPT",
                label: "Prompt",
                conv: promptConv,
                defaultModel: "gemini-helium-high",
                badgeCls: "border-violet-500/35 bg-violet-500/15 text-violet-300",
              },
              {
                key: "ANALYZE",
                label: "Analyze",
                conv: analyzeConv,
                defaultModel: "gemini-helium-high",
                badgeCls: "border-sky-500/35 bg-sky-500/15 text-sky-300",
              },
              {
                key: "VIDEO",
                label: "Video",
                conv: videoConv,
                defaultModel: "gemini-helium-xhigh",
                badgeCls: "border-indigo-500/35 bg-indigo-500/15 text-indigo-300",
              },
            ];
            const flowModelRows = [
              {
                key: "FLOW_PROMPT",
                label: "Flow Prompt",
                conv: flowPromptConv,
                defaultModel: "gemini-helium-high",
                badgeCls: "border-amber-500/35 bg-amber-500/15 text-amber-300",
              },
              {
                key: "FLOW_ANALYZE",
                label: "Flow Analyze",
                conv: flowAnalyzeConv,
                defaultModel: "gemini-helium-high",
                badgeCls: "border-cyan-500/35 bg-cyan-500/15 text-cyan-300",
              },
              {
                key: "FLOW_VIDEO",
                label: "Flow Video",
                conv: flowVideoConv,
                defaultModel: "gemini-helium-xhigh",
                badgeCls: "border-fuchsia-500/35 bg-fuchsia-500/15 text-fuchsia-300",
              },
            ];
            const allEditableConvs = [
              ...motionModelRows.map((r) => r.conv),
              ...flowModelRows.map((r) => r.conv),
            ].filter((c): c is ConversationDto => Boolean(c));
            const linked = videoConv || userConvs[0];
            const isEditingConv = assigningUserId === u.id;
            const isSub = u.subscribed !== false;
            const isPendingSub = u.subscriptionStatus === "PENDING";
            const expiryText = u.subscriptionExpiresAt
              ? new Date(u.subscriptionExpiresAt).toLocaleDateString()
              : null;
            return (
              <div
                key={u.id}
                className="studio-card space-y-2.5 rounded-2xl p-3.5"
              >
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-800 text-zinc-300">
                      {u.role === "ADMIN" ? (
                        <Shield className="h-4 w-4 text-amber-400" />
                      ) : (
                        <Smartphone className="h-4 w-4 text-indigo-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-white">
                          {u.channelName || u.username}
                        </span>
                        <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                          @{u.username}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isSub
                              ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                              : u.subscriptionStatus === "WAITLIST"
                              ? "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30"
                              : isPendingSub
                              ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {isSub ? (
                            <Crown className="h-2.5 w-2.5" />
                          ) : (
                            <Clock className="h-2.5 w-2.5" />
                          )}
                          {isSub
                            ? u.subscriptionPlan || "ACTIVE"
                            : u.subscriptionStatus === "WAITLIST"
                            ? "WAITLIST"
                            : isPendingSub
                            ? `PENDING (${u.subscriptionPlan || "CREDITS"})`
                            : "FREE / LOCKED"}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                        <span>{u.role}</span>
                        <span>•</span>
                        <span
                          className={
                            u.active ? "text-emerald-400" : "text-red-400"
                          }
                        >
                          {u.active ? "Active" : "Disabled"}
                        </span>
                        <span>•</span>
                        <span className="font-mono text-[10px] text-indigo-300">
                          {linked
                            ? `Chat: ${linked.agyConversationId.slice(0, 8)}...`
                            : "No chat linked"}
                        </span>
                        {expiryText && (
                          <>
                            <span>•</span>
                            <span className="text-[10px] text-zinc-400">
                              Exp: {expiryText}
                            </span>
                          </>
                        )}
                        {u.contactInfo && (
                          <>
                            <span>•</span>
                            <span className="text-[10px] text-sky-300">
                              {u.contactInfo}
                            </span>
                          </>
                        )}
                        {u.acquisitionSource && (
                          <span className="inline-flex items-center whitespace-nowrap rounded-full border border-violet-500/35 bg-violet-500/15 px-2 py-0.5 text-[9px] font-semibold text-violet-200">
                            Src: {u.acquisitionSource}
                          </span>
                        )}
                        {(u.referralCount ?? 0) > 0 && (
                          <span className="inline-flex items-center whitespace-nowrap rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-semibold text-emerald-200">
                            {u.referralCount} referral{u.referralCount === 1 ? "" : "s"}
                          </span>
                        )}
                        {u.role !== "ADMIN" && u.mobileNumber && u.mobileNumber.replace(/[^0-9]/g, "").length >= 10 && (() => {
                          const rawDigits = u.mobileNumber!.replace(/[^0-9]/g, "");
                          const waPhone = rawDigits.length === 10 ? `91${rawDigits}` : rawDigits;
                          const firstName = (u.fullName || u.channelName || u.username).split(" ")[0];
                          const msg = (u.totalCreditsPurchased ?? 0) === 0
                            ? `Hey ${firstName}! Rahul here from Rivaansh Studio (@rivaanshprep). Aapne Rivaansh Studio par sign in kiya - koi bhi help chahiye 1st 3D Reel banane mein? Code VIP300 use karoge toh ₹99 mein 3 HD Reels trial par +300 FREE bonus credits mil jayenge: https://studio.rivaanshprep.com/login?coupon=VIP300`
                            : `Hey ${firstName}! Rahul here from Rivaansh Studio. Kaisa lag raha hai 3D Reel Studio? Koi bhi voice ya animation help chahiye toh yahin message kar dena!`;
                          return (
                            <a
                              href={`https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Send founder follow-up on WhatsApp"
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
                            >
                              WhatsApp
                            </a>
                          );
                        })()}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {onViewAsUser && (
                      <button
                        type="button"
                        onClick={() => onViewAsUser(u, true)}
                        title={`View all tabs (Chats, Videos, Social) as @${u.username}`}
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                          viewingUserId === u.id
                            ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                            : "border-sky-500/35 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20"
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5 shrink-0" />
                        <span>{viewingUserId === u.id ? "Viewing" : "View"}</span>
                      </button>
                    )}
                    {linked && (
                      <button
                        type="button"
                        disabled={restoringConvId === linked.id}
                        onClick={() => handleRestoreChatHistory(linked, u)}
                        title="Restore saved chat history from worker transcript"
                        className="rounded-lg border border-zinc-800 p-2 text-emerald-400 hover:bg-zinc-800 disabled:opacity-40"
                      >
                        {restoringConvId === linked.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <RotateCcw className="h-4 w-4" />
                        )}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setAssigningUserId(isEditingConv ? null : u.id);
                        setAssignConvId(linked?.agyConversationId || "");
                        setAssignConflict(null);
                      }}
                      title="Assign / Change Conversation ID"
                      className="rounded-lg border border-zinc-800 p-2 text-indigo-400 hover:bg-zinc-800"
                    >
                      <Link2 className="h-4 w-4" />
                    </button>
                    {u.id !== currentUserId && (
                      <>
                        <button
                          onClick={() => toggleActive(u)}
                          title={u.active ? "Disable user" : "Enable user"}
                          className="rounded-lg border border-zinc-800 p-2 text-zinc-300 hover:bg-zinc-800"
                        >
                          {u.active ? (
                            <Ban className="h-4 w-4 text-amber-400" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          )}
                        </button>
                        <button
                          onClick={() => handleDelete(u)}
                          title="Delete user"
                          className="rounded-lg border border-zinc-800 p-2 text-zinc-300 hover:bg-red-500/20 hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* 4-Hour Soft-Delete Recovery Banner */}
                {u.deletedAt && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px]">
                    <div className="flex items-center gap-2 text-red-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                      <span>
                        Pending permanent delete{" "}
                        <strong>{formatPurgeCountdown(u.purgeAt)}</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={updatingSubId === u.id}
                        onClick={() => handleRestore(u)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Restore User</span>
                      </button>
                      <button
                        type="button"
                        disabled={updatingSubId === u.id}
                        onClick={() => handleDelete(u, true)}
                        className="rounded-lg border border-red-500/40 bg-red-500/15 px-2 py-1 text-[10px] font-semibold text-red-300 transition hover:bg-red-500/25 disabled:opacity-50"
                      >
                        Purge Now
                      </button>
                    </div>
                  </div>
                )}

                {/* Google Sign-In Email Link (links existing account + chats to Continue with Google) */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2 text-[11px]">
                  <span className="truncate text-zinc-400">
                    Google Login:{" "}
                    <strong className={u.email ? "text-emerald-300" : "text-zinc-500"}>
                      {u.email || "Not linked (password login only)"}
                    </strong>
                  </span>
                  {editingEmailUserId === u.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="user@gmail.com"
                        className="w-44 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={updatingSubId === u.id}
                        onClick={() => saveGoogleEmail(u)}
                        className="rounded-lg bg-indigo-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingEmailUserId(null)}
                        className="rounded-lg border border-zinc-700 px-2 py-1 text-[10px] text-zinc-400 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingEmailUserId(u.id);
                        setEmailInput(u.email || "");
                      }}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] font-medium text-indigo-300 hover:border-indigo-500/40 hover:text-indigo-200"
                    >
                      {u.email ? "Change Gmail" : "Link Gmail"}
                    </button>
                  )}
                </div>

                {/* Per-User Studio Credit Wallet & Quick Admin Top-Up */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-zinc-400">
                    <Zap className="h-3 w-3 text-indigo-400" />
                    <span>Studio Credits:</span>
                    <strong className={u.role === "ADMIN" ? "text-amber-300" : (u.creditBalance ?? 0) > 0 ? "text-emerald-300" : "text-zinc-400"}>
                      {u.role === "ADMIN"
                        ? "Unlimited"
                        : `${(u.creditBalance ?? 0).toLocaleString()} cr`}
                    </strong>
                    {u.role !== "ADMIN" && (
                      <span className="text-[10px] text-zinc-500">
                        (used {(u.totalCreditsUsed ?? 0).toLocaleString()})
                      </span>
                    )}
                  </span>
                  {u.role !== "ADMIN" && (
                    <div className="flex flex-wrap items-center gap-1">
                      {[1000, 5000, 11000].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          disabled={updatingSubId === u.id}
                          onClick={() =>
                            adjustUserCredits(u, amt, `Admin quick top-up +${amt.toLocaleString()} credits`)
                          }
                          className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                        >
                          +{amt >= 1000 ? `${amt / 1000}k` : amt}
                        </button>
                      ))}
                      {(u.creditBalance ?? 0) >= 1000 && (
                        <button
                          type="button"
                          disabled={updatingSubId === u.id}
                          onClick={() =>
                            adjustUserCredits(u, -1000, "Admin manual deduction -1,000 credits")
                          }
                          className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
                        >
                          −1k
                        </button>
                      )}
                      {((u.creditBalance ?? 0) > 0 ||
                        (u.totalCreditsPurchased ?? 0) > 0 ||
                        (u.totalCreditsUsed ?? 0) > 0) &&
                        (confirmResetBillingId === u.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={updatingSubId === u.id}
                              onClick={() => resetUserBilling(u)}
                              className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                            >
                              Confirm Clear ₹0
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmResetBillingId(null)}
                              className="rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={updatingSubId === u.id}
                            onClick={() => setConfirmResetBillingId(u.id)}
                            title="Clear test payment orders, revenue & reset credits to 0"
                            className="rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            Clear ₹0
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                {/* Per-User ElevenLabs Credits Used */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-2 text-[11px]">
                  <span className="text-zinc-400">
                    ElevenLabs Credits Used:{" "}
                    <strong className="text-indigo-300">
                      {(u.elevenLabsCreditsUsed ?? 0).toLocaleString()} credits
                    </strong>
                    <span className="ml-1 text-[10px] text-zinc-500">
                      ({((u.elevenLabsAudioSeconds ?? 0) / 60).toFixed(1)} min audio)
                    </span>
                  </span>
                  {(u.elevenLabsCreditsUsed ?? 0) > 0 && (
                    <button
                      type="button"
                      disabled={updatingSubId === u.id}
                      onClick={() => resetUserElevenLabsCredits(u)}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] font-medium text-zinc-400 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {/* Admin Subscription Controls (for non-Admin users) */}
                {u.role !== "ADMIN" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2 text-[11px]">
                    <span className="text-zinc-400">
                      Studio Access:{" "}
                      <strong className={isSub ? "text-emerald-300" : isPendingSub ? "text-amber-300" : "text-zinc-300"}>
                        {isSub ? "Active (Prepaid Credits)" : isPendingSub ? "Pending" : "Locked (0 Credits)"}
                      </strong>
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isSub && (
                        <button
                          type="button"
                          disabled={updatingSubId === u.id}
                          onClick={() => updateSubscription(u, "ACTIVE", 0)}
                          className="whitespace-nowrap rounded-lg bg-emerald-600/90 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                        >
                          Unlock Studio
                        </button>
                      )}
                      {isSub && (
                        <button
                          type="button"
                          disabled={updatingSubId === u.id}
                          onClick={() => updateSubscription(u, "INACTIVE")}
                          className="whitespace-nowrap rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[10px] font-semibold text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
                        >
                          Lock Chat
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Hard Security Gate: Per-User Google Flow Studio Enable/Lock + Usage */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-2 text-[11px]">
                  <span className="text-zinc-400">
                    Google Flow Studio:{" "}
                    <strong className={u.flowStudioEnabled || u.role === "ADMIN" ? "text-fuchsia-300" : "text-zinc-500"}>
                      {u.role === "ADMIN"
                        ? "Always Enabled (Admin)"
                        : u.flowStudioEnabled
                        ? "Enabled (High-Credit Gate)"
                        : "Locked (Off)"}
                    </strong>
                    {(u.flowScenesGenerated ?? 0) > 0 && (
                      <span className="ml-1.5 text-[10px] text-zinc-500">
                        ({u.flowScenesGenerated} scenes • {(u.flowCreditsUsed ?? 0).toLocaleString()} cr)
                      </span>
                    )}
                  </span>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {(u.flowStudioEnabled || u.role === "ADMIN") && (
                      <>
                        <button
                          type="button"
                          disabled={updatingSubId === u.id}
                          onClick={() => trainFlowStudioForUser(u)}
                          title="Provision universal style-agnostic FLOW_AGENTS.md (if missing) & train all 3 Google Flow chats"
                          className="whitespace-nowrap shrink-0 rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-[10px] font-semibold text-violet-200 transition hover:bg-violet-500/25 disabled:opacity-50"
                        >
                          Train Flow
                        </button>
                        {users.length > 1 && (
                          <button
                            type="button"
                            disabled={updatingSubId === u.id}
                            onClick={() => openTransferFlowModal(u)}
                            title="Move all 3 Google Flow chats & Flow library from this channel into another channel"
                            className="whitespace-nowrap shrink-0 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[10px] font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                          >
                            Move Flow
                          </button>
                        )}
                      </>
                    )}
                    {u.role !== "ADMIN" && (
                      <button
                        type="button"
                        disabled={updatingSubId === u.id}
                        onClick={() => toggleFlowStudio(u)}
                        className={`whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-50 ${
                          u.flowStudioEnabled
                            ? "border border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25"
                            : "bg-fuchsia-600/90 text-white hover:bg-fuchsia-500"
                        }`}
                      >
                        {u.flowStudioEnabled ? "Lock Flow" : "Enable Flow"}
                      </button>
                    )}
                  </div>
                </div>

                {/* Motion Chat Hybrid Google Flow (1-5 Omni 1.2 Flash Text-to-Video B-Roll Clips) */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-2 text-[11px]">
                  <span className="min-w-0 flex-1 text-zinc-400">
                    Motion Chat Flow Clips:{" "}
                    <strong className={u.motionFlowEnabled ? "text-sky-300" : "text-zinc-500"}>
                      {u.motionFlowEnabled
                        ? `On (${u.motionFlowModel === "OMNI_1_2_FLASH" ? "Omni 1.2 Flash" : u.motionFlowModel || "Omni 1.2 Flash"} • ${
                            u.motionFlowGenerationMode === "TEXT_TO_VIDEO" ? "T2V" : u.motionFlowGenerationMode || "T2V"
                          } • 1–${u.motionFlowMaxClips || 5} clips)`
                        : "Off (Pure Motion Graphics)"}
                    </strong>
                  </span>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={updatingSubId === u.id}
                      onClick={() => toggleMotionHybridFlow(u)}
                      className={`whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-50 ${
                        u.motionFlowEnabled
                          ? "border border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                          : "bg-sky-600/90 text-white hover:bg-sky-500"
                      }`}
                    >
                      {u.motionFlowEnabled ? "Disable Motion Flow" : "Enable Motion Flow"}
                    </button>
                  </div>
                </div>

                {/* Admin Daily Priority Video Limit (soft fair-use quota, default 4/day) */}
                {u.role !== "ADMIN" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-2 text-[11px]">
                    <span className="text-zinc-400">
                      Priority Videos / Day:{" "}
                      <strong className="text-indigo-300">
                        {u.dailyVideoLimit ?? 4}/day
                      </strong>
                      <span className="ml-1 text-[10px] text-zinc-500">
                        (beyond limit → standard queue)
                      </span>
                    </span>
                    <div className="flex items-center gap-1">
                      {[2, 4, 6, 10].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={updatingSubId === u.id}
                          onClick={() => updateDailyLimit(u, preset)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                            (u.dailyVideoLimit ?? 4) === preset
                              ? "bg-indigo-600 text-white"
                              : "border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white"
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Admin Max Video Length Lock (enforced on chat + ElevenLabs TTS calls) */}
                {u.role !== "ADMIN" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-2 text-[11px]">
                    <span className="text-zinc-400">
                      Max Video Length:{" "}
                      <strong className={(u.maxVideoMinutes ?? 3) === 0 ? "text-emerald-300" : "text-amber-300"}>
                        {(u.maxVideoMinutes ?? 3) === 0
                          ? "Unlimited (Long Videos)"
                          : `0–${u.maxVideoMinutes ?? 3} min only`}
                      </strong>
                      <span className="ml-1 text-[10px] text-zinc-500">
                        (ElevenLabs validated)
                      </span>
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {[
                        { val: 3, label: "0–3 min" },
                        { val: 5, label: "0–5 min" },
                        { val: 10, label: "0–10 min" },
                        { val: 0, label: "Unlimited" },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          disabled={updatingSubId === u.id}
                          onClick={() => updateMaxVideoMinutes(u, opt.val)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
                            (u.maxVideoMinutes ?? 3) === opt.val
                              ? opt.val === 0
                                ? "bg-emerald-600 text-white"
                                : "bg-amber-600 text-white"
                              : "border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {linked && (
                  <div className="space-y-2 border-t border-zinc-800/80 pt-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-zinc-400">Agent Runner (Admin-only)</span>
                      <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-950 p-0.5 text-[10px] font-medium">
                        <button
                          type="button"
                          onClick={() => handleSetExecMode(linked.id, "LOCAL")}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                            (linked.executionMode || "LOCAL") === "LOCAL"
                              ? "bg-indigo-600 text-white"
                              : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          <Laptop className="h-3 w-3" />
                          <span>Local PC</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetExecMode(linked.id, "REMOTE")}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                            linked.executionMode === "REMOTE"
                              ? "bg-emerald-600 text-white"
                              : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          <Cloud className="h-3 w-3" />
                          <span>Remote</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-2.5">
                      {allEditableConvs.length > 1 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2">
                          <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-amber-200">
                            Quick Switch All ({allEditableConvs.length} Chats)
                          </span>
                          <select
                            aria-label={`@${u.username} bulk AI model`}
                            value=""
                            onChange={(e) => {
                              if (!e.target.value) return;
                              handleSetBulkModels(
                                allEditableConvs,
                                e.target.value,
                                `@${u.username}`
                              );
                            }}
                            className="min-w-0 flex-1 max-w-[215px] rounded-xl border border-amber-500/35 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-amber-200 focus:border-amber-400 focus:outline-none"
                          >
                            <option value="">Switch all {allEditableConvs.length} chats to...</option>
                            {MODEL_OPTIONS.filter((opt) => Boolean(opt.value)).map((opt) => (
                              <option key={`bulk-${opt.value}`} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {[
                        {
                          title: "Motion AI Models (3 Chats)",
                          subtitle: "Prompt → Analyze → Video",
                          rows: motionModelRows,
                          selectCls: "text-indigo-200 focus:border-indigo-500",
                        },
                        ...(flowModelRows.some((r) => Boolean(r.conv))
                          ? [
                              {
                                title: "Google Flow AI Models (3 Chats)",
                                subtitle: "Flow Prompt → Flow Analyze → Flow Video",
                                rows: flowModelRows,
                                selectCls: "text-fuchsia-200 focus:border-fuchsia-500",
                              },
                            ]
                          : []),
                      ].map((group) => (
                        <div key={group.title} className="space-y-1.5 pt-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                              {group.title}
                            </span>
                            <span className="hidden shrink-0 whitespace-nowrap text-[10px] text-zinc-500 sm:inline">
                              {group.subtitle}
                            </span>
                          </div>
                          {group.rows.map((row) =>
                            row.conv ? (
                              <div
                                key={row.key}
                                className="flex items-center justify-between gap-2"
                              >
                                <span
                                  className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${row.badgeCls}`}
                                >
                                  {row.label}
                                </span>
                                <select
                                  aria-label={`@${u.username} ${row.label} chat AI model`}
                                  value={row.conv.model || row.defaultModel}
                                  onChange={(e) =>
                                    handleSetModel(
                                      row.conv!.id,
                                      e.target.value,
                                      `@${u.username} ${row.label}`
                                    )
                                  }
                                  className={`min-w-0 flex-1 max-w-[215px] rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium focus:outline-none ${group.selectCls}`}
                                >
                                  {MODEL_OPTIONS.map((opt) => (
                                    <option key={opt.value || "auto"} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ) : null
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="inline-flex items-center gap-1.5 text-zinc-400">
                        <span>Studio Training (All 3 Chats)</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                            u.role === "ADMIN" || u.studioTrainingStatus === "READY"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : u.studioTrainingStatus === "TRAINING"
                              ? "bg-amber-500/20 text-amber-300"
                              : u.studioTrainingStatus === "FAILED"
                              ? "bg-red-500/20 text-red-300"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {u.role === "ADMIN" || u.studioTrainingStatus === "READY"
                            ? "3/3 Trained"
                            : u.studioTrainingStatus === "TRAINING"
                            ? "Training..."
                            : u.studioTrainingStatus === "FAILED"
                            ? "Retry Needed"
                            : "Not Trained"}
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={trainingUserId === u.id}
                        onClick={() => handleTrainStudio(u)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[10px] font-semibold text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-50"
                      >
                        {trainingUserId === u.id ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin" />
                            <span>Training...</span>
                          </>
                        ) : (
                          <span>Train All 3 Chats</span>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {isEditingConv && (
                  <div className="space-y-2 border-t border-zinc-800 pt-2.5">
                    {available.length > 0 && (
                      <select
                        value={assignConvId}
                        onChange={(e) => setAssignConvId(e.target.value)}
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200"
                      >
                        <option value="">
                          Pick a conversation from PC ({available.length})...
                        </option>
                        {available.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title} ({c.id.slice(0, 8)}...)
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={assignConvId}
                        onChange={(e) => {
                          setAssignConvId(e.target.value);
                          setAssignConflict(null);
                        }}
                        placeholder="Paste Antigravity conversationId"
                        className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-white"
                      />
                      <button
                        onClick={() => handleAssignConv(u)}
                        disabled={savingAssign || !assignConvId.trim()}
                        className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                      >
                        {savingAssign ? "Saving..." : "Save"}
                      </button>
                    </div>
                    {assignConflict && assignConflict.userId === u.id && (
                      <div className="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                        <div>{assignConflict.message}</div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={savingAssign}
                            onClick={() =>
                              handleAssignConv(u, {
                                reassign: assignConflict.needsReassign,
                                replaceExisting: assignConflict.needsReplace || true,
                              })
                            }
                            className="rounded-lg bg-amber-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                          >
                            {assignConflict.needsReassign
                              ? `Confirm Move to @${u.username}`
                              : `Confirm Replace @${u.username}'s Chat`}
                          </button>
                          <button
                            type="button"
                            onClick={() => setAssignConflict(null)}
                            className="rounded-lg border border-zinc-700 px-2.5 py-1 text-[10px] text-zinc-300 hover:text-white"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Move / Transfer Google Flow Studio Modal */}
      {transferSourceUser && (
        <div
          onClick={() => {
            if (!transferringFlow) setTransferSourceUser(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-3xl border border-sky-500/30 bg-zinc-950 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-800 bg-gradient-to-r from-sky-950/50 via-zinc-900 to-zinc-950 px-5 py-4">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-bold text-white">
                  Move Google Flow Studio from @{transferSourceUser.username}
                </h3>
                <p className="truncate text-[11px] text-zinc-400">
                  Moves all 3 Flow chats, history &amp; Flow media (keeps Motion Studio untouched)
                </p>
              </div>
              <button
                type="button"
                disabled={transferringFlow}
                onClick={() => setTransferSourceUser(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-5 text-xs text-zinc-200">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Destination Channel
                </label>
                <select
                  value={transferTargetId}
                  onChange={(e) => setTransferTargetId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                >
                  {users
                    .filter((candidate) => candidate.id !== transferSourceUser.id)
                    .map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.channelName || candidate.username} (@{candidate.username})
                      </option>
                    ))}
                </select>
              </div>

              <label className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-2.5">
                <input
                  type="checkbox"
                  checked={transferClearTargetFlow}
                  onChange={(e) => setTransferClearTargetFlow(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-700"
                />
                <span className="text-[11px] text-zinc-300">
                  <strong className="text-white">Replace / clear target&apos;s old Flow chat</strong>{" "}
                  (removes old Flow messages &amp; old Flow gallery entries on destination before moving; Motion Studio stays safe)
                </span>
              </label>

              <label className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-2.5">
                <input
                  type="checkbox"
                  checked={transferMoveSocial}
                  onChange={(e) => setTransferMoveSocial(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-700"
                />
                <span className="text-[11px] text-zinc-300">
                  <strong className="text-white">Also move Flow Drive / YouTube tokens</strong>{" "}
                  (leave unchecked if destination uses a different Gmail)
                </span>
              </label>

              <label className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-2.5">
                <input
                  type="checkbox"
                  checked={transferDisableSource}
                  onChange={(e) => setTransferDisableSource(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-700"
                />
                <span className="text-[11px] text-zinc-300">
                  <strong className="text-white">Lock Flow Studio on @{transferSourceUser.username}</strong>{" "}
                  after move
                </span>
              </label>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={transferringFlow}
                  onClick={() => setTransferSourceUser(null)}
                  className="flex-1 rounded-xl border border-zinc-700 bg-zinc-900 py-2.5 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={transferringFlow || !transferTargetId}
                  onClick={confirmTransferFlowStudio}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-600 py-2.5 text-xs font-bold text-white transition hover:bg-sky-500 disabled:opacity-50"
                >
                  {transferringFlow ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Moving Flow...</span>
                    </>
                  ) : (
                    <span>Move Flow Now</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete User Confirmation Popup Modal */}
      {deletingUser && (
        <div
          onClick={() => {
            if (!confirmingDelete) setDeletingUser(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm overflow-hidden rounded-3xl border border-red-500/30 bg-zinc-950 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-800 bg-gradient-to-r from-red-950/50 via-zinc-900 to-zinc-950 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-500/20 text-red-400 ring-1 ring-red-500/30">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-white">
                    {deletingPermanent
                      ? `Permanently Purge @${deletingUser.username}?`
                      : `Delete @${deletingUser.username}?`}
                  </h3>
                  <p className="truncate text-[11px] text-zinc-400">
                    {deletingUser.channelName || deletingUser.username}
                    {deletingUser.email ? ` • ${deletingUser.email}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={confirmingDelete}
                onClick={() => setDeletingUser(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5">
              {deletingPermanent ? (
                <p className="text-xs leading-relaxed text-zinc-300">
                  This will <strong className="text-red-300">permanently purge</strong>{" "}
                  everything immediately (cannot be undone):
                </p>
              ) : (
                <p className="text-xs leading-relaxed text-zinc-300">
                  Login will be disabled immediately, and all data will be kept
                  safely for <strong className="text-amber-300">4 hours</strong>{" "}
                  so you can click <strong>Restore</strong> if deleted by mistake.
                  After 4 hours, everything is permanently deleted automatically:
                </p>
              )}
              <ul className="space-y-1.5 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-3 text-[11px] text-zinc-300">
                <li>• User account, login &amp; subscription record</li>
                <li>• All linked chats (Video, Analyze, Prompt) &amp; message history</li>
                <li>• All video library records &amp; publish jobs</li>
                <li>• All connected YouTube, Facebook, Instagram &amp; Drive tokens</li>
              </ul>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={confirmingDelete}
                  onClick={() => setDeletingUser(null)}
                  className="flex-1 rounded-xl border border-zinc-700 bg-zinc-900 py-2.5 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={confirmingDelete}
                  onClick={confirmDeleteUser}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-600 py-2.5 text-xs font-bold text-white shadow-lg shadow-red-950/50 transition hover:bg-red-500 disabled:opacity-50"
                >
                  {confirmingDelete ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{deletingPermanent ? "Purging..." : "Moving..."}</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>
                        {deletingPermanent ? "Purge Forever" : "Delete (4h Undo)"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
