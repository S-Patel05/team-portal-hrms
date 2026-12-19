"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { Button } from "@/components/ui/button";
import { PresenceGlyph } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cityOf } from "@/components/shell/city";
import { cn } from "@/lib/utils";
import { bucketRows } from "../presence-buckets";
import { zoneAbbreviation } from "@/platform/time";
import { useRegion } from "@/components/shell/region-context";
import { otherOfficeZone } from "@/platform/region";
import { STATUS_META, type PresenceDTO } from "@/modules/presence/statuses";
import { LivePresenceDot } from "@/modules/presence/components/presence-control";
import { usePresence } from "@/modules/presence/components/use-presence";
import { useLiveList } from "@/platform/realtime/live";
import { useNow } from "./hooks";
import { fmtDuration, fmtTime } from "./format";

export interface WorkingNowRowDTO {
  employeeId: string;
  name: string;
  designation: string;
  timezone: string;
  avatarUrl: string | null;
  shiftName: string | null;
  shiftTimezone: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  isShiftDay: boolean;
  state: "working" | "on_break" | "off" | "not_started";
  breakKind: "break" | "lunch" | "prayer" | null;
  breakStartedAt: string | null;
  clockInAt: string | null;
  clockOutAt: string | null;
  workMode: "office" | "remote" | null;
  workedMinutes: number;
  lateMinutes: number | null;
  presence: PresenceDTO | null;
}

const HOUR = 3_600_000;

/** Axis label "6 AM" / "9:30 PM": short enough that two zones fit under every tick. */
function tick(d: Date, tz: string): string {
  const s = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(d);
  return s.replace(":00", "");
}

function zoneHour(d: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "numeric", hourCycle: "h23", timeZone: tz }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h + m / 60;
}

/** 24-hour window from 16 h before now to 8 h ahead, on whole hours. */
function windowStart(now: Date): Date {
  const start = new Date(now.getTime() - 16 * HOUR);
  start.setUTCMinutes(0, 0, 0);
  return start;
}

/** Business hours of `tz` intersecting [start, start+24h], as fractions of the window. */
function businessBand(start: Date, tz: string, from: number, to: number) {
  const out: { left: number; width: number }[] = [];
  for (let k = -1; k <= 1; k++) {
    const base = start.getTime() + k * 24 * HOUR;
    const offsetH = (from - zoneHour(new Date(base), tz) + 48) % 24;
    const s = base + offsetH * HOUR;
    const e = s + (to - from) * HOUR;
    const l = Math.max(0, (s - start.getTime()) / (24 * HOUR));
    const r = Math.min(1, (e - start.getTime()) / (24 * HOUR));
    if (r > l && !out.some((o) => Math.abs(o.left - l) < 0.01)) out.push({ left: l, width: r - l });
  }
  return out;
}

type Filter = "all" | "working" | "on_break" | "not_in" | "off";
const ORDER = { working: 0, on_break: 1, not_started: 2, off: 3 } as const;
const STATE_WORD: Record<WorkingNowRowDTO["state"], string> = { working: "Working", on_break: "On a break", off: "Off for the day", not_started: "Not in yet" };
const BREAK_WORD = { break: "On a break", lunch: "At lunch", prayer: "Prayer break" } as const;

/** The attendance state as a drawn glyph plus the word (DIRECTION.md §5.7). */
function StateWord({ r, now }: { r: WorkingNowRowDTO; now: Date }) {
  if (r.state === "working") return <StatusBadge tone="success">Working</StatusBadge>;
  if (r.state === "on_break") return <StatusBadge tone="warning">{r.breakKind ? BREAK_WORD[r.breakKind] : "On a break"}{r.breakStartedAt ? ` · ${fmtDuration((now.getTime() - new Date(r.breakStartedAt).getTime()) / 60_000)}` : ""}</StatusBadge>;
  if (r.state === "off") return <StatusBadge tone="neutral">Off for the day</StatusBadge>;
  const late = r.isShiftDay && r.shiftStart && new Date(r.shiftStart) < now;
  return <StatusBadge tone={late ? "warning" : "neutral"}>{r.isShiftDay ? (late ? "Not in yet" : `Not in yet · starts ${fmtTime(r.shiftStart!, r.timezone)}`) : "Day off"}</StatusBadge>;
}

/** "4 h 12 since 09:04" · "8 h 05 · out 18:10" in the viewer's zone. */
function sinceLine(r: WorkingNowRowDTO, viewerTz: string): string | null {
  if (!r.clockInAt) return null;
  if (r.state === "off") return `${fmtDuration(r.workedMinutes, { short: true })} · out ${r.clockOutAt ? fmtTime(r.clockOutAt, viewerTz) : "—"}`;
  return `${fmtDuration(r.workedMinutes, { short: true })} since ${fmtTime(r.clockInAt, viewerTz)}`;
}

/** The presence word for the list view, read live. */
function PresenceWord({ r }: { r: WorkingNowRowDTO }) {
  const p = usePresence(r.employeeId, r.presence);
  if (!p) return <span className="text-ink-muted">—</span>;
  const meta = STATUS_META[p.status];
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      <PresenceGlyph status={p.status} size={8} />
      <span className="shrink-0 text-ink">{meta.label}</span>
      {p.message && <span className="truncate text-ink-muted">· {p.message}</span>}
    </span>
  );
}

const col = dataTableColumns<WorkingNowRowDTO & { now: Date; viewerTz: string }>();
const columns = col.columns([
  col.accessor("name", {
    header: "Who",
    cell: (c) => (
      <span className="flex min-w-44 items-center gap-2.5">
        <UserAvatar name={c.row.original.name} src={c.row.original.avatarUrl} size="xs" />
        <span className="min-w-0">
          <span className="block truncate text-ink">{c.getValue()}</span>
          <span className="block truncate text-ink-muted">{c.row.original.designation}</span>
        </span>
      </span>
    ),
  }),
  col.display({ id: "status", header: "Status", cell: (c) => <PresenceWord r={c.row.original} /> }),
  col.display({ id: "attendance", header: "Clock", cell: (c) => <StateWord r={c.row.original} now={c.row.original.now} /> }),
  col.accessor("timezone", {
    header: "Where · local time",
    cell: (c) => (
      <span className="tabular whitespace-nowrap">
        <span className="text-ink">{cityOf(c.getValue())}</span>
        <span className="text-ink-muted">
          {" "}
          · {fmtTime(c.row.original.now, c.getValue())} {zoneAbbreviation(c.getValue(), c.row.original.now)}
          {c.row.original.workMode ? ` · ${c.row.original.workMode === "office" ? "Office" : "Remote"}` : ""}
        </span>
      </span>
    ),
  }),
  col.accessor("shiftStart", {
    header: "Shift",
    cell: (c) => {
      const r = c.row.original;
      if (!r.shiftStart || !r.shiftEnd) return <span className="text-ink-muted">No shift</span>;
      return (
        <span className="tabular whitespace-nowrap text-ink">
          {fmtTime(r.shiftStart, r.viewerTz)}–{fmtTime(r.shiftEnd, r.viewerTz)}
          <span className="text-ink-muted"> {zoneAbbreviation(r.viewerTz, r.now)}{r.isShiftDay ? "" : " · day off"}</span>
        </span>
      );
    },
  }),
  col.accessor("workedMinutes", {
    header: "Since",
    cell: (c) => {
      const line = sinceLine(c.row.original, c.row.original.viewerTz);
      return line ? <span className="tabular whitespace-nowrap text-ink">{line}</span> : <span className="text-ink-muted">—</span>;
    },
  }),
  col.accessor("lateMinutes", {
    header: "Note",
    cell: (c) => (c.getValue() ? <StatusBadge tone="warning">Started {fmtDuration(c.getValue()!)} late</StatusBadge> : <span className="text-ink-muted">—</span>),
  }),
]);

/**
 * Who is working now (DIRECTION.md §11.5, §13.5): a swimlane across the office zones where time is the
 * subject, with the list as the other view of the same rows. Filters are chips on a rule
 * with counts; the one orange object is the "now" line. Live updates settle rows in place
 * (keyed by person, no flash) and a polite live region reads the counts.
 */
export function WorkingNowBoard({ rows, viewerTz, nowIso }: { rows: WorkingNowRowDTO[]; viewerTz: string; nowIso: string }) {
  // NOTIF-05: clock-ins and presence changes refresh the board (deferred while the tab is hidden).
  useLiveList(["org", "presence"], { types: ["attendance.changed", "presence.changed"] });
  const router = useRouter();
  const now = useNow(30_000, nowIso);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"board" | "list">("board");

  const sorted = useMemo(() => [...rows].sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name)), [rows]);
  // Exclusive buckets shared with Home (L5): Working never includes breaks, Not in yet means the shift has started.
  const b = bucketRows(sorted, now);
  const shown = filter === "all" ? sorted : b[filter];
  const later = b.later.length;

  // The groups as face clusters with words (SURFACE-GUIDE §7): each is also the filter for the rows below.
  const groups: { id: Exclude<Filter, "all">; label: string; people: WorkingNowRowDTO[]; tone: string; hint: string }[] = [
    { id: "working", label: "Working", people: b.working, tone: "border-[color-mix(in_oklab,var(--ok-solid)_35%,var(--line))] bg-ok-bg", hint: "Clocked in now" },
    { id: "on_break", label: "On a break", people: b.on_break, tone: b.on_break.length ? "border-[color-mix(in_oklab,var(--wait-solid)_35%,var(--line))] bg-wait-bg" : "border-line bg-raised", hint: "Lunch, prayer or a short break" },
    { id: "not_in", label: "Not in yet", people: b.not_in, tone: b.not_in.length ? "border-[color-mix(in_oklab,var(--wait-solid)_35%,var(--line))] bg-wait-bg" : "border-line bg-raised", hint: later ? (b.not_in.length ? `Shift started · ${later} more start later` : `${later} start later today`) : b.not_in.length ? "Their shift has started" : "Everyone due is in" },
    { id: "off", label: "Off for the day", people: b.off, tone: "border-line bg-raised", hint: "Clocked out today" },
  ];

  return (
    <div className="min-w-0">
      <p className="sr-only" aria-live="polite">
        {b.working.length} working, {b.on_break.length} on a break, {b.not_in.length} not in yet, {b.off.length} off for the day.
      </p>
      <div className="flex flex-col gap-4">
        <div role="group" aria-label="Show people who are" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {groups.map((g) => {
            const active = filter === g.id;
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(active ? "all" : g.id)}
                className={cn(
                  "flex min-h-[5.5rem] flex-col items-start gap-2 rounded-[var(--r-tile)] border p-4 text-left outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
                  g.tone,
                  active ? "ring-2 ring-action ring-offset-2 ring-offset-canvas" : "fine:hover:border-line-strong",
                )}
              >
                <span className="flex w-full items-baseline justify-between gap-2">
                  <span className="text-body font-semibold text-ink">{g.label}</span>
                  <span className="kw-figure-sm text-ink">{g.people.length}</span>
                </span>
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="flex items-center gap-1" aria-hidden>
                    {g.people.slice(0, 5).map((p) => (
                      <UserAvatar key={p.employeeId} name={p.name} src={p.avatarUrl} size="xs" />
                    ))}
                    {g.people.length > 5 && <span className="pl-1 text-meta font-semibold text-ink-2">+{g.people.length - 5}</span>}
                    {g.people.length === 0 && <span className="text-meta whitespace-nowrap text-ink-2">No one</span>}
                  </span>
                  <span className="text-right text-meta text-ink-2">{g.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-meta text-ink-2">{filter === "all" ? `Showing everyone (${rows.length}). Press a group to show only those people.` : `Showing ${groups.find((g) => g.id === filter)?.label.toLowerCase()} only.`}</p>
          {filter !== "all" && (
            <Button variant="ghost" size="sm" onClick={() => setFilter("all")}>
              Show everyone
            </Button>
          )}
        </div>
        <div role="group" aria-label="View" className="hidden h-9 self-start rounded-[12px] border border-line bg-surface p-[3px] md:inline-flex">
          {(["board", "list"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn("kw-control inline-flex h-full items-center rounded-[3px] px-2.5 text-colhead transition-colors duration-(--dur-ui) ease-out", view === v ? "bg-slab text-ink shadow-slab" : "text-ink-muted fine:hover:text-ink")}
            >
              {v === "board" ? "Swimlane" : "List"}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="mt-6 text-body text-ink-muted">No one matches that filter.</p>
      ) : (
        <>
          <div className={cn("mt-5", view === "board" ? "hidden md:block" : "hidden")}>
            <Swimlane rows={shown} viewerTz={viewerTz} now={now} />
          </div>
          <div className={cn("mt-5", view === "list" ? "" : "md:hidden")}>
            <DataTable
              columns={columns}
              data={shown.map((r) => ({ ...r, now, viewerTz }))}
              caption="Everyone in view, with status, local time and shift"
              getRowId={(r) => r.employeeId}
              pageSize={50}
              stickyHeader={false}
              onRowClick={(r) => router.push(`/directory/${r.employeeId}`)}
              mobileCard={(r) => (
                <div className="flex items-start gap-3">
                  <UserAvatar name={r.name} src={r.avatarUrl} size="sm" presence={<LivePresenceDot employeeId={r.employeeId} initial={r.presence} />} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="truncate text-body text-ink">{r.name}</p>
                      <span className="tabular shrink-0 text-cell text-ink-muted">
                        {fmtTime(now, r.timezone)} {zoneAbbreviation(r.timezone, now)}
                      </span>
                    </div>
                    <p className="truncate text-cell text-ink-muted">
                      {cityOf(r.timezone)}
                      {r.shiftStart && r.shiftEnd ? ` · ${fmtTime(r.shiftStart, viewerTz)}–${fmtTime(r.shiftEnd, viewerTz)} ${zoneAbbreviation(viewerTz, now)}` : " · no shift"}
                      {r.workMode ? ` · ${r.workMode === "office" ? "Office" : "Remote"}` : ""}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-cell">
                      <StateWord r={r} now={now} />
                      {sinceLine(r, viewerTz) && <span className="tabular text-ink-muted">{sinceLine(r, viewerTz)}</span>}
                      {r.lateMinutes ? <StatusBadge tone="warning">{fmtDuration(r.lateMinutes)} late</StatusBadge> : null}
                    </div>
                  </div>
                </div>
              )}
            />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The swimlane: one 24-hour window, the primary office's hours as a wash and the second office's
 * hours (company settings; omitted with one office) hatched, each
 * person's shift as the Line track, time clocked as Ink (6px, 2px gaps), an open break in Muted,
 * a finished day in Ink at 45%, and one Signal line for now across every row.
 */
function Swimlane({ rows, viewerTz, now }: { rows: WorkingNowRowDTO[]; viewerTz: string; now: Date }) {
  const start = useMemo(() => windowStart(now), [now]);
  const end = new Date(start.getTime() + 24 * HOUR);
  const pos = (iso: string | Date) => ((typeof iso === "string" ? new Date(iso) : iso).getTime() - start.getTime()) / (24 * HOUR);
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const nowX = clamp(pos(now));
  const ticks = Array.from({ length: 9 }, (_, i) => new Date(start.getTime() + i * 3 * HOUR));
  const region = useRegion();
  const zoneA = region.defaultTimezone;
  // The default office and the first other office zone (the band shows two; the clock lists them all).
  const zoneB = otherOfficeZone(zoneA, region);
  const bandsA = businessBand(start, zoneA, 9, 18);
  const bandsB = zoneB ? businessBand(start, zoneB, 9, 17) : [];
  const dst = [zoneA, zoneB].some((z) => z && zoneAbbreviation(z, new Date(Date.UTC(now.getUTCFullYear(), 0, 15))) !== zoneAbbreviation(z, new Date(Date.UTC(now.getUTCFullYear(), 6, 15))));
  const dayTime = (d: Date, tz: string) => new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(d);

  return (
    <section aria-labelledby="swimlane-title" className="slab">
      <div className="slab__head flex-wrap gap-y-1">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <h2 id="swimlane-title" className="kw-sub shrink-0 text-ink">
            {zoneB ? `Shifts across ${cityOf(zoneA)} and ${cityOf(zoneB)}` : `Shifts in ${cityOf(zoneA)}`}
          </h2>
          <span className="tabular text-cell text-ink-muted">
            {dayTime(start, viewerTz)} → {dayTime(end, viewerTz)} {zoneAbbreviation(viewerTz, end)} · updates live
          </span>
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-cell text-ink-muted" aria-hidden>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-4 bg-ink/[0.07]" /> {cityOf(zoneA)} office hours
          </span>
          {zoneB && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-4 bg-[repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--ink)_14%,transparent)_4px_5px)]" /> {cityOf(zoneB)} office hours
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-4 rounded-[2px] bg-ok-solid" /> Clocked in
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="hatch h-2 w-4 rounded-[2px] text-wait-solid" /> Break
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="box-border h-2 w-4 rounded-[2px] border-[1.5px] border-ink-subtle" /> Shift
          </span>
          <span className="inline-flex items-center gap-1.5">
            {/* Every mark here is at least 3:1 against the lane in both themes (WCAG 1.4.11; ratios in DESIGN.md). */}
            <span className="h-3 w-0.5 bg-ink" /> Now
          </span>
        </p>
      </div>
      <div className="slab__body px-0 pb-0 md:px-0 md:pb-0">
        <div className="overflow-x-auto">
          <div className="min-w-[760px]">
            {/* Two axes: the same instants read in both zones. */}
            <div className="grid grid-cols-[15rem_minmax(0,1fr)_13rem] border-b border-line-strong">
              <div className="sticky left-0 z-10 flex flex-col justify-end gap-0.5 bg-slab px-5 pb-2 text-colhead text-ink-muted">
                <span>
                  {cityOf(zoneA)} · {zoneAbbreviation(zoneA, now)}
                </span>
                {zoneB && (
                  <span>
                    {cityOf(zoneB)} · {zoneAbbreviation(zoneB, now)}
                  </span>
                )}
              </div>
              <div className="relative h-11">
                {ticks.map((t, i) => (
                  <div key={i} className={cn("tabular absolute bottom-2 flex flex-col gap-0.5 text-colhead", i === 0 ? "left-0 items-start" : i === 8 ? "right-0 items-end" : "-translate-x-1/2")} style={i > 0 && i < 8 ? { left: `${(i / 8) * 100}%` } : undefined}>
                    <span className="text-ink">{tick(t, zoneA)}</span>
                    {zoneB && <span className="text-ink-2">{tick(t, zoneB)}</span>}
                  </div>
                ))}
              </div>
              <div className="flex items-end justify-end px-5 pb-2 text-colhead text-ink-muted">Status · since</div>
            </div>
            <ul className="relative">
              {rows.map((r) => {
                const s = r.shiftStart ? clamp(pos(r.shiftStart)) : null;
                const e = r.shiftEnd ? clamp(pos(r.shiftEnd)) : null;
                const inX = r.clockInAt ? clamp(pos(r.clockInAt)) : null;
                const outX = r.clockOutAt ? clamp(pos(r.clockOutAt)) : r.state === "working" || r.state === "on_break" ? nowX : null;
                const brk = r.state === "on_break" && r.breakStartedAt ? clamp(pos(r.breakStartedAt)) : null;
                const live = r.state === "working" || r.state === "on_break";
                const since = sinceLine(r, viewerTz);
                return (
                  <li key={r.employeeId} className="grid grid-cols-[15rem_minmax(0,1fr)_13rem] border-b border-line last:border-b-0">
                    <div className="sticky left-0 z-10 flex min-w-0 items-center gap-2.5 bg-slab px-5 py-2">
                      <UserAvatar name={r.name} src={r.avatarUrl} size="sm" presence={<LivePresenceDot employeeId={r.employeeId} initial={r.presence} />} />
                      <div className="min-w-0">
                        <p className="truncate text-cell text-ink">{r.name}</p>
                        <p className="tabular truncate text-colhead font-normal text-ink-muted">
                          {fmtTime(now, r.timezone)} {zoneAbbreviation(r.timezone, now)} · {cityOf(r.timezone)}
                          {r.workMode ? ` · ${r.workMode === "office" ? "Office" : "Remote"}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="relative h-12">
                      {bandsA.map((b, i) => (
                        <div key={`a${i}`} className="absolute inset-y-0 bg-ink/[0.045]" style={{ left: `${b.left * 100}%`, width: `${b.width * 100}%` }} aria-hidden />
                      ))}
                      {bandsB.map((b, i) => (
                        <div key={`b${i}`} className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,transparent_0_4px,color-mix(in_oklab,var(--ink)_9%,transparent)_4px_5px)]" style={{ left: `${b.left * 100}%`, width: `${b.width * 100}%` }} aria-hidden />
                      ))}
                      {s !== null && e !== null && e > s && r.isShiftDay && (
                        <div className="absolute top-1/2 box-border h-2 -translate-y-1/2 rounded-[2px] border-[1.5px] border-ink-subtle" style={{ left: `${s * 100}%`, width: `${(e - s) * 100}%` }} aria-hidden />
                      )}
                      {inX !== null && outX !== null && outX > inX && (
                        <div
                          className={cn("absolute top-1/2 h-1.5 -translate-y-1/2 rounded-[2px] shadow-[0_0_0_1px_var(--slab)]", live ? "bg-ok-solid" : "bg-ink-3")}
                          style={{ left: `${inX * 100}%`, width: `${Math.max(0.004, outX - inX) * 100}%` }}
                          aria-hidden
                        />
                      )}
                      {brk !== null && (
                        <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-[2px] hatch text-wait-solid bg-surface shadow-[0_0_0_1px_var(--slab)]" style={{ left: `${brk * 100}%`, width: `${Math.max(0.004, nowX - brk) * 100}%` }} aria-hidden />
                      )}
                      <p className="sr-only">
                        {r.name}: {STATE_WORD[r.state]}
                        {r.shiftStart && r.shiftEnd ? `, shift ${fmtTime(r.shiftStart, viewerTz)} to ${fmtTime(r.shiftEnd, viewerTz)} ${zoneAbbreviation(viewerTz, now)}` : ""}
                        {r.clockInAt ? `, clocked in ${fmtTime(r.clockInAt, viewerTz)}` : ""}
                        {since ? `, ${since}` : ""}
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-col items-end justify-center gap-0.5 px-5 py-2 text-right text-colhead font-normal text-ink-2 tabular">
                      <StateWord r={r} now={now} />
                      {/* Its own line, never clipped (the "since" detail used to be cut to "6h 13m si…"). */}
                      {since && <span className="hidden xl:block">{since}</span>}
                    </div>
                  </li>
                );
              })}
              {/* One now line across every row (the screen's live mark); transform only. */}
              <div className="pointer-events-none absolute inset-y-0 right-[13rem] left-[15rem] @container" aria-hidden>
                <div className="absolute inset-y-0 left-0 w-0.5 bg-signal transition-transform duration-(--dur-lift) ease-out" style={{ "--x": nowX, transform: "translateX(calc(var(--x) * 100cqw - 1px))" } as CSSProperties} />
              </div>
            </ul>
            <p className="tabular px-5 py-2 text-colhead font-normal text-ink-muted">
              Now {fmtTime(now, zoneA)} {zoneAbbreviation(zoneA, now)}
              {zoneB ? ` · ${fmtTime(now, zoneB)} ${zoneAbbreviation(zoneB, now)}` : ""}
              {dst ? " · Office hours move by one hour when daylight saving time changes." : ""} The green line is time clocked in; the grey outline is the shift.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

