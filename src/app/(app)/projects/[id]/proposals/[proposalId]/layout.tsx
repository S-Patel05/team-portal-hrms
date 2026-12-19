import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, FileBadge, FileText } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import { Banner } from "@/components/shell/banner";
import { RouteLine, type RouteState, type RouteStation } from "@/components/shell/route-line";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { loadProposal } from "@/modules/proposals/page-data";
import { PROPOSAL_STATUS_LABEL, PROPOSAL_STATUS_TONE, setupLabel } from "@/modules/proposals/model";
import { ProposalNav, type ProposalNavItem } from "@/modules/proposals/components/proposal-nav";
import { ProposalActions } from "@/modules/proposals/components/proposal-actions";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { versionWord } from "@/modules/specs/components/words";

/**
 * One proposal: a header card (gold area tile, title, one sentence of where it stands, state marks, the
 * journey as a route line), then the section tabs. The Pricing section is listed only for `pricing.view` holders, and its
 * route re-checks.
 */
export default async function ProposalLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string; proposalId: string }> }) {
  const actor = await requirePageActor();
  const { id, proposalId } = await params;
  const p = await loadProposal(actor, proposalId);
  if (p.projectId !== id) notFound();
  const base = `/projects/${id}/proposals/${p.id}`;
  const openReviews = p.reviews.filter((r) => r.status === "assigned").length;
  const items: ProposalNavItem[] = [
    { label: "Overview", segment: "" },
    { label: "Scope and effort", segment: "scope" },
    { label: p.setup.versionsMode === "single" ? "Version and setup" : "Versions and setup", segment: "tiers" },
    { label: "Document", segment: "document" },
    { label: "Reviewer copy", segment: "review", badge: openReviews ? String(openReviews) : null },
    ...(p.caps.canViewPricing ? [{ label: "Pricing", segment: "pricing" }] : []),
  ];
  const blockingItems = p.readiness.filter((r) => r.blocking && !r.ok);
  const blocking = blockingItems.map((r) => r.label.toLowerCase());
  const noun = p.setup.docKind === "brief" ? "brief" : "proposal";

  const agreed = versionWord(p.spec.baselineLabel);
  // One sentence of where it stands (DIRECTION-V3 §10): "Built on the agreed version 3. 1 thing to do before it is ready: …"
  const standfirst = (() => {
    const versionsWord = p.setup.versionsMode === "single" ? "one version" : `${p.setup.versionCount} versions`;
    const parts: string[] = [`A ${noun} with ${versionsWord} ${p.setup.includePricing ? "and prices" : "and no prices"}, built on the agreed ${agreed}.`];
    if (p.status === "draft" || p.status === "in_review") {
      parts.push(
        blockingItems.length === 0
          ? "Everything needed to mark it ready is in place."
          : `${blockingItems.length === 1 ? "1 thing" : `${blockingItems.length} things`} to do before it is ready: ${blocking.join(", ")}.`,
      );
    } else if (p.status === "ready") parts.push("It is ready to send.");
    else if (p.status === "sent") parts.push("It is with the client.");
    else if (p.status === "accepted") parts.push("The client accepted it.");
    else if (p.status === "declined") parts.push("The client declined it.");
    else if (p.status === "archived") parts.push("It is archived.");
    return parts.join(" ");
  })();

  // The proposal's journey as one route line (DIRECTION-V3 §9): drafting, review, ready, sent, the client's answer.
  const order = ["draft", "in_review", "ready", "sent", "accepted"] as const;
  const at = p.status === "declined" ? 4 : order.indexOf(p.status as (typeof order)[number]);
  const st = (i: number): RouteState => (at > i ? "done" : at === i ? (i === 1 || i === 3 ? "wait" : "now") : "todo");
  const stations: RouteStation[] = [
    { key: "draft", name: "Drafting", when: at > 0 ? "Written" : "Being written", state: st(0) },
    { key: "review", name: "Team review", when: openReviews ? `${openReviews} open` : at > 1 ? "Done" : "Optional", state: at === 1 ? "wait" : st(1) },
    { key: "ready", name: "Ready", when: at > 2 ? "Checked" : "After the checks pass", state: st(2) },
    { key: "sent", name: "With the client", when: at === 3 ? "Waiting for their answer" : at > 3 ? "Sent" : "Not sent yet", state: st(3) },
    {
      key: "answer",
      name: p.status === "declined" ? "Declined" : "Accepted",
      when: p.status === "accepted" ? "The client said yes" : p.status === "declined" ? "The client said no" : "The client's answer",
      state: p.status === "accepted" ? "done" : p.status === "declined" ? "blocked" : "todo",
    },
  ];

  return (
    <div className="space-y-5">
      <ProjectLive projectId={id} types={["proposal.changed", "run.changed"]} />
      <Link
        href={`/projects/${id}/proposals`}
        className="inline-flex min-h-8 items-center gap-1 rounded-[8px] text-ui font-semibold text-ink-2 fine:hover:text-ink fine:hover:underline coarse:min-h-11"
      >
        <ChevronLeft className="size-4" aria-hidden /> All briefs and proposals
      </Link>
      <header className="kw-card kw-settle p-4 md:p-5" style={{ "--i": 1 } as React.CSSProperties}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 max-w-[72ch] gap-3.5">
            <AreaTile icon={FileBadge} hue="gold" className="hidden sm:inline-grid" />
            <div className="min-w-0">
              <h2 className="kw-head text-balance text-ink">{p.title}</h2>
              <p className="mt-1.5 text-body text-pretty text-ink">{standfirst}</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-meta text-ink-2">
                <StatusBadge tone={PROPOSAL_STATUS_TONE[p.status]} size="sm">
                  {PROPOSAL_STATUS_LABEL[p.status]}
                </StatusBadge>
                {p.spec.stale && (
                  <StatusBadge tone="wait" size="sm">
                    A newer version is agreed
                  </StatusBadge>
                )}
                <Link
                  href={`/projects/${id}/specs/${p.spec.documentId}?v=${p.spec.versionId}`}
                  className="inline-flex min-h-7 items-center gap-1 rounded-[6px] font-semibold text-action-ink fine:hover:underline coarse:min-h-10"
                >
                  <FileText className="size-3.5" aria-hidden /> Read the agreed {agreed}
                </Link>
                {p.validUntil && p.setup.docKind !== "brief" && (
                  <span>
                    Valid until <DateTimeText value={`${p.validUntil}T12:00:00Z`} timeZone={actor.timezone} format="date" />
                  </span>
                )}
                <span className="tabular" title="Reference">
                  {p.reference}
                </span>
              </div>
            </div>
          </div>
          {p.caps.canManage && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <ProposalActions
                proposalId={p.id}
                status={p.status}
                stale={p.spec.stale}
                newerBaselineLabel={p.spec.newerBaselineLabel}
                blockingReasons={blocking}
                tiers={p.tiers.map((t) => ({ id: t.id, name: t.name }))}
                hasClientDocument={Boolean(p.clientDocument)}
                setupText={setupLabel(p.setup)}
                docKind={p.setup.docKind}
              />
            </div>
          )}
        </div>
        {p.spec.stale && (
          <Banner tone="wait" title={`This ${noun} is still built on ${agreed}.`} className="mt-4">
            {p.caps.canEdit ? `Move it to ${versionWord(p.spec.newerBaselineLabel)} from the ••• menu, then check scope and prices again.` : "A manager needs to move it before it is sent."}
          </Banner>
        )}
        {p.status !== "archived" && (
          <div className="mt-5 border-t border-line pt-4">
            <RouteLine stations={stations} label={`Where this ${noun} is`} />
          </div>
        )}
      </header>
      <ProposalNav base={base} items={items} />
      <div>{children}</div>
    </div>
  );
}
