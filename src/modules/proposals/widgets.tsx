import Link from "next/link";
import { fmtListDay } from "@/platform/time/display";
import type { DashboardWidget } from "@/platform/dashboard";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StateGlyph } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { PROPOSAL_STATUS_LABEL, PROPOSAL_STATUS_TONE } from "./model";

const fmtDue = (iso: string, tz: string) => fmtListDay(iso, tz);

/** Module "proposals" dashboard widgets (async server components). Money-free. Owner: PROPOSALS. */
export const widgets: DashboardWidget[] = [
  {
    id: "proposals.reviews",
    title: "Proposal reviews",
    order: 340,
    size: "sm",
    permission: "proposals.read",
    async render({ actor }) {
      const { listMyProposalReviews } = await import("./service");
      const open = await listMyProposalReviews(actor);
      return (
        <WidgetFrame title="Proposal reviews" description={open.length ? `${open.length} waiting on your feasibility check` : undefined}>
          {open.length === 0 ? (
            <EmptyState compact piece="lower" title="No proposals waiting on your feasibility check." description="Reviews assigned to you appear here with their due date." />
          ) : (
            <Ledger>
              {open.slice(0, 3).map((r) => (
                <LedgerRow
                  key={r.reviewId}
                  lines={2}
                  label={
                    <Link href={`/projects/${r.projectId}/proposals/${r.proposalId}/review`} className="block truncate rounded-xs text-body text-ink fine:hover:underline">
                      {r.title}
                    </Link>
                  }
                  meta={`${r.projectCode} · due ${fmtDue(r.dueAt, actor.timezone)}`}
                  state={
                    r.overdue ? (
                      <span className="inline-flex items-center gap-1.5 text-cell text-bad">
                        <StateGlyph shape="slash" color="bad" size={8} />
                        Overdue
                      </span>
                    ) : undefined
                  }
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
  {
    id: "proposals.active",
    title: "Proposals in flight",
    order: 345,
    size: "md",
    permission: "proposals.manage",
    async render({ actor }) {
      const { listActiveProposals } = await import("./service");
      const rows = await listActiveProposals(actor, 5);
      return (
        <WidgetFrame title="Proposals in flight" count={rows.length ? `${rows.length} open` : undefined}>
          {rows.length === 0 ? (
            <EmptyState compact piece="lower" title="No open proposals." description="Start one from a project with an agreed specification." />
          ) : (
            <Ledger>
              {rows.map((r) => (
                <LedgerRow
                  key={r.id}
                  lines={2}
                  label={
                    <Link href={`/projects/${r.projectId}/proposals/${r.id}`} className="block truncate rounded-xs text-body text-ink fine:hover:underline">
                      {r.title}
                    </Link>
                  }
                  meta={<span className="tabular">{r.reference}</span>}
                  state={<StatusBadge tone={PROPOSAL_STATUS_TONE[r.status]}>{PROPOSAL_STATUS_LABEL[r.status]}</StatusBadge>}
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
