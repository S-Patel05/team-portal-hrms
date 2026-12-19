"use client";

import Link from "next/link";
import { CircleAlert, X } from "lucide-react";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { DateTimeText } from "@/components/shell/date-time-text";
import { UserAvatar } from "@/components/shell/user-avatar";
import { Button } from "@/components/ui/button";
import { cancelReviewAction } from "../actions";
import type { ReviewAssignmentDTO } from "../model/dto";
import { ReviewStatusBadge } from "./badges";
import { useAction } from "./use-action";
import { versionWord } from "./words";

/** "5 of 12 sections reviewed" with a drawn track: solid = reviewed, dashed = still to go (DIRECTION-V3 §4.9). */
export function ReviewProgress({ marked, total, className }: { marked: number; total: number; className?: string }) {
  const pct = total ? Math.min(100, Math.round((marked / total) * 100)) : 0;
  return (
    <span className={className}>
      <span className="text-meta font-medium text-ink-2">
        <span className="tabular font-semibold text-ink">
          {marked} of {total}
        </span>{" "}
        sections reviewed
      </span>
      <span aria-hidden className="mt-1 block h-1.5 w-full max-w-56 overflow-hidden rounded-full border border-dashed border-line-strong">
        <span className="block h-full rounded-full bg-a-green" style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

/**
 * Review requests as people rows (SPEC-11, SURFACE-GUIDE §13): face · who and which version · a sentence
 * with who asked and the deadline · progress "5 of 12 sections reviewed" · state · one action. Issues a
 * reviewer raised are listed under the row as sentences.
 */
export function ReviewList({
  reviews,
  sectionTitles,
  canCancel,
  showDocument,
  selfId,
  timeZone,
}: {
  reviews: ReviewAssignmentDTO[];
  sectionTitles?: Record<string, string>;
  canCancel: boolean;
  showDocument?: boolean;
  selfId: string;
  timeZone: string;
}) {
  const { run } = useAction();
  return (
    <ul className="divide-y divide-line">
      {reviews.map((r) => {
        const issues = r.marks.filter((m) => m.status === "issue");
        const open = r.status === "assigned" || r.status === "in_progress";
        const mine = r.reviewerId === selfId;
        return (
          <li key={r.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 py-4 first:pt-1 last:pb-1 md:grid-cols-[auto_minmax(0,1fr)_auto]">
            <UserAvatar name={r.reviewerName} size="sm" className="mt-0.5" />
            <div className="min-w-0">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-row text-ink">{showDocument ? r.documentTitle : r.reviewerName}</span>
                <span className="text-meta text-ink-2">{versionWord(r.versionLabel)}</span>
              </p>
              <p className="mt-0.5 text-body text-pretty text-ink-2">
                {showDocument && <>{r.projectName}. </>}
                {mine ? "You were" : showDocument ? `${r.reviewerName} was` : "Asked"}
                {mine || showDocument ? " asked" : ""} by {r.assignedByName}. Due <DateTimeText value={r.dueAt} timeZone={timeZone} format="weekday" />.
              </p>
              {open && <ReviewProgress marked={r.marks.length} total={r.sectionCount} className="mt-2 block" />}
              {(r.instructions || r.summary || issues.length > 0) && (
                <div className="mt-3 grid gap-2 text-ui">
                  {r.instructions && (
                    <p className="text-ink-2">
                      <span className="font-semibold text-ink">What to look at: </span>
                      {r.instructions}
                    </p>
                  )}
                  {r.summary && (
                    <p className="rounded-[12px] bg-raised px-3 py-2 text-ink">
                      <span className="font-semibold">Overall answer: </span>
                      {r.summary}
                    </p>
                  )}
                  {issues.length > 0 && (
                    <ul className="grid gap-1.5" aria-label="Issues raised">
                      {issues.map((m) => (
                        <li key={m.sectionBlockId} className="flex items-start gap-2">
                          <CircleAlert className="mt-0.5 size-4 shrink-0 text-wait-ink" aria-hidden />
                          <span>
                            <span className="font-semibold text-ink">{sectionTitles?.[m.sectionBlockId] ?? "Section"}</span>
                            <span className="text-ink-2">
                              {": "}
                              {[m.requirementFit === false ? "does not fit the requirement" : null, m.feasible === false ? "not possible by the deadline" : null].filter(Boolean).join("; ")}
                              {m.note && `${m.requirementFit === false || m.feasible === false ? ". " : ""}${m.note}`}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <div className="col-start-2 flex flex-wrap items-center gap-2 md:col-start-auto md:flex-col md:items-end">
              <ReviewStatusBadge status={r.status} verdict={r.verdict} overdue={r.overdue} />
              <span className="flex items-center gap-1">
                {(mine || showDocument) && (
                  <Button variant={mine && open ? "tonal" : "ghost"} size="sm" asChild>
                    <Link href={`/reviews/${r.id}`}>{mine && open ? "Open review" : "View"}</Link>
                  </Button>
                )}
                {canCancel && open && (
                  <ConfirmDialog
                    trigger={
                      <Button variant="ghost" size="sm" className="text-bad-ink">
                        <X data-icon="inline-start" aria-hidden /> Cancel review
                      </Button>
                    }
                    title={`Cancel ${r.reviewerName}'s review?`}
                    description="The request leaves their Inbox. Sections they already marked are kept."
                    confirmLabel="Cancel review"
                    cancelLabel="Keep the review"
                    destructive
                    onConfirm={async () => (await run(cancelReviewAction, { assignmentId: r.id }, { success: "Review cancelled" })).ok}
                  />
                )}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
