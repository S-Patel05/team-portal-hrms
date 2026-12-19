import Link from "next/link";
import { ArrowLeftRight, Landmark, Receipt, Wallet } from "lucide-react";
import { forbidden, redirect } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { formatMoney, money } from "@/platform/money";
import { booksToday } from "@/modules/finance/books-zone";
import { getFinanceDashboard } from "@/modules/finance/service";
import { FinanceTabs } from "@/modules/finance/components/ledger-ui";
import { MonthlyCostChart, RateChart } from "@/modules/finance/components/finance-charts";
import { MonthlyCostTable, TableView } from "@/modules/finance/components/monthly-cost-table";
import { isoDateLabel, monthLabel, moneyCode } from "@/modules/payroll/components/format";
import { MoneyMobileNode } from "@/modules/payroll/components/mobile-node";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { MoneyText } from "@/components/shell/money-text";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { KpiTile } from "@/components/shell/stat-card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";

export const metadata = { title: "Payroll and expense costs" };

const RANGES = [6, 12, 24] as const;

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ months?: string }> }) {
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) {
    if (can(actor, "expenses.manage")) redirect("/finance/expenses");
    forbidden();
  }
  const { months: rawMonths } = await searchParams;
  const months = RANGES.find((r) => String(r) === rawMonths) ?? 12;
  const d = await getFinanceDashboard(actor, { months });
  const from = `${d.range.from}-01`;
  const to = await booksToday();
  const region = await loadRegion();
  const payout = payoutCurrencyOf(region);
  const ratePair = `${payout} per ${region.baseCurrency}`;
  const hasData = d.months.some((m) => m.payrollUsd || m.expensesUsd);
  const latestFx = d.fx[d.fx.length - 1];
  const exportHref = (dataset: string, format: string) => `/api/finance/export?dataset=${dataset}&format=${format}&from=${from}&to=${to}`;
  const current = d.months[d.months.length - 1];
  const lastPayroll = [...d.months].reverse().find((m) => m.payrollUsd);
  const compact = (minor: number) => formatMoney(money(minor, region.baseCurrency), { display: "none", compact: Math.abs(minor) >= 1_000_000 }).replace(/\.00$/, "");
  const standfirst = hasData
    ? `Payroll cost ${region.baseCurrency} ${compact(lastPayroll?.payrollUsd ?? 0)}${lastPayroll ? ` for ${monthLabel(lastPayroll.month, "long")}` : ""} · expenses ${region.baseCurrency} ${compact(current?.expensesUsd ?? 0)} so far this month${latestFx && payout !== region.baseCurrency ? ` · last run rate ${latestFx.effectiveRate} ${ratePair}` : ""}${d.pendingApprovals ? ` · ${d.pendingApprovals} ${d.pendingApprovals === 1 ? "expense" : "expenses"} waiting for approval.` : "."}`
    : "Nothing to chart yet. Approved payroll runs and recorded expenses appear here month by month.";
  const catTotal = d.byCategory.reduce((a, c) => a + c.usd, 0);
  const catMax = Math.max(1, ...d.byCategory.map((c) => c.usd));

  return (
    <div>
      {can(actor, "expenses.manage") && <MoneyMobileNode label="Add expense" href="/finance/expenses?new=1" icon="add" />}
      <PageHeader
        title="Payroll and expense costs"
        breadcrumbs={[{ label: "Finance", href: "/finance" }, { label: "Costs" }]}
        clocks
        timeZone={actor.timezone}
        standfirst={standfirst}
        tools={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">Export</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="text-cell font-normal text-ink-muted">
                  {isoDateLabel(from)} to {isoDateLabel(to)} · no bank details
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {[
                  ["payroll", "Payroll lines"],
                  ["disbursements", "Payroll disbursements"],
                  ["expenses", "Expenses"],
                ].map(([k, label]) => (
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
          </>
        }
      />
      <FinanceTabs current="/finance/costs" manage={can(actor, "finance.manage")} />

      <nav aria-label="Date range" className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="inline-flex gap-0.5 rounded-lg bg-slab-2 p-1">
          {RANGES.map((r) => (
            <Link
              key={r}
              href={r === 12 ? "/finance/costs" : `/finance/costs?months=${r}`}
              aria-current={r === months ? "page" : undefined}
              className={cn(
                "inline-flex h-8 items-center rounded-md px-3 text-ui font-medium transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring coarse:h-11",
                r === months ? "bg-slab text-ink shadow-xs" : "text-ink-muted fine:hover:text-ink",
              )}
            >
              {r} months
            </Link>
          ))}
        </div>
        <span className="text-cell text-ink-muted">
          {monthLabel(d.range.from, "long")} to {monthLabel(d.range.to, "long")}
        </span>
      </nav>

      {!hasData ? (
        <EmptyState
          piece="upper"
          title="Your finance charts will appear here"
          description="Approved payroll runs and recorded expenses appear here month by month, with the remittance and FX history behind them."
          action={
            can(actor, "expenses.manage") ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/finance/expenses?new=1">Record an expense</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiTile
              icon={Wallet}
              label="Payroll cost"
              value={<MoneyText value={money(d.totals.payrollUsd, region.baseCurrency)} />}
              hint={`Gross, in ${region.baseCurrency}`}
              spark={d.months.map((m) => m.payrollUsd)}
              sparkLabel={`Payroll by month, last ${months} months`}
            />
            <KpiTile
              icon={Receipt}
              label="Expenses"
              value={<MoneyText value={money(d.totals.expensesUsd, region.baseCurrency)} />}
              hint={d.pendingApprovals ? `${d.pendingApprovals} to approve` : "All approved"}
              href="/finance/expenses"
              tone={d.pendingApprovals ? "attention" : "default"}
              spark={d.months.map((m) => m.expensesUsd)}
              sparkLabel={`Expenses by month, last ${months} months`}
            />
            <KpiTile icon={Landmark} label="Wire fees" value={<MoneyText value={money(d.totals.feesUsd, region.baseCurrency)} />} hint="Sender fees, a company cost" />
            <KpiTile icon={ArrowLeftRight} label="Latest run rate" value={latestFx ? <span className="tabular">{latestFx.effectiveRate}</span> : "—"} hint={latestFx ? `${ratePair} · ${monthLabel(latestFx.month, "long")}` : "No remittance yet"} />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:items-start">
            <Section id="cost" title="Cost by month" description={`Payroll and expenses for the last ${months} months. Hover or tab to a bar for its figures.`} index={1}>
              <MonthlyCostChart months={d.months} />
              <MonthlyCostTable months={d.months} base={region.baseCurrency} payout={payout} />
            </Section>
            <Section id="categories" title="Where expenses went" count={`${months} months · ${region.baseCurrency}`} index={3}>
              {d.byCategory.length ? (
                <Ledger>
                  {d.byCategory.slice(0, 8).map((c) => (
                    <LedgerRow
                      key={c.name}
                      lines={2}
                      label={<span className="text-ink">{c.name}</span>}
                      meta={
                        <span className="mt-1.5 block h-2 w-full max-w-72 rounded-full bg-slab-2" aria-hidden>
                          <span className="block h-full rounded-full bg-chart-1" style={{ width: `${Math.round((c.usd / catMax) * 100)}%` }} />
                        </span>
                      }
                      value={
                        <span className="flex flex-col items-end">
                          <MoneyText value={money(c.usd, region.baseCurrency)} />
                          <span className="text-micro font-normal text-ink-muted">{catTotal ? Math.round((c.usd / catTotal) * 100) : 0}%</span>
                        </span>
                      }
                    />
                  ))}
                </Ledger>
              ) : (
                <EmptyState compact piece="upper" title="No expenses in this period." description="Recorded and approved expenses are grouped by category here." />
              )}
            </Section>
          </div>

          <div>
            <Section id="teams" title="Cost by team" description={`Payroll by each person’s primary team, plus expenses tagged to the team, in ${region.baseCurrency}.`} index={4}>
              {d.byTeam.length ? (
                <Ledger>
                  {d.byTeam.map((t) => (
                    <LedgerRow
                      key={t.name}
                      label={<span className="text-ink">{t.name}</span>}
                      value={
                        <span className="inline-flex items-baseline gap-3">
                          <MoneyText value={money(t.payrollUsd, region.baseCurrency)} />
                          <span className="text-cell text-ink-muted">
                            + <MoneyText value={money(t.expensesUsd, region.baseCurrency)} muted className="text-cell" /> expenses
                          </span>
                        </span>
                      }
                    />
                  ))}
                </Ledger>
              ) : (
                <EmptyState compact piece="upper" title="No team costs yet." description="Payroll and expenses tagged to a team appear here." />
              )}
            </Section>
          </div>

          <Section id="fx" title="Remittances and FX" description={`Each run’s effective rate is ${payout} received ÷ ${region.baseCurrency} converted. Bank-quoted and reference rates are notes only.`} index={5}>
            {d.fx.length > 1 && (
              <div className="mb-5">
                <RateChart points={d.fx.map((f) => ({ month: f.month, rate: Number(f.effectiveRate) }))} />
              </div>
            )}
            {d.fx.length ? (
              <TableView summary="Show every remittance">
                <Table>
                  <caption className="sr-only">Remittance and FX history</caption>
                  <TableHeader>
                    <TableRow className="fine:hover:bg-transparent">
                      <TableHead className="pl-5">Run</TableHead>
                      <TableHead>Sent</TableHead>
                      <TableHead className="text-right">{region.baseCurrency} sent</TableHead>
                      <TableHead className="text-right">Fees</TableHead>
                      <TableHead className="text-right">{payout} received</TableHead>
                      <TableHead className="text-right">Effective rate</TableHead>
                      <TableHead className="text-right">Bank-quoted</TableHead>
                      <TableHead className="pr-5">Reference</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...d.fx].reverse().map((f) => (
                      <TableRow key={f.runId} className="fine:hover:bg-transparent">
                        <TableCell className="h-8 pl-5 text-cell">
                          <Link href={`/payroll/runs/${f.runId}?tab=remittance`} className="font-medium text-ink fine:hover:underline">
                            {monthLabel(f.month, "long")}
                          </Link>
                        </TableCell>
                        <TableCell className="tabular h-8 text-cell text-ink-muted">{isoDateLabel(f.sentOn)}</TableCell>
                        <TableCell className="h-8 text-right text-cell">
                          <MoneyText value={money(f.usdSent, region.baseCurrency)} />
                        </TableCell>
                        <TableCell className="h-8 text-right text-cell">
                          <MoneyText value={money(f.usdFees, region.baseCurrency)} muted />
                        </TableCell>
                        <TableCell className="tabular h-8 text-right text-cell text-ink">{moneyCode(money(f.pkrReceived, payout))}</TableCell>
                        <TableCell className="tabular h-8 text-right text-cell font-medium text-ink">{f.effectiveRate}</TableCell>
                        <TableCell className="tabular h-8 text-right text-cell text-ink-muted">{f.bankQuotedRate ?? "—"}</TableCell>
                        <TableCell className="tabular h-8 pr-5 text-cell text-ink-muted">{f.bankReference}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableView>
            ) : (
              <p className="text-body text-ink-muted">The first remittance appears here once a run is funded.</p>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}
