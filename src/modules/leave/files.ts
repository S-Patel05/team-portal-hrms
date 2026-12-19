import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { can } from "@/platform/authz/policy";
import type { FileAccessPolicy } from "@/platform/storage/types";
import { approvalSteps } from "@/platform/approvals/schema";
import { leaveRequests } from "./schema";

/**
 * Module "leave" private-file access policies. Owner: LEAVE.
 * Leave attachments (often medical certificates) are readable by the requester, the
 * approvers of that request, and leave admins. Every download is audited.
 */
export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: "leave.attachment",
    auditDownloads: true,
    async canRead(actor, file) {
      if (!file.ownerId) return false;
      const [req] = await db
        .select({ employeeId: leaveRequests.employeeId, approvalRequestId: leaveRequests.approvalRequestId })
        .from(leaveRequests)
        .where(eq(leaveRequests.id, file.ownerId));
      if (!req) return false;
      if (req.employeeId === actor.employeeId) return true;
      if (can(actor, "leave.manage", { employeeId: req.employeeId }) || can(actor, "leave.approve", { employeeId: req.employeeId })) return true;
      if (!req.approvalRequestId) return false;
      const steps = await db.select({ approverIds: approvalSteps.approverIds }).from(approvalSteps).where(eq(approvalSteps.requestId, req.approvalRequestId));
      return steps.some((s) => s.approverIds.includes(actor.employeeId));
    },
  },
];
