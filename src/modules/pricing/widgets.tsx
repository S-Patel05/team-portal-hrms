import Link from "next/link";
import type { DashboardWidget } from "@/platform/dashboard";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { WidgetFrame } from "@/components/shell/widget-frame";

/**
 * Module "pricing" dashboard widgets. Owner: PROPOSALS. Shown only to `pricing.view` holders
 * and shows COUNTS (tiers still unpriced), never amounts: dashboards are screenshotted.
 */
export const widgets: DashboardWidget[] = [
  {
    id: "pricing.todo",
    title: "Pricing to do",
    order: 346,
    size: "sm",
    permission: "pricing.view",
    async render({ actor }) {
      const { listActiveProposals } = await import("@/modules/proposals/service");
      const { unpricedTierCount } = await import("./service");
      const rows = await listActiveProposals(actor, 20);
      const counts = await unpricedTierCount(actor, rows.map((r) => ({ id: r.id, tierIds: r.tierIds })));
      const todo = rows.filter((r) => (counts.get(r.id) ?? 0) > 0);
      return (
        <WidgetFrame title="Pricing to do" count={todo.length ? `${todo.length} proposal${todo.length === 1 ? "" : "s"}` : undefined}>
          {todo.length === 0 ? (
            <EmptyState compact piece="upper" title="Every open proposal has a price on each tier." description="Proposals with an unpriced tier appear here." />
          ) : (
            <Ledger>
              {todo.slice(0, 4).map((r) => (
                <LedgerRow
                  key={r.id}
                  lines={2}
                  label={
                    <Link href={`/projects/${r.projectId}/proposals/${r.id}/pricing`} className="block truncate rounded-xs text-body text-ink fine:hover:underline">
                      {r.title}
                    </Link>
                  }
                  meta={`${counts.get(r.id)} tier${counts.get(r.id) === 1 ? "" : "s"} without a price`}
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
