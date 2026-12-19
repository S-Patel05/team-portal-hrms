import { and, eq } from "drizzle-orm";
import type { ApprovalTypeDef } from "@/platform/approvals/types";
import { audit } from "@/platform/audit";
import { can } from "@/platform/authz/policy";
import { ForbiddenError } from "@/platform/errors";
import { expenses } from "./schema";

/**
 * Expenses above the configured USD threshold route through the approval inbox (FIN-03).
 * Only an org-scope `expenses.approve` holder decides one, directly or through a delegation
 * (the kernel enforces `mayDecide`; the hook re-checks).
 */
export const approvalTypes: ApprovalTypeDef[] = [
  {
    type: "finance.expense",
    label: "Expense above threshold",
    category: "finance",
    mayDecide: (actor) => can(actor, "expenses.approve"),
    async onDecided(tx, { request, decision, actor, comment, onBehalfOf }) {
      if (!can(actor, "expenses.approve")) throw new ForbiddenError("Only an expense approver can decide an expense.");
      await tx
        .update(expenses)
        .set({ status: decision === "approved" ? "approved" : "rejected", decidedBy: actor.employeeId, decidedAt: new Date(), decisionComment: comment })
        .where(and(eq(expenses.id, request.subjectId), eq(expenses.status, "pending_approval")));
      await audit(
        actor,
        `finance.expense.${decision === "approved" ? "approve" : "reject"}`,
        { type: "expense", id: request.subjectId },
        { approvalRequestId: request.id },
        { tx, onBehalfOfEmployeeId: onBehalfOf },
      );
    },
    async onCancelled(tx, { request }) {
      await tx
        .update(expenses)
        .set({ status: "rejected", decisionComment: "Withdrawn by the requester", approvalRequestId: null })
        .where(and(eq(expenses.id, request.subjectId), eq(expenses.status, "pending_approval")));
    },
  },
];
