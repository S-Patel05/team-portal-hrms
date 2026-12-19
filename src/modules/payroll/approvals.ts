import { and, eq } from "drizzle-orm";
import type { ApprovalTypeDef } from "@/platform/approvals/types";
import { ForbiddenError } from "@/platform/errors";
import { audit } from "@/platform/audit";
import { notify } from "@/platform/notifications";
import { employeesWithPermission } from "@/platform/approvals/resolvers";
import { payrollRuns } from "./schema";
import { periodLabel } from "./slip";
import { canPayroll, runContributors } from "./internal";

/**
 * Module "payroll" approval request types. `payroll.run` is the maker-checker step
 * (PAY-03): only an org-scope `payroll.approve` holder decides it, directly or through a
 * delegation (the kernel enforces `mayDecide`). The kernel refuses the requester, and this
 * hook refuses everyone who built or changed the run, so a run is always approved by a
 * different person than the ones who made it.
 */
export const approvalTypes: ApprovalTypeDef[] = [
  {
    type: "payroll.run",
    label: "Payroll run",
    category: "payroll",
    mayDecide: (actor) => canPayroll(actor, "payroll.approve"),
    async onDecided(tx, { request, decision, actor, comment, onBehalfOf }) {
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, request.subjectId)).for("update");
      if (!run || run.status !== "in_review") return;
      // Defense in depth: the kernel already checked `mayDecide`.
      if (!canPayroll(actor, "payroll.approve")) throw new ForbiddenError("Only a payroll approver can decide a payroll run.");
      if (decision === "approved") {
        if (run.preparedBy === actor.employeeId) {
          throw new ForbiddenError("You prepared this run, so a different person must approve it.");
        }
        if ((await runContributors(tx, run)).has(actor.employeeId)) {
          throw new ForbiddenError("You changed this run, so a different person must approve it.");
        }
        await tx
          .update(payrollRuns)
          .set({ status: "approved", approvedBy: actor.employeeId, approvedAt: new Date(), approvalComment: comment })
          .where(and(eq(payrollRuns.id, run.id), eq(payrollRuns.status, "in_review")));
        await audit(actor, "payroll.run.approve", { type: "payroll_run", id: run.id }, { approvalRequestId: request.id }, { tx, sensitive: true, onBehalfOfEmployeeId: onBehalfOf });
        const disbursers = await employeesWithPermission("payroll.disburse", tx, { excludeId: actor.employeeId });
        await notify(
          {
            to: disbursers,
            type: "payroll.run.approved",
            title: `Payroll for ${periodLabel(run.periodMonth)} is approved and ready to fund`,
            body: "Record the remittance when the transfer arrives, then pay each employee.",
            href: `/payroll/runs/${run.id}?tab=remittance`,
            entity: { type: "payroll_run", id: run.id },
            actorId: actor.employeeId,
          },
          tx,
        );
      } else {
        await tx
          .update(payrollRuns)
          .set({ status: "draft", submittedAt: null, approvalRequestId: null, approvalComment: comment })
          .where(and(eq(payrollRuns.id, run.id), eq(payrollRuns.status, "in_review")));
        await audit(actor, "payroll.run.reject", { type: "payroll_run", id: run.id }, { approvalRequestId: request.id }, { tx, sensitive: true, onBehalfOfEmployeeId: onBehalfOf });
      }
    },
    async onCancelled(tx, { request }) {
      await tx
        .update(payrollRuns)
        .set({ status: "draft", submittedAt: null, approvalRequestId: null })
        .where(and(eq(payrollRuns.id, request.subjectId), eq(payrollRuns.status, "in_review")));
    },
  },
];
