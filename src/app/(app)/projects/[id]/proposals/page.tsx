import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shell/empty-state";
import { FileBadge, FileText } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { projectOr404 } from "@/modules/clients/page-guard";
import { getProject } from "@/modules/clients/service";
import { listBaselinedSpecs, listProposals } from "@/modules/proposals/service";
import { PROPOSAL_STATUS_LABEL, PROPOSAL_STATUS_TONE, formatDays, setupLabel } from "@/modules/proposals/model";
import { CreateClientDocumentDialog } from "@/modules/proposals/components/create-proposal";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { versionWord } from "@/modules/specs/components/words";

export const metadata = { title: "Briefs and proposals" };
export const dynamic = "force-dynamic";

export default async function ProposalsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const manage = can(actor, "proposals.manage") && !actor.readOnly;
  const [{ project }, proposals, specs] = await projectOr404(id, () =>
    Promise.all([getProject(actor, id), listProposals(actor, id), manage ? listBaselinedSpecs(actor, id) : Promise.resolve([])]),
  );

  const create =
    manage && specs.length > 0 ? (
      <CreateClientDocumentDialog
        projectId={id}
        projectName={project.name}
        specs={specs}
        trigger={
          <Button variant="node" size="lg" className="hidden md:inline-flex">
            New client document
          </Button>
        }
      />
    ) : null;

  const open = proposals.filter((p) => p.status === "draft" || p.status === "in_review").length;
  const sent = proposals.filter((p) => p.status === "sent" || p.status === "ready").length;
  const reviews = proposals.reduce((n, p) => n + p.openReviews, 0);
  const standfirst =
    proposals.length === 0
      ? "Nothing drafted yet. Every brief and proposal is built on an agreed version of the specification, so its scope cannot move underneath it."
      : `${proposals.length === 1 ? "1 client document" : `${proposals.length} client documents`}: ${open} being drafted${sent ? `, ${sent} ready or with the client` : ""}${reviews ? `, ${reviews === 1 ? "1 review" : `${reviews} reviews`} open` : ""}.`;

  return (
    <div className="space-y-5">
      <ProjectLive projectId={id} types={["proposal.changed"]} />
      <div className="kw-settle flex flex-col gap-3 md:flex-row md:items-end md:justify-between" style={{ "--i": 1 } as React.CSSProperties}>
        <div className="max-w-[72ch]">
          <h2 className="kw-sub text-ink">Briefs and proposals</h2>
          <p className="mt-1 text-body text-pretty text-ink">{standfirst}</p>
        </div>
        {proposals.length > 0 && create}
      </div>
      {proposals.length === 0 ? (
        <EmptyState
          piece="lower"
          hue="gold"
          title={manage ? "No briefs or proposals yet" : "No briefs or proposals shared with you"}
          description={
            manage
              ? specs.length
                ? "Start from the agreed specification. Choose a brief or a proposal, one version or several, and whether client copies show prices."
                : "First agree a version of the specification with the client. Briefs and proposals are always built on an agreed version."
              : "When a manager asks you to review a brief or proposal, it appears here with the specification it is built on."
          }
          action={
            create ??
            (manage ? (
              <Button variant="outline" asChild>
                <Link href={`/projects/${id}/specs`}>Open specifications</Link>
              </Button>
            ) : undefined)
          }
        />
      ) : (
        <Section index={2} contentClassName="p-0">
          <ul className="divide-y divide-line">
            {proposals.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/projects/${id}/proposals/${p.id}`}
                  className="group grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-4 transition-colors duration-(--dur-hover) fine:hover:bg-raised sm:grid-cols-[auto_minmax(0,1fr)_auto] md:px-5"
                >
                  <AreaTile icon={p.setup.docKind === "brief" ? FileText : FileBadge} hue="gold" size="sm" className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-row text-ink">{p.title}</span>
                      <span className="tabular text-meta text-ink-2">{p.reference}</span>
                    </span>
                    <span className="mt-0.5 block text-body text-pretty text-ink-2">
                      {setupLabel(p.setup)}. Built on the agreed {versionWord(p.baselineLabel)}.{p.stale ? " A newer version is agreed." : ""}
                      {p.openReviews > 0 ? ` ${p.openReviews === 1 ? "1 review is" : `${p.openReviews} reviews are`} open.` : ""}
                    </span>
                    {p.tiers.length > 0 && (
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        {p.tiers.map((t) => (
                          <span key={t.name} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-meta text-ink-2">
                            <span className="font-semibold text-ink">{t.name}</span>
                            <span className="tabular">
                              {t.weeks} weeks · {formatDays(t.effortTenths)} person-days
                            </span>
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 sm:col-start-auto sm:flex-col sm:items-end sm:self-center">
                    <StatusBadge tone={PROPOSAL_STATUS_TONE[p.status]}>{PROPOSAL_STATUS_LABEL[p.status]}</StatusBadge>
                    <span className="text-meta text-ink-2">
                      Updated <DateTimeText value={p.updatedAt} timeZone={actor.timezone} format="relative" />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
