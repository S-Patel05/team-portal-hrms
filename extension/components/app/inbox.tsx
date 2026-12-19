import { useId, useState } from "react";
import { browser } from "wxt/browser";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, BellOff, CheckCheck, MessageSquare } from "lucide-react";
import type { NotificationsResponse } from "@kw/contract";
import { api } from "@/lib/api";
import { messageOf } from "@/lib/errors";
import { formatRelative } from "@/lib/format";
import { portalUrl } from "@/lib/portal";
import { afterChange, K } from "../data";
import { useNow } from "../hooks";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Empty, ErrorLine, Group, SectionHead, Skeleton } from "../ui/display";
import { Segmented } from "../ui/field";
import { useToast } from "../ui/toast";

type Notification = NotificationsResponse["items"][number];

/** Chat unread summary with a link to the portal's chat (EXT-07; chat itself stays in the portal). */
export function ChatSummary({ origin }: { origin: string }) {
  const headId = useId();
  const q = useQuery({ queryKey: K.chat, queryFn: () => api("chatUnread"), refetchInterval: 60_000 });
  const top = (q.data?.conversations ?? []).filter((c) => c.unread > 0 && !c.muted).slice(0, 3);
  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="Chat" count={q.data?.total ?? null}>
        <a href={portalUrl(origin, "/chat")} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-xs px-1 text-ui font-medium text-signal-text hover:underline">
          Open chat
          <ArrowUpRight aria-hidden className="size-4" />
        </a>
      </SectionHead>
      {q.isPending ? (
        <Group className="mt-2 p-3">
          <Skeleton className="h-4 w-1/2" />
        </Group>
      ) : q.isError ? (
        <ErrorLine className="mt-2" message={`Couldn’t load chat. ${messageOf(q.error)}`} onRetry={() => void q.refetch()} />
      ) : top.length === 0 ? (
        <Group className="mt-2 flex items-center gap-3 px-3 py-3">
          <MessageSquare aria-hidden className="size-[18px] text-muted-foreground" />
          <p className="text-cell text-muted-foreground">No unread messages.</p>
        </Group>
      ) : (
        <Group as="ul" className="mt-2">
          {top.map((c) => (
            <li key={c.ref} className="border-b border-border last:border-0">
              <a href={portalUrl(origin, c.href)} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-3 px-3 py-2 hover:bg-muted">
                <MessageSquare aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-ui font-medium text-foreground">{c.title}</span>
                <span className="rounded-full bg-primary px-2 py-px text-2xs font-semibold text-primary-foreground tabular">{c.unread > 99 ? "99+" : c.unread}</span>
              </a>
            </li>
          ))}
        </Group>
      )}
    </section>
  );
}

/** Your notifications, newest first: open one (marks it read) or mark everything read (EXT-07). */
export function NotificationsSection({ timeZone, origin }: { timeZone: string; origin: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const headId = useId();
  const now = useNow(60_000);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const q = useInfiniteQuery({
    queryKey: K.notifications(filter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api("notificationsList", { query: { filter, limit: 20, cursor: pageParam } }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = q.data?.pages[0]?.unread ?? 0;

  const markAll = useMutation({
    mutationFn: () => api("notificationsMarkAll"),
    onSuccess: () => {
      toast({ message: "All notifications marked as read." });
      afterChange(qc, ["notifications"]);
    },
    onError: (err) => toast({ message: messageOf(err), tone: "error" }),
  });
  const markOne = useMutation({
    mutationFn: (n: Notification) => api("notificationsMark", { body: { ids: [n.id], read: true } }),
    onSuccess: () => afterChange(qc, ["notifications"]),
  });

  const open = (n: Notification) => {
    if (!n.read) markOne.mutate(n);
    void browser.tabs.create({ url: portalUrl(origin, n.href ?? "/notifications") });
  };

  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="Notifications" count={unread}>
        {unread > 0 && (
          <Button variant="ghost" size="sm" className="text-signal-text" busy={markAll.isPending} onClick={() => markAll.mutate()}>
            <CheckCheck aria-hidden />
            Mark all read
          </Button>
        )}
      </SectionHead>
      <Segmented
        className="mt-2"
        size="sm"
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: "All" },
          { value: "unread", label: `Unread${unread ? ` (${unread})` : ""}` },
        ]}
      />
      {q.isPending ? (
        <Group className="mt-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="border-b border-border px-3 py-3 last:border-0">
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="mt-2 h-3.5 w-1/3" />
            </div>
          ))}
        </Group>
      ) : q.isError ? (
        <ErrorLine className="mt-2" message={`Couldn’t load notifications. ${messageOf(q.error)}`} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <Group className="mt-2">
          <Empty icon={BellOff} title={filter === "unread" ? "You’re all caught up" : "No notifications yet"} body="Approvals, mentions and changes to your requests appear here." />
        </Group>
      ) : (
        <Group as="ul" className="mt-2">
          {items.map((n) => (
            <li key={n.id} className="border-b border-border last:border-0">
              <button type="button" onClick={() => open(n)} className={cn("flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-muted", !n.read && "bg-signal-soft/60")}>
                <span aria-hidden className={cn("mt-2 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-ui text-foreground", !n.read && "font-semibold")}>{n.title}</span>
                  {n.body && <span className="mt-0.5 line-clamp-2 block text-cell text-muted-foreground">{n.body}</span>}
                  <span className="mt-1 block text-2xs text-muted-foreground">
                    {n.actorName ? `${n.actorName} · ` : ""}
                    {formatRelative(n.createdAt, now, timeZone)}
                    {!n.read && <span className="sr-only"> · unread</span>}
                  </span>
                </span>
                <ArrowUpRight aria-hidden className="mt-1 size-4 shrink-0 text-subtle-foreground" />
              </button>
            </li>
          ))}
        </Group>
      )}
      {q.hasNextPage && (
        <Button variant="outline" className="mt-2 w-full" busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          Show older notifications
        </Button>
      )}
    </section>
  );
}
