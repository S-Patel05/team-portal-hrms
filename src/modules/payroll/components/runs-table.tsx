"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";

import { StatusBadge } from "@/components/shell/status-badge";
import type { MoneyDTO } from "@/platform/money";
import { RUN_STATUS_LABEL, RUN_STATUS_TONE, dollars, isoDateLabel, peopleCount, moneyCode } from "./format";
import { UserAvatar } from "@/components/shell/user-avatar";

export interface RunRowDTO {
  id: string;
  periodLabel: string;
  periodMonth: string;
  status: string;
  payDate: string;
  employees: number;
  net: MoneyDTO;
  pkrDisbursed: MoneyDTO;
  effectiveRate: string | null;
  preparedByName: string | null;
}

const col = dataTableColumns<RunRowDTO>();
const columns = col.columns([
  col.accessor("periodMonth", {
    header: "Month",
    cell: (c) => (
      <Link href={`/payroll/runs/${c.row.original.id}`} className="font-medium text-ink fine:hover:underline">
        {c.row.original.periodLabel}
      </Link>
    ),
  }),
  col.accessor("status", {
    header: "Status",
    cell: (c) => <StatusBadge tone={RUN_STATUS_TONE[c.getValue()]}>{RUN_STATUS_LABEL[c.getValue()]}</StatusBadge>,
  }),
  col.accessor("employees", { header: "People", cell: (c) => <span className="tabular">{c.getValue()}</span> }),
  col.accessor((r) => r.net.amount, { id: "net", header: "Take-home", cell: (c) => <span className="tabular whitespace-nowrap">{dollars(c.row.original.net)}</span> }),
  col.accessor((r) => r.pkrDisbursed.amount, {
    id: "pkr",
    header: "Paid out",
    cell: (c) => (c.row.original.pkrDisbursed.amount ? <span className="tabular whitespace-nowrap">{moneyCode(c.row.original.pkrDisbursed)}</span> : <span className="text-ink-2">Not yet</span>),
  }),
  col.accessor("effectiveRate", { header: "Rate", cell: (c) => <span className="tabular text-ink-2">{c.getValue() ? Number(c.getValue()).toFixed(2) : "—"}</span> }),
  col.accessor("payDate", { header: "Pay date", cell: (c) => <span className="tabular whitespace-nowrap">{isoDateLabel(c.getValue())}</span> }),
  col.accessor("preparedByName", { header: "Prepared by", cell: (c) => (c.getValue() ? <span className="inline-flex items-center gap-2 text-ink"><UserAvatar name={c.getValue()!} size="xs" />{c.getValue()}</span> : <span className="text-ink-2">—</span>) }),
]);

/** Every payroll month (DIRECTION-V3 §9 table): status as tint + icon + word, money with its code, the open month highlighted; cards on phones. */
export function RunsTable({ rows, openId }: { rows: RunRowDTO[]; openId?: string | null }) {
  const router = useRouter();
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Payroll months"
      stickyHeader={false}
      searchable
      searchPlaceholder="Find a month…"
      initialSort={[{ id: "periodMonth", desc: true }]}
      onRowClick={(r) => router.push(`/payroll/runs/${r.id}`)}
      getRowId={(r) => r.id}
      selectedId={openId ?? null}
      pageSize={12}
      mobileCard={(r) => (
        <Link href={`/payroll/runs/${r.id}`} className="flex items-center justify-between gap-3 rounded-sm">
          <span className="min-w-0">
            <span className="block truncate text-ui font-semibold text-ink">{r.periodLabel}</span>
            <span className="mt-0.5 block text-meta text-ink-2">
              {peopleCount(r.employees)} · paid {isoDateLabel(r.payDate)}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <span className="tabular text-ui font-semibold whitespace-nowrap text-ink">{dollars(r.net)}</span>
            <StatusBadge tone={RUN_STATUS_TONE[r.status]}>{RUN_STATUS_LABEL[r.status]}</StatusBadge>
          </span>
        </Link>
      )}
    />
  );
}
