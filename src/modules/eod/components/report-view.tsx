import Link from "next/link";
import { UserAvatar } from "@/components/shell/user-avatar";
import { DateTimeText } from "@/components/shell/date-time-text";
import { Ban, CircleArrowRight, CircleCheck, CircleDot } from "lucide-react";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import type { EodLine, OpenBlocker } from "../service";
import { EOD_KINDS, type EodKind } from "../validation";
import { ResolveBlockerButton } from "./report-actions";

export const KIND_TITLE: Record<EodKind, string> = {
  done: "Done",
  in_progress: "In progress",
  blocker: "Blockers",
  tomorrow: "Tomorrow",
};

const EMPTY: Record<EodKind, string> = {
  done: "Nothing finished.",
  in_progress: "Nothing in progress.",
  blocker: "No blockers.",
  tomorrow: "No plan written.",
};

/** The coloured icon for a section or line: green tick = done, blue = in progress, red = blocker (green once resolved), grey arrow = tomorrow. */
export function KindGlyph({ kind, resolved, className }: { kind: EodKind; resolved?: boolean; className?: string }) {
  const cls = cn("size-4 shrink-0", className);
  if (kind === "blocker") return resolved ? <CircleCheck aria-hidden className={cn(cls, "text-ok")} /> : <Ban aria-hidden className={cn(cls, "text-bad")} />;
  if (kind === "done") return <CircleCheck aria-hidden className={cn(cls, "text-ok")} />;
  if (kind === "in_progress") return <CircleDot aria-hidden className={cn(cls, "text-info-ink")} />;
  return <CircleArrowRight aria-hidden className={cn(cls, "text-neutral-text")} />;
}

const EOD_STATUS: Record<string, { label: string; tone: "neutral" | "info" | "success" }> = {
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Sent", tone: "info" },
  reviewed: { label: "Read by your lead", tone: "success" },
};

/** State word with its glyph (DIRECTION.md §5.7): Draft · Sent · Reviewed. */
export function EodStatusBadge({ status, className }: { status: string; className?: string }) {
  const s = EOD_STATUS[status] ?? { label: status, tone: "neutral" as const };
  return (
    <StatusBadge tone={s.tone} className={className}>
      {s.label}
    </StatusBadge>
  );
}

/**
 * The report body as ruled blocks on paper (DIRECTION.md §5.6): one block per section with a
 * Head, lines at Read size with their drawn glyph, the action-item provenance under a line,
 * and the blocker's resolution state as a word. Nothing is boxed inside the sheet.
 */
export function ReportLines({ lines, canResolve, timeZone, kinds = EOD_KINDS }: { lines: EodLine[]; canResolve: boolean; timeZone: string; kinds?: readonly EodKind[] }) {
  return (
    <>
      {kinds.map((kind, i) => {
        const own = lines.filter((l) => l.kind === kind);
        return (
          <section key={kind} aria-labelledby={`rv-${kind}`} className={cn("border-t border-sheet-line pt-6", i > 0 ? "mt-6" : "border-t-0 pt-0")}>
            <div className="grid grid-cols-[2.75rem_minmax(0,1fr)]">
              <span className="pt-1"><KindGlyph kind={kind} className="size-5" /></span>
              <div className="min-w-0">
                <h2 id={`rv-${kind}`} className="mb-3 flex items-center gap-2 text-[1.125rem] font-semibold text-sheet-ink">
                  {KIND_TITLE[kind]}
                  {own.length > 0 && <span className="tabular text-cell font-normal text-sheet-muted">{own.length}</span>}
                </h2>
                {own.length === 0 ? (
                  <p className="kw-read text-sheet-muted">{EMPTY[kind]}</p>
                ) : (
                  <ul className="space-y-3">
                    {own.map((l) => (
                      <li key={l.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
                        <KindGlyph kind={kind} resolved={!!l.resolvedAt} className="mt-[0.45rem]" />
                        <div className="min-w-0">
                          <p className={cn("kw-read whitespace-pre-wrap text-sheet-ink", kind === "blocker" && l.resolvedAt && "text-sheet-muted line-through decoration-sheet-line")}>{l.text}</p>
                          {l.actionItemId && l.actionItemTitle && (
                            <Link href={`/tasks/${l.actionItemId}`} className="mt-0.5 inline-block text-cell text-sheet-muted underline-offset-[0.2em] decoration-sheet-line fine:hover:text-sheet-ink fine:hover:underline">
                              From the task {l.actionItemTitle !== l.text ? `“${l.actionItemTitle}”` : ""}
                              {l.actionItemStatus ? ` · now ${l.actionItemStatus.replace("_", " ")}` : ""}
                            </Link>
                          )}
                          {kind === "blocker" &&
                            (l.resolvedAt ? (
                              <p className="mt-1 text-cell text-sheet-muted">
                                Resolved by {l.resolvedByName} · <DateTimeText value={l.resolvedAt} timeZone={timeZone} format="relative" />
                                {l.resolutionNote && <> · {l.resolutionNote}</>}
                              </p>
                            ) : (
                              canResolve && (
                                <div className="mt-2">
                                  <ResolveBlockerButton itemId={l.id} />
                                </div>
                              )
                            ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        );
      })}
    </>
  );
}

function fmtDay(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}

/** Open blockers (EOD-04) as ledger rows: who · what · since when as a word · Resolve. */
export function BlockerList({ blockers, showPerson = true }: { blockers: OpenBlocker[]; showPerson?: boolean; compact?: boolean }) {
  return (
    <ul className="ledger">
      {blockers.map((b) => (
        <li key={b.itemId} className="ledger-row ledger-row--two gap-x-3 py-2">
          <div className="flex min-w-0 items-start gap-3">
            {showPerson ? <UserAvatar name={b.employeeName} src={b.employeeImage} size="xs" className="mt-0.5" /> : <Ban aria-hidden className="mt-1 size-4 shrink-0 text-bad" />}
            <div className="min-w-0">
              <p className="text-body text-ink">
                {showPerson && <span className="font-medium">{b.employeeName} · </span>}
                {b.text}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-cell text-ink-muted">
                <Link href={`/eod/reports/${b.reportId}`} className="underline-offset-[0.2em] decoration-line-strong fine:hover:text-ink fine:hover:underline">
                  Reported {fmtDay(b.workDate)}
                </Link>
                {b.ageDays >= 2 && (
                  <StatusBadge tone={b.ageDays >= 4 ? "danger" : "warning"} size="sm">
                    Open {b.ageDays} days
                  </StatusBadge>
                )}
                {b.actionItemId && (
                  <Link href={`/tasks/${b.actionItemId}`} className="underline-offset-[0.2em] decoration-line-strong fine:hover:text-ink fine:hover:underline">
                    Open the item
                  </Link>
                )}
              </p>
            </div>
          </div>
          <ResolveBlockerButton itemId={b.itemId} />
        </li>
      ))}
    </ul>
  );
}
