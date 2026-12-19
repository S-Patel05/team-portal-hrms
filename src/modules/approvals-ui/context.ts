import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import type { Actor } from "@/platform/authz/actor";
import { addDaysToDate, eachDate, isoWeekday, localDate } from "@/platform/time";
import { teamMemberships } from "@/modules/org/schema";
import { balanceCardsFor, getLeaveRequest, teamCalendar } from "@/modules/leave/service";
import { UNITS_PER_DAY } from "@/modules/leave/lib/units";
import { balanceTotalUnits } from "@/modules/leave/components/leave-ui";

/**
 * Decision context for an approval (DIRECTION-V3 §9 "Decision row / card", SURFACE-GUIDE §4): what an
 * approver needs BEFORE deciding, said in words. Read-only; every lookup goes through the owning
 * module's own service so its permission and privacy rules still apply (a colleague's leave type stays
 * hidden when the leave module hides it). Anything the approver may not see is simply left out.
 */

export type DayKind = "leave" | "half" | "weekend" | "holiday" | "off";

export interface LeaveDecisionContext {
  kind: "leave";
  leaveTypeName: string;
  paid: boolean;
  startDate: string;
  endDate: string;
  /** Working days counted, in days (0.5 steps). */
  days: number;
  /** Calendar days from the first to the last day, each with its kind and teammates away that day. */
  strip: { date: string; kind: DayKind; holidayName: string | null; away: string[] }[];
  holidays: { date: string; name: string }[];
  /** Days between sending the request and its first day (requester's calendar). */
  noticeDays: number;
  /**
   * Days left of this leave type before and after this request; null when the approver can't see balances.
   * `total` is what "of 16" counts everywhere (entitlement plus carry-over and adjustments, the same
   * `balanceTotalUnits` the Leave page and Home use), so one balance never reads as two totals.
   */
  balance: { before: number; after: number; total: number | null; unlimited: boolean } | null;
  teammatesOut: { id: string; name: string; image: string | null; status: "approved" | "pending"; typeName: string | null; from: string; to: string; days: number }[];
  reason: string | null;
}

export interface CorrectionDecisionContext {
  kind: "correction";
  workDate: string;
  changes: { label: string; before: string; after: string }[];
  reason: string | null;
}

export type DecisionContext = LeaveDecisionContext | CorrectionDecisionContext;

const daysOf = (units: number) => units / UNITS_PER_DAY;

async function leaveContext(actor: Actor, leaveRequestId: string, pending: boolean): Promise<LeaveDecisionContext | null> {
  const detail = await getLeaveRequest(actor, leaveRequestId).catch(() => null);
  if (!detail) return null;
  const r = detail.request;
  const counted = new Map(r.days.map((d) => [d.date, d.units] as const));

  // Balance for this type: "available" already holds this request back while it waits.
  let balance: LeaveDecisionContext["balance"] = null;
  const cards = await balanceCardsFor(actor, r.employeeId).catch(() => null);
  const card = cards?.find((c) => c.leaveTypeId === r.leaveTypeId);
  if (card) {
    const after = daysOf(card.balance.available);
    const before = pending ? daysOf(card.balance.available + r.units) : after;
    balance = { before, after, total: card.unlimited ? null : daysOf(balanceTotalUnits(card)), unlimited: card.unlimited };
  }

  // Teammates away on the same days: the requester's primary team, through the leave calendar's own visibility rules.
  const [primary] = await db
    .select({ teamId: teamMemberships.teamId })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.employeeId, r.employeeId), eq(teamMemberships.isPrimary, true), isNull(teamMemberships.leftAt)));
  const months = [...new Set([r.startDate.slice(0, 7), r.endDate.slice(0, 7)])];
  const calendars = await Promise.all(months.map((month) => teamCalendar(actor, { month, teamId: primary?.teamId ?? null }).catch(() => null)));
  const people = new Map<string, { id: string; name: string; image: string | null }>();
  const away = new Map<string, { status: "approved" | "pending"; typeName: string | null; dates: Set<string> }>();
  const holidayByDate = new Map<string, string>();
  let workWeek: number[] = [1, 2, 3, 4, 5];
  for (const cal of calendars) {
    if (!cal) continue;
    workWeek = cal.workWeek ?? workWeek;
    for (const p of cal.people) people.set(p.id, { id: p.id, name: p.name, image: p.image });
    const requesterCal = cal.people.find((p) => p.id === r.employeeId)?.calendarCode;
    for (const h of (requesterCal ? cal.holidays[requesterCal] : []) ?? []) if (h.date >= r.startDate && h.date <= r.endDate) holidayByDate.set(h.date, h.name);
    for (const l of cal.leaves) {
      if (l.employeeId === r.employeeId) continue;
      const inRange = l.days.filter((d) => d.date >= r.startDate && d.date <= r.endDate);
      if (!inRange.length) continue;
      const key = `${l.employeeId}:${l.status}`;
      const entry = away.get(key) ?? { status: l.status, typeName: l.typeName, dates: new Set<string>() };
      for (const d of inRange) entry.dates.add(d.date);
      away.set(key, entry);
    }
  }
  const teammatesOut = [...away.entries()]
    .map(([key, v]) => {
      const id = key.split(":")[0]!;
      const p = people.get(id);
      const dates = [...v.dates].sort();
      return p ? { id, name: p.name, image: p.image, status: v.status, typeName: v.typeName, from: dates[0]!, to: dates[dates.length - 1]!, days: dates.length } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => (a.status === b.status ? a.from.localeCompare(b.from) : a.status === "approved" ? -1 : 1));

  const allDates = eachDate(r.startDate, r.endDate).slice(0, 42);
  const strip = allDates.map((date) => {
    const units = counted.get(date);
    const holidayName = holidayByDate.get(date) ?? null;
    const kind: DayKind = units ? (units < UNITS_PER_DAY ? "half" : "leave") : holidayName ? "holiday" : !workWeek.includes(isoWeekday(date)) ? "weekend" : "off";
    const names = teammatesOut.filter((t) => t.from <= date && t.to >= date && away.get(`${t.id}:${t.status}`)?.dates.has(date)).map((t) => t.name);
    return { date, kind, holidayName, away: names };
  });

  const sent = localDate(new Date(r.submittedAt), detail.request.employeeTimezone ?? actor.timezone);
  let notice = 0;
  for (let d = sent; d < r.startDate && notice < 400; d = addDaysToDate(d, 1)) notice++;

  return {
    kind: "leave",
    leaveTypeName: r.leaveTypeName,
    paid: r.paid,
    startDate: r.startDate,
    endDate: r.endDate,
    days: daysOf(r.units),
    strip,
    holidays: [...holidayByDate.entries()].map(([date, name]) => ({ date, name })),
    noticeDays: notice,
    balance,
    teammatesOut,
    reason: r.reason,
  };
}

/** "08:50–no clock-out → 09:04–18:20 · reason" (the attendance module's summary) as before → after lines. */
function correctionContext(data: Record<string, unknown>, summary: string | null): CorrectionDecisionContext | null {
  const workDate = typeof data.workDate === "string" ? data.workDate : null;
  if (!workDate) return null;
  const [change, ...rest] = (summary ?? "").split(" · ");
  const m = /^(.+?)\s*→\s*(.+)$/.exec(change ?? "");
  const word = (v: string | undefined) => (!v || /^no /i.test(v.trim()) || v.trim() === "—" ? "None" : v.trim());
  const changes: CorrectionDecisionContext["changes"] = [];
  if (m) {
    const [bIn, bOut] = m[1]!.split("–");
    const [aIn, aOut] = m[2]!.split("–");
    changes.push({ label: "Clock-in", before: word(bIn), after: word(aIn) });
    changes.push({ label: "Clock-out", before: word(bOut), after: word(aOut) });
  }
  return { kind: "correction", workDate, changes: changes.filter((c) => c.before !== c.after), reason: m ? rest.join(" · ") || null : summary };
}

export async function decisionContext(
  actor: Actor,
  request: { type: string; subjectId: string; status: string; summary: string | null; data: Record<string, unknown> },
): Promise<DecisionContext | null> {
  try {
    if (request.type === "leave.request") return await leaveContext(actor, request.subjectId, request.status === "pending");
    if (request.type === "attendance.correction") return correctionContext(request.data, request.summary);
  } catch {
    // Context is a help, never a blocker: the request still opens and can be decided.
  }
  return null;
}
