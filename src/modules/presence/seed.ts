import { sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { addDaysToDate, todayIn, zonedInstant } from "@/platform/time";
import { presenceCurrent, presenceEvents, presenceLeaveWindows } from "./schema";

/**
 * Presence seed (idempotent): a few self-set statuses with messages and expiries, and one
 * approved-leave window so "On leave" is visible before LEAVE is merged. Owner: ATTENDANCE.
 */
export const seed: SeedModule | null = {
  name: "presence",
  async run(ctx) {
    const { db, now, log } = ctx;
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(presenceEvents).where(sql`${presenceEvents.source} = 'manual'`);
    if (n > 0) {
      log("presence statuses already present; skipping");
      return;
    }
    const today = todayIn("Asia/Kolkata", now);
    const fivePm = zonedInstant(today, "17:00", "Asia/Kolkata");
    const statuses: { code: string; status: "in_meeting" | "focus" | "away"; message: string; expiresAt: Date }[] = [
      { code: "EMP-006", status: "in_meeting", message: "Design review with the Atlas team", expiresAt: new Date(now.getTime() + 45 * 60_000) },
      { code: "EMP-009", status: "focus", message: "Atlas onboarding screens", expiresAt: fivePm > now ? fivePm : new Date(now.getTime() + 60 * 60_000) },
      { code: "EMP-003", status: "away", message: "At the bank for the monthly transfer", expiresAt: new Date(now.getTime() + 30 * 60_000) },
    ];
    for (const s of statuses) {
      const employeeId = ctx.employeeIdByCode.get(s.code);
      if (!employeeId) continue;
      const setAt = new Date(now.getTime() - 10 * 60_000);
      await db
        .insert(presenceCurrent)
        .values({ employeeId, status: s.status, message: s.message, expiresAt: s.expiresAt, source: "manual", setAt })
        .onConflictDoUpdate({ target: presenceCurrent.employeeId, set: { status: s.status, message: s.message, expiresAt: s.expiresAt, source: "manual", setAt } });
      await db.insert(presenceEvents).values({ employeeId, status: s.status, message: s.message, expiresAt: s.expiresAt, source: "manual", actorEmployeeId: employeeId, at: setAt });
    }
    const ananya = ctx.employeeIdByCode.get("EMP-005");
    if (ananya) {
      await db
        .insert(presenceLeaveWindows)
        .values({ employeeId: ananya, fromDate: today, toDate: addDaysToDate(today, 1), label: "Annual leave", refType: "seed", refId: "seed-annual-leave-ananya" })
        .onConflictDoNothing();
      await db.insert(presenceEvents).values({ employeeId: ananya, status: "on_leave", message: "Annual leave", source: "leave", reason: "leave approved", at: now });
    }
    log(`presence: ${statuses.length} statuses, 1 leave window`);
  },
};
