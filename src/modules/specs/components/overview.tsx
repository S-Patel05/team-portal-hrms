import Link from "next/link";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { HelpPopover } from "@/components/shell/help-popover";
import { cn } from "@/lib/utils";
import { type Block } from "../model/blocks";
import { classificationSummary, requirementCounts } from "../model/export";
import type { GateReport } from "../model/gates";
import { ClassificationBadge } from "./badges";
import { SPEC_TERMS, plural } from "./words";

/**
 * About this specification (DIRECTION-V3 §9 "explain every number"): four facts in one quiet strip above
 * the document, so the reading starts in the first viewport. Each figure has its unit and meaning;
 * the terms carry a "What's this?" definition.
 */
export function SpecOverview({ blocks, gates, questionsHref, showGates, index }: { blocks: Block[]; gates: GateReport; questionsHref: string; showGates: boolean; index?: number }) {
  const counts = requirementCounts(blocks);
  const cls = classificationSummary(blocks);
  const total = counts.requirements + counts.stories + counts.nfrs;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const failing = gates.gates.filter((g) => !g.passed);
  const inferred = counts.byProvenance.inferred + counts.byProvenance.assumption;
  const cell = "flex min-w-0 flex-col gap-1 px-4 py-3.5 md:px-5";
  const label = "flex items-center gap-1 text-meta font-semibold text-ink-2";
  return (
    <section
      id="spec-overview"
      aria-label="About this specification"
      className="kw-card kw-settle grid divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1.2fr)] lg:divide-x"
      style={index !== undefined ? ({ "--i": index } as React.CSSProperties) : undefined}
    >
      <div className={cell}>
        <p className={label}>Requirements</p>
        <p className="text-[1.5rem] leading-tight font-semibold text-ink tabular-nums">{total}</p>
        <p className="text-meta text-ink-2">
          {counts.requirements} functional · {plural(counts.stories, "user story", "user stories")} · {plural(counts.nfrs, "quality target")}
          {counts.withdrawn ? ` · ${counts.withdrawn} withdrawn` : ""}
        </p>
      </div>
      {/* On phones the document comes first: where lines came from and the approach stay in the reader's filters and on each requirement. */}
      <div className={cn(cell, "max-sm:hidden sm:border-l sm:border-line lg:border-l-0")}>
        <p className={label}>
          Where each line came from <HelpPopover term="Where each line came from" className="-my-1.5">{SPEC_TERMS.provenance}</HelpPopover>
        </p>
        {total ? (
          <>
            <p className="text-[1.5rem] leading-tight font-semibold text-ink tabular-nums">
              {pct(counts.byProvenance.client_stated)}%<span className="ml-1.5 text-ui font-medium text-ink-2">from the client</span>
            </p>
            <p className="text-meta text-ink-2">
              {pct(counts.byProvenance.standard_practice)}% standard practice · {pct(inferred)}% inferred or assumed
            </p>
          </>
        ) : (
          <p className="text-meta text-ink-2">Shows once requirements are written.</p>
        )}
      </div>
      <div className={cn(cell, "max-sm:hidden sm:border-t sm:border-line lg:border-t-0")}>
        <p className={label}>
          Approach <HelpPopover term="Approach" className="-my-1.5">{SPEC_TERMS.approach}</HelpPopover>
        </p>
        <dl className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {cls.rows.map((r) => (
            <div key={r.classification} className="flex items-center gap-1">
              <dt>
                <ClassificationBadge value={r.classification} active={r.requirements > 0} />
              </dt>
              <dd className="text-ui font-semibold text-ink tabular-nums">
                {r.requirements}
                <span className="sr-only"> requirements</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-meta text-ink-2">{cls.unclassified > 0 ? `${plural(cls.unclassified, "requirement")} still need an approach.` : "Every requirement has an approach."}</p>
      </div>
      <div className={cn(cell, "sm:border-t sm:border-l sm:border-line lg:border-t-0")}>
        {showGates ? (
          <>
            <p className={label}>
              Ready to agree <HelpPopover term="Ready to agree" className="-my-1.5">{SPEC_TERMS.readiness}</HelpPopover>
            </p>
            {gates.passed ? (
              <p className="flex items-center gap-1.5 text-ui font-semibold text-ok-ink">
                <CircleCheck className="size-4" aria-hidden /> All {gates.gates.length} checks pass
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-ui font-semibold text-wait-ink">
                <TriangleAlert className="size-4" aria-hidden />
                {gates.failing} of {gates.gates.length} checks need a fix
              </p>
            )}
            <p className="text-meta text-ink-2">
              {gates.passed
                ? "A manager can mark this draft as agreed."
                : failing.slice(0, 2).map((g, i) => (
                    <span key={g.id}>
                      {i > 0 && " · "}
                      {g.id === "open_questions" ? (
                        <Link href={questionsHref} className="font-semibold text-action-ink underline-offset-[0.2em] fine:hover:underline">
                          {g.title} ({g.issues.length})
                        </Link>
                      ) : (
                        `${g.title} (${g.issues.length})`
                      )}
                    </span>
                  ))}
              {!gates.passed && failing.length > 2 && ` · ${failing.length - 2} more`}
            </p>
          </>
        ) : (
          <>
            <p className={label}>Saved version</p>
            <p className="text-ui font-semibold text-ink">Read only</p>
            <p className="text-meta text-ink-2">A saved version never changes. Compare it with any other version under More.</p>
          </>
        )}
      </div>
    </section>
  );
}
