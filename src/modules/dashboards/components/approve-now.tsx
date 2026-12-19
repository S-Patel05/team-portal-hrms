"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { decideApprovalAction } from "@/modules/approvals-ui/actions";

/**
 * The one decisive flow on the team dashboard (DIRECTION.md §13.4): Approve the first request
 * in place. Optimistic: the row settles to its new state word at once with the saving hairline
 * along its bottom; on failure it un-settles and shows the inline error with Retry. Rejecting
 * needs a reason, so it goes to the inbox. Desktop draws the node; on phones the bottom bar's
 * raised node is Clock in/out, so the button falls back to Ink there (one orange per screen).
 */
export function ApproveNow({ requestId, requesterName, href, readOnly }: { requestId: string; requesterName: string; href: string; readOnly: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "done" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  const approve = () => {
    if (state === "saving" || state === "done" || readOnly) return;
    setState("saving");
    setError(null);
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

  if (state === "done" || state === "saving") {
    return (
      <span className="relative flex items-center gap-2 text-cell text-ok" aria-live="polite">
        <CircleCheck aria-hidden className="size-4 shrink-0 text-ok" />
        {state === "saving" ? "Approving…" : `Approved · ${requesterName} sees it now`}
        {state === "saving" && <span className="kw-saving" aria-hidden />}
      </span>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {state === "failed" && (
        <span role="alert" className="flex items-center gap-1.5 text-cell text-bad">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          Couldn’t approve{error ? ` · ${error}` : ""}
        </span>
      )}
      <Button asChild variant="quiet" size="sm">
        <Link href={href}>Open</Link>
      </Button>
      <Button
        size="sm"
        variant="tonal"
        onClick={approve}
        aria-disabled={readOnly || undefined}
        title={readOnly ? "You’re viewing as another user, so decisions are disabled." : undefined}
      >
        {state === "failed" ? "Retry" : "Approve"}
      </Button>
    </span>
  );
}
