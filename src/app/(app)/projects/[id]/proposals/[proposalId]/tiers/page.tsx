import { Section } from "@/components/shell/section";
import { requirePageActor } from "@/platform/authz";
import { loadProposal } from "@/modules/proposals/page-data";
import { versionBounds } from "@/modules/proposals/model";
import { AddTierButton, ProposalMetaForm, TierForm } from "@/modules/proposals/components/tier-editor";
import { DocumentSetupForm } from "@/modules/proposals/components/document-setup-form";

export const metadata = { title: "Versions and setup" };

export default async function ProposalTiersPage({ params }: { params: Promise<{ id: string; proposalId: string }> }) {
  const actor = await requirePageActor();
  const { proposalId } = await params;
  const p = await loadProposal(actor, proposalId);
  const canEdit = p.caps.canEdit;
  const single = p.setup.versionsMode === "single";
  const min = versionBounds(p.setup.versionsMode).min;
  const noun = p.setup.docKind === "brief" ? "brief" : "proposal";

  return (
    <div className="space-y-5">
      <Section title={<StepTitle n={1} name="What you are making" />} description="Brief or proposal, how many versions, what they are called, and whether client copies show prices." index={2}>
        <DocumentSetupForm
          key={`${p.id}-${JSON.stringify(p.setup)}-${p.tiers.map((t) => t.name).join("|")}`}
          proposalId={p.id}
          setup={p.setup}
          versionNames={p.tiers.map((t) => t.name)}
          canManage={p.caps.canManage}
          canRunEngine={p.caps.canDraft}
          hasText={Boolean(p.narrative)}
          reference={p.reference}
        />
      </Section>
      <Section title={<StepTitle n={2} name="Cover" />} description={single || noun === "brief" ? `What the client sees on the cover of the ${noun}.` : `What the client sees on the cover of the ${noun}, and which version you recommend.`} index={3}>
        <ProposalMetaForm
          key={p.id}
          proposalId={p.id}
          title={p.title}
          validUntil={p.validUntil}
          recommendedTierId={p.recommendedTierId}
          tiers={p.tiers.map((t) => ({ id: t.id, name: t.name }))}
          canEdit={canEdit}
          single={single}
          brief={p.setup.docKind === "brief"}
        />
      </Section>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="max-w-[72ch]">
          <h3 className="kw-section text-ink">
            <StepTitle n={3} name={single ? "The version" : "The versions"} />
          </h3>
          <p className="mt-1 text-body text-pretty text-ink-2">
            {single ? "One scope of the specification" : `${p.tiers.length} scope options of the same specification`}, each with what it is for, what is delivered and the delivery phases. Clients see the names exactly as you type them. Choose what is in each version under Scope and effort.
          </p>
        </div>
        {canEdit && <AddTierButton proposalId={p.id} count={p.tiers.length} single={single} />}
      </div>
      <div className="space-y-5">
        {p.tiers.map((t, i) => (
          <TierForm key={`${t.id}-${t.name}-${t.tagline}`} tier={t} canEdit={canEdit} canRemove={p.tiers.length > min} index={4 + i} />
        ))}
      </div>
    </div>
  );
}

/** Named steps (DIRECTION-V3 §9 sheet: "Step 2 of 3 · Cover"); the number carries the order of setup. */
function StepTitle({ n, name }: { n: number; name: string }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-meta font-semibold text-ink-2">Step {n} of 3</span>
      <span>{name}</span>
    </span>
  );
}
