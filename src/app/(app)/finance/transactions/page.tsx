import Link from "next/link";
import { loadRegion } from "@/modules/settings/region";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksToday } from "@/modules/finance/books-zone";
import { getLedgerLookups, listTransactions, listTransfers } from "@/modules/finance/ledger";
import { NewEntryButtons } from "@/modules/finance/components/ledger-client";
import { TxnList } from "@/modules/finance/components/txn-list";
import { FilterBar, FilterSelect } from "@/modules/finance/components/filter-bar";
import { Amount, dateLabel, FinanceTabs, baseMoney } from "@/modules/finance/components/ledger-ui";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Transactions" };

type SP = Promise<Record<string, string | undefined>>;

/** Every money movement in one place (FINX-05/06/07): filter, record, edit with history, delete with undo. */
export default async function TransactionsPage({ searchParams }: { searchParams: SP }) {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const sp = await searchParams;
  const today = await booksToday();
  const kind = sp.kind === "income" || sp.kind === "expense" || sp.kind === "transfer" ? (sp.kind as "income" | "expense" | "transfer") : null;
  const deleted = sp.show === "deleted";
  const limit = Math.min(Math.max(Number(sp.limit) || 60, 20), 1000);
  const filters = { accountId: sp.account || null, kind, categoryId: sp.category || null, clientId: sp.client || null, projectId: sp.project || null, from: sp.from || null, to: sp.to || null, q: sp.q || null, deleted };
  const [list, lookups, transfers] = await Promise.all([listTransactions(actor, { ...filters, limit }), getLedgerLookups(actor), listTransfers(actor, { limit: 6 })]);
  const canManage = can(actor, "finance.manage");
  const filtered = Object.entries(filters).some(([k, v]) => k !== "deleted" && v);
  const categories = [...lookups.incomeCategories.map((c) => ({ value: c.id, label: `${c.name} (in)` })), ...lookups.expenseCategories.map((c) => ({ value: c.id, label: `${c.name} (out)` }))];

  return (
    <div>
      <PageHeader
        title="Transactions"
        standfirst={`${list.total} ${deleted ? "deleted " : ""}${list.total === 1 ? "line" : "lines"}${filtered ? " match these filters" : ""} · ${usd(list.inUsd, { compact: true })} in and ${usd(list.outUsd, { compact: true })} out, transfers between accounts left out.`}
        tools={canManage ? <NewEntryButtons lookups={lookups} /> : undefined}
      />
      <FinanceTabs current="/finance/transactions" manage={can(actor, "finance.manage")} />

      <FilterBar action="/finance/transactions" q={sp.q} from={sp.from} to={sp.to} clearHref="/finance/transactions" active={filtered}>
        <FilterSelect name="account" label="Account" value={sp.account} options={lookups.accounts.map((a) => ({ value: a.id, label: a.name }))} all="All accounts" />
        <FilterSelect name="kind" label="Type" value={sp.kind} options={[{ value: "income", label: "Money in" }, { value: "expense", label: "Money out" }, { value: "transfer", label: "Transfers" }]} all="Everything" />
        <FilterSelect name="category" label="Category" value={sp.category} options={categories} all="Any category" />
        <FilterSelect name="client" label="Client" value={sp.client} options={lookups.clients.map((c) => ({ value: c.id, label: c.name }))} all="Any client" />
        <FilterSelect name="project" label="Project" value={sp.project} options={lookups.projects.map((p) => ({ value: p.id, label: p.name }))} all="Any project" />
      </FilterBar>

      <div className="space-y-5">
        <Section
          id="book"
          title={deleted ? "Deleted lines" : "Cash book"}
          count={list.rows.length < list.total ? `${list.rows.length} of ${list.total}` : list.total}
          actions={
            <Button asChild size="sm" variant="quiet">
              <Link href={deleted ? "/finance/transactions" : "/finance/transactions?show=deleted"}>{deleted ? "Back to the cash book" : "Deleted lines"}</Link>
            </Button>
          }
          contentClassName="p-0"
          index={1}
        >
          {list.rows.length === 0 ? (
            <div className="p-5">
              <EmptyState compact piece="upper" title={deleted ? "Nothing deleted." : filtered ? "Nothing matches these filters." : "No transactions yet."} description={deleted ? "Deleted lines stay here so they can be restored." : filtered ? "Clear a filter or widen the dates." : "Record money in or out, or let payroll and expenses post on their own."} />
            </div>
          ) : (
            <>
              <TxnList rows={list.rows} lookups={lookups} canManage={canManage} base={reportCurrency} />
              {list.rows.length < list.total && (
                <div className="border-t border-line px-5 py-3">
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/finance/transactions?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter((e): e is [string, string] => Boolean(e[1]))), limit: String(limit + 100) })}`}>Show 100 more</Link>
                  </Button>
                </div>
              )}
            </>
          )}
        </Section>

        <Section id="transfers" title="Recent transfers" description="Between company accounts, with the effective rate after fees." index={2}>
          {transfers.length === 0 ? (
            <p className="text-body text-ink-muted">No transfers yet.</p>
          ) : (
            <Ledger>
              {transfers.map((t) => (
                <LedgerRow
                  key={t.groupId}
                  lines={2}
                  label={<span className="text-ink">{t.fromName} → {t.toName}</span>}
                  meta={`${dateLabel(t.sentOn)}${t.effectiveRate ? ` · ${t.effectiveRate} ${t.receivedCurrency}/${t.sentCurrency}` : ""}${t.fee ? ` · fee ${t.sentCurrency} ${(t.fee / 100).toFixed(2)}` : ""}`}
                  value={<Amount minor={t.received} currency={t.receivedCurrency} />}
                />
              ))}
            </Ledger>
          )}
        </Section>
      </div>
      <p className="mt-4 text-cell text-ink-muted">Today is {dateLabel(today, { year: true, weekday: true })}. Amounts in {reportCurrency} use the rate on the day each line happened.</p>
    </div>
  );
}
