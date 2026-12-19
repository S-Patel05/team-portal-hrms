"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns, type DataTableColumn } from "@/components/shell/data-table";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { formatMicros } from "@/modules/ai/types";
import { RUN_KIND_LABELS, RUN_STATUS_LABELS, RUN_STATUS_TONES } from "../labels";
import type { RunStatus } from "../schema";

export interface RunRow {
  id: string;
  kind: string;
  title: string;
  status: RunStatus;
  progress: number;
  currentStep: string | null;
  spentMicros: number;
  requestedByName: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
}

function duration(a: string, b: string | null) {
  const ms = (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime();
  if (ms < 1000) return "—";
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

const col = dataTableColumns<RunRow>();

function columns(projectId: string, timeZone: string, showCost: boolean): DataTableColumn<RunRow>[] {
  return col.columns([
    col.accessor("createdAt", {
      header: "Started",
      cell: (c) => (
        <span className="whitespace-nowrap text-ink-2">
          <DateTimeText value={c.getValue()} timeZone={timeZone} format="datetime" />
        </span>
      ),
    }),
    col.accessor("title", {
      header: "Job",
      cell: (c) => {
        const r = c.row.original;
        const active = r.status === "queued" || r.status === "running";
        return (
          <span className="relative flex min-w-0 flex-col leading-tight">
            <Link href={`/projects/${projectId}/runs/${r.id}`} className="truncate text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline" onClick={(e) => e.stopPropagation()}>
              {r.title}
            </Link>
            <span className="truncate mt-0.5 text-cell text-ink-2">
              {RUN_KIND_LABELS[r.kind] ?? r.kind} · {r.requestedByName ?? "System"}
              {active && r.currentStep && <span className="text-ink"> · AI is {r.currentStep.replace(/^./, (ch) => ch.toLowerCase())}</span>}
              {!active && r.error && <span className="text-bad-ink"> · {r.error}</span>}
            </span>
          </span>
        );
      },
    }),
    col.accessor("status", {
      header: "State",
      cell: (c) => {
        const r = c.row.original;
        const active = r.status === "queued" || r.status === "running";
        return (
          <span className="relative inline-flex items-center gap-2 pb-0.5">
            <StatusBadge tone={RUN_STATUS_TONES[r.status]}>{RUN_STATUS_LABELS[r.status]}</StatusBadge>
            {active && <span className="tabular text-micro font-normal text-ink-2">{r.progress}%</span>}
            {active && <span className="kw-saving" aria-hidden />}
          </span>
        );
      },
    }),
    col.accessor("finishedAt", { header: "Time taken", cell: (c) => <span className="tabular whitespace-nowrap">{duration(c.row.original.createdAt, c.getValue())}</span> }),
    ...(showCost ? [col.accessor("spentMicros", { header: "Cost", cell: (c) => <span className="tabular">{c.getValue() > 0 ? formatMicros(c.getValue()) : "—"}</span> })] : []),
  ]);
}

/** Operate table of engine runs (DIRECTION.md §11.9): Started · Run · State word · Duration · Cost. */
export function RunsTable({ projectId, rows, timeZone, showCost }: { projectId: string; rows: RunRow[]; timeZone: string; showCost: boolean }) {
  const router = useRouter();
  return (
    <DataTable
      caption="AI activity"
      columns={columns(projectId, timeZone, showCost)}
      data={rows}
      getRowId={(r) => r.id}
      onRowClick={(r) => router.push(`/projects/${projectId}/runs/${r.id}`)}
      pageSize={50}
      stickyHeader={false}
      mobileCard={(r) => (
        <Link href={`/projects/${projectId}/runs/${r.id}`} className="flex min-h-11 items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block truncate text-body text-ink">{r.title}</span>
            <span className="block truncate text-cell text-ink-2">
              <DateTimeText value={r.createdAt} timeZone={timeZone} format="relative" /> · {duration(r.createdAt, r.finishedAt)}
            </span>
          </span>
          <StatusBadge tone={RUN_STATUS_TONES[r.status]}>{RUN_STATUS_LABELS[r.status]}</StatusBadge>
        </Link>
      )}
    />
  );
}
