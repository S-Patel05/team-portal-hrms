"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Bell, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { CountBadge, NewDot } from "./count-badge";
import { DateTimeText } from "./date-time-text";
import { ErrorState } from "./error-state";
import { markNotificationsRead } from "./actions";
import { BELL_QUERY_KEY, useBellData } from "./bell-query";

export { BELL_QUERY_KEY };

/**
 * The bell (DIRECTION-V3 §9, SURFACE-GUIDE §4): the red count is ONLY what needs this person (requests
 * waiting for their decision); unread updates show as a small dot, never a number. The popover lists
 * Needs you first, then the latest updates, and ends with "Open Inbox". Data and realtime wiring are
 * the notifications work's; this is presentation.
 */
export function NotificationsBell({ timeZone, className }: { employeeId: string; timeZone: string; className?: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  // Live updates (count, list, approvals) come from RealtimeNotifier invalidating this query.
  const { data, isLoading, isError, refetch } = useBellData();

  const unread = data?.unread ?? 0;
  const needsYou = data?.approvals ?? 0;
  const markAll = async () => {
    await markNotificationsRead({ ids: "all" });
    await qc.invalidateQueries({ queryKey: BELL_QUERY_KEY });
  };
  const name = [needsYou ? `${needsYou} need${needsYou === 1 ? "s" : ""} you` : null, unread ? `${unread} unread` : null].filter(Boolean).join(", ");

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className={cn("relative text-ink-2", className)} aria-label={name ? `Notifications, ${name}` : "Notifications"}>
          <Bell className="size-5" />
          {needsYou > 0 ? (
            <CountBadge count={needsYou} className="absolute -top-0.5 -right-1" />
          ) : unread > 0 ? (
            <NewDot className="absolute top-2 right-2" />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(25rem,calc(100vw-1.5rem))] gap-0 p-0">
        <div className="flex items-center gap-3 px-5 pt-4 pb-3">
          <h2 className="kw-sub flex-1 text-ink">Notifications</h2>
          {unread > 0 && (
            <Button variant="quiet" size="sm" onClick={markAll}>
              Mark all as read
            </Button>
          )}
        </div>
        <ScrollArea className="max-h-[min(28rem,62vh)]">
          <div className="flex flex-col px-2 pb-2">
            {needsYou > 0 && (
              <Link href="/approvals" className="kw-control flex min-h-14 items-center gap-3 rounded-[var(--r-control)] bg-unread-bg px-3 py-2.5 transition-colors duration-(--dur-hover) fine:hover:bg-raised">
                <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-a-blue-tile text-a-blue">
                  <Inbox className="size-[1.125rem]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-semibold text-ink">
                    {needsYou === 1 ? "1 request is waiting for you" : `${needsYou} requests are waiting for you`}
                  </span>
                  <span className="block text-meta text-ink-2">Only you can decide these.</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-ink-3" aria-hidden />
              </Link>
            )}
            {isLoading ? (
              <div aria-busy="true" aria-live="polite" aria-label="Loading notifications" className="px-3 py-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="flex h-14 flex-col justify-center gap-2">
                    <span className="kw-bar w-3/4" />
                    <span className="kw-bar w-1/3" />
                  </div>
                ))}
              </div>
            ) : isError ? (
              <div className="p-2">
                <ErrorState inline title="Couldn’t load notifications" description="The rest of the page still works." onRetry={() => refetch()} />
              </div>
            ) : data && data.items.length > 0 ? (
              <>
                <p className="px-3 pt-3 pb-1 text-label text-ink-2">Updates</p>
                {data.items.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={async () => {
                      if (!n.readAt) await markNotificationsRead({ ids: [n.id] });
                      void qc.invalidateQueries({ queryKey: BELL_QUERY_KEY });
                      if (n.href) router.push(n.href);
                    }}
                    className={cn(
                      "kw-control flex min-h-14 w-full items-start gap-3 rounded-[var(--r-control)] px-3 py-2.5 text-left transition-colors duration-(--dur-hover) fine:hover:bg-raised",
                      !n.readAt && "bg-unread-bg",
                    )}
                  >
                    <span className={cn("mt-2 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-info-solid")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-body text-ink", n.readAt ? "font-normal" : "font-semibold")}>
                        {!n.readAt && <span className="sr-only">Unread: </span>}
                        {n.title}
                      </span>
                      {n.body && <span className="mt-0.5 line-clamp-2 block text-ui font-normal text-ink-2">{n.body}</span>}
                    </span>
                    <span className="shrink-0 pt-0.5 text-meta text-ink-3">
                      <DateTimeText value={n.createdAt} timeZone={timeZone} format="relative" />
                    </span>
                  </button>
                ))}
              </>
            ) : needsYou === 0 ? (
              <div className="px-6 py-8 text-center">
                <p className="font-voice text-[1.125rem] text-ink">You’re all caught up</p>
                <p className="mt-1 text-ui font-normal text-ink-2">Requests, mentions and salary news appear here when they happen.</p>
              </div>
            ) : null}
          </div>
        </ScrollArea>
        <div className="border-t border-line px-3 py-2">
          <Link href="/inbox" className="kw-control flex min-h-10 items-center justify-center gap-1.5 rounded-[var(--r-control)] text-ui font-semibold text-action-ink fine:hover:bg-action-tint">
            Open Inbox <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
