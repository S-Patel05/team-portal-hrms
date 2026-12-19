"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { TaskSquare } from "@/components/shell/glyphs";
import { cn } from "@/lib/utils";
import { formatDate } from "@/platform/time/format";
import { addChecklistItemAction, cancelChecklistAction, completeChecklistItemAction, reopenChecklistItemAction, startChecklistAction } from "../actions";
import { CHECKLIST_ACTION_LABELS, type ChecklistAction } from "../fields";
import { FormField, NativeSelect, useAction } from "./form-bits";

export interface ChecklistItemView {
  id: string;
  title: string;
  description: string | null;
  ownerId: string | null;
  ownerLabel: string;
  ownerName: string | null;
  dueDate: string | null;
  action: ChecklistAction;
  completedAt: Date | string | null;
  completedByName: string | null;
  note: string | null;
}

export interface ChecklistView {
  id: string;
  kind: "onboarding" | "offboarding";
  title: string;
  anchorDate: string;
  status: "open" | "completed" | "cancelled";
  items: ChecklistItemView[];
  done: number;
  total: number;
}

/** Leave-style meter (DIRECTION.md §5.13): a single 6px Ink bar on a Line track, the value typed beside it. */
export function ChecklistMeter({ done, total, className }: { done: number; total: number; className?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className={cn("flex items-center gap-3", className)}>
      <span className="h-1.5 w-28 overflow-hidden rounded-xs bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={`${done} of ${total} done`}>
        <span className="block h-full rounded-xs bg-ink" style={{ width: `${pct}%` }} />
      </span>
      <span className="tabular text-cell text-ink-muted">
        {done}/{total}
      </span>
    </span>
  );
}

function ItemRow({ item, viewerId, canManage, open, today }: { item: ChecklistItemView; viewerId: string; canManage: boolean; open: boolean; today: string }) {
  const { run, pending } = useAction();
  const done = Boolean(item.completedAt);
  const mine = item.ownerId === viewerId;
  const systemStep = item.action !== "none";
  const canTick = open && !done && (canManage || (mine && !systemStep));
  const canUntick = done && open && (canManage || mine) && !systemStep;
  const overdue = !done && item.dueDate && item.dueDate < today;
  const complete = () => run(() => completeChecklistItemAction({ itemId: item.id }), { success: systemStep ? `${item.title}: done` : null });
  const square = pending ? <Spinner className="size-3.5" /> : <TaskSquare state={done ? "done" : overdue ? "blocked" : "todo"} />;

  const toggle =
    systemStep && canTick ? (
      <ConfirmDialog
        trigger={
          <button type="button" className="grid size-9 shrink-0 place-items-center rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring coarse:size-11" aria-label={`Run: ${item.title}`}>
            {square}
          </button>
        }
        title={item.action === "deactivate_account" ? "Deactivate their portal access now?" : `${item.title}?`}
        description={
          item.action === "deactivate_account"
            ? "They are signed out on every device within a minute and can’t sign in again until someone reactivates them."
            : item.action === "revoke_alternate_emails"
              ? "Every personal Google account allowlisted for them stops working immediately."
              : "The asset is marked returned today."
        }
        confirmLabel={item.action === "deactivate_account" ? "Deactivate" : "Confirm"}
        destructive={item.action === "deactivate_account"}
        onConfirm={async () => Boolean(await complete())}
      />
    ) : (
      <button
        type="button"
        disabled={!canTick && !canUntick}
        onClick={() => (done ? run(() => reopenChecklistItemAction({ itemId: item.id })) : complete())}
        className="grid size-9 shrink-0 place-items-center rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed coarse:size-11"
        aria-label={done ? `Mark “${item.title}” not done` : `Mark “${item.title}” done`}
        aria-pressed={done}
      >
        {square}
      </button>
    );

  return (
    <li className="flex min-h-13 items-start gap-2 py-1.5">
      {toggle}
      <div className="min-w-0 flex-1 py-1.5">
        <p className={cn("text-body", done ? "text-ink-muted line-through decoration-line-strong" : "text-ink")}>{item.title}</p>
        {item.description && !done && <p className="mt-0.5 text-cell text-ink-muted">{item.description}</p>}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-cell text-ink-muted">
          <span>
            {item.ownerName ?? item.ownerLabel}
            {mine && " · you"}
          </span>
          {item.dueDate && (
            <span className={cn(overdue && "font-medium text-bad")}>
              · {overdue ? `overdue since ${formatDate(item.dueDate)}` : `due ${formatDate(item.dueDate)}`}
            </span>
          )}
          {systemStep && <span className="text-ink">· {CHECKLIST_ACTION_LABELS[item.action]}</span>}
          {done && item.completedByName && <span>· done by {item.completedByName}</span>}
        </p>
      </div>
    </li>
  );
}

function AddItemForm({ checklistId, people }: { checklistId: string; people: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState("");
  const { run, pending } = useAction();
  if (!open)
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Add a task
      </Button>
    );
  return (
    <form
      className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => addChecklistItemAction({ checklistId, title, ownerId: owner || null, dueDate: due || null }), { success: "Task added" });
        if (ok) {
          setTitle("");
          setOpen(false);
        }
      }}
    >
      <FormField label="Task" htmlFor={`t-${checklistId}`}>
        <Input id={`t-${checklistId}`} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </FormField>
      <FormField label="Owner" htmlFor={`o-${checklistId}`}>
        <NativeSelect id={`o-${checklistId}`} value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">Unassigned</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Due" htmlFor={`d-${checklistId}`}>
        <Input id={`d-${checklistId}`} type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </FormField>
      <div className="flex gap-1">
        <Button type="submit" size="sm" variant="outline" disabled={pending || title.trim().length < 3}>
          Add
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** One checklist as a slab: head (kind · anchor date · meter · state word), task squares on hairlines. */
export function ChecklistCard({ checklist, viewerId, canManage, people, today }: { checklist: ChecklistView; viewerId: string; canManage: boolean; people: { id: string; name: string }[]; today: string }) {
  const { run } = useAction();
  const open = checklist.status === "open";
  return (
    <section className="slab p-5" aria-labelledby={`cl-${checklist.id}`}>
      <header className="flex flex-wrap items-baseline gap-x-4 gap-y-2 border-b border-line pb-3">
        <div className="min-w-0 flex-1">
          <h3 id={`cl-${checklist.id}`} className="kw-sub text-ink">
            {checklist.kind === "onboarding" ? "Onboarding" : "Offboarding"}
          </h3>
          <p className="mt-0.5 text-cell text-ink-muted">
            {checklist.kind === "onboarding" ? "Start date" : "Last working day"} {formatDate(checklist.anchorDate)}
          </p>
        </div>
        <ChecklistMeter done={checklist.done} total={checklist.total} />
        <StatusBadge status={checklist.status === "open" ? "in_progress" : checklist.status} />
        {open && canManage && (
          <ConfirmDialog
            trigger={
              <Button className="text-bad fine:hover:bg-bad-soft" size="sm" variant="outline">
                Cancel checklist
              </Button>
            }
            title={`Cancel this ${checklist.kind} checklist?`}
            description={checklist.kind === "offboarding" ? "Use this when someone is staying after all. Completed steps (like a deactivation) are not undone." : "Open tasks stop showing up for their owners."}
            confirmLabel="Cancel checklist"
            destructive
            onConfirm={async () => Boolean(await run(() => cancelChecklistAction({ checklistId: checklist.id, reason: "" }), { success: "Checklist cancelled" }))}
          />
        )}
      </header>
      <ul className="ledger">
        {checklist.items.map((i) => (
          <ItemRow key={i.id} item={i} viewerId={viewerId} canManage={canManage} open={open} today={today} />
        ))}
      </ul>
      {open && canManage && <div className="pt-2">{<AddItemForm checklistId={checklist.id} people={people} />}</div>}
    </section>
  );
}

export function ChecklistsPanel({
  employeeId,
  employeeName,
  checklists,
  viewerId,
  canManage,
  people,
  templates,
  today,
  defaults,
  employeeActive,
}: {
  employeeId: string;
  employeeName: string;
  checklists: ChecklistView[];
  viewerId: string;
  canManage: boolean;
  people: { id: string; name: string }[];
  templates: { id: string; name: string; kind: "onboarding" | "offboarding" }[];
  today: string;
  defaults: { onboarding: string; offboarding: string };
  employeeActive: boolean;
}) {
  const { run, pending, errorFor } = useAction();
  const [starting, setStarting] = useState<null | "onboarding" | "offboarding">(null);
  const [date, setDate] = useState("");
  const [tpl, setTpl] = useState("");
  const openKinds = new Set(checklists.filter((c) => c.status === "open").map((c) => c.kind));
  const startable = (["onboarding", "offboarding"] as const).filter((k) => !openKinds.has(k) && (k === "onboarding" || employeeActive));

  return (
    <div className="space-y-5">
      {canManage && startable.length > 0 && !starting && (
        <div className="flex flex-wrap gap-2">
          {startable.map((k) => (
            <Button
              key={k}
              variant="outline"
              onClick={() => {
                setStarting(k);
                setDate(defaults[k]);
                setTpl(templates.find((t) => t.kind === k)?.id ?? "");
              }}
            >
              Start {k}
            </Button>
          ))}
        </div>
      )}
      {starting && (
        <form
          className="slab kw-fade grid grid-cols-1 gap-3 p-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => startChecklistAction({ employeeId, kind: starting, anchorDate: date, templateId: tpl || null }), {
              success: `${starting === "onboarding" ? "Onboarding" : "Offboarding"} started for ${employeeName}`,
            });
            if (ok) setStarting(null);
          }}
        >
          <FormField label={starting === "onboarding" ? "Start date" : "Last working day"} htmlFor="cl-date" error={errorFor("anchorDate")}>
            <Input id="cl-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </FormField>
          <FormField label="Template" htmlFor="cl-tpl">
            <NativeSelect id="cl-tpl" value={tpl} onChange={(e) => setTpl(e.target.value)}>
              {templates
                .filter((t) => t.kind === starting)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              {templates.filter((t) => t.kind === starting).length === 0 && <option value="">Basic checklist</option>}
            </NativeSelect>
          </FormField>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setStarting(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending || !date}>
              {pending && <Spinner data-icon="inline-start" />}
              Start
            </Button>
          </div>
          {starting === "offboarding" && (
            <p className="text-cell text-ink-muted sm:col-span-3">Unreturned equipment becomes return tasks, and the last step deactivates their access. Nothing is deactivated until someone completes that step.</p>
          )}
        </form>
      )}
      {checklists.length === 0 ? (
        <EmptyState
          compact
          piece="stem"
          title="No checklists yet."
          description={canManage ? "Start onboarding for a new joiner, or offboarding when someone leaves." : "Tasks assigned to you during onboarding show up here."}
        />
      ) : (
        checklists.map((c) => <ChecklistCard key={c.id} checklist={c} viewerId={viewerId} canManage={canManage} people={people} today={today} />)
      )}
    </div>
  );
}
