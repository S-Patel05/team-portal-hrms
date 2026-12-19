import "server-only";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { enqueueJob } from "../outbox";
import { publish, channels } from "../realtime/publish";
import { nextOutsideQuietHours } from "../time";
import { assertWritable } from "../authz/policy";
import type { Actor } from "../authz/actor";
import { employees } from "@/modules/org/schema";
import { notificationPreferences, notifications } from "./schema";
import { getNotificationType } from "./types";
import { NOTIFICATION_CATEGORIES, PRIVATE_CATEGORIES, type NotificationCategory } from "./definitions";
import { notificationEmailsDisabled } from "./suppress";
import { emailSettings } from "../env";
import { logger } from "../logger";
import { devSuppression } from "../email/send";
import { maskAddress } from "../email/address";
import { employeesWithPush, SEND_PUSH_JOB } from "./push";
import { hidePrivateFor } from "./private";

export { NOTIFICATION_CATEGORIES, PRIVATE_CATEGORIES, type NotificationCategory };

export { hidePrivateFor, hiddenFromViewAs } from "./private";
export { withNotificationEmailsDisabled, notificationEmailsDisabled } from "./suppress";

export interface NotifyInput {
  /** Recipient employee ids. The actor (if any) is never notified about their own action. */
  to: string[];
  type: string;
  title: string;
  body?: string;
  href?: string;
  entity?: { type: string; id: string };
  actorId?: string | null;
  data?: Record<string, unknown>;
  /** Collapse duplicates per recipient (e.g. "eod-reminder:2026-11-24"). */
  dedupeKey?: string;
  /** Override email decision (default: type.actionable). */
  email?: boolean;
}

export const SEND_EMAIL_JOB = "notifications.send-email";

/**
 * Create in-app notifications (PLAT-01) and schedule emails (PLAT-02) respecting muted
 * categories and each recipient's quiet hours in their own timezone. Pass `conn` = tx to
 * make notifications commit with the change that caused them. NEVER include salary,
 * pricing, or secret values in title/body. Inside `withNotificationEmailsDisabled` (seeding)
 * an email that would be scheduled is stored as `skipped` and no email job is enqueued.
 *
 * Development guard, applied here as well as at delivery: while `emailSettings().devGuard`
 * is set, an email the guard would not deliver (no explicit EMAIL_DRIVER, or a recipient off
 * EMAIL_DEV_ALLOWLIST) is stored as `logged` straight away and no email job is enqueued, so
 * no worker (including one still running older code) ever sees it.
 */
export async function notify(input: NotifyInput, conn: DbOrTx = db): Promise<number> {
  const def = getNotificationType(input.type);
  const recipients = [...new Set(input.to)].filter((id) => id && id !== input.actorId);
  if (recipients.length === 0) return 0;

  const [people, prefs] = await Promise.all([
    conn
      .select({
        id: employees.id,
        status: employees.status,
        timezone: employees.timezone,
        qs: employees.quietHoursStart,
        qe: employees.quietHoursEnd,
        email: employees.workEmail,
      })
      .from(employees)
      .where(inArray(employees.id, recipients)),
    conn
      .select()
      .from(notificationPreferences)
      .where(and(inArray(notificationPreferences.employeeId, recipients), eq(notificationPreferences.category, def.category))),
  ]);
  const prefBy = new Map(prefs.map((p) => [p.employeeId, p]));
  const now = new Date();
  const emailsDisabled = notificationEmailsDisabled() !== null;
  const settings = emailsDisabled ? null : emailSettings();
  const guard = settings?.devGuard ? settings : null;
  // Web Push (NOTIF-03) follows the in-app channel; never during seeding (emails disabled).
  const pushTo = emailsDisabled ? new Set<string>() : await employeesWithPush(conn, people.map((p) => p.id));
  let created = 0;

  for (const person of people) {
    if (person.status !== "active") continue;
    const pref = prefBy.get(person.id);
    const inApp = def.mandatory || (pref?.inApp ?? true);
    const wouldEmail = (input.email ?? def.actionable) && (def.mandatory || (pref?.email ?? true));
    if (!inApp && !wouldEmail) continue;
    const suppressed = wouldEmail && guard ? devSuppression(person.email, guard) : null;
    const wantsEmail = wouldEmail && !emailsDisabled && !suppressed;
    const sendAt =
      wantsEmail && person.qs && person.qe ? nextOutsideQuietHours(now, person.timezone, person.qs, person.qe) : now;

    const [row] = await conn
      .insert(notifications)
      .values({
        recipientId: person.id,
        type: input.type,
        category: def.category,
        title: input.title,
        body: input.body ?? null,
        href: input.href ?? null,
        entityType: input.entity?.type ?? null,
        entityId: input.entity?.id ?? null,
        actorId: input.actorId ?? null,
        data: input.data ?? {},
        dedupeKey: input.dedupeKey ?? null,
        archivedAt: inApp ? null : now,
        emailStatus: wantsEmail ? "scheduled" : suppressed ? "logged" : wouldEmail ? "skipped" : pref && !pref.email ? "muted" : "none",
        emailScheduledFor: wantsEmail ? sendAt : null,
      })
      .onConflictDoNothing()
      .returning({ id: notifications.id });
    if (!row) continue;
    created++;
    if (suppressed) {
      logger.info({ to: maskAddress(person.email), reason: suppressed, tag: input.type, notificationId: row.id }, "email suppressed (non-production)");
    }
    if (wantsEmail) {
      await enqueueJob(conn, SEND_EMAIL_JOB, { notificationId: row.id }, { startAfter: sendAt, singletonKey: `email:${row.id}` });
    }
    if (inApp) {
      // `private` lets a "view as" stream drop the id (ME-01); still ids and flags only.
      await publish(conn, channels.employee(person.id), { type: "notification.created", id: row.id, ...(PRIVATE_CATEGORIES.includes(def.category) ? { private: true } : {}) });
      if (pushTo.has(person.id)) await enqueueJob(conn, SEND_PUSH_JOB, { notificationId: row.id }, { singletonKey: `push:${row.id}` });
    }
  }
  return created;
}

export interface InboxItem {
  id: string;
  type: string;
  category: string;
  title: string;
  body: string | null;
  href: string | null;
  createdAt: Date;
  readAt: Date | null;
  actorId: string | null;
  actorName: string | null;
}

export async function listInbox(actor: Actor, opts: { unreadOnly?: boolean; limit?: number; before?: Date } = {}): Promise<InboxItem[]> {
  const actorEmp = sql<string | null>`(select display_name from employees a where a.id = ${notifications.actorId})`;
  return db
    .select({
      id: notifications.id,
      type: notifications.type,
      category: notifications.category,
      title: notifications.title,
      body: notifications.body,
      href: notifications.href,
      createdAt: notifications.createdAt,
      readAt: notifications.readAt,
      actorId: notifications.actorId,
      actorName: actorEmp,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientId, actor.employeeId),
        isNull(notifications.archivedAt),
        hidePrivateFor(actor),
        opts.unreadOnly ? isNull(notifications.readAt) : undefined,
        opts.before ? lt(notifications.createdAt, opts.before) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(opts.limit ?? 30, 100));
}

/** One of the actor's own (unarchived) notifications, for the live toast (NOTIF-01). Null when not theirs. */
export async function getInboxItem(actor: Actor, id: string): Promise<InboxItem | null> {
  const actorEmp = sql<string | null>`(select display_name from employees a where a.id = ${notifications.actorId})`;
  const [row] = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      category: notifications.category,
      title: notifications.title,
      body: notifications.body,
      href: notifications.href,
      createdAt: notifications.createdAt,
      readAt: notifications.readAt,
      actorId: notifications.actorId,
      actorName: actorEmp,
    })
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.recipientId, actor.employeeId), isNull(notifications.archivedAt), hidePrivateFor(actor)))
    .limit(1);
  return row ?? null;
}

export async function unreadCount(actor: Actor): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.recipientId, actor.employeeId), isNull(notifications.readAt), isNull(notifications.archivedAt), hidePrivateFor(actor)));
  return r?.n ?? 0;
}

export async function markRead(actor: Actor, ids: string[] | "all"): Promise<void> {
  assertWritable(actor);
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.recipientId, actor.employeeId),
        isNull(notifications.readAt),
        ids === "all" ? undefined : inArray(notifications.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
      ),
    );
  await publish(db, channels.employee(actor.employeeId), { type: "notification.read" });
}

export async function getPreferences(actor: Actor) {
  const rows = await db.select().from(notificationPreferences).where(eq(notificationPreferences.employeeId, actor.employeeId));
  const by = new Map(rows.map((r) => [r.category, r]));
  // My space reminders are always on (the person set each one), so they have no switch here.
  return (Object.keys(NOTIFICATION_CATEGORIES) as NotificationCategory[]).filter((c) => !PRIVATE_CATEGORIES.includes(c)).map((category) => ({
    category,
    ...NOTIFICATION_CATEGORIES[category],
    inApp: by.get(category)?.inApp ?? true,
    email: by.get(category)?.email ?? true,
    locked: category === "system",
  }));
}

export async function setPreference(actor: Actor, category: NotificationCategory, channel: "inApp" | "email", enabled: boolean) {
  assertWritable(actor);
  if (category === "system" || PRIVATE_CATEGORIES.includes(category)) return;
  await db
    .insert(notificationPreferences)
    .values({ employeeId: actor.employeeId, category, inApp: channel === "inApp" ? enabled : true, email: channel === "email" ? enabled : true })
    .onConflictDoUpdate({
      target: [notificationPreferences.employeeId, notificationPreferences.category],
      set: channel === "inApp" ? { inApp: enabled } : { email: enabled },
    });
}
