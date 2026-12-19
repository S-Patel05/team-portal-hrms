"use client";

import { CircleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { ErrorState } from "@/components/shell/error-state";
import { cancelLeaveAction, decideLeaveAction, leaveAttachmentUrlAction } from "../actions";

/** Cancel a pending or future approved request (LEAVE-05): outline + confirm dialog; admins must give a reason. */
export function CancelLeaveButton({ requestId, approved, onBehalf, period }: { requestId: string; approved: boolean; onBehalf: boolean; period: string }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">{approved ? "Cancel leave" : "Withdraw request"}</Button>}
      title={approved ? `Cancel approved leave, ${period}?` : `Withdraw this request, ${period}?`}
      description={
        approved
          ? "The days go back to the balance and your approvers are told. This can’t be undone; request again if plans change back."
          : "The held days go back to the balance and the approval is withdrawn."
      }
      confirmLabel={approved ? "Cancel leave" : "Withdraw request"}
      destructive
      onConfirm={async () => {
        setError(null);
        if (onBehalf && reason.trim().length < 3) {
          setError("Give a reason; the employee will see it.");
          return false;
        }
        const res = await cancelLeaveAction({ requestId, reason: reason.trim() || null });
        if (!res.ok) {
          setError(res.error.message);
          return false;
        }
        toast.success(approved ? "Leave cancelled · the days are back in the balance" : "Request withdrawn");
        router.refresh();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`cancel-reason-${requestId}`} className="text-ui text-ink">
          Reason <span className="font-normal text-ink-muted">· {onBehalf ? "required, the employee sees it" : "optional"}</span>
        </Label>
        <Textarea id={`cancel-reason-${requestId}`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={onBehalf ? "Entered by mistake; they worked these days" : "Plans changed"} />
        {error && (
          <p role="alert" className="inline-flex items-center gap-1.5 text-cell text-bad">
            <CircleAlert aria-hidden className="size-4 shrink-0" />
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}

/**
 * The decision rail (DIRECTION.md §13.4): one decisive flow with explicit affordances, Approve
 * as the primary and Decline as a red outline, a reason that is required to decline (one tap on a chip), and the error
 * inline. The same kernel decision as the approvals inbox.
 */
export function DecisionPanel({ requestId, stepLabel }: { requestId: string; stepLabel: string }) {
  const router = useRouter();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [which, setWhich] = useState<"approved" | "rejected" | null>(null);
  const role = stepLabel.replace(" (escalated)", "");

  const decide = (decision: "approved" | "rejected") => {
    setError(null);
    if (decision === "rejected" && !comment.trim()) {
      setError("Say why you are declining. Pick a reason below or write one, so they know what would work instead.");
      document.getElementById(`decide-${requestId}`)?.focus();
      return;
    }
    setWhich(decision);
    start(async () => {
      const res = await decideLeaveAction({ requestId, decision, comment: comment.trim() || null });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      toast.success(decision === "approved" ? (res.data.status === "approved" ? "Leave approved · they’ve been told" : "Approved · sent to the next approver") : "Leave declined · they’ve been told");
      router.refresh();
    });
  };

  return (
    <div className="relative space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`decide-${requestId}`} className="text-ui text-ink">
          Comment <span className="font-normal text-ink-2">(needed if you decline)</span>
        </Label>
        <Textarea id={`decide-${requestId}`} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Approved. Please hand the release checklist to Diego before you go." aria-invalid={!!error || undefined} />
      </div>
      <div role="group" aria-label="Reasons to decline" className="flex flex-wrap gap-1.5">
        {["Dates clash with the release", "Not enough notice", "Please split the request"].map((reason) => (
          <button
            key={reason}
            type="button"
            onClick={() => setComment(reason)}
            aria-pressed={comment === reason}
            className="inline-flex min-h-8 items-center rounded-full border border-line bg-surface px-3 text-meta font-semibold text-ink-2 outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-focus aria-pressed:border-action aria-pressed:bg-action-tint aria-pressed:text-action-tint-ink fine:hover:border-line-strong fine:hover:text-ink coarse:min-h-11"
          >
            {reason}
          </button>
        ))}
      </div>
      {error && <ErrorState inline title="Not decided" description={error} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => decide("approved")} aria-disabled={pending || undefined}>
          {pending && which === "approved" && <Spinner />}
          Approve as {role}
        </Button>
        <Button variant="danger" onClick={() => decide("rejected")} aria-disabled={pending || undefined}>
          {pending && which === "rejected" && <Spinner />}
          Decline
        </Button>
      </div>
      {pending && <span className="kw-saving" aria-hidden />}
    </div>
  );
}

/** Mint a 60-second download link on click (never during render). */
export function AttachmentButton({ requestId }: { requestId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setBusy(true);
    setError(null);
    const res = await leaveAttachmentUrlAction({ requestId });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    window.location.assign(res.data.url);
  };
  return (
    <span className="inline-flex flex-col gap-1">
      <Button variant="outline" size="sm" aria-disabled={busy || undefined} onClick={() => !busy && open()}>
        {busy && <Spinner />}
        Open the document
      </Button>
      {error && <ErrorState inline title="Couldn’t open it" description={error} onRetry={open} />}
    </span>
  );
}
