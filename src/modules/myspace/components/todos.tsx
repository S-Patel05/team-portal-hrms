"use client";

import { useEffect, useOptimistic, useRef, useState, useTransition, type DragEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  AlarmClock,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  CircleAlert,
  Flag,
  GripVertical,
  Link2,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SegmentedControl } from "@/components/shell/segmented-control";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { EmptyState } from "@/components/shell/empty-state";
import { TaskSquare } from "@/components/shell/glyphs";
import { cn } from "@/lib/utils";
import { LIST_SHORTCUT_EVENT, useShortcutsOptional, type ListShortcutDetail } from "@/platform/shortcuts/context";
import { TODO_VIEW_LABEL, TODO_VS_ACTION_ITEMS, type TodoView } from "../constants";
import { deleteTodoAction, moveTodoAction, moveTodoToActionItemsAction, restoreAction, setTodoDoneAction } from "../actions";
import { describeDue } from "../time";
import type { TodoItem } from "../service";
import { PrivateLine, undoToast } from "./shared";
import { TodoQuickAdd } from "./quick-add";
import { TodoSheet } from "./todo-sheet";

const host = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const VIEWS: TodoView[] = ["today", "upcoming", "someday", "done"];

/**
 * To-dos (ME-02): quick add, the four views, a ruled list with the drawn check square, drag (or
 * Move up / Move down) to reorder in Today and Someday, done with Undo, and the edit sheet.
 */
export function TodosPanel({
  todos,
  counts,
  view,
  timeZone,
  canMoveToActionItems,
  focus,
}: {
  todos: TodoItem[];
  /** The to-do named by ?todo=<id> (from Home, a reminder or the extension), opened in the sheet. */
  focus?: TodoItem | null;
  counts: Record<TodoView, number> & { late: number };
  view: TodoView;
  timeZone: string;
  canMoveToActionItems: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [picked, setEditing] = useState<TodoItem | null>(null);
  const [moving, setMoving] = useState<TodoItem | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [optimistic, apply] = useOptimistic(todos, (state, patch: { id: string; done?: boolean; remove?: boolean; order?: string[] }) => {
    if (patch.order) return patch.order.map((id) => state.find((t) => t.id === id)!).filter(Boolean);
    if (patch.remove) return state.filter((t) => t.id !== patch.id);
    return state.map((t) => (t.id === patch.id ? { ...t, completedAt: patch.done ? new Date().toISOString() : null } : t));
  });
  const listRef = useRef<HTMLUListElement>(null);
  const shortcuts = useShortcutsOptional();
  const reorderable = view === "today" || view === "someday";

  // ?todo=<id> (from the Home card, a reminder or the extension) opens that to-do's sheet.
  const wanted = params.get("todo");
  const editing = picked ?? (wanted && focus?.id === wanted ? focus : null);

  const setView = (v: TodoView) => {
    const next = new URLSearchParams(params.toString());
    next.set("tab", "todos");
    next.set("view", v);
    next.delete("todo");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const toggle = (t: TodoItem) => {
    const done = !t.completedAt;
    start(async () => {
      apply({ id: t.id, done });
      const r = await setTodoDoneAction({ id: t.id, done });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      if (done && r.data.next) {
        // A repeating to-do is done for this time and comes back for the next one.
        const previousDue = r.data.previousDue;
        undoToast(`Done for now. Next: ${r.data.next}`, () => setTodoDoneAction({ id: t.id, done: false, rollBackTo: previousDue }), () => router.refresh());
      } else if (done) undoToast("To-do done", () => setTodoDoneAction({ id: t.id, done: false }), () => router.refresh());
      router.refresh();
    });
  };

  const remove = (t: TodoItem) => {
    start(async () => {
      apply({ id: t.id, remove: true });
      const r = await deleteTodoAction({ id: t.id });
      if (!r.ok) return void toast.error(r.error.message);
      undoToast("To-do deleted", () => restoreAction({ kind: "todo", id: t.id }), () => router.refresh());
      router.refresh();
    });
  };

  /** Runs from the confirm dialog only: sharing a private to-do is always a deliberate choice. */
  const toActionItems = async (t: TodoItem): Promise<boolean> => {
    const r = await moveTodoToActionItemsAction({ id: t.id });
    if (!r.ok) {
      toast.error(r.error.message);
      return false;
    }
    toast.success("Moved to Action items", {
      description: "Your team can see it now. It left My space.",
      action: { label: "Open", onClick: () => router.push(`/tasks/${r.data.actionItemId}`) },
    });
    router.refresh();
    return true;
  };

  /** Move `id` to index `to` and save the one row that moved. */
  const moveTo = (id: string, to: number) => {
    const ids = optimistic.map((t) => t.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    start(async () => {
      apply({ id, order: ids });
      const r = await moveTodoAction({ id, beforeId: ids[to - 1] ?? null, afterId: ids[to + 1] ?? null });
      if (!r.ok) toast.error(r.error.message);
      router.refresh();
    });
  };

  // J / K / Enter / X in the list (the registry's list actions, so keys can be changed).
  const run = (action: string, target: EventTarget | null): boolean => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    const i = rows.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
    if (action === "list.next") return void rows[Math.min(rows.length - 1, i + 1)]?.focus(), true;
    if (action === "list.previous") return void rows[Math.max(0, i - 1)]?.focus(), true;
    const t = i >= 0 ? optimistic.find((x) => x.id === rows[i]!.dataset.row) : undefined;
    if (!t) return false;
    if (action === "list.open" && target === rows[i]) return setEditing(t), true;
    if (action === "list.toggle-done") return toggle(t), true;
    return false;
  };
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    const el = listRef.current;
    if (!el || !shortcuts) return;
    const on = (e: Event) => {
      const { id, target } = (e as CustomEvent<ListShortcutDetail>).detail;
      if (latest.current(id, target)) e.preventDefault();
    };
    el.addEventListener(LIST_SHORTCUT_EVENT, on);
    return () => el.removeEventListener(LIST_SHORTCUT_EVENT, on);
  }, [shortcuts, optimistic.length]);

  const onDrop = (e: DragEvent, targetId: string) => {
    e.preventDefault();
    if (dragId && dragId !== targetId) moveTo(dragId, optimistic.findIndex((t) => t.id === targetId));
    setDragId(null);
    setOverId(null);
  };

  const empty: Record<TodoView, { title: string; description: string }> = {
    today: { title: "Nothing for today.", description: "To-dos due today or earlier show here. Add one above, or give a someday to-do a date." },
    upcoming: { title: "Nothing coming up.", description: "To-dos with a date after today show here, soonest first." },
    someday: { title: "No someday to-dos.", description: "To-dos without a date wait here until you give them one." },
    done: { title: "Nothing done yet.", description: "Ticked-off to-dos stay here so you can find them again." },
  };

  return (
    <div className="flex flex-col gap-5">
      <PrivateLine>{TODO_VS_ACTION_ITEMS}</PrivateLine>
      <TodoQuickAdd timeZone={timeZone} />

      <SegmentedControl
        label="Which to-dos"
        value={view}
        onChange={setView}
        options={VIEWS.map((v) => ({ value: v, label: v === "done" ? TODO_VIEW_LABEL[v] : `${TODO_VIEW_LABEL[v]} ${counts[v]}` }))}
        // Phones: each segment as wide as its words (equal widths ran the labels together).
        className="w-full max-w-[34rem] gap-1 [&>button]:min-w-0 [&>button]:flex-auto [&>button]:px-2 sm:[&>button]:flex-1 sm:[&>button]:px-3.5"
      />

      {optimistic.length === 0 ? (
        <EmptyState compact icon={ListChecks} hue="teal" title={empty[view].title} description={empty[view].description} />
      ) : (
        <ul
          ref={listRef}
          data-shortcut-scope="list"
          aria-label={`${TODO_VIEW_LABEL[view]} to-dos`}
          aria-busy={pending || undefined}
          className="divide-y divide-line overflow-hidden rounded-[var(--r-card)] border border-line bg-surface shadow-1"
        >
          {optimistic.map((t, index) => {
            const due = t.dueDate && !t.completedAt ? describeDue(t.dueDate, t.dueTime, timeZone) : null;
            const steps = t.checklist.length ? `${t.checklist.filter((c) => c.done).length} of ${t.checklist.length} steps` : null;
            const done = Boolean(t.completedAt);
            return (
              <li
                key={t.id}
                data-row={t.id}
                tabIndex={0}
                draggable={reorderable}
                onDragStart={(e) => {
                  setDragId(t.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  setOverId(t.id);
                }}
                onDragLeave={() => setOverId((o) => (o === t.id ? null : o))}
                onDrop={(e) => onDrop(e, t.id)}
                onDragEnd={() => {
                  setDragId(null);
                  setOverId(null);
                }}
                className={cn(
                  "group relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 px-3 py-3 outline-none focus-visible:bg-wash focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset md:px-4",
                  dragId === t.id && "opacity-50",
                  overId === t.id && dragId !== t.id && "bg-action-tint",
                )}
              >
                <button
                  type="button"
                  onClick={() => toggle(t)}
                  className="kw-press -my-1 grid size-9 place-items-center rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-focus coarse:size-11"
                  aria-label={`Mark “${t.title}” done`}
                  aria-pressed={done}
                >
                  <TaskSquare state={done ? "done" : "todo"} />
                </button>
                <button type="button" onClick={() => setEditing(t)} tabIndex={-1} className="min-w-0 text-left outline-none">
                  <span className={cn("block text-body text-ink", t.priority === "high" && !done && "font-semibold", done && "text-ink-2 line-through decoration-line-strong")}>{t.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-cell text-ink-2">
                    {t.priority === "high" && !done && (
                      <span className="inline-flex items-center gap-1 font-medium text-warn">
                        <Flag aria-hidden className="size-3.5" />
                        High
                      </span>
                    )}
                    {due && (
                      <span className={cn("inline-flex items-center gap-1 tabular-nums", due.late && "font-medium text-bad-ink")}>
                        {due.late && <CircleAlert aria-hidden className="size-3.5" />}
                        {due.text}
                      </span>
                    )}
                    {steps && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <ListChecks aria-hidden className="size-3.5" />
                        {steps}
                      </span>
                    )}
                    {t.reminder && !done && (
                      <span className="inline-flex items-center gap-1">
                        <AlarmClock aria-hidden className="size-3.5 text-a-teal" />
                        <span className="sr-only">Reminder</span>
                        {t.reminder.when}
                      </span>
                    )}
                    {t.sourceUrl && (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <Link2 aria-hidden className="size-3.5" />
                        <span className="truncate">{host(t.sourceUrl)}</span>
                      </span>
                    )}
                    {done && t.completedAt && <span>Done</span>}
                  </span>
                </button>
                <div className="flex items-center gap-0.5">
                  {reorderable && optimistic.length > 1 && (
                    <span aria-hidden className="hidden cursor-grab place-items-center text-ink-3 active:cursor-grabbing fine:grid fine:size-8 fine:opacity-0 fine:group-hover:opacity-100 fine:group-focus-within:opacity-100">
                      <GripVertical className="size-4" />
                    </span>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="coarse:size-11" aria-label={`More for “${t.title}”`}>
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-56">
                      <DropdownMenuItem onSelect={() => setEditing(t)}>
                        <Pencil aria-hidden /> Edit, add steps or a reminder
                      </DropdownMenuItem>
                      {reorderable && index > 0 && (
                        <DropdownMenuItem onSelect={() => moveTo(t.id, index - 1)}>
                          <ArrowUp aria-hidden /> Move up
                        </DropdownMenuItem>
                      )}
                      {reorderable && index < optimistic.length - 1 && (
                        <DropdownMenuItem onSelect={() => moveTo(t.id, index + 1)}>
                          <ArrowDown aria-hidden /> Move down
                        </DropdownMenuItem>
                      )}
                      {canMoveToActionItems && !done && (
                        <DropdownMenuItem onSelect={() => setMoving(t)}>
                          <ArrowRightLeft aria-hidden /> Move to Action items
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => remove(t)}>
                        <Trash2 aria-hidden /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {reorderable && optimistic.length > 1 && <p className="hidden text-cell text-ink-2 fine:block">Drag a to-do to change the order, or use Move up and Move down in its ••• menu.</p>}

      <TodoSheet
        todo={editing}
        timeZone={timeZone}
        canMoveToActionItems={canMoveToActionItems}
        onClose={() => {
          setEditing(null);
          if (params.get("todo")) {
            const next = new URLSearchParams(params.toString());
            next.delete("todo");
            router.replace(`${pathname}?${next.toString()}`, { scroll: false });
          }
        }}
        onMoveToActionItems={(t) => {
          setEditing(null);
          setMoving(t);
        }}
        onDelete={(t) => {
          setEditing(null);
          remove(t);
        }}
      />

      <ConfirmDialog
        open={moving !== null}
        onOpenChange={(open) => {
          if (!open) setMoving(null);
        }}
        title={moving ? `Move “${moving.title}” to Action items?` : "Move to Action items?"}
        description="Your team will see the title, notes, steps and link. It leaves My space, and this can’t be undone from here."
        confirmLabel="Move to Action items"
        onConfirm={() => (moving ? toActionItems(moving) : false)}
      />
    </div>
  );
}
