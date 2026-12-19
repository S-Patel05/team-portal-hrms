import Link from "next/link";
import { versionWord } from "@/modules/specs/components/words";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { loadProposal, orNotFound } from "@/modules/proposals/page-data";
import { listReviewerCandidates } from "@/modules/proposals/service";
import { ComparisonTable } from "@/modules/proposals/components/comparison-table";
import { ReviewsPanel } from "@/modules/proposals/components/reviews-panel";
import { ClientDocumentPanel } from "@/modules/proposals/components/client-document-panel";
import { ProposalDemosPanel } from "@/modules/proposals/components/proposal-demos-panel";
import { listProposalDemos, type ProposalOptionDemo } from "@/modules/demos/service";

export const metadata = { title: "Brief or proposal" };

/** Where a readiness check is put right: the step of the workflow that owns it. */
function stepFor(id: string, base: string): { href: string; label: string } {
  if (/scope|effort|estimate/.test(id)) return { href: `${base}/scope`, label: "Scope and effort" };
  if (/tier|version|name|recommend|setup|valid|title/.test(id)) return { href: `${base}/tiers`, label: "Versions and setup" };
  if (/narrative|text|price_flag|fits/.test(id)) return { href: `${base}/document`, label: "Document" };
  if (/review/.test(id)) return { href: `${base}/review`, label: "Reviewer copy" };
  if (/pric/.test(id)) return { href: `${base}/pricing`, label: "Pricing" };
  return { href: `${base}/tiers`, label: "Versions and setup" };
}

/**
 * The proposal workspace (DIRECTION.md §11.11): what still needs a hand as ledger rows with
 * glyphs (the node continues to the first of them), the versions at a glance, the activity;
 * the client document, demos, dev review and effort in the rail.
 */
export default async function ProposalOverviewPage({ params }: { params: Promise<{ id: string; proposalId: string }> }) {
  const actor = await requirePageActor();
  const { id, proposalId } = await params;
  const p = await loadProposal(actor, proposalId);
  const candidates = p.caps.canManage && p.caps.canEdit ? await orNotFound(listReviewerCandidates(actor, p.id)) : [];
  const canExport = can(actor, "exports.create");
  const demos: ProposalOptionDemo[] | null = canExport ? await listProposalDemos(actor, p.id).catch(() => null) : null;
  const base = `/projects/${id}/proposals/${p.id}`;
  const recommended = p.tiers.find((t) => t.id === p.recommendedTierId);
  const accepted = p.tiers.find((t) => t.id === p.acceptedTierId);
  // one reference time for the relative dates in client panels (server render = hydration)
  const renderedAt = new Date().toISOString();
  const single = p.setup.versionsMode === "single";
  const editable = p.status === "draft" || p.status === "in_review";
  const todo = p.readiness.filter((r) => !r.ok);
  const next = todo.find((r) => r.blocking) ?? todo[0];
  const nextStep = next ? stepFor(next.id, base) : null;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-6">
        {(p.status === "accepted" || p.status === "declined") && (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-body">
            <StatusBadge tone={p.status === "accepted" ? "success" : "danger"}>{p.status === "accepted" ? `The client accepted ${accepted?.name ?? "an option"}` : "The client declined this proposal"}</StatusBadge>
            {p.decisionNote && <span className="text-ink-2">{p.decisionNote}</span>}
          </p>
        )}

        <Section
          title={editable ? "Before it is ready" : "Readiness"}
          description={todo.length === 0 ? "Everything is in place." : `${todo.length === 1 ? "1 thing" : `${todo.length} things`} left to do.`}
          index={2}
          contentClassName="pt-0"
          actions={
            editable && nextStep ? (
              <Button variant="tonal" size="sm" className="max-sm:hidden" asChild>
                <Link href={nextStep.href}>
                  Continue to {nextStep.label} <ArrowRight data-icon="inline-end" />
                </Link>
              </Button>
            ) : undefined
          }
        >
          <Ledger>
            {p.readiness.map((r) => {
              const step = stepFor(r.id, base);
              return (
                <LedgerRow
                  key={r.id}
                  lines={!r.ok && r.detail ? 2 : 1}
                  label={<span className={r.ok ? "text-ink-2" : "font-semibold text-ink"}>{r.label}</span>}
                  meta={!r.ok ? r.detail : undefined}
                  state={<StatusBadge tone={r.ok ? "ok" : r.blocking ? "wait" : "neutral"}>{r.ok ? "Done" : r.blocking ? "To do" : "Suggested"}</StatusBadge>}
                  action={
                    !r.ok ? (
                      <Button variant="ghost" size="sm" asChild>
                        <Link href={step.href}>Go to {step.label}</Link>
                      </Button>
                    ) : undefined
                  }
                />
              );
            })}
          </Ledger>
        </Section>

        <Section
          title={single ? "Scope at a glance" : "Versions at a glance"}
          description={`Built on the agreed ${versionWord(p.spec.baselineLabel)}${!single && recommended ? `. We recommend ${recommended.name}` : ""}. Effort is in person-days and includes delivery overhead.`}
          index={3}
          contentClassName="overflow-x-auto pt-0"
          actions={
            <Button variant="ghost" size="sm" asChild>
              <Link href={`${base}/scope`}>
                Edit scope <ArrowRight data-icon="inline-end" />
              </Link>
            </Button>
          }
        >
          <ComparisonTable tiers={p.tiers} rows={p.comparison} recommendedTierId={p.recommendedTierId} />
        </Section>

        <Section title="Activity" description="Every change to the versions, the document, reviews and status." index={4} contentClassName="pt-0">
          {p.events.length === 0 ? (
            <p className="py-3 text-ui text-ink-2">Nothing has happened yet. Changes appear here as people work on it.</p>
          ) : (
            <Ledger>
              {p.events.map((e) => (
                <LedgerRow key={e.id} label={<span className="font-normal text-ink">{e.summary}</span>} value={<DateTimeText value={e.createdAt} timeZone={actor.timezone} format="relative" className="text-meta text-ink-2" />} />
              ))}
            </Ledger>
          )}
        </Section>
      </div>

      <aside className="space-y-5" aria-label="Proposal status">
        <Section
          title="Client document"
          description={`${p.setup.docKind === "brief" ? "The brief" : "The proposal"} the client receives. ${p.setup.includePricing ? "Priced copies add the commercial terms." : "No client copy shows prices."}`}
          index={5}
        >
          <ClientDocumentPanel
            projectId={id}
            proposalId={p.id}
            document={p.clientDocument}
            canPrepare={p.caps.canPrepareDocument}
            canExport={canExport}
            timeZone={actor.timezone}
            now={renderedAt}
            docKind={p.setup.docKind}
            includePricing={p.setup.includePricing}
          />
        </Section>

        {demos && (
          <Section title="Demos" description={single ? "A clickable demo of the version, made from its scope." : "One clickable demo per version, made from its scope."} index={6}>
            <ProposalDemosPanel projectId={id} proposalId={p.id} options={demos} canGenerate={p.caps.canManage && p.status !== "archived"} />
          </Section>
        )}

        <Section title="Developer review" description={`Developers check that the scope, effort and timeline${single ? "" : " of each version"} can be delivered. Reviewer copies never show prices.`} index={6}>
          <ReviewsPanel
            proposalId={p.id}
            reviews={p.reviews}
            tierNames={Object.fromEntries(p.tiers.map((t) => [t.id, t.name]))}
            timeZone={actor.timezone}
            canManage={p.caps.canManage && p.caps.canEdit}
            candidates={candidates}
            now={renderedAt}
            docKind={p.setup.docKind}
            single={single}
          />
        </Section>

      </aside>
    </div>
  );
}
