import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePagePermission, can } from "@/platform/authz";
import { getOrgChart } from "@/modules/org/service";
import { OrgChartView } from "@/modules/org/components/org-chart-view";

export const metadata = { title: "Org chart" };

export default async function OrgChartPage() {
  const actor = await requirePagePermission("people.read");
  const { roots, total, maxDepth } = await getOrgChart(actor);
  const levels = maxDepth + 1;
  return (
    <>
      <PageHeader
        title="Org chart"
        standfirst={total === 0 ? "No reporting lines yet. Set “Reports to” on employee records and the chart builds itself." : `Who reports to whom across the company: ${total} ${total === 1 ? "person" : "people"} over ${levels} ${levels === 1 ? "level" : "levels"}. Use the arrow keys to move through the chart.`}
        tools={
          <Button variant="outline" asChild>
            <Link href="/directory">Directory</Link>
          </Button>
        }
      />
      {roots.length === 0 ? (
        <EmptyState
          piece="node"
          title="No reporting lines yet."
          description="Set “Reports to” on employee records and the chart builds itself."
          action={
            can(actor, "people.manage") ? (
              <Button variant="outline" size="sm" asChild>
                <Link href="/people">Open people records</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <OrgChartView roots={roots} initialIso={new Date().toISOString()} viewerId={actor.employeeId} />
      )}
    </>
  );
}
