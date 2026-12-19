"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, FilePen, PencilLine, Play, Undo2 } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { decideChangeRequestAction, startChangeRequestAction, submitChangeRequestAction, withdrawChangeRequestAction } from "../actions";
import type { ChangeRequestDTO, SpecCapabilities } from "../model/dto";
import { ChangeRequestDialog } from "./cr-form";
import { FieldRow } from "./dialogs";
import { useAction } from "./use-action";

export function CrActions({
  cr,
  caps,
  projectId,
  boundToDraft,
  otherActiveKey,
  actor,
  isSubmitter,
}: {
  cr: ChangeRequestDTO;
  caps: SpecCapabilities;
  projectId: string;
  boundToDraft: boolean;
  otherActiveKey: string | null;
  actor: { name: string };
  isSubmitter: boolean;
}) {
  const { run, pending } = useAction();
  const base = `/projects/${projectId}/specs/${cr.documentId}`;
  const [reason, setReason] = useState("");
  const editable = cr.status === "proposed" || cr.status === "in_progress" || cr.status === "rejected";
  const working = (cr.status === "in_progress" || cr.status === "rejected") && boundToDraft;
  const canStart = cr.status === "proposed" && caps.canEdit;
  const canDecide = cr.status === "submitted" && caps.canApproveChange && !isSubmitter;
  // Phones (DIRECTION.md §10): the bar's raised node is this change request's primary action.
  useMobileNode(
    canStart
      ? { label: "Start work", icon: Play, when: ["engine"], disabled: pending || Boolean(otherActiveKey), onSelect: () => void run(startChangeRequestAction, { documentId: cr.documentId, crId: cr.id }, { success: `Draft open for ${cr.key}` }) }
      : working && caps.canEdit
        ? { label: "Edit the draft", icon: FilePen, when: ["engine"], href: `${base}/edit` }
        : canDecide
          ? { label: "Decide", icon: Check, when: ["engine"], onSelect: () => setDecideOpen(true) }
          : null,
  );
  const [decideOpen, setDecideOpen] = useState(false);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
      {cr.status === "proposed" && caps.canEdit && (
        <Button
          variant="node"
          className="hidden md:inline-flex"
          aria-disabled={pending || Boolean(otherActiveKey) || undefined}
          title={otherActiveKey ? `${otherActiveKey} is being worked on` : undefined}
          onClick={() => !pending && !otherActiveKey && run(startChangeRequestAction, { documentId: cr.documentId, crId: cr.id }, { success: `Draft open for ${cr.key}` })}
        >
          {pending && <Spinner />} Start work
        </Button>
      )}
      {working && caps.canEdit && (
        <>
          <Button variant="node" className="hidden md:inline-flex" asChild>
            <Link href={`${base}/edit`}>Edit the draft</Link>
          </Button>
          <ConfirmDialog
            trigger={
              <Button variant="outline">Send for approval</Button>
            }
            title={`Send ${cr.key} for approval?`}
            description="The draft is saved as a new version and locked until a manager decides. If they approve, it becomes the next agreed version."
            confirmLabel="Send for approval"
            onConfirm={async () => (await run(submitChangeRequestAction, { documentId: cr.documentId, crId: cr.id }, { success: (d) => `${cr.key} submitted as ${d.versionLabel}` })).ok}
          />
        </>
      )}
      {canDecide && <DecideDialog cr={cr} open={decideOpen} onOpenChange={setDecideOpen} />}
      {editable && (
        <ChangeRequestDialog
          documentId={cr.documentId}
          projectId={projectId}
          canViewPricing={caps.canViewPricing}
          actorName={actor.name}
          existing={cr}
          trigger={
            <Button variant="outline">
              <PencilLine aria-hidden /> Edit details
            </Button>
          }
        />
      )}
      {(editable || cr.status === "submitted") && (
        <ConfirmDialog
          trigger={
            <Button variant="danger">
              <Undo2 aria-hidden /> Withdraw
            </Button>
          }
          title={`Withdraw ${cr.key}?`}
          description={working ? "The draft goes back to the agreed version. Edits made under this change request are kept as a saved version." : "The change request is closed. It stays in the History."}
          confirmLabel="Withdraw request"
          destructive
          onConfirm={async () => (await run(withdrawChangeRequestAction, { documentId: cr.documentId, crId: cr.id, reason }, { success: `${cr.key} withdrawn` })).ok}
        >
          <FieldRow label="Reason (optional)" htmlFor="withdraw-reason">
            <Textarea id="withdraw-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FieldRow>
        </ConfirmDialog>
      )}
    </div>
  );
}

function DecideDialog({ cr, open, onOpenChange: setOpen }: { cr: ChangeRequestDTO; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [comment, setComment] = useState("");
  const { run, pending } = useAction();
  const decide = async (decision: "approved" | "rejected") => {
    const r = await run(
      decideChangeRequestAction,
      { documentId: cr.documentId, crId: cr.id, decision, comment },
      { success: decision === "approved" ? `${cr.key} approved` : `${cr.key} sent back` },
    );
    if (r.ok) setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="node" className="hidden md:inline-flex">
          Decide
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Decide {cr.key}</DialogTitle>
          <DialogDescription>Approving baselines {cr.targetVersionLabel ?? "the submitted version"} exactly as submitted. Sending it back reopens the draft for edits.</DialogDescription>
        </DialogHeader>
        <FieldRow label="Comment (required when sending back)" htmlFor="cr-decide-comment">
          <Textarea id="cr-decide-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
        </FieldRow>
        <DialogFooter>
          <Button variant="outline" aria-disabled={pending || !comment.trim() || undefined} onClick={() => !pending && comment.trim() && decide("rejected")}>
            Send back
          </Button>
          <Button variant="node" aria-disabled={pending || undefined} onClick={() => !pending && decide("approved")}>
            {pending && <Spinner />} Approve the change
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
