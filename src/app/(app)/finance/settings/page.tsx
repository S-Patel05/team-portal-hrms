import { requirePagePermission } from "@/platform/authz";
import { toMajorString } from "@/platform/money";
import { getFinanceSettings, getFinanceSettingsRow, listCategories, listVendors } from "@/modules/finance/service";
import { getLedgerLookups, listFinCategories } from "@/modules/finance/ledger";
import { NamedList, ThresholdForm } from "@/modules/finance/components/finance-settings";
import { CategoryButton, PayrollAccountsButton } from "@/modules/finance/components/ledger-client";
import { FinanceTabs, baseMoney } from "@/modules/finance/components/ledger-ui";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";

export const metadata = { title: "Finance settings" };

export default async function FinanceSettingsPage() {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePagePermission("finance.manage");
  const [settings, row, categories, vendors, finCats, lookups] = await Promise.all([
    getFinanceSettings(actor),
    getFinanceSettingsRow(),
    listCategories(actor, { includeArchived: true }),
    listVendors(actor, { includeArchived: true }),
    listFinCategories(actor),
    getLedgerLookups(actor),
  ]);
  const threshold = toMajorString(settings.approvalThreshold).replace(/\.00$/, "");
  const liveCats = categories.filter((c) => !c.archived).length;
  const liveVendors = vendors.filter((v) => !v.archived).length;
  const usdAcct = lookups.accounts.find((a) => a.id === row.payrollUsdAccountId);
  const pkrAcct = lookups.accounts.find((a) => a.id === row.payrollPkrAccountId);
  const region = await loadRegion();
  const payout = payoutCurrencyOf(region);
  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: "Finance", href: "/finance" }, { label: "Settings" }]}
        title="Finance settings"
        standfirst={`Only Super Admins see Finance. Expenses above ${region.baseCurrency} ${threshold} need a second Super Admin to approve · ${finCats.filter((c) => !c.archived).length} cash-book categories, ${liveCats} expense categories and ${liveVendors} vendors in use.`}
      />
      <FinanceTabs current="/finance/settings" />
      <div className="space-y-5">
        <Section id="payroll-accounts" title="Where payroll money moves" description="Funded payroll runs post into these accounts automatically." actions={<PayrollAccountsButton lookups={lookups} usdAccountId={row.payrollUsdAccountId} pkrAccountId={row.payrollPkrAccountId} />} index={1}>
          <Ledger>
            <LedgerRow label={`Payroll funds (${region.baseCurrency}) come from`} value={<span className="text-ink">{usdAcct?.name ?? `The first ${region.baseCurrency} bank account`}</span>} />
            <LedgerRow label="Salaries are paid from" value={<span className="text-ink">{pkrAcct?.name ?? `The first ${payout} bank account`}</span>} />
          </Ledger>
        </Section>
        <Section id="categories" title="Cash-book categories and budgets" count={`${finCats.filter((c) => !c.archived).length} in use`} description="The chart of accounts for money in and out. A monthly budget on a cost category is compared in Reports." actions={<CategoryButton />} index={2}>
          <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
            {(["income", "expense"] as const).map((k) => (
              <div key={k}>
                <h3 className="mt-2 mb-1 text-ui font-medium text-ink-muted">{k === "income" ? "Money in" : "Money out"}</h3>
                <Ledger>
                  {finCats
                    .filter((c) => c.kind === k)
                    .map((c) => (
                      <LedgerRow
                        key={c.id}
                        lines={c.description ? 2 : 1}
                        label={<span className={c.archived ? "text-ink-muted line-through" : "text-ink"}>{c.name}</span>}
                        meta={c.description ?? undefined}
                        state={c.system ? <StatusBadge tone="neutral" size="sm">Used by payroll or invoices</StatusBadge> : c.archived ? <StatusBadge tone="muted" size="sm">Archived</StatusBadge> : undefined}
                        value={c.monthlyBudgetUsd ? <span className="text-cell text-ink-2">{usd(c.monthlyBudgetUsd, { compact: true })}/mo</span> : undefined}
                        action={<CategoryButton c={c} />}
                      />
                    ))}
                </Ledger>
              </div>
            ))}
          </div>
        </Section>
        <Section id="approval" title="Expense approval" index={3}>
          <ThresholdForm initial={toMajorString(settings.approvalThreshold)} />
        </Section>
        <Section id="expense-categories" title="Expense categories" count={`${liveCats} in use`} description="Used on expense claims; each one posts to the cash-book category of the same name." index={4}>
          <NamedList kind="category" rows={categories.map((c) => ({ id: c.id, name: c.name, detail: c.description, archived: c.archived, count: c.count }))} />
        </Section>
        <Section id="vendors" title="Vendors" count={`${liveVendors} in use`} index={5}>
          <NamedList kind="vendor" rows={vendors.map((v) => ({ id: v.id, name: v.name, detail: v.website, archived: v.archived, count: v.count }))} />
        </Section>
      </div>
    </div>
  );
}
