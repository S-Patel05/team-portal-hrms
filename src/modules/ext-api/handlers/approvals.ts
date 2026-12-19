import "server-only";
import { eq } from "drizzle-orm";
import { EXT_APPROVAL_TYPES } from "@/contracts/ext";
import { decide, getInbox } from "@/modules/approvals-ui/service";
import { approvalRequests } from "@/platform/approvals/schema";
import { db } from "@/platform/db/client";
import { ForbiddenError, NotFoundError } from "@/platform/errors";
import type { Actor } from "@/platform/authz/actor";
import type { ExtHandlers } from "../types";

const EXT_TYPES: readonly string[] = EXT_APPROVAL_TYPES;
const isExtType = (t: string): t is (typeof EXT_APPROVAL_TYPES)[number] => EXT_TYPES.includes(t);

/**
 * How many requests wait for the person in total (any type), for the badge and the "decide these
 * in the portal" line. Counted with the person's own (unclamped) actor so the number matches the
 * portal's approvals inbox; only the count leaves the server.
 */
export async function approvalsWaitingCount(person: Actor): Promise<number> {
  return (await getInbox(person)).length;
}

export const approvalHandlers: Pick<ExtHandlers, "approvalsList" | "approvalDecide"> = {
  async approvalsList({ actor, conn }) {
    // Same kernel and the same rules as the portal inbox (listed approver or active delegate,
    // each type's own decide rule), limited to the types the extension can show in full.
    const [mine, all] = await Promise.all([getInbox(actor, { types: [...EXT_APPROVAL_TYPES] }), approvalsWaitingCount(conn.person)]);
    const items = mine.filter((r) => isExtType(r.type));
    return {
      items: items.map((r) => ({
        id: r.id,
        type: r.type as (typeof EXT_APPROVAL_TYPES)[number],
        typeLabel: r.typeLabel,
        title: r.title,
        summary: r.summary,
        requesterName: r.requesterName,
        createdAt: r.createdAt.toISOString(),
        stepLabel: r.stepLabel,
        onBehalfOfName: r.viaDelegationForName,
        href: `/approvals?request=${r.id}`,
      })),
      elsewhere: { count: Math.max(0, all - items.length), href: "/approvals" },
    };
  },

  async approvalDecide({ actor, params, body }) {
    const [req] = await db.select({ id: approvalRequests.id, type: approvalRequests.type }).from(approvalRequests).where(eq(approvalRequests.id, params.id!)).limit(1);
    if (!req) throw new NotFoundError("That request doesn’t exist.");
    // Expenses, payroll, profile changes and documents need the portal's full view to decide.
    if (!isExtType(req.type)) throw new ForbiddenError("Open this request in the portal to decide it.");
    const r = await decide(actor, { requestId: req.id, decision: body.decision, comment: body.comment ?? null });
    const status = r.status === "approved" || r.status === "rejected" ? r.status : ("pending" as const);
    const message = status === "pending" ? "Approved. It now goes to the next approver." : status === "approved" ? "Approved." : "Rejected. The requester has been told why.";
    return { id: req.id, status, message };
  },
};
