"use client";

import { CircleCheck, TreePalm } from "lucide-react";
import Link from "next/link";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { EmptyState } from "@/components/shell/empty-state";
import { cn } from "@/lib/utils";
import type { LedgerRow } from "../service";
import { Days, LEDGER_KIND_LABELS, formatIsoDate } from "./leave-ui";

const col = dataTableColumns<LedgerRow>();
const columns = col.columns([
  col.accessor("effectiveDate", { header: "Date", cell: (c) => <span className="tabular whitespace-nowrap">{formatIsoDate(c.getValue())}</span> }),
  col.accessor("leaveTypeName", { header: "Type" }),
  col.accessor("kind", {
    header: "What happened",
    cell: (c) => {
      const r = c.row.original;
      const label = LEDGER_KIND_LABELS[c.getValue()] ?? c.getValue();
      return r.requestId ? (
        <Link href={`/leave/requests/${r.requestId}`} className="text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline" onClick={(e) => e.stopPropagation()}>
          {label}
        </Link>
      ) : (
        label
      );
    },
  }),
  col.accessor("units", {
    header: "Change",
    cell: (c) => {
      const v = c.getValue();
      return (
        <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", v > 0 ? "text-ok-ink" : "text-ink")}>
          {v > 0 && <CircleCheck aria-hidden className="size-4 shrink-0 text-ok-ink" />}
          <Days units={v} signed />
        </span>
      );
    },
  }),
  col.accessor("balanceAfter", { header: "Balance after", cell: (c) => <Days units={c.getValue()} className="text-ink" /> }),
  col.accessor("note", {
    header: "Note",
    enableSorting: false,
    cell: (c) => (
      <span className="line-clamp-2 max-w-[36ch] text-ink-muted">
        {c.getValue() ?? ""}
        {c.row.original.createdByName ? ` · ${c.row.original.createdByName}` : null}
      </span>
    ),
  }),
]);

/** The append-only ledger behind a balance: every accrual, hold, use and adjustment, with the running balance. */
export function LedgerTable({ rows, flush }: { rows: LedgerRow[]; flush?: boolean }) {
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Leave ledger entries, newest first"
      getRowId={(r) => r.id}
      pageSize={25}
      flush={flush}
      stickyHeader={false}
      mobileCard={(r) => (
        <div className="flex items-start justify-between gap-3 px-1">
          <span className="min-w-0">
            <span className="block text-body text-ink">{LEDGER_KIND_LABELS[r.kind] ?? r.kind}</span>
            <span className="block text-cell text-ink-muted">
              {formatIsoDate(r.effectiveDate)} · {r.leaveTypeName}
              {r.note ? ` · ${r.note}` : ""}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <Days units={r.units} signed className={cn("block text-body", r.units > 0 ? "text-ok-ink" : "text-ink")} />
            <Days units={r.balanceAfter} className="block text-cell text-ink-muted" />
          </span>
        </div>
      )}
      empty={<EmptyState compact hue="teal" icon={TreePalm} title="Your balance lines will appear here." description="Days you earn, use or that an admin changes are added here as they happen. Lines are never changed, only added." />}
    />
  );
}
