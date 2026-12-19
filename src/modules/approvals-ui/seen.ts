import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import type { Actor } from "@/platform/authz/actor";
import { employees } from "@/modules/org/schema";
import { approvalSeen, approvalSeenSettings } from "./schema";

/**
 * "Seen" receipts on requests (V3-DECISIONS D2). An approver opening a request at their own step
 * leaves one receipt (first open only). The requester sees "Seen by <name>" with the time; nothing else
 * is tracked. Approvers can switch this off for themselves, and then nothing is written for them.
 *
 * Other modules (leave, attendance, finance, Home "Your requests") can read receipts for their own
 * requests through `seenReceiptsFor` with the approval request ids they already hold.
 */
export const SEEN_EXPLAINER = (name: string) => `Seen means ${name} opened your request. The portal does not track anything else.`;

export interface SeenReceipt {
  employeeId: string;
  name: string;
  seenAt: Date;
}

export async function sharesSeen(employeeId: string): Promise<boolean> {
  const [row] = await db.select({ shareSeen: approvalSeenSettings.shareSeen }).from(approvalSeenSettings).where(eq(approvalSeenSettings.employeeId, employeeId));
  return row?.shareSeen ?? true;
}

export async function setSharesSeen(actor: Actor, shareSeen: boolean) {
  await db
    .insert(approvalSeenSettings)
    .values({ employeeId: actor.employeeId, shareSeen })
    .onConflictDoUpdate({ target: approvalSeenSettings.employeeId, set: { shareSeen, updatedAt: new Date() } });
  return { shareSeen };
}

/**
 * Record that `actor` opened `requestId`. Only call this for someone who may decide the request now
 * (an approver at the current step, or their delegate). Never during view-as (read-only sessions),
 * never for someone who opted out.
 */
export async function recordSeen(actor: Actor, requestId: string): Promise<void> {
  if (actor.readOnly) return;
  if (!(await sharesSeen(actor.employeeId))) return;
  await db.insert(approvalSeen).values({ requestId, employeeId: actor.employeeId }).onConflictDoNothing();
}

/** Receipts per request, oldest first, without anyone who has since opted out. */
export async function seenReceiptsFor(requestIds: readonly string[]): Promise<Map<string, SeenReceipt[]>> {
  const out = new Map<string, SeenReceipt[]>();
  const ids = [...new Set(requestIds)];
  if (!ids.length) return out;
  const rows = await db
    .select({ requestId: approvalSeen.requestId, employeeId: approvalSeen.employeeId, seenAt: approvalSeen.seenAt, name: employees.displayName, shareSeen: approvalSeenSettings.shareSeen })
    .from(approvalSeen)
    .innerJoin(employees, eq(employees.id, approvalSeen.employeeId))
    .leftJoin(approvalSeenSettings, eq(approvalSeenSettings.employeeId, approvalSeen.employeeId))
    .where(inArray(approvalSeen.requestId, ids))
    .orderBy(asc(approvalSeen.seenAt));
  for (const r of rows) {
    if (r.shareSeen === false) continue;
    const list = out.get(r.requestId) ?? [];
    list.push({ employeeId: r.employeeId, name: r.name, seenAt: r.seenAt });
    out.set(r.requestId, list);
  }
  return out;
}

/** Whether this approver has already opened the request (used to keep the receipt idempotent in tests). */
export async function hasSeen(employeeId: string, requestId: string) {
  const [row] = await db.select({ at: approvalSeen.seenAt }).from(approvalSeen).where(and(eq(approvalSeen.requestId, requestId), eq(approvalSeen.employeeId, employeeId)));
  return Boolean(row);
}
