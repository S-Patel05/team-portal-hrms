"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Download, FileText, MessageCircle, MoreHorizontal, Pencil, SmilePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/shell/user-avatar";
import { AreaTile } from "@/components/shell/area-tile";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { cn } from "@/lib/utils";
import { fmtListDay, fmtLongDay } from "@/platform/time/display";
import { QUICK_REACTIONS } from "../format";
import { deleteChatMessage, editChatMessage, getChatAttachmentUrl, getChatMessage, getChatMessages, markChatRead, sendChatMessage, toggleChatReaction } from "../actions";
import type { AttachmentDTO, ChannelDetail, MessageDTO } from "../service";
import { Composer, decodeMentions, formatBytes } from "./composer";
import { MessageBody } from "./message-body";
import { CHAT_CHANNELS_KEY, CHAT_UNREAD_KEY, useChatEvents } from "./use-chat";

const GROUP_GAP_MS = 5 * 60_000;

function dayKey(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}
function dayLabel(iso: string, tz: string) {
  const k = dayKey(iso, tz);
  const now = Date.now();
  if (k === dayKey(new Date(now).toISOString(), tz)) return "Today";
  if (k === dayKey(new Date(now - 86_400_000).toISOString(), tz)) return "Yesterday";
  const sameYear = k.slice(0, 4) === dayKey(new Date(now).toISOString(), tz).slice(0, 4);
  return sameYear ? fmtListDay(iso, tz) : fmtLongDay(iso, tz, { year: true });
}
function timeLabel(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}
function fullTime(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(new Date(iso));
}

function upsert(list: MessageDTO[], m: MessageDTO): MessageDTO[] {
  const i = list.findIndex((x) => x.id === m.id);
  if (i >= 0) {
    const next = list.slice();
    next[i] = m;
    return next;
  }
  const next = [...list, m];
  next.sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1));
  return next;
}

/**
 * One conversation: messages grouped by day and author, infinite scroll upward, a "new
 * messages" divider with a jump control, reactions, edit/delete, attachments, a typing line
 * and the composer. Live over SSE (`chat:<me>`), with polling as the fallback.
 */
export function Conversation({
  channel,
  selfId,
  timeZone,
  focusMessageId,
  className,
  compact,
  highlight,
}: {
  channel: ChannelDetail;
  selfId: string;
  timeZone: string;
  focusMessageId?: string | null;
  className?: string;
  compact?: boolean;
  highlight?: string;
}) {
  const qc = useQueryClient();
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [older, setOlder] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MessageDTO | null>(null);
  const [typing, setTyping] = useState<Record<string, { name: string; until: number }>>({});
  const [atBottom, setAtBottom] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [newBelow, setNewBelow] = useState(0);
  const [unreadAbove, setUnreadAbove] = useState(false);
  // The read position when the conversation was opened: drives the divider and "jump to unread".
  const [readMark] = useState<string | null>(channel.lastReadAt);
  const scroller = useRef<HTMLDivElement>(null);
  const topSentinel = useRef<HTMLDivElement>(null);
  const keepFromBottom = useRef<number | null>(null);
  const initialScrollDone = useRef(false);
  const markTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const firstUnread = useMemo(() => {
    // Never opened (e.g. a manager looking in): no read position, so nothing is marked "new".
    if (!readMark) return null;
    return messages.find((m) => !m.mine && !m.deleted && m.createdAt > readMark) ?? null;
  }, [messages, readMark]);
  const unreadCount = useMemo(() => (firstUnread ? messages.filter((m) => !m.mine && !m.deleted && m.createdAt >= firstUnread.createdAt).length : 0), [messages, firstUnread]);

  const markRead = useCallback(() => {
    if (markTimer.current) clearTimeout(markTimer.current);
    markTimer.current = setTimeout(async () => {
      if (document.visibilityState !== "visible") return;
      const r = await markChatRead({ channelId: channel.id });
      if (r.ok) {
        void qc.invalidateQueries({ queryKey: CHAT_UNREAD_KEY });
        void qc.invalidateQueries({ queryKey: CHAT_CHANNELS_KEY });
      }
    }, 600);
  }, [channel.id, qc]);

  // ---------------------------------------------------------------- loading
  const loadLatest = useCallback(async () => {
    const r = await getChatMessages({ channelId: channel.id, limit: 40 });
    if (!r.ok) {
      setError(r.error.message);
      setLoading(false);
      return;
    }
    setMessages((prev) => {
      if (prev.length === 0) return r.data.messages;
      let next = prev;
      for (const m of r.data.messages) next = upsert(next, m);
      return next;
    });
    setOlder((o) => (initialScrollDone.current ? o : r.data.olderCursor));
    setLoading(false);
  }, [channel.id]);

  const loadOlder = useCallback(async (): Promise<MessageDTO[] | null> => {
    if (!older || loadingOlder) return null;
    setLoadingOlder(true);
    const el = scroller.current;
    keepFromBottom.current = el ? el.scrollHeight - el.scrollTop : null;
    const r = await getChatMessages({ channelId: channel.id, before: older, limit: 40 });
    setLoadingOlder(false);
    if (!r.ok) {
      toast.error(r.error.message);
      return null;
    }
    setMessages((prev) => [...r.data.messages.filter((m) => !prev.some((p) => p.id === m.id)), ...prev]);
    setOlder(r.data.olderCursor);
    return r.data.messages;
  }, [older, loadingOlder, channel.id]);

  // The parent keys this component by channel, so state starts fresh for each conversation.
  useEffect(() => {
    // Fetches, then sets state after the response (never synchronously).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadLatest();
  }, [loadLatest]);

  // Keep the viewport anchored when older messages are prepended.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && keepFromBottom.current !== null) {
      el.scrollTop = el.scrollHeight - keepFromBottom.current;
      keepFromBottom.current = null;
    }
  }, [messages]);

  /** Centre a message inside the log only; never scroll the window or other ancestors. */
  const centreInLog = useCallback((node: HTMLElement, smooth: boolean) => {
    const el = scroller.current;
    if (!el) return;
    const offset = node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    const top = Math.max(0, offset - el.clientHeight / 2 + node.offsetHeight / 2);
    el.scrollTo({ top, behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  }, []);

  const scrollToMessage = useCallback((id: string, smooth = true) => {
    const node = document.getElementById(`msg-${id}`);
    if (!node) return false;
    centreInLog(node, smooth);
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 2200);
    return true;
  }, [centreInLog]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
    setNewBelow(0);
  }, []);

  // Initial position: the linked message, else the first unread, else the bottom.
  useEffect(() => {
    if (loading || initialScrollDone.current || messages.length === 0) {
      if (!loading && messages.length === 0) initialScrollDone.current = true;
      return;
    }
    const target = focusMessageId;
    if (target && !messages.some((m) => m.id === target) && older) {
      queueMicrotask(() => void loadOlder());
      return;
    }
    initialScrollDone.current = true;
    requestAnimationFrame(() => {
      if (target && scrollToMessage(target, false)) return;
      if (firstUnread && firstUnread.id !== messages[0]?.id) {
        const node = document.getElementById(`msg-${firstUnread.id}`);
        if (node) centreInLog(node, false);
      } else scrollToBottom();
      markRead();
    });
  }, [loading, messages, focusMessageId, older, loadOlder, scrollToMessage, scrollToBottom, centreInLog, firstUnread, markRead]);

  // Infinite scroll upward.
  useEffect(() => {
    const el = topSentinel.current;
    const root = scroller.current;
    if (!el || !root) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && initialScrollDone.current) void loadOlder();
    }, { root, rootMargin: "200px 0px 0px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadOlder]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAtBottom(bottom);
    const divider = firstUnread ? document.getElementById(`msg-${firstUnread.id}`) : null;
    setUnreadAbove(Boolean(divider && divider.getBoundingClientRect().bottom < el.getBoundingClientRect().top));
    if (bottom) {
      setNewBelow(0);
      markRead();
    }
  };

  const jumpToUnread = () => {
    if (firstUnread) scrollToMessage(firstUnread.id);
  };

  // ---------------------------------------------------------------- realtime
  const refreshOne = useCallback(
    async (messageId: string, isNew: boolean) => {
      const r = await getChatMessage({ messageId });
      if (!r.ok) return;
      const el = scroller.current;
      const wasBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 80 : true;
      setMessages((prev) => upsert(prev, r.data));
      if (isNew) {
        if (wasBottom || r.data.mine) {
          requestAnimationFrame(() => scrollToBottom(true));
          markRead();
        } else setNewBelow((n) => n + 1);
      } else if (wasBottom) requestAnimationFrame(() => scrollToBottom(false));
    },
    [markRead, scrollToBottom],
  );

  useChatEvents(
    selfId,
    (e) => {
      const d = e.data;
      if (d.channelId !== channel.id) return;
      if (d.type === "chat.typing" && d.employeeId && d.name) {
        const id = d.employeeId;
        const name = d.name;
        setTyping((t) => ({ ...t, [id]: { name, until: Date.now() + 5000 } }));
        return;
      }
      if (!d.messageId) return;
      if (d.type === "chat.message" && d.authorId) {
        const a = d.authorId;
        setTyping((t) => {
          if (!t[a]) return t;
          const next = { ...t };
          delete next[a];
          return next;
        });
      }
      void refreshOne(d.messageId, d.type === "chat.message");
    },
    () => void loadLatest(),
  );

  useEffect(() => {
    if (Object.keys(typing).length === 0) return;
    const t = setInterval(() => {
      const now = Date.now();
      setTyping((cur) => {
        const next = Object.fromEntries(Object.entries(cur).filter(([, v]) => v.until > now));
        return Object.keys(next).length === Object.keys(cur).length ? cur : next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [typing]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && atBottom) markRead();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [atBottom, markRead]);

  // ---------------------------------------------------------------- actions
  const send = async (body: string, attachmentIds: string[]) => {
    const r = await sendChatMessage({ channelId: channel.id, body, attachmentIds });
    if (!r.ok) {
      toast.error(r.error.message);
      return false;
    }
    setMessages((prev) => upsert(prev, r.data));
    requestAnimationFrame(() => scrollToBottom(true));
    return true;
  };

  const saveEdit = async (id: string, body: string) => {
    const r = await editChatMessage({ messageId: id, body });
    if (!r.ok) {
      toast.error(r.error.message);
      return false;
    }
    setMessages((prev) => upsert(prev, r.data));
    setEditing(null);
    toast.success("Message updated");
    return true;
  };

  const react = async (m: MessageDTO, emoji: string) => {
    // Optimistic toggle; the server's version replaces it.
    setMessages((prev) =>
      upsert(prev, {
        ...m,
        reactions: (() => {
          const ex = m.reactions.find((r) => r.emoji === emoji);
          if (ex?.mine) return m.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count - 1, mine: false } : r)).filter((r) => r.count > 0);
          if (ex) return m.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, mine: true } : r));
          return [...m.reactions, { emoji, count: 1, mine: true, names: ["You"] }];
        })(),
      }),
    );
    const r = await toggleChatReaction({ messageId: m.id, emoji });
    if (!r.ok) toast.error(r.error.message);
    void refreshOne(m.id, false);
  };

  const remove = async (m: MessageDTO) => {
    const r = await deleteChatMessage({ messageId: m.id });
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    toast.success(m.mine ? "Message deleted" : "Message removed. The removal was recorded in the audit log.");
    void refreshOne(m.id, false);
  };

  // ---------------------------------------------------------------- render
  const typingNames = Object.values(typing).map((t) => t.name);
  const typingLine = typingNames.length === 0 ? "" : typingNames.length === 1 ? `${typingNames[0]} is typing…` : typingNames.length === 2 ? `${typingNames[0]} and ${typingNames[1]} are typing…` : "Several people are typing…";

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="relative min-h-0 flex-1">
        <div ref={scroller} onScroll={onScroll} className="absolute inset-0 overflow-y-auto overscroll-contain" role="log" aria-label={`Messages in ${channel.title}`} aria-live="polite" aria-relevant="additions">
          <div ref={topSentinel} aria-hidden className="h-px" />
          {loading ? (
            <MessageSkeleton />
          ) : error ? (
            <div className="grid h-full place-items-center p-6 text-center">
              <div className="max-w-sm">
                <p className="text-row text-ink">Couldn’t load these messages.</p>
                <p className="mt-1 text-body text-ink-2">{error} Your other conversations still work.</p>
                <Button variant="outline" className="mt-4" onClick={() => void loadLatest()}>
                  Try again
                </Button>
              </div>
            </div>
          ) : messages.length === 0 ? (
            <div className="grid h-full min-h-48 place-items-center p-6 text-center">
              <div className="flex max-w-sm flex-col items-center">
                <AreaTile icon={MessageCircle} hue="pink" size="lg" />
                <p className="font-voice mt-4 text-[1.25rem] leading-[1.25] font-semibold tracking-[-0.01em] text-ink">{channel.kind === "dm" ? `Say hello to ${channel.title}` : "No messages yet"}</p>
                <p className="mt-1.5 text-body text-ink-2">
                  {channel.kind === "dm" ? "Only the two of you can read this conversation." : channel.kind === "task" ? "Ask a question or share progress on this task. Everyone working on it will see it." : "Start the conversation. Everyone in this channel will see it."}
                </p>
              </div>
            </div>
          ) : (
            <div className={cn("pb-3", compact ? "px-3" : "px-4 md:px-6")}>
              {older ? (
                <div className="flex justify-center py-3">
                  {loadingOlder ? <Spinner className="size-4 text-ink-2" /> : (
                    <Button variant="ghost" size="sm" onClick={() => void loadOlder()}>
                      Load earlier messages
                    </Button>
                  )}
                </div>
              ) : (
                <p className="py-4 text-center text-meta text-ink-3">This is the start of the conversation.</p>
              )}
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const newDay = !prev || dayKey(prev.createdAt, timeZone) !== dayKey(m.createdAt, timeZone);
                const isDivider = firstUnread?.id === m.id && (i > 0 || older);
                const grouped = !newDay && !isDivider && prev && prev.author.id === m.author.id && !prev.deleted && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_GAP_MS;
                return (
                  <div key={m.id}>
                    {newDay && (
                      <div className="sticky top-2 z-[1] flex justify-center pt-4 pb-1" role="separator" aria-label={dayLabel(m.createdAt, timeZone)}>
                        <span className="rounded-full border border-line bg-raised px-3 py-1 text-badge text-ink-2 shadow-1">{dayLabel(m.createdAt, timeZone)}</span>
                      </div>
                    )}
                    {isDivider && (
                      <div className="mt-4 mb-1 flex items-center gap-2" role="separator" aria-label="New messages">
                        <span className="h-0.5 flex-1 rounded-full bg-bad-solid" />
                        <span className="rounded-full bg-bad-bg px-2 py-0.5 text-badge text-bad-ink">New</span>
                      </div>
                    )}
                    <MessageRow
                      m={m}
                      grouped={Boolean(grouped)}
                      selfId={selfId}
                      timeZone={timeZone}
                      flash={flash === m.id}
                      highlight={highlight}
                      editing={editing === m.id}
                      canPost={channel.canPost}
                      members={channel.members}
                      channelId={channel.id}
                      onEdit={() => setEditing(m.id)}
                      onCancelEdit={() => setEditing(null)}
                      onSaveEdit={(body) => saveEdit(m.id, body)}
                      onDelete={() => setConfirmDelete(m)}
                      onReact={(e) => void react(m, e)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!loading && firstUnread && unreadCount > 0 && unreadAbove && (
          <button type="button" onClick={jumpToUnread} className="kw-press absolute top-2 left-1/2 z-10 inline-flex min-h-10 -translate-x-1/2 items-center gap-1.5 rounded-full bg-action-tint px-4 text-ui font-semibold text-action-tint-ink shadow-2 fine:hover:bg-[color-mix(in_oklab,var(--action-tint),var(--action)_12%)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
            <ArrowUp className="size-4" aria-hidden />
            {unreadCount} new {unreadCount === 1 ? "message" : "messages"} · Jump
          </button>
        )}
        {(newBelow > 0 || !atBottom) && !loading && messages.length > 0 && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="kw-press absolute right-4 bottom-3 z-10 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-ui font-semibold text-ink shadow-2 fine:hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            <ArrowDown className="size-4" aria-hidden />
            {newBelow > 0 ? `${newBelow} new ${newBelow === 1 ? "message" : "messages"}` : "Jump to latest"}
          </button>
        )}
      </div>

      <div className={cn("shrink-0", compact ? "px-3 pb-3" : "px-4 pb-4 md:px-6")}>
        <p className="h-6 truncate text-meta text-ink-2" aria-live="polite">
          {typingLine && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex gap-0.5" aria-hidden>
                <span className="size-1 animate-pulse rounded-full bg-ink-3 motion-reduce:animate-none" />
                <span className="size-1 animate-pulse rounded-full bg-ink-3 [animation-delay:150ms] motion-reduce:animate-none" />
                <span className="size-1 animate-pulse rounded-full bg-ink-3 [animation-delay:300ms] motion-reduce:animate-none" />
              </span>
              {typingLine}
            </span>
          )}
        </p>
        {channel.canPost ? (
          <Composer
            channelId={channel.id}
            members={channel.members}
            selfId={selfId}
            placeholder={channel.kind === "dm" ? `Message ${channel.title}` : channel.kind === "task" ? "Reply on this task" : `Message ${channel.title}`}
            onSend={send}
          />
        ) : (
          <p className="rounded-[var(--r-tile)] border border-line bg-raised px-4 py-3 text-body text-ink-2">You can read this conversation but can’t post in it.</p>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={confirmDelete?.mine ? "Delete this message?" : `Remove ${confirmDelete?.author.name}’s message?`}
        description={confirmDelete?.mine ? "It will be removed for everyone in the conversation, with its attachments. This cannot be undone." : "As a moderator you can remove messages in this channel. Everyone will see that a message was removed, and the removal is recorded in the audit log."}
        confirmLabel={confirmDelete?.mine ? "Delete message" : "Remove message"}
        destructive
        onConfirm={async () => {
          if (confirmDelete) await remove(confirmDelete);
          setConfirmDelete(null);
        }}
      />
    </div>
  );
}

function MessageSkeleton() {
  return (
    <div className="space-y-4 px-4 py-6 md:px-6" aria-label="Loading messages">
      {[0.62, 0.4, 0.5, 0.3].map((w, i) => (
        <div key={i} className={cn("flex items-end gap-2", i % 2 === 1 && "flex-row-reverse")}>
          {i % 2 === 0 && <Skeleton className="size-8 shrink-0 rounded-full" />}
          <Skeleton className="h-14 rounded-[18px]" style={{ width: `${w * 100}%` }} />
        </div>
      ))}
    </div>
  );
}

function MessageRow({
  m,
  grouped,
  selfId,
  timeZone,
  flash,
  highlight,
  editing,
  canPost,
  members,
  channelId,
  onEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onReact,
}: {
  m: MessageDTO;
  grouped: boolean;
  selfId: string;
  timeZone: string;
  flash: boolean;
  highlight?: string;
  editing: boolean;
  canPost: boolean;
  members: ChannelDetail["members"];
  channelId: string;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (body: string) => Promise<boolean>;
  onDelete: () => void;
  onReact: (emoji: string) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const mentionsMe = Boolean(m.mentions[selfId]);
  const initial = useMemo(() => (editing ? decodeMentions(m.body, m.mentions) : undefined), [editing, m.body, m.mentions]);
  const mine = m.author.id === selfId;
  const time = (
    <time dateTime={m.createdAt} title={fullTime(m.createdAt, timeZone)} className="ml-auto inline-block pl-3 align-bottom text-[0.8125rem] leading-5 text-ink-3 tabular-nums">
      {m.editedAt && (
        <span title={`Edited ${fullTime(m.editedAt, timeZone)}`} className="mr-1">
          (edited)
        </span>
      )}
      {timeLabel(m.createdAt, timeZone)}
    </time>
  );
  return (
    <article
      id={`msg-${m.id}`}
      // Focusable by tap so the actions toolbar appears on touch screens (focus-within).
      tabIndex={-1}
      aria-label={`${mine ? "You" : m.author.name}, ${timeLabel(m.createdAt, timeZone)}${mentionsMe ? ", mentions you" : ""}`}
      data-mine={mine || undefined}
      className={cn("group relative flex items-end gap-2 outline-none", mine && "flex-row-reverse", grouped ? "mt-1" : "mt-3")}
    >
      {/* Others: face on the first message of a run (DIRECTION-V3 §9 Chat). Mine: no face, right-aligned. */}
      {!mine && (
        <div className="w-8 shrink-0 self-start">
          {!grouped && <UserAvatar name={m.author.name} src={m.author.image} size="sm" />}
        </div>
      )}
      <div className={cn("flex min-w-0 max-w-[min(38rem,84%)] flex-col", mine ? "items-end" : "items-start")}>
        <div
          className={cn(
            "relative min-w-0 max-w-full rounded-[18px] px-3.5 pt-2 pb-1.5 shadow-1 transition-[background-color,box-shadow] duration-700",
            mine ? "bg-bubble-mine text-ink" : "border border-line bg-surface text-ink",
            !grouped && (mine ? "rounded-tr-[6px]" : "rounded-tl-[6px]"),
            mentionsMe && !m.deleted && !mine && "border-[color-mix(in_oklab,var(--wait-solid)_45%,var(--line))] bg-mention-bg",
            flash && "outline-2 outline-offset-2 outline-focus",
            editing && "w-[min(38rem,100%)] bg-surface",
          )}
        >
          {!grouped && !mine && <p className="mb-0.5 text-[0.8125rem] leading-5 font-semibold text-ink">{m.author.name}</p>}
          {m.deleted ? (
            <p className="flex flex-wrap items-end text-body text-ink-2 italic">
              Message deleted{time}
            </p>
          ) : editing && initial ? (
            <div className="my-1">
              <Composer channelId={channelId} members={members} selfId={selfId} placeholder="Edit message" initial={initial} onSend={(body) => onSaveEdit(body)} onCancel={onCancelEdit} submitLabel="Save" autoFocus />
            </div>
          ) : (
            <>
              {m.attachments.length > 0 && <Attachments items={m.attachments} />}
              {m.body ? (
                <div className="flex flex-wrap items-end">
                  <MessageBody body={m.body} mentions={m.mentions} selfId={selfId} highlight={highlight} className="min-w-0 max-md:text-read" />
                  {time}
                </div>
              ) : (
                <div className="flex justify-end">{time}</div>
              )}
            </>
          )}
        </div>
        {!m.deleted && !editing && m.reactions.length > 0 && (
          <div className={cn("-mt-1 flex flex-wrap gap-1.5 px-2", mine && "justify-end")}>
            {m.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                disabled={!canPost}
                onClick={() => onReact(r.emoji)}
                title={r.names.join(", ")}
                aria-pressed={r.mine}
                aria-label={`${r.emoji} ${r.count}, ${r.names.join(", ")}${r.mine ? ". Click to remove yours" : ""}`}
                className={cn(
                  "kw-press relative inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[0.8125rem] font-semibold tabular-nums shadow-1 transition-colors duration-[var(--dur-hover)] after:absolute after:-inset-2 after:content-[''] coarse:after:-inset-[0.5rem]",
                  r.mine ? "border-[color-mix(in_oklab,var(--action)_45%,var(--line))] bg-action-tint text-action-tint-ink" : "border-line bg-surface text-ink fine:hover:bg-raised",
                )}
              >
                <span aria-hidden>{r.emoji}</span>
                {r.count}
              </button>
            ))}
          </div>
        )}
      </div>

      {!m.deleted && !editing && (canPost || m.canDelete) && (
        <div
          className={cn(
            "z-[2] flex shrink-0 items-center gap-0.5 self-center rounded-[var(--r-tile)] border border-line bg-surface p-0.5 opacity-0 shadow-2 transition-opacity duration-[var(--dur-hover)] group-hover:opacity-100 group-focus-within:opacity-100 coarse:hidden coarse:border-transparent coarse:bg-transparent coarse:opacity-100 coarse:shadow-none coarse:group-focus-within:flex",
            pickerOpen && "opacity-100",
          )}
        >
          {canPost && (
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <button type="button" className="grid size-8 place-items-center rounded-[10px] text-ink-2 fine:hover:bg-raised fine:hover:text-ink coarse:size-11" aria-label="Add reaction">
                  <SmilePlus className="size-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent align={mine ? "end" : "start"} className="w-auto p-1.5">
                <div className="grid grid-cols-8 gap-0.5" role="group" aria-label="Reactions">
                  {QUICK_REACTIONS.map((e) => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => {
                        onReact(e);
                        setPickerOpen(false);
                      }}
                      className="grid size-10 place-items-center rounded-[10px] text-lg fine:hover:bg-raised coarse:size-11"
                      aria-label={`React with ${e}`}
                    >
                      {e}
                    </button>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          )}
          {(m.canEdit || m.canDelete) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="grid size-8 place-items-center rounded-[10px] text-ink-2 fine:hover:bg-raised fine:hover:text-ink coarse:size-11" aria-label="More actions">
                  <MoreHorizontal className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align={mine ? "end" : "start"}>
                {m.canEdit && (
                  <DropdownMenuItem onSelect={onEdit}>
                    <Pencil className="size-4" aria-hidden />
                    Edit message
                  </DropdownMenuItem>
                )}
                {m.canDelete && (
                  <DropdownMenuItem onSelect={onDelete} variant="destructive">
                    <Trash2 className="size-4" aria-hidden />
                    {m.mine ? "Delete message" : "Remove message"}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    </article>
  );
}

function Attachments({ items }: { items: AttachmentDTO[] }) {
  return (
    <ul className="mt-1 mb-1.5 flex flex-wrap gap-2">
      {items.map((a) => (a.isImage ? <ImageAttachment key={a.id} a={a} /> : <FileAttachment key={a.id} a={a} />))}
    </ul>
  );
}

async function openAttachment(a: AttachmentDTO, inline: boolean) {
  const r = await getChatAttachmentUrl({ fileId: a.id, inline });
  if (!r.ok) {
    toast.error(r.error.message);
    return null;
  }
  return r.data.url;
}

function FileAttachment({ a }: { a: AttachmentDTO }) {
  const [busy, setBusy] = useState(false);
  return (
    <li>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const url = await openAttachment(a, false);
          setBusy(false);
          if (url) window.location.assign(url);
        }}
        className="kw-press flex min-h-14 w-72 max-w-full items-center gap-3 rounded-[var(--r-tile)] border border-line bg-surface px-3 py-2.5 text-left transition-colors duration-[var(--dur-hover)] fine:hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <AreaTile icon={FileText} hue="blue" size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui text-ink">{a.filename}</span>
          <span className="block text-meta text-ink-2 tabular-nums">{formatBytes(a.sizeBytes)} · Download</span>
        </span>
        {busy ? <Spinner className="size-4" /> : <Download className="size-4 text-ink-2" aria-hidden />}
      </button>
    </li>
  );
}

function ImageAttachment({ a }: { a: AttachmentDTO }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void openAttachment(a, true).then((u) => {
      if (!live) return;
      if (u) setSrc(u);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [a]);
  if (failed) return <FileAttachment a={a} />;
  return (
    <li>
      <button
        type="button"
        onClick={async () => {
          const url = await openAttachment(a, true);
          if (url) window.open(url, "_blank", "noopener,noreferrer");
        }}
        className="block overflow-hidden rounded-[var(--r-tile)] border border-line bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        aria-label={`Open image ${a.filename}`}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed private URL
          <img src={src} alt={a.filename} className="max-h-64 max-w-[min(20rem,100%)] object-contain" />
        ) : (
          <span className="grid h-40 w-56 place-items-center">
            <Spinner className="size-4 text-ink-2" />
          </span>
        )}
      </button>
    </li>
  );
}
