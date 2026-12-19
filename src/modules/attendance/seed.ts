import { and, eq, isNull, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { addDaysToDate, localDate, todayIn, zonedInstant } from "@/platform/time";
import { employees } from "@/modules/org/schema";
import { attendanceBreaks, attendanceEvents, attendanceSessions, shiftAssignments, shiftTemplates, type BreakKind, type ShiftTemplate, type WorkMode } from "./schema";
import { breakMinutesWithin, computeFlags, isShiftDay, windowFor, workedMinutes, type ShiftRule } from "./rules";

/**
 * Attendance seed (idempotent). Shift templates for Example Co's demo setup (India day and US
 * Eastern hours), assignments, three weeks of realistic sessions with lunch breaks, late/early days, a
 * missing clock-out with a pending correction, an approved correction (original kept)
 * and a rejected one, plus live sessions for whoever is on shift when the seed runs.
 * Owner: ATTENDANCE.
 */

export const SHIFT_TEMPLATES = [
  {
    name: "India day",
    description: "Standard India office day. Default for anyone without an assignment.",
    timezone: "Asia/Kolkata",
    startLocal: "09:00",
    endLocal: "18:00",
    workDays: [1, 2, 3, 4, 5],
    breakMinutes: 60,
    graceLateMinutes: 10,
    graceEarlyMinutes: 10,
    isDefault: true,
  },
  {
    name: "US Eastern hours",
    description: "9 to 5 New York time for employees based in the United States.",
    timezone: "America/New_York",
    startLocal: "09:00",
    endLocal: "17:00",
    workDays: [1, 2, 3, 4, 5],
    breakMinutes: 30,
    graceLateMinutes: 10,
    graceEarlyMinutes: 10,
    isDefault: false,
  },
];

/**
 * The one shift template a fresh production database starts with (`pnpm db:setup:production`):
 * a 9-to-5 weekday in the company's zone, the default for everyone. Companies add their own
 * shifts in Attendance › Shifts.
 */
export function defaultShiftTemplate(timezone: string) {
  return {
    name: "Standard day",
    description: "9 to 5, Monday to Friday, in the company time zone. Default for anyone without an assignment.",
    timezone,
    startLocal: "09:00",
    endLocal: "17:00",
    workDays: [1, 2, 3, 4, 5],
    breakMinutes: 30,
    graceLateMinutes: 10,
    graceEarlyMinutes: 10,
    isDefault: true,
  };
}

/** employee code → template name (others use the default). */
const ASSIGN: Record<string, string> = {
  "EMP-001": "US Eastern hours",
  "EMP-012": "US Eastern hours",
};

/** Deterministic PRNG so the seed looks the same on every machine. */
function rng(seedText: string) {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) h = Math.imul(h ^ seedText.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MIN = 60_000;

function toRule(t: ShiftTemplate): ShiftRule {
  return { id: t.id, name: t.name, timezone: t.timezone, startLocal: t.startLocal, endLocal: t.endLocal, workDays: t.workDays, graceLateMinutes: t.graceLateMinutes, graceEarlyMinutes: t.graceEarlyMinutes, breakMinutes: t.breakMinutes };
}

export const seed: SeedModule | null = {
  name: "attendance",
  async run(ctx) {
    const { db, now, log } = ctx;

    // ---- shift templates (by name)
    const byName = new Map<string, ShiftTemplate>();
    for (const t of SHIFT_TEMPLATES) {
      const [existing] = await db.select().from(shiftTemplates).where(and(eq(shiftTemplates.name, t.name), isNull(shiftTemplates.archivedAt)));
      if (existing) {
        byName.set(t.name, existing);
        continue;
      }
      const [hasDefault] = await db.select({ id: shiftTemplates.id }).from(shiftTemplates).where(and(eq(shiftTemplates.isDefault, true), isNull(shiftTemplates.archivedAt)));
      const [row] = await db.insert(shiftTemplates).values({ ...t, isDefault: t.isDefault && !hasDefault }).returning();
      byName.set(t.name, row);
    }
    log(`shift templates: ${[...byName.keys()].join(", ")}`);

    // ---- assignments (once)
    const [{ n: assignedCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(shiftAssignments);
    if (assignedCount === 0) {
      for (const [code, name] of Object.entries(ASSIGN)) {
        const employeeId = ctx.employeeIdByCode.get(code);
        const t = byName.get(name);
        if (!employeeId || !t) continue;
        await db.insert(shiftAssignments).values({ employeeId, shiftTemplateId: t.id, effectiveFrom: "2026-09-01", note: "Initial assignment" });
      }
      log(`shift assignments: ${Object.keys(ASSIGN).length}`);
    }

    // ---- sessions (once)
    const [{ n: sessionCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(attendanceSessions);
    if (sessionCount > 0) {
      log("attendance sessions already present; skipping history");
      return;
    }

    const people = await db
      .select({ id: employees.id, code: employees.employeeCode, tz: employees.timezone, location: employees.workLocation, status: employees.status })
      .from(employees)
      .where(eq(employees.status, "active"));
    const defaultT = SHIFT_TEMPLATES.find((t) => t.isDefault)!;
    const special = {
      arjunIncomplete: { code: "EMP-002", daysAgo: 6 },
      ishitaEarly: { code: "EMP-007", daysAgo: 9 },
    };
    const onLeaveToday = "EMP-005"; // Ananya: annual leave today (mirrored in presence seed)
    let created = 0;
    let liveOpen = 0;
    const refs: Record<string, { sessionId: string; date: string }> = {};

    for (const p of people) {
      if (p.code === "EMP-001") continue; // founder does not clock in
      const t = byName.get(ASSIGN[p.code] ?? defaultT.name)!;
      const rule = toRule(t);
      const today = todayIn(t.timezone, now);
      let hasOpen = false;
      for (let back = 21; back >= 0; back--) {
        const d = addDaysToDate(today, -back);
        if (!isShiftDay(rule, d)) continue;
        if (back === 0 && p.code === onLeaveToday) continue;
        const r = rng(`${p.code}:${d}`);
        if (back > 0 && r() < 0.05) continue; // a day off now and then (leave / sick)
        const w = windowFor(rule, d);
        const late = r() < 0.12;
        const inAt = new Date(w.start.getTime() + (late ? 15 + Math.floor(r() * 35) : -12 + Math.floor(r() * 20)) * MIN);
        if (inAt > now) continue;
        const early = r() < 0.08;
        let outAt: Date | null = new Date(w.end.getTime() + (early ? -(30 + Math.floor(r() * 60)) : -5 + Math.floor(r() * 30)) * MIN);
        const live = outAt > now;
        if (live) outAt = null;
        const mode: WorkMode = p.location === "office" || (p.location === "hybrid" && r() < 0.5) || r() < 0.2 ? "office" : "remote";

        // Lunch break at the midpoint of the shift.
        const breaks: { kind: BreakKind; startedAt: Date; endedAt: Date | null }[] = [];
        const mid = new Date(w.start.getTime() + Math.floor(w.durationMinutes / 2 - 30) * MIN);
        breaks.push({ kind: "lunch", startedAt: mid, endedAt: new Date(mid.getTime() + (30 + Math.floor(r() * 25)) * MIN) });
        const visibleBreaks = breaks
          .filter((b) => b.startedAt > inAt && b.startedAt < (outAt ?? now))
          .map((b) => (outAt === null && b.endedAt && b.endedAt > now ? { ...b, endedAt: null } : b));

        const isArjunMissing = p.code === special.arjunIncomplete.code && back <= special.arjunIncomplete.daysAgo && back > 0 && !refs.arjun;
        const isIshitaEarly = p.code === special.ishitaEarly.code && back <= special.ishitaEarly.daysAgo && back > 0 && !refs.ishita;
        if (isIshitaEarly) outAt = zonedInstant(d, "14:10", t.timezone);
        if (isArjunMissing) outAt = null;
        const status = isArjunMissing ? "incomplete" : outAt === null ? "open" : "closed";
        if (status === "open" && hasOpen) continue;

        const closedBreaks = visibleBreaks.filter((b) => b.endedAt && (!outAt || b.endedAt <= outAt));
        const breakMin = outAt ? breakMinutesWithin(closedBreaks, inAt, outAt) : status === "open" ? breakMinutesWithin(closedBreaks, inAt, now) : 0;
        const flags = { ...computeFlags(rule, d, inAt, outAt), ...(isArjunMissing ? { missingClockOut: true, flaggedAt: new Date(w.end.getTime() + 4 * 60 * MIN).toISOString(), remindedAt: new Date(w.end.getTime() + 30 * MIN).toISOString() } : {}) };
        const [s] = await db
          .insert(attendanceSessions)
          .values({
            employeeId: p.id,
            workDate: d,
            shiftTemplateId: t.id,
            timezone: t.timezone,
            shiftStartAt: w.start,
            shiftEndAt: w.end,
            clockInAt: inAt,
            clockOutAt: outAt,
            workMode: mode,
            status,
            breakMinutes: status === "closed" ? breakMin : status === "open" ? closedBreaks.reduce((n, b) => n + Math.floor((b.endedAt!.getTime() - b.startedAt.getTime()) / MIN), 0) : 0,
            workedMinutes: status === "closed" && outAt ? workedMinutes(inAt, outAt, breakMin) : 0,
            flags,
            source: r() < 0.6 ? "header" : r() < 0.7 ? "palette" : "dashboard",
            createdAt: inAt,
            updatedAt: outAt ?? (isArjunMissing ? new Date(w.end.getTime() + 4 * 60 * MIN) : inAt),
          })
          .returning();
        if (status === "open") {
          liveOpen++;
          hasOpen = true;
        }
        created++;
        const ev: (typeof attendanceEvents.$inferInsert)[] = [{ employeeId: p.id, sessionId: s.id, kind: "clock_in", at: inAt, workMode: mode, source: s.source, actorEmployeeId: p.id }];
        for (const b of visibleBreaks.filter((x) => status !== "incomplete" || x.endedAt)) {
          if (outAt && b.startedAt >= outAt) continue;
          await db.insert(attendanceBreaks).values({ sessionId: s.id, employeeId: p.id, kind: b.kind, startedAt: b.startedAt, endedAt: b.endedAt });
          ev.push({ employeeId: p.id, sessionId: s.id, kind: "break_start", at: b.startedAt, breakKind: b.kind, source: s.source, actorEmployeeId: p.id });
          if (b.endedAt) ev.push({ employeeId: p.id, sessionId: s.id, kind: "break_end", at: b.endedAt, breakKind: b.kind, source: s.source, actorEmployeeId: p.id });
        }
        if (status === "closed" && outAt) ev.push({ employeeId: p.id, sessionId: s.id, kind: "clock_out", at: outAt, workMode: mode, source: s.source, actorEmployeeId: p.id });
        if (status === "incomplete") ev.push({ employeeId: p.id, sessionId: s.id, kind: "session_closed_incomplete", at: new Date(w.end.getTime() + 4 * 60 * MIN), source: "system", actorEmployeeId: null, meta: { reason: "missing clock-out" } });
        await db.insert(attendanceEvents).values(ev.sort((a, b) => (a.at as Date).getTime() - (b.at as Date).getTime()));
        if (isArjunMissing) refs.arjun = { sessionId: s.id, date: localDate(inAt, p.tz) };
        if (isIshitaEarly) refs.ishita = { sessionId: s.id, date: localDate(inAt, p.tz) };
      }
    }
    log(`attendance sessions: ${created} (${liveOpen} clocked in now)`);

    // ---- corrections through the real approval flow
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
    const svc = await import("./service");
    const actor = async (code: string) => {
      const id = ctx.employeeIdByCode.get(code);
      return id ? loadActorForEmployee(id, { userId: null, sessionId: null }) : null;
    };
    const [arjun, ishita, kunal, priya, rohan] = await Promise.all(["EMP-002", "EMP-007", "EMP-010", "EMP-004", "EMP-003"].map(actor));
    try {
      if (arjun && refs.arjun) {
        await svc.requestCorrection(
          arjun,
          { sessionId: refs.arjun.sessionId, date: refs.arjun.date, clockIn: "09:04", clockOut: "18:20", breakMinutes: 50, workMode: "remote", reason: "Forgot to clock out after the Atlas sprint demo ran late. Pushed the final build at 6:15 PM (see #atlas-releases)." },
          now,
        );
      }
      if (ishita && refs.ishita && priya && rohan) {
        const c = await svc.requestCorrection(
          ishita,
          { sessionId: refs.ishita.sessionId, date: refs.ishita.date, clockIn: "09:02", clockOut: "18:05", breakMinutes: 45, workMode: "remote", reason: "Clicked Clock out instead of Lunch at 2:10 PM and kept working until 6 PM on the invoice export." },
          now,
        );
        await svc.decideCorrection(priya, { correctionId: c.id, decision: "approved", comment: "Confirmed; the PR for the invoice export landed at 5:48 PM." });
        await svc.decideCorrection(rohan, { correctionId: c.id, decision: "approved", comment: null });
      }
      if (kunal && priya) {
        const sat = (() => {
          let d = addDaysToDate(todayIn("Asia/Kolkata", now), -1);
          while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 6) d = addDaysToDate(d, -1);
          return d;
        })();
        const c = await svc.requestCorrection(kunal, { date: sat, clockIn: "11:00", clockOut: "15:30", breakMinutes: 15, workMode: "remote", reason: "Weekend regression run for the Atlas checkout hotfix." }, now);
        await svc.decideCorrection(priya, { correctionId: c.id, decision: "rejected", comment: "Weekend work needs Rohan’s sign-off beforehand. Please log it as overtime with him and resubmit." });
      }
      log("attendance corrections: 1 pending, 1 approved, 1 rejected");
    } catch (err) {
      log(`attendance corrections skipped: ${(err as Error).message}`);
    }
  },
};
