import { and, eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { decryptField, employeeFieldAad } from "@/platform/crypto";
import { ORG_TIMEZONE, defineJob, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { logger } from "@/platform/logger";
import { employees, payoutRevealRequests } from "./schema";
import { sealForRecipient } from "./reveal-crypto";
import { PAYOUT_REVEAL_JOB, pruneRevealRequests } from "./services/payout";
import { remindDueChecklistItems } from "./services/checklists";

/**
 * Worker side of the payout reveal (ORG-09): decrypt with the worker-held key, re-seal to the
 * requesting browser's ephemeral key, and store only the sealed value (wiped on collection).
 */
export async function processPayoutReveal(requestId: string): Promise<"ready" | "skipped" | "failed"> {
  const [req] = await db.select().from(payoutRevealRequests).where(eq(payoutRevealRequests.id, requestId));
  if (!req || req.status !== "pending") return "skipped";
  if (req.expiresAt < new Date()) {
    await db.update(payoutRevealRequests).set({ status: "expired" }).where(eq(payoutRevealRequests.id, req.id));
    return "skipped";
  }
  try {
    const [emp] = await db.select({ enc: employees.bankAccountEnc }).from(employees).where(eq(employees.id, req.employeeId));
    if (!emp?.enc) throw new Error("No account number on file");
    const plain = decryptField(emp.enc, employeeFieldAad(req.employeeId, "bank_account"));
    const sealed = await sealForRecipient(plain, req.clientPublicKey, req.id);
    await db.transaction(async (tx) => {
      await audit(null, "employee.payout.decrypt", { type: "employee", id: req.employeeId }, { requestId: req.id, requestedBy: req.requestedBy }, { tx, sensitive: true });
      await tx
        .update(payoutRevealRequests)
        .set({ status: "ready", result: sealed, completedAt: new Date() })
        .where(and(eq(payoutRevealRequests.id, req.id), eq(payoutRevealRequests.status, "pending")));
    });
    return "ready";
  } catch (err) {
    logger.error({ err, requestId }, "payout reveal failed");
    await db
      .update(payoutRevealRequests)
      .set({ status: "failed", error: "The account number couldn’t be decrypted. Ask an admin to re-enter it.", completedAt: new Date() })
      .where(eq(payoutRevealRequests.id, req.id));
    return "failed";
  }
}

/** Module "org" background jobs (owner: PEOPLE). */
export const jobs: JobDefinition[] = [
  defineJob<{ requestId: string }>({
    name: PAYOUT_REVEAL_JOB,
    policy: "short", // keyed reveal:<id>
    retryLimit: 0,
    expireInSeconds: 60,
    concurrency: 2,
    async handler({ requestId }) {
      await processPayoutReveal(requestId);
    },
  }) as JobDefinition,
  defineJob({
    name: "org.checklist-reminders",
    schedule: { cron: "5 9 * * *", tz: ORG_TIMEZONE },
    async handler() {
      const sent = await remindDueChecklistItems();
      logger.info({ sent }, "checklist reminders sent");
    },
  }),
  defineJob({
    name: "org.reveal-housekeeping",
    schedule: { cron: "*/15 * * * *", tz: "UTC" },
    async handler() {
      await pruneRevealRequests();
    },
  }),
];

export const subscribers: EventSubscriber[] = [];
