import type { ApprovalTypeDef } from "@/platform/approvals/types";
import { applyCorrectionCancelled, applyCorrectionDecision, CORRECTION_APPROVAL_TYPE } from "./correction-apply";

/** Module "attendance" approval request types handled by the approvals kernel. Owner: ATTENDANCE. */
export const approvalTypes: ApprovalTypeDef[] = [
  {
    type: CORRECTION_APPROVAL_TYPE,
    label: "Attendance correction",
    category: "attendance",
    onDecided: (tx, ctx) => applyCorrectionDecision(tx, ctx),
    onCancelled: (tx, ctx) => applyCorrectionCancelled(tx, ctx),
  },
];
