import Link from "next/link";
import { Paperclip } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/shell/status-badge";
import type { LedgerLookups, TxnRow } from "../ledger";
import { SOURCE_LABEL } from "../ledger-labels";
import { TransactionActions } from "./ledger-client";
import { Amount, baseMoney, dateLabel } from "./ledger-ui";
import type { Currency } from "@/platform/money";
import { cn } from "@/lib/utils";

/**
 * The cash book as a table on desktop and as cards on phones (audit: tables as cards). Money in
 * reads "+", money out "−"; the base-currency value sits under any other amount. Tags and the source are
 * words, never codes.
 */
export function TxnList({ rows, lookups, canManage, showAccount = true, base }: { rows: TxnRow[]; lookups: LedgerLookups; canManage: boolean; showAccount?: boolean; base: Currency }) {
  const usd = baseMoney(base);
  const meta = (t: TxnRow) =>
    [t.kind === "transfer" ? `Transfer ${t.direction === "in" ? "from" : "to"} ${t.counterparty ?? "another account"}` : (t.categoryName ?? "No category"), t.clientName, t.projectName, t.source !== "manual" ? SOURCE_LABEL[t.source] : null].filter(Boolean).join(" · ");
  return (
    <>
      <div className="max-md:hidden">
        <Table>
          <caption className="sr-only">Transactions</caption>
          <TableHeader>
            <TableRow className="fine:hover:bg-transparent">
              <TableHead className="w-24 pl-5">Date</TableHead>
              <TableHead>What</TableHead>
              {showAccount && <TableHead>Account</TableHead>}
              <TableHead className="text-right">Amount</TableHead>
              <TableHead className="text-right">In {base}</TableHead>
              <TableHead className="w-12 pr-5">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((t) => (
              <TableRow key={t.id} className={cn(t.deleted && "text-ink-muted")}>
                <TableCell className="tabular pl-5 align-top text-cell whitespace-nowrap text-ink-muted">{dateLabel(t.occurredOn, { year: true })}</TableCell>
                <TableCell className="max-w-0 min-w-64 align-top">
                  <p className={cn("flex items-center gap-1.5 truncate text-row font-medium text-ink", t.deleted && "line-through decoration-ink-muted")}>
                    {t.description}
                    {t.hasAttachment && <Paperclip className="size-3.5 shrink-0 text-ink-muted" aria-label="Has an attachment" />}
                  </p>
                  <p className="truncate text-cell text-ink-muted">
                    {t.counterparty && t.kind !== "transfer" ? `${t.counterparty} · ` : ""}
                    {meta(t)}
                  </p>
                </TableCell>
                {showAccount && (
                  <TableCell className="align-top text-cell text-ink-2">
                    <Link href={`/finance/accounts/${t.accountId}`} className="fine:hover:underline">
                      {t.accountName}
                    </Link>
                  </TableCell>
                )}
                <TableCell className={cn("text-right align-top text-row font-medium", t.direction === "in" ? "text-ok-ink" : "text-ink")}>
                  <Amount minor={t.direction === "in" ? t.amount : -t.amount} currency={t.currency} sign />
                  {t.reconciled && (
                    <span className="block text-micro font-normal text-ink-muted">
                      <StatusBadge tone="ok" size="sm" className="mt-0.5">
                        Checked with bank
                      </StatusBadge>
                    </span>
                  )}
                </TableCell>
                <TableCell className="tabular text-right align-top text-cell text-ink-muted">{t.currency === base ? "" : usd(t.direction === "in" ? t.usdAmount : -t.usdAmount, { sign: true })}</TableCell>
                <TableCell className="pr-5 text-right align-top">{canManage && <TransactionActions t={t} lookups={lookups} />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="divide-y divide-line md:hidden">
        {rows.map((t) => (
          <li key={t.id} className="flex items-start gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className={cn("text-row font-medium text-ink", t.deleted && "line-through decoration-ink-muted")}>{t.description}</p>
              <p className="text-cell text-ink-muted">
                {dateLabel(t.occurredOn)}
                {showAccount ? ` · ${t.accountName}` : ""}
              </p>
              <p className="text-cell text-ink-muted">{meta(t)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className={cn("text-body font-semibold", t.direction === "in" ? "text-ok-ink" : "text-ink")}>
                <Amount minor={t.direction === "in" ? t.amount : -t.amount} currency={t.currency} sign />
              </p>
              {t.currency !== base && <p className="tabular text-cell text-ink-muted">≈ {usd(t.usdAmount)}</p>}
              {canManage && (
                <div className="mt-1 flex justify-end">
                  <TransactionActions t={t} lookups={lookups} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
