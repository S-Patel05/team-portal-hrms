import { notFound } from "next/navigation";
import { Banner } from "@/components/shell/banner";
import { requirePageActor } from "@/platform/authz";
import { loadProposal } from "@/modules/proposals/page-data";
// The ONLY app route allowed to import the pricing module (ESLint pricing boundary).
import { PricingWorkspace } from "@/modules/pricing/components/pricing-workspace";

export const metadata = { title: "Pricing" };
export const dynamic = "force-dynamic";

export default async function ProposalPricingPage({ params }: { params: Promise<{ id: string; proposalId: string }> }) {
  const actor = await requirePageActor();
  const { proposalId } = await params;
  // pricing.view or nothing: non-holders get the same 404 as a missing page
  if (!actor.permissions.has("pricing.view")) notFound();
  const p = await loadProposal(actor, proposalId);
  return (
    <div className="space-y-5">
      {!p.setup.includePricing && (
        <Banner tone="info" title={`Client copies of this ${p.setup.docKind === "brief" ? "brief" : "proposal"} show no prices.`}>
          {p.setup.lockedReason
            ? "Prices set here stay internal, in manager copies only. It was issued without prices, so a priced client copy needs a new client document with prices turned on."
            : "Prices set here stay internal, in manager copies only. To share priced copies, turn on prices in Versions and setup before you mark it ready."}
        </Banner>
      )}
      <PricingWorkspace actor={actor} proposalId={proposalId} />
    </div>
  );
}
