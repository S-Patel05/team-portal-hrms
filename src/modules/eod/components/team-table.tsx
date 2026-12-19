"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { DateTimeText } from "@/components/shell/date-time-text";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { zoneAbbreviation } from "@/platform/time";
import type { TeamDayRow } from "../service";
import { formatMinutes } from "../timing";
import { EodStatusBadge } from "./report-view";

function fmtShort(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}

/** The state word for a row without a report: Missing (Bad) · Not due yet · On leave · Holiday · Day off. */
function RowState({ row, isToday }: { row: TeamDayRow; isToday: boolean }) {
  const r = row.report;
  if (r) return <EodStatusBadge status={r.status} />;
  if (row.onLeave) return <StatusBadge tone="muted">On leave</StatusBadge>;
  if (row.holiday) return <StatusBadge tone="muted">Holiday</StatusBadge>;
  if (row.dueFrom) return <StatusBadge tone="neutral">Not due yet</StatusBadge>;
  if (row.expected) return <StatusBadge tone="wait">{isToday ? "Not sent yet" : "No report"}</StatusBadge>;
  return <StatusBadge tone="muted">Day off</StatusBadge>;
}

const col = dataTableColumns<TeamDayRow>();

function buildColumns(viewerTz: string, date: string, isToday: boolean) {
  return col.columns([
    col.accessor((r) => r.employee.name, {
      id: "who",
      header: "Who",
      cell: (c) => {
        const row = c.row.original;
        const showDate = isToday && row.workDate !== date;
        return (
          <span className="flex min-w-0 items-center gap-2.5">
            <UserAvatar name={row.employee.name} src={row.employee.image} size="xs" />
            <span className="min-w-0">
              <span className="block truncate text-ink">{row.employee.name}</span>
              <span className="block truncate text-micro font-normal text-ink-muted">
                {row.employee.designation} · {zoneAbbreviation(row.employee.timezone)}
                {showDate ? ` · work date ${fmtShort(row.workDate)}` : ""}
              </span>
            </span>
          </span>
        );
      },
    }),
    col.accessor((r) => (r.report ? r.report.status : r.expected ? "missing" : "none"), {
      id: "state",
      header: "State",
      cell: (c) => <RowState row={c.row.original} isToday={isToday} />,
    }),
    col.accessor((r) => r.report?.submittedAt?.getTime() ?? 0, {
      id: "sent",
      header: "Sent at",
      cell: (c) => {
        const row = c.row.original;
        if (row.report?.submittedAt)
          return (
            <span className="inline-flex items-center gap-1.5">
              <DateTimeText value={row.report.submittedAt} timeZone={row.employee.timezone} format="time" showZone alsoIn={viewerTz !== row.employee.timezone ? viewerTz : undefined} />
              {row.report.late && (
                <StatusBadge tone="warning" size="sm">
                  Late
                </StatusBadge>
              )}
            </span>
          );
        if (row.dueFrom)
          return (
            <span className="text-ink-muted">
              Due from <DateTimeText value={row.dueFrom} timeZone={row.employee.timezone} format="time" showZone />
            </span>
          );
        if (row.holiday) return <span className="text-ink-muted">{row.holiday}</span>;
        return <span className="text-ink-muted">—</span>;
      },
    }),
    col.accessor((r) => r.report?.done ?? -1, { id: "done", header: "Done", cell: (c) => <span className="tabular">{c.row.original.report ? c.row.original.report.done : "—"}</span> }),
    col.accessor((r) => r.report?.inProgress ?? -1, { id: "inProgress", header: "In progress", cell: (c) => <span className="tabular">{c.row.original.report ? c.row.original.report.inProgress : "—"}</span> }),
    col.accessor((r) => r.report?.openBlockers ?? -1, {
      id: "blockers",
      header: "Blockers",
      cell: (c) => {
        const r = c.row.original.report;
        if (!r) return <span className="text-ink-muted">—</span>;
        return r.openBlockers > 0 ? (
          <StatusBadge tone="danger" size="sm">
            <span className="tabular">{r.openBlockers}</span> open
          </StatusBadge>
        ) : (
          <span className="text-ink-muted">None</span>
        );
      },
    }),
    col.accessor((r) => r.report?.minutesWorked ?? -1, { id: "hours", header: "Hours", cell: (c) => <span className="tabular">{c.row.original.report ? formatMinutes(c.row.original.report.minutesWorked) : "—"}</span> }),
    col.accessor((r) => r.report?.comments ?? 0, {
      id: "open",
      header: "",
      enableSorting: false,
      cell: (c) => {
        const r = c.row.original.report;
        if (!r) return null;
        return (
          <Link href={`/eod/reports/${r.id}`} className="rounded-xs text-ui font-medium text-signal-text underline-offset-[0.2em] fine:hover:underline" onClick={(e) => e.stopPropagation()}>
            Open{r.comments > 0 ? ` · ${r.comments}` : ""}
          </Link>
        );
      },
    }),
  ]);
}

const CACHE = new Map<string, ReturnType<typeof buildColumns>>();

/** Team reports (DIRECTION.md §11.6): Who · State · Sent at · Done · In progress · Blockers · Hours · Open. */
export function TeamTable({ rows, viewerTz, date, isToday }: { rows: TeamDayRow[]; viewerTz: string; date: string; isToday: boolean }) {
  const router = useRouter();
  const key = `${viewerTz}|${date}|${isToday}`;
  let columns = CACHE.get(key);
  if (!columns) {
    columns = buildColumns(viewerTz, date, isToday);
    CACHE.set(key, columns);
  }
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption={`End-of-day reports for ${fmtShort(date)}: one row per person`}
      getRowId={(r) => r.employee.id}
      onRowClick={(r) => r.report && router.push(`/eod/reports/${r.report.id}`)}
      pageSize={50}
      searchable={rows.length > 8}
      searchPlaceholder="Filter people"
      stickyHeader={false}
      mobileCard={(row) => (
        <div className="flex items-start justify-between gap-3 px-1">
          <span className="flex min-w-0 items-center gap-2.5">
            <UserAvatar name={row.employee.name} src={row.employee.image} size="xs" />
            <span className="min-w-0">
              {row.report ? (
                <Link href={`/eod/reports/${row.report.id}`} className="block truncate text-body text-ink">
                  {row.employee.name}
                </Link>
              ) : (
                <span className="block truncate text-body text-ink">{row.employee.name}</span>
              )}
              <span className="block text-cell text-ink-muted">
                {row.report ? (
                  <>
                    <DateTimeText value={row.report.submittedAt} timeZone={row.employee.timezone} format="time" showZone /> · {row.report.done} done · {formatMinutes(row.report.minutesWorked)}
                    {row.report.openBlockers > 0 ? ` · ${row.report.openBlockers} blocked` : ""}
                  </>
                ) : (
                  row.employee.designation
                )}
              </span>
            </span>
          </span>
          <RowState row={row} isToday={isToday} />
        </div>
      )}
    />
  );
}
