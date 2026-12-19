import { useEffect, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ExtStreamMessage } from "@kw/contract";
import { api } from "@/lib/api";
import { requestSync } from "@/lib/messages";
import { openStream, type StreamStatus } from "@/lib/realtime";
import { meItem, summaryItem } from "@/lib/storage";

/** Query keys, one per screen area. */
export const K = {
  me: ["me"],
  summary: ["summary"],
  status: ["status"],
  clock: ["clock"],
  tasks: ["tasks"],
  leaveBalances: ["leave", "balances"],
  leaveRequests: ["leave", "requests"],
  approvals: ["approvals"],
  notifications: (filter: "all" | "unread") => ["notifications", filter],
  eod: ["eod"],
  chat: ["chat"],
  myspace: ["myspace"],
} as const;

export function useMe() {
  return useQuery({
    queryKey: K.me,
    queryFn: async () => {
      const me = await api("me");
      await meItem.setValue(me);
      return me;
    },
    staleTime: 5 * 60_000,
  });
}

export function useSummary() {
  return useQuery({
    queryKey: K.summary,
    queryFn: async () => {
      const s = await api("summary");
      await summaryItem.setValue(s);
      return s;
    },
    refetchInterval: 60_000,
  });
}

/** After any change: refetch the counts and let the worker repaint the toolbar button. */
export function afterChange(qc: QueryClient, ...keys: readonly (readonly unknown[])[]): void {
  for (const key of keys) void qc.invalidateQueries({ queryKey: key });
  void qc.invalidateQueries({ queryKey: K.summary });
  requestSync();
}

/** Which areas a live event touches. */
export function keysForEvent(type: string): (readonly unknown[])[] {
  if (type.startsWith("notification.")) return [["notifications"], K.summary];
  if (type.startsWith("approval.")) return [K.approvals, K.summary, K.leaveRequests];
  if (type.startsWith("task.")) return [K.tasks, K.eod];
  if (type.startsWith("chat.")) return [K.chat, K.summary];
  if (type.startsWith("attendance.")) return [K.clock, K.summary, K.status];
  if (type.startsWith("presence.")) return [K.status, K.summary];
  if (type.startsWith("leave.")) return [K.leaveRequests, K.leaveBalances];
  if (type.startsWith("myspace.")) return [K.myspace];
  return [K.summary];
}

/** Keep the open panel live (SSE). Returns the stream's state for the header dot. */
export function useLiveStream(enabled: boolean): StreamStatus {
  const qc = useQueryClient();
  const [status, setStatus] = useState<StreamStatus>("connecting");
  useEffect(() => {
    if (!enabled) return;
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    const close = openStream({
      onStatus: setStatus,
      onMessage: (msg: ExtStreamMessage) => {
        const type = String(msg.data.type);
        if (type === "session.revoked") {
          // Confirm with the server: a revoked browser gets grant_revoked and is disconnected.
          void qc.invalidateQueries({ queryKey: K.me });
          return;
        }
        for (const key of keysForEvent(type)) void qc.invalidateQueries({ queryKey: key });
        if (type.startsWith("notification.") || type.startsWith("approval.")) {
          if (syncTimer) clearTimeout(syncTimer);
          syncTimer = setTimeout(requestSync, 400);
        }
      },
    });
    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      close();
    };
  }, [enabled, qc]);
  return status;
}
