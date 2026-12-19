import type { ReactNode } from "react";
import { Table2 } from "lucide-react";
import { money, type Currency } from "@/platform/money";
import { MoneyText } from "@/components/shell/money-text";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { monthLabel, moneyCode } from "@/modules/payroll/components/format";
import type { MonthPoint } from "./finance-charts";

/** "Show as a table" disclosure under a chart: the data-table alternative for every chart (dataviz). */
export function TableView({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group mt-3">
      <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border border-line-strong bg-slab px-3 text-ui font-medium text-ink shadow-xs transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring fine:hover:bg-slab-2 coarse:h-11 [&::-webkit-details-marker]:hidden">
        <Table2 className="size-4 text-ink-muted" aria-hidden />
        <span className="group-open:hidden">{summary}</span>
        <span className="hidden group-open:inline">Hide the table</span>
      </summary>
      <div className="-mx-5 mt-3 overflow-x-auto border-t border-line">{children}</div>
    </details>
  );
}

/** Month-by-month payroll and expenses (reporting and payout currency): the table view of `MonthlyCostChart`. */
export function MonthlyCostTable({ months, base, payout, summary = "Show as a table" }: { months: MonthPoint[]; base: Currency; payout: Currency; summary?: string }) {
  return (
    <TableView summary={summary}>
      <Table>
        <caption className="sr-only">Payroll and expenses per month</caption>
        <TableHeader>
          <TableRow className="fine:hover:bg-transparent">
            <TableHead className="pl-5">Month</TableHead>
            <TableHead className="text-right">Payroll, {base}</TableHead>
            <TableHead className="text-right">Expenses, {base}</TableHead>
            <TableHead className="text-right">Payroll disbursed, {payout}</TableHead>
            <TableHead className="pr-5 text-right">Expenses, {payout}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {months.map((m) => (
            <TableRow key={m.month} className="fine:hover:bg-transparent">
              <TableCell className="h-8 pl-5 text-cell text-ink">{monthLabel(m.month, "long")}</TableCell>
              <TableCell className="h-8 text-right text-cell">
                <MoneyText value={money(m.payrollUsd, base)} />
              </TableCell>
              <TableCell className="h-8 text-right text-cell">
                <MoneyText value={money(m.expensesUsd, base)} />
              </TableCell>
              <TableCell className="tabular h-8 text-right text-cell text-ink">{moneyCode(money(m.payrollPkr, payout))}</TableCell>
              <TableCell className="tabular h-8 pr-5 text-right text-cell text-ink">{moneyCode(money(m.expensesPkr, payout))}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableView>
  );
}
