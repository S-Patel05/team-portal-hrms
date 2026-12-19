import "server-only";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { DomainError, ConflictError, NotFoundError } from "@/platform/errors";
import { channels, publish } from "@/platform/realtime/publish";
import { localDate, todayIn, type HHmm, type IsoDate } from "@/platform/time";
import type { Actor } from "@/platform/authz/actor";
import { notifications } from "@/platform/notifications/schema";
import { ownerOf } from "./access";
import { REPEAT_LABEL, type LaterChoice, type NoteColor, type RepeatRule, type TodoPriority, type TodoView } from "./constants";
import { docToText, excerpt, sanitizeDoc, textToDoc, type DocNode } from "./doc";
import { parseWhen } from "./parse";
import { reanchorZones, scheduleDelivery } from "./reminders";
import { myNotes, myReminders, myTodos, type ChecklistItem } from "./schema";
import { describeDue, describeWhen, hhmm, laterTarget, nextOccurrence, wallInstant, type Series } from "./time";
import {
  captureSchema,
  createNoteSchema,
  createReminderSchema,
  createTodoSchema,
  moveTodoSchema,
  noteFilterSchema,
  updateNoteSchema,
  updateReminderSchema,
  updateTodoSchema,
  type CaptureInput,
  type CreateNoteInput,
  type CreateReminderInput,
  type CreateTodoInput,
  type UpdateNoteInput,
  type UpdateReminderInput,
  type UpdateTodoInput,
} from "./validation";

/**
 * My space (ME-01..05). Every function takes the Actor first and keys every query on
 * `ownerOf(actor)`: the person's own employee id, refused for "view as", system actors and
 * extension connections without the My space scope. Nothing here writes an audit row, a search
 * index, an AI context or an EOD line; the only things that leave the module are the person's own
 * reminder notifications (category "personal", hidden from "view as") and ids-only realtime pings.
 */

// ---------------------------------------------------------------- shapes

export interface ReminderBrief {
  id: string;
  fireAt: string;
  repeat: RepeatRule;
  when: string;
}

export interface TodoItem {
  id: string;
  title: string;
  notes: string | null;
  priority: TodoPriority;
  dueDate: IsoDate | null;
  dueTime: HHmm | null;
  checklist: ChecklistItem[];
  sourceUrl: string | null;
  completedAt: string | null;
  createdAt: string;
  reminder: ReminderBrief | null;
}

export interface NoteItem {
  id: string;
  title: string;
  excerpt: string;
  color: NoteColor;
  pinned: boolean;
  tags: string[];
  sourceUrl: string | null;
  hidden: boolean;
  updatedAt: string;
  reminder: ReminderBrief | null;
}

export interface NoteDetail extends NoteItem {
  body: DocNode;
  version: number;
}

export interface ReminderItem {
  id: string;
  title: string;
  status: "scheduled" | "fired" | "done";
  repeat: RepeatRule;
  respectQuietHours: boolean;
  date: IsoDate;
  time: HHmm;
  fireAt: string;
  dueAt: string;
  when: string;
  lastFiredAt: string | null;
  todo: { id: string; title: string } | null;
  note: { id: string; title: string } | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function changed(conn: DbOrTx, owner: string) {
  await publish(conn, channels.employee(owner), { type: "myspace.changed" });
}

async function nextRemindersFor(owner: string, tz: string, by: { todoIds?: string[]; noteIds?: string[] }): Promise<Map<string, ReminderBrief>> {
  const out = new Map<string, ReminderBrief>();
  const todoIds = by.todoIds ?? [];
  const noteIds = by.noteIds ?? [];
  if (!todoIds.length && !noteIds.length) return out;
  const rows = await db
    .select({ id: myReminders.id, todoId: myReminders.todoId, noteId: myReminders.noteId, fireAt: myReminders.fireAt, repeat: myReminders.repeat })
    .from(myReminders)
    .where(
      and(
        eq(myReminders.ownerId, owner),
        isNull(myReminders.deletedAt),
        eq(myReminders.status, "scheduled"),
        or(todoIds.length ? inArray(myReminders.todoId, todoIds) : undefined, noteIds.length ? inArray(myReminders.noteId, noteIds) : undefined),
      ),
    )
    .orderBy(asc(myReminders.fireAt));
  const now = new Date();
  for (const r of rows) {
    const key = r.todoId ?? r.noteId!;
    if (!out.has(key)) out.set(key, { id: r.id, fireAt: r.fireAt.toISOString(), repeat: r.repeat as RepeatRule, when: describeWhen(r.fireAt, tz, now) });
  }
  return out;
}

// ---------------------------------------------------------------- to-dos (ME-02)

function todoViewWhere(view: TodoView, today: IsoDate): SQL {
  switch (view) {
    case "today":
      return and(isNull(myTodos.completedAt), isNotNull(myTodos.dueDate), lte(myTodos.dueDate, today))!;
    case "upcoming":
      return and(isNull(myTodos.completedAt), gt(myTodos.dueDate, today))!;
    case "someday":
      return and(isNull(myTodos.completedAt), isNull(myTodos.dueDate))!;
    case "done":
      return isNotNull(myTodos.completedAt);
  }
}

function toTodo(r: typeof myTodos.$inferSelect, reminder: ReminderBrief | null): TodoItem {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    priority: r.priority as TodoPriority,
    dueDate: r.dueDate,
    dueTime: r.dueTime ? hhmm(r.dueTime) : null,
    checklist: r.checklist ?? [],
    sourceUrl: r.sourceUrl,
    completedAt: iso(r.completedAt),
    createdAt: r.createdAt.toISOString(),
    reminder,
  };
}

export async function listTodos(actor: Actor, view: TodoView, opts: { limit?: number } = {}): Promise<TodoItem[]> {
  const owner = ownerOf(actor);
  const today = todayIn(actor.timezone);
  const order =
    view === "done"
      ? [desc(myTodos.completedAt)]
      : view === "upcoming"
        ? [asc(myTodos.dueDate), asc(myTodos.position), asc(myTodos.createdAt)]
        : [asc(myTodos.position), asc(myTodos.createdAt)];
  const rows = await db
    .select()
    .from(myTodos)
    .where(and(eq(myTodos.ownerId, owner), isNull(myTodos.deletedAt), todoViewWhere(view, today)))
    .orderBy(...order)
    .limit(Math.min(opts.limit ?? 200, 500));
  const reminders = await nextRemindersFor(owner, actor.timezone, { todoIds: rows.map((r) => r.id) });
  return rows.map((r) => toTodo(r, reminders.get(r.id) ?? null));
}

/** One of the person's own to-dos (for ?todo=<id>), or null. */
export async function findTodo(actor: Actor, id: string): Promise<(TodoItem & { view: TodoView }) | null> {
  const owner = ownerOf(actor);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(myTodos)
    .where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner), isNull(myTodos.deletedAt)))
    .limit(1);
  if (!row) return null;
  const today = todayIn(actor.timezone);
  const view: TodoView = row.completedAt ? "done" : !row.dueDate ? "someday" : row.dueDate <= today ? "today" : "upcoming";
  const reminders = await nextRemindersFor(owner, actor.timezone, { todoIds: [row.id] });
  return { ...toTodo(row, reminders.get(row.id) ?? null), view };
}

export async function todoCounts(actor: Actor): Promise<Record<TodoView, number> & { late: number }> {
  const owner = ownerOf(actor);
  const today = todayIn(actor.timezone);
  const [r] = await db
    .select({
      today: sql<number>`count(*) filter (where ${myTodos.completedAt} is null and ${myTodos.dueDate} <= ${today})::int`,
      late: sql<number>`count(*) filter (where ${myTodos.completedAt} is null and ${myTodos.dueDate} < ${today})::int`,
      upcoming: sql<number>`count(*) filter (where ${myTodos.completedAt} is null and ${myTodos.dueDate} > ${today})::int`,
      someday: sql<number>`count(*) filter (where ${myTodos.completedAt} is null and ${myTodos.dueDate} is null)::int`,
      done: sql<number>`count(*) filter (where ${myTodos.completedAt} is not null)::int`,
    })
    .from(myTodos)
    .where(and(eq(myTodos.ownerId, owner), isNull(myTodos.deletedAt)));
  return { today: r?.today ?? 0, late: r?.late ?? 0, upcoming: r?.upcoming ?? 0, someday: r?.someday ?? 0, done: r?.done ?? 0 };
}

async function ownTodo(conn: DbOrTx, owner: string, id: string, opts: { includeDeleted?: boolean } = {}) {
  const [row] = await conn
    .select()
    .from(myTodos)
    .where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner), opts.includeDeleted ? undefined : isNull(myTodos.deletedAt)))
    .limit(1);
  if (!row) throw new NotFoundError("That to-do isn’t in your space any more.");
  return row;
}

export async function createTodo(actor: Actor, raw: CreateTodoInput): Promise<TodoItem> {
  const owner = ownerOf(actor, { write: true });
  const input = createTodoSchema.parse(raw);
  if (input.dueTime && !input.dueDate) throw new DomainError("Pick a day for that time.", { dueDate: ["Pick a day"] });
  return db.transaction(async (tx) => {
    const [top] = await tx
      .select({ min: sql<number | null>`min(${myTodos.position})` })
      .from(myTodos)
      .where(and(eq(myTodos.ownerId, owner), isNull(myTodos.completedAt), isNull(myTodos.deletedAt)));
    const [row] = await tx
      .insert(myTodos)
      .values({
        ownerId: owner,
        title: input.title,
        notes: input.notes || null,
        priority: input.priority,
        dueDate: input.dueDate ?? null,
        dueTime: input.dueTime ?? null,
        sourceUrl: input.sourceUrl ?? null,
        position: (top?.min ?? 0) - 1,
      })
      .returning();
    await changed(tx, owner);
    return toTodo(row!, null);
  });
}

export async function updateTodo(actor: Actor, raw: UpdateTodoInput): Promise<TodoItem> {
  const owner = ownerOf(actor, { write: true });
  const input = updateTodoSchema.parse(raw);
  return db.transaction(async (tx) => {
    const current = await ownTodo(tx, owner, input.id);
    const dueDate = input.dueDate === undefined ? current.dueDate : input.dueDate;
    const dueTime = input.dueTime === undefined ? current.dueTime : input.dueTime;
    if (dueTime && !dueDate) throw new DomainError("Pick a day for that time.", { dueDate: ["Pick a day"] });
    const [row] = await tx
      .update(myTodos)
      .set({
        title: input.title ?? current.title,
        notes: input.notes === undefined ? current.notes : input.notes || null,
        priority: input.priority ?? current.priority,
        dueDate,
        dueTime: dueDate ? dueTime : null,
        checklist: input.checklist ? input.checklist.filter((c) => c.text.length > 0) : current.checklist,
      })
      .where(and(eq(myTodos.id, input.id), eq(myTodos.ownerId, owner)))
      .returning();
    await changed(tx, owner);
    return toTodo(row!, null);
  });
}

/**
 * The repeating reminder on a to-do, if it has one: ticking such a to-do off finishes this time
 * only, and the to-do comes back for the next occurrence ("water plants every Monday 9am").
 */
async function repeatingReminderOn(conn: DbOrTx, owner: string, todoId: string): Promise<ReminderRow | null> {
  const [row] = await conn
    .select()
    .from(myReminders)
    .where(
      and(
        eq(myReminders.ownerId, owner),
        eq(myReminders.todoId, todoId),
        isNull(myReminders.deletedAt),
        eq(myReminders.status, "scheduled"),
        sql`${myReminders.repeat} <> 'none'`,
      ),
    )
    .orderBy(asc(myReminders.fireAt))
    .limit(1);
  return row ?? null;
}

/** Move a reminder to `at` (its current occurrence and its delivery), unless it is there already. */
async function moveReminderTo(conn: DbOrTx, owner: string, r: ReminderRow, at: Date): Promise<void> {
  if (r.dueAt.getTime() === at.getTime() && r.fireAt.getTime() === at.getTime()) return;
  const [row] = await conn
    .update(myReminders)
    .set({ dueAt: at, fireAt: at, status: "scheduled", seq: r.seq + 1 })
    .where(and(eq(myReminders.id, r.id), eq(myReminders.ownerId, owner)))
    .returning();
  await scheduleDelivery(conn, row!);
}

/**
 * Tick a to-do off, or reopen it. Reminders on it stop when it is done and come back when it is
 * reopened. A to-do with a repeating reminder is done for this time only: it moves to the next
 * occurrence (`next` says when) and stays open. `rollBackTo` (Undo) puts such a to-do back on the
 * day it had before.
 */
export async function setTodoDone(
  actor: Actor,
  id: string,
  done: boolean,
  opts: { now?: Date; rollBackTo?: IsoDate | null } = {},
): Promise<TodoItem & { next: string | null; previousDue: IsoDate | null }> {
  const owner = ownerOf(actor, { write: true });
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const cur = await ownTodo(tx, owner, id);
    const repeating = cur.completedAt ? null : await repeatingReminderOn(tx, owner, id);

    if (done && repeating) {
      const s = seriesOf(repeating);
      const dueInstant = cur.dueDate ? wallInstant(cur.dueDate, s.localTime, s.timezone) : now;
      const next = nextOccurrence(s, new Date(Math.max(dueInstant.getTime(), now.getTime())));
      if (next) {
        const [row] = await tx
          .update(myTodos)
          .set({ dueDate: localDate(next, s.timezone), completedAt: null })
          .where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner)))
          .returning();
        await moveReminderTo(tx, owner, repeating, next);
        await readReminderNotifications(tx, owner, repeating.id);
        await changed(tx, owner);
        return { ...toTodo(row!, null), next: describeWhen(next, actor.timezone, now), previousDue: cur.dueDate };
      }
    }

    if (!done && repeating && opts.rollBackTo) {
      // Undo of "done for this time": the to-do goes back to its day, and so does the reminder
      // when that occurrence is still to come.
      const s = seriesOf(repeating);
      const back = nextOccurrence(s, new Date(Math.max(wallInstant(opts.rollBackTo, s.localTime, s.timezone).getTime(), now.getTime())), { inclusive: true });
      const [row] = await tx.update(myTodos).set({ dueDate: opts.rollBackTo }).where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner))).returning();
      if (back) await moveReminderTo(tx, owner, repeating, back);
      await changed(tx, owner);
      return { ...toTodo(row!, null), next: null, previousDue: null };
    }

    const [row] = await tx
      .update(myTodos)
      .set({ completedAt: done ? now : null })
      .where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner)))
      .returning();
    if (done) await stopAttached(tx, owner, { todoId: id });
    else if (cur.completedAt) await resumeAttached(tx, owner, { todoId: id }, now);
    await changed(tx, owner);
    return { ...toTodo(row!, null), next: null, previousDue: null };
  });
}

/** Drag to reorder (ME-02): one row moves between its new neighbours; nothing else is rewritten. */
export async function moveTodo(actor: Actor, raw: { id: string; beforeId?: string | null; afterId?: string | null }): Promise<void> {
  const owner = ownerOf(actor, { write: true });
  const input = moveTodoSchema.parse(raw);
  await db.transaction(async (tx) => {
    await ownTodo(tx, owner, input.id);
    const ids = [input.beforeId, input.afterId].filter((x): x is string => Boolean(x));
    const rows = ids.length
      ? await tx
          .select({ id: myTodos.id, position: myTodos.position })
          .from(myTodos)
          .where(and(eq(myTodos.ownerId, owner), inArray(myTodos.id, ids)))
      : [];
    const above = rows.find((r) => r.id === input.beforeId)?.position;
    const below = rows.find((r) => r.id === input.afterId)?.position;
    const position = above !== undefined && below !== undefined ? (above + below) / 2 : above !== undefined ? above + 1 : below !== undefined ? below - 1 : 0;
    await tx.update(myTodos).set({ position }).where(and(eq(myTodos.id, input.id), eq(myTodos.ownerId, owner)));
    await changed(tx, owner);
  });
}

export async function deleteTodo(actor: Actor, id: string): Promise<void> {
  const owner = ownerOf(actor, { write: true });
  await db.transaction(async (tx) => {
    await ownTodo(tx, owner, id);
    const at = new Date();
    await tx.update(myTodos).set({ deletedAt: at }).where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner)));
    // Its reminders go with it (same instant, so Undo brings back exactly these).
    await stopAttached(tx, owner, { todoId: id }, at);
    await changed(tx, owner);
  });
}

/**
 * "Move to Action items": the to-do becomes a work item the team can see (assigned to you), and
 * leaves My space for good. The person confirms this first; nothing private moves on its own.
 * The to-do is claimed (removed) and the item created in ONE transaction: a second move of the
 * same to-do (double tap, two windows) finds nothing and is refused, a failure leaves the to-do
 * where it was, and a moved to-do cannot be restored next to its Action item.
 */
export async function moveTodoToActionItems(actor: Actor, id: string): Promise<{ actionItemId: string }> {
  const owner = ownerOf(actor, { write: true });
  const { createItem } = await import("@/modules/tasks/service");
  return db.transaction(async (tx) => {
    // Row lock: a concurrent move waits here, then sees the row gone.
    const [todo] = await tx
      .delete(myTodos)
      .where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner), isNull(myTodos.deletedAt)))
      .returning();
    if (!todo) throw new NotFoundError("That to-do isn’t in your space any more.");
    const lines = [todo.notes ?? "", ...(todo.checklist ?? []).map((c) => `${c.done ? "[x]" : "[ ]"} ${c.text}`), todo.sourceUrl ? `Link: ${todo.sourceUrl}` : ""].filter(Boolean);
    const item = await createItem(
      actor,
      {
        title: todo.title.slice(0, 200),
        description: lines.join("\n").slice(0, 5000) || null,
        priority: todo.priority === "high" ? "high" : "medium",
        dueDate: todo.dueDate,
        assignee: { type: "self" },
      },
      { tx },
    );
    await changed(tx, owner);
    return { actionItemId: item.id };
  });
}

// ---------------------------------------------------------------- notes (ME-03)

function toNote(r: typeof myNotes.$inferSelect, reminder: ReminderBrief | null): NoteItem {
  return {
    id: r.id,
    title: r.title,
    excerpt: excerpt(r.bodyText),
    color: r.color as NoteColor,
    pinned: r.pinned,
    tags: r.tags ?? [],
    sourceUrl: r.sourceUrl,
    hidden: Boolean(r.archivedAt),
    updatedAt: r.updatedAt.toISOString(),
    reminder,
  };
}

const noteColumns = {
  id: myNotes.id,
  ownerId: myNotes.ownerId,
  title: myNotes.title,
  body: myNotes.body,
  bodyText: myNotes.bodyText,
  color: myNotes.color,
  pinned: myNotes.pinned,
  tags: myNotes.tags,
  sourceUrl: myNotes.sourceUrl,
  version: myNotes.version,
  archivedAt: myNotes.archivedAt,
  deletedAt: myNotes.deletedAt,
  createdAt: myNotes.createdAt,
  updatedAt: myNotes.updatedAt,
};

export async function listNotes(actor: Actor, raw: { q?: string; tag?: string; hidden?: boolean } = {}): Promise<NoteItem[]> {
  const owner = ownerOf(actor);
  const f = noteFilterSchema.parse(raw);
  const q = f.q?.trim();
  const search = q
    ? or(
        sql`${myNotes.search} @@ websearch_to_tsquery('simple', ${q})`,
        sql`${myNotes.title} ilike ${`%${q.replace(/[%_\\]/g, "\\$&")}%`}`,
        sql`${myNotes.bodyText} ilike ${`%${q.replace(/[%_\\]/g, "\\$&")}%`}`,
        sql`${q.toLowerCase().replace(/^#/, "")} = any(${myNotes.tags})`,
      )
    : undefined;
  const rows = await db
    .select(noteColumns)
    .from(myNotes)
    .where(
      and(
        eq(myNotes.ownerId, owner),
        isNull(myNotes.deletedAt),
        f.hidden ? isNotNull(myNotes.archivedAt) : isNull(myNotes.archivedAt),
        f.tag ? sql`${f.tag} = any(${myNotes.tags})` : undefined,
        search,
      ),
    )
    .orderBy(desc(myNotes.pinned), desc(myNotes.updatedAt))
    .limit(300);
  const reminders = await nextRemindersFor(owner, actor.timezone, { noteIds: rows.map((r) => r.id) });
  return rows.map((r) => toNote(r as typeof myNotes.$inferSelect, reminders.get(r.id) ?? null));
}

export async function noteTags(actor: Actor): Promise<string[]> {
  const owner = ownerOf(actor);
  const rows = await db.execute<{ tag: string }>(
    sql`select distinct unnest(${myNotes.tags}) as tag from ${myNotes} where ${myNotes.ownerId} = ${owner} and ${myNotes.deletedAt} is null order by 1 limit 100`,
  );
  return rows.rows.map((r) => r.tag);
}

export async function getNote(actor: Actor, id: string): Promise<NoteDetail> {
  const owner = ownerOf(actor);
  const [row] = await db
    .select(noteColumns)
    .from(myNotes)
    .where(and(eq(myNotes.id, id), eq(myNotes.ownerId, owner), isNull(myNotes.deletedAt)))
    .limit(1);
  if (!row) throw new NotFoundError("That note isn’t in your space any more.");
  const reminders = await nextRemindersFor(owner, actor.timezone, { noteIds: [id] });
  return { ...toNote(row as typeof myNotes.$inferSelect, reminders.get(id) ?? null), body: ((row.body as unknown) as DocNode) ?? { type: "doc" }, version: row.version };
}

export async function createNote(actor: Actor, raw: CreateNoteInput): Promise<NoteDetail> {
  const owner = ownerOf(actor, { write: true });
  const input = createNoteSchema.parse(raw);
  const body = input.body ? sanitizeDoc(input.body) : textToDoc(input.text ?? "", input.sourceUrl ? { href: input.sourceUrl, label: input.sourceUrl } : null);
  const bodyText = docToText(body).slice(0, 100_000);
  const tags = [...new Set(input.tags.map((t) => t.toLowerCase()))];
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(myNotes)
      .values({ ownerId: owner, title: input.title, body: body as unknown as Record<string, unknown>, bodyText, color: input.color, tags, pinned: input.pinned, sourceUrl: input.sourceUrl ?? null })
      .returning(noteColumns);
    await changed(tx, owner);
    return { ...toNote(row as typeof myNotes.$inferSelect, null), body, version: row!.version };
  });
}

/** Autosave (ME-03). With `version`, a save from an older copy of the note is refused (no silent overwrite). */
export async function updateNote(actor: Actor, raw: UpdateNoteInput): Promise<{ id: string; version: number; updatedAt: string }> {
  const owner = ownerOf(actor, { write: true });
  const input = updateNoteSchema.parse(raw);
  const set: Partial<typeof myNotes.$inferInsert> = {};
  if (input.title !== undefined) set.title = input.title;
  if (input.body !== undefined) {
    const body = sanitizeDoc(input.body);
    set.body = body as unknown as Record<string, unknown>;
    set.bodyText = docToText(body).slice(0, 100_000);
  }
  if (input.color !== undefined) set.color = input.color;
  if (input.tags !== undefined) set.tags = [...new Set(input.tags.map((t) => t.toLowerCase()))];
  if (input.pinned !== undefined) set.pinned = input.pinned;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(myNotes)
      .set({ ...set, version: sql`${myNotes.version} + 1` })
      .where(and(eq(myNotes.id, input.id), eq(myNotes.ownerId, owner), isNull(myNotes.deletedAt), input.version ? eq(myNotes.version, input.version) : undefined))
      .returning({ id: myNotes.id, version: myNotes.version, updatedAt: myNotes.updatedAt });
    if (!row) {
      const [exists] = await tx.select({ id: myNotes.id }).from(myNotes).where(and(eq(myNotes.id, input.id), eq(myNotes.ownerId, owner), isNull(myNotes.deletedAt))).limit(1);
      if (!exists) throw new NotFoundError("That note isn’t in your space any more.");
      throw new ConflictError("This note changed in another window. Reload it to see the latest, then make your change again.");
    }
    await changed(tx, owner);
    return { id: row.id, version: row.version, updatedAt: row.updatedAt.toISOString() };
  });
}

export async function setNoteHidden(actor: Actor, id: string, hidden: boolean): Promise<void> {
  const owner = ownerOf(actor, { write: true });
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(myNotes)
      .set({ archivedAt: hidden ? new Date() : null })
      .where(and(eq(myNotes.id, id), eq(myNotes.ownerId, owner), isNull(myNotes.deletedAt)))
      .returning({ id: myNotes.id });
    if (!row) throw new NotFoundError("That note isn’t in your space any more.");
    await changed(tx, owner);
  });
}

export async function deleteNote(actor: Actor, id: string): Promise<void> {
  const owner = ownerOf(actor, { write: true });
  await db.transaction(async (tx) => {
    const at = new Date();
    const [row] = await tx
      .update(myNotes)
      .set({ deletedAt: at })
      .where(and(eq(myNotes.id, id), eq(myNotes.ownerId, owner), isNull(myNotes.deletedAt)))
      .returning({ id: myNotes.id });
    if (!row) throw new NotFoundError("That note isn’t in your space any more.");
    await stopAttached(tx, owner, { noteId: id }, at);
    await changed(tx, owner);
  });
}

// ---------------------------------------------------------------- reminders (ME-04)

type ReminderRow = typeof myReminders.$inferSelect;

function seriesOf(r: Pick<ReminderRow, "anchorDate" | "localTime" | "repeat" | "timezone">): Series {
  return { anchorDate: r.anchorDate, localTime: hhmm(r.localTime), repeat: r.repeat as RepeatRule, timezone: r.timezone };
}

async function ownReminder(conn: DbOrTx, owner: string, id: string, opts: { includeDeleted?: boolean } = {}): Promise<ReminderRow> {
  const [row] = await conn
    .select()
    .from(myReminders)
    .where(and(eq(myReminders.id, id), eq(myReminders.ownerId, owner), opts.includeDeleted ? undefined : isNull(myReminders.deletedAt)))
    .limit(1);
  if (!row) throw new NotFoundError("That reminder isn’t in your space any more.");
  return row;
}

type Parent = { todoId: string } | { noteId: string };

function onParent(by: Parent): SQL {
  return "todoId" in by ? eq(myReminders.todoId, by.todoId) : eq(myReminders.noteId, by.noteId);
}

/**
 * The reminders on a to-do or note stop with it: done when the to-do is ticked off, deleted (at
 * the parent's own `deletedAt` instant) when it is deleted. Nothing is left showing as "scheduled"
 * for something that will never be delivered.
 */
async function stopAttached(conn: DbOrTx, owner: string, by: Parent, deletedAt?: Date): Promise<void> {
  if (deletedAt) {
    await conn
      .update(myReminders)
      .set({ deletedAt, seq: sql`${myReminders.seq} + 1` })
      .where(and(eq(myReminders.ownerId, owner), onParent(by), isNull(myReminders.deletedAt)));
    return;
  }
  await conn
    .update(myReminders)
    .set({ status: "done", seq: sql`${myReminders.seq} + 1` })
    .where(and(eq(myReminders.ownerId, owner), onParent(by), isNull(myReminders.deletedAt), eq(myReminders.status, "scheduled")));
}

/** The next delivery for a reminder that is coming back (a one-off whose time has passed stays delivered). */
function comingBack(r: ReminderRow, now: Date): Partial<typeof myReminders.$inferInsert> {
  if (r.status === "scheduled" && r.fireAt.getTime() > now.getTime()) return {};
  const next = nextOccurrence(seriesOf(r), now);
  return next ? { status: "scheduled", dueAt: next, fireAt: next } : { status: r.status === "scheduled" ? "fired" : r.status };
}

/**
 * Bring a to-do's or note's reminders back with it: on Undo of a delete (the ones deleted at that
 * same instant) or when a to-do is reopened (the ones its completion stopped).
 */
async function resumeAttached(conn: DbOrTx, owner: string, by: Parent, now: Date, deletedAt?: Date): Promise<void> {
  const rows = await conn
    .select()
    .from(myReminders)
    .where(
      and(
        eq(myReminders.ownerId, owner),
        onParent(by),
        deletedAt ? eq(myReminders.deletedAt, deletedAt) : and(isNull(myReminders.deletedAt), eq(myReminders.status, "done")),
      ),
    );
  for (const r of rows) {
    const patch: Partial<typeof myReminders.$inferInsert> = deletedAt ? { deletedAt: null, ...(r.status === "scheduled" ? comingBack(r, now) : {}) } : comingBack({ ...r, status: "done" }, now);
    if (!deletedAt && patch.status !== "scheduled") continue;
    const [row] = await conn
      .update(myReminders)
      .set({ ...patch, seq: r.seq + 1 })
      .where(eq(myReminders.id, r.id))
      .returning();
    await scheduleDelivery(conn, row!);
  }
}

/** The first delivery of a new or changed series: the next occurrence from now (one-offs must be in the future). */
function firstDue(s: Series, now: Date): Date {
  const at = nextOccurrence(s, now, { inclusive: false });
  if (!at) throw new DomainError("Pick a time later than now.", { time: ["Pick a later time"] });
  return at;
}

export async function listReminders(actor: Actor): Promise<{ upcoming: ReminderItem[]; earlier: ReminderItem[] }> {
  const owner = ownerOf(actor);
  const now = new Date();
  // The person changed time zone: their series follow it (the sweep does this too, within a minute).
  if (!actor.readOnly) await reanchorZones({ ownerId: owner, now });
  const rows = await db
    .select({ r: myReminders, todoTitle: myTodos.title, noteTitle: myNotes.title })
    .from(myReminders)
    .leftJoin(myTodos, and(eq(myTodos.id, myReminders.todoId), isNull(myTodos.deletedAt)))
    .leftJoin(myNotes, and(eq(myNotes.id, myReminders.noteId), isNull(myNotes.deletedAt)))
    .where(
      and(
        eq(myReminders.ownerId, owner),
        isNull(myReminders.deletedAt),
        or(eq(myReminders.status, "scheduled"), sql`${myReminders.updatedAt} > now() - interval '30 days'`),
      ),
    )
    .orderBy(asc(myReminders.fireAt))
    .limit(400);
  const items = rows.map(({ r, todoTitle, noteTitle }) => toReminder(r, todoTitle, noteTitle, actor.timezone, now));
  return {
    upcoming: items.filter((i) => i.status === "scheduled"),
    earlier: items.filter((i) => i.status !== "scheduled").sort((a, b) => (b.lastFiredAt ?? b.fireAt).localeCompare(a.lastFiredAt ?? a.fireAt)),
  };
}

function toReminder(r: ReminderRow, todoTitle: string | null, noteTitle: string | null, tz: string, now: Date): ReminderItem {
  return {
    id: r.id,
    title: r.title,
    status: r.status as ReminderItem["status"],
    repeat: r.repeat as RepeatRule,
    respectQuietHours: r.respectQuietHours,
    date: r.anchorDate,
    time: hhmm(r.localTime),
    fireAt: r.fireAt.toISOString(),
    dueAt: r.dueAt.toISOString(),
    when: describeWhen(r.status === "scheduled" ? r.fireAt : (r.lastFiredAt ?? r.fireAt), tz, now),
    lastFiredAt: iso(r.lastFiredAt),
    todo: r.todoId && todoTitle !== null ? { id: r.todoId, title: todoTitle } : null,
    note: r.noteId && noteTitle !== null ? { id: r.noteId, title: noteTitle || "Untitled note" } : null,
  };
}

export async function createReminder(actor: Actor, raw: CreateReminderInput, opts: { now?: Date } = {}): Promise<ReminderItem> {
  const owner = ownerOf(actor, { write: true });
  const input = createReminderSchema.parse(raw);
  const now = opts.now ?? new Date();
  if (input.todoId && input.noteId) throw new DomainError("A reminder belongs to one to-do or one note.");
  return db.transaction(async (tx) => {
    let todoTitle: string | null = null;
    let noteTitle: string | null = null;
    if (input.todoId) todoTitle = (await ownTodo(tx, owner, input.todoId)).title;
    if (input.noteId) {
      const [n] = await tx.select({ title: myNotes.title }).from(myNotes).where(and(eq(myNotes.id, input.noteId), eq(myNotes.ownerId, owner), isNull(myNotes.deletedAt))).limit(1);
      if (!n) throw new NotFoundError("That note isn’t in your space any more.");
      noteTitle = n.title;
    }
    const series: Series = { anchorDate: input.date, localTime: input.time, repeat: input.repeat, timezone: actor.timezone };
    const dueAt = firstDue(series, now);
    const [row] = await tx
      .insert(myReminders)
      .values({
        ownerId: owner,
        title: input.title,
        todoId: input.todoId ?? null,
        noteId: input.noteId ?? null,
        timezone: actor.timezone,
        anchorDate: input.date,
        localTime: input.time,
        repeat: input.repeat,
        respectQuietHours: input.respectQuietHours,
        dueAt,
        fireAt: dueAt,
      })
      .returning();
    await scheduleDelivery(tx, row!);
    await changed(tx, owner);
    return toReminder(row!, todoTitle, noteTitle, actor.timezone, now);
  });
}

export async function updateReminder(actor: Actor, raw: UpdateReminderInput, opts: { now?: Date } = {}): Promise<ReminderItem> {
  const owner = ownerOf(actor, { write: true });
  const input = updateReminderSchema.parse(raw);
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const cur = await ownReminder(tx, owner, input.id);
    const series: Series = {
      anchorDate: input.date ?? cur.anchorDate,
      localTime: input.time ?? hhmm(cur.localTime),
      repeat: input.repeat ?? (cur.repeat as RepeatRule),
      timezone: actor.timezone,
    };
    const timing = input.date !== undefined || input.time !== undefined || input.repeat !== undefined;
    const dueAt = timing ? firstDue(series, now) : cur.dueAt;
    const [row] = await tx
      .update(myReminders)
      .set({
        title: input.title ?? cur.title,
        respectQuietHours: input.respectQuietHours ?? cur.respectQuietHours,
        ...(timing
          ? { anchorDate: series.anchorDate, localTime: series.localTime, repeat: series.repeat, timezone: series.timezone, dueAt, fireAt: dueAt, status: "scheduled", seq: cur.seq + 1 }
          : {}),
      })
      .where(and(eq(myReminders.id, cur.id), eq(myReminders.ownerId, owner)))
      .returning();
    if (timing) await scheduleDelivery(tx, row!);
    await changed(tx, owner);
    return toReminder(row!, null, null, actor.timezone, now);
  });
}

async function readReminderNotifications(conn: DbOrTx, owner: string, reminderId: string) {
  await conn
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.recipientId, owner), eq(notifications.entityType, "my_reminder"), eq(notifications.entityId, reminderId), isNull(notifications.readAt)));
}

/** "Remind me later" (ME-04's snooze): 10 minutes, 1 hour or tomorrow at 9:00 AM in the owner's zone. */
export async function remindLater(actor: Actor, id: string, choice: LaterChoice, opts: { now?: Date } = {}): Promise<ReminderItem> {
  const owner = ownerOf(actor, { write: true });
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const cur = await ownReminder(tx, owner, id);
    const fireAt = laterTarget(choice, now, actor.timezone);
    const [row] = await tx
      .update(myReminders)
      .set({ fireAt, status: "scheduled", seq: cur.seq + 1 })
      .where(and(eq(myReminders.id, cur.id), eq(myReminders.ownerId, owner)))
      .returning();
    await scheduleDelivery(tx, row!);
    await readReminderNotifications(tx, owner, id);
    await changed(tx, owner);
    return toReminder(row!, null, null, actor.timezone, now);
  });
}

/** Tick a reminder off (a repeating one stops repeating). Undo puts it back as it was. */
export async function setReminderDone(actor: Actor, id: string, done: boolean, opts: { now?: Date } = {}): Promise<ReminderItem> {
  const owner = ownerOf(actor, { write: true });
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const cur = await ownReminder(tx, owner, id);
    let patch: Partial<typeof myReminders.$inferInsert>;
    if (done) patch = { status: "done", seq: cur.seq + 1 };
    else {
      // Back on: the next occurrence from now (a one-off whose time has passed stays delivered).
      const next = nextOccurrence(seriesOf(cur), now);
      patch = next ? { status: "scheduled", dueAt: next, fireAt: next, seq: cur.seq + 1 } : { status: "fired", seq: cur.seq + 1 };
    }
    const [row] = await tx.update(myReminders).set(patch).where(and(eq(myReminders.id, cur.id), eq(myReminders.ownerId, owner))).returning();
    if (row!.status === "scheduled") await scheduleDelivery(tx, row!);
    if (done) await readReminderNotifications(tx, owner, id);
    await changed(tx, owner);
    return toReminder(row!, null, null, actor.timezone, now);
  });
}

export async function deleteReminder(actor: Actor, id: string): Promise<void> {
  const owner = ownerOf(actor, { write: true });
  await db.transaction(async (tx) => {
    await ownReminder(tx, owner, id);
    await tx.update(myReminders).set({ deletedAt: new Date(), seq: sql`${myReminders.seq} + 1` }).where(and(eq(myReminders.id, id), eq(myReminders.ownerId, owner)));
    await changed(tx, owner);
  });
}

// ---------------------------------------------------------------- undo

/** Undo a delete (to-do, note or reminder) within the Undo window, or any time before the nightly clean-up. */
export async function restore(actor: Actor, kind: "todo" | "note" | "reminder", id: string): Promise<void> {
  const owner = ownerOf(actor, { write: true });
  const now = new Date();
  await db.transaction(async (tx) => {
    if (kind === "todo") {
      // A to-do moved to Action items is gone for good (it is not here to restore).
      const cur = await ownTodo(tx, owner, id, { includeDeleted: true });
      await tx.update(myTodos).set({ deletedAt: null }).where(and(eq(myTodos.id, id), eq(myTodos.ownerId, owner)));
      if (cur.deletedAt) await resumeAttached(tx, owner, { todoId: id }, now, cur.deletedAt);
    } else if (kind === "note") {
      const [cur] = await tx.select({ deletedAt: myNotes.deletedAt }).from(myNotes).where(and(eq(myNotes.id, id), eq(myNotes.ownerId, owner))).limit(1);
      if (!cur) throw new NotFoundError("That note isn’t in your space any more.");
      await tx.update(myNotes).set({ deletedAt: null }).where(and(eq(myNotes.id, id), eq(myNotes.ownerId, owner)));
      if (cur.deletedAt) await resumeAttached(tx, owner, { noteId: id }, now, cur.deletedAt);
    } else {
      const cur = await ownReminder(tx, owner, id, { includeDeleted: true });
      const patch: Partial<typeof myReminders.$inferInsert> = { deletedAt: null, seq: cur.seq + 1, ...(cur.status === "scheduled" ? comingBack(cur, now) : {}) };
      const [row] = await tx.update(myReminders).set(patch).where(and(eq(myReminders.id, id), eq(myReminders.ownerId, owner))).returning();
      if (row!.status === "scheduled") await scheduleDelivery(tx, row!);
    }
    await changed(tx, owner);
  });
}

// ---------------------------------------------------------------- quick capture (ME-05)

export interface CaptureResult {
  kind: "todo" | "note" | "reminder";
  id: string;
  title: string;
  /** "Tomorrow, 3:00 PM" when a time was set. */
  when: string | null;
  /** "Every Monday" when it repeats. */
  repeat: string | null;
  message: string;
}

/**
 * One line from the command bar or the extension. The time chip the person confirmed (`when`) wins;
 * without it the words are read with the same parser the chip uses. Notes keep every word.
 */
export async function capture(actor: Actor, raw: CaptureInput, opts: { now?: Date } = {}): Promise<CaptureResult> {
  ownerOf(actor, { write: true });
  const input = captureSchema.parse(raw);
  const now = opts.now ?? new Date();
  const tz = actor.timezone;

  if (input.kind === "note") {
    const [first, ...rest] = input.text.split(/\r?\n/);
    const title = (first ?? "").trim().slice(0, 200);
    const body = [rest.join("\n").trim(), input.selection ? `“${input.selection}”` : ""].filter(Boolean).join("\n\n");
    const note = await createNote(actor, { title, text: body, sourceUrl: input.sourceUrl ?? null });
    return { kind: "note", id: note.id, title: note.title || "Untitled note", when: null, repeat: null, message: "Note saved" };
  }

  // `ignoreTime` only stops the words being read for a time. A time the person picked themselves
  // (`when`: the confirmed chip, or the extension's due date picker) is always kept.
  const words = input.ignoreTime ? null : parseWhen(input.text, now, tz);
  const parsed = input.when ? null : words;
  // The title drops the date words the preview showed as a chip ("… tomorrow 3pm" → "…"), also when the
  // person confirmed that chip (`when` is then the same day the words say).
  const stripWords = words && (!input.when || input.when.date === words.date);
  const title = (stripWords ? words.rest || input.text : input.text).slice(0, 300);
  const when = input.when
    ? { date: input.when.date, time: input.when.time ?? null, repeat: input.when.repeat }
    : parsed
      ? { date: parsed.date, time: parsed.explicitTime || input.kind === "reminder" ? parsed.time : null, repeat: parsed.repeat }
      : null;

  if (input.kind === "reminder") {
    if (!when) throw new DomainError("Add when, like “tomorrow 3pm” or “in 2 hours”.", { text: ["Add when"] });
    const r = await createReminder(actor, { title, date: when.date, time: when.time ?? "09:00", repeat: when.repeat }, { now });
    return { kind: "reminder", id: r.id, title: r.title, when: r.when, repeat: r.repeat === "none" ? null : REPEAT_LABEL[r.repeat], message: `Reminder set · ${r.when}` };
  }

  const todo = await createTodo(actor, { title, notes: input.selection ?? null, dueDate: when?.date ?? null, dueTime: when?.time ?? null, sourceUrl: input.sourceUrl ?? null });
  let whenText: string | null = null;
  let repeat: string | null = null;
  let noReminder: string | null = null;
  // A to-do with a time of day (or a repeat) also reminds you then.
  if (when && (when.time || when.repeat !== "none")) {
    try {
      const r = await createReminder(actor, { title: todo.title, date: when.date, time: when.time ?? "09:00", repeat: when.repeat, todoId: todo.id }, { now });
      whenText = r.when;
      repeat = r.repeat === "none" ? null : REPEAT_LABEL[r.repeat];
    } catch (e) {
      // The to-do is saved either way; say plainly that no reminder was set, and why.
      if (!(e instanceof DomainError)) throw e;
      noReminder = e.fieldErrors?.time ? "No reminder: that time has passed." : "No reminder was set.";
    }
  }
  const due = todo.dueDate ? describeDue(todo.dueDate, todo.dueTime, tz, now).text : null;
  const dueLine = due ? `${due.charAt(0).toLowerCase()}${due.slice(1)}` : null;
  const base = whenText ? `To-do added · reminder ${whenText}` : dueLine ? `To-do added · ${dueLine}` : "To-do added";
  return {
    kind: "todo",
    id: todo.id,
    title: todo.title,
    when: whenText ?? due,
    repeat,
    message: noReminder ? `${base}. ${noReminder}` : base,
  };
}

// ---------------------------------------------------------------- Home (compact widget)

export interface Glance {
  today: number;
  late: number;
  top: TodoItem[];
  nextReminder: { id: string; title: string; when: string } | null;
  notes: number;
}

export async function glance(actor: Actor): Promise<Glance> {
  const owner = ownerOf(actor);
  const now = new Date();
  const [counts, top, next, notes] = await Promise.all([
    todoCounts(actor),
    listTodos(actor, "today", { limit: 3 }),
    db
      .select({ id: myReminders.id, title: myReminders.title, fireAt: myReminders.fireAt })
      .from(myReminders)
      .where(and(eq(myReminders.ownerId, owner), isNull(myReminders.deletedAt), eq(myReminders.status, "scheduled")))
      .orderBy(asc(myReminders.fireAt))
      .limit(1),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(myNotes)
      .where(and(eq(myNotes.ownerId, owner), isNull(myNotes.deletedAt), isNull(myNotes.archivedAt))),
  ]);
  const r = next[0];
  return {
    today: counts.today,
    late: counts.late,
    top,
    nextReminder: r ? { id: r.id, title: r.title, when: describeWhen(r.fireAt, actor.timezone, now) } : null,
    notes: notes[0]?.n ?? 0,
  };
}

/** Upcoming reminders for the extension and the widget. */
export async function upcomingReminders(actor: Actor, limit = 10): Promise<ReminderItem[]> {
  const { upcoming } = await listReminders(actor);
  return upcoming.slice(0, limit);
}

