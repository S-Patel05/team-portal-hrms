import Link from "next/link";
import { loadRegion } from "@/modules/settings/region";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksToday } from "@/modules/finance/books-zone";
import { listAccounts } from "@/modules/finance/ledger";
import { daysBetween } from "@/modules/finance/ledger-math";
import { AccountMenu, AddAccountButton } from "@/modules/finance/components/ledger-client";
import { ACCOUNT_KIND_LABEL, Amount, dateLabel, FinanceTabs, baseMoney } from "@/modules/finance/components/ledger-ui";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { Section } from "@/components/shell/section";
import { cn } from "@/lib/utils";

export const metadata = { title: "Accounts" };

/** Company accounts with running balances and bank-check status (FINX-02, FINX-08). */
export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const { show } = await searchParams;
  const today = await booksToday();
  const all = await listAccounts(actor, { includeArchived: true, asOf: today });
  const active = all.filter((a) => !a.archived);
  const archived = all.filter((a) => a.archived);
  const canManage = can(actor, "finance.manage");
  const total = active.reduce((s, a) => s + (a.balanceUsd ?? 0), 0);
  const byCurrency = [...new Set(active.map((a) => a.currency))].map((c) => ({ c, sum: active.filter((a) => a.currency === c).reduce((s, a) => s + a.balance, 0) }));
  const list = show === "archived" ? archived : active;

  return (
    <div>
      <PageHeader
        title="Accounts"
        standfirst={active.length ? `${usd(total)} in ${active.length} ${active.length === 1 ? "account" : "accounts"}: ${byCurrency.map((x) => `${x.c} ${(x.sum / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`).join(" and ")}.` : "Bank accounts, wallets, cards and cash the company holds money in."}
        tools={canManage ? <AddAccountButton /> : undefined}
      />
      <FinanceTabs current="/finance/accounts" manage={can(actor, "finance.manage")} />
      {list.length === 0 ? (
        <EmptyState piece="upper" title={show === "archived" ? "No archived accounts." : "No accounts yet."} description="Add each bank account, wallet and cash box with its opening balance. Payroll, expenses, invoices and bills then post into them." />
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {list.map((a) => {
            const stale = a.kind !== "cash" && (!a.reconciledThrough || daysBetween(a.reconciledThrough, today) > 45);
            return (
              <li key={a.id} className="slab flex flex-col">
                <div className="flex items-start justify-between gap-3 px-5 pt-4">
                  <div className="min-w-0">
                    <h2 className="kw-sub truncate text-ink">
                      <Link href={`/finance/accounts/${a.id}`} className="fine:hover:underline">
                        {a.name}
                      </Link>
                    </h2>
                    <p className="text-cell text-ink-muted">
                      {ACCOUNT_KIND_LABEL[a.kind]}
                      {a.institution ? ` · ${a.institution}` : ""}
                      {a.last4 ? ` ····${a.last4}` : ""}
                      {a.country ? ` · ${a.country}` : ""}
                    </p>
                  </div>
                  <span className="rounded-sm bg-slab-2 px-1.5 py-0.5 text-micro font-semibold text-ink-2">{a.currency}</span>
                </div>
                <div className="px-5 pt-3">
                  <p className={cn("kw-figure-sm", a.balance < 0 ? "text-bad-ink" : "text-ink")}>
                    <Amount minor={a.balance} currency={a.currency} />
                  </p>
                  <p className="text-cell text-ink-muted">{a.currency !== reportCurrency ? (a.balanceUsd !== null ? `≈ ${usd(a.balanceUsd)} at ${Number(a.rate).toFixed(2)} per USD` : "No exchange rate yet") : "Balance today"}</p>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-line px-5 py-3 text-cell">
                  <div>
                    <dt className="text-ink-muted">In this month</dt>
                    <dd className="tabular text-ink">
                      <Amount minor={a.inThisMonth} currency={a.currency} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Out this month</dt>
                    <dd className="tabular text-ink">
                      <Amount minor={a.outThisMonth} currency={a.currency} />
                    </dd>
                  </div>
                </dl>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
                  <span className="flex flex-wrap gap-1.5">
                    {a.kind === "cash" ? (
                      <StatusBadge tone="muted" size="sm">Counted by hand</StatusBadge>
                    ) : stale ? (
                      <StatusBadge tone="wait" size="sm">{a.reconciledThrough ? `Checked to ${dateLabel(a.reconciledThrough)}` : "Never checked with the bank"}</StatusBadge>
                    ) : (
                      <StatusBadge tone="ok" size="sm">Checked to {dateLabel(a.reconciledThrough)}</StatusBadge>
                    )}
                    {a.unmatchedLines > 0 && <StatusBadge tone="info" size="sm">{a.unmatchedLines} to match</StatusBadge>}
                    {(a.isPayrollUsd || a.isPayrollPkr) && <StatusBadge tone="neutral" size="sm">{a.isPayrollUsd ? "Payroll is sent from here" : "Salaries are paid from here"}</StatusBadge>}
                  </span>
                  {canManage && <AccountMenu a={a} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {(archived.length > 0 || show === "archived") && (
        <Section variant="plain" className="mt-5">
          <Link href={show === "archived" ? "/finance/accounts" : "/finance/accounts?show=archived"} className="text-ui font-medium text-ink-2 underline-offset-4 fine:hover:underline">
            {show === "archived" ? "Back to active accounts" : `Show ${archived.length} archived ${archived.length === 1 ? "account" : "accounts"}`}
          </Link>
        </Section>
      )}
    </div>
  );
}
