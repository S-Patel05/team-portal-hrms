"use client";

import { SHEET_INK } from "./sheet-ink";
import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { versionWord } from "./words";
import { StateGlyph } from "@/components/shell/glyphs";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { StatusBadge } from "@/components/shell/status-badge";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { saveReviewMarkAction, submitReviewAction } from "../actions";
import { outlineOf, topSectionOf, type Block, type OutlineEntry } from "../model/blocks";
import type { ReviewAssignmentDTO, ReviewMarkDTO } from "../model/dto";
import { BlockView } from "./block-view";
import { FieldRow } from "./dialogs";
import { useAction } from "./use-action";

/** The reviewer's mark under a section: OK or issue, on a rule inside the sheet. */
function MarkForm({ assignmentId, section, mark, disabled }: { assignmentId: string; section: OutlineEntry; mark: ReviewMarkDTO | undefined; disabled: boolean }) {
  const [status, setStatus] = useState<"ok" | "issue" | null>(mark?.status ?? null);
  const [notFit, setNotFit] = useState(mark?.requirementFit === false);
  const [notFeasible, setNotFeasible] = useState(mark?.feasible === false);
  const [note, setNote] = useState(mark?.note ?? "");
  const { run, pending, fieldError } = useAction();
  const save = (s: "ok" | "issue") =>
    run(
      saveReviewMarkAction,
      { assignmentId, sectionBlockId: section.id, status: s, requirementFit: s === "ok" ? true : !notFit, feasible: s === "ok" ? true : !notFeasible, note },
      { success: s === "ok" ? `${section.text} marked OK` : `Issue saved on ${section.text}` },
    );
  const legend = `Your mark for ${section.number} ${section.text}`;
  return (
    <fieldset className="relative mt-6 border-t border-line-strong pt-4" disabled={disabled || pending} aria-busy={pending || undefined}>
      <legend className="sr-only">{legend}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-ui font-semibold text-ink-2">Your mark for section {section.number}</span>
        <Button
          type="button"
          size="sm"
          variant={status === "ok" ? "secondary" : "outline"}
          aria-pressed={status === "ok"}
          onClick={async () => {
            setStatus("ok");
            await save("ok");
          }}
        >
          <StateGlyph shape="tick" color="ok" size={10} /> OK
        </Button>
        <Button type="button" size="sm" variant={status === "issue" ? "secondary" : "outline"} aria-pressed={status === "issue"} onClick={() => setStatus("issue")}>
          <StateGlyph shape="slash" color="bad" size={8} /> Issue
        </Button>
        {pending && <Spinner className="size-3.5" />}
        {mark && !pending && (
          <span className="ml-auto text-cell">
            <StatusBadge tone={mark.status === "ok" ? "success" : "danger"}>Saved as {mark.status === "ok" ? "OK" : "issue"}</StatusBadge>
          </span>
        )}
      </div>
      {status === "issue" && (
        <div className="mt-3 grid max-w-[66ch] gap-3">
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-ui text-ink">
            <label className="flex min-h-8 items-center gap-2 coarse:min-h-11">
              <Checkbox checked={notFit} onCheckedChange={(v) => setNotFit(v === true)} />
              Does not fit the requirement
            </label>
            <label className="flex min-h-8 items-center gap-2 coarse:min-h-11">
              <Checkbox checked={notFeasible} onCheckedChange={(v) => setNotFeasible(v === true)} />
              Can’t be built by the deadline
            </label>
          </div>
          <FieldRow label="What needs to change" htmlFor={`note-${section.id}`} error={fieldError("note") ?? fieldError("kind")}>
            <Textarea id={`note-${section.id}`} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </FieldRow>
          <div>
            <Button type="button" size="sm" variant="outline" aria-disabled={!note.trim() || (!notFit && !notFeasible) || undefined} onClick={() => note.trim() && (notFit || notFeasible) && save("issue")}>
              Save issue
            </Button>
          </div>
        </div>
      )}
    </fieldset>
  );
}

/**
 * The review workspace (DIRECTION.md §11.10): the pinned version on a paper sheet, the
 * sections to review as a Contents rail with a glyph per mark, and a sticky action bar
 * "Reviewing v2 for Aisha Bello" · Request changes (outline) · Approve (node).
 */
export function ReviewWorkspace({
  assignment,
  blocks,
  sections,
  isReviewer,
  canSeePricing,
  kicker,
}: {
  assignment: ReviewAssignmentDTO;
  blocks: Block[];
  sections: OutlineEntry[];
  isReviewer: boolean;
  canSeePricing: boolean;
  kicker?: { left?: string; right?: string };
}) {
  const open = assignment.status === "assigned" || assignment.status === "in_progress";
  const editable = isReviewer && open;
  const marks = useMemo(() => new Map(assignment.marks.map((m) => [m.sectionBlockId, m])), [assignment.marks]);
  const numbers = useMemo(() => new Map(outlineOf(blocks).map((o) => [o.id, o.number])), [blocks]);
  const sectionOf = useMemo(() => topSectionOf(blocks), [blocks]);
  const [summary, setSummary] = useState(assignment.summary);
  const { run, pending, fieldError } = useAction();
  const marked = sections.filter((s) => marks.has(s.id)).length;
  const issues = sections.filter((s) => marks.get(s.id)?.status === "issue").length;
  const allMarked = marked === sections.length;
  const wholeDoc = sections.length === 1 && sections[0].id === "document";
  const submit = (verdict: "approved" | "changes_requested") => run(submitReviewAction, { assignmentId: assignment.id, verdict, summary }, { success: verdict === "approved" ? "Review sent: it fits" : "Review sent: changes asked" });
  const canApprove = allMarked && !pending;
  const canRequest = allMarked && summary.trim().length > 0 && !pending;
  const left = sections.length - marked;
  const state = !editable
    ? assignment.status === "submitted"
      ? `Sent · ${assignment.verdict === "approved" ? "it fits and can be built" : "changes asked for"}`
      : `Reviewing ${versionWord(assignment.versionLabel)} for ${assignment.assignedByName}`
    : allMarked
      ? issues > 0
        ? `All ${sections.length} sections marked · ${issues} issue${issues === 1 ? "" : "s"} · add a summary to ask for changes`
        : `All ${sections.length} sections marked OK · ready to approve`
      : `${marked} of ${sections.length} sections reviewed · ${left} left`;

  useMobileNode(
    editable
      ? {
          label: issues > 0 ? "Ask for changes" : "Approve",
          icon: Check,
          when: ["engine"],
          disabled: issues > 0 ? !canRequest : !canApprove,
          onSelect: () => void submit(issues > 0 ? "changes_requested" : "approved"),
        }
      : null,
  );

  return (
    <>
    <div className="grid gap-6 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
      <aside className="lg:sticky lg:top-20 lg:self-start" aria-label="Sections to review">
        <p id="review-progress" className="text-ui font-semibold text-ink">
          <span className="tabular">{marked}</span> of <span className="tabular">{sections.length}</span> sections reviewed
        </p>
        <Progress value={sections.length ? Math.round((marked / sections.length) * 100) : 0} aria-labelledby="review-progress" className="mt-2 mb-3" />
        <ul className="mt-1.5 border-l border-line text-ui">
          {sections.map((s) => {
            const m = marks.get(s.id);
            return (
              <li key={s.id}>
                <a href={`#section-${s.id}`} className="-ml-px flex min-h-8 items-baseline gap-2 border-l-2 border-transparent py-1.5 pr-2 pl-3 text-ink-2 transition-colors duration-(--dur-hover) ease-out fine:hover:text-ink coarse:min-h-11">
                  <span className="shrink-0">
                    {m?.status === "ok" ? <StateGlyph shape="tick" color="ok" size={10} label="OK" /> : m?.status === "issue" ? <StateGlyph shape="slash" color="bad" size={8} label="Issue" /> : <StateGlyph shape="hollow" color="muted" size={8} label="Not marked" />}
                  </span>
                  <span className="tabular shrink-0 text-meta font-medium">{s.number}</span>
                  <span className="min-w-0">{s.text}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </aside>

      <div className="min-w-0">
        <PaperSheet index={1} kicker={kicker} className={`pb-10 md:pb-14 ${SHEET_INK}`}>
          <div className="flex flex-col gap-10">
            {sections.map((s) => {
              const own = wholeDoc ? blocks : blocks.filter((b) => sectionOf.get(b.id) === s.id);
              const m = marks.get(s.id);
              return (
                <section key={s.id} id={`section-${s.id}`} className="scroll-mt-24" aria-label={`${s.number} ${s.text}`}>
                  <div className="flex flex-col gap-4">
                    {own.map((b) => (
                      <div key={b.id} className={cn(b.type === "requirement" || b.type === "user_story" || b.type === "nfr" ? "mt-2" : undefined)}>
                        <BlockView block={b} number={numbers.get(b.id)} canSeePricing={canSeePricing} />
                      </div>
                    ))}
                  </div>
                  {editable ? (
                    <MarkForm assignmentId={assignment.id} section={s} mark={m} disabled={!editable} />
                  ) : m ? (
                    <p className="mt-6 flex max-w-[66ch] flex-wrap items-baseline gap-x-2 border-t border-line-strong pt-4 text-body">
                      <StatusBadge tone={m.status === "ok" ? "success" : "danger"}>{m.status === "ok" ? "OK" : "Issue"}</StatusBadge>
                      {m.note && <span className="text-ink">{m.note}</span>}
                    </p>
                  ) : null}
                </section>
              );
            })}
          </div>
        </PaperSheet>

        {editable && (
          <form
            className="mt-8 grid max-w-[66ch] gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (issues > 0 ? canRequest : canApprove) void submit(issues > 0 ? "changes_requested" : "approved");
            }}
          >
            <div>
              <h2 className="kw-sub text-ink">Your overall answer</h2>
              <p className="mt-1 text-ui text-ink-2">
                {issues > 0 ? "Some sections have an issue, so you are asking for changes. Say what must change before it can be agreed." : "Every section is OK, so the specification fits and can be built by the deadline."} Your answer clears the request in your Inbox and shows on the specification.
              </p>
            </div>
            <FieldRow label={issues > 0 ? "Summary of the changes needed" : "Summary (optional)"} htmlFor="verdict-summary" error={fieldError("summary")}>
              <Textarea id="verdict-summary" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} />
            </FieldRow>
          </form>
        )}
      </div>

    </div>
      {editable && (
          <StickyActionBar state={state}>
            <Button type="button" variant="outline" aria-disabled={!canRequest || undefined} onClick={() => canRequest && void submit("changes_requested")}>
              Ask for changes
            </Button>
            <Button type="button" variant="node" aria-disabled={!canApprove || undefined} onClick={() => canApprove && void submit("approved")} className="hidden md:inline-flex">
              {pending && <Spinner />}
              Approve
              <KbdGroup>
                <Kbd>⌘</Kbd>
                <Kbd>↵</Kbd>
              </KbdGroup>
            </Button>
          </StickyActionBar>
      )}
    </>
  );
}
