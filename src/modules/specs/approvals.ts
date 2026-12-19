import type { ApprovalTypeDef } from "@/platform/approvals/types";

/**
 * Module "specs" approval request types handled by the approvals kernel. Owner: SPECS.
 * Handlers are imported lazily: the kernel's registry imports this file, and the workflow
 * imports the kernel (avoids an import cycle at module evaluation).
 */
export const approvalTypes: ApprovalTypeDef[] = [
  {
    type: "specs.review",
    label: "Spec review",
    category: "engine",
    async onDecided(tx, ctx) {
      const { onReviewDecided } = await import("./server/workflow");
      await onReviewDecided(tx, ctx);
    },
    async onCancelled(tx, ctx) {
      const { onReviewCancelled } = await import("./server/workflow");
      await onReviewCancelled(tx, ctx);
    },
  },
  {
    type: "specs.change_request",
    label: "Spec change request",
    category: "engine",
    async onDecided(tx, ctx) {
      const { onChangeRequestDecided } = await import("./server/workflow");
      await onChangeRequestDecided(tx, ctx);
    },
  },
];
