"use client";

import { useEffect, useState } from "react";
import {
  adminUsersApi,
  ConnectorStatusDto,
  ConversationDto,
  conversationsApi,
  UserDto,
} from "@/lib/api";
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
} from "lucide-react";

const MODEL_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Auto (PC Default)" },
  { value: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
  { value: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  { value: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)" },
  { value: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (XHigh)" },
  { value: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
  { value: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { value: "gemini-4-argon-high", label: "Gemini 4 Argon (High)" },
  { value: "gemini-4-hydrogen-xhigh", label: "Gemini 4 Hydrogen (XHigh)" },
  { value: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)" },
  { value: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)" },
  { value: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
  { value: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
];

export function TeamPanel({
  currentUserId,
  connectorStatus,
}: {
  currentUserId: string;
  connectorStatus: ConnectorStatusDto | null;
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

  async function handleAssignConv(u: UserDto) {
    if (!assignConvId.trim()) return;
    setSavingAssign(true);
    setError(null);
    try {
      await conversationsApi.link({
        agyConversationId: assignConvId.trim(),
        title: `${u.channelName || u.username} Chat`,
        userId: u.id,
      });
      setAssigningUserId(null);
      setAssignConvId("");
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to assign conversation ID"
      );
    } finally {
      setSavingAssign(false);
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

  async function handleSetModel(convId: string, model: string) {
    setError(null);
    try {
      const updated = await conversationsApi.setModel(convId, model);
      setAllConvs((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setNotice(
        `Model updated to ${
          MODEL_OPTIONS.find((m) => m.value === model)?.label || model || "Auto"
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update model");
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

  async function handleDelete(u: UserDto) {
    if (!confirm(`Delete user "${u.username}"?`)) return;
    try {
      await adminUsersApi.remove(u.id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  const available = connectorStatus?.availableConversations || [];

  return (
    <div className="space-y-5">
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

      <section className="space-y-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Users &amp; Assigned Chats ({users.length})
        </h2>
        {loading ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-400">
            Loading accounts...
          </div>
        ) : (
          users.map((u) => {
            const linked = allConvs.find((c) => c.userId === u.id);
            const isEditingConv = assigningUserId === u.id;
            return (
              <div
                key={u.id}
                className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-800 text-zinc-300">
                      {u.role === "ADMIN" ? (
                        <Shield className="h-4 w-4 text-amber-400" />
                      ) : (
                        <Smartphone className="h-4 w-4 text-indigo-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-white">
                          {u.channelName || u.username}
                        </span>
                        <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                          @{u.username}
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
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        setAssigningUserId(isEditingConv ? null : u.id);
                        setAssignConvId(linked?.agyConversationId || "");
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

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-zinc-400">AI Model (Per-Chat)</span>
                      <select
                        value={linked.model || ""}
                        onChange={(e) => handleSetModel(linked.id, e.target.value)}
                        className="rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-indigo-200 focus:border-indigo-500 focus:outline-none"
                      >
                        {MODEL_OPTIONS.map((opt) => (
                          <option key={opt.value || "auto"} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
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
                        onChange={(e) => setAssignConvId(e.target.value)}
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
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
