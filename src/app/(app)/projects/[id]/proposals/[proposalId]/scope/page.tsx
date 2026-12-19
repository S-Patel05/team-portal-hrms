import { EmptyState } from "@/components/shell/empty-state";
import { versionWord } from "@/modules/specs/components/words";
import { requirePageActor } from "@/platform/authz";
import { loadProposal } from "@/modules/proposals/page-data";
import { ScopeMatrix } from "@/modules/proposals/components/scope-matrix";
import { OverheadButton } from "@/modules/proposals/components/overhead-button";

export const metadata = { title: "Scope and effort" };

export default async function ProposalScopePage({ params }: { params: Promise<{ id: string; proposalId: string }> }) {
  const actor = await requirePageActor();
  const { proposalId } = await params;
  const p = await loadProposal(actor, proposalId);
  const items = p.groups.reduce((n, g) => n + g.items.length, 0);
  const estimated = Object.keys(p.estimates).length;

  return (
    <div className="space-y-5">
      <div className="kw-settle flex flex-col gap-3 md:flex-row md:items-end md:justify-between" style={{ "--i": 1 } as React.CSSProperties}>
        <div className="max-w-[72ch]">
          <h3 className="kw-sub text-ink">Scope and effort</h3>
          <p className="mt-1 text-body text-ink-muted">
            {items} requirements from the agreed {versionWord(p.spec.baselineLabel)}, {estimated} with an estimate. Tick what each version includes. Estimate each requirement once, in person-days; every version that includes it uses the same figure. Withdrawn and won&apos;t-have items are left out.
          </p>
        </div>
        {p.caps.canEdit && <OverheadButton proposalId={p.id} />}
      </div>
      {p.groups.length === 0 ? (
        <EmptyState piece="lower" hue="gold" title="No requirements to scope" description="The agreed version has no active requirements. Add them to the specification and agree a new version." />
      ) : (
        <ScopeMatrix
          key={p.spec.versionId}
          proposalId={p.id}
          groups={p.groups}
          tiers={p.tiers.map((t) => ({ id: t.id, name: t.name, scopeBlockIds: t.scopeBlockIds, overheadTenths: t.overheadTenths }))}
          estimates={p.estimates}
          canEdit={p.caps.canEdit}
        />
      )}
    </div>
  );
}
