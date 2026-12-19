import type { DbOrTx } from "../db/client";
import type { Actor } from "../authz/actor";

export type ApprovalDecision = "approved" | "rejected";

export interface ApprovalRequestRow {
  id: string;
  type: string;
  subjectType: string;
  subjectId: string;
  requesterId: string;
  title: string;
  data: Record<string, unknown>;
}

/**
 * A request type registered by a module (`src/modules/<m>/approvals.ts` exports
 * `approvalTypes: ApprovalTypeDef[]`). `onDecided` runs INSIDE the kernel's transaction
 * when the request reaches a final decision, so module state and approval commit together.
 */
export interface ApprovalTypeDef {
  type: string; // "leave.request"
  label: string; // "Leave request"
  /** Notification category for approver/requester notifications. */
  category?: "approvals" | "leave" | "attendance" | "finance" | "payroll" | "engine";
  /**
   * Who may decide this type at all, whether listed as an approver or acting through a
   * delegation (e.g. payroll runs need an org-scope `payroll.approve`). The kernel checks it
   * on every decision, hides undecidable requests from the inbox, refuses delegated reads,
   * and delegations never pass the type to someone who fails it. Omitted = no extra rule.
   */
  mayDecide?: (actor: Actor) => boolean;
  onDecided?: (
    tx: DbOrTx,
    ctx: { request: ApprovalRequestRow; decision: ApprovalDecision; actor: Actor; comment: string | null; onBehalfOf: string | null },
  ) => Promise<void>;
  onCancelled?: (tx: DbOrTx, ctx: { request: ApprovalRequestRow; actor: Actor | null }) => Promise<void>;
}
