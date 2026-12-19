import "server-only";
import type { Actor } from "@/platform/authz/actor";
import { todayIn } from "@/platform/time";
import { balanceCardsFor, listLeaveTypes, teamCalendar } from "./service";
import type { RequestableType } from "./components/request-leave-dialog";
import { balanceTotalUnits } from "./components/leave-ui";

/**
 * What an approver needs beside Approve (DIRECTION-V3 §9 Decision row, audit implication 8): the
 * requester's balance of this type before and after, and teammates already away on the same days.
 * Reads only what the approver may already see (balance: `canSeeEmployeeLeave`; teammates: the team
 * calendar's own visibility). Returns null pieces when a read is not allowed.
 */
export async function decisionContext(
  actor: Actor,
  r: { employeeId: string; leaveTypeId: string; units: number; status: string; startDate: string; endDate: string },
): Promise<{ before: number | null; after: number | null; total: number | null; typeCode: string | null; overlap: { id: string; name: string; image: string | null; dates: string[]; status: "approved" | "pending" }[] }> {
  const months: string[] = [];
  for (let m = r.startDate.slice(0, 7); m <= r.endDate.slice(0, 7); m = nextMonth(m)) months.push(m);
  const [cards, cals] = await Promise.all([
    balanceCardsFor(actor, r.employeeId).catch(() => null),
    Promise.all(months.slice(0, 3).map((m) => teamCalendar(actor, { month: m }).catch(() => null))),
  ]);
  const card = cards?.find((c) => c.leaveTypeId === r.leaveTypeId) ?? null;
  // `available` already excludes days held for waiting requests and days taken, so for a waiting or
  // approved request "before" adds this request back and "after" is what is left now.
  const counts = r.status === "pending" || r.status === "approved";
  const before = card && !card.unlimited ? card.balance.available + (counts ? r.units : 0) : null;
  const after = card && !card.unlimited ? card.balance.available : null;
  const overlap = new Map<string, { id: string; name: string; image: string | null; dates: string[]; status: "approved" | "pending" }>();
  for (const cal of cals) {
    if (!cal) continue;
    const people = new Map(cal.people.map((p) => [p.id, p]));
    for (const l of cal.leaves) {
      if (l.employeeId === r.employeeId) continue;
      const p = people.get(l.employeeId);
      if (!p) continue;
      for (const d of l.days) {
        if (d.date < r.startDate || d.date > r.endDate) continue;
        const o = overlap.get(p.id) ?? { id: p.id, name: p.name, image: p.image, dates: [], status: l.status };
        if (!o.dates.includes(d.date)) o.dates.push(d.date);
        if (l.status === "approved") o.status = "approved";
        overlap.set(p.id, o);
      }
    }
  }
  return {
    before,
    after,
    total: card && !card.unlimited ? balanceTotalUnits(card) : null,
    typeCode: card?.code ?? null,
    overlap: [...overlap.values()].map((o) => ({ ...o, dates: o.dates.sort() })),
  };
}

function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

/**
 * Everything the Request leave sheet needs, read once on the server: the requestable types with what
 * is left and what it counts against, and this month and next for the calendar (no wait on open).
 */
export async function requestSheetProps(actor: Actor): Promise<{ types: RequestableType[]; today: string; initialMonths: PickerMonth[] }> {
  const today = todayIn(actor.timezone);
  const [cards, types, a, b] = await Promise.all([
    balanceCardsFor(actor),
    listLeaveTypes(actor),
    pickerMonth(actor, today.slice(0, 7)).catch(() => null),
    pickerMonth(actor, nextMonth(today.slice(0, 7))).catch(() => null),
  ]);
  const byType = new Map(cards.map((c) => [c.leaveTypeId, c]));
  const requestable: RequestableType[] = types
    .filter((t) => t.policy)
    .map((t) => {
      const card = byType.get(t.id);
      return {
        id: t.id,
        code: t.code,
        name: t.name,
        color: t.color,
        paid: t.paid,
        description: t.description,
        halfDayAllowed: t.policy!.halfDayAllowed,
        unlimited: t.policy!.unlimited,
        minNoticeDays: t.policy!.minNoticeDays,
        requiresAttachment: t.policy!.requiresAttachment,
        available: card?.balance.available ?? 0,
        total: card && !card.unlimited ? balanceTotalUnits(card) : 0,
      };
    });
  return { types: requestable, today, initialMonths: [a, b].filter((m): m is PickerMonth => m !== null) };
}

/** One teammate who is away on a day (work name and face only; never the leave type here). */
export interface PickerAway {
  id: string;
  name: string;
  image: string | null;
  /** Approved leave or a request still waiting for a decision. */
  status: "approved" | "pending";
}

/** What the leave date picker needs for one month (DIRECTION-V3 §9 "Dates"). Client-safe shape. */
export interface PickerMonth {
  month: string; // YYYY-MM
  workWeek: number[]; // ISO weekdays that are working days
  holidays: { date: string; name: string; provisional: boolean }[];
  /** Teammates away, by date. */
  away: Record<string, PickerAway[]>;
  /** The viewer's own leave already booked or waiting, by date. */
  mine: Record<string, "approved" | "pending">;
}

/**
 * The month as the request sheet's calendar shows it: the viewer's own holiday calendar, the
 * teammates the viewer may already see on the team calendar (same visibility rules, LEAVE-06), and
 * the viewer's own booked days. A read over `teamCalendar`; it changes nothing.
 */
export async function pickerMonth(actor: Actor, month: string): Promise<PickerMonth> {
  const data = await teamCalendar(actor, { month });
  const me = data.people.find((p) => p.isSelf);
  const code = me?.calendarCode ?? null;
  const provisional = new Set(data.provisional.filter((p) => p.code === code).map((p) => p.date));
  const holidays = code ? (data.holidays[code] ?? []).map((h) => ({ ...h, provisional: provisional.has(h.date) })) : [];
  const byId = new Map(data.people.map((p) => [p.id, p]));
  const away: Record<string, PickerAway[]> = {};
  const mine: Record<string, "approved" | "pending"> = {};
  for (const l of data.leaves) {
    const person = byId.get(l.employeeId);
    if (!person) continue;
    for (const d of l.days) {
      if (person.isSelf) {
        mine[d.date] = mine[d.date] === "approved" ? "approved" : l.status;
        continue;
      }
      const list = (away[d.date] ??= []);
      if (!list.some((x) => x.id === person.id)) list.push({ id: person.id, name: person.name, image: person.image, status: l.status });
    }
  }
  return { month, workWeek: data.workWeek, holidays, away, mine };
}
