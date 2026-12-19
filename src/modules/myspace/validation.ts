/** Client-safe zod schemas for My space forms, server actions and the extension handlers. */
import { z } from "zod";
import { LATER_CHOICES, LIMITS, NOTE_COLORS, REPEAT_RULES, TODO_PRIORITIES, TODO_VIEWS } from "./constants";

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Use a valid date");
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 09:30");
const uuid = z.string().uuid();
const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .url("Not a web address")
  .refine((u) => /^https?:\/\//i.test(u), "Only web pages (http or https)");

const title = z.string().trim().min(1, "Write what it is").max(LIMITS.title, `Keep it under ${LIMITS.title} characters`);

export const checklistItemSchema = z.object({
  id: z.string().min(1).max(40),
  text: z.string().trim().max(LIMITS.checklistText, `Keep each step under ${LIMITS.checklistText} characters`),
  done: z.boolean(),
});

export const createTodoSchema = z.object({
  title,
  notes: z.string().trim().max(LIMITS.todoNotes).nullish(),
  priority: z.enum(TODO_PRIORITIES).default("normal"),
  dueDate: isoDate.nullish(),
  dueTime: hhmm.nullish(),
  sourceUrl: httpUrl.nullish(),
});
export type CreateTodoInput = z.input<typeof createTodoSchema>;

export const updateTodoSchema = z.object({
  id: uuid,
  title: title.optional(),
  notes: z.string().trim().max(LIMITS.todoNotes).nullable().optional(),
  priority: z.enum(TODO_PRIORITIES).optional(),
  dueDate: isoDate.nullable().optional(),
  dueTime: hhmm.nullable().optional(),
  checklist: z.array(checklistItemSchema).max(LIMITS.checklistItems, `Up to ${LIMITS.checklistItems} steps`).optional(),
});
export type UpdateTodoInput = z.input<typeof updateTodoSchema>;

/** Tick off or reopen. `rollBackTo`: Undo of a repeating to-do that moved on to its next day. */
export const completeTodoSchema = z.object({ id: uuid, done: z.boolean(), rollBackTo: isoDate.nullish() });
/** Drag to reorder: put `id` between two neighbours (either may be absent at the ends). */
export const moveTodoSchema = z.object({ id: uuid, beforeId: uuid.nullish(), afterId: uuid.nullish() });
export const todoViewSchema = z.enum(TODO_VIEWS);

export const createNoteSchema = z.object({
  title: z.string().trim().max(LIMITS.noteTitle).default(""),
  /** Editor document (Tiptap JSON). Plain text is derived on the server. */
  body: z.record(z.string(), z.unknown()).optional(),
  /** Plain text when there is no editor (quick capture, extension). */
  text: z.string().max(20_000).nullish(),
  color: z.enum(NOTE_COLORS).default("none"),
  tags: z.array(z.string().trim().min(1).max(LIMITS.tag)).max(LIMITS.tags).default([]),
  pinned: z.boolean().default(false),
  sourceUrl: httpUrl.nullish(),
});
export type CreateNoteInput = z.input<typeof createNoteSchema>;

export const updateNoteSchema = z.object({
  id: uuid,
  /** The version the editor started from; a newer version on the server is a conflict. */
  version: z.number().int().positive().optional(),
  title: z.string().trim().max(LIMITS.noteTitle).optional(),
  body: z.record(z.string(), z.unknown()).optional(),
  color: z.enum(NOTE_COLORS).optional(),
  tags: z.array(z.string().trim().min(1).max(LIMITS.tag)).max(LIMITS.tags).optional(),
  pinned: z.boolean().optional(),
});
export type UpdateNoteInput = z.input<typeof updateNoteSchema>;

export const noteFilterSchema = z.object({
  q: z.string().trim().max(120).optional(),
  tag: z.string().trim().max(LIMITS.tag).optional(),
  hidden: z.boolean().default(false),
});

export const createReminderSchema = z.object({
  title: z.string().trim().min(1, "Write what to remind you about").max(LIMITS.reminderTitle),
  date: isoDate,
  time: hhmm,
  repeat: z.enum(REPEAT_RULES).default("none"),
  respectQuietHours: z.boolean().default(false),
  todoId: uuid.nullish(),
  noteId: uuid.nullish(),
});
export type CreateReminderInput = z.input<typeof createReminderSchema>;

export const updateReminderSchema = z.object({
  id: uuid,
  title: z.string().trim().min(1).max(LIMITS.reminderTitle).optional(),
  date: isoDate.optional(),
  time: hhmm.optional(),
  repeat: z.enum(REPEAT_RULES).optional(),
  respectQuietHours: z.boolean().optional(),
});
export type UpdateReminderInput = z.input<typeof updateReminderSchema>;

export const laterSchema = z.object({ id: uuid, choice: z.enum(LATER_CHOICES) });
export const idSchema = z.object({ id: uuid });
export const restoreSchema = z.object({ kind: z.enum(["todo", "note", "reminder"]), id: uuid });

/** Quick capture (command bar, extension): one line of text, read for a time. */
export const captureSchema = z.object({
  kind: z.enum(["todo", "note", "reminder"]),
  text: z.string().trim().min(1, "Write something first").max(2000),
  /** The confirmed time from the chip (reminders and to-dos); absent = read it from the text. */
  when: z.object({ date: isoDate, time: hhmm.nullish(), repeat: z.enum(REPEAT_RULES).default("none") }).nullish(),
  /** True = the person removed the chip: keep the words, no time. */
  ignoreTime: z.boolean().default(false),
  sourceUrl: httpUrl.nullish(),
  /** Text selected on the page (extension): the to-do's notes, or more of the note. */
  selection: z.string().trim().max(2000).nullish(),
});
export type CaptureInput = z.input<typeof captureSchema>;
