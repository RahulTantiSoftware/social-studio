"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChatMessageDto,
  ConnectorStatusDto,
  ConversationDto,
  conversationsApi,
} from "@/lib/api";
import {
  MessageSquare,
  RefreshCw,
  Send,
  Loader2,
  Link2,
} from "lucide-react";

export interface StreamState {
  conversationId: string;
  text: string;
  running: boolean;
  error?: string;
}

export function ChatsPanel({
  isAdmin,
  connectorStatus,
  lastSseMessage,
  streamState,
}: {
  isAdmin: boolean;
  connectorStatus: ConnectorStatusDto | null;
  lastSseMessage: { conversationId: string; message: ChatMessageDto } | null;
  streamState: StreamState | null;
}) {
  const [selected, setSelected] = useState<ConversationDto | null>(null);
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [agyIdInput, setAgyIdInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [linking, setLinking] = useState(false);
  const [promptInput, setPromptInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  async function loadUserChat() {
    setLoading(true);
    try {
      const list = await conversationsApi.list();
      if (list.length > 0) {
        await openConversation(list[0]);
      } else {
        setSelected(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load chat");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUserChat();
  }, []);

  async function openConversation(conv: ConversationDto) {
    setSelected(conv);
    setError(null);
    setLoadingMsgs(true);
    try {
      setMessages(await conversationsApi.messages(conv.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load messages");
    } finally {
      setLoadingMsgs(false);
    }
  }

  useEffect(() => {
    if (!lastSseMessage || !selected) return;
    if (lastSseMessage.conversationId === selected.id) {
      setMessages((prev) =>
        prev.some((m) => m.id === lastSseMessage.message.id)
          ? prev
          : [...prev, lastSseMessage.message]
      );
    }
  }, [lastSseMessage, selected]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streamState?.text]);

  async function handleAdminLink(e: React.FormEvent) {
    e.preventDefault();
    if (!agyIdInput.trim()) return;
    setLinking(true);
    setError(null);
    try {
      const linked = await conversationsApi.link({
        agyConversationId: agyIdInput.trim(),
        title: titleInput.trim() || undefined,
      });
      setAgyIdInput("");
      setTitleInput("");
      await openConversation(linked);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to link chat");
    } finally {
      setLinking(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !promptInput.trim() || sending) return;
    const text = promptInput.trim();
    setSending(true);
    setError(null);
    try {
      const res = await conversationsApi.sendMessage(selected.id, text);
      setPromptInput("");
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send prompt");
    } finally {
      setSending(false);
    }
  }

  const pcOnline = Boolean(connectorStatus?.online);

  if (loading) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400">
        Loading your chat...
      </div>
    );
  }

  if (selected) {
    const isStreamingHere =
      streamState?.conversationId === selected.id && streamState.running;
    const streamErrorHere =
      streamState?.conversationId === selected.id ? streamState.error : undefined;

    return (
      <div className="flex w-full min-w-0 flex-col gap-3 overflow-x-hidden pb-16">
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-3.5 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <MessageSquare className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">
                {selected.title}
              </div>
              <div className="truncate font-mono text-[10px] text-zinc-500">
                {selected.agyConversationId}
              </div>
            </div>
          </div>
          <button
            onClick={() => openConversation(selected)}
            title="Refresh messages"
            className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>

        {(error || streamErrorHere) && (
          <div className="break-words [overflow-wrap:anywhere] rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error || streamErrorHere}
          </div>
        )}

        <div className="space-y-3 overflow-x-hidden">
          {loadingMsgs ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4 text-center text-xs text-zinc-400">
              Loading synced transcript...
            </div>
          ) : messages.length === 0 && !isStreamingHere ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-xs text-zinc-400">
              No messages yet. Send a message below to chat with your Antigravity
              studio!
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex min-w-0 ${
                  m.role === "USER" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[88%] min-w-0 overflow-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                    m.role === "USER"
                      ? "bg-indigo-600 text-white"
                      : "border border-zinc-800 bg-zinc-900 text-zinc-200"
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))
          )}

          {isStreamingHere && (
            <div className="flex min-w-0 justify-start">
              <div className="max-w-[88%] min-w-0 overflow-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl border border-indigo-500/40 bg-zinc-900 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-200">
                {streamState?.text ? (
                  streamState.text
                ) : (
                  <span className="inline-flex items-center gap-2 text-indigo-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Antigravity is thinking on your PC...
                  </span>
                )}
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Sticky Composer */}
        <form
          onSubmit={handleSend}
          className="fixed bottom-16 left-0 right-0 z-10 mx-auto flex max-w-2xl items-center gap-2 border-t border-zinc-800 bg-zinc-950/95 px-4 py-2.5 backdrop-blur"
        >
          <input
            type="text"
            disabled={!pcOnline || sending || isStreamingHere}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={
              !pcOnline
                ? "PC is offline — connect pc-connector to chat"
                : isStreamingHere
                ? "Antigravity is responding..."
                : "Message Antigravity (e.g. Generate a 15s reel)..."
            }
            className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!pcOnline || sending || isStreamingHere || !promptInput.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-500 disabled:opacity-40"
          >
            {sending || isStreamingHere ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </form>
      </div>
    );
  }

  // No conversation assigned yet
  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 text-center">
        <MessageSquare className="mx-auto mb-3 h-8 w-8 text-indigo-400" />
        <h2 className="text-sm font-semibold text-white">
          No Chat Assigned Yet
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Your admin hasn&apos;t linked an Antigravity conversation ID to your
          account yet. Ask your admin to assign it from the Team tab.
        </p>
      </div>
    );
  }

  const available = connectorStatus?.availableConversations || [];

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
        <Link2 className="h-4 w-4 text-indigo-400" />
        Link Your Admin Antigravity Conversation ID
      </div>
      {error && (
        <div className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}
      <form onSubmit={handleAdminLink} className="space-y-3">
        {available.length > 0 && (
          <select
            value={agyIdInput}
            onChange={(e) => {
              const id = e.target.value;
              setAgyIdInput(id);
              const found = available.find((c) => c.id === id);
              if (found && !titleInput) setTitleInput(found.title);
            }}
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">
              Pick a conversation discovered on your PC ({available.length})...
            </option>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.id.slice(0, 8)}...)
              </option>
            ))}
          </select>
        )}

        <div className="grid gap-2.5 sm:grid-cols-2">
          <input
            type="text"
            required
            placeholder="Antigravity conversationId"
            value={agyIdInput}
            onChange={(e) => setAgyIdInput(e.target.value)}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            placeholder="Display title (optional)"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={linking}
          className="w-full rounded-xl bg-indigo-600 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {linking ? "Linking..." : "Link Conversation & Sync"}
        </button>
      </form>
    </section>
  );
}
