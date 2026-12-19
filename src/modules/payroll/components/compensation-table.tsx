"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import type { MoneyDTO } from "@/platform/money";
import { dollars, isoDateLabel, splitPayrollName } from "./format";

export interface CompRowDTO {
  employeeId: string;
  employeeCode: string;
  name: string;
  designation: string;
  department: string;
  status: string;
  effectiveFrom: string | null;
  gross: MoneyDTO | null;
  net: MoneyDTO | null;
  records: number;
}

const col = dataTableColumns<CompRowDTO>();
const columns = col.columns([
  col.accessor("name", {
    header: "Person",
    cell: (c) => {
      const n = splitPayrollName(c.getValue());
      return (
        <div className="flex max-w-96 min-w-52 items-start gap-3 py-1">
          <UserAvatar name={n.work} size="sm" className="mt-0.5" />
          <div className="min-w-0">
            <Link href={`/payroll/compensation/${c.row.original.employeeId}`} className="block truncate font-semibold text-ink fine:hover:underline">
              {n.work}
            </Link>
            <p className="mt-0.5 truncate text-meta text-ink-2" title={c.row.original.designation}>
              Name on slip: {n.legal} · {c.row.original.designation}
            </p>
          </div>
        </div>
      );
    },
  }),
  col.accessor("department", { header: "Department", cell: (c) => <span className="text-ink-2">{c.getValue()}</span> }),
  col.accessor((r) => r.gross?.amount ?? -1, {
    id: "gross",
    header: "Monthly pay before deductions",
    cell: (c) =>
      c.row.original.gross ? (
        <span className="tabular whitespace-nowrap">{dollars(c.row.original.gross)}</span>
      ) : (
        <StatusBadge tone="wait" fix>
          Pay not recorded
        </StatusBadge>
      ),
  }),
  col.accessor((r) => r.net?.amount ?? -1, {
    id: "net",
    header: "Usual take-home",
    cell: (c) => (c.row.original.net ? <span className="tabular whitespace-nowrap text-ink-2">{dollars(c.row.original.net)}</span> : <span className="text-ink-2">—</span>),
  }),
  col.accessor("effectiveFrom", { header: "Since", cell: (c) => <span className="tabular whitespace-nowrap">{isoDateLabel(c.getValue())}</span> }),
  col.accessor("records", { header: "Changes", cell: (c) => <span className="tabular text-ink-2">{c.getValue()}</span> }),
  col.accessor("status", { header: "Status", cell: (c) => <StatusBadge status={c.getValue()} /> }),
]);

/** What each person is paid (DIRECTION-V3 §9 table): face and work name, the name on the slip beneath, money with its code; cards on phones. */
export function CompensationTable({ rows }: { rows: CompRowDTO[] }) {
  const router = useRouter();
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="What each person is paid"
      stickyHeader={false}
      searchable
      searchPlaceholder="Find a person…"
      getRowId={(r) => r.employeeId}
      onRowClick={(r) => router.push(`/payroll/compensation/${r.employeeId}`)}
      pageSize={25}
      mobileCard={(r) => {
        const n = splitPayrollName(r.name);
        return (
          <Link href={`/payroll/compensation/${r.employeeId}`} className="flex min-h-11 items-center gap-3 rounded-sm">
            <UserAvatar name={n.work} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ui font-semibold text-ink">{n.work}</span>
              <span className="mt-0.5 block truncate text-meta text-ink-2">Name on slip: {n.legal}</span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-0.5">
              {r.gross ? <span className="tabular text-ui font-semibold whitespace-nowrap text-ink">{dollars(r.gross)}</span> : <StatusBadge tone="wait">Pay not recorded</StatusBadge>}
              <span className="text-meta text-ink-2">{r.effectiveFrom ? `since ${isoDateLabel(r.effectiveFrom)}` : "a month"}</span>
            </span>
          </Link>
        );
      }}
    />
  );
}
