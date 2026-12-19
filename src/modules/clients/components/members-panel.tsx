"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserMinus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { UserAvatar } from "@/components/shell/user-avatar";
import { addProjectMemberAction, removeProjectMemberAction } from "../actions";
import { FormAlert, FormField, selectClass, useActionRunner } from "./form-bits";
import type { PersonOption } from "./project-form-dialog";

export interface MemberView {
  employeeId: string;
  name: string;
  designation: string;
  photoFileId: string | null;
  role: "owner" | "member" | "reviewer";
}

const ROLE_LABEL = { owner: "Owner", member: "Member", reviewer: "Reviewer" } as const;

/** The project's people as ledger rows: avatar · work name · designation · role word · quiet remove. */
export function MembersPanel({ projectId, members, people, canManage, index }: { projectId: string; members: MemberView[]; people: PersonOption[]; canManage: boolean; index?: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState("");
  const [role, setRole] = useState<"member" | "reviewer">("member");
  const adder = useActionRunner();
  const remover = useActionRunner();
  const available = people.filter((p) => !members.some((m) => m.employeeId === p.id));

  return (
    <Section
      id="team"
      title="Team"
      count={members.length || undefined}
      index={index}
      actions={
        canManage ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="quiet">
                <UserPlus data-icon="inline-start" />
                Add
              </Button>
            </DialogTrigger>
            <DialogContent>
              <form
                className="grid gap-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await adder.run(addProjectMemberAction, { projectId, employeeId: pick, role }, { success: "Added to the project" });
                  if (ok) {
                    setOpen(false);
                    setPick("");
                    router.refresh();
                  }
                }}
              >
                <DialogHeader>
                  <DialogTitle>Add someone to this project</DialogTitle>
                  <DialogDescription>They are notified and can open the project straight away.</DialogDescription>
                </DialogHeader>
                <FormField label="Person" htmlFor="member-pick">
                  <select id="member-pick" className={selectClass} value={pick} onChange={(e) => setPick(e.target.value)} required>
                    <option value="">Choose a person</option>
                    {available.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.designation}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Role" htmlFor="member-role" hint="Reviewers are invited to review specs; members do the day-to-day work.">
                  <select id="member-role" className={selectClass} value={role} onChange={(e) => setRole(e.target.value as "member" | "reviewer")}>
                    <option value="member">Member</option>
                    <option value="reviewer">Reviewer</option>
                  </select>
                </FormField>
                <FormAlert message={adder.formError} />
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={adder.pending}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="node" disabled={adder.pending || !pick}>
                    {adder.pending && <Spinner data-icon="inline-start" />}
                    Add to project
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : undefined
      }
    >
      {members.length === 0 ? (
        <p className="text-body text-ink-2">No one on this project yet. People you add can bring in client files and use Ask AI.</p>
      ) : (
        <Ledger>
          {members.map((m) => (
            <LedgerRow
              key={m.employeeId}
              lines={2}
              label={
                <span className="flex items-center gap-3">
                  <UserAvatar name={m.name} src={m.photoFileId ? `/api/files/${m.photoFileId}/avatar` : null} size="sm" />
                  <span className="truncate">{m.name}</span>
                </span>
              }
              meta={<span className="pl-11">{m.designation}</span>}
              value={<span className="text-meta text-ink-2">{ROLE_LABEL[m.role]}</span>}
              action={
                canManage && m.role !== "owner" ? (
                  <ConfirmDialog
                    title={`Remove ${m.name} from this project?`}
                    description="They lose access to its sources and chat unless their role lets them see every project."
                    confirmLabel={`Remove ${m.name.split(" ")[0]}`}
                    destructive
                    onConfirm={async () => {
                      const ok = await remover.run(removeProjectMemberAction, { projectId, employeeId: m.employeeId }, { success: "Removed from the project" });
                      if (ok) router.refresh();
                      return Boolean(ok);
                    }}
                    trigger={
                      <Button size="icon-sm" variant="ghost" aria-label={`Remove ${m.name}`}>
                        <UserMinus />
                      </Button>
                    }
                  />
                ) : undefined
              }
            />
          ))}
        </Ledger>
      )}
    </Section>
  );
}
