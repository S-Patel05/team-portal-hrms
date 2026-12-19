import "server-only";
import type { ExtScope, SummaryResponse } from "@/contracts/ext";
import { grantHasScope, isExtScope } from "@/modules/devices/scopes";
import { getMyTheme } from "@/modules/notifications-ui/service";
import { unreadTotal } from "@/modules/chat/service";
import { can } from "@/platform/authz/policy";
import { ROLE_LABELS } from "@/platform/authz/permissions";
import { unreadCount } from "@/platform/notifications";
import { isAppError } from "@/platform/errors";
import { zoneAbbreviation } from "@/platform/time";
import { getMyDay } from "@/modules/attendance/service";
import { getMyPresence } from "@/modules/presence/service";
import { badgeText, firstWord, hm, initialsOf } from "../format";
import type { ExtHandlers } from "../types";
import { approvalsWaitingCount } from "./approvals";
import { statusViewOf } from "./status";
import { APP_NAME } from "@/config/brand";

/** A section the person may not use (no permission for it) is null, not an error. */
async function orNull<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    if (isAppError(err) && (err.code === "FORBIDDEN" || err.code === "NOT_FOUND")) return null;
    throw err;
  }
}

export const meHandlers: Pick<ExtHandlers, "me" | "summary"> = {
  /** Who is connected: the WORK name and work email only (never a legal name), and what to show. */
  async me({ actor, conn }) {
    const has = (s: ExtScope) => grantHasScope(conn.grant, s);
    const [theme, waiting] = await Promise.all([
      getMyTheme(actor),
      has("approvals") ? approvalsWaitingCount(conn.person) : Promise.resolve(0),
    ]);
    const approver = can(conn.person, "leave.approve") || can(conn.person, "attendance.team.approve") || waiting > 0;
    return {
      employeeId: actor.employeeId,
      name: actor.name,
      firstName: firstWord(actor.name),
      initials: initialsOf(actor.name),
      email: actor.email,
      roleLabel: ROLE_LABELS[conn.person.role],
      timezone: actor.timezone,
      timezoneAbbr: zoneAbbreviation(actor.timezone),
      theme,
      can: {
        clock: has("attendance") && can(actor, "attendance.self"),
        status: has("presence") && can(actor, "presence.self"),
        tasks: has("tasks") && can(actor, "tasks.self"),
        leave: has("leave") && can(actor, "leave.self"),
        approve: has("approvals") && approver,
        notifications: has("notifications"),
        eod: has("eod") && can(actor, "eod.self"),
        chat: has("chat"),
        myspace: has("myspace"),
      },
      scopes: conn.grant.scopes.filter(isExtScope),
      device: { grantId: conn.grant.id, label: conn.grant.deviceLabel, connectedAt: conn.grant.createdAt.toISOString() },
    };
  },

  /** One call for the toolbar badge, icon and tooltip (alarms, startup). Sections without their scope are null. */
  async summary({ actor, conn }) {
    const has = (s: ExtScope) => grantHasScope(conn.grant, s);
    const [notificationsUnread, approvalsWaiting, chatUnread, day, presence] = await Promise.all([
      has("notifications") ? unreadCount(actor) : Promise.resolve(null),
      has("approvals") ? approvalsWaitingCount(conn.person) : Promise.resolve(null),
      has("chat") ? orNull(() => unreadTotal(actor)) : Promise.resolve(null),
      has("attendance") ? orNull(() => getMyDay(actor)) : Promise.resolve(null),
      has("presence") ? orNull(() => getMyPresence(actor)) : Promise.resolve(null),
    ]);
    const clock: SummaryResponse["clock"] = day
      ? {
          state: day.open ? (day.open.openBreak ? "on_break" : "in") : "out",
          since: day.open ? (day.open.openBreak?.startedAt ?? day.open.clockInAt).toISOString() : null,
          workedMinutesToday: day.workedMinutesToday,
        }
      : null;
    const badge = (notificationsUnread ?? 0) + (approvalsWaiting ?? 0);
    const parts: string[] = [];
    if (clock) parts.push(clock.state === "in" ? `clocked in ${hm(clock.workedMinutesToday)}` : clock.state === "on_break" ? "on a break" : "clocked out");
    if (notificationsUnread) parts.push(`${notificationsUnread} unread`);
    if (approvalsWaiting) parts.push(`${approvalsWaiting} to approve`);
    return {
      notificationsUnread,
      approvalsWaiting,
      chatUnread,
      clock,
      status: presence ? statusViewOf(presence) : null,
      badgeText: badgeText(badge),
      tooltip: parts.length ? `${APP_NAME}: ${parts.join(" · ")}` : APP_NAME,
      generatedAt: new Date().toISOString(),
    };
  },
};
