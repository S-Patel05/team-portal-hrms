"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, BellOff, Bell, ExternalLink, Eye, EyeOff, Hash, ListChecks, Lock, MessageCircle, MessageSquarePlus, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/shell/user-avatar";
import { AreaTile } from "@/components/shell/area-tile";
import { CountBadge } from "@/components/shell/count-badge";
import { EmptyState } from "@/components/shell/empty-state";
import { cn } from "@/lib/utils";
import { fmtClock, fmtListDay } from "@/platform/time/display";
import { findChatPeople, openChatChannel, searchChatMessages, setChatMuted, setChatWatching } from "../actions";
import type { ChannelDetail, ChannelSummary, SearchHit } from "../service";
import { Conversation } from "./conversation";
import { MessageBody } from "./message-body";
import { useChatChannels, useChatUnread } from "./use-chat";

/** The last conversation opened on this device (desktop opens on it). */
const LAST_KEY = "kw-chat-last";

/**
 * Team chat (CHAT-01..08): conversation list on the left (projects, teams, action-item
 * threads, direct messages, each with an unread badge), the open conversation on the right.
 * On phones the list and the conversation are two screens. `?c=<ref>` deep-links a
 * conversation, `&m=<id>` a message, `?new=dm` opens the colleague picker, `?search=1` search.
 */
export function ChatApp({ selfId, timeZone }: { selfId: string; timeZone: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const refParam = params.get("c");
  const focusMessageId = params.get("m");
  // The open conversation, remembered with the ref it was opened for (derived, no reset effects).
  const [opened, setOpened] = useState<{ ref: string; channel: ChannelDetail | null; error: string | null } | null>(null);
  const current = opened && refParam && (opened.ref === refParam || opened.channel?.ref === refParam) ? opened : null;
  const channel = current?.channel ?? null;
  const openError = current?.error ?? null;
  const opening = Boolean(refParam) && !current;
  const setChannel = (c: ChannelDetail) => setOpened((o) => (o ? { ...o, channel: c } : o));
  const [filter, setFilter] = useState("");
  const [searching, setSearching] = useState(params.get("search") === "1");
  const [dmOpen, setDmOpen] = useState(params.get("new") === "dm");
  const { data: list, isLoading, isError, refetch } = useChatChannels();
  useChatUnread(selfId); // keeps the list's unread counts live

  const go = useCallback(
    (ref: string, messageId?: string) => {
      const sp = new URLSearchParams();
      sp.set("c", ref);
      if (messageId) sp.set("m", messageId);
      router.push(`/chat?${sp.toString()}`, { scroll: false });
    },
    [router],
  );

  useEffect(() => {
    if (!refParam) return;
    let live = true;
    void openChatChannel({ ref: refParam }).then((r) => {
      if (!live) return;
      if (r.ok) {
        setOpened({ ref: refParam, channel: r.data, error: null });
        // Normalise `id:<channel>` links (notifications) to the readable ref.
        if (refParam.startsWith("id:") && r.data.ref !== refParam) {
          const sp = new URLSearchParams(params.toString());
          sp.set("c", r.data.ref);
          router.replace(`/chat?${sp.toString()}`, { scroll: false });
        }
      } else {
        setOpened({ ref: refParam, channel: null, error: r.error.message });
      }
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reopen only when the ref changes
  }, [refParam]);

  // Desktop opens on the last conversation (SURFACE-GUIDE §6); phones keep the list as their first screen.
  useEffect(() => {
    if (refParam || !list || params.get("new") || params.get("search")) return;
    if (!window.matchMedia("(min-width: 768px)").matches) return;
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_KEY);
    } catch {}
    const all = [...list.dms, ...list.projects, ...list.teams, ...list.tasks];
    const pick = all.find((c) => c.ref === last) ?? [...all].filter((c) => c.lastMessageAt).sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""))[0];
    if (pick) router.replace(`/chat?c=${encodeURIComponent(pick.ref)}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per arrival on a bare /chat
  }, [Boolean(list), refParam]);
  useEffect(() => {
    if (!channel) return;
    try {
      localStorage.setItem(LAST_KEY, channel.ref);
    } catch {}
  }, [channel]);

  const sections = useMemo(() => {
    if (!list) return [];
    const q = filter.trim().toLowerCase();
    const f = (xs: ChannelSummary[]) => (q ? xs.filter((x) => x.title.toLowerCase().includes(q) || (x.subtitle ?? "").toLowerCase().includes(q)) : xs);
    // Unread conversations rise to the top once (say it once: they leave their own group while unread).
    const isUnread = (c: ChannelSummary) => c.unread > 0 && !c.muted;
    const unread = q ? [] : [...list.dms, ...list.teams, ...list.projects, ...list.tasks].filter(isUnread);
    const rest = (xs: ChannelSummary[]) => f(q ? xs : xs.filter((c) => !isUnread(c)));
    return [
      ...(unread.length ? [{ id: "unread", title: "Unread", items: unread, empty: "" }] : []),
      { id: "dms", title: "Direct messages", items: rest(list.dms), empty: "No direct messages yet." },
      { id: "teams", title: list.teams.length === 1 ? "My team" : "Teams", items: rest(list.teams), empty: "You are not on a team yet." },
      { id: "projects", title: "Projects", items: rest(list.projects), empty: "You are not on a client project yet." },
      { id: "tasks", title: "Task discussions", items: rest(list.tasks), empty: "Discussions on your tasks appear here." },
    ];
  }, [list, filter]);

  const showList = !refParam;

  return (
    <div className="-mx-4 -mt-6 flex h-[calc(100dvh-3.5rem-var(--phonebar-h,0px)-env(safe-area-inset-bottom))] min-h-[28rem] overflow-hidden bg-surface md:mx-0 md:mt-0 md:h-[calc(100dvh-3.5rem-4.75rem)] md:rounded-[var(--r-card)] md:border md:border-line md:shadow-1">
      {/* Conversation list */}
      <aside className={cn("flex w-full min-w-0 flex-col bg-canvas md:w-[19rem] md:shrink-0 md:border-r md:border-line lg:w-[21rem]", !showList && "hidden md:flex")} aria-label="Conversations">
        <div className="flex items-center gap-2 px-4 pt-4 pb-3">
          <h1 className="flex-1 text-[1.5rem] leading-[1.2] font-semibold tracking-[-0.015em] text-ink md:text-[1.375rem]">Chat</h1>
          <Button variant="ghost" size="icon" onClick={() => setSearching(true)} aria-label="Search messages" title="Search messages">
            <Search />
          </Button>
          <Button variant="tonal" data-tour="chat.new" onClick={() => setDmOpen(true)}>
            <MessageSquarePlus data-icon="inline-start" aria-hidden />
            New message
          </Button>
        </div>
        <div className="px-3 pb-2">
          <label className="relative block">
            <span className="sr-only">Find a conversation</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a conversation" className="pl-9" />
          </label>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Conversation list" data-tour="chat.list">
          {isLoading ? (
            <div className="space-y-1.5 p-2" aria-label="Loading conversations">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 py-1">
                  <Skeleton className="size-8 shrink-0 rounded-full" />
                  <Skeleton className="h-4" style={{ width: `${45 + ((i * 17) % 40)}%` }} />
                </div>
              ))}
            </div>
          ) : isError ? (
            <div className="m-2 rounded-[var(--r-tile)] border border-line bg-surface p-4">
              <p className="text-row text-ink">Couldn’t load your conversations.</p>
              <p className="mt-1 text-body text-ink-2">Check your connection. Nothing you wrote is lost.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            sections.map((s) => (
              <section key={s.id} className="mt-3 first:mt-1" aria-labelledby={`sec-${s.id}`}>
                <h2 id={`sec-${s.id}`} className="flex items-center gap-2 px-2 pb-1 text-label text-ink-2">
                  {s.title}
                  {s.id === "unread" && <span className="sr-only">, {s.items.length} conversations</span>}
                  {s.id !== "unread" && s.items.some((i) => i.unread > 0 && !i.muted) && <span className="sr-only">, has unread messages</span>}
                </h2>
                {s.items.length === 0 ? (
                  s.empty && <p className="px-2 py-1 text-meta text-ink-3">{filter ? "No matches." : s.empty}</p>
                ) : (
                  <ul className="space-y-px">
                    {s.items.map((c) => (
                      <li key={c.ref}>
                        <ChannelLink c={c} active={channel?.ref === c.ref || refParam === c.ref} onSelect={() => go(c.ref)} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))
          )}
        </nav>
      </aside>

      {/* Conversation */}
      <section className={cn("flex min-w-0 flex-1 flex-col bg-surface", showList && "hidden md:flex")} aria-label={channel ? channel.title : "Conversation"}>
        {opening && !channel ? (
          <div className="flex flex-1 flex-col" aria-label="Opening conversation">
            <div className="flex items-center gap-3 border-b border-line px-4 py-3 md:px-6">
              <Skeleton className="size-10 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-56" />
              </div>
            </div>
            <div className="grid flex-1 place-items-center">
              <Spinner className="size-5 text-ink-3" />
            </div>
          </div>
        ) : openError ? (
          <div className="grid flex-1 place-items-center p-6">
            <EmptyState icon={Lock} hue="slate" title="This conversation isn’t open to you" description={`${openError} It may have been removed, or you may no longer be a member. Ask the project owner to add you.`} action={<Button variant="outline" asChild><Link href="/chat">Back to chat</Link></Button>} className="max-w-md border-0 bg-transparent" />
          </div>
        ) : channel ? (
          <>
            <ChannelHeader channel={channel} onChange={setChannel} />
            <Conversation key={channel.id} channel={channel} selfId={selfId} timeZone={timeZone} focusMessageId={focusMessageId} className="min-h-0 flex-1 bg-canvas" />
          </>
        ) : (
          <div className="grid flex-1 place-items-center p-8">
            <EmptyState
              icon={MessageCircle}
              hue="pink"
              title={list && sections.every((s) => s.items.length === 0) ? "Start a conversation with a colleague" : "Pick a conversation"}
              description="Your team, projects and task discussions are on the left. Start a direct message to talk to one colleague."
              action={
                <Button onClick={() => setDmOpen(true)}>
                  <MessageSquarePlus data-icon="inline-start" aria-hidden /> New message
                </Button>
              }
              className="max-w-md border-0 bg-transparent"
            />
          </div>
        )}
      </section>

      <SearchDialog open={searching} onOpenChange={setSearching} selfId={selfId} timeZone={timeZone} channel={channel} onPick={(h) => go(h.channel.ref, h.message.id)} />
      <NewDmDialog open={dmOpen} onOpenChange={setDmOpen} onPick={(id) => go(`dm:${id}`)} />
    </div>
  );
}

/** Conversation face: people as circles, projects as rounded squares, teams and task threads as area tiles. */
function ChannelFace({ c, size = "sm" }: { c: Pick<ChannelSummary, "kind" | "title">; size?: "sm" | "md" }) {
  if (c.kind === "dm") return <UserAvatar name={c.title} size={size} />;
  if (c.kind === "project") return <UserAvatar name={c.title} size={size} shape="project" />;
  return <AreaTile icon={c.kind === "team" ? Hash : ListChecks} hue={c.kind === "team" ? "pink" : "green"} size={size} />;
}

function ChannelLink({ c, active, onSelect }: { c: ChannelSummary; active: boolean; onSelect: () => void }) {
  const unread = c.unread > 0 && !c.muted;
  return (
    <a
      href={`/chat?c=${c.ref}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onSelect();
      }}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-12 items-center gap-3 rounded-[var(--r-tile)] px-2 py-1.5 text-ui transition-colors duration-[var(--dur-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus md:min-h-11",
        active ? "bg-action-tint text-ink" : unread ? "bg-unread-bg text-ink fine:hover:bg-raised" : "text-ink fine:hover:bg-raised",
      )}
    >
      <ChannelFace c={c} />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-body", unread || active ? "font-semibold" : "font-medium", c.muted && "text-ink-2")}>{c.title}</span>
        {c.kind === "project" && c.subtitle && <span className="block truncate text-meta text-ink-2">{c.subtitle}</span>}
      </span>
      {c.muted && <BellOff className="size-4 shrink-0 text-ink-3" aria-label="Muted" />}
      {unread && (
        <span className="shrink-0" aria-label={`${c.unread} unread`}>
          <CountBadge count={c.unread} ring={active ? "surface" : "canvas"} />
        </span>
      )}
    </a>
  );
}

function ChannelHeader({ channel, onChange }: { channel: ChannelDetail; onChange: (c: ChannelDetail) => void }) {
  const toggleMute = async () => {
    const r = await setChatMuted({ channelId: channel.id, muted: !channel.muted });
    if (!r.ok) return toast.error(r.error.message);
    onChange({ ...channel, muted: r.data.muted });
    toast.success(r.data.muted ? "Conversation muted" : "Conversation unmuted", { description: r.data.muted ? "You won’t get unread badges for it. Mentions still reach you." : undefined });
  };
  const toggleWatch = async () => {
    const r = await setChatWatching({ channelId: channel.id, watching: !channel.watching });
    if (!r.ok) return toast.error(r.error.message);
    onChange({ ...channel, watching: r.data.watching });
    toast.success(r.data.watching ? "Following this discussion" : "Stopped following");
  };
  const kindLabel = channel.kind === "project" ? `Project · ${channel.subtitle ?? ""}` : channel.kind === "team" ? "Team channel" : channel.kind === "task" ? "Task discussion" : "Direct message";
  const faces = channel.kind === "dm" ? [] : channel.members.slice(0, 3);
  const more = channel.members.length - faces.length;
  return (
    <header className="flex min-h-16 items-center gap-3 border-b border-line bg-surface px-2 py-2 md:px-5">
      <Button variant="ghost" size="icon" asChild className="md:hidden">
        <Link href="/chat" aria-label="Back to conversations">
          <ArrowLeft className="size-5" />
        </Link>
      </Button>
      <ChannelFace c={channel} size="md" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-row text-ink">{channel.title}</h2>
        <p className="flex min-w-0 items-center gap-2 text-meta text-ink-2">
          <span className="truncate">{kindLabel}</span>
          {channel.kind !== "dm" && (
            <span className="hidden shrink-0 items-center gap-1.5 sm:inline-flex">
              <span aria-hidden className="flex -space-x-1.5">
                {faces.map((p) => (
                  <UserAvatar key={p.id} name={p.name} src={p.image} size="2xs" className="rounded-full ring-2 ring-surface" />
                ))}
              </span>
              <span className="tabular-nums">
                {channel.members.length} {channel.members.length === 1 ? "person" : "people"}
                {more > 0 && <span className="sr-only">, including {faces.map((p) => p.name).join(", ")}</span>}
              </span>
            </span>
          )}
        </p>
      </div>
      <div className="flex items-center gap-1">
        {channel.kind === "task" && channel.canPost && (
          <Button variant="ghost" onClick={toggleWatch} aria-pressed={channel.watching}>
            {channel.watching ? <EyeOff data-icon="inline-start" aria-hidden /> : <Eye data-icon="inline-start" aria-hidden />}
            <span className="max-sm:sr-only">{channel.watching ? "Unfollow" : "Follow"}</span>
          </Button>
        )}
        {channel.canPost && (
          <Button variant="ghost" size="icon" onClick={toggleMute} aria-label={channel.muted ? "Unmute conversation" : "Mute conversation"} title={channel.muted ? "Unmute" : "Mute"}>
            {channel.muted ? <BellOff /> : <Bell />}
          </Button>
        )}
        {channel.subjectHref && (
          <Button variant="outline" asChild>
            <Link href={channel.subjectHref}>
              <ExternalLink data-icon="inline-start" aria-hidden />
              <span className="max-sm:sr-only">{channel.kind === "project" ? "Open project" : channel.kind === "task" ? "Open task" : channel.kind === "team" ? "Open team" : "Profile"}</span>
            </Link>
          </Button>
        )}
      </div>
    </header>
  );
}

function SearchDialog({
  open,
  onOpenChange,
  selfId,
  timeZone,
  channel,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  selfId: string;
  timeZone: string;
  channel: ChannelDetail | null;
  onPick: (h: SearchHit) => void;
}) {
  const [q, setQ] = useState("");
  const [here, setHere] = useState(false);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const term = q.trim();
  const shown = term.length < 2 ? null : hits;
  useEffect(() => {
    if (term.length < 2) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      const r = await searchChatMessages({ q: term, channelId: here && channel ? channel.id : undefined });
      if (n !== seq.current) return;
      setBusy(false);
      if (r.ok) setHits(r.data);
      else toast.error(r.error.message);
    }, 250);
    return () => clearTimeout(t);
  }, [term, here, channel]);
  const fmt = (iso: string) => `${fmtListDay(iso, timeZone)} · ${fmtClock(iso, timeZone)}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b border-line px-5 pt-5 pb-4">
          <DialogTitle>Search messages</DialogTitle>
          <DialogDescription>Searches every conversation you can read.</DialogDescription>
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" aria-hidden />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Try “Foodpanda” or “offline”" aria-label="Search messages" className="pr-11 pl-9" />
            {q && (
              <Button variant="ghost" size="icon-sm" onClick={() => setQ("")} className="absolute top-1/2 right-1 -translate-y-1/2" aria-label="Clear search">
                <X />
              </Button>
            )}
          </div>
          {channel && (
            <label className="mt-2 inline-flex min-h-10 items-center gap-2.5 text-ui text-ink">
              <input type="checkbox" checked={here} onChange={(e) => setHere(e.target.checked)} className="size-[1.125rem] accent-[var(--action)]" />
              Only in {channel.title}
            </label>
          )}
        </DialogHeader>
        <div className="max-h-[min(28rem,60vh)] overflow-y-auto p-2" aria-live="polite">
          {busy && !shown ? (
            <div className="space-y-2 p-2" aria-label="Searching">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-3 px-1 py-2">
                  <Skeleton className="size-8 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-3.5 w-48" />
                    <Skeleton className="h-3.5 w-4/5" />
                  </div>
                </div>
              ))}
            </div>
          ) : shown === null ? (
            <p className="px-3 py-8 text-center text-body text-ink-2">Type at least two letters to search.</p>
          ) : shown.length === 0 ? (
            <p className="px-3 py-8 text-center text-body text-ink-2">No messages match “{q.trim()}”. Try another word or search every conversation.</p>
          ) : (
            <ul className="space-y-1">
              {shown.map((h) => (
                <li key={h.message.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onPick(h);
                      onOpenChange(false);
                    }}
                    className="flex min-h-14 w-full gap-3 rounded-[var(--r-tile)] px-3 py-2.5 text-left fine:hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    <UserAvatar name={h.message.author.name} src={h.message.author.image} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2 text-ui">
                        <span className="shrink-0 font-semibold whitespace-nowrap text-ink">{h.message.author.name}</span>
                        <span className="truncate text-ink-2">in {h.channel.title}</span>
                        <span className="ml-auto shrink-0 text-meta text-ink-2 tabular-nums">{fmt(h.message.createdAt)}</span>
                      </span>
                      <MessageBody body={h.message.body} mentions={h.message.mentions} selfId={selfId} highlight={q} className="mt-0.5 line-clamp-3 text-body" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NewDmDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (employeeId: string) => void }) {
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<{ id: string; name: string; designation: string; image: string | null }[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await findChatPeople({ q: q.trim() || undefined });
      if (live && r.ok) setPeople(r.data);
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] gap-0 p-0 sm:max-w-md">
        <DialogHeader className="border-b border-line px-5 pt-5 pb-4">
          <DialogTitle>Message a colleague</DialogTitle>
          <DialogDescription>Start a private conversation between the two of you.</DialogDescription>
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search colleagues" className="mt-3" />
        </DialogHeader>
        <ul className="max-h-[min(24rem,55vh)] overflow-y-auto p-2">
          {people === null ? (
            <li className="space-y-2 p-2" aria-label="Loading colleagues">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center gap-3 px-1 py-1.5">
                  <Skeleton className="size-8 shrink-0 rounded-full" />
                  <Skeleton className="h-4 w-40" />
                </div>
              ))}
            </li>
          ) : people.length === 0 ? (
            <li className="px-3 py-6 text-center text-body text-ink-2">Nobody matches “{q}”. Try their work name.</li>
          ) : (
            people.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(p.id);
                    onOpenChange(false);
                  }}
                  className="flex min-h-12 w-full items-center gap-3 rounded-[var(--r-tile)] px-3 py-2 text-left fine:hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  <UserAvatar name={p.name} src={p.image} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate text-ui font-semibold text-ink">{p.name}</span>
                    <span className="block truncate text-meta text-ink-2">{p.designation}</span>
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
