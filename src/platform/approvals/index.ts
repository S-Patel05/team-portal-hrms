import "server-only";
import { and, arrayOverlaps, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { audit } from "../audit";
import { assertWritable } from "../authz/policy";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "../errors";
import { notify } from "../notifications";
import { publish, channels } from "../realtime/publish";
import { publishEvent } from "../outbox";
import { todayIn } from "../time";
import type { Actor } from "../authz/actor";
import { employees } from "@/modules/org/schema";
import { approvalDelegations, approvalRequests, approvalSteps } from "./schema";
import { getApprovalType } from "./registry";
import type { ApprovalDecision, ApprovalRequestRow } from "./types";
import type { ResolvedStep } from "./resolvers";
import { orgToday } from "@/modules/settings/region";

export { defaultApprovalChain, teamLeadsOf, reportingManagerOf, employeesWithPermission } from "./resolvers";
export type { ApprovalTypeDef, ApprovalDecision } from "./types";

export interface CreateApprovalInput {
  type: string;
  subjectType: string;
  subjectId: string;
  requesterId: string;
  title: string;
  summary?: string;
  href?: string;
  data?: Record<string, unknown>;
  steps: ResolvedStep[];
}

/**
 * Create an approval request inside the caller's transaction. Steps with no approvers are
 * dropped; at least one step must remain. Approvers of the first step are notified.
 */
export async function createApprovalRequest(tx: DbOrTx, input: CreateApprovalInput) {
  getApprovalType(input.type); // throws if unregistered
  const steps = input.steps
    .map((s) => ({ ...s, approverIds: [...new Set(s.approverIds)].filter((id) => id !== input.requesterId) }))
    .filter((s) => s.approverIds.length > 0);
  if (steps.length === 0) throw new DomainError("No approver is available for this request. Ask an admin to set up approvers.");
  const [req] = await tx
    .insert(approvalRequests)
    .values({
      type: input.type,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      requesterId: input.requesterId,
      title: input.title,
      summary: input.summary ?? null,
      href: input.href ?? null,
      data: input.data ?? {},
    })
    .returning();
  await tx.insert(approvalSteps).values(
    steps.map((s, i) => ({ requestId: req.id, stepIndex: i, label: s.label, approverIds: s.approverIds, status: i === 0 ? ("pending" as const) : ("waiting" as const) })),
  );
  await notifyStepApprovers(tx, req.id, steps[0].approverIds, input.title, input.requesterId);
  return req;
}

async function delegatesFor(conn: DbOrTx, approverIds: string[], type: string, date: string): Promise<string[]> {
  if (approverIds.length === 0) return [];
  const rows = await conn
    .select({ delegateId: approvalDelegations.delegateId, types: approvalDelegations.types })
    .from(approvalDelegations)
    .where(
      and(
        inArray(approvalDelegations.delegatorId, approverIds),
        isNull(approvalDelegations.revokedAt),
        lte(approvalDelegations.startsOn, date),
        gte(approvalDelegations.endsOn, date),
      ),
    );
  return rows.filter((r) => !r.types || r.types.length === 0 || r.types.includes(type)).map((r) => r.delegateId);
}

async function notifyStepApprovers(conn: DbOrTx, requestId: string, approverIds: string[], title: string, requesterId: string) {
  const [req] = await conn.select({ type: approvalRequests.type }).from(approvalRequests).where(eq(approvalRequests.id, requestId));
  const delegates = await delegatesFor(conn, approverIds, req?.type ?? "", await orgToday());
  await notify(
    {
      to: [...approverIds, ...delegates],
      type: "approval.requested",
      title: `Approval needed: ${title}`,
      href: `/approvals?request=${requestId}`,
      entity: { type: "approval_request", id: requestId },
      actorId: requesterId,
    },
    conn,
  );
  await publish(conn, channels.approvals, { type: "approval.updated", id: requestId });
}

/**
 * The type's own decide rule (`ApprovalTypeDef.mayDecide`), e.g. payroll runs need an
 * org-scope `payroll.approve`. Applies to listed approvers and delegates alike: a delegation
 * never hands someone a decision their own permissions do not allow.
 */
export function mayDecideApprovalType(actor: Actor, type: string): boolean {
  let def;
  try {
    def = getApprovalType(type);
  } catch {
    return false;
  }
  return def.mayDecide ? def.mayDecide(actor) : true;
}

/** Can the actor decide the current step (directly or via an active delegation)? Returns on-behalf-of id. */
async function resolveDecider(conn: DbOrTx, actor: Actor, type: string, approverIds: string[]): Promise<{ allowed: boolean; onBehalfOf: string | null }> {
  if (approverIds.includes(actor.employeeId)) return { allowed: true, onBehalfOf: null };
  const today = todayIn(actor.timezone);
  const rows = await conn
    .select({ delegatorId: approvalDelegations.delegatorId, types: approvalDelegations.types })
    .from(approvalDelegations)
    .where(
      and(
        eq(approvalDelegations.delegateId, actor.employeeId),
        inArray(approvalDelegations.delegatorId, approverIds),
        isNull(approvalDelegations.revokedAt),
        lte(approvalDelegations.startsOn, today),
        gte(approvalDelegations.endsOn, today),
      ),
    );
  const match = rows.find((r) => !r.types || r.types.length === 0 || r.types.includes(type));
  return match ? { allowed: true, onBehalfOf: match.delegatorId } : { allowed: false, onBehalfOf: null };
}

/** Approve or reject the current step (PLAT-03). Final decisions call the type's `onDecided`. */
export async function decideApproval(actor: Actor, input: { requestId: string; decision: ApprovalDecision; comment?: string | null }) {
  assertWritable(actor);
  const comment = input.comment?.trim() || null;
  if (input.decision === "rejected" && !comment) throw new DomainError("Add a comment explaining the rejection.", { comment: ["Required when rejecting"] });

  return db.transaction(async (tx) => {
    const [req] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, input.requestId)).for("update");
    if (!req) throw new NotFoundError("Approval request not found.");
    if (req.status !== "pending") throw new ConflictError("This request has already been decided.");
    if (req.requesterId === actor.employeeId) throw new ForbiddenError("You cannot decide your own request.");
    const [step] = await tx
      .select()
      .from(approvalSteps)
      .where(and(eq(approvalSteps.requestId, req.id), eq(approvalSteps.stepIndex, req.currentStep)));
    if (!step || step.status !== "pending") throw new ConflictError("This step is not awaiting a decision.");
    const decider = await resolveDecider(tx, actor, req.type, step.approverIds);
    if (!decider.allowed) {
      await audit(actor, "approval.decide", { type: "approval_request", id: req.id }, {}, { tx, outcome: "denied" });
      throw new ForbiddenError("You are not an approver for this request.");
    }
    if (!mayDecideApprovalType(actor, req.type)) {
      await audit(
        actor,
        "approval.decide",
        { type: "approval_request", id: req.id },
        { reason: "permission", requestType: req.type },
        // Outside the transaction so the denial is kept when the decision rolls back.
        { outcome: "denied", onBehalfOfEmployeeId: decider.onBehalfOf },
      );
      throw new ForbiddenError("You do not have the permission this request needs, so you cannot decide it, even through a delegation.");
    }
    const now = new Date();
    await tx
      .update(approvalSteps)
      .set({ status: input.decision, decidedBy: actor.employeeId, decidedOnBehalfOf: decider.onBehalfOf, comment, decidedAt: now })
      .where(eq(approvalSteps.id, step.id));

    const [next] = await tx
      .select()
      .from(approvalSteps)
      .where(and(eq(approvalSteps.requestId, req.id), eq(approvalSteps.stepIndex, req.currentStep + 1)));

    let final: ApprovalDecision | null = null;
    if (input.decision === "rejected") {
      final = "rejected";
      await tx
        .update(approvalSteps)
        .set({ status: "skipped" })
        .where(and(eq(approvalSteps.requestId, req.id), eq(approvalSteps.status, "waiting")));
    } else if (next) {
      await tx.update(approvalSteps).set({ status: "pending" }).where(eq(approvalSteps.id, next.id));
      await tx.update(approvalRequests).set({ currentStep: next.stepIndex }).where(eq(approvalRequests.id, req.id));
      await notifyStepApprovers(tx, req.id, next.approverIds, req.title, req.requesterId);
    } else {
      final = "approved";
    }

    await audit(
      actor,
      `approval.${input.decision === "approved" ? "approve" : "reject"}`,
      { type: "approval_request", id: req.id },
      { requestType: req.type, step: step.stepIndex, final: Boolean(final) },
      { tx, onBehalfOfEmployeeId: decider.onBehalfOf },
    );

    if (final) {
      await tx.update(approvalRequests).set({ status: final, decidedAt: now }).where(eq(approvalRequests.id, req.id));
      const def = getApprovalType(req.type);
      const row: ApprovalRequestRow = { id: req.id, type: req.type, subjectType: req.subjectType, subjectId: req.subjectId, requesterId: req.requesterId, title: req.title, data: req.data };
      await def.onDecided?.(tx, { request: row, decision: final, actor, comment, onBehalfOf: decider.onBehalfOf });
      await publishEvent(tx, `approval.${final}`, { requestId: req.id, type: req.type, subjectId: req.subjectId });
      await notify(
        {
          to: [req.requesterId],
          type: "approval.decided",
          title: `${req.title} was ${final}`,
          body: comment ?? undefined,
          href: req.href ?? `/approvals?request=${req.id}`,
          entity: { type: "approval_request", id: req.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    await publish(tx, channels.approvals, { type: "approval.updated", id: req.id });
    return { status: final ?? "pending", onBehalfOf: decider.onBehalfOf };
  });
}

/** Requester (or a holder of the subject's manage permission, checked by the module) cancels a pending request. */
export async function cancelApprovalRequest(tx: DbOrTx, actor: Actor | null, requestId: string) {
  const [req] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, requestId)).for("update");
  if (!req) throw new NotFoundError();
  if (req.status !== "pending") return;
  if (actor && actor.kind === "user" && actor.employeeId !== req.requesterId) throw new ForbiddenError("Only the requester can cancel this request.");
  await tx.update(approvalRequests).set({ status: "cancelled", decidedAt: new Date() }).where(eq(approvalRequests.id, req.id));
  await tx
    .update(approvalSteps)
    .set({ status: "cancelled" })
    .where(and(eq(approvalSteps.requestId, req.id), inArray(approvalSteps.status, ["pending", "waiting"])));
  const def = getApprovalType(req.type);
  await def.onCancelled?.(tx, { request: { ...req }, actor });
  await audit(actor, "approval.cancel", { type: "approval_request", id: req.id }, { requestType: req.type }, { tx });
  await publish(tx, channels.approvals, { type: "approval.updated", id: req.id });
}

export async function findPendingRequestForSubject(conn: DbOrTx, type: string, subjectId: string) {
  const [r] = await conn
    .select()
    .from(approvalRequests)
    .where(and(eq(approvalRequests.type, type), eq(approvalRequests.subjectId, subjectId), eq(approvalRequests.status, "pending")));
  return r ?? null;
}

export interface InboxRow {
  id: string;
  type: string;
  title: string;
  summary: string | null;
  href: string | null;
  status: string;
  createdAt: Date;
  requesterId: string;
  requesterName: string;
  stepLabel: string;
  viaDelegationFor: string | null;
}

/** Unified approval inbox (PLAT-03): pending current steps where the actor is an approver or an active delegate. */
export async function listApprovalInbox(actor: Actor, opts: { types?: string[] } = {}): Promise<InboxRow[]> {
  const today = todayIn(actor.timezone);
  const delegations = await db
    .select({ delegatorId: approvalDelegations.delegatorId, types: approvalDelegations.types })
    .from(approvalDelegations)
    .where(and(eq(approvalDelegations.delegateId, actor.employeeId), isNull(approvalDelegations.revokedAt), lte(approvalDelegations.startsOn, today), gte(approvalDelegations.endsOn, today)));
  const candidateIds = [actor.employeeId, ...delegations.map((d) => d.delegatorId)];

  const rows = await db
    .select({
      id: approvalRequests.id,
      type: approvalRequests.type,
      title: approvalRequests.title,
      summary: approvalRequests.summary,
      href: approvalRequests.href,
      status: approvalRequests.status,
      createdAt: approvalRequests.createdAt,
      requesterId: approvalRequests.requesterId,
      requesterName: employees.displayName,
      stepLabel: approvalSteps.label,
      approverIds: approvalSteps.approverIds,
    })
    .from(approvalRequests)
    .innerJoin(approvalSteps, and(eq(approvalSteps.requestId, approvalRequests.id), eq(approvalSteps.stepIndex, approvalRequests.currentStep)))
    .innerJoin(employees, eq(employees.id, approvalRequests.requesterId))
    .where(
      and(
        eq(approvalRequests.status, "pending"),
        eq(approvalSteps.status, "pending"),
        arrayOverlaps(approvalSteps.approverIds, candidateIds),
        sql`${approvalRequests.requesterId} <> ${actor.employeeId}`,
        opts.types?.length ? inArray(approvalRequests.type, opts.types) : undefined,
      ),
    )
    .orderBy(desc(approvalRequests.createdAt));

  return rows
    .map((r) => {
      if (r.approverIds.includes(actor.employeeId)) return { ...r, viaDelegationFor: null };
      const d = delegations.find((x) => r.approverIds.includes(x.delegatorId) && (!x.types?.length || x.types.includes(r.type)));
      return d ? { ...r, viaDelegationFor: d.delegatorId } : null;
    })
    .filter((r): r is NonNullable<typeof r> => r !== null && mayDecideApprovalType(actor, r.type))
    .map(({ approverIds: _a, ...r }) => r);
}

export async function countApprovalInbox(actor: Actor): Promise<number> {
  return (await listApprovalInbox(actor)).length;
}

export async function listMyRequests(actor: Actor, limit = 50) {
  return db.select().from(approvalRequests).where(eq(approvalRequests.requesterId, actor.employeeId)).orderBy(desc(approvalRequests.createdAt)).limit(limit);
}

/** Request detail with its steps; visible to requester, any step approver/delegate, or audit.read holders. */
export async function getApprovalRequest(actor: Actor, requestId: string) {
  const [req] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, requestId));
  if (!req) throw new NotFoundError();
  const steps = await db.select().from(approvalSteps).where(eq(approvalSteps.requestId, req.id)).orderBy(approvalSteps.stepIndex);
  const involved = req.requesterId === actor.employeeId || steps.some((s) => s.approverIds.includes(actor.employeeId)) || actor.permissions.has("audit.read");
  if (!involved) {
    // A delegate may read the request only if they could decide it (same rule as the decision).
    const delegated = await delegatesFor(db, steps.flatMap((s) => s.approverIds), req.type, todayIn(actor.timezone));
    if (!delegated.includes(actor.employeeId) || !mayDecideApprovalType(actor, req.type)) throw new ForbiddenError();
  }
  return { request: req, steps };
}

// ------------------------------------------------------------------ delegations (PLAT-04)

export async function createDelegation(actor: Actor, input: { delegateId: string; startsOn: string; endsOn: string; types?: string[] | null; reason?: string }) {
  assertWritable(actor);
  if (input.delegateId === actor.employeeId) throw new DomainError("You cannot delegate to yourself.");
  if (input.endsOn < input.startsOn) throw new DomainError("End date must be on or after the start date.");
  return db.transaction(async (tx) => {
    const [delegate] = await tx.select({ id: employees.id, status: employees.status }).from(employees).where(eq(employees.id, input.delegateId));
    if (!delegate || delegate.status !== "active") throw new NotFoundError("Delegate not found.");
    const [row] = await tx
      .insert(approvalDelegations)
      .values({ delegatorId: actor.employeeId, delegateId: input.delegateId, startsOn: input.startsOn, endsOn: input.endsOn, types: input.types ?? null, reason: input.reason ?? null })
      .returning();
    await audit(actor, "approval.delegation.create", { type: "approval_delegation", id: row.id }, { delegateId: input.delegateId, startsOn: input.startsOn, endsOn: input.endsOn }, { tx });
    await notify({ to: [input.delegateId], type: "approval.delegated", title: `${actor.name} delegated approvals to you`, body: `From ${input.startsOn} to ${input.endsOn}.`, href: "/approvals", actorId: actor.employeeId }, tx);
    return row;
  });
}

export async function revokeDelegation(actor: Actor, delegationId: string) {
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(approvalDelegations).where(eq(approvalDelegations.id, delegationId));
    if (!row) throw new NotFoundError();
    if (row.delegatorId !== actor.employeeId && !actor.permissions.has("people.manage")) throw new ForbiddenError();
    await tx.update(approvalDelegations).set({ revokedAt: new Date() }).where(eq(approvalDelegations.id, delegationId));
    await audit(actor, "approval.delegation.revoke", { type: "approval_delegation", id: delegationId }, {}, { tx });
  });
}

export async function listDelegations(actor: Actor) {
  return db
    .select()
    .from(approvalDelegations)
    .where(and(isNull(approvalDelegations.revokedAt), or(eq(approvalDelegations.delegatorId, actor.employeeId), eq(approvalDelegations.delegateId, actor.employeeId))))
    .orderBy(desc(approvalDelegations.startsOn));
}
