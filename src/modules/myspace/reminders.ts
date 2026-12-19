import "server-only";
import { and, asc, eq, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { enqueueJob } from "@/platform/outbox";
import { notify } from "@/platform/notifications";
import { channels, publish } from "@/platform/realtime/publish";
import { isInQuietHours, nextOutsideQuietHours } from "@/platform/time";
import { employees } from "@/modules/org/schema";
import { REMINDER_NOTIFICATION_TYPE, REPEAT_LABEL, myspaceHref, type RepeatRule } from "./constants";
import { myNotes, myReminders, myTodos } from "./schema";
import { describeWhen, hhmm, nextOccurrence, wallInstant, type Series } from "./time";

/**
 * Reminder delivery (ME-04): idempotent, at-least-once safe, and it survives restarts.
 *
 *  - Every (re)schedule bumps the row's `seq` and enqueues one delivery job through the
 *    transactional outbox (`startAfter = fireAt`, singleton key `id:seq`). The job is durable in
 *    Postgres, so a restart of the web app or the worker loses nothing.
 *  - A sweep runs every minute and delivers anything due that no job has delivered (a lost job, a
 *    worker that was down). Both paths call `deliverDue`.
 *  - `deliverDue` claims rows with `FOR UPDATE SKIP LOCKED` and only while they are still
 *    `scheduled` and due, notifies in the SAME transaction (with a dedupe key per occurrence), then
 *    moves the series on. A second job, a retry or the sweep finds nothing left to do.
 */

export const FIRE_JOB = "myspace.reminder.fire";
export const SWEEP_JOB = "myspace.reminders.sweep";
export const PURGE_JOB = "myspace.purge";

type ReminderRow = typeof myReminders.$inferSelect;

/** Enqueue the delivery job for the row's current schedule (call inside the transaction that changed it). */
export async function scheduleDelivery(conn: DbOrTx, row: Pick<ReminderRow, "id" | "seq" | "fireAt" | "status" | "deletedAt">): Promise<void> {
  if (row.status !== "scheduled" || row.deletedAt) return;
  await enqueueJob(conn, FIRE_JOB, { reminderId: row.id, seq: row.seq }, { startAfter: row.fireAt, singletonKey: `myspace-reminder:${row.id}:${row.seq}` });
}

/**
 * The same series in another zone (ME-04: reminders follow the person's own time zone). The wall
 * time and the repeat rule stay; the instants are worked out again in `tz`. A delivery the person
 * moved themselves ("remind me later", or held for quiet hours) keeps its instant.
 */
export function reanchored(r: ReminderRow, tz: string, now: Date): Partial<typeof myReminders.$inferInsert> {
  if (r.status !== "scheduled") return { timezone: tz };
  const series: Series = { anchorDate: r.anchorDate, localTime: hhmm(r.localTime), repeat: r.repeat as RepeatRule, timezone: tz };
  // One-off: the same day and wall time in the new zone (if that has passed, it goes out now).
  const dueAt = series.repeat === "none" ? wallInstant(series.anchorDate, series.localTime, tz) : (nextOccurrence(series, now) ?? r.dueAt);
  const moved = r.fireAt.getTime() !== r.dueAt.getTime();
  return { timezone: tz, dueAt, fireAt: moved ? r.fireAt : dueAt, seq: r.seq + 1 };
}

/**
 * Re-anchor every series whose zone is not its owner's zone any more (the person, or an admin,
 * changed their time zone). Runs from the minute sweep, so it does not depend on which screen
 * changed the zone, and when the person opens their reminders. Returns how many moved.
 */
export async function reanchorZones(opts: { ownerId?: string; now?: Date } = {}): Promise<number> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ r: myReminders, tz: employees.timezone })
      .from(myReminders)
      .innerJoin(employees, eq(employees.id, myReminders.ownerId))
      .where(and(isNull(myReminders.deletedAt), ne(myReminders.timezone, employees.timezone), opts.ownerId ? eq(myReminders.ownerId, opts.ownerId) : undefined))
      .limit(500)
      .for("update", { of: myReminders, skipLocked: true });
    const owners = new Set<string>();
    for (const { r, tz } of rows) {
      const [row] = await tx.update(myReminders).set(reanchored(r, tz, now)).where(eq(myReminders.id, r.id)).returning();
      await scheduleDelivery(tx, row!);
      owners.add(r.ownerId);
    }
    for (const o of owners) await publish(tx, channels.employee(o), { type: "myspace.changed" });
    return rows.length;
  });
}

export interface DeliveryOutcome {
  delivered: number;
  deferred: number;
  skipped: number;
}

/**
 * Deliver every due reminder (or just one: `id` + `seq` from its job). Returns what happened.
 * `now` is injectable for tests.
 */
export async function deliverDue(opts: { id?: string; seq?: number; now?: Date; limit?: number } = {}): Promise<DeliveryOutcome> {
  const now = opts.now ?? new Date();
  const out: DeliveryOutcome = { delivered: 0, deferred: 0, skipped: 0 };
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        r: myReminders,
        tz: employees.timezone,
        qs: employees.quietHoursStart,
        qe: employees.quietHoursEnd,
        todoGone: sql<boolean>`(${myTodos.id} is not null and (${myTodos.deletedAt} is not null or ${myTodos.completedAt} is not null))`,
        noteGone: sql<boolean>`(${myNotes.id} is not null and ${myNotes.deletedAt} is not null)`,
      })
      .from(myReminders)
      .innerJoin(employees, eq(employees.id, myReminders.ownerId))
      .leftJoin(myTodos, eq(myTodos.id, myReminders.todoId))
      .leftJoin(myNotes, eq(myNotes.id, myReminders.noteId))
      .where(
        and(
          eq(myReminders.status, "scheduled"),
          isNull(myReminders.deletedAt),
          lte(myReminders.fireAt, now),
          opts.id ? eq(myReminders.id, opts.id) : undefined,
          opts.seq !== undefined ? eq(myReminders.seq, opts.seq) : undefined,
        ),
      )
      .orderBy(asc(myReminders.fireAt))
      .limit(opts.limit ?? 100)
      .for("update", { of: myReminders, skipLocked: true });

    for (const { r, tz, qs, qe, todoGone, noteGone } of rows) {
      // The to-do it was on is done or deleted, or the note was deleted: nothing to remind about.
      // (Completing or deleting already stops its reminders; this is the safety net.)
      if (todoGone || noteGone) {
        await tx.update(myReminders).set({ status: "done", seq: r.seq + 1 }).where(eq(myReminders.id, r.id));
        out.skipped++;
        continue;
      }
      // The owner's zone changed since this was scheduled: never go off at the old zone's time.
      if (r.timezone !== tz) {
        const [moved] = await tx.update(myReminders).set(reanchored(r, tz, now)).where(eq(myReminders.id, r.id)).returning();
        await scheduleDelivery(tx, moved!);
        out.deferred++;
        continue;
      }
      // Quiet hours apply only when the owner ticked "respect quiet hours" on this reminder.
      if (r.respectQuietHours && qs && qe && isInQuietHours(now, tz, hhmm(qs), hhmm(qe))) {
        const fireAt = nextOutsideQuietHours(now, tz, hhmm(qs), hhmm(qe));
        const [moved] = await tx.update(myReminders).set({ fireAt, seq: r.seq + 1 }).where(eq(myReminders.id, r.id)).returning();
        await scheduleDelivery(tx, moved!);
        out.deferred++;
        continue;
      }

      const repeat = r.repeat as RepeatRule;
      const series = { anchorDate: r.anchorDate, localTime: hhmm(r.localTime), repeat, timezone: r.timezone };
      // A delivery at or after the current occurrence moves the series on; an earlier one
      // ("remind me later" on the previous occurrence) leaves it where it is.
      const advance = r.fireAt.getTime() >= r.dueAt.getTime();
      const next = repeat === "none" ? null : advance ? nextOccurrence(series, new Date(Math.max(r.dueAt.getTime(), now.getTime()))) : r.dueAt;

      await notify(
        {
          to: [r.ownerId],
          type: REMINDER_NOTIFICATION_TYPE,
          title: r.title,
          body: next ? `${REPEAT_LABEL[repeat]}. Next: ${describeWhen(next, r.timezone, now)}.` : undefined,
          href: myspaceHref("reminders", { r: r.id }),
          entity: { type: "my_reminder", id: r.id },
          actorId: null,
          dedupeKey: `myspace-reminder:${r.id}:${r.fireAt.getTime()}`,
          email: false,
        },
        tx,
      );

      const [updated] = await tx
        .update(myReminders)
        .set(
          next
            ? { status: "scheduled", dueAt: next, fireAt: next, seq: r.seq + 1, lastFiredAt: now, fireCount: r.fireCount + 1 }
            : { status: "fired", seq: r.seq + 1, lastFiredAt: now, fireCount: r.fireCount + 1 },
        )
        .where(eq(myReminders.id, r.id))
        .returning();
      await scheduleDelivery(tx, updated!);
      await publish(tx, channels.employee(r.ownerId), { type: "myspace.changed" });
      out.delivered++;
    }
  });
  return out;
}

/** Remove deleted items for good 30 days after they were deleted (Undo needs them only for seconds). */
export async function purgeDeleted(now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - 30 * 86_400_000);
  await db.delete(myReminders).where(and(isNotNull(myReminders.deletedAt), lt(myReminders.deletedAt, cutoff)));
  await db.delete(myTodos).where(and(isNotNull(myTodos.deletedAt), lt(myTodos.deletedAt, cutoff)));
  await db.delete(myNotes).where(and(isNotNull(myNotes.deletedAt), lt(myNotes.deletedAt, cutoff)));
}
