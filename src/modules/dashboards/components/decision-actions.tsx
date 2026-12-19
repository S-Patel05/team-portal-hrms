"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { toastUndo } from "@/components/ui/sonner";
import { decideApprovalAction } from "@/modules/approvals-ui/actions";

const UNDO_MS = 8_000;

/**
 * Approve and Decline on a Home decision row (DIRECTION-V3 §8 moment 2, §11.4 Undo and safety).
 * Approve happens at once on screen: the row settles to "Approved", the Undo toast's line drains for
 * 8 s, and only then is the decision sent, so Undo never has to reverse anything and the requester's
 * email and notification go out after the window. Leaving Home inside the window sends it at once;
 * closing the tab asks first. Decline needs a reason, so it opens the request in the Inbox with the
 * decision pane. Approve is tonal on lists; Decline is outline (DIRECTION-V3 §9 Decision row).
 */
export function DecisionActions({ requestId, requesterName, what, readOnly }: { requestId: string; requesterName: string; what: string; readOnly: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "held" | "saving" | "done" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const toastId = useRef<string | number | null>(null);

  const send = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!held.current) return;
    held.current = false;
    setState("saving");
    start(async () => {
      const r = await decideApprovalAction({ requestId, decision: "approved" });
      if (!r.ok) {
        setState("failed");
        setError(r.error.message);
        return;
      }
      setState("done");
      router.refresh();
    });
  };

  // Leaving Home inside the Undo window sends the decision; closing the tab asks first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (held.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (held.current) {
        held.current = false;
        void decideApprovalAction({ requestId, decision: "approved" });
        if (toastId.current !== null) toast.dismiss(toastId.current);
      }
      if (timer.current) clearTimeout(timer.current);
    };
  }, [requestId]);

  const approve = () => {
    if (readOnly || state !== "idle") return;
    held.current = true;
    setState("held");
    setError(null);
    timer.current = setTimeout(send, UNDO_MS);
    toastId.current = toastUndo(`${what} approved`, {
      description: `${requesterName} hears your answer in a few seconds.`,
      onUndo: () => {
        held.current = false;
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        setState("idle");
      },
    });
  };

  if (state === "held" || state === "saving" || state === "done") {
    return (
      <p className="flex items-center gap-2 text-ui font-semibold text-ok" aria-live="polite">
        <CircleCheck aria-hidden className="size-5 shrink-0 text-ok-solid" />
        {state === "done" ? `Approved · ${requesterName} knows` : "Approved"}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {state === "failed" && (
        <p role="alert" className="flex items-center gap-1.5 text-ui font-normal text-bad">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          Couldn’t approve{error ? `. ${error}` : ""} Try again.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button variant="tonal" onClick={approve} aria-disabled={readOnly || undefined}>
          {state === "failed" ? "Try again" : "Approve"}
        </Button>
        <Button asChild variant="outline">
          <Link href={`/approvals?request=${requestId}`}>Decline…</Link>
        </Button>
      </div>
      {readOnly && <p className="text-meta text-ink-2">You’re viewing as someone else, so you can’t decide.</p>}
    </div>
  );
}
