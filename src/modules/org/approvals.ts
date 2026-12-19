import type { ApprovalTypeDef } from "@/platform/approvals/types";
import { can } from "@/platform/authz/policy";
import { ForbiddenError } from "@/platform/errors";

/**
 * Module "org" approval types (owner: PEOPLE).
 *  - org.profile_change: an employee asks the People team to change profile fields they cannot
 *    edit themselves (ORG-06). Approval applies the change in the kernel's transaction.
 */
export const approvalTypes: ApprovalTypeDef[] = [
  {
    type: "org.profile_change",
    label: "Profile change",
    category: "approvals",
    async onDecided(tx, { request, decision, actor }) {
      if (decision !== "approved") return;
      // Changes can include the LEGAL name (BUILD-CONTRACT §9): only the People team applies
      // them, never a delegate without people.manage (the whole decision rolls back).
      if (actor.kind !== "system" && !can(actor, "people.manage")) {
        throw new ForbiddenError("Only the People team can approve profile changes.");
      }
      const changes = (request.data?.changes ?? {}) as Record<string, unknown>;
      // Imported lazily: the approvals registry loads this file while the kernel is initialising.
      const { applyProfileChange } = await import("./services/people");
      await applyProfileChange(tx, request.subjectId, changes, actor);
    },
  },
];
