import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Flag, ListChecks, Plus } from "lucide-react";
import type { MeResponse, TaskView } from "@kw/contract";
import { api } from "@/lib/api";
import { fieldError, messageOf } from "@/lib/errors";
import { addDays, formatDay, todayIn } from "@/lib/format";
import { portalUrl } from "@/lib/portal";
import { afterChange, K } from "../data";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Empty, ErrorLine, Group, Pill, SectionHead, Skeleton } from "../ui/display";
import { Field, Input, Select } from "../ui/field";
import { useToast } from "../ui/toast";

export const PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
] as const;
export type Priority = (typeof PRIORITIES)[number]["value"];

export type DueChoice = "today" | "tomorrow" | "none" | "pick";

export function dueDateFor(choice: DueChoice, today: string, picked: string): string | null {
  if (choice === "today") return today;
  if (choice === "tomorrow") return addDays(today, 1);
  if (choice === "pick") return picked || null;
  return null;
}

/** Overdue and due today first (the day's list), then everything else that is open. */
export function groupTasks(items: TaskView[], today: string): { now: TaskView[]; later: TaskView[] } {
  const now: TaskView[] = [];
  const later: TaskView[] = [];
  for (const t of items) (t.overdue || t.dueDate === today ? now : later).push(t);
  const byDue = (a: TaskView, b: TaskView) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999");
  return { now: now.sort(byDue), later: later.sort(byDue) };
}

/** Today's action items with create and complete (EXT-04). */
export function TasksSection({ me, origin }: { me: MeResponse; origin: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const headId = useId();
  const [adding, setAdding] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const today = todayIn(me.timezone);

  const q = useQuery({ queryKey: K.tasks, queryFn: () => api("tasksList", { query: { due: "any", status: "open", limit: 50 } }) });
  const groups = useMemo(() => groupTasks(q.data?.items ?? [], today), [q.data, today]);

  const mark = (id: string, on: boolean) =>
    setDone((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const reopen = useMutation({
    mutationFn: (t: TaskView) => api("taskReopen", { id: t.id }),
    onSuccess: (res, t) => {
      mark(t.id, false);
      afterChange(qc, K.tasks, K.eod);
      toast({ message: res.message });
    },
    onError: (err) => toast({ message: messageOf(err), tone: "error" }),
  });

  const complete = useMutation({
    mutationFn: (t: TaskView) => api("taskComplete", { id: t.id }),
    onMutate: (t) => mark(t.id, true),
    onSuccess: (res, t) => {
      toast({ message: `${res.message} “${shorten(t.title)}”`, action: { label: "Undo", onClick: () => reopen.mutate(t) } });
      // Let the tick be seen before the row leaves the open list.
      setTimeout(() => afterChange(qc, K.tasks, K.eod), 1200);
    },
    onError: (err, t) => {
      mark(t.id, false);
      toast({ message: messageOf(err), tone: "error" });
    },
  });

  const toggle = (t: TaskView) => {
    if (done.has(t.id)) reopen.mutate(t);
    else complete.mutate(t);
  };

  return (
    <section aria-labelledby={headId}>
      <SectionHead id={headId} title="Due today" count={q.data ? groups.now.length : null}>
        {!adding && (
          <Button variant="ghost" size="sm" className="text-signal-text" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Add
          </Button>
        )}
      </SectionHead>

      {adding && <AddTaskForm today={today} onClose={() => setAdding(false)} />}

      {q.isPending ? (
        <Group className="mt-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-start gap-3 border-b border-border px-3 py-3 last:border-0">
              <Skeleton className="size-5 rounded-xs" />
              <div className="flex-1">
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="mt-2 h-4 w-1/3" />
              </div>
            </div>
          ))}
        </Group>
      ) : q.isError ? (
        <ErrorLine className="mt-2" message={`Couldn’t load your tasks. ${messageOf(q.error)}`} onRetry={() => void q.refetch()} />
      ) : groups.now.length === 0 ? (
        <Group className="mt-2">
          <Empty
            icon={ListChecks}
            title="Nothing due today"
            body={groups.later.length ? "Your other open items are below." : "Items you add or are given appear here when they are due."}
          />
        </Group>
      ) : (
        <Group as="ul" className="mt-2" aria-labelledby={headId}>
          {groups.now.map((t) => (
            <TaskRow key={t.id} task={t} origin={origin} done={done.has(t.id)} onToggle={() => toggle(t)} />
          ))}
        </Group>
      )}

      {groups.later.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={showLater}
            onClick={() => setShowLater((v) => !v)}
            className="flex min-h-9 w-full items-center gap-2 rounded-sm px-1 text-left text-ui font-semibold text-foreground hover:bg-muted"
          >
            <ChevronDown aria-hidden className={cn("size-4 text-muted-foreground transition-transform duration-150", !showLater && "-rotate-90")} />
            Later and no due date
            <span className="rounded-full bg-muted px-2 py-px text-2xs font-semibold text-muted-foreground tabular">{groups.later.length}</span>
          </button>
          {showLater && (
            <Group as="ul" className="kw-enter mt-1.5">
              {groups.later.map((t) => (
                <TaskRow key={t.id} task={t} origin={origin} done={done.has(t.id)} onToggle={() => toggle(t)} />
              ))}
            </Group>
          )}
        </div>
      )}
    </section>
  );
}

function shorten(s: string, n = 40): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function TaskRow({ task, origin, done, onToggle }: { task: TaskView; origin: string; done: boolean; onToggle: () => void }) {
  const dueTone = task.overdue ? "danger" : task.dueText === "Due today" ? "warning" : "neutral";
  return (
    <li className="flex items-start gap-1 border-b border-border py-1 pr-3 pl-1 last:border-0">
      <TaskCheck checked={done} disabled={!task.canComplete && !done} title={task.title} onToggle={onToggle} />
      <div className="min-w-0 flex-1 py-1.5">
        <a
          href={portalUrl(origin, task.href)}
          target="_blank"
          rel="noreferrer"
          className={cn("line-clamp-2 text-body text-foreground hover:underline", done && "text-muted-foreground line-through")}
        >
          {task.title}
        </a>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {task.dueText && <Pill tone={dueTone}>{task.dueText}</Pill>}
          {(task.priority === "high" || task.priority === "urgent") && (
            <Pill tone={task.priority === "urgent" ? "danger" : "warning"} icon={Flag}>
              {task.priorityLabel}
            </Pill>
          )}
          {task.status === "in_progress" && <Pill tone="info">{task.statusLabel}</Pill>}
          {task.status === "blocked" && <Pill tone="danger">{task.statusLabel}</Pill>}
          {task.assignedBy && <span className="text-2xs text-muted-foreground">From {task.assignedBy}</span>}
        </div>
      </div>
    </li>
  );
}

/** A 20px box inside a 44px target; its name says what it does. */
function TaskCheck({ checked, disabled, title, onToggle }: { checked: boolean; disabled: boolean; title: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      aria-label={checked ? `Mark “${title}” not done` : `Mark “${title}” done`}
      title={disabled ? "Only the people working on this item can mark it done" : undefined}
      onClick={() => !disabled && onToggle()}
      className="group grid size-11 shrink-0 place-items-center rounded-sm"
    >
      <span
        className={cn(
          "grid size-5 place-items-center rounded-xs border-2 transition-[background-color,border-color] duration-150",
          checked ? "border-success bg-success text-card" : "border-input bg-card group-hover:border-foreground",
        )}
      >
        {checked && <Check aria-hidden strokeWidth={3} className="size-3.5" />}
      </span>
    </button>
  );
}

function AddTaskForm({ today, onClose }: { today: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<DueChoice>("today");
  const [picked, setPicked] = useState(addDays(today, 2));
  const [priority, setPriority] = useState<Priority>("medium");

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const create = useMutation({
    mutationFn: () => api("taskCreate", { body: { title: title.trim(), dueDate: dueDateFor(due, today, picked), priority } }),
    onSuccess: (res) => {
      toast({ message: res.message });
      afterChange(qc, K.tasks);
      setTitle("");
      titleRef.current?.focus();
    },
  });
  const titleError = fieldError(create.error, "title");

  return (
    <form
      className="kw-enter mt-2 grid gap-3 rounded-lg border border-border bg-card p-3 shadow-slab"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) create.mutate();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <Field label="New task" error={titleError}>
        {({ id, describedBy, invalid }) => (
          <Input ref={titleRef} id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} value={title} maxLength={200} placeholder="What needs doing?" onChange={(e) => setTitle(e.target.value)} />
        )}
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Due">
          {({ id }) => (
            <Select id={id} value={due} onChange={(e) => setDue(e.target.value as DueChoice)}>
              <option value="today">Today</option>
              <option value="tomorrow">Tomorrow</option>
              <option value="pick">Pick a date</option>
              <option value="none">No due date</option>
            </Select>
          )}
        </Field>
        <Field label="Priority">
          {({ id }) => (
            <Select id={id} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {due === "pick" && (
        <Field label="Date" hint={picked ? formatDay(picked) : undefined} error={fieldError(create.error, "dueDate")}>
          {({ id, describedBy }) => <Input id={id} type="date" aria-describedby={describedBy} value={picked} min={today} onChange={(e) => setPicked(e.target.value)} />}
        </Field>
      )}
      {create.error && !titleError && <ErrorLine message={messageOf(create.error)} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" className="flex-1" busy={create.isPending} disabled={!title.trim()}>
          Add item
        </Button>
        <Button variant="outline" onClick={onClose}>
          Done
        </Button>
      </div>
    </form>
  );
}
