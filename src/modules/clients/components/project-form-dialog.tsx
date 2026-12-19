"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { createProjectAction, updateProjectAction } from "../actions";
import { PROJECT_STATUSES, PROJECT_STATUS_LABELS, PROJECT_TYPES, PROJECT_TYPE_LABELS } from "../labels";
import type { ProjectStatus, ProjectType } from "../schema";
import { FormAlert, FormField, selectClass, useActionRunner } from "./form-bits";

export interface PersonOption {
  id: string;
  name: string;
  designation: string;
}

const TYPE_HINTS: Record<ProjectType, string> = {
  new_build: "Nothing suitable exists; we design and build it.",
  update_existing: "Change or extend a system the client already runs.",
  integration: "Connect systems they keep so data stops being re-typed.",
};

/** Create (ENG-01) or edit a client project: type, deadline, owner, members. */
export function ProjectFormDialog({
  trigger,
  clients,
  people,
  defaultClientId,
  initial,
}: {
  trigger: ReactNode;
  clients: { id: string; name: string }[];
  people: PersonOption[];
  defaultClientId?: string;
  initial?: { id: string; name: string; type: ProjectType; status: ProjectStatus; deadline: string | null; ownerId: string; summary: string | null };
}) {
  const router = useRouter();
  const editing = Boolean(initial);
  const [open, setOpen] = useState(false);
  const blank = () => ({
    clientId: defaultClientId ?? clients[0]?.id ?? "",
    name: initial?.name ?? "",
    type: (initial?.type ?? "new_build") as ProjectType,
    status: (initial?.status ?? "intake") as ProjectStatus,
    deadline: initial?.deadline ?? "",
    ownerId: initial?.ownerId ?? "",
    summary: initial?.summary ?? "",
    memberIds: [] as string[],
  });
  const [v, setV] = useState(blank);
  const [filter, setFilter] = useState("");
  const { run, pending, fieldErrors, formError } = useActionRunner();
  const visiblePeople = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return people.filter((p) => p.id !== v.ownerId && (!q || p.name.toLowerCase().includes(q) || p.designation.toLowerCase().includes(q)));
  }, [people, filter, v.ownerId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editing && initial) {
      const res = await run(
        updateProjectAction,
        { id: initial.id, name: v.name, type: v.type, status: v.status, deadline: v.deadline || null, ownerId: v.ownerId, summary: v.summary },
        { success: "Project updated" },
      );
      if (res) {
        setOpen(false);
        router.refresh();
      }
      return;
    }
    const res = await run(
      createProjectAction,
      { clientId: v.clientId, name: v.name, type: v.type, deadline: v.deadline || null, ownerId: v.ownerId, summary: v.summary, memberIds: v.memberIds },
      { success: "Project created" },
    );
    if (res) {
      setOpen(false);
      setV(blank());
      router.push(`/projects/${res.id}`);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setV(blank());
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? "Project details" : "New client project"}</DialogTitle>
            <DialogDescription>
              {editing ? "Change the name, stage, deadline or owner." : "Set up the project so the team can add sources and use AI on them."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[62vh] gap-4 overflow-y-auto pr-1">
            {!editing && (
              <FormField label="Client" htmlFor="project-client" error={fieldErrors.clientId}>
                <select id="project-client" className={selectClass} value={v.clientId} onChange={(e) => setV((p) => ({ ...p, clientId: e.target.value }))} required>
                  {clients.length === 0 && <option value="">Add a client first</option>}
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </FormField>
            )}
            <FormField label="Project name" htmlFor="project-name" error={fieldErrors.name}>
              <Input id="project-name" value={v.name} onChange={(e) => setV((p) => ({ ...p, name: e.target.value }))} placeholder="Lead distribution and CRM assistant" required />
            </FormField>
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-[0.8125rem] font-medium">Type</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {PROJECT_TYPES.map((t) => (
                  <label
                    key={t}
                    className="flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-sm has-checked:border-foreground/40 has-checked:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <input type="radio" name="project-type" value={t} checked={v.type === t} onChange={() => setV((p) => ({ ...p, type: t }))} className="accent-foreground" />
                      {PROJECT_TYPE_LABELS[t]}
                    </span>
                    <span className="text-xs text-muted-foreground">{TYPE_HINTS[t]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Owner" htmlFor="project-owner" error={fieldErrors.ownerId} hint="Accountable for the project and its specs.">
                <select id="project-owner" className={selectClass} value={v.ownerId} onChange={(e) => setV((p) => ({ ...p, ownerId: e.target.value, memberIds: p.memberIds.filter((m) => m !== e.target.value) }))} required>
                  <option value="">Choose an owner</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Deadline" htmlFor="project-deadline" optional error={fieldErrors.deadline}>
                <Input id="project-deadline" type="date" value={v.deadline} onChange={(e) => setV((p) => ({ ...p, deadline: e.target.value }))} />
              </FormField>
            </div>
            {editing && (
              <FormField label="Stage" htmlFor="project-status">
                <select id="project-status" className={selectClass} value={v.status} onChange={(e) => setV((p) => ({ ...p, status: e.target.value as ProjectStatus }))}>
                  {PROJECT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {PROJECT_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </FormField>
            )}
            <FormField label="Internal summary" htmlFor="project-summary" optional hint="What the client wants fixed, in a sentence or two. AI sees this as trusted context.">
              <Textarea id="project-summary" rows={3} value={v.summary} onChange={(e) => setV((p) => ({ ...p, summary: e.target.value }))} />
            </FormField>
            {!editing && (
              <fieldset className="grid gap-2">
                <legend className="text-[0.8125rem] font-medium">Team members <span className="font-normal text-muted-foreground">(optional)</span></legend>
                <Input aria-label="Filter people" placeholder="Filter by name or role" value={filter} onChange={(e) => setFilter(e.target.value)} />
                <ul className="max-h-44 divide-y overflow-y-auto rounded-lg border">
                  {visiblePeople.map((p) => {
                    const checked = v.memberIds.includes(p.id);
                    return (
                      <li key={p.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/60">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(c) => setV((prev) => ({ ...prev, memberIds: c ? [...prev.memberIds, p.id] : prev.memberIds.filter((m) => m !== p.id) }))}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{p.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{p.designation}</span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                  {visiblePeople.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">No one matches that filter.</li>}
                </ul>
                {v.memberIds.length > 0 && <p className="text-xs text-muted-foreground">{v.memberIds.length} selected. They will be notified.</p>}
              </fieldset>
            )}
            <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !v.name.trim() || !v.ownerId || (!editing && !v.clientId)}>
              {pending && <Spinner data-icon="inline-start" />}
              {editing ? "Save changes" : "Create project"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
