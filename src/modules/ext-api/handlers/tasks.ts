import "server-only";
import type { TaskView } from "@/contracts/ext";
import { countViews, createItem, getItem, listItems, setStatus, type ActionItemSummary } from "@/modules/tasks/service";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/modules/tasks/shared";
import type { Actor } from "@/platform/authz/actor";
import { todayIn } from "@/platform/time";
import { captureDescription, captureTitle, dueText } from "../format";
import type { ExtHandlers } from "../types";

/** An action item as the panel lists it (EXT-04). People appear by work name only. */
export function taskViewOf(actor: Actor, s: ActionItemSummary, today: string): TaskView {
  const done = s.status === "done";
  return {
    id: s.id,
    title: s.title,
    status: s.status,
    statusLabel: STATUS_LABELS[s.status],
    priority: s.priority,
    priorityLabel: PRIORITY_LABELS[s.priority],
    dueDate: s.dueDate,
    dueText: dueText(s.dueDate, today, done),
    overdue: s.overdue,
    isPersonal: s.isPersonal,
    assignedBy: s.creator.id !== actor.employeeId ? s.creator.name : null,
    team: s.team?.name ?? null,
    canComplete: s.canWork && !done,
    href: `/tasks/${s.id}`,
    updatedAt: s.updatedAt.toISOString(),
  };
}

async function oneTask(actor: Actor, id: string): Promise<TaskView> {
  const item = await getItem(actor, id);
  return taskViewOf(actor, item, todayIn(actor.timezone));
}

export const taskHandlers: Pick<ExtHandlers, "tasksList" | "taskCreate" | "taskCapture" | "taskComplete" | "taskReopen"> = {
  async tasksList({ actor, query }) {
    const today = todayIn(actor.timezone);
    const status = query.status === "done" ? (["done"] as const) : undefined;
    const [items, views, dueToday] = await Promise.all([
      listItems(actor, { view: "mine", due: query.due, status: status ? [...status] : undefined, limit: query.limit }),
      countViews(actor),
      listItems(actor, { view: "mine", due: "today", limit: 500 }),
    ]);
    return {
      items: items.map((s) => taskViewOf(actor, s, today)),
      counts: { open: views.mine.open, overdue: views.mine.overdue, dueToday: dueToday.length },
    };
  },

  async taskCreate({ actor, body }) {
    const { id } = await createItem(actor, { title: body.title, description: body.note ?? null, priority: body.priority, dueDate: body.dueDate ?? null, assignee: { type: "self" } });
    return { task: await oneTask(actor, id), message: "Task added." };
  },

  async taskCapture({ actor, body }) {
    const { id } = await createItem(actor, {
      title: captureTitle(body.title),
      description: captureDescription({ url: body.url, selection: body.selection, note: body.note }),
      priority: body.priority,
      dueDate: body.dueDate ?? null,
      assignee: { type: "self" },
    });
    return { task: await oneTask(actor, id), message: "Page saved as an action item." };
  },

  async taskComplete({ actor, params }) {
    await setStatus(actor, { id: params.id!, status: "done" });
    return { task: await oneTask(actor, params.id!), message: "Marked done." };
  },

  async taskReopen({ actor, params }) {
    await setStatus(actor, { id: params.id!, status: "todo" });
    return { task: await oneTask(actor, params.id!), message: "Moved back to To do." };
  },
};
