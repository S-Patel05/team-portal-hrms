"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { fmtDuration } from "./format";

export interface TeamRowDTO {
  employeeId: string;
  name: string;
  code: string;
  designation: string;
  shiftName: string | null;
  workedMinutes: number;
  expectedMinutes: number;
  daysWorked: number;
  lateCount: number;
  earlyCount: number;
  missingCount: number;
  absentCount: number;
  remoteDays: number;
  officeDays: number;
  pendingCorrections: number;
}

const col = dataTableColumns<TeamRowDTO>();

/** A count as a state word (DIRECTION.md §5.7): zero is a Muted figure, anything else carries its glyph. */
function Count({ n, tone }: { n: number; tone: "warning" | "danger" | "info" }) {
  if (!n) return <span className="tabular block text-right text-ink-muted">0</span>;
  return (
    <span className="flex justify-end">
      <StatusBadge tone={tone}>
        <span className="tabular">{n}</span>
      </StatusBadge>
    </span>
  );
}

function RightHead({ label }: { label: string }) {
  return <span className="block text-right">{label}</span>;
}
const right = (label: string) => {
  const Head = () => <RightHead label={label} />;
  Head.displayName = `Head(${label})`;
  return Head;
};

const columns = col.columns([
  col.accessor("name", {
    header: "Who",
    cell: (c) => (
      <span className="block min-w-40">
        <span className="block text-ink">{c.getValue()}</span>
        <span className="block text-ink-muted">{c.row.original.shiftName ?? "No shift"}</span>
      </span>
    ),
  }),
  col.accessor("daysWorked", { header: right("Days"), cell: (c) => <span className="tabular block text-right">{c.getValue()}</span> }),
  col.accessor("workedMinutes", {
    header: right("Worked"),
    cell: (c) => {
      const r = c.row.original;
      const pct = r.expectedMinutes ? Math.round((r.workedMinutes / r.expectedMinutes) * 100) : null;
      return (
        <span className="tabular block whitespace-nowrap text-right">
          <span className="text-ink">{fmtDuration(r.workedMinutes, { short: true })}</span>
          {pct !== null && <span className="text-ink-muted"> · {pct}%</span>}
        </span>
      );
    },
  }),
  col.accessor("lateCount", { header: right("Late"), cell: (c) => <Count n={c.getValue()} tone="warning" /> }),
  col.accessor("earlyCount", { header: right("Early"), cell: (c) => <Count n={c.getValue()} tone="warning" /> }),
  col.accessor("missingCount", { header: right("No clock-out"), cell: (c) => <Count n={c.getValue()} tone="danger" /> }),
  col.accessor("absentCount", { header: right("No record"), cell: (c) => <Count n={c.getValue()} tone="warning" /> }),
  col.accessor("officeDays", {
    header: right("Office · remote"),
    cell: (c) => (
      <span className="tabular block text-right text-ink-muted">
        {c.row.original.officeDays} · {c.row.original.remoteDays}
      </span>
    ),
  }),
  col.accessor("pendingCorrections", { header: right("Fixes waiting"), cell: (c) => <Count n={c.getValue()} tone="info" /> }),
]);

/**
 * Team timesheet (DIRECTION.md §5.8): an operate table with J / K / ↵ to open a person's
 * sheet, state words with glyphs for anything that needs a hand, figures tabular and right
 * aligned. Phones read each person as a ledger row.
 */
export function TeamTimesheetTable({ rows, drillHref }: { rows: TeamRowDTO[]; drillHref: string }) {
  const router = useRouter();
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Team timesheet summary"
      searchable
      searchPlaceholder="Filter people…"
      flush
      getRowId={(r) => r.employeeId}
      initialSort={[{ id: "name", desc: false }]}
      onRowClick={(r) => router.push(`${drillHref}&employee=${r.employeeId}`)}
      empty={<EmptyState compact piece="node" title="No one in this view." description="People appear here when they belong to a team you lead or report to you." />}
      mobileCard={(r) => (
        <Link href={`${drillHref}&employee=${r.employeeId}`} className="flex items-start justify-between gap-3 rounded-sm">
          <span className="min-w-0">
            <span className="block text-body text-ink">{r.name}</span>
            <span className="tabular block text-cell text-ink-muted">
              {plural(r.daysWorked, "day")} · {r.shiftName ?? "No shift"}
            </span>
            <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-cell">
              {r.missingCount > 0 && <StatusBadge tone="danger">{r.missingCount} missing clock-out{r.missingCount === 1 ? "" : "s"}</StatusBadge>}
              {r.lateCount > 0 && <StatusBadge tone="warning">{r.lateCount} late</StatusBadge>}
              {r.absentCount > 0 && <StatusBadge tone="warning">No record {r.absentCount}</StatusBadge>}
              {r.pendingCorrections > 0 && <StatusBadge tone="info">{r.pendingCorrections} {r.pendingCorrections === 1 ? "fix" : "fixes"} waiting</StatusBadge>}
              {!r.missingCount && !r.lateCount && !r.absentCount && !r.pendingCorrections && <StatusBadge tone="success">On time</StatusBadge>}
            </span>
          </span>
          <span className="tabular shrink-0 text-right text-body text-ink">
            {fmtDuration(r.workedMinutes, { short: true })}
            {r.expectedMinutes ? <span className="block text-cell text-ink-muted">{Math.round((r.workedMinutes / r.expectedMinutes) * 100)}%</span> : null}
          </span>
        </Link>
      )}
    />
  );
}

function plural(n: number, one: string) {
  return `${n} ${n === 1 ? one : `${one}s`}`;
}

/**
 * Team filter as chips on a rule (DIRECTION.md §5.2 filter chips): Everyone plus one chip per
 * team; the selected chip is Slab 2 with Ink text. Links, so the URL carries the choice and
 * nothing animates.
 */
export function TeamChips({ teams, value, baseHref, className }: { teams: { id: string; name: string }[]; value: string | null; /** Links are built here so the server can pass plain data: `baseHref` plus `&team=` or `?team=`. */ baseHref: string; className?: string }) {
  if (teams.length < 2) return null;
  return (
    <nav aria-label="Teams" className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {[{ id: null as string | null, name: "Everyone" }, ...teams].map((t) => {
        const active = value === t.id;
        return (
          <Link
            key={t.id ?? "all"}
            href={t.id ? `${baseHref}${baseHref.includes("?") ? "&" : "?"}team=${t.id}` : baseHref}
            aria-current={active ? "page" : undefined}
            className={cn(
              "kw-control inline-flex h-7 items-center rounded-xs border px-2 text-colhead transition-colors duration-(--dur-ui) ease-out coarse:h-9 coarse:px-3",
              active ? "border-line-strong bg-slab-2 text-ink" : "border-transparent text-ink-muted fine:hover:bg-wash fine:hover:text-ink",
            )}
          >
            {t.name}
          </Link>
        );
      })}
    </nav>
  );
}
