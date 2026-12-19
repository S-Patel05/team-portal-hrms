import "server-only";
import type { MyReminderView, MyTodoView } from "@/contracts/ext";
import { capture, listReminders, listTodos, remindLater, setReminderDone, setTodoDone, todoCounts, type ReminderItem, type TodoItem } from "@/modules/myspace/service";
import { REPEAT_LABEL } from "@/modules/myspace/constants";
import { parseWhen } from "@/modules/myspace/parse";
import { describeDue, describeWhen } from "@/modules/myspace/time";
import type { Actor } from "@/platform/authz/actor";
import type { ExtHandlers } from "../types";

/**
 * My space through the Chrome extension (ME-01, ME-05). The service's `ownerOf` lets only the
 * connected person in, and only with the "myspace" scope; these handlers shape the person's own
 * items for the panel. Reminder text never goes into audit rows (see audit-mirrors.ts).
 */

function todoView(actor: Actor, t: TodoItem): MyTodoView {
  const due = t.dueDate && !t.completedAt ? describeDue(t.dueDate, t.dueTime, actor.timezone) : null;
  return {
    id: t.id,
    title: t.title,
    priority: t.priority,
    dueText: due?.text ?? null,
    late: due?.late ?? false,
    stepsText: t.checklist.length ? `${t.checklist.filter((c) => c.done).length} of ${t.checklist.length} steps` : null,
    reminderText: t.reminder?.when ?? null,
    done: Boolean(t.completedAt),
    href: `/me?tab=todos&todo=${t.id}`,
  };
}

function reminderView(r: ReminderItem): MyReminderView {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    whenText: r.when,
    repeatText: r.repeat === "none" ? null : REPEAT_LABEL[r.repeat],
    fireAt: r.fireAt,
    href: `/me?tab=reminders&r=${r.id}`,
  };
}

const HREF = { todo: "/me?tab=todos", note: "/me?tab=notes", reminder: "/me?tab=reminders" } as const;

export const myspaceHandlers: Pick<
  ExtHandlers,
  "myspaceGet" | "myspaceParse" | "myspaceCapture" | "myspaceTodoDone" | "myspaceTodoReopen" | "myspaceReminderLater" | "myspaceReminderDone"
> = {
  async myspaceGet({ actor }) {
    const [today, counts, reminders] = await Promise.all([listTodos(actor, "today", { limit: 20 }), todoCounts(actor), listReminders(actor)]);
    return {
      today: today.map((t) => todoView(actor, t)),
      counts: { today: counts.today, late: counts.late, upcoming: counts.upcoming, someday: counts.someday },
      reminders: reminders.upcoming.slice(0, 10).map(reminderView),
      wentOff: reminders.earlier.filter((r) => r.status === "fired").slice(0, 5).map(reminderView),
    };
  },

  async myspaceParse({ actor, body }) {
    // Parsing reads nothing from the database, but only a connection with the My space scope gets here.
    const p = parseWhen(body.text, new Date(), actor.timezone);
    if (!p) return { when: null, rest: body.text };
    return {
      when: {
        date: p.date,
        time: p.time,
        repeat: p.repeat,
        explicitTime: p.explicitTime,
        text: `${describeWhen(p.at, actor.timezone)}${p.repeat !== "none" ? ` · ${REPEAT_LABEL[p.repeat]}` : ""}`,
        matched: p.matched,
      },
      rest: p.rest,
    };
  },

  async myspaceCapture({ actor, body }) {
    const r = await capture(actor, { kind: body.kind, text: body.text, when: body.when ?? null, ignoreTime: body.ignoreTime, sourceUrl: body.url ?? null, selection: body.selection ?? null });
    const href = r.kind === "note" ? `${HREF.note}&note=${r.id}` : r.kind === "reminder" ? `${HREF.reminder}&r=${r.id}` : `${HREF.todo}&todo=${r.id}`;
    return { kind: r.kind, id: r.id, title: r.title, whenText: r.when, repeatText: r.repeat, href, message: r.message };
  },

  async myspaceTodoDone({ actor, params }) {
    const t = await setTodoDone(actor, params.id!, true);
    // A repeating to-do is done for this time and moves on to its next day.
    return { todo: todoView(actor, t), message: t.next ? `Done for now. Next: ${t.next}.` : "To-do done." };
  },

  async myspaceTodoReopen({ actor, params }) {
    const t = await setTodoDone(actor, params.id!, false);
    return { todo: todoView(actor, t), message: "To-do is not done." };
  },

  async myspaceReminderLater({ actor, params, body }) {
    const r = await remindLater(actor, params.id!, body.choice);
    return { reminder: reminderView(r), message: `Reminder moved to ${r.when.charAt(0).toLowerCase()}${r.when.slice(1)}.` };
  },

  async myspaceReminderDone({ actor, params }) {
    const r = await setReminderDone(actor, params.id!, true);
    return { reminder: reminderView(r), message: r.repeat === "none" ? "Reminder done." : "Reminder stopped." };
  },
};
