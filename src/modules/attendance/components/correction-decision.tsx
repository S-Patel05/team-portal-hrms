"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cancelCorrectionAction, decideCorrectionAction } from "../actions";

/**
 * The decision rail (ATT-05, DIRECTION.md §11.5): one comment field, Approve as the screen's
 * primary, Decline as the red outline. Declining needs a comment; the error sits under the field
 * with a slash glyph, `role="alert"`, and focus moves back to the field. The kernel records
 * delegation. While a decision is in flight the rail stays focusable and shows a saving line.
 */
export function CorrectionDecision({ correctionId, stepLabel }: { correctionId: string; stepLabel?: string }) {
  const id = useId();
  const router = useRouter();
  const field = useRef<HTMLTextAreaElement>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approved" | "rejected" | null>(null);
  const [pending, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const decide = (decision: "approved" | "rejected") => {
    if (pending) return;
    setError(null);
    if (decision === "rejected" && !comment.trim()) {
      setError("Add a comment so they know what to fix.");
      field.current?.focus();
      return;
    }
    start(async () => {
      setBusy(decision);
      const r = await decideCorrectionAction({ id: correctionId, decision, comment: comment.trim() || null });
      setBusy(null);
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      const line = decision === "approved" ? (r.data.status === "approved" ? "Approved · the fixed times now count" : "Approved · it moves to the next approver") : "Declined · the original record stays";
      setDone(line);
      toast.success(line);
      router.refresh();
    });
  };
  return (
    <div className="relative">
      {pending && <span className="kw-saving" aria-hidden />}
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-c`}>Comment</Label>
        <Textarea
          ref={field}
          id={`${id}-c`}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder="Optional when you approve. Needed when you decline."
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? `${id}-err` : `${id}-help`}
        />
        <p id={`${id}-help`} className="text-meta text-ink-2">
          {stepLabel ? `${stepLabel} · ` : ""}The requester sees your comment either way.
        </p>
        {error && (
          <p id={`${id}-err`} role="alert" className="flex items-center gap-2 text-cell text-bad">
            <span className="glyph" data-shape="slash" aria-hidden />
            {error}
          </p>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-meta text-ink-2" aria-live="polite">
          {done ?? ""}
        </span>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" onClick={() => decide("rejected")} aria-disabled={pending || undefined}>
            {busy === "rejected" && <Spinner data-icon="inline-start" />}
            Decline
          </Button>
          <Button variant="primary" onClick={() => decide("approved")} aria-disabled={pending || undefined}>
            {busy === "approved" && <Spinner data-icon="inline-start" />}
            Approve
          </Button>
        </div>
      </div>
    </div>
  );
}

export function WithdrawCorrection({ correctionId }: { correctionId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      aria-disabled={pending || undefined}
      onClick={() =>
        !pending &&
        start(async () => {
          const r = await cancelCorrectionAction({ id: correctionId });
          if (!r.ok) return void toast.error(r.error.message);
          toast.success("Fix withdrawn · the original record stays as it is");
          router.refresh();
        })
      }
    >
      {pending && <Spinner data-icon="inline-start" />}
      Withdraw request
    </Button>
  );
}
