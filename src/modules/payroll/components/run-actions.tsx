"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { Banknote } from "lucide-react";
import { toast } from "sonner";
import {
  closeRunAction,
  decideRunAction,
  deleteDraftRunAction,
  publishRunAction,
  regenerateRunAction,
  submitRunAction,
  withdrawRunAction,
} from "../actions";
import { FormRow, SubmitButton, useActionSubmit } from "./form-kit";
import { markJustPublished } from "./published-moment";

export interface RunActionsProps {
  runId: string;
  status: string;
  periodLabel: string;
  employees: number;
  permissions: { prepare: boolean; approve: boolean; disburse: boolean; publish: boolean; isPreparer: boolean; isContributor: boolean };
  slipsPending: number;
}

async function ok(p: Promise<{ ok: boolean; error?: { message: string } }>, msg: string) {
  const r = await p;
  if (!r.ok) {
    toast.error(r.error?.message ?? "Something went wrong. Try again.");
    return false;
  }
  toast.success(msg);
  return true;
}

/** A disabled control always says why, in a line under it (DIRECTION-V3 §10 Disabled). */
function Why({ children }: { children: React.ReactNode }) {
  return <p className="basis-full text-meta text-ink-2">{children}</p>;
}

/**
 * The next step for THIS person in the run's current state (DIRECTION-V3 §9): one filled button, named
 * for its result, with a confirm only where money or a lock is involved ("Publish 18 salary slips?").
 * Everything else is outline or ghost. Money in, transfers and the balance check own their buttons
 * inside their own part of the page.
 */
export function RunActions({ runId, status, periodLabel, employees, permissions: p, slipsPending }: RunActionsProps) {
  const router = useRouter();
  const [sendBack, setSendBack] = useState(false);
  const [comment, setComment] = useState("");
  const { run, pending, errors } = useActionSubmit();
  const month = periodLabel.split(" ")[0] ?? periodLabel;
  const done = (success: boolean) => {
    if (success) router.refresh();
    return success;
  };

  const nodeLabel =
    status === "draft" && p.prepare && employees > 0
      ? "Send for approval"
      : status === "in_review" && p.approve && !p.isPreparer && !p.isContributor
        ? "Approve payroll"
        : status === "reconciled" && p.publish
          ? "Publish salary slips"
          : status === "published" && p.publish && slipsPending === 0
            ? "Close the month"
            : null;
  useMobileNode(nodeLabel ? { label: nodeLabel, icon: Banknote, onSelect: () => document.querySelector<HTMLButtonElement>("[data-run-node]")?.click() } : null);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "draft" && p.prepare && (
        <>
          <ConfirmDialog
            trigger={
              <Button variant="default" size="lg" aria-disabled={employees === 0 || undefined} disabled={employees === 0} data-run-node>
                Send for approval
              </Button>
            }
            title={`Send ${periodLabel} payroll for approval?`}
            description="The lines are locked while it waits. Someone other than you must approve it. You can take it back until then."
            confirmLabel="Send for approval"
            cancelLabel="Keep editing"
            onConfirm={async () => done(await ok(submitRunAction({ runId }), `${month} payroll sent for approval`))}
          />
          <ConfirmDialog
            trigger={<Button variant="outline">Redraft from pay records</Button>}
            title="Redraft every line?"
            description="Every line is drafted again from current pay and approved leave. Changes you made by hand in this draft are lost."
            confirmLabel="Redraft every line"
            cancelLabel="Keep my changes"
            onConfirm={async () => done(await ok(regenerateRunAction({ runId }), "Lines redrafted from pay records"))}
          />
          <ConfirmDialog
            trigger={<Button variant="ghost">Delete draft</Button>}
            title={`Delete the ${periodLabel} draft?`}
            description="The draft and its lines are removed. Nothing has been approved or paid yet."
            confirmLabel="Delete draft"
            cancelLabel="Keep draft"
            destructive
            onConfirm={async () => {
              const r = await deleteDraftRunAction({ runId });
              if (!r.ok) {
                toast.error(r.error.message);
                return false;
              }
              toast.success("Draft deleted");
              router.push("/payroll");
            }}
          />
          {employees === 0 && <Why>Add at least one person before you send it.</Why>}
        </>
      )}

      {status === "in_review" && p.prepare && p.isPreparer && (
        <ConfirmDialog
          trigger={<Button variant="outline">Take back to draft</Button>}
          title="Take this back from approval?"
          description="The approval request is cancelled and the month goes back to draft so you can edit it."
          confirmLabel="Take back to draft"
          cancelLabel="Leave it with the approver"
          onConfirm={async () => done(await ok(withdrawRunAction({ runId }), "Back to draft"))}
        />
      )}

      {status === "in_review" && p.approve && !p.isPreparer && !p.isContributor && (
        <>
          <ConfirmDialog
            trigger={
              <Button variant="default" size="lg" data-run-node>
                Approve payroll
              </Button>
            }
            title={`Approve ${periodLabel} payroll?`}
            description={`Every amount for ${employees} ${employees === 1 ? "person" : "people"} is locked. Payroll can then record the money and pay everyone.`}
            confirmLabel={`Approve ${month} payroll`}
            cancelLabel="Not yet"
            onConfirm={async () => done(await ok(decideRunAction({ runId, decision: "approved" }), `${month} payroll approved`))}
          />
          <Button variant="outline" onClick={() => setSendBack(true)}>
            Send back
          </Button>
        </>
      )}
      {status === "in_review" && p.approve && (p.isPreparer || p.isContributor) && (
        <p className="text-ui text-ink-2">{p.isPreparer ? "You prepared this payroll" : "You changed this payroll"}, so someone else must approve it.</p>
      )}

      {status === "reconciled" && p.publish && (
        <ConfirmDialog
          trigger={
            <Button variant="default" size="lg" data-run-node>
              Publish salary slips
            </Button>
          }
          title={`Publish ${employees} salary ${employees === 1 ? "slip" : "slips"}?`}
          description="Everyone gets an email and sees their slip on Home. A sent slip can only be changed by issuing a corrected one."
          confirmLabel={`Publish ${employees} ${employees === 1 ? "slip" : "slips"}`}
          cancelLabel="Not yet"
          onConfirm={async () => {
            const r = await publishRunAction({ runId });
            if (!r.ok) {
              toast.error(r.error.message);
              return false;
            }
            markJustPublished(runId);
            router.refresh();
            return true;
          }}
        />
      )}

      {status === "published" && p.publish && (
        <>
          <ConfirmDialog
            trigger={
              <Button variant="default" size="lg" aria-disabled={slipsPending > 0 || undefined} disabled={slipsPending > 0} data-run-node>
                Close the month
              </Button>
            }
            title={`Close ${periodLabel}?`}
            description="The month is marked complete. Open transfer problems must be answered first. Slips can still be corrected later."
            confirmLabel="Close the month"
            cancelLabel="Not yet"
            onConfirm={async () => done(await ok(closeRunAction({ runId }), `${month} closed`))}
          />
          {slipsPending > 0 && <Why>Wait for {slipsPending} salary {slipsPending === 1 ? "slip" : "slips"} to finish their PDF.</Why>}
        </>
      )}

      <Dialog open={sendBack} onOpenChange={setSendBack}>
        <DialogContent>
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => decideRunAction({ runId, decision: "rejected", comment }), { success: "Sent back to the preparer", onSuccess: () => setSendBack(false) });
            }}
          >
            <DialogHeader>
              <DialogTitle>Send {periodLabel} back to the preparer</DialogTitle>
              <DialogDescription>Say what needs to change. They see your note on this page and in their Inbox.</DialogDescription>
            </DialogHeader>
            <FormRow label="What needs to change?" htmlFor="sendback-comment" error={errors.comment}>
              <Textarea id="sendback-comment" rows={4} value={comment} onChange={(e) => setComment(e.target.value)} />
            </FormRow>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setSendBack(false)}>
                Cancel
              </Button>
              <SubmitButton pending={pending} variant="outline">
                Send back
              </SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
