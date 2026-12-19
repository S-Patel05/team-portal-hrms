"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useRealtime } from "@/platform/realtime/client";
import { resyncPushSubscriptionAction } from "@/modules/notifications-ui/actions";
import { getNotificationBrief, markNotificationsRead } from "./actions";
import { BELL_QUERY_KEY, useBellData } from "./bell-query";
import { currentPushSubscription, deviceLabel, pushSupported, showDesktopNotification, subscriptionJson } from "./device-notify";
import { remindLaterAction } from "@/modules/myspace/actions";
import { REMINDER_NOTIFICATION_TYPE as REMINDER_TYPE } from "@/modules/myspace/constants";

type Brief = NonNullable<Extract<Awaited<ReturnType<typeof getNotificationBrief>>, { ok: true }>["data"]>;

/** More than this many at once become one summary toast instead of a stack. */
const MAX_TOASTS = 3;
const TITLE_COUNT = /^\(\d+\+?\)\s+/;

/** "(3) Tasks · the portal" (NOTIF-04). Re-applied when Next.js sets a new page title. */
function useTabTitleCount(unread: number) {
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(TITLE_COUNT, "");
      const next = unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${base}` : base;
      if (document.title !== next) document.title = next;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = document.title.replace(TITLE_COUNT, "");
    };
  }, [unread]);
}

/**
 * Live notifications for the signed-in person (NOTIF-01/04), mounted once in the app shell:
 * a `notification.created` event on their private channel refreshes the bell (count + list),
 * shows a toast with a way through to the item and, when the tab is hidden and desktop
 * notifications are on for this browser (Settings → Notifications), a desktop notification.
 * If this browser has Web Push, the service worker shows that one instead (same tag, no
 * duplicates). Events carry ids only; the text comes from an authorized action.
 */
export function RealtimeNotifier({ employeeId }: { employeeId: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { data } = useBellData();
  useTabTitleCount(data?.unread ?? 0);

  const queue = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushActive = useRef(false);
  const shown = useRef(new Set<string>());

  const open = useCallback(
    async (n: Pick<Brief, "id" | "href">) => {
      toast.dismiss(n.id);
      await markNotificationsRead({ ids: [n.id] });
      void qc.invalidateQueries({ queryKey: BELL_QUERY_KEY });
      router.push(n.href ?? "/notifications");
    },
    [qc, router],
  );

  const flush = useCallback(async () => {
    const ids = queue.current.filter((id) => !shown.current.has(id));
    queue.current = [];
    if (ids.length === 0) return;
    ids.forEach((id) => shown.current.add(id));
    if (ids.length > MAX_TOASTS) {
      toast(`${ids.length} new notifications`, {
        id: "kw-notifications-summary",
        action: { label: "View all", onClick: () => router.push("/notifications") },
      });
      return;
    }
    const briefs = await Promise.all(ids.map((id) => getNotificationBrief({ id }).then((r) => (r.ok ? r.data : null)).catch(() => null)));
    for (const n of briefs) {
      if (!n || !n.unread) continue;
      // A My space reminder (ME-04) offers "Remind me in 10 min" right on the toast; Open stays one tap away.
      const reminderId = n.type === REMINDER_TYPE && n.href ? new URLSearchParams(n.href.split("?")[1] ?? "").get("r") : null;
      toast(n.title, {
        id: n.id,
        description: n.body ?? undefined,
        duration: reminderId ? 20_000 : 8000,
        action: reminderId
          ? {
              label: "Remind me in 10 min",
              onClick: () =>
                void remindLaterAction({ id: reminderId, choice: "10m" }).then((r) => {
                  if (r.ok) toast.success(`Reminder moved · ${r.data.when}`);
                  else toast.error(r.error.message);
                  void qc.invalidateQueries({ queryKey: BELL_QUERY_KEY });
                }),
            }
          : { label: n.href ? "Open" : "View", onClick: () => void open(n) },
        cancel: reminderId ? { label: "Open", onClick: () => void open(n) } : undefined,
      });
      if (document.visibilityState === "hidden" && !pushActive.current) showDesktopNotification(n, () => void open(n));
    }
  }, [open, router, qc]);

  const channel = `employee:${employeeId}`;
  useRealtime(
    (e) => e.channel === channel || e.channel === "approvals",
    (e) => {
      void qc.invalidateQueries({ queryKey: BELL_QUERY_KEY });
      if (e.channel === channel && e.data.type === "notification.created" && typeof e.data.id === "string") {
        queue.current.push(e.data.id);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), 250);
      }
    },
    () => void qc.invalidateQueries({ queryKey: BELL_QUERY_KEY }),
  );

  // Clicking a push notification focuses this tab and asks it to navigate (public/sw.js).
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const msg = e.data as { type?: string; href?: string; id?: string } | null;
      if (msg?.type !== "kw.navigate" || typeof msg.href !== "string" || !msg.href.startsWith("/") || msg.href.startsWith("//")) return;
      if (msg.id) void markNotificationsRead({ ids: [msg.id] }).then(() => qc.invalidateQueries({ queryKey: BELL_QUERY_KEY }));
      router.push(msg.href);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [qc, router]);

  // Once per session, re-report this browser's push subscription. This never enrols a device;
  // when it was removed elsewhere (or belongs to someone else) the local one is dropped.
  useEffect(() => {
    if (!pushSupported()) return;
    let cancelled = false;
    void (async () => {
      const sub = await currentPushSubscription().catch(() => null);
      if (!sub || cancelled) return;
      pushActive.current = true;
      const key = `kw.push.synced:${employeeId}`;
      try {
        if (sessionStorage.getItem(key) === sub.endpoint) return;
      } catch {
        /* ignore */
      }
      const r = await resyncPushSubscriptionAction({ ...subscriptionJson(sub), label: deviceLabel() }).catch(() => null);
      if (!r?.ok || cancelled) return;
      if (r.data.result === "off") {
        pushActive.current = false;
        return;
      }
      if (r.data.result === "missing" || r.data.result === "other") {
        pushActive.current = false;
        await sub.unsubscribe().catch(() => undefined);
        return;
      }
      try {
        sessionStorage.setItem(key, sub.endpoint);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [employeeId]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return null;
}
