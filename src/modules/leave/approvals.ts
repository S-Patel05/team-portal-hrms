import type { ApprovalTypeDef } from "@/platform/approvals/types";
import { audit } from "@/platform/audit";
import { applyApproval, applyPendingCancel, applyRejection } from "./internal";

export const LEAVE_APPROVAL_TYPE = "leave.request";

/**
 * Module "leave" approval request types handled by the approvals kernel. Owner: LEAVE.
 * The hooks run inside the kernel's transaction, so the ledger postings commit (or roll
 * back) together with the approval decision.
 */
export const approvalTypes: ApprovalTypeDef[] = [
  {
    type: LEAVE_APPROVAL_TYPE,
    label: "Leave request",
    category: "leave",
    async onDecided(tx, { request, decision, actor, comment }) {
      const approverId = actor.kind === "user" ? actor.employeeId : null;
      if (decision === "approved") {
        const r = await applyApproval(tx, request.subjectId, approverId, comment);
        await audit(actor, "leave.request.approve", { type: "leave_request", id: r.id }, { units: r.units, employeeId: r.employeeId }, { tx });
      } else {
        await applyRejection(tx, request.subjectId, approverId, comment);
        await audit(actor, "leave.request.reject", { type: "leave_request", id: request.subjectId }, {}, { tx });
      }
    },
    async onCancelled(tx, { request, actor }) {
      await applyPendingCancel(tx, request.subjectId, actor?.kind === "user" ? actor.employeeId : null, null);
    },
  },
];
