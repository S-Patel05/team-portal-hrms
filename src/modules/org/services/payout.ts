import "server-only";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, can, scopeOf } from "@/platform/authz/policy";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { employeesWithPermission } from "@/platform/approvals";
import { enqueueJob } from "@/platform/outbox";
import { employeeFieldAad, encryptField, last4Of } from "@/platform/crypto";
import type { Actor } from "@/platform/authz/actor";
import { employees, payoutRevealRequests } from "../schema";
import { normalizeAccountNumber, payoutSchema } from "../fields";
import { isRevealPublicKey } from "../reveal-crypto";
import { assertCanManagePerson } from "./shared";

export const PAYOUT_REVEAL_JOB = "org.payout-reveal";
const REVEAL_TTL_MS = 2 * 60_000;
const REVEALS_PER_HOUR = 10;

/**
 * ORG-09 access rules:
 *  - view masked summary: the employee, the People team (people.manage), payroll disbursers;
 *  - edit: the employee or the People team only (audited; the employee is told when someone
 *    else changes it, the People team is told when the employee changes it);
 *  - reveal the full number: same as view, with a reason (except self), via the worker.
 */
function viewAccess(actor: Actor, employeeId: string) {
  // people.manage counts only company-wide (ORG_ONLY_PERMISSIONS); payroll work, like
  // `canPayroll`, only at org scope: a team/self grant is no route to anyone's bank details.
  return employeeId === actor.employeeId || can(actor, "people.manage") || scopeOf(actor, "payroll.disburse") === "org";
}
function editAccess(actor: Actor, employeeId: string) {
  return employeeId === actor.employeeId || can(actor, "people.manage");
}

export async function getPayoutSummary(actor: Actor, employeeId: string) {
  if (!viewAccess(actor, employeeId)) throw new ForbiddenError("Payout details are visible to the employee, the People team and payroll only.");
  const [e] = await db
    .select({
      paymentMode: employees.paymentMode,
      payCurrency: employees.payCurrency,
      bankName: employees.bankName,
      bankAccountTitle: employees.bankAccountTitle,
      last4: employees.bankAccountLast4,
      hasCipher: sql<boolean>`${employees.bankAccountEnc} IS NOT NULL`,
      role: employees.role,
    })
    .from(employees)
    .where(eq(employees.id, employeeId));
  if (!e) throw new NotFoundError("Employee not found.");
  return {
    paymentMode: e.paymentMode,
    payCurrency: e.payCurrency,
    bankName: e.bankName,
    bankAccountTitle: e.bankAccountTitle,
    last4: e.last4,
    hasAccountNumber: e.hasCipher,
    canEdit: editAccess(actor, employeeId) && !(e.role === "super_admin" && employeeId !== actor.employeeId && actor.role !== "super_admin"),
    canReveal: e.hasCipher,
    revealNeedsReason: employeeId !== actor.employeeId,
  };
}

export async function updatePayout(actor: Actor, employeeId: string, raw: z.input<typeof payoutSchema>) {
  assertWritable(actor);
  if (!editAccess(actor, employeeId)) throw new ForbiddenError("Only the employee or the People team can change payout details.");
  const input = payoutSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId)).for("update");
    if (!emp) throw new NotFoundError("Employee not found.");
    if (employeeId !== actor.employeeId) await assertCanManagePerson(tx, actor, emp);
    const patch: Partial<typeof employees.$inferInsert> = {
      paymentMode: input.paymentMode,
      bankName: input.bankName ?? null,
      bankAccountTitle: input.bankAccountTitle ?? null,
    };
    const fields: string[] = [];
    if (patch.paymentMode !== emp.paymentMode) fields.push("paymentMode");
    if (patch.bankName !== emp.bankName) fields.push("bankName");
    if (patch.bankAccountTitle !== emp.bankAccountTitle) fields.push("bankAccountTitle");
    if (input.accountNumber) {
      const normalized = normalizeAccountNumber(input.accountNumber);
      patch.bankAccountEnc = encryptField(normalized, employeeFieldAad(emp.id, "bank_account"));
      patch.bankAccountLast4 = last4Of(normalized);
      fields.push("bankAccountNumber");
    }
    if (fields.length === 0) return { changed: [] as string[] };
    await tx.update(employees).set(patch).where(eq(employees.id, emp.id));
    await audit(actor, "employee.payout.update", { type: "employee", id: emp.id }, { fields, self: employeeId === actor.employeeId }, { tx, sensitive: true });
    // Payout changes are a fraud vector: always tell the other party (no values in the message).
    if (employeeId !== actor.employeeId) {
      await notify(
        {
          to: [emp.id],
          type: "org.payout.changed",
          title: "Your payout details were changed",
          body: `${actor.name} updated your ${fields.includes("bankAccountNumber") ? "bank account" : "payout details"}. If you didn’t expect this, contact the People team.`,
          href: "/profile?tab=payout",
          actorId: actor.employeeId,
        },
        tx,
      );
    } else {
      const people = await employeesWithPermission("people.manage", tx, { excludeId: emp.id });
      const disbursers = await employeesWithPermission("payroll.disburse", tx, { excludeId: emp.id });
      await notify(
        {
          to: [...new Set([...people, ...disbursers])],
          type: "org.payout.changed",
          title: `${emp.displayName} changed their payout details`,
          body: "Confirm the new details with them before the next disbursement.",
          href: `/people/${emp.id}?tab=payout`,
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    return { changed: fields };
  });
}

/**
 * Ask the worker to reveal the full account number to THIS browser (ORG-09). Audited before
 * anything is decrypted (fail-closed). Rate limited per requester.
 */
export async function requestPayoutReveal(actor: Actor, employeeId: string, input: { reason: string; publicKey: string }) {
  assertWritable(actor);
  if (!viewAccess(actor, employeeId)) {
    await audit(actor, "employee.payout.reveal", { type: "employee", id: employeeId }, {}, { outcome: "denied", sensitive: true });
    throw new ForbiddenError("You can’t reveal these payout details.");
  }
  const reason = input.reason.trim();
  if (employeeId !== actor.employeeId && reason.length < 5) throw new DomainError("Say why you need the full number.", { reason: ["At least a few words"] });
  if (!isRevealPublicKey(input.publicKey)) throw new DomainError("Your browser sent an invalid key. Reload and try again.");
  return db.transaction(async (tx) => {
    const [emp] = await tx.select({ id: employees.id, hasCipher: sql<boolean>`${employees.bankAccountEnc} IS NOT NULL` }).from(employees).where(eq(employees.id, employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    if (!emp.hasCipher) throw new DomainError("There is no account number on file to reveal.");
    const [recent] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(payoutRevealRequests)
      .where(and(eq(payoutRevealRequests.requestedBy, actor.employeeId), gte(payoutRevealRequests.createdAt, new Date(Date.now() - 3_600_000))));
    if ((recent?.n ?? 0) >= REVEALS_PER_HOUR) throw new DomainError("You’ve revealed account numbers many times in the last hour. Try again later.");
    const [row] = await tx
      .insert(payoutRevealRequests)
      .values({
        employeeId,
        requestedBy: actor.employeeId,
        reason: reason || "Viewing my own payout details",
        clientPublicKey: input.publicKey,
        expiresAt: new Date(Date.now() + REVEAL_TTL_MS),
      })
      .returning({ id: payoutRevealRequests.id });
    await audit(actor, "employee.payout.reveal", { type: "employee", id: employeeId }, { requestId: row.id, reason: reason || null, self: employeeId === actor.employeeId }, { tx, sensitive: true });
    await enqueueJob(tx, PAYOUT_REVEAL_JOB, { requestId: row.id }, { singletonKey: `reveal:${row.id}` });
    return { requestId: row.id };
  });
}

/** Poll a reveal. The sealed value is returned ONCE to the requester and wiped. */
export async function collectPayoutReveal(actor: Actor, requestId: string) {
  const [r] = await db.select().from(payoutRevealRequests).where(eq(payoutRevealRequests.id, requestId));
  if (!r || r.requestedBy !== actor.employeeId) throw new NotFoundError("Reveal request not found.");
  if (r.status === "pending") {
    if (r.expiresAt < new Date()) {
      await db.update(payoutRevealRequests).set({ status: "expired" }).where(and(eq(payoutRevealRequests.id, r.id), eq(payoutRevealRequests.status, "pending")));
      return { status: "expired" as const };
    }
    return { status: "pending" as const };
  }
  if (r.status === "ready" && r.result) {
    const [claimed] = await db
      .update(payoutRevealRequests)
      .set({ status: "consumed", result: null })
      .where(and(eq(payoutRevealRequests.id, r.id), eq(payoutRevealRequests.status, "ready")))
      .returning({ id: payoutRevealRequests.id });
    if (!claimed) return { status: "consumed" as const };
    return { status: "ready" as const, sealed: r.result };
  }
  return { status: r.status, error: r.error };
}

/** Housekeeping: expire stale requests and drop old rows (keeps the audit log as the record). */
export async function pruneRevealRequests() {
  await db
    .update(payoutRevealRequests)
    .set({ status: "expired", result: null })
    .where(and(sql`${payoutRevealRequests.status} IN ('pending','ready')`, lt(payoutRevealRequests.expiresAt, new Date())));
  await db.delete(payoutRevealRequests).where(lt(payoutRevealRequests.createdAt, new Date(Date.now() - 7 * 86_400_000)));
}
