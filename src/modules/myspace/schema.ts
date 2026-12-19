/**
 * Module "myspace" (ME-01..06): personal to-dos, notes and reminders. Drizzle tables.
 * RELATIVE imports only (drizzle-kit loads this file).
 *
 * Every row has exactly one owner and nothing else references it from outside this module: no
 * audit row carries its content, no search index or AI context reads these tables, and EOD prefill
 * reads Action items (`action_items`), never these. Soft deletes (`deleted_at`) exist only to make
 * Undo possible; a nightly job removes them for good after 30 days.
 */
import { sql } from "drizzle-orm";
import { boolean, check, customType, date, doublePrecision, index, integer, jsonb, pgTable, text, time, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** Personal to-dos (ME-02). Private to the owner; separate from Action items on purpose. */
export const myTodos = pgTable(
  "my_todos",
  {
    id: pk(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    notes: text("notes"),
    /** "normal" | "high". */
    priority: text("priority").notNull().default("normal"),
    /** Calendar date in the owner's zone. */
    dueDate: date("due_date", { mode: "string" }),
    /** Optional wall time "HH:mm" on the due date (owner's zone). */
    dueTime: time("due_time"),
    checklist: jsonb("checklist").$type<ChecklistItem[]>().notNull().default([]),
    /** Manual order inside a view (drag to reorder); fractional so a move writes one row. */
    position: doublePrecision("position").notNull().default(0),
    /** The page it was saved from (extension capture). */
    sourceUrl: text("source_url"),
    completedAt: tstz("completed_at"),
    deletedAt: tstz("deleted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("my_todos_title_len", sql`char_length(${t.title}) between 1 and 300`),
    check("my_todos_priority", sql`${t.priority} in ('normal', 'high')`),
    index("my_todos_owner_idx").on(t.ownerId, t.completedAt, t.dueDate).where(sql`${t.deletedAt} IS NULL`),
  ],
);

/** Personal notes (ME-03). `body` is the editor document; `bodyText` its plain text for search. */
export const myNotes = pgTable(
  "my_notes",
  {
    id: pk(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    body: jsonb("body").$type<Record<string, unknown>>().notNull().default({ type: "doc", content: [] }),
    bodyText: text("body_text").notNull().default(""),
    color: text("color").notNull().default("none"),
    pinned: boolean("pinned").notNull().default(false),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    sourceUrl: text("source_url"),
    /** Bumped on every save: the editor's autosave sends the version it started from. */
    version: integer("version").notNull().default(1),
    /** "Hidden" in the interface (the word "archive" is not used on screen). */
    archivedAt: tstz("archived_at"),
    deletedAt: tstz("deleted_at"),
    search: tsvector("search").generatedAlwaysAs(
      sql`to_tsvector('simple'::regconfig, coalesce(title, '') || ' ' || coalesce(body_text, ''))`,
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("my_notes_title_len", sql`char_length(${t.title}) <= 200`),
    check("my_notes_color", sql`${t.color} in ('none', 'gold', 'green', 'blue', 'pink', 'teal', 'red')`),
    index("my_notes_owner_idx").on(t.ownerId, t.pinned, t.updatedAt).where(sql`${t.deletedAt} IS NULL`),
    index("my_notes_search_idx").using("gin", t.search),
  ],
);

/**
 * Reminders (ME-04): standalone, or on a to-do or a note. A reminder is a series in the owner's
 * own zone: `anchorDate` + `localTime` + `repeat`. `dueAt` is the current occurrence; `fireAt` is
 * when it will be delivered next (equal to `dueAt`, or earlier/later after "Remind me later", or
 * moved out of quiet hours when the owner asked for that). `seq` changes on every reschedule, so a
 * delivery job for an older schedule finds nothing to do (idempotent, survives restarts).
 */
export const myReminders = pgTable(
  "my_reminders",
  {
    id: pk(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    todoId: uuid("todo_id").references(() => myTodos.id, { onDelete: "cascade" }),
    noteId: uuid("note_id").references(() => myNotes.id, { onDelete: "cascade" }),
    /** IANA zone the series is evaluated in (the owner's zone when it was set). */
    timezone: text("timezone").notNull(),
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
    localTime: time("local_time").notNull(),
    /** "none" | "daily" | "weekdays" | "weekly" | "monthly". */
    repeat: text("repeat").notNull().default("none"),
    respectQuietHours: boolean("respect_quiet_hours").notNull().default(false),
    /** "scheduled" (waiting) | "fired" (one-off, delivered) | "done" (the owner ticked it off). */
    status: text("status").notNull().default("scheduled"),
    dueAt: tstz("due_at").notNull(),
    fireAt: tstz("fire_at").notNull(),
    seq: integer("seq").notNull().default(1),
    lastFiredAt: tstz("last_fired_at"),
    fireCount: integer("fire_count").notNull().default(0),
    deletedAt: tstz("deleted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("my_reminders_title_len", sql`char_length(${t.title}) between 1 and 300`),
    check("my_reminders_repeat", sql`${t.repeat} in ('none', 'daily', 'weekdays', 'weekly', 'monthly')`),
    check("my_reminders_status", sql`${t.status} in ('scheduled', 'fired', 'done')`),
    check("my_reminders_one_parent", sql`${t.todoId} IS NULL OR ${t.noteId} IS NULL`),
    index("my_reminders_owner_idx").on(t.ownerId, t.status, t.fireAt).where(sql`${t.deletedAt} IS NULL`),
    index("my_reminders_due_idx").on(t.fireAt).where(sql`${t.deletedAt} IS NULL AND ${t.status} = 'scheduled'`),
    index("my_reminders_todo_idx").on(t.todoId),
    index("my_reminders_note_idx").on(t.noteId),
  ],
);
