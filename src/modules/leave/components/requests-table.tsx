"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { EmptyState } from "@/components/shell/empty-state";
import { UserAvatar } from "@/components/shell/user-avatar";
import { TreePalm } from "lucide-react";
import type { LeaveRequestListItem } from "../service";
import { Days, LeaveStatusBadge, TypeDot, formatIsoDate, formatPeriod } from "./leave-ui";

type Row = LeaveRequestListItem;
const col = dataTableColumns<Row>();

const periodColumn = col.accessor("startDate", {
  header: "Dates",
  cell: (c) => <span className="tabular whitespace-nowrap text-ink">{formatPeriod(c.row.original)}</span>,
});
const typeColumn = col.accessor("leaveTypeName", {
  header: "Type",
  cell: (c) => (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <TypeDot code={c.row.original.leaveTypeCode} paid={c.row.original.paid} />
      {c.getValue()}
      {!c.row.original.paid && <span className="text-ink-2"> · unpaid</span>}
      {c.row.original.hasAttachment && <span className="text-ink-2"> · document</span>}
    </span>
  ),
});
const daysColumn = col.accessor("units", { header: "Days", cell: (c) => <Days units={c.getValue()} /> });
const statusColumn = col.accessor("status", { header: "Status", cell: (c) => <LeaveStatusBadge status={c.getValue()} short /> });
const submittedColumn = col.accessor("submittedAt", {
  header: "Requested",
  cell: (c) => <span className="tabular text-ink-2">{formatIsoDate(new Date(c.getValue()).toISOString().slice(0, 10))}</span>,
});
const personColumn = col.accessor("employeeName", {
  header: "Who",
  cell: (c) => (
    <span className="flex items-center gap-2.5">
      <UserAvatar name={c.getValue()} src={c.row.original.photoFileId ? `/api/files/${c.row.original.photoFileId}/avatar` : null} size="xs" />
      <span className="text-ink">{c.getValue()}</span>
    </span>
  ),
});
const openColumn = col.display({
  id: "open",
  header: "",
  cell: (c) => (
    <Link href={`/leave/requests/${c.row.original.id}`} className="inline-flex min-h-8 items-center rounded-[8px] px-2 text-ui font-semibold text-action-ink outline-none focus-visible:outline-2 focus-visible:outline-focus fine:hover:bg-action-tint coarse:min-h-11" onClick={(e) => e.stopPropagation()}>
      {c.row.original.status === "pending" ? "Decide" : "Open"}
    </Link>
  ),
});

const mineColumns = col.columns([periodColumn, typeColumn, daysColumn, statusColumn, submittedColumn]);
const teamColumns = col.columns([personColumn, periodColumn, typeColumn, daysColumn, statusColumn, submittedColumn, openColumn]);

/** Requests as an operate table (DIRECTION.md §11.7): Dates · Type · Days · State word · Requested; J/K/↵. */
export function RequestsTable({ rows, variant = "mine", caption, emptyTitle, emptyDescription, flush }: { rows: Row[]; variant?: "mine" | "team"; caption: string; emptyTitle?: string; emptyDescription?: string; flush?: boolean }) {
  const router = useRouter();
  return (
    <DataTable
      columns={variant === "team" ? teamColumns : mineColumns}
      data={rows}
      caption={caption}
      getRowId={(r) => r.id}
      onRowClick={(r) => router.push(`/leave/requests/${r.id}`)}
      pageSize={15}
      flush={flush}
      stickyHeader={false}
      searchable={variant === "team" && rows.length > 8}
      searchPlaceholder="Filter people or types"
      mobileCard={(r) => (
        <Link href={`/leave/requests/${r.id}`} className="flex min-h-11 items-start justify-between gap-3 px-1">
          <span className="min-w-0">
            {variant === "team" && <span className="block text-body font-semibold text-ink">{r.employeeName}</span>}
            <span className={variant === "team" ? "flex items-center gap-1.5 text-meta text-ink-2" : "flex items-center gap-1.5 text-body font-semibold text-ink"}>
              <TypeDot code={r.leaveTypeCode} paid={r.paid} />
              {formatPeriod(r)} · {r.leaveTypeName}
            </span>
            <span className="block text-meta text-ink-2">
              <Days units={r.units} />
              {!r.paid ? " · unpaid" : ""}
            </span>
          </span>
          <LeaveStatusBadge status={r.status} short />
        </Link>
      )}
      empty={
        <EmptyState
          compact
          hue="teal" icon={TreePalm}
          title={emptyTitle ?? "Your leave requests will appear here."}
          description={emptyDescription ?? "Each request shows its dates, days and whether it is approved."}
        />
      }
    />
  );
}
