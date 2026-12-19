import { loadRegion } from "@/modules/settings/region";
import { forbidden, notFound } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksToday } from "@/modules/finance/books-zone";
import { getLedgerLookups, listAccounts, listTransactions } from "@/modules/finance/ledger";
import { getReconciliation } from "@/modules/finance/statements";
import { NewEntryButtons, StatementLineActions, StatementTools } from "@/modules/finance/components/ledger-client";
import { TxnList } from "@/modules/finance/components/txn-list";
import { ACCOUNT_KIND_LABEL, Amount, dateLabel, Figure, FigureStrip, FinanceTabs, baseMoney } from "@/modules/finance/components/ledger-ui";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";

export const metadata = { title: "Account" };

const LINE_STATE = {
  unmatched: { word: "Not matched", tone: "wait" },
  matched: { word: "Matched", tone: "ok" },
  created: { word: "Recorded from the bank", tone: "ok" },
  ignored: { word: "Ignored", tone: "muted" },
} as const;

/** One account: its register, bank statement lines, matching and reconciliation (FINX-02, FINX-08). */
export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const today = await booksToday();
  const accounts = await listAccounts(actor, { includeArchived: true, asOf: today });
  const a = accounts.find((x) => x.id === id);
  if (!a) notFound();
  const [rec, txns, lookups] = await Promise.all([getReconciliation(actor, id), listTransactions(actor, { accountId: id, limit: 200 }), getLedgerLookups(actor)]);
  const canManage = can(actor, "finance.manage");
  const unmatched = rec.lines.filter((l) => l.status === "unmatched");
  const shown = [...unmatched, ...rec.lines.filter((l) => l.status !== "unmatched")].slice(0, 60);

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: "Finance", href: "/finance" }, { label: "Accounts", href: "/finance/accounts" }, { label: a.name }]}
        title={a.name}
        standfirst={`${ACCOUNT_KIND_LABEL[a.kind]}${a.institution ? ` at ${a.institution}` : ""}${a.last4 ? ` ending ${a.last4}` : ""}, held in ${a.currency}.${a.archived ? " Archived: kept for history, closed to new entries." : ""}`}
        tools={canManage && !a.archived ? <NewEntryButtons lookups={lookups} mobileNode={false} /> : undefined}
      />
      <FinanceTabs current="/finance/accounts" manage={can(actor, "finance.manage")} />

      <div className="space-y-5">
        <FigureStrip>
          <Figure label="Balance today" value={<Amount minor={a.balance} currency={a.currency} />} note={a.currency !== reportCurrency && a.balanceUsd !== null ? `≈ ${usd(a.balanceUsd)}` : `Opened with ${a.currency} ${(a.openingBalance / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} on ${dateLabel(a.openingDate, { year: true })}`} />
          <Figure label="In this month" value={<Amount minor={a.inThisMonth} currency={a.currency} />} />
          <Figure label="Out this month" value={<Amount minor={a.outThisMonth} currency={a.currency} />} />
          <Figure
            label="Checked with the bank"
            value={a.reconciledThrough ? dateLabel(a.reconciledThrough, { year: true }) : "Never"}
            note={rec.account.reconciledBalance !== null ? `Statement said ${a.currency} ${(rec.account.reconciledBalance / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}` : "Import a statement, then reconcile"}
            tone={a.reconciledThrough ? "good" : "wait"}
          />
        </FigureStrip>

        {a.kind !== "cash" && (
          <Section
            id="statement"
            title="Bank statement"
            count={rec.counts.unmatched ? `${rec.counts.unmatched} to match` : rec.lines.length ? "All matched" : undefined}
            description="Lines from the bank's CSV. Matched lines confirm the cash book; anything only the bank knows about can be recorded from its line."
            contentClassName="p-0"
            index={1}
          >
            {canManage && !a.archived && (
              <div className="border-b border-line px-5 py-3">
                <StatementTools accountId={a.id} currency={a.currency} lookups={lookups} defaultThrough={today} bookBalance={a.balance} />
              </div>
            )}
            {rec.lines.length === 0 ? (
              <div className="p-5">
                <EmptyState compact piece="upper" title="No statement imported yet." description="Download a CSV from your bank or wallet for any date range and import it here. Re-importing the same lines adds nothing." />
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {shown.map((l) => (
                  <li key={l.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3", l.status === "unmatched" && "bg-wait-bg/40")}>
                    <span className="tabular w-20 shrink-0 text-cell text-ink-muted">{dateLabel(l.postedOn)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body text-ink">{l.description}</span>
                      <span className="block truncate text-cell text-ink-muted">{l.transactionDescription ? `Cash book: ${l.transactionDescription}` : (l.reference ?? "")}</span>
                    </span>
                    <StatusBadge tone={LINE_STATE[l.status].tone} size="sm">
                      {LINE_STATE[l.status].word}
                    </StatusBadge>
                    <span className={cn("w-32 text-right font-medium", l.amount > 0 ? "text-ok-ink" : "text-ink")}>
                      <Amount minor={l.amount} currency={a.currency} sign />
                    </span>
                    {canManage && <StatementLineActions line={l} candidates={rec.unmatchedBook} lookups={lookups} payments={rec.payments[l.id]} />}
                  </li>
                ))}
              </ul>
            )}
            {rec.imports.length > 0 && (
              <p className="border-t border-line px-5 py-3 text-cell text-ink-muted">
                Last import: {rec.imports[0].filename}, {new Date(rec.imports[0].at).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" })} · {rec.imports[0].lines} new {rec.imports[0].lines === 1 ? "line" : "lines"}
                {rec.imports[0].duplicates ? `, ${rec.imports[0].duplicates} already imported` : ""}.
              </p>
            )}
          </Section>
        )}

        <Section id="register" title="Register" count={txns.total} description="Every line on this account, newest first." contentClassName="p-0" index={2}>
          {txns.rows.length === 0 ? (
            <div className="p-5">
              <EmptyState compact piece="upper" title="Nothing recorded on this account yet." description="Money in, money out and transfers appear here as they are recorded." />
            </div>
          ) : (
            <TxnList rows={txns.rows} lookups={lookups} canManage={canManage} base={reportCurrency} showAccount={false} />
          )}
        </Section>
      </div>
    </div>
  );
}
