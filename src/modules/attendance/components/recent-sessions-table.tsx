"use client";

import { useMemo } from "react";
import { Wrench } from "lucide-react";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CorrectionDialog, type CorrectableSession } from "./correction-dialog";
import { SessionFlags, type FlagSource } from "./session-flags";
import { fmtDay, fmtDuration, fmtHHmm, fmtTime } from "./format";

export interface RecentSessionRowDTO extends FlagSource {
  id: string;
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  /** The clock-out fell on the next calendar day in the employee's zone. */
  nextDay: boolean;
  breakMinutes: number;
  workedMinutes: number;
  workMode: "office" | "remote";
  correctable: boolean;
}

const col = dataTableColumns<RecentSessionRowDTO>();

function correctable(s: RecentSessionRowDTO, timezone: string): CorrectableSession {
  return {
    id: s.id,
    date: new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(s.clockInAt)),
    clockIn: fmtHHmm(s.clockInAt, timezone),
    clockOut: s.clockOutAt ? fmtHHmm(s.clockOutAt, timezone) : null,
    breakMinutes: s.breakMinutes,
    workMode: s.workMode,
    label: `${fmtDay(s.workDate)}, clocked in ${fmtTime(s.clockInAt, timezone)}${s.clockOutAt ? `, out ${fmtTime(s.clockOutAt, timezone)}` : " with no clock-out"}`,
  };
}

/** "Fix this day" (never "Correct", which reads as "this is correct"): outline when the day needs it. */
/**
 * Forwards everything Slot injects (onClick, ref, aria-expanded, data-state) so it works as a
 * `SheetTrigger asChild` child; dropping those props left the sheet unable to open.
 */
function FixButton({ s, urgent, className, ...props }: React.ComponentProps<typeof Button> & { s: RecentSessionRowDTO; urgent: boolean }) {
  return (
    <Button {...props} size="sm" variant={urgent ? "outline" : "ghost"} className={className} aria-label={`Fix ${fmtDay(s.workDate)}`}>
      {urgent && <Wrench data-icon="inline-start" />}
      Fix this day
    </Button>
  );
}

/**
 * The last three weeks (SURFACE-GUIDE §7): Date · In · Out · Breaks · Worked · Where · Status · Fix this
 * day. Figures tabular; a replaced original stays listed, its figure struck through. On phones each day
 * is a card: the date and the hours on the first line, the times and status below, Fix this day at the
 * right in a 44px target.
 */
export function RecentSessionsTable({ rows, timezone, timezoneLabel, maxDate, openCorrectionFor, empty }: { rows: RecentSessionRowDTO[]; timezone: string; timezoneLabel: string; maxDate: string; openCorrectionFor?: string; empty: React.ReactNode }) {
  const columns = useMemo(() => {
    return col.columns([
      col.accessor("workDate", {
        header: "Date",
        cell: (c) => <span className={cn("whitespace-nowrap font-medium", c.row.original.status === "superseded" ? "text-ink-2" : "text-ink")}>{fmtDay(c.getValue())}</span>,
      }),
      col.accessor("clockInAt", { header: "In", cell: (c) => <span className="tabular whitespace-nowrap">{fmtTime(c.getValue(), timezone)}</span> }),
      col.accessor("clockOutAt", {
        header: "Out",
        cell: (c) => {
          const s = c.row.original;
          if (s.clockOutAt)
            return (
              <span className="tabular whitespace-nowrap">
                {fmtTime(s.clockOutAt, timezone)}
                {s.nextDay && <span className="ml-1 text-ink-2">next day</span>}
              </span>
            );
          return <span className="text-ink-2">{s.status === "open" ? "Still working" : "None"}</span>;
        },
      }),
      col.accessor("breakMinutes", {
        header: () => <span className="block text-right">Breaks</span>,
        cell: (c) => <span className="tabular block text-right text-ink-2">{c.row.original.status === "open" ? "—" : fmtDuration(c.getValue())}</span>,
      }),
      col.accessor("workedMinutes", {
        header: () => <span className="block text-right">Worked</span>,
        cell: (c) => {
          const s = c.row.original;
          if (s.status === "open" || s.status === "incomplete") return <span className="block text-right text-ink-2">—</span>;
          return <span className={cn("tabular block text-right font-semibold", s.status === "superseded" ? "font-normal text-ink-2 line-through decoration-line-strong" : "text-ink")}>{fmtDuration(s.workedMinutes)}</span>;
        },
      }),
      col.accessor("workMode", { header: "Where", cell: (c) => <span className="text-ink-2">{c.getValue() === "office" ? "Office" : "Remote"}</span> }),
      col.display({
        id: "state",
        header: "Status",
        cell: (c) => <SessionFlags s={c.row.original} />,
      }),
      col.display({
        id: "correct",
        header: () => <span className="sr-only">Fix this day</span>,
        cell: (c) => {
          const s = c.row.original;
          if (!s.correctable) return null;
          return (
            <span className="flex justify-end">
              <CorrectionDialog timezoneLabel={timezoneLabel} maxDate={maxDate} defaultOpen={openCorrectionFor === s.id} session={correctable(s, timezone)} trigger={<FixButton s={s} urgent={s.status === "incomplete"} className={cn("-my-1", s.status !== "incomplete" && "text-ink-2 hover:text-ink")} />} />
            </span>
          );
        },
      }),
    ]);
  }, [timezone, timezoneLabel, maxDate, openCorrectionFor]);

  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Your clock-ins over the last three weeks"
      getRowId={(r) => r.id}
      pageSize={21}
      stickyHeader={false}
      flush
      empty={empty}
      rowClassName={(r) => cn("group/row", r.status === "superseded" ? "text-ink-2" : r.status === "incomplete" ? "bg-wait-bg" : undefined)}
      mobileCard={(s) => (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className={cn("text-body font-semibold", s.status === "superseded" ? "text-ink-2" : "text-ink")}>{fmtDay(s.workDate)}</span>
              <span className={cn("tabular text-body", s.status === "superseded" ? "text-ink-2 line-through" : "text-ink")}>{s.status === "open" || s.status === "incomplete" ? "" : fmtDuration(s.workedMinutes)}</span>
            </p>
            <p className="tabular mt-0.5 text-meta text-ink-2">
              {fmtTime(s.clockInAt, timezone)} – {s.clockOutAt ? fmtTime(s.clockOutAt, timezone) : s.status === "open" ? "now" : "no clock-out"}
              {s.nextDay ? " (next day)" : ""} · {s.workMode === "office" ? "Office" : "Remote"}
              {s.status !== "open" && s.breakMinutes ? ` · ${fmtDuration(s.breakMinutes)} breaks` : ""}
            </p>
            <div className="mt-2">
              <SessionFlags s={s} compact />
            </div>
          </div>
          {s.correctable && (
            <CorrectionDialog timezoneLabel={timezoneLabel} maxDate={maxDate} session={correctable(s, timezone)} trigger={<FixButton s={s} urgent={s.status === "incomplete"} className="shrink-0 coarse:h-11" />} />
          )}
        </div>
      )}
    />
  );
}
