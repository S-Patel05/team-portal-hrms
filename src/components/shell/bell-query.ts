"use client";

import { useQuery } from "@tanstack/react-query";
import { getBellData } from "./actions";

export const BELL_QUERY_KEY = ["shell", "bell"] as const;

export type BellData = Extract<Awaited<ReturnType<typeof getBellData>>, { ok: true }>["data"];

/**
 * The bell's data (unread count, approvals waiting, newest items), shared by the bell, the tab
 * title and the live notifier: one cache entry, refetched when realtime says something changed
 * (src/components/shell/realtime-notifier.tsx) and every minute as a safety net.
 */
export function useBellData() {
  return useQuery({
    queryKey: BELL_QUERY_KEY,
    queryFn: async () => {
      const r = await getBellData({});
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
    refetchInterval: 60_000,
  });
}
