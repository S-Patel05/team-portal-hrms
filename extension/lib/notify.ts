/**
 * Chrome desktop notifications for NEW portal notifications (EXT-07). Notifications that already
 * existed when the browser connected are never raised (no flood on first connect); each one is
 * raised once. Buttons are "Open" and "Mark as read" only: approving or rejecting always needs the
 * details first (NOTES §1, §9).
 */
import { browser } from "wxt/browser";
import type { NotificationsResponse } from "@kw/contract";
import { notificationLinksItem, notifyStateItem, type NotifyState } from "./storage";
import { APP_NAME } from "./env";

type Item = NotificationsResponse["items"][number];

export const NOTIFICATION_PREFIX = "kwn:";
const SEEN_CAP = 200;
/** At most this many separate desktop notifications per check; the rest are summed up in one. */
export const MAX_RAISED = 3;

export interface FreshPlan {
  raise: Item[];
  /** How many more are new beyond `raise`. */
  more: number;
  next: NotifyState;
}

/**
 * Which unread notifications are new since the last check. With no `since` yet (first check after
 * connecting), nothing is raised: the current unread ones are remembered and `since` is set.
 */
export function planFresh(state: NotifyState, unread: Item[], serverNow: string): FreshPlan {
  if (!state.since) {
    return { raise: [], more: 0, next: { since: serverNow, seen: unread.map((n) => n.id).slice(0, SEEN_CAP) } };
  }
  const seen = new Set(state.seen);
  const since = Date.parse(state.since);
  const fresh = unread
    .filter((n) => !n.read && !seen.has(n.id) && Date.parse(n.createdAt) >= since)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const raise = fresh.slice(0, MAX_RAISED);
  return {
    raise,
    more: Math.max(0, fresh.length - raise.length),
    next: { since: state.since, seen: [...fresh.map((n) => n.id), ...state.seen].slice(0, SEEN_CAP) },
  };
}

export function notificationId(id: string): string {
  return `${NOTIFICATION_PREFIX}${id}`;
}

export function portalIdOf(chromeId: string): string | null {
  return chromeId.startsWith(NOTIFICATION_PREFIX) ? chromeId.slice(NOTIFICATION_PREFIX.length) : null;
}

export async function raise(plan: FreshPlan, iconUrl: string): Promise<void> {
  const links = { ...(await notificationLinksItem.getValue()) };
  for (const n of plan.raise) {
    links[n.id] = n.href ?? "/notifications";
    await browser.notifications
      .create(notificationId(n.id), {
        type: "basic",
        iconUrl,
        title: n.title.slice(0, 120),
        message: (n.body ?? (n.actorName ? `From ${n.actorName}` : "")).slice(0, 240),
        contextMessage: APP_NAME,
        buttons: [{ title: "Open" }, { title: "Mark as read" }],
        priority: 0,
      })
      .catch(() => undefined);
  }
  if (plan.more > 0) {
    await browser.notifications
      .create(`${NOTIFICATION_PREFIX}more`, {
        type: "basic",
        iconUrl,
        title: `${plan.more} more new ${plan.more === 1 ? "notification" : "notifications"}`,
        message: "Open the portal to see them all.",
        contextMessage: APP_NAME,
        priority: 0,
      })
      .catch(() => undefined);
    links.more = "/notifications";
  }
  // Keep the map small: only ids still in the seen list.
  const keep = new Set([...plan.next.seen, "more"]);
  for (const k of Object.keys(links)) if (!keep.has(k)) delete links[k];
  await notificationLinksItem.setValue(links);
  await notifyStateItem.setValue(plan.next);
}
