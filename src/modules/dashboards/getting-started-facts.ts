import "server-only";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import type { Actor } from "@/platform/authz/actor";
import type { GettingStartedId } from "@/components/shell/getting-started";
import { attendanceSessions } from "@/modules/attendance/schema";
import { eodReports } from "@/modules/eod/schema";
import { approvalDelegations, approvalSteps } from "@/platform/approvals/schema";
import { pushSubscriptions } from "@/platform/notifications/schema";
import { getMyTheme } from "@/modules/notifications-ui/service";

async function exists(q: Promise<unknown[]>): Promise<boolean> {
  try {
    return (await q).length > 0;
  } catch {
    return false;
  }
}

/**
 * Getting started ticks itself from what the person really did (DIRECTION-V3 §11.1), not from a tour:
 * a saved appearance, a first clock-in, a first end-of-day report sent, a first decision, a delegation,
 * alerts on a device. Read-only, the person's own rows only. Items without a fact here (pages to see)
 * tick when the person opens them, in the card.
 */
export async function gettingStartedDone(actor: Actor): Promise<GettingStartedId[]> {
  const me = actor.employeeId;
  const [appearance, clockIn, report, decision, delegation, alerts] = await Promise.all([
    getMyTheme(actor)
      .then((t) => !!t)
      .catch(() => false),
    exists(db.select({ one: sql`1` }).from(attendanceSessions).where(eq(attendanceSessions.employeeId, me)).limit(1)),
    exists(db.select({ one: sql`1` }).from(eodReports).where(and(eq(eodReports.employeeId, me), isNotNull(eodReports.submittedAt))).limit(1)),
    exists(db.select({ one: sql`1` }).from(approvalSteps).where(eq(approvalSteps.decidedBy, me)).limit(1)),
    exists(db.select({ one: sql`1` }).from(approvalDelegations).where(eq(approvalDelegations.delegatorId, me)).limit(1)),
    exists(db.select({ one: sql`1` }).from(pushSubscriptions).where(eq(pushSubscriptions.employeeId, me)).limit(1)),
  ]);
  const done: GettingStartedId[] = [];
  if (appearance) done.push("appearance");
  if (clockIn) done.push("clock-in");
  if (report) done.push("first-report");
  if (decision) done.push("first-decision");
  if (delegation) done.push("delegation");
  if (alerts) done.push("alerts");
  return done;
}
