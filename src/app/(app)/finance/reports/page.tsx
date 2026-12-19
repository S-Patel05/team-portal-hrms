import Link from "next/link";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksToday } from "@/modules/finance/books-zone";
import { getFinanceReports, type CategoryLine } from "@/modules/finance/reports";
import { CashFlowChart, PayrollTrendChart } from "@/modules/finance/components/ledger-charts";
import { FinanceTabs, monthName, baseMoney } from "@/modules/finance/components/ledger-ui";
import { TableView } from "@/modules/finance/components/monthly-cost-table";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";
import { fmtMoneyCode } from "@/platform/money/display";
import { money } from "@/platform/money";

export const metadata = { title: "Finance reports" };

const RANGES = [3, 6, 12, 24] as const;
const EXPORTS = [
  ["transactions", "Every transaction"],
  ["cashflow", "Cash flow by month"],
  ["pnl", "Profit and loss by month"],
  ["invoices", "Invoices"],
  ["clients", "Revenue by client"],
] as const;

/** Reports (FINX-09): cash flow, profit and loss, revenue by client and project, expense breakdown, payroll trend, runway, budgets; CSV/XLSX export. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ months?: string }> }) {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const { months: raw } = await searchParams;
  const months = RANGES.find((r) => String(r) === raw) ?? 12;
  const asOf = await booksToday();
  const payout = payoutCurrencyOf(await loadRegion());
  const r = await getFinanceReports(actor, { months, asOf });
  const current = asOf.slice(0, 7);
  const income = r.income.reduce((s, l) => s + l.usd, 0);
  const expense = r.expense.reduce((s, l) => s + l.usd, 0);
  const revenueTotal = r.retainerVsProject.retainerUsd + r.retainerVsProject.projectUsd + r.retainerVsProject.otherUsd;
  const expMax = Math.max(1, ...r.expense.map((l) => l.usd));
  const best = [...r.flows].sort((a, b) => b.netUsd - a.netUsd)[0];
  // A clean company has nothing to chart yet: say so instead of drawing zeros (and "the strongest month, USD 0").
  const noData = r.flows.every((f) => f.inUsd === 0 && f.outUsd === 0 && f.invoicedUsd === 0 && f.payrollUsd === 0);
  const exportHref = (d: string, f: string) => `/api/finance/reports/export?dataset=${d}&format=${f}&from=${r.from}&to=${r.to}`;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

  return (
    <div>
      <PageHeader
        title="Reports"
        standfirst={noData ? `Cash flow, profit and loss, revenue by client and runway, in ${reportCurrency} at the rate on the day.` : `${monthName(r.months[0])} to ${monthName(r.months[r.months.length - 1])}: ${usd(income, { compact: true })} in, ${usd(expense, { compact: true })} out, ${r.totals.netUsd >= 0 ? "a profit" : "a loss"} of ${usd(Math.abs(r.totals.netUsd), { compact: true })} on a cash basis. All figures in ${reportCurrency} at the rate on the day.`}
        tools={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">Export</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel className="text-cell font-normal text-ink-muted">
                {r.from} to {r.to} · no bank numbers
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {EXPORTS.map(([k, label]) => (
                <div key={k}>
                  <DropdownMenuItem asChild>
                    <a href={exportHref(k, "xlsx")}>{label} · Excel</a>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <a href={exportHref(k, "csv")}>{label} · CSV</a>
                  </DropdownMenuItem>
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <FinanceTabs current="/finance/reports" manage={can(actor, "finance.manage")} />

      <nav aria-label="Date range" className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="inline-flex gap-0.5 rounded-lg bg-slab-2 p-1">
          {RANGES.map((m) => (
            <Link
              key={m}
              href={m === 12 ? "/finance/reports" : `/finance/reports?months=${m}`}
              aria-current={m === months ? "page" : undefined}
              className={cn(
                "inline-flex h-8 items-center rounded-md px-3 text-ui font-medium transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring coarse:h-11",
                m === months ? "bg-slab text-ink shadow-xs" : "text-ink-muted fine:hover:text-ink",
              )}
            >
              {m} months
            </Link>
          ))}
        </div>
        <Link href="/finance/costs" className="text-cell text-ink-2 underline-offset-4 fine:hover:underline">
          Payroll and expense costs by team, and the FX history
        </Link>
      </nav>

      {noData ? (
        <EmptyState
          piece="upper"
          title="Nothing to report yet."
          description="Reports fill in as money moves through your accounts. Start by adding the company's accounts."
          action={
            can(actor, "finance.manage") ? (
              <Button asChild variant="outline">
                <Link href="/finance/accounts">Add accounts</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          <Section id="cashflow" title={best && best.netUsd !== 0 ? `${monthName(best.month)} was the strongest month, ${usd(best.netUsd, { compact: true, sign: true })}` : "Cash flow"} description="Money in and out each month. Transfers between company accounts are left out." index={1}>
            <CashFlowChart flows={r.flows} currentMonth={current} height={240} />
            <TableView summary="Show cash flow as a table">
              <Table>
                <caption className="sr-only">Cash flow per month, {reportCurrency}</caption>
                <TableHeader>
                  <TableRow className="fine:hover:bg-transparent">
                    <TableHead className="pl-5">Month</TableHead>
                    <TableHead className="text-right">In</TableHead>
                    <TableHead className="text-right">Out</TableHead>
                    <TableHead className="text-right">Net</TableHead>
                    <TableHead className="pr-5 text-right">Invoiced</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.flows.map((f) => (
                    <TableRow key={f.month} className="fine:hover:bg-transparent">
                      <TableCell className="pl-5">{monthName(f.month)}</TableCell>
                      <TableCell className="tabular text-right">{usd(f.inUsd)}</TableCell>
                      <TableCell className="tabular text-right">{usd(f.outUsd)}</TableCell>
                      <TableCell className="tabular text-right font-medium">{usd(f.netUsd, { sign: true })}</TableCell>
                      <TableCell className="tabular pr-5 text-right text-ink-muted">{usd(f.invoicedUsd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow className="fine:hover:bg-transparent">
                    <TableCell className="pl-5 font-semibold">Total</TableCell>
                    <TableCell className="tabular text-right font-semibold">{usd(r.totals.inUsd)}</TableCell>
                    <TableCell className="tabular text-right font-semibold">{usd(r.totals.outUsd)}</TableCell>
                    <TableCell className="tabular text-right font-semibold">{usd(r.totals.netUsd, { sign: true })}</TableCell>
                    <TableCell className="tabular pr-5 text-right font-semibold">{usd(r.totals.invoicedUsd)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </TableView>
          </Section>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 xl:items-start">
            <Section id="pnl" title="Profit and loss" description="Cash basis: income when received, costs when paid." contentClassName="p-0" index={2}>
              <PnlTable title="Income" lines={r.income} total={income} usd={usd} currency={reportCurrency} />
              <PnlTable title="Costs" lines={r.expense} total={expense} usd={usd} currency={reportCurrency} />
              <div className="flex items-center justify-between border-t-2 border-line-strong px-5 py-3">
                <span className="text-body font-semibold text-ink">{r.totals.netUsd >= 0 ? "Profit" : "Loss"}</span>
                <span className={cn("tabular text-body font-semibold", r.totals.netUsd >= 0 ? "text-ok-ink" : "text-bad-ink")}>{usd(r.totals.netUsd, { sign: true })}</span>
              </div>
            </Section>

            <div className="space-y-5">
              <Section id="mix" title={`${pct(r.retainerVsProject.retainerUsd, revenueTotal)}% of revenue came from retainers`} description="Retainers against project and milestone work." index={3}>
                <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                  <span className="rounded-l-full bg-chart-1" style={{ width: `${pct(r.retainerVsProject.retainerUsd, revenueTotal)}%` }} />
                  <span className="bg-chart-2" style={{ width: `${pct(r.retainerVsProject.projectUsd, revenueTotal)}%` }} />
                  <span className="flex-1 rounded-r-full bg-slab-2" />
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-3 text-cell">
                  {[
                    ["Retainers", r.retainerVsProject.retainerUsd, "bg-chart-1"],
                    ["Projects and milestones", r.retainerVsProject.projectUsd, "bg-chart-2"],
                    ["Other income", r.retainerVsProject.otherUsd, "bg-slab-2"],
                  ].map(([label, v, c]) => (
                    <div key={label as string}>
                      <dt className="flex items-center gap-1.5 text-ink-muted">
                        <span className={cn("size-2.5 rounded-[3px]", c as string)} />
                        {label}
                      </dt>
                      <dd className="tabular font-medium text-ink">{usd(v as number, { compact: true })}</dd>
                    </div>
                  ))}
                </dl>
              </Section>

              <Section id="runway" title={r.runway.months === null ? "The company is not burning cash" : `About ${Math.floor(r.runway.months)} months of runway`} description="Cash today divided by the average net spend of the last three complete months." index={4}>
                <dl className="grid grid-cols-3 gap-3 text-cell">
                  <div>
                    <dt className="text-ink-muted">Cash today</dt>
                    <dd className="tabular text-body font-semibold text-ink">{usd(r.runway.cashUsd, { compact: true })}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Average burn</dt>
                    <dd className="tabular text-body font-semibold text-ink">{r.runway.burnUsd > 0 ? `${usd(r.runway.burnUsd, { compact: true })}/mo` : "None"}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Runway</dt>
                    <dd className="tabular text-body font-semibold text-ink">{r.runway.months === null ? "Not burning" : `${r.runway.months} months`}</dd>
                  </div>
                </dl>
              </Section>
            </div>
          </div>

          <div className="space-y-5">
            <Section id="clients" title="Revenue by client" description="Money received, split into retainer and project work, less costs tagged to the client." contentClassName="p-0" index={5}>
              <PartyTable rows={r.byClient} usd={usd} />
            </Section>
            <Section id="projects" title="Revenue by project" description="Received and spent on each project, where tagged." contentClassName="p-0" index={6}>
              <PartyTable rows={r.byProject} project usd={usd} />
            </Section>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:items-start">
            <Section id="payroll" title="Payroll cost" description={`${usd(r.totals.payrollUsd, { compact: true })} over the period, ${pct(r.totals.payrollUsd, expense)}% of all costs.`} index={7}>
              <PayrollTrendChart points={r.payroll} currentMonth={current} />
              <TableView summary="Show payroll as a table">
                <Table>
                  <caption className="sr-only">Payroll cost per month</caption>
                  <TableHeader>
                    <TableRow className="fine:hover:bg-transparent">
                      <TableHead className="pl-5">Month</TableHead>
                      <TableHead className="text-right">{reportCurrency}</TableHead>
                      <TableHead className="pr-5 text-right">{payout} paid out</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.payroll.map((p) => (
                      <TableRow key={p.month} className="fine:hover:bg-transparent">
                        <TableCell className="pl-5">{monthName(p.month)}</TableCell>
                        <TableCell className="tabular text-right">{usd(p.usd)}</TableCell>
                        <TableCell className="tabular pr-5 text-right">{fmtMoneyCode(money(p.pkr, payout))}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableView>
            </Section>

            <Section id="breakdown" title="Where the money went" description="Costs by category over the period." index={8}>
              <ul className="space-y-2.5">
                {r.expense.map((l) => (
                  <li key={l.name} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-3">
                    <span className="truncate text-cell text-ink">{l.name}</span>
                    <span className="h-2 rounded-full bg-slab-2" aria-hidden>
                      <span className="block h-full rounded-full bg-chart-2" style={{ width: `${Math.max(1, Math.round((l.usd / expMax) * 100))}%` }} />
                    </span>
                    <span className="tabular text-right text-cell text-ink">
                      {usd(l.usd, { compact: true })} <span className="text-ink-muted">{pct(l.usd, expense)}%</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          </div>

          <Section
            id="budgets"
            title={`Budgets for ${monthName(r.budget.month)}`}
            description="Each category's monthly budget against what was spent this month and the average month in the period."
            actions={
              <Button asChild size="sm" variant="quiet">
                <Link href="/finance/settings#categories">Set budgets</Link>
              </Button>
            }
            index={9}
          >
            {r.budget.lines.length === 0 ? (
              <p className="text-body text-ink-muted">No budgets set. Add a monthly budget to a category in Finance settings.</p>
            ) : (
              <ul className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
                {r.budget.lines.map((b) => {
                  const used = pct(b.actualUsd, b.budgetUsd);
                  const avg = pct(b.averageUsd, b.budgetUsd);
                  return (
                    <li key={b.id}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-ui font-medium text-ink">{b.name}</span>
                        <span className="tabular text-cell text-ink-2">
                          {usd(b.actualUsd, { compact: true })} of {usd(b.budgetUsd, { compact: true })}
                        </span>
                      </div>
                      <div className="relative mt-1.5 h-2 rounded-full bg-slab-2" aria-hidden>
                        <span className={cn("block h-full rounded-full", used > 100 ? "bg-bad-dot" : used > 85 ? "bg-warn-dot" : "bg-chart-1")} style={{ width: `${Math.min(100, used)}%` }} />
                        <span className="absolute top-[-3px] h-[14px] w-0.5 rounded-full bg-ink-2" style={{ left: `${Math.min(100, avg)}%` }} />
                      </div>
                      <p className="mt-1 text-cell text-ink-muted">
                        {used > 100 ? `Over by ${usd(b.actualUsd - b.budgetUsd, { compact: true })}` : `${used}% used`} · the average month used {avg}%
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}

function PnlTable({ title, lines, total, usd, currency }: { title: string; lines: CategoryLine[]; total: number; usd: ReturnType<typeof baseMoney>; currency: string }) {
  return (
    <Table>
      <caption className="sr-only">{title}</caption>
      <TableHeader>
        <TableRow className="fine:hover:bg-transparent">
          <TableHead className="pl-5">{title}</TableHead>
          <TableHead className="pr-5 text-right">{currency}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((l) => (
          <TableRow key={`${l.kind}-${l.name}`} className="fine:hover:bg-transparent">
            <TableCell className="pl-5 text-ink-2">{l.name}</TableCell>
            <TableCell className="tabular pr-5 text-right">{usd(l.usd)}</TableCell>
          </TableRow>
        ))}
        <TableRow className="fine:hover:bg-transparent">
          <TableCell className="pl-5 font-semibold">Total {title.toLowerCase()}</TableCell>
          <TableCell className="tabular pr-5 text-right font-semibold">{usd(total)}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

function PartyTable({ rows, project, usd }: { usd: ReturnType<typeof baseMoney>; rows: { id: string; name: string; clientName?: string; revenueUsd: number; retainerUsd: number; projectUsd: number; costUsd: number; marginUsd: number }[]; project?: boolean }) {
  if (!rows.length) return <p className="px-5 py-4 text-body text-ink-muted">Nothing tagged yet. Tag money in and out with a client or project to see it here.</p>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <caption className="sr-only">{project ? "Revenue by project" : "Revenue by client"}</caption>
        <TableHeader>
          <TableRow className="fine:hover:bg-transparent">
            <TableHead className="pl-5">{project ? "Project" : "Client"}</TableHead>
            {!project && <TableHead className="text-right">Retainer</TableHead>}
            {!project && <TableHead className="text-right">Project</TableHead>}
            <TableHead className="text-right">Received</TableHead>
            <TableHead className="text-right">Costs</TableHead>
            <TableHead className="pr-5 text-right">Margin</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((c) => (
            <TableRow key={c.id} className="fine:hover:bg-transparent">
              <TableCell className="pl-5">
                <span className="text-ink">{c.name}</span>
                {c.clientName && <span className="block text-cell text-ink-muted">{c.clientName}</span>}
              </TableCell>
              {!project && <TableCell className="tabular text-right text-ink-2">{usd(c.retainerUsd, { compact: true })}</TableCell>}
              {!project && <TableCell className="tabular text-right text-ink-2">{usd(c.projectUsd, { compact: true })}</TableCell>}
              <TableCell className="tabular text-right font-medium">{usd(c.revenueUsd, { compact: true })}</TableCell>
              <TableCell className="tabular text-right text-ink-2">{usd(c.costUsd, { compact: true })}</TableCell>
              <TableCell className={cn("tabular pr-5 text-right font-medium", c.marginUsd < 0 && "text-bad-ink")}>{usd(c.marginUsd, { compact: true })}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
