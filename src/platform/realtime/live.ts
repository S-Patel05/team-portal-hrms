"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useRealtime, type RealtimeEvent } from "./client";

export interface LiveListOptions {
  /** Only these event types (default: every event on the channel). */
  types?: readonly string[];
  /** Only events about these ids (`data.id`), e.g. a detail page. */
  ids?: readonly string[];
  /** TanStack Query keys to invalidate. Without keys (and without `onChange`) the page's server components refresh. */
  queryKeys?: readonly QueryKey[];
  /** Custom reaction instead of the default; receives the debounced batch. */
  onChange?: (events: RealtimeEvent[]) => void;
  /** Collapse bursts (default 300 ms). */
  debounceMs?: number;
  /** Also run on the polling fallback while SSE is down (default true). */
  poll?: boolean;
  enabled?: boolean;
}

/** One debounced `router.refresh()` per burst for the whole tab, however many lists asked. */
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRouterRefresh(refresh: () => void, ms: number) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refresh();
  }, ms);
}

export function matchesLive(e: RealtimeEvent, channels: readonly string[], opts: Pick<LiveListOptions, "types" | "ids">): boolean {
  if (!channels.includes(e.channel)) return false;
  if (opts.types && !opts.types.includes(e.data.type)) return false;
  if (opts.ids && !(typeof e.data.id === "string" && opts.ids.includes(e.data.id))) return false;
  return true;
}

/**
 * Keep a list live (NOTIF-05): when an event arrives on `channel` (ids and types only), refetch
 * through the normal authorized path: invalidate `queryKeys`, call `onChange`, or refresh the
 * server components. Bursts are debounced; a hidden tab defers the refresh until it is visible
 * again, so background tabs don't refetch for nothing.
 *
 *   useLiveList("tasks");                                   // RSC list: router.refresh()
 *   useLiveList("approvals", { queryKeys: [["approvals"]] }); // client list: invalidate
 *   useLiveList("tasks", { ids: [item.id] });                 // a detail page
 */
export function useLiveList(channel: string | readonly string[], opts: LiveListOptions = {}): { lastEventAt: number | null } {
  const router = useRouter();
  const qc = useQueryClient();
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const ref = useRef({ opts, channels: typeof channel === "string" ? [channel] : channel });
  useEffect(() => {
    ref.current = { opts, channels: typeof channel === "string" ? [channel] : channel };
  });
  const pending = useRef<RealtimeEvent[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deferred = useRef(false);

  const flush = useRef(() => {
    const { opts: o } = ref.current;
    const batch = pending.current;
    pending.current = [];
    if (document.visibilityState === "hidden") {
      deferred.current = true;
      pending.current = batch;
      return;
    }
    if (o.onChange) o.onChange(batch);
    else if (o.queryKeys?.length) o.queryKeys.forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
    else scheduleRouterRefresh(() => router.refresh(), 0);
    setLastEventAt(Date.now());
  });

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && deferred.current) {
        deferred.current = false;
        flush.current();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const queue = (e: RealtimeEvent | null) => {
    if (ref.current.opts.enabled === false) return;
    if (e) pending.current.push(e);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      flush.current();
    }, ref.current.opts.debounceMs ?? 300);
  };

  useRealtime(
    (e) => matchesLive(e, ref.current.channels, ref.current.opts),
    (e) => queue(e),
    () => {
      if (ref.current.opts.poll !== false) queue(null);
    },
  );
  return { lastEventAt };
}
