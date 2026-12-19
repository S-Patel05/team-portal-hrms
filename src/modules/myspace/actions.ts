"use server";

/**
 * My space server actions (defineAction: session → actor, zod, read-only guard). No permission is
 * involved: the service's `ownerOf` lets only the person themselves in, and no action writes an
 * audit row with content (ME-01).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";
import {
  captureSchema,
  completeTodoSchema,
  createNoteSchema,
  createReminderSchema,
  createTodoSchema,
  idSchema,
  laterSchema,
  moveTodoSchema,
  restoreSchema,
  updateNoteSchema,
  updateReminderSchema,
  updateTodoSchema,
} from "./validation";

function refresh() {
  revalidatePath("/me");
  revalidatePath("/dashboard");
}

export const createTodoAction = defineAction({
  name: "myspace.todo.create",
  input: createTodoSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.createTodo(actor, input);
    refresh();
    return r;
  },
});

export const updateTodoAction = defineAction({
  name: "myspace.todo.update",
  input: updateTodoSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.updateTodo(actor, input);
    refresh();
    return r;
  },
});

export const setTodoDoneAction = defineAction({
  name: "myspace.todo.done",
  input: completeTodoSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.setTodoDone(actor, input.id, input.done, { rollBackTo: input.rollBackTo ?? null });
    refresh();
    return r;
  },
});

export const moveTodoAction = defineAction({
  name: "myspace.todo.move",
  input: moveTodoSchema,
  handler: async ({ actor, input }) => {
    await svc.moveTodo(actor, input);
    refresh();
    return { id: input.id };
  },
});

export const deleteTodoAction = defineAction({
  name: "myspace.todo.delete",
  input: idSchema,
  handler: async ({ actor, input }) => {
    await svc.deleteTodo(actor, input.id);
    refresh();
    return { id: input.id };
  },
});

export const moveTodoToActionItemsAction = defineAction({
  name: "myspace.todo.to-action-item",
  input: idSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.moveTodoToActionItems(actor, input.id);
    refresh();
    revalidatePath("/tasks");
    return r;
  },
});

export const getNoteAction = defineAction({
  name: "myspace.note.get",
  input: idSchema,
  // Reads are refused for "view as" by the service itself (ownerOf), with the privacy message.
  allowReadOnly: true,
  handler: async ({ actor, input }) => svc.getNote(actor, input.id),
});

export const createNoteAction = defineAction({
  name: "myspace.note.create",
  input: createNoteSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.createNote(actor, input);
    refresh();
    return r;
  },
});

export const updateNoteAction = defineAction({
  name: "myspace.note.update",
  input: updateNoteSchema,
  // Autosave runs often: the list refreshes from the realtime ping, not from a revalidate here.
  handler: async ({ actor, input }) => svc.updateNote(actor, input),
});

export const setNoteHiddenAction = defineAction({
  name: "myspace.note.hide",
  input: z.object({ id: z.string().uuid(), hidden: z.boolean() }),
  handler: async ({ actor, input }) => {
    await svc.setNoteHidden(actor, input.id, input.hidden);
    refresh();
    return { id: input.id, hidden: input.hidden };
  },
});

export const deleteNoteAction = defineAction({
  name: "myspace.note.delete",
  input: idSchema,
  handler: async ({ actor, input }) => {
    await svc.deleteNote(actor, input.id);
    refresh();
    return { id: input.id };
  },
});

export const createReminderAction = defineAction({
  name: "myspace.reminder.create",
  input: createReminderSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.createReminder(actor, input);
    refresh();
    return r;
  },
});

export const updateReminderAction = defineAction({
  name: "myspace.reminder.update",
  input: updateReminderSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.updateReminder(actor, input);
    refresh();
    return r;
  },
});

export const remindLaterAction = defineAction({
  name: "myspace.reminder.later",
  input: laterSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.remindLater(actor, input.id, input.choice);
    refresh();
    return r;
  },
});

export const setReminderDoneAction = defineAction({
  name: "myspace.reminder.done",
  input: z.object({ id: z.string().uuid(), done: z.boolean() }),
  handler: async ({ actor, input }) => {
    const r = await svc.setReminderDone(actor, input.id, input.done);
    refresh();
    return r;
  },
});

export const deleteReminderAction = defineAction({
  name: "myspace.reminder.delete",
  input: idSchema,
  handler: async ({ actor, input }) => {
    await svc.deleteReminder(actor, input.id);
    refresh();
    return { id: input.id };
  },
});

export const restoreAction = defineAction({
  name: "myspace.restore",
  input: restoreSchema,
  handler: async ({ actor, input }) => {
    await svc.restore(actor, input.kind, input.id);
    refresh();
    return { id: input.id };
  },
});

export const captureAction = defineAction({
  name: "myspace.capture",
  input: captureSchema,
  handler: async ({ actor, input }) => {
    const r = await svc.capture(actor, input);
    refresh();
    return r;
  },
});
