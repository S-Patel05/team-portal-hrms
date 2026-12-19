import type { ApprovalTypeDef } from "@/platform/approvals/types";

/**
 * Module "proposals" approval request types handled by the approvals kernel. Owner: PROPOSALS.
 * Handlers load lazily (the kernel registry imports this file; the service imports the kernel).
 */
export const approvalTypes: ApprovalTypeDef[] = [
  {
    type: "proposals.review",
    label: "Proposal review",
    category: "engine",
    async onDecided(tx, ctx) {
      const { onReviewDecided } = await import("./service");
      await onReviewDecided(tx, ctx);
    },
    async onCancelled(tx, ctx) {
      const { onReviewCancelled } = await import("./service");
      await onReviewCancelled(tx, ctx);
    },
  },
];
