"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRealtime, type RealtimeEvent } from "@/platform/realtime/client";
import { fmtDuration, fmtTime } from "./format";

/** Current time, re-rendered every `intervalMs` (aligned to the next boundary). */
export function useNow(intervalMs = 30_000, initialIso?: string): Date {
  const [now, setNow] = useState(() => (initialIso ? new Date(initialIso) : new Date()));
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    let timer: ReturnType<typeof setInterval> | undefined;
    const align = setTimeout(() => {
      tick();
      timer = setInterval(tick, intervalMs);
    }, intervalMs - (Date.now() % intervalMs));
    return () => {
      clearTimeout(first);
      clearTimeout(align);
      if (timer) clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null;

/** One debounced `router.refresh()` per burst, shared by every subscriber in the tab. */
export function scheduleRefresh(refresh: () => void, delayMs = 250) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refresh();
  }, delayMs);
}

/** Refresh server components when a matching realtime event arrives (other tab, approver, job). */
export function useRefreshOn(filter: (e: RealtimeEvent) => boolean, opts: { poll?: boolean } = {}) {
  const router = useRouter();
  useRealtime(
    filter,
    () => scheduleRefresh(() => router.refresh()),
    opts.poll ? () => scheduleRefresh(() => router.refresh()) : undefined,
  );
}

/** "8 h 05 m" (DIRECTION.md §12); see ./format.ts. */
export const formatDuration = fmtDuration;

/** "17:42", 24-hour, in `timeZone`; see ./format.ts. */
export const formatTime = fmtTime;
