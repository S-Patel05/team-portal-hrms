import "server-only";
import { notFound } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { Banner } from "@/components/shell/banner";
import { Section } from "@/components/shell/section";
import { UserAvatar } from "@/components/shell/user-avatar";
import { MoneyText } from "@/components/shell/money-text";
import { DateTimeText } from "@/components/shell/date-time-text";
import { can } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { isAppError } from "@/platform/errors";
import { ComparisonTable } from "@/modules/proposals/components/comparison-table";
import { getProposalPricing } from "../service";
import { formatBp } from "../lib/calc";
import { PricingTabs } from "./pricing-tabs";
import { CrImpacts } from "./cr-impacts";
import { CommercialTermsSheet } from "./commercial-terms-sheet";

const HISTORY_LABEL: Record<string, string> = {
  "tier.saved": "saved prices for",
  "cr_impact.saved": "set the price impact of",
  "cr_impact.cleared": "cleared the price impact of",
  "terms.saved": "saved",
};

/**
 * The manager pricing workspace (PROP-03). Server component owned by the pricing module: the
 * ONLY UI that renders prices. Rendered by the proposal's `pricing` route, which is the one
 * app route ESLint lets import pricing components. Non-holders get a 404 (no oracle).
 */
export async function PricingWorkspace({ actor, proposalId }: { actor: Actor; proposalId: string }) {
  if (!can(actor, "pricing.view")) notFound();
  let view;
  try {
    view = await getProposalPricing(actor, proposalId);
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const tiers = view.tiers;
  const priced = tiers.filter((t) => t.priced).length;

  return (
    <div className="space-y-6">
      <Banner tone="neutral" icon={LockKeyhole} title="Only people with pricing access see this page.">
        Prices are kept apart from the proposal. Reviewers, notifications, search and AI never see them. Opening this page is recorded in the audit log.
        {!view.editable && " This proposal has been sent. Reopen it as a draft to change prices."}
      </Banner>

      <div className="flex flex-col gap-1 md:flex-row md:items-end md:justify-between">
        <div className="max-w-[72ch]">
          <h3 className="kw-section text-ink">Prices by version</h3>
          <p className="mt-1 text-body text-pretty text-ink-2">
            {priced === tiers.length ? `All ${tiers.length} versions have a price.` : `${priced} of ${tiers.length} versions have a price.`} Each version has line items, payment steps and an
            internal note. Payment steps always add up to the total.
          </p>
        </div>
      </div>
      <PricingTabs proposalId={view.proposalId} tiers={tiers} canEdit={view.canEdit} />

      <Section title="Comparison with prices" description="The comparison the client sees, with prices. Reviewers and AI get the same table without the price rows.">
        <ComparisonTable
          tiers={tiers.map((t) => ({ id: t.tierId, name: t.tierName, tagline: t.tagline, weeks: t.weeks, effort: t.effort, deliverables: t.deliverables }))}
          rows={view.comparison}
          caption="Comparison of versions with prices"
          extraRows={[
            {
              label: "Price",
              emphasis: true,
              cells: tiers.map((t) => (t.priced ? <MoneyText key={t.tierId} amount={t.totalMinor} currency={t.currency} /> : <span key={t.tierId} className="text-body font-semibold text-wait-ink">No price yet</span>)),
            },
            {
              label: "Payment schedule",
              cells: tiers.map((t) => (
                <ul key={t.tierId} className="space-y-0.5 text-ui text-ink-2">
                  {t.milestones.map((m) => (
                    <li key={m.id}>
                      {formatBp(m.percentBp)} · {m.label}
                    </li>
                  ))}
                </ul>
              )),
            },
          ]}
        />
      </Section>

      <Section title="Commercial terms" description="Add-ons, support and maintenance, what the price covers, costs the client pays directly, payment terms and price validity.">
        <CommercialTermsSheet proposalId={view.proposalId} terms={view.terms} canEdit={view.canEdit} />
      </Section>

      <Section title="Price changes from change requests" description="Changes to the agreed specification can change the price. Approved and waiting requests are listed here." contentClassName="p-0">
        <CrImpacts proposalId={view.proposalId} impacts={view.crImpacts} canEdit={view.canEdit} />
      </Section>

      <Section title="Pricing history" description="Every save, with the total at that time. Only people with pricing access see it." contentClassName="p-0">
        {view.history.length === 0 ? (
          <p className="p-5 text-ui text-ink-2">No prices saved yet. Each save appears here with its total.</p>
        ) : (
          <ol className="divide-y divide-line">
            {view.history.map((h) => (
              <li key={h.id} className="flex flex-col gap-0.5 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <span className="flex items-start gap-2.5 text-body">
                  <UserAvatar name={h.actorName} size="xs" className="mt-0.5" />
                  <span>
                  {h.actorName} {HISTORY_LABEL[h.kind] ?? "changed"} {h.label}
                  {h.totalMinor !== null && h.kind !== "cr_impact.cleared" && h.kind !== "terms.saved" && (
                    <>
                      {" "}
                      · <MoneyText amount={h.totalMinor} currency={h.currency} signDisplay={h.kind === "cr_impact.saved" ? "exceptZero" : "auto"} />
                    </>
                  )}
                  </span>
                </span>
                <DateTimeText value={h.at} timeZone={actor.timezone} format="relative" className="shrink-0 pl-9 text-meta text-ink-2 sm:pl-0" />
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}
