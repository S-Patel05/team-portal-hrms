"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import {
  addTemplateItemAction,
  archiveTemplateAction,
  moveTemplateItemAction,
  removeTemplateItemAction,
  saveTemplateAction,
} from "../actions";
import { CHECKLIST_ACTIONS, CHECKLIST_ACTION_LABELS, CHECKLIST_OWNERS, CHECKLIST_OWNER_LABELS, type ChecklistAction, type ChecklistOwner } from "../fields";
import { FormField, NativeSelect, useAction } from "./form-bits";

export interface TemplateView {
  id: string;
  kind: "onboarding" | "offboarding";
  name: string;
  description: string | null;
  isDefault: boolean;
  items: { id: string; title: string; description: string | null; owner: ChecklistOwner; dueOffsetDays: number; action: ChecklistAction }[];
}

function offsetLabel(days: number, kind: "onboarding" | "offboarding") {
  const anchor = kind === "onboarding" ? "start" : "last day";
  if (days === 0) return `on the ${anchor}`;
  return days < 0 ? `${-days} d before the ${anchor}` : `${days} d after the ${anchor}`;
}

function NewItemForm({ template }: { template: TemplateView }) {
  const { run, pending, errorFor } = useAction();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState<ChecklistOwner>("people_team");
  const [offset, setOffset] = useState("0");
  const [action, setAction] = useState<ChecklistAction>("none");
  const actions = CHECKLIST_ACTIONS.filter((a) => template.kind === "offboarding" || (a !== "deactivate_account" && a !== "revoke_alternate_emails" && a !== "asset_return"));
  if (!open)
    return (
      <div className="pt-2">
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Add a task
        </Button>
      </div>
    );
  return (
    <form
      className="grid grid-cols-1 gap-3 border-t border-line pt-3 md:grid-cols-[2fr_1fr_0.7fr_1.2fr_auto] md:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => addTemplateItemAction({ templateId: template.id, data: { title, owner, dueOffsetDays: Number(offset) || 0, action } }), { success: "Task added to the template" });
        if (ok) {
          setTitle("");
          setAction("none");
        }
      }}
    >
      <FormField label="Task" htmlFor={`ti-${template.id}`} error={errorFor("data.title")}>
        <Input id={`ti-${template.id}`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add to the client’s Slack" autoFocus />
      </FormField>
      <FormField label="Owner" htmlFor={`to-${template.id}`}>
        <NativeSelect id={`to-${template.id}`} value={owner} onChange={(e) => setOwner(e.target.value as ChecklistOwner)}>
          {CHECKLIST_OWNERS.map((o) => (
            <option key={o} value={o}>
              {CHECKLIST_OWNER_LABELS[o]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Due, days" htmlFor={`td-${template.id}`} description="−3 is 3 days before">
        <Input id={`td-${template.id}`} type="number" inputMode="numeric" value={offset} onChange={(e) => setOffset(e.target.value)} min={-60} max={120} />
      </FormField>
      <FormField label="System step" htmlFor={`ta-${template.id}`}>
        <NativeSelect id={`ta-${template.id}`} value={action} onChange={(e) => setAction(e.target.value as ChecklistAction)}>
          {actions.map((a) => (
            <option key={a} value={a}>
              {CHECKLIST_ACTION_LABELS[a]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <div className="flex gap-1">
        <Button type="submit" variant="outline" disabled={pending || title.trim().length < 3}>
          Add
        </Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A template as a slab: head with the Default tag, numbered ledger rows, quiet reorder/remove. */
export function TemplateCard({ template }: { template: TemplateView }) {
  const { run, pending } = useAction();
  return (
    <section className="slab p-5" aria-labelledby={`tpl-${template.id}`}>
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line pb-3">
        <h3 id={`tpl-${template.id}`} className="kw-sub kw-sub--dense min-w-0 flex-1 text-ink">
          {template.name}
          <span className="tabular text-cell font-normal text-ink-muted">
            {" "}
            · {template.items.length} {template.items.length === 1 ? "task" : "tasks"}
          </span>
        </h3>
        {template.isDefault ? (
          <Badge variant="default">Default</Badge>
        ) : (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => saveTemplateAction({ templateId: template.id, data: { kind: template.kind, name: template.name, description: template.description, isDefault: true } }), { success: "Default updated" })}>
            Make default
          </Button>
        )}
        <ConfirmDialog
          trigger={
            <Button className="text-bad fine:hover:bg-bad-soft" size="sm" variant="outline">
              Archive
            </Button>
          }
          title={`Archive “${template.name}”?`}
          description="Running checklists keep their tasks. New checklists can’t use this template."
          confirmLabel="Archive template"
          onConfirm={async () => Boolean(await run(() => archiveTemplateAction({ templateId: template.id }), { success: "Template archived" }))}
        />
        {template.description && <p className="w-full text-cell text-ink-muted">{template.description}</p>}
      </header>
      {template.items.length === 0 ? (
        <p className="py-4 text-body text-ink-muted">No tasks yet. Add the first one.</p>
      ) : (
        <ol className="ledger">
          {template.items.map((i, idx) => (
            <li key={i.id} className="flex min-h-13 items-center gap-3 py-1.5">
              <span className="tabular w-5 shrink-0 text-right text-cell text-ink-muted">{idx + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body text-ink">{i.title}</p>
                <p className="truncate text-cell text-ink-muted">
                  {CHECKLIST_OWNER_LABELS[i.owner]} · {offsetLabel(i.dueOffsetDays, template.kind)}
                  {i.action !== "none" && <span className="text-ink"> · {CHECKLIST_ACTION_LABELS[i.action]}</span>}
                </p>
              </div>
              <div className="flex shrink-0 items-center">
                <Button size="icon-sm" variant="ghost" aria-label={`Move “${i.title}” up`} disabled={pending || idx === 0} onClick={() => run(() => moveTemplateItemAction({ itemId: i.id, direction: "up" }))}>
                  <ArrowUp />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Move “${i.title}” down`} disabled={pending || idx === template.items.length - 1} onClick={() => run(() => moveTemplateItemAction({ itemId: i.id, direction: "down" }))}>
                  <ArrowDown />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Remove “${i.title}”`} disabled={pending} onClick={() => run(() => removeTemplateItemAction({ itemId: i.id }), { success: "Task removed" })}>
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <NewItemForm template={template} />
    </section>
  );
}

/** "New template" is the page's node; the form opens inline. */
export function NewTemplateForm() {
  const { run, pending, errorFor } = useAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"onboarding" | "offboarding">("onboarding");
  const [isDefault, setIsDefault] = useState(false);
  if (!open)
    return (
      <Button variant="node" onClick={() => setOpen(true)}>
        New template
      </Button>
    );
  return (
    <form
      className="slab kw-fade grid w-full max-w-[40rem] grid-cols-1 gap-3 p-5 sm:grid-cols-[1fr_12rem_auto_auto] sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => saveTemplateAction({ templateId: null, data: { kind, name, isDefault } }), { success: "Template created" });
        if (ok) {
          setName("");
          setOpen(false);
        }
      }}
    >
      <FormField label="Name" htmlFor="nt-name" error={errorFor("data.name")}>
        <Input id="nt-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contractor onboarding" autoFocus />
      </FormField>
      <FormField label="Kind" htmlFor="nt-kind">
        <NativeSelect id="nt-kind" value={kind} onChange={(e) => setKind(e.target.value as "onboarding" | "offboarding")}>
          <option value="onboarding">Onboarding</option>
          <option value="offboarding">Offboarding</option>
        </NativeSelect>
      </FormField>
      <label className="flex h-9 items-center gap-2.5 text-body text-ink">
        <Checkbox checked={isDefault} onCheckedChange={(c) => setIsDefault(c === true)} />
        Default
      </label>
      <div className="flex gap-1">
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button type="submit" variant="node" disabled={pending || name.trim().length < 3}>
          Create
        </Button>
      </div>
    </form>
  );
}
