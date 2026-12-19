import Link from "next/link";
import { loadRegion } from "@/modules/settings/region";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksAsOfLabel } from "@/modules/finance/books-tz";
import { booksToday, booksZone } from "@/modules/finance/books-zone";
import { getFinanceOverview } from "@/modules/finance/reports";
import { getLedgerLookups } from "@/modules/finance/ledger";
import { AGING_BUCKETS, AGING_LABEL } from "@/modules/finance/ledger-math";
import { CashFlowChart } from "@/modules/finance/components/ledger-charts";
import { NewEntryButtons } from "@/modules/finance/components/ledger-client";
import { ACCOUNT_KIND_LABEL, Amount, dateLabel, FinanceTabs, fmt, InvoiceState, monthName, baseMoney } from "@/modules/finance/components/ledger-ui";
import { TableView } from "@/modules/finance/components/monthly-cost-table";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export const metadata = { title: "Finance" };

/** Finance overview for Super Admins (FINX-10): where the money is, what is coming in and going out, and what needs a decision. */
export default async function FinanceOverviewPage() {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const asOf = await booksToday();
  const booksTz = await booksZone();
  const [o, lookups] = await Promise.all([getFinanceOverview(actor, asOf), getLedgerLookups(actor)]);
  const canManage = can(actor, "finance.manage");
  const month = asOf.slice(0, 7);
  const net = o.thisMonth.inUsd - o.thisMonth.outUsd;
  const lastNet = o.thisMonth.lastMonthInUsd - o.thisMonth.lastMonthOutUsd;
  const agingMax = Math.max(1, ...AGING_BUCKETS.map((b) => o.receivables.aging[b]));
  const standfirst = o.accounts.length
    ? `${usd(o.cashUsd, { compact: true })} across ${o.accounts.length} ${o.accounts.length === 1 ? "account" : "accounts"}${o.runway.months !== null ? `, about ${Math.floor(o.runway.months)} months of runway at the recent burn` : ", and the company is not burning cash"}. ${o.receivables.overdueCount ? `${o.receivables.overdueCount} ${o.receivables.overdueCount === 1 ? "invoice is" : "invoices are"} overdue.` : "No invoice is overdue."} Books ${booksAsOfLabel(asOf, booksTz)}.`
    : "Add the company's bank accounts, wallets and cash to start the cash book.";

  return (
    <div>
      <PageHeader title="Finance" standfirst={standfirst} tools={canManage && o.accounts.length ? <NewEntryButtons lookups={lookups} /> : undefined} />
      <FinanceTabs current="/finance" manage={can(actor, "finance.manage")} />

      {o.accounts.length === 0 ? (
        <div data-tour="finance.cash">
        <EmptyState
          piece="upper"
          title="Start with the company's accounts"
          description="Add each bank account, wallet and cash box with its opening balance. Payroll, expenses, invoices and bills then post into them on their own."
          action={
            canManage ? (
              <Button asChild variant="node" size="sm">
                <Link href="/finance/accounts">Add accounts</Link>
              </Button>
            ) : undefined
          }
        />
        </div>
      ) : (
        <div className="space-y-5">
          {/* Hero: cash and this month, read as one sentence-sized strip. */}
          <section aria-labelledby="cash-title" data-tour="finance.cash" className="slab overflow-hidden">
            <div className="grid gap-0 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              <div className="border-b border-line px-5 py-5 lg:border-r lg:border-b-0">
                <h2 id="cash-title" className="text-ui font-medium text-ink-muted">
                  Cash across all accounts
                </h2>
                <p className="kw-figure mt-1 text-ink">{usd(o.cashUsd)}</p>
                <p className="mt-1 text-cell text-ink-muted">
                  In {reportCurrency} at today&apos;s rates{o.cashUnknown ? ` · ${o.cashUnknown} without a rate left out` : ""}
                </p>
                <dl className="mt-5 grid grid-cols-3 gap-3 sm:gap-4">
                  <div>
                    <dt className="text-cell text-ink-muted">In, this month</dt>
                    <dd className="tabular mt-0.5 text-row font-semibold text-ink sm:text-section">{usd(o.thisMonth.inUsd, { compact: true })}</dd>
                  </div>
                  <div>
                    <dt className="text-cell text-ink-muted">Out, this month</dt>
                    <dd className="tabular mt-0.5 text-row font-semibold text-ink sm:text-section">{usd(o.thisMonth.outUsd, { compact: true })}</dd>
                  </div>
                  <div>
                    <dt className="text-cell text-ink-muted">Runway</dt>
                    <dd className="tabular mt-0.5 text-row font-semibold text-ink sm:text-section">{o.runway.months === null ? "Not burning" : `${o.runway.months} months`}</dd>
                  </div>
                </dl>
                <p className="mt-3 text-cell text-ink-muted">
                  {monthName(month)} so far is {net >= 0 ? "up" : "down"} {usd(Math.abs(net), { compact: true })}. Last month closed {lastNet >= 0 ? "up" : "down"} {usd(Math.abs(lastNet), { compact: true })}
                  {o.runway.burnUsd > 0 ? `; the three-month average burn is ${usd(o.runway.burnUsd, { compact: true })}.` : "."}
                </p>
              </div>
              <div className="px-5 py-4">
                <h2 className="sr-only">Accounts</h2>
                <Ledger>
                  {o.accounts.map((a) => (
                    <LedgerRow
                      key={a.id}
                      href={`/finance/accounts/${a.id}`}
                      lines={2}
                      label={<span className="font-medium text-ink">{a.name}</span>}
                      meta={`${ACCOUNT_KIND_LABEL[a.kind]}${a.last4 ? ` ····${a.last4}` : ""}${a.balanceUsd !== null && a.currency !== reportCurrency ? ` · ≈ ${usd(a.balanceUsd, { compact: true })}` : ""}`}
                      value={<Amount minor={a.balance} currency={a.currency} className={cn(a.balance < 0 && "text-bad-ink")} />}
                    />
                  ))}
                </Ledger>
              </div>
            </div>
          </section>

          {o.alerts.length > 0 && (
            <Section id="alerts" title="Needs your attention" count={o.alerts.length} index={1}>
              <ul className="divide-y divide-line">
                {o.alerts.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                    <span className="flex min-w-0 items-start gap-2.5">
                      <StatusBadge tone={a.tone === "bad" ? "bad" : a.tone === "wait" ? "wait" : "info"} size="sm">
                        {a.tone === "bad" ? "Late" : a.tone === "wait" ? "Soon" : "Check"}
                      </StatusBadge>
                      <span className="text-body text-ink">{a.text}</span>
                    </span>
                    <Button asChild size="sm" variant="outline">
                      <Link href={a.href}>{a.action}</Link>
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:items-start">
            <Section
              id="flow"
              title={net >= 0 ? `${monthName(month, "short")} is ${usd(net, { compact: true })} ahead so far` : `${monthName(month, "short")} has spent ${usd(-net, { compact: true })} more than came in`}
              description="Money in and out each month, last six months."
              actions={
                <Button asChild size="sm" variant="quiet">
                  <Link href="/finance/reports">All reports</Link>
                </Button>
              }
              index={2}
            >
              <CashFlowChart flows={o.flows} currentMonth={month} />
              <TableView summary="Show as a table">
                <Table>
                  <caption className="sr-only">Money in and out per month, {reportCurrency}</caption>
                  <TableHeader>
                    <TableRow className="fine:hover:bg-transparent">
                      <TableHead className="pl-5">Month</TableHead>
                      <TableHead className="text-right">In</TableHead>
                      <TableHead className="text-right">Out</TableHead>
                      <TableHead className="pr-5 text-right">Net</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {o.flows.map((f) => (
                      <TableRow key={f.month} className="fine:hover:bg-transparent">
                        <TableCell className="pl-5">{monthName(f.month)}</TableCell>
                        <TableCell className="tabular text-right">{usd(f.inUsd)}</TableCell>
                        <TableCell className="tabular text-right">{usd(f.outUsd)}</TableCell>
                        <TableCell className="tabular pr-5 text-right font-medium">{usd(f.netUsd, { sign: true })}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableView>
            </Section>

            <Section
              id="receivables"
              title="Clients owe"
              count={usd(o.receivables.openUsd, { compact: true })}
              description={o.receivables.overdueUsd ? `${usd(o.receivables.overdueUsd, { compact: true })} of it is overdue; ${usd(o.receivables.dueSoonUsd, { compact: true })} falls due in the next two weeks.` : "Nothing overdue."}
              actions={
                <Button asChild size="sm" variant="quiet">
                  <Link href="/finance/invoices?state=unpaid">Invoices</Link>
                </Button>
              }
              index={3}
            >
              <dl className="space-y-2">
                {AGING_BUCKETS.map((b) => (
                  <div key={b} className="grid grid-cols-[9.5rem_minmax(0,1fr)_auto] items-center gap-3">
                    <dt className="text-cell text-ink-muted">{AGING_LABEL[b]}</dt>
                    <dd className="h-2 rounded-full bg-slab-2" aria-hidden>
                      <span className={cn("block h-full rounded-full", b === "current" ? "bg-chart-1" : b === "1-30" ? "bg-warn-dot" : "bg-bad-dot")} style={{ width: `${Math.round((o.receivables.aging[b] / agingMax) * 100)}%` }} />
                    </dd>
                    <dd className="tabular text-right text-cell text-ink">{usd(o.receivables.aging[b], { compact: true })}</dd>
                  </div>
                ))}
              </dl>
              {o.receivables.top.length > 0 && (
                <Ledger className="mt-4 border-t border-line">
                  {o.receivables.top.map((i) => (
                    <LedgerRow
                      key={i.id}
                      href={`/finance/invoices?invoice=${i.id}`}
                      lines={2}
                      label={<span className="text-ink">{i.clientName}</span>}
                      meta={`${i.number} · due ${dateLabel(i.dueOn)}`}
                      state={<InvoiceState state={i.state} daysLate={i.daysLate} />}
                      value={<Amount minor={i.balance} currency={i.currency} />}
                    />
                  ))}
                </Ledger>
              )}
            </Section>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
            <Section
              id="bills"
              title="Going out in the next 30 days"
              description="Bills with a due date, then recurring costs on their day."
              actions={
                <Button asChild size="sm" variant="quiet">
                  <Link href="/finance/bills">Bills</Link>
                </Button>
              }
              index={4}
            >
              {o.bills.overdue.length + o.bills.upcoming.length + o.bills.recurring.length === 0 ? (
                <p className="text-body text-ink-muted">Nothing due in the next 30 days.</p>
              ) : (
                <Ledger>
                  {[...o.bills.overdue, ...o.bills.upcoming].map((b) => (
                    <LedgerRow
                      key={b.id}
                      lines={2}
                      label={<span className="text-ink">{b.payee}</span>}
                      meta={`${b.description} · ${b.overdue ? `was due ${dateLabel(b.dueOn)}` : `due ${dateLabel(b.dueOn, { weekday: true })}`}`}
                      state={b.overdue ? <StatusBadge tone="bad" size="sm">Overdue</StatusBadge> : undefined}
                      value={<Amount minor={b.amount - b.paid} currency={b.currency} />}
                    />
                  ))}
                  {o.bills.recurring.slice(0, 6).map((r) => (
                    <LedgerRow key={r.id} lines={2} label={<span className="text-ink">{r.vendorName ?? r.description}</span>} meta={`${r.description} · recurring, ${dateLabel(r.dueOn, { weekday: true })}`} value={<Amount minor={r.amount} currency={r.currency} className="text-ink-2" />} />
                  ))}
                </Ledger>
              )}
            </Section>

            <Section
              id="retainers"
              title="Retainers"
              count={`${usd(o.retainers.mrrUsd, { compact: true })} a month`}
              description={`${o.retainers.active} active${o.retainers.renewing.length ? `, ${o.retainers.renewing.length} up for renewal` : ""}.`}
              actions={
                <Button asChild size="sm" variant="quiet">
                  <Link href="/finance/retainers">Retainers</Link>
                </Button>
              }
              index={5}
            >
              {o.retainers.renewing.length === 0 ? (
                <p className="text-body text-ink-muted">No retainer ends in its notice period.</p>
              ) : (
                <Ledger>
                  {o.retainers.renewing.map((r) => (
                    <LedgerRow
                      key={r.id}
                      lines={2}
                      href="/finance/retainers"
                      label={<span className="text-ink">{r.clientName}</span>}
                      meta={`${r.title} · ends ${dateLabel(r.endOn, { year: true })}`}
                      state={<StatusBadge tone="wait" size="sm">{r.renewsInDays !== null && r.renewsInDays < 0 ? "Ended" : `${r.renewsInDays} days left`}</StatusBadge>}
                      value={<span className="tabular">{fmt(r.monthly, r.currency)}/mo</span>}
                    />
                  ))}
                </Ledger>
              )}
            </Section>
          </div>
        </div>
      )}
    </div>
  );
}
