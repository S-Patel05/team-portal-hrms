import { ChevronDown, Info } from "lucide-react";
import { SHEET_INK } from "@/modules/specs/components/sheet-ink";
import { versionWord } from "@/modules/specs/components/words";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { loadProposal, orNotFound } from "@/modules/proposals/page-data";
import { getReviewerCopy } from "@/modules/proposals/service";
import { formatDays, personDays } from "@/modules/proposals/model";
import { NarrativeView } from "@/modules/proposals/components/narrative-view";
import { narrativeLabels } from "@/modules/proposals/model";
import { ReviewForm } from "@/modules/proposals/components/review-form";
import { BlockView } from "@/modules/specs/components/block-view";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "Proposal reviewer copy" };

/**
 * PROP-05: what dev reviewers receive. Built from `getReviewerCopy` (AudienceView<"reviewer">):
 * proposal + pinned spec with pricing structurally absent; effort stays visible. Read on paper,
 * the review itself in one slab.
 */
export default async function ReviewerCopyPage({ params }: { params: Promise<{ id: string; proposalId: string }> }) {
  const actor = await requirePageActor();
  const companyName = (await loadCompanySettings()).name;
  const { proposalId } = await params;
  await loadProposal(actor, proposalId);
  const copy = await orNotFound(getReviewerCopy(actor, proposalId));
  const blockById = new Map(copy.specBlocks.map((b) => [b.id, b]));
  const review = copy.review;
  const inAnyTier = new Set(copy.tiers.flatMap((t) => t.scopeBlockIds));
  const single = copy.setup.versionsMode === "single";
  const noun = copy.setup.docKind === "brief" ? "brief" : "proposal";

  return (
    <div className="space-y-6">
      <p role="note" className="kw-settle flex max-w-[80ch] items-start gap-3 rounded-lg border border-info-dot/30 bg-info-soft px-4 py-3 text-body" style={{ "--i": 1 } as React.CSSProperties}>
        <Info aria-hidden className="mt-0.5 size-4.5 shrink-0 text-info-ink" />
        <span>
          <span className="font-medium text-ink">Reviewer copy: pricing is not part of this document.</span>{" "}
          <span className="text-ink-muted">
            {single
              ? `You see the version, its scope from the agreed ${versionWord(copy.spec.baselineLabel)}, effort in person-days and the timeline, so you can judge whether it can be delivered.`
              : `You see the versions, their scope from the agreed ${versionWord(copy.spec.baselineLabel)}, effort in person-days and the timelines, so you can judge whether each one can be delivered.`}
          </span>
        </span>
      </p>

      {review && review.status === "assigned" && (
        <Section
          title="Your review"
          description={
            <>
              Asked by {review.assignedByName} · due <DateTimeText value={review.dueAt} timeZone={actor.timezone} format="datetime" />
            </>
          }
          index={2}
        >
          <ReviewForm reviewId={review.id} instructions={review.instructions} tiers={copy.tiers.map((t) => ({ id: t.id, name: t.name, weeks: t.weeks, effortTenths: t.effort.totalTenths }))} />
        </Section>
      )}
      {review && review.status === "submitted" && (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-body">
          <StatusBadge tone={review.verdict === "approved" ? "success" : "danger"}>You reviewed this {noun} · {review.verdict === "approved" ? "feasible" : "changes requested"}</StatusBadge>
          {review.summary && <span className="text-ink-muted">{review.summary}</span>}
        </p>
      )}

      <Section title={single ? "Effort by area" : "Effort by version and area"} description={single ? "Person-days per area, plus delivery overhead" : "Person-days per area for each version, plus delivery overhead"} index={3} contentClassName="overflow-x-auto p-0">
        <table className="w-full min-w-[32rem] text-cell text-ink">
          <caption className="sr-only">{single ? "Effort in person-days by area" : "Effort in person-days by area and version"}</caption>
          <thead>
            <tr>
              <th scope="col" className="h-8 border-b border-line-strong px-5 text-left text-micro font-medium text-ink-muted">
                Area
              </th>
              {copy.tiers.map((t) => (
                <th key={t.id} scope="col" className="h-8 border-b border-line-strong px-4 text-right text-micro font-medium text-ink-muted">
                  {t.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {copy.groups.map((g) => (
              <tr key={g.id} className="h-8 border-b border-line">
                <th scope="row" className="px-5 text-left font-normal">
                  {g.title}
                </th>
                {copy.tiers.map((t) => {
                  const set = new Set(t.scopeBlockIds);
                  const items = g.items.filter((i) => set.has(i.blockId));
                  const days = items.reduce((s, i) => s + (copy.estimates[i.blockId]?.effortTenths ?? 0), 0);
                  return (
                    <td key={t.id} className="tabular px-4 text-right">
                      {items.length ? formatDays(days) : <span className="text-ink-muted">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="h-8 border-b border-line">
              <th scope="row" className="px-5 text-left font-normal text-ink-muted">
                Delivery overhead
              </th>
              {copy.tiers.map((t) => (
                <td key={t.id} className="tabular px-4 text-right text-ink-muted">
                  {formatDays(t.overheadTenths)}
                </td>
              ))}
            </tr>
            <tr className="h-10">
              <th scope="row" className="px-5 text-left text-body font-medium">
                Total
              </th>
              {copy.tiers.map((t) => (
                <td key={t.id} className="tabular px-4 text-right text-body font-medium">
                  {personDays(t.effort.totalTenths)}
                  <span className="block text-cell font-normal text-ink-muted">{t.weeks} weeks</span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </Section>

      {copy.narrative && (
        <PaperSheet className={SHEET_INK} index={4} kicker={{ left: `${companyName} · reviewer copy`, right: `Text version ${copy.narrativeVersionNo} · agreed ${versionWord(copy.spec.baselineLabel)}` }}>
          <NarrativeView narrative={copy.narrative} tiers={copy.tiers} comparison={copy.comparison} labels={narrativeLabels(copy.setup.docKind, copy.setup.versionsMode)} />
        </PaperSheet>
      )}

      <Section title="Specification in scope" description={single ? `Requirements from the agreed ${versionWord(copy.spec.baselineLabel)} that are in scope.` : `Requirements from the agreed ${versionWord(copy.spec.baselineLabel)} in at least one version, and which versions include them.`} index={5} contentClassName="p-0">
        <div className="divide-y divide-line">
          {copy.groups.map((g) => {
            const items = g.items.filter((i) => inAnyTier.has(i.blockId));
            if (!items.length) return null;
            return (
              <details key={g.id} className="group">
                <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 px-5 py-2 text-body fine:hover:bg-slab-2">
                  <span className="text-ink">
                    {g.title} <span className="tabular text-cell text-ink-muted">· {items.length} requirements</span>
                  </span>
                  <ChevronDown className="size-4 text-ink-muted transition-transform duration-(--dur-ui) ease-out group-open:rotate-180" aria-hidden />
                </summary>
                <div className="sheet mx-5 mt-2 mb-5 px-5 py-5 md:px-8 md:py-6">
                  <div className="flex flex-col gap-4">
                    {items.map((i) => {
                      const b = blockById.get(i.blockId);
                      const tiersWith = copy.tiers.filter((t) => t.scopeBlockIds.includes(i.blockId)).map((t) => t.name);
                      return (
                        <div key={i.blockId}>
                          <p className="flex flex-wrap items-center gap-2 text-micro text-ink-muted">
                            <span>In {tiersWith.join(", ")}</span>
                            <span aria-hidden>·</span>
                            <span className="tabular">{copy.estimates[i.blockId] ? personDays(copy.estimates[i.blockId].effortTenths) : "Not estimated"}</span>
                          </p>
                          {b ? <BlockView block={b} /> : <p className="text-body text-ink">{i.title}</p>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </details>
            );
          })}
        </div>
      </Section>
    </div>
  );
}
