/**
 * The toolbar icon, badge and tooltip (EXT-07, NOTES §9): the badge counts unread notifications
 * plus approvals waiting ("99+" at most), the icon's node shows the clock state (grey = clocked
 * out, brand orange = working, amber = on a break, crossed out = not connected) and the tooltip
 * says it in words.
 */
import { browser } from "wxt/browser";
import type { SummaryResponse } from "@kw/contract";
import { APP_NAME } from "./env";

export type IconState = "off" | "out" | "in" | "break";

/** Count badge colour shared with the portal's bell (#D92D20 on white text, 4.83:1). */
export const BADGE_BACKGROUND = "#D92D20";

export function iconPaths(state: IconState): Record<"16" | "32", string> {
  return { "16": `/icon/state-${state}-16.png`, "32": `/icon/state-${state}-32.png` };
}

export function iconStateOf(summary: SummaryResponse | null, connected: boolean): IconState {
  if (!connected) return "off";
  const s = summary?.clock?.state;
  return s === "in" ? "in" : s === "on_break" ? "break" : "out";
}

/** "", "5", "99+": the server already caps it; recompute when only the counts are known. */
export function badgeTextFor(notificationsUnread: number | null | undefined, approvalsWaiting: number | null | undefined): string {
  const n = (notificationsUnread ?? 0) + (approvalsWaiting ?? 0);
  if (n <= 0) return "";
  return n > 99 ? "99+" : String(n);
}

export interface BadgeView {
  text: string;
  title: string;
  icon: IconState;
}

export function badgeView(summary: SummaryResponse | null, connected: boolean): BadgeView {
  if (!connected) return { text: "", title: `${APP_NAME}: not connected. Click to connect.`, icon: "off" };
  if (!summary) return { text: "", title: APP_NAME, icon: "out" };
  return {
    text: summary.badgeText || badgeTextFor(summary.notificationsUnread, summary.approvalsWaiting),
    title: summary.tooltip || APP_NAME,
    icon: iconStateOf(summary, true),
  };
}

let lastApplied = "";

/** Paint the toolbar button. Cheap to call often: unchanged views are skipped. */
export async function applyBadge(view: BadgeView): Promise<void> {
  const key = JSON.stringify(view);
  if (key === lastApplied) return;
  lastApplied = key;
  const action = browser.action;
  await Promise.all([
    action.setBadgeText({ text: view.text }),
    action.setBadgeBackgroundColor({ color: BADGE_BACKGROUND }),
    action.setBadgeTextColor ? action.setBadgeTextColor({ color: "#FFFFFF" }) : Promise.resolve(),
    action.setTitle({ title: view.title }),
    action.setIcon({ path: iconPaths(view.icon) }).catch(() => undefined),
  ]);
}

/** Tests. */
export function resetBadgeCache(): void {
  lastApplied = "";
}
