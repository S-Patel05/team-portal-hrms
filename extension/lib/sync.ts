/**
 * The background reconcile (NOTES §3): on a 1-minute alarm, at browser start, after Connect and
 * whenever a page asks (after an action, or when its live stream says something changed). One
 * `/summary` call paints the badge, icon and tooltip; when there are unread notifications, the
 * newest ones are fetched and new ones raise a desktop notification.
 */
import { browser } from "wxt/browser";
import { api } from "./api";
import { applyBadge, badgeView } from "./badge";
import { isApiError } from "./errors";
import { planFresh, raise } from "./notify";
import { connectionItem, getSettings, notifyStateItem, summaryItem } from "./storage";

let running: Promise<void> | null = null;
let again = false;

async function runSync(): Promise<void> {
  const conn = await connectionItem.getValue();
  if (!conn) {
    await applyBadge(badgeView(null, false));
    return;
  }
  try {
    const summary = await api("summary");
    // The connection may have ended while the request was in flight.
    if (!(await connectionItem.getValue())) return applyBadge(badgeView(null, false));
    await summaryItem.setValue(summary);
    await applyBadge(badgeView(summary, true));

    const settings = await getSettings();
    const state = await notifyStateItem.getValue();
    if (summary.notificationsUnread === null) return;
    if (!state.since || (settings.desktopNotifications && summary.notificationsUnread > 0)) {
      const list = await api("notificationsList", { query: { filter: "unread", limit: 20 } });
      const plan = planFresh(state, list.items, summary.generatedAt);
      await raise(settings.desktopNotifications ? plan : { ...plan, raise: [], more: 0 }, browser.runtime.getURL("/icon/128.png"));
    }
  } catch (err) {
    if (isApiError(err) && (err.disconnects || err.code === "not_connected")) {
      await applyBadge(badgeView(null, false));
      return;
    }
    // Offline or a server hiccup: keep the last painted state; the next alarm tries again.
  }
}

/** Run a sync now; calls during a run coalesce into one more run. */
export function sync(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await runSync();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}
