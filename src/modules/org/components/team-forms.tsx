"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { EmptyState } from "@/components/shell/empty-state";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cityOf } from "@/components/shell/city";
import {
  addTeamMemberAction,
  createTeamAction,
  createTeamTypeAction,
  deleteTeamTypeAction,
  removeTeamMemberAction,
  setPrimaryTeamAction,
  setTeamArchivedAction,
  setTeamLeadAction,
  updateTeamAction,
  updateTeamTypeAction,
} from "../actions";
import { FormError, FormField, NativeSelect, useAction } from "./form-bits";
import { LocalTime } from "./time-and-presence";

export interface TeamTypeOption {
  id: string;
  name: string;
  description: string | null;
  teamCount: number;
}

/** Create or edit a team (ORG-02). Inline, not a modal: the form is the task. */
export function TeamForm({
  types,
  team,
  onDone,
}: {
  types: TeamTypeOption[];
  team?: { id: string; name: string; teamTypeId: string; description: string | null };
  onDone?: () => void;
}) {
  const router = useRouter();
  const { run, pending, errorFor, formError, fieldErrors } = useAction();
  const [name, setName] = useState(team?.name ?? "");
  const [typeId, setTypeId] = useState(team?.teamTypeId ?? types[0]?.id ?? "");
  const [description, setDescription] = useState(team?.description ?? "");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = { name, teamTypeId: typeId, description };
    if (team) {
      const ok = await run(() => updateTeamAction({ teamId: team.id, data }), { success: "Team updated" });
      if (ok) onDone?.();
    } else {
      const res = await run(() => createTeamAction(data), { success: (r) => (r ? "Team created" : null), refresh: false });
      if (res) router.push(`/teams/${res.id}`);
    }
  };
  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
      <FormField label="Team name" htmlFor="team-name" error={errorFor("name")} required>
        <Input id="team-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Atlas Pod" aria-invalid={Boolean(errorFor("name"))} />
      </FormField>
      <FormField label="Team type" htmlFor="team-type" error={errorFor("teamTypeId")} required>
        <NativeSelect id="team-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="What the team does" htmlFor="team-desc" error={errorFor("description")} className="sm:col-span-2" description="One line people see in the directory.">
        <Textarea id="team-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
      </FormField>
      <div className="sm:col-span-2">
        <FormError message={Object.keys(fieldErrors).length ? null : formError} />
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-line pt-4 sm:col-span-2">
        {onDone && (
          <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant={team ? "outline" : "node"} disabled={pending || !typeId}>
          {pending && <Spinner data-icon="inline-start" />}
          {team ? "Save team" : "Create team"}
        </Button>
      </div>
    </form>
  );
}

/** "New team" is the page's node; it opens the inline form in a slab. */
export function NewTeamPanel({ types }: { types: TeamTypeOption[] }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button
        variant="node"
        onClick={() => setOpen(true)}
        disabled={types.length === 0}
        title={types.length === 0 ? "Add a team type first" : undefined}
      >
        <Plus data-icon="inline-start" />
        New team
      </Button>
    );
  return (
    <section className="slab kw-fade w-full max-w-[40rem] p-5" aria-labelledby="new-team-title">
      <h2 id="new-team-title" className="kw-sub mb-4 text-ink">
        New team
      </h2>
      <TeamForm types={types} onDone={() => setOpen(false)} />
    </section>
  );
}

/** Team types (ORG-02): add, rename, remove unused. Ledger rows with quiet actions. */
export function TeamTypesManager({ types, canManage }: { types: TeamTypeOption[]; canManage: boolean }) {
  const { run, pending, errorFor } = useAction();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  return (
    <div className="space-y-3">
      <ul className="ledger">
        {types.map((t) => (
          <li key={t.id} className="ledger-row">
            {editing === t.id ? (
              <form
                className="flex items-center gap-2 py-1 sm:col-span-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await run(() => updateTeamTypeAction({ id: t.id, data: { name: editName, description: t.description } }), { success: "Team type renamed" });
                  if (ok) setEditing(null);
                }}
              >
                <Input value={editName} onChange={(e) => setEditName(e.target.value)} aria-label={`New name for ${t.name}`} className="h-8" autoFocus />
                <Button size="sm" variant="outline" type="submit" disabled={pending}>
                  Save
                </Button>
                <Button size="sm" variant="outline" type="button" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                <span className="min-w-0 truncate text-body text-ink">
                  {t.name}
                  <span className="tabular text-cell text-ink-muted">
                    {" "}
                    · {t.teamCount} {t.teamCount === 1 ? "team" : "teams"}
                  </span>
                </span>
                {canManage && (
                  <span className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditing(t.id);
                        setEditName(t.name);
                      }}
                    >
                      Rename
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="outline" aria-label={`Delete team type ${t.name}`} disabled={t.teamCount > 0} title={t.teamCount > 0 ? "Teams still use this type" : undefined}>
                          Delete
                        </Button>
                      }
                      title={`Delete the “${t.name}” team type?`}
                      description="No team uses it. You can add it again later."
                      confirmLabel="Delete type"
                      destructive
                      onConfirm={async () => Boolean(await run(() => deleteTeamTypeAction({ id: t.id }), { success: "Team type deleted" }))}
                    />
                  </span>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <form
          className="flex items-start gap-2 border-t border-line pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => createTeamTypeAction({ name }), { success: "Team type added" });
            if (ok) setName("");
          }}
        >
          <div className="flex-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New type, e.g. Research" aria-label="New team type name" aria-invalid={Boolean(errorFor("name"))} />
            {errorFor("name") && (
              <p role="alert" className="mt-1.5 flex items-center gap-1.5 text-cell text-bad">
                <span className="glyph" data-shape="slash" aria-hidden />
                {errorFor("name")}
              </p>
            )}
          </div>
          <Button type="submit" variant="outline" disabled={pending || name.trim().length < 2}>
            Add type
          </Button>
        </form>
      )}
    </div>
  );
}

export interface MemberRow {
  membershipId: string;
  employeeId: string;
  name: string;
  designation: string;
  timezone: string;
  photoUrl: string | null;
  isLead: boolean;
  isPrimary: boolean;
}

/**
 * Members as an operate table (DIRECTION.md §11.4): Who · Role · Where · local time · Membership,
 * with the lead/primary controls as quiet actions; "Add member" is the node when permitted.
 */
export function TeamMembersManager({
  teamId,
  teamName,
  members,
  candidates,
  canManage,
  initialIso,
}: {
  teamId: string;
  teamName: string;
  members: MemberRow[];
  candidates: { id: string; name: string; designation: string }[];
  canManage: boolean;
  initialIso: string;
}) {
  const { run, pending } = useAction();
  const [pick, setPick] = useState("");
  const [asLead, setAsLead] = useState(false);
  const [asPrimary, setAsPrimary] = useState(false);
  const available = candidates.filter((c) => !members.some((m) => m.employeeId === c.id));
  const sorted = [...members].sort((a, b) => Number(b.isLead) - Number(a.isLead) || a.name.localeCompare(b.name));
  return (
    <div className="space-y-5">
      {members.length === 0 ? (
        <EmptyState compact piece="node" title="No one is on this team yet." description={canManage ? "Add the first member below; make someone the lead so approvals have a home." : "Members appear here once a manager adds them."} />
      ) : (
        <div className="overflow-x-auto lg:overflow-visible">
          <Table>
            <caption className="sr-only">Members of {teamName}</caption>
            <TableHeader>
              <TableRow className="fine:hover:bg-transparent">
                <TableHead>Who</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Where · local time</TableHead>
                <TableHead>Membership</TableHead>
                {canManage && (
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((m) => (
                <TableRow key={m.membershipId} className="fine:hover:bg-transparent">
                  <TableCell className="h-14 text-ui">
                    <span className="flex items-center gap-2.5">
                      <UserAvatar name={m.name} src={m.photoUrl} size="sm" />
                      <Link href={`/directory/${m.employeeId}`} className="truncate rounded-xs font-medium text-ink fine:hover:underline">
                        {m.name}
                      </Link>
                      {m.isLead && <Badge variant="default">Lead</Badge>}
                    </span>
                  </TableCell>
                  <TableCell className="h-14 text-ui">
                    <span className="block max-w-[16rem] truncate">{m.designation}</span>
                  </TableCell>
                  <TableCell className="h-14 text-ui">
                    <span className="tabular inline-flex items-center gap-1.5">
                      {cityOf(m.timezone)}
                      <span aria-hidden className="text-ink-muted">
                        ·
                      </span>
                      <LocalTime timeZone={m.timezone} initialIso={initialIso} showWorking={false} showZone={false} className="text-cell" />
                    </span>
                  </TableCell>
                  <TableCell className="h-14 text-meta text-ink-2">{m.isPrimary ? "Main team" : "Also in another team"}</TableCell>
                  {canManage && (
                    <TableCell className="h-14 text-ui">
                      <span className="flex items-center justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => run(() => setTeamLeadAction({ membershipId: m.membershipId, isLead: !m.isLead }), { success: m.isLead ? `${m.name} is no longer a lead` : `${m.name} now leads ${teamName}` })}
                        >
                          {m.isLead ? "Remove lead" : "Make lead"}
                        </Button>
                        {!m.isPrimary && (
                          <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => setPrimaryTeamAction({ membershipId: m.membershipId }), { success: `${teamName} is now ${m.name}’s main team` })}>
                            Make main team
                          </Button>
                        )}
                        <ConfirmDialog
                          trigger={
                            <Button size="sm" variant="ghost" className="text-bad-ink fine:hover:bg-bad-bg fine:hover:text-bad-ink" aria-label={`Remove ${m.name} from ${teamName}`}>
                              Remove
                            </Button>
                          }
                          title={`Remove ${m.name} from ${teamName}?`}
                          description={m.isPrimary ? "This is their main team. Another of their teams becomes their main team, and their approvals go to its lead." : "They keep their other teams."}
                          confirmLabel={`Remove ${m.name.split(" ")[0]}`}
                          destructive
                          onConfirm={async () => Boolean(await run(() => removeTeamMemberAction({ membershipId: m.membershipId }), { success: `${m.name} removed` }))}
                        />
                      </span>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {canManage && (
        <form
          className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!pick) return;
            const ok = await run(() => addTeamMemberAction({ teamId, employeeId: pick, isLead: asLead, isPrimary: asPrimary || undefined }), { success: "Member added" });
            if (ok) {
              setPick("");
              setAsLead(false);
              setAsPrimary(false);
            }
          }}
        >
          <FormField label="Add someone" htmlFor="add-member" className="flex-1">
            <NativeSelect id="add-member" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Choose a person</option>
              {available.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.designation}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <label className="flex h-9 items-center gap-2.5 text-body text-ink coarse:h-11">
            <Checkbox checked={asLead} onCheckedChange={(v) => setAsLead(v === true)} />
            Team lead
          </label>
          <label className="flex h-9 items-center gap-2.5 text-body text-ink coarse:h-11">
            <Checkbox checked={asPrimary} onCheckedChange={(v) => setAsPrimary(v === true)} />
            Their main team
          </label>
          <Button type="submit" variant="node" disabled={pending || !pick}>
            {pending && <Spinner data-icon="inline-start" />}
            Add member
          </Button>
        </form>
      )}
    </div>
  );
}

export function ArchiveTeamButton({ teamId, teamName, archived }: { teamId: string; teamName: string; archived: boolean }) {
  const router = useRouter();
  const { run } = useAction();
  if (archived)
    return (
      <Button variant="outline" onClick={() => run(() => setTeamArchivedAction({ teamId, archived: false }), { success: `${teamName} restored` })}>
        Restore team
      </Button>
    );
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">Archive team</Button>}
      title={`Archive ${teamName}?`}
      description="It disappears from the directory and team pickers. Memberships are kept so you can restore it."
      confirmLabel="Archive team"
      destructive
      onConfirm={async () => {
        const ok = await run(() => setTeamArchivedAction({ teamId, archived: true }), { success: `${teamName} archived`, refresh: false });
        if (ok) router.push("/teams");
        return Boolean(ok);
      }}
    />
  );
}

export function EditTeamToggle({ types, team }: { types: TeamTypeOption[]; team: { id: string; name: string; teamTypeId: string; description: string | null } }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <section className="slab kw-fade max-w-[40rem] p-5" aria-label="Edit team">
      <TeamForm types={types} team={team} onDone={() => setOpen(false)} />
    </section>
  ) : (
    <Button variant="outline" onClick={() => setOpen(true)}>
      Edit team
    </Button>
  );
}
