import { requirePagePermission } from "@/platform/authz";
import { booksToday } from "@/modules/finance/books-zone";
import { formatMoney, sum } from "@/platform/money";
import { listCategories, listRecurring, listTeamsForFinance, listVendors } from "@/modules/finance/service";
import { RecurringView } from "@/modules/finance/components/recurring-view";
import { PageHeader } from "@/components/shell/page-header";
import { FinanceTabs } from "@/modules/finance/components/ledger-ui";
import { loadRegion } from "@/modules/settings/region";

export const metadata = { title: "Recurring expenses" };

export default async function RecurringPage() {
  const actor = await requirePagePermission("finance.manage");
  const [rows, categories, vendors, teams] = await Promise.all([listRecurring(actor), listCategories(actor), listVendors(actor), listTeamsForFinance(actor)]);
  const live = rows.filter((r) => !r.paused);
  const { baseCurrency } = await loadRegion();
  const usd = sum(live.filter((r) => r.amount.currency === baseCurrency).map((r) => r.amount), baseCurrency);
  const pkr = live.filter((r) => r.amount.currency !== baseCurrency).length;
  const standfirst = rows.length
    ? `${live.length} of ${rows.length} recurring ${rows.length === 1 ? "expense is" : "expenses are"} live · about ${baseCurrency} ${formatMoney(usd, { display: "none" })} a month${pkr ? ` plus ${pkr} in another currency` : ""}. Each is recorded on its day at 06:20 company time, once per month, even if the job runs again.`
    : "No recurring expenses yet. Fixed monthly costs are recorded automatically each day at 06:20 company time, once per month.";
  return (
    <div>
      <PageHeader breadcrumbs={[{ label: "Finance", href: "/finance" }, { label: "Recurring" }]} title="Recurring expenses" folio="Fixed monthly costs, recorded on their own" standfirst={standfirst} />
      <FinanceTabs current="/finance/recurring" />
      <RecurringView rows={rows} categories={categories.map((c) => ({ id: c.id, name: c.name }))} vendors={vendors.map((v) => ({ id: v.id, name: v.name }))} teams={teams} today={(await booksToday())} />
    </div>
  );
}
