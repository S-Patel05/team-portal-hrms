import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { systemActor } from "@/platform/authz/system";
import { employeesWithPermission } from "@/platform/approvals";
import { approvalRequests, approvalSteps } from "@/platform/approvals/schema";
import { notify } from "@/platform/notifications";
import { publish, channels } from "@/platform/realtime/publish";
import { LEAVE_APPROVAL_TYPE } from "./approvals";
import { getLeaveSettings } from "./internal";

/**
 * Approver absent (PITFALLS E3): a leave request pending at one step for longer than
 * `escalateAfterDays` is escalated once. With a next step, the stale step is marked
 * skipped ("escalated") and the request moves straight to the next step, so its approvers
 * decide once (merging them into the stale step made them approve twice). At the last step,
 * the leave admins are added to it. Approvers are notified and the original approvers get a
 * reminder. Idempotent: an already-escalated step is never escalated again.
 */
export async function escalateStaleLeaveApprovals(now: Date = new Date()): Promise<{ escalated: number }> {
  const settings = await getLeaveSettings();
  if (settings.escalateAfterDays <= 0) return { escalated: 0 };
  const cutoff = new Date(now.getTime() - settings.escalateAfterDays * 86_400_000);

  const pending = await db
    .select({ id: approvalRequests.id, title: approvalRequests.title, href: approvalRequests.href, createdAt: approvalRequests.createdAt, currentStep: approvalRequests.currentStep, requesterId: approvalRequests.requesterId })
    .from(approvalRequests)
    .where(and(eq(approvalRequests.type, LEAVE_APPROVAL_TYPE), eq(approvalRequests.status, "pending")));
  if (pending.length === 0) return { escalated: 0 };

  const steps = await db
    .select()
    .from(approvalSteps)
    .where(
      inArray(
        approvalSteps.requestId,
        pending.map((p) => p.id),
      ),
    );
  const admins = await employeesWithPermission("leave.manage");
  let escalated = 0;

  for (const req of pending) {
    const mine = steps.filter((s) => s.requestId === req.id).sort((a, b) => a.stepIndex - b.stepIndex);
    const current = mine.find((s) => s.stepIndex === req.currentStep && s.status === "pending");
    if (!current) continue;
    const previous = mine.find((s) => s.stepIndex === req.currentStep - 1);
    const pendingSince = previous?.decidedAt ?? req.createdAt;
    if (pendingSince > cutoff) continue;
    if (current.label.endsWith("(escalated)")) continue;

    const next = mine.find((s) => s.stepIndex === req.currentStep + 1);
    const extra = (next ? next.approverIds : admins).filter((id) => id !== req.requesterId && !current.approverIds.includes(id));
    await db.transaction(async (tx) => {
      if (next && next.status === "waiting") {
        // Skip the stale step and hand the request to the next level (decided once).
        await tx.update(approvalSteps).set({ status: "skipped", label: `${current.label} (escalated)`, decidedAt: now, comment: `No decision for ${settings.escalateAfterDays} days; escalated to the next level.` }).where(eq(approvalSteps.id, current.id));
        await tx.update(approvalSteps).set({ status: "pending" }).where(eq(approvalSteps.id, next.id));
        await tx.update(approvalRequests).set({ currentStep: next.stepIndex }).where(eq(approvalRequests.id, req.id));
      } else {
        await tx
          .update(approvalSteps)
          .set({ approverIds: [...current.approverIds, ...extra], label: `${current.label} (escalated)` })
          .where(eq(approvalSteps.id, current.id));
      }
      const days = settings.escalateAfterDays;
      if (extra.length) {
        await notify(
          {
            to: extra,
            type: "leave.approval.escalated",
            title: `Escalated to you: ${req.title}`,
            body: `Waiting at “${current.label}” for more than ${days} days. You can decide it now.`,
            href: req.href ?? `/approvals?request=${req.id}`,
            entity: { type: "approval_request", id: req.id },
            dedupeKey: `leave-escalated:${req.id}:${current.stepIndex}`,
          },
          tx,
        );
      }
      await notify(
        {
          to: current.approverIds,
          type: "leave.approval.reminder",
          title: `Reminder: ${req.title}`,
          body: `This leave request has waited more than ${days} days for your decision.`,
          href: req.href ?? `/approvals?request=${req.id}`,
          entity: { type: "approval_request", id: req.id },
          dedupeKey: `leave-reminder:${req.id}:${current.stepIndex}`,
        },
        tx,
      );
      await audit(systemActor(), "leave.approval.escalate", { type: "approval_request", id: req.id }, { step: current.stepIndex, added: extra }, { tx });
      await publish(tx, channels.approvals, { type: "approval.updated", id: req.id });
    });
    escalated++;
  }
  return { escalated };
}
