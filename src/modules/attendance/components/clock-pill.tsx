"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Building2, ChevronDown, Clock, Coffee, House, LogIn, LogOut, MessageCircleMore, Mosque, Play, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { STATUS_META, type PresenceDTO } from "@/modules/presence/statuses";
import { usePresence } from "@/modules/presence/components/use-presence";
import { LiveStatusWord, PresenceStatusDialog } from "@/modules/presence/components/presence-control";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { useMobileNode, type ClockTone } from "@/components/shell/mobile-bar";
import { fmtClock, fmtHm } from "@/platform/time/display";
import { BREAK_LABELS, liveWorkedMinutes, MODE_LABELS, type BreakKindValue, type ClockStateDTO, type WorkModeValue } from "../dto";
import { useClock } from "./clock-control";
import { useNow } from "./hooks";

/** The portal records when you clock in and out. Nothing else. (DIRECTION-V3 §10 trust line) */
export const TRUST_LINE = "The portal records when you clock in and out. Nothing else.";

const BREAK_ICON: Record<BreakKindValue, LucideIcon> = { break: Coffee, lunch: UtensilsCrossed, prayer: Mosque };
const MODE_ICON: Record<WorkModeValue, LucideIcon> = { office: Building2, remote: House };

type Phase = "out" | "off" | "working" | "break";

/** The one clock vocabulary (DIRECTION-V3 §9, ban A1–A3): the same words in the pill, the phone centre and menus. */
function describe(s: ClockStateDTO, now: Date) {
  const worked = liveWorkedMinutes(s, now);
  const brk = s.open?.openBreak ?? null;
  const phase: Phase = s.open ? (brk ? "break" : "working") : s.lastClockOutIso ? "off" : "out";
  const breakMin = brk ? (now.getTime() - new Date(brk.startedAt).getTime()) / 60_000 : 0;
  const word =
    phase === "working" ? "Working" : phase === "break" ? (brk!.kind === "prayer" ? "Prayer break" : brk!.kind === "lunch" ? "At lunch" : "On a break") : phase === "off" ? "Clocked out" : "Not clocked in";
  const detail = phase === "working" ? fmtHm(worked) : phase === "break" ? fmtHm(breakMin) : phase === "off" ? fmtHm(worked) : null;
  const tone: ClockTone = phase === "working" ? "ok" : phase === "break" ? (brk!.kind === "prayer" ? "teal" : "wait") : phase === "off" ? "neutral" : "action";
  return { phase, worked, brk, breakMin, word, detail, tone };
}

function spoken(word: string, detail: string | null) {
  if (!detail) return word;
  return `${word}, ${detail.replace(/(\d+)h/, "$1 hours").replace(/(\d+)m/, "$1 minutes")}`;
}

/**
 * The clock pill (DIRECTION-V3 §9): the ONE control for clock and status, in the top bar. Shape + word +
 * elapsed time + ▾ ("● Working · 4h 08m ▾"). Its menu opens with the most likely next step (End break
 * while on a break, Clock in when out, Take a break while working), then the other breaks, a status,
 * Office/Remote and Clock out with the trust line. On phones the same menu is a bottom sheet opened from
 * the bottom bar's centre cell, which shows the same words. Behaviour is the attendance module's
 * (actions unchanged); this is presentation.
 */
export function ClockPill({ initial, presence }: { initial: ClockStateDTO; presence?: { initial: PresenceDTO; readOnly: boolean } | null }) {
  const c = useClock(initial, "header");
  const now = useNow(30_000, initial.nowIso);
  const s = c.state;
  const d = describe(s, now);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const tz = s.timezone;

  // Your own status (E4): on phones the bottom bar has no room for the status pill, so a status set by
  // hand ("In a meeting") replaces "Working" in the centre cell and is named in the sheet.
  const live = usePresence(s.employeeId, presence?.initial ?? null);
  const ownStatus = presence && live && live.source === "manual" && live.status !== "available" && live.status !== "off" ? STATUS_META[live.status] : null;
  // Phones: the bottom bar's centre cell shows the same state and opens the status sheet.
  useMobileNode({
    label: "Open the clock menu",
    icon: d.phase === "working" ? Clock : d.phase === "break" ? Coffee : LogIn,
    slot: "clock",
    disabled: c.pending,
    state: { word: d.phase === "out" || d.phase === "off" ? "Clock in" : d.phase === "working" && ownStatus ? ownStatus.short : d.word, detail: d.phase === "out" ? MODE_LABELS[s.defaultMode] : (d.detail ?? undefined), tone: d.phase === "off" ? "neutral" : d.tone },
    onSelect: () => setSheetOpen(true),
  });

  const statusDialog = presence ? <PresenceStatusDialog initial={presence.initial} readOnly={presence.readOnly} open={statusOpen} onOpenChange={setStatusOpen} /> : null;

  const headline =
    d.phase === "working"
      ? `Working since ${fmtClock(s.open!.clockInAt, tz)}`
      : d.phase === "break"
        ? `${d.word} since ${fmtClock(d.brk!.startedAt, tz)}`
        : d.phase === "off"
          ? `Clocked out at ${fmtClock(s.lastClockOutIso!, tz)}`
          : s.shift?.isShiftDay
            ? `Your shift is ${fmtClock(s.shift.startIso, tz)} – ${fmtClock(s.shift.endIso, tz)}`
            : "You are not clocked in";
  const subline = `${s.open ? `${MODE_LABELS[s.open.workMode]} · ${fmtHm(d.worked)} worked today` : d.phase === "off" ? `${fmtHm(d.worked)} worked today` : "Pick where you are working today."}${ownStatus ? ` · Your status: ${ownStatus.label}${live?.message ? `, “${live.message}”` : ""}` : ""}`;

  /* -------------------------------------------------- shared rows (menu and sheet) */
  type Row = { key: string; icon: LucideIcon; label: string; hint?: string; onSelect: () => void; busy?: boolean };
  const rows: Row[] = [];
  if (!s.open) {
    const modes: WorkModeValue[] = s.defaultMode === "office" ? ["office", "remote"] : ["remote", "office"];
    for (const m of modes)
      rows.push({ key: `in-${m}`, icon: m === s.defaultMode ? LogIn : MODE_ICON[m], label: `Clock in · ${MODE_LABELS[m]}`, hint: m === s.defaultMode ? "Last used" : undefined, onSelect: () => c.clockIn(m), busy: c.busy === "in" });
  } else if (d.brk) {
    rows.push({ key: "end", icon: Play, label: "End break", hint: "I'm back", onSelect: () => c.endBreak(), busy: c.busy === "endbreak" });
  } else {
    rows.push({ key: "break", icon: Coffee, label: "Take a break", onSelect: () => c.startBreak("break"), busy: c.busy === "break" });
    rows.push({ key: "lunch", icon: UtensilsCrossed, label: "Lunch", onSelect: () => c.startBreak("lunch") });
    rows.push({ key: "prayer", icon: BREAK_ICON.prayer, label: BREAK_LABELS.prayer, onSelect: () => c.startBreak("prayer") });
  }
  const extra: Row[] = [];
  if (presence) extra.push({ key: "status", icon: MessageCircleMore, label: "In a meeting, focus or another status…", onSelect: () => setStatusOpen(true) });
  if (s.open) {
    const other: WorkModeValue = s.open.workMode === "office" ? "remote" : "office";
    extra.push({ key: "mode", icon: MODE_ICON[other], label: `Switch to ${MODE_LABELS[other].toLowerCase()}`, onSelect: () => c.setMode(other) });
  }

  /* -------------------------------------------------- the pill */
  const pillTone =
    d.phase === "working"
      ? "border-line bg-surface text-ink"
      : d.phase === "break"
        ? d.brk!.kind === "prayer"
          ? "border-transparent bg-a-teal-tile text-ink"
          : "border-transparent bg-wait-bg text-wait-ink"
        : d.phase === "off"
          ? "border-line bg-surface text-ink"
          : "border-transparent bg-action-tint text-action-tint-ink";
  const mark =
    d.phase === "working" ? (
      <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-ok-solid" />
    ) : d.phase === "break" ? (
      (() => {
        const Icon = BREAK_ICON[d.brk!.kind];
        return <Icon aria-hidden className="size-4 shrink-0" />;
      })()
    ) : d.phase === "off" ? (
      <span aria-hidden className="size-2.5 shrink-0 rounded-full shadow-[inset_0_0_0_2px_var(--neutral-solid)]" />
    ) : (
      <LogIn aria-hidden className="size-4 shrink-0" />
    );

  const menuRows = (r: Row) => {
    const Icon = r.icon;
    return (
      <DropdownMenuItem key={r.key} onSelect={r.onSelect} className="min-h-11">
        {r.busy ? <Spinner /> : <Icon />}
        <span className="flex-1">{r.label}</span>
        {r.hint && <span className="text-meta font-normal text-ink-3">{r.hint}</span>}
      </DropdownMenuItem>
    );
  };

  const sheetRow = (r: Row, primary = false): ReactNode => {
    const Icon = r.icon;
    return (
      <button
        key={r.key}
        type="button"
        onClick={() => {
          r.onSelect();
          setSheetOpen(false);
        }}
        aria-disabled={c.pending || undefined}
        className={cn(
          "kw-control kw-press flex min-h-14 w-full items-center gap-3.5 rounded-[var(--r-control)] px-4 text-left text-body font-semibold",
          primary ? "bg-action-tint text-action-tint-ink" : "bg-surface text-ink ring-1 ring-line",
        )}
      >
        <Icon className="size-5 shrink-0" aria-hidden />
        <span className="flex-1">{r.label}</span>
        {r.hint && <span className="text-ui font-medium">{r.hint}</span>}
      </button>
    );
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            ref={trigger}
            type="button"
            aria-label={`${spoken(d.word, d.detail)}. Open the clock menu`}
            className={cn(
              "kw-control kw-press inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-ui font-semibold whitespace-nowrap shadow-1 transition-colors duration-(--dur-hover) aria-expanded:ring-2 aria-expanded:ring-line-strong",
              pillTone,
            )}
          >
            {c.pending ? <Spinner className="size-4" /> : mark}
            <span>{d.phase === "working" && presence ? <LiveStatusWord initial={presence.initial} fallback="Working" /> : d.phase === "out" ? "Clock in" : d.word}</span>
            {d.detail && (
              <span className="tabular font-medium" aria-hidden>
                · {d.detail}
              </span>
            )}
            <ChevronDown className="size-4 shrink-0" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <DropdownMenuLabel className="pt-2.5 pb-2">
            <span className="block text-ui font-semibold text-ink">{headline}</span>
            <span className="mt-0.5 block text-meta font-normal text-ink-2">{subline}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>{rows.map(menuRows)}</DropdownMenuGroup>
          {extra.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>{extra.map(menuRows)}</DropdownMenuGroup>
            </>
          )}
          {s.open && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => c.clockOut()} className="min-h-11">
                {c.busy === "out" ? <Spinner /> : <LogOut />}
                Clock out
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/attendance">
              <Clock /> Open attendance and timesheet
            </Link>
          </DropdownMenuItem>
          <p className="px-3 pt-1.5 pb-2 text-meta text-ink-2">{TRUST_LINE}</p>
        </DropdownMenuContent>
      </DropdownMenu>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="gap-0">
          <SheetHeader className="pb-4">
            <SheetTitle>{headline}</SheetTitle>
            <SheetDescription>{subline}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-2 overflow-y-auto px-5 pb-5">
            {rows.map((r, i) => sheetRow(r, i === 0))}
            {extra.map((r) => sheetRow(r))}
            {s.open && (
              <Button
                variant="outline"
                size="lg"
                className="mt-2 h-14 w-full text-body"
                onClick={() => {
                  c.clockOut();
                  setSheetOpen(false);
                }}
                aria-disabled={c.pending || undefined}
              >
                <LogOut aria-hidden /> Clock out
              </Button>
            )}
            <Link href="/attendance" onClick={() => setSheetOpen(false)} className="kw-control mt-1 flex min-h-12 items-center justify-center gap-2 rounded-[var(--r-control)] text-ui font-semibold text-action-ink">
              Open attendance and timesheet
            </Link>
            <p className="text-center text-meta text-ink-2">{TRUST_LINE}</p>
          </div>
        </SheetContent>
      </Sheet>
      {statusDialog}
    </>
  );
}
