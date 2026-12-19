import type { DashboardWidget } from "@/platform/dashboard";
import { money } from "@/platform/money";
import { Ledger } from "@/components/shell/ledger";
import { MoneyText } from "@/components/shell/money-text";
import { StatCard } from "@/components/shell/stat-card";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { getFinanceDashboard } from "./service";

/** Module "finance" dashboard widgets (FIN-04 summary): figure rows, never tiles. Owner: PAYROLL. */
export const widgets: DashboardWidget[] = [
  {
    id: "finance.month",
    title: "Finance this month",
    order: 160,
    size: "sm",
    permission: "finance.view",
    async render({ actor }) {
      const d = await getFinanceDashboard(actor, { months: 3 });
      const current = d.months[d.months.length - 1];
      const prev = d.months[d.months.length - 2];
      return (
        <WidgetFrame title="Finance this month" more={{ href: "/finance", label: "Finance" }}>
          <Ledger>
            <StatCard label="Expenses" hint="so far this month" value={<MoneyText showCode value={money(current.expensesUsd, d.currency)} />} />
            <StatCard label="Last month’s payroll" hint={`gross, ${d.currency}`} value={<MoneyText showCode value={money(prev?.payrollUsd ?? 0, d.currency)} />} />
            <StatCard label="Awaiting approval" hint={d.pendingApprovals ? "expenses in the inbox" : "none waiting"} value={d.pendingApprovals} href={d.pendingApprovals ? "/approvals" : undefined} tone={d.pendingApprovals ? "attention" : "default"} />
          </Ledger>
        </WidgetFrame>
      );
    },
  },
];
