"use client";

import { useMemo, useState } from "react";
import { UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { assignReviewersAction, cancelReviewAction } from "../actions";
import type { ProposalReviewDTO } from "../dto";
import { useAction } from "./use-action";

function reviewBadge(r: ProposalReviewDTO) {
  if (r.status === "cancelled") return <StatusBadge tone="muted">Cancelled</StatusBadge>;
  if (r.status === "assigned") return <StatusBadge tone={r.overdue ? "danger" : "warning"}>{r.overdue ? "Overdue" : "Waiting"}</StatusBadge>;
  return r.verdict === "approved" ? <StatusBadge tone="success">Feasible</StatusBadge> : <StatusBadge tone="danger">Changes requested</StatusBadge>;
}

export function ReviewsPanel({
  proposalId,
  reviews,
  tierNames,
  timeZone,
  canManage,
  candidates,
  now,
  docKind = "proposal",
  single = false,
}: {
  proposalId: string;
  reviews: ProposalReviewDTO[];
  tierNames: Record<string, string>;
  timeZone: string;
  canManage: boolean;
  candidates: { id: string; name: string; designation: string; onProject: boolean }[];
  /** Server render time (ISO): relative times must not be recomputed at hydration. */
  now: string;
  docKind?: "brief" | "proposal";
  /** One version: wording says "the version", not "each tier". */
  single?: boolean;
}) {
  const { run } = useAction();
  const [cancelId, setCancelId] = useState<string | null>(null);
  const visible = reviews.filter((r) => r.status !== "cancelled");

  return (
    <div className="space-y-3">
      {visible.length === 0 ? (
        <p className="text-cell text-ink-muted">
          No one has reviewed this {docKind === "brief" ? "brief" : "proposal"} yet. Devs see a copy with pricing removed and effort kept, and judge whether {single ? "the version is" : "each version is"} deliverable in its timeline.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {visible.map((r) => (
            <li key={r.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-ui">{r.reviewerName}</p>
                  <p className="text-cell text-ink-muted">
                    {r.reviewerDesignation} · {r.status === "assigned" ? "due " : "reviewed "}
                    <DateTimeText value={r.status === "assigned" ? r.dueAt : (r.submittedAt ?? r.dueAt)} timeZone={timeZone} format="relative" now={new Date(now)} />
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {reviewBadge(r)}
                  {canManage && r.status === "assigned" && (
                    <Button variant="quiet" size="icon-sm" aria-label={`Cancel ${r.reviewerName}'s review`} onClick={() => setCancelId(r.id)}>
                      <X />
                    </Button>
                  )}
                </div>
              </div>
              {r.summary && <p className="mt-2 text-cell text-ink">{r.summary}</p>}
              {r.tierFeedback.some((f) => f.note || f.effortOk === false || f.timelineOk === false) && (
                <ul className="mt-2 space-y-1 text-cell text-ink-muted">
                  {r.tierFeedback
                    .filter((f) => f.note || f.effortOk === false || f.timelineOk === false)
                    .map((f) => (
                      <li key={f.tierId}>
                        <span className="font-medium text-ink">{tierNames[f.tierId] ?? "Tier"}:</span>{" "}
                        {[f.effortOk === false ? "effort looks low" : null, f.timelineOk === false ? "timeline looks short" : null, f.note || null].filter(Boolean).join("; ")}
                      </li>
                    ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && <AssignDialog proposalId={proposalId} candidates={candidates} single={single} />}
      <ConfirmDialog
        open={cancelId !== null}
        onOpenChange={(o) => !o && setCancelId(null)}
        title="Cancel this review?"
        description="The reviewer is told it is no longer needed and it leaves their approval inbox."
        confirmLabel="Cancel review"
        cancelLabel="Keep it"
        destructive
        onConfirm={async () => (cancelId ? (await run(cancelReviewAction, { reviewId: cancelId }, { success: "Review cancelled" })).ok : true)}
      />
    </div>
  );
}

function defaultDue(): string {
  const d = new Date(Date.now() + 2 * 86_400_000);
  d.setHours(18, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function AssignDialog({ proposalId, candidates, single }: { proposalId: string; candidates: { id: string; name: string; designation: string; onProject: boolean }[]; single: boolean }) {
  const { run, pending, fieldError } = useAction();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [due, setDue] = useState(defaultDue);
  const [q, setQ] = useState("");
  const [instructions, setInstructions] = useState(single ? "Check that the scope is deliverable in its timeline with the effort shown." : "Check that each version's scope is deliverable in its timeline with the effort shown.");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? candidates.filter((c) => c.name.toLowerCase().includes(s) || c.designation.toLowerCase().includes(s)) : candidates;
  }, [q, candidates]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="w-full">
          <UserPlus /> Ask for a review
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(
              assignReviewersAction,
              { proposalId, reviewerIds: [...selected], dueAt: new Date(due).toISOString(), instructions },
              { success: (d) => `Sent to ${d.ids.length} reviewer${d.ids.length === 1 ? "" : "s"}` },
            );
            if (r.ok) {
              setOpen(false);
              setSelected(new Set());
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Ask devs to review</DialogTitle>
            <DialogDescription>They get the proposal and specification with pricing removed. Effort and timelines stay visible.</DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="reviewer-search">Reviewers</Label>
              <Input id="reviewer-search" placeholder="Search by name or role" value={q} onChange={(e) => setQ(e.target.value)} />
              <ul className="max-h-56 space-y-0.5 overflow-y-auto border-y border-line py-1" aria-label="People">
                {shown.map((c) => (
                  <li key={c.id}>
                    <Label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 font-normal fine:hover:bg-slab-2">
                      <Checkbox
                        checked={selected.has(c.id)}
                        onCheckedChange={(v) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (v) next.add(c.id);
                            else next.delete(c.id);
                            return next;
                          })
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body">{c.name}</span>
                        <span className="block truncate text-cell text-ink-muted">{c.designation}</span>
                      </span>
                      {c.onProject && <span className="text-micro text-ink-muted">On project</span>}
                    </Label>
                  </li>
                ))}
                {shown.length === 0 && <li className="px-2 py-3 text-center text-cell text-ink-muted">No one matches “{q}”.</li>}
              </ul>
              {fieldError("reviewerIds") && <p className="text-cell text-bad">{fieldError("reviewerIds")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="review-due">Due</Label>
              <Input id="review-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} required />
              {fieldError("dueAt") && <p className="text-cell text-bad">{fieldError("dueAt")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="review-instructions">What to look at</Label>
              <Textarea id="review-instructions" rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={2000} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending || selected.size === 0}>
              Send for review
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
