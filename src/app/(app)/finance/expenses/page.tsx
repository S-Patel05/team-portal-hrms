import { Suspense } from "react";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can, hasAny } from "@/platform/authz/policy";
import { sum, toMajorString } from "@/platform/money";
import { booksToday } from "@/modules/finance/books-zone";
import { getFinanceSettings, listCategories, listExpenses, listTeamsForFinance, listVendors } from "@/modules/finance/service";
import { ExpensesView } from "@/modules/finance/components/expenses-view";
import { PageHeader } from "@/components/shell/page-header";
import { FinanceTabs } from "@/modules/finance/components/ledger-ui";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { KpiTile } from "@/components/shell/stat-card";
import { MoneyText } from "@/components/shell/money-text";
import { CalendarDays, Clock3, FileWarning } from "lucide-react";
import { moneyCode } from "@/modules/payroll/components/format";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";

export const metadata = { title: "Expenses" };

export default async function ExpensesPage() {
  const actor = await requirePageActor();
  if (!hasAny(actor, ["finance.view", "expenses.manage", "expenses.approve"])) forbidden();
  const [rows, categories, vendors, teams, settings] = await Promise.all([
    listExpenses(actor),
    listCategories(actor),
    listVendors(actor),
    listTeamsForFinance(actor),
    getFinanceSettings(actor),
  ]);
  const today = await booksToday();
  const month = today.slice(0, 7);
  const counted = rows.filter((r) => r.status === "approved" || r.status === "recorded");
  const thisMonth = counted.filter((r) => r.incurredOn.startsWith(month));
  const pending = rows.filter((r) => r.status === "pending_approval");
  const noReceipt = counted.filter((r) => !r.hasReceipt).length;
  const canManage = can(actor, "expenses.manage");
  const threshold = toMajorString(settings.approvalThreshold).replace(/\.00$/, "");
  const region = await loadRegion();
  const base = region.baseCurrency;
  const payout = payoutCurrencyOf(region);
  const monthUsd = sum(thisMonth.map((r) => r.usd), base);
  const standfirst =
    rows.length === 0
      ? `No expenses yet. Finance staff record company spend here with its receipt; above ${base} ${threshold} it goes to an approver first.`
      : `Company spend with receipts, in the original currency and converted at the day’s rate. Anything above ${base} ${threshold} goes to an approver first.`;

  return (
    <div>
      <PageHeader
        breadcrumbs={can(actor, "finance.view") ? [{ label: "Finance", href: "/finance" }, { label: "Expenses" }] : undefined}
        title="Expenses"
        standfirst={standfirst}
      />
      {can(actor, "finance.view") && <FinanceTabs current="/finance/expenses" manage={can(actor, "finance.manage")} />}
      {rows.length === 0 && !canManage ? (
        <EmptyState piece="upper" title="No expenses yet." description="Finance staff record company spend here with its receipt. Once something is recorded, it appears here with its state." />
      ) : (
        <>
        {rows.length > 0 && (
          <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <KpiTile icon={CalendarDays} label="This month so far" value={<MoneyText value={monthUsd} />} hint={`${thisMonth.length} ${thisMonth.length === 1 ? "expense" : "expenses"} ${payout !== base ? ` · ${moneyCode(sum(thisMonth.map((r) => r.pkr), payout))}` : ""}`} />
            <KpiTile icon={Clock3} label="Waiting for approval" value={pending.length} tone={pending.length ? "attention" : "default"} hint={pending.length ? `Above ${base} ${threshold} needs an approver` : "Nothing waiting"} />
            <KpiTile icon={FileWarning} label="Without a receipt" value={noReceipt} tone={noReceipt ? "attention" : "default"} hint={noReceipt ? "Attach one from the row" : "Every expense has one"} />
          </div>
        )}
        <Section title="All expenses" count={rows.length ? `${rows.length}` : undefined} variant="plain" index={1}>
          <Suspense>
            <ExpensesView rows={rows} categories={categories.map((c) => ({ id: c.id, name: c.name }))} vendors={vendors.map((v) => ({ id: v.id, name: v.name }))} teams={teams} canManage={canManage} threshold={threshold} today={today} />
          </Suspense>
        </Section>
        </>
      )}
    </div>
  );
}
