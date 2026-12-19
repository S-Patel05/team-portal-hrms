import "server-only";
import { notInArray, type SQL } from "drizzle-orm";
import type { Actor } from "../authz/actor";
import { PRIVATE_CATEGORIES } from "./definitions";
import { notifications } from "./schema";

/**
 * Someone viewing as the recipient (RBAC-06) never reads private categories (My space reminders,
 * ME-01): EVERY read of a notification row adds this predicate (inbox, toast, unread count and the
 * push preview). Undefined for the person themselves.
 */
export function hidePrivateFor(actor: Pick<Actor, "impersonator">): SQL | undefined {
  return actor.impersonator ? notInArray(notifications.category, [...PRIVATE_CATEGORIES]) : undefined;
}

/**
 * Realtime filter for a "view as" stream: no My space pings and no ids of private notifications
 * reach the person viewing (the refetch would be refused anyway; this keeps even the ids away).
 */
export function hiddenFromViewAs(data: { type: string; private?: unknown }): boolean {
  return data.type === "myspace.changed" || (data.type === "notification.created" && data.private === true);
}
