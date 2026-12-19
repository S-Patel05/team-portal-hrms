import "server-only";
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, type Actor } from "@/platform/authz";
import { ConflictError, DomainError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { todayIn } from "@/platform/time";
import { employees } from "@/modules/org/schema";
import { employeeHolidayCalendars, holidayCalendars, holidays, type HolidayKind } from "./schema";

/**
 * Module "holidays" service (Actor-first DAL). Owner: LEAVE.
 * Reads are open to every signed-in user (public holidays are not sensitive); writes need
 * `holidays.manage`. The un-prefixed internal helpers at the bottom take no actor: they
 * are used by the leave module and other modules' services for day counting.
 */

export type HolidayRow = typeof holidays.$inferSelect;
export type CalendarRow = typeof holidayCalendars.$inferSelect;

export interface HolidayInput {
  calendarId: string;
  date: string;
  name: string;
  kind: HolidayKind;
  provisional: boolean;
  observedFor?: string | null;
  source?: string | null;
  note?: string | null;
}

// ------------------------------------------------------------------ reads

export async function listCalendars(_actor: Actor): Promise<CalendarRow[]> {
  return db.select().from(holidayCalendars).orderBy(asc(holidayCalendars.code));
}

export async function listHolidays(_actor: Actor, opts: { calendarId?: string; from: string; to: string }) {
  return db
    .select({
      id: holidays.id,
      calendarId: holidays.calendarId,
      calendarCode: holidayCalendars.code,
      calendarName: holidayCalendars.name,
      date: holidays.date,
      name: holidays.name,
      kind: holidays.kind,
      provisional: holidays.provisional,
      observedFor: holidays.observedFor,
      source: holidays.source,
      note: holidays.note,
      confirmedAt: holidays.confirmedAt,
      updatedAt: holidays.updatedAt,
    })
    .from(holidays)
    .innerJoin(holidayCalendars, eq(holidayCalendars.id, holidays.calendarId))
    .where(and(opts.calendarId ? eq(holidays.calendarId, opts.calendarId) : undefined, gte(holidays.date, opts.from), lte(holidays.date, opts.to)))
    .orderBy(asc(holidays.date), asc(holidayCalendars.code));
}

export type HolidayListItem = Awaited<ReturnType<typeof listHolidays>>[number];

/** The actor's own upcoming holidays (their calendar). */
export async function upcomingHolidaysFor(actor: Actor, limit = 5) {
  const cal = await calendarForEmployee(actor.employeeId);
  if (!cal) return { calendar: null, items: [] };
  const today = todayIn(actor.timezone);
  const items = await db
    .select()
    .from(holidays)
    .where(and(eq(holidays.calendarId, cal.id), gte(holidays.date, today)))
    .orderBy(asc(holidays.date))
    .limit(limit);
  return { calendar: cal, items };
}

/** Calendar assignment for every active employee (admin view). */
export async function listEmployeeCalendars(actor: Actor) {
  authorize(actor, "holidays.manage");
  const [people, cals, explicit] = await Promise.all([
    db
      .select({ id: employees.id, name: employees.displayName, code: employees.employeeCode, country: employees.country })
      .from(employees)
      .where(eq(employees.status, "active"))
      .orderBy(asc(employees.displayName)),
    db.select().from(holidayCalendars),
    db.select().from(employeeHolidayCalendars),
  ]);
  const explicitBy = new Map(explicit.map((e) => [e.employeeId, e.calendarId]));
  return people.map((p) => {
    const cal = resolveCalendar(cals, explicitBy.get(p.id) ?? null, p.country);
    return { ...p, calendarId: cal?.id ?? null, calendarCode: cal?.code ?? null, explicit: explicitBy.has(p.id) };
  });
}

// ------------------------------------------------------------------ writes

function validate(input: HolidayInput) {
  const name = input.name.trim();
  if (!name) throw new DomainError("Give the holiday a name.", { name: ["Required"] });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new DomainError("Choose a date.", { date: ["Required"] });
  return { ...input, name, source: input.source?.trim() || null, note: input.note?.trim() || null, observedFor: input.observedFor || null };
}

async function notifyCalendar(tx: DbOrTx, actor: Actor, calendarId: string, title: string, body: string, holidayId: string) {
  const ids = await employeeIdsOnCalendar(calendarId, tx);
  await notify({ to: ids, type: "leave.holiday.updated", title, body, href: "/leave/calendar", entity: { type: "holiday", id: holidayId }, actorId: actor.employeeId }, tx);
}

export async function createHoliday(actor: Actor, raw: HolidayInput): Promise<HolidayRow> {
  authorize(actor, "holidays.manage");
  assertWritable(actor);
  const input = validate(raw);
  return db.transaction(async (tx) => {
    const [cal] = await tx.select().from(holidayCalendars).where(eq(holidayCalendars.id, input.calendarId));
    if (!cal) throw new NotFoundError("Calendar not found.");
    const [dupe] = await tx
      .select({ id: holidays.id })
      .from(holidays)
      .where(and(eq(holidays.calendarId, cal.id), eq(holidays.date, input.date), eq(holidays.name, input.name)));
    if (dupe) throw new ConflictError(`${input.name} is already on the ${cal.name} calendar for that date.`);
    const [row] = await tx
      .insert(holidays)
      .values({
        ...input,
        confirmedAt: input.provisional ? null : new Date(),
        confirmedBy: input.provisional ? null : actor.employeeId,
        createdBy: actor.employeeId,
        updatedBy: actor.employeeId,
      })
      .returning();
    await audit(actor, "holiday.create", { type: "holiday", id: row.id }, { calendar: cal.code, date: row.date, name: row.name, provisional: row.provisional }, { tx });
    return row;
  });
}

export async function updateHoliday(actor: Actor, id: string, raw: HolidayInput): Promise<{ before: HolidayRow; after: HolidayRow }> {
  authorize(actor, "holidays.manage");
  assertWritable(actor);
  const input = validate(raw);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(holidays).where(eq(holidays.id, id)).for("update");
    if (!before) throw new NotFoundError("Holiday not found.");
    const [dupe] = await tx
      .select({ id: holidays.id })
      .from(holidays)
      .where(and(eq(holidays.calendarId, input.calendarId), eq(holidays.date, input.date), eq(holidays.name, input.name), ne(holidays.id, id)));
    if (dupe) throw new ConflictError("Another holiday with that name is already on that date.");
    const confirming = before.provisional && !input.provisional;
    const [after] = await tx
      .update(holidays)
      .set({
        ...input,
        confirmedAt: input.provisional ? null : (before.confirmedAt ?? new Date()),
        confirmedBy: input.provisional ? null : (before.confirmedBy ?? actor.employeeId),
        updatedBy: actor.employeeId,
      })
      .where(eq(holidays.id, id))
      .returning();
    const fields = (Object.keys(input) as (keyof HolidayInput)[]).filter((k) => (before as Record<string, unknown>)[k] !== (after as Record<string, unknown>)[k]);
    await audit(actor, "holiday.update", { type: "holiday", id }, { fields, fromDate: before.date, toDate: after.date, confirmed: confirming }, { tx });
    if (before.date !== after.date || confirming) {
      const title = confirming
        ? `${after.name} confirmed for ${prettyDate(after.date)}`
        : `${after.name} moved to ${prettyDate(after.date)}`;
      await notifyCalendar(tx, actor, after.calendarId, title, before.date !== after.date ? `Previously ${prettyDate(before.date)}.` : "The date is now confirmed.", id);
    }
    return { before, after };
  });
}

/** Mark a provisional (moon-sighting) holiday as confirmed, optionally on a new date. */
export async function confirmHoliday(actor: Actor, id: string, date?: string) {
  const [row] = await db.select().from(holidays).where(eq(holidays.id, id));
  if (!row) throw new NotFoundError("Holiday not found.");
  return updateHoliday(actor, id, {
    calendarId: row.calendarId,
    date: date ?? row.date,
    name: row.name,
    kind: row.kind,
    provisional: false,
    observedFor: row.observedFor,
    source: row.source,
    note: row.note,
  });
}

export async function deleteHoliday(actor: Actor, id: string): Promise<HolidayRow> {
  authorize(actor, "holidays.manage");
  assertWritable(actor);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(holidays).where(eq(holidays.id, id));
    if (!row) throw new NotFoundError("Holiday not found.");
    await tx.delete(holidays).where(eq(holidays.id, id));
    await audit(actor, "holiday.delete", { type: "holiday", id }, { date: row.date, name: row.name }, { tx });
    if (row.date >= todayIn(actor.timezone)) {
      await notifyCalendar(tx, actor, row.calendarId, `${row.name} on ${prettyDate(row.date)} is no longer a holiday`, "It is now a regular working day.", id);
    }
    return row;
  });
}

export async function assignCalendar(actor: Actor, employeeId: string, calendarId: string | null) {
  authorize(actor, "holidays.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [emp] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    if (calendarId === null) {
      await tx.delete(employeeHolidayCalendars).where(eq(employeeHolidayCalendars.employeeId, employeeId));
    } else {
      const [cal] = await tx.select({ id: holidayCalendars.id }).from(holidayCalendars).where(eq(holidayCalendars.id, calendarId));
      if (!cal) throw new NotFoundError("Calendar not found.");
      await tx
        .insert(employeeHolidayCalendars)
        .values({ employeeId, calendarId, updatedBy: actor.employeeId })
        .onConflictDoUpdate({ target: employeeHolidayCalendars.employeeId, set: { calendarId, updatedBy: actor.employeeId, updatedAt: new Date() } });
    }
    await audit(actor, "holiday.calendar.assign", { type: "employee", id: employeeId }, { calendarId }, { tx });
  });
}

function prettyDate(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
}

// ------------------------------------------------------------------ internal (no actor)

function resolveCalendar(cals: readonly CalendarRow[], explicitId: string | null, country: string | null): CalendarRow | null {
  if (explicitId) {
    const c = cals.find((x) => x.id === explicitId);
    if (c) return c;
  }
  if (country) {
    const norm = country.trim().toLowerCase();
    const c = cals.find((x) => x.code.toLowerCase() === norm || x.countryNames.some((n) => n.toLowerCase() === norm));
    if (c) return c;
  }
  return cals.find((x) => x.isDefault) ?? cals[0] ?? null;
}

/** The holiday calendar that applies to an employee. */
export async function calendarForEmployee(employeeId: string, conn: DbOrTx = db): Promise<CalendarRow | null> {
  return (await calendarsForEmployees([employeeId], conn)).get(employeeId) ?? null;
}

export async function calendarsForEmployees(employeeIds: readonly string[], conn: DbOrTx = db): Promise<Map<string, CalendarRow>> {
  const out = new Map<string, CalendarRow>();
  if (employeeIds.length === 0) return out;
  // Sequential on purpose: `conn` may be a transaction (one client, no parallel queries).
  const cals = await conn.select().from(holidayCalendars);
  const people = await conn.select({ id: employees.id, country: employees.country }).from(employees).where(inArray(employees.id, [...employeeIds]));
  const explicit = await conn.select().from(employeeHolidayCalendars).where(inArray(employeeHolidayCalendars.employeeId, [...employeeIds]));
  const explicitBy = new Map(explicit.map((e) => [e.employeeId, e.calendarId]));
  for (const p of people) {
    const c = resolveCalendar(cals, explicitBy.get(p.id) ?? null, p.country);
    if (c) out.set(p.id, c);
  }
  return out;
}

/** Holiday date → name for an employee's calendar within [from, to]. */
export async function holidayMapForEmployee(employeeId: string, from: string, to: string, conn: DbOrTx = db): Promise<Map<string, string>> {
  const cal = await calendarForEmployee(employeeId, conn);
  if (!cal) return new Map();
  return holidayMapForCalendar(cal.id, from, to, conn);
}

/**
 * Non-working holiday dates (public + company) → name. Optional holidays are shown on the
 * calendar but do not reduce leave counts or working days.
 */
export async function holidayMapForCalendar(calendarId: string, from: string, to: string, conn: DbOrTx = db): Promise<Map<string, string>> {
  const rows = await conn
    .select({ date: holidays.date, name: holidays.name })
    .from(holidays)
    .where(and(eq(holidays.calendarId, calendarId), gte(holidays.date, from), lte(holidays.date, to), ne(holidays.kind, "optional")))
    .orderBy(asc(holidays.date));
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.date, map.has(r.date) ? `${map.get(r.date)} / ${r.name}` : r.name);
  return map;
}

/** Is `date` a public holiday for this employee? (Other modules: attendance flags, presence.) */
export async function isHolidayFor(employeeId: string, date: string, conn: DbOrTx = db): Promise<string | null> {
  return (await holidayMapForEmployee(employeeId, date, date, conn)).get(date) ?? null;
}

/** Active employees whose effective calendar is `calendarId`. */
export async function employeeIdsOnCalendar(calendarId: string, conn: DbOrTx = db): Promise<string[]> {
  const active = await conn.select({ id: employees.id }).from(employees).where(eq(employees.status, "active"));
  const map = await calendarsForEmployees(
    active.map((a) => a.id),
    conn,
  );
  return [...map.entries()].filter(([, c]) => c.id === calendarId).map(([id]) => id);
}
