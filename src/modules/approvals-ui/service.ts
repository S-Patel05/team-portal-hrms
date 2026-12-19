import "server-only";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import {
  cancelApprovalRequest,
  createDelegation,
  decideApproval,
  getApprovalRequest,
  listApprovalInbox,
  mayDecideApprovalType,
  revokeDelegation,
  type ApprovalDecision,
} from "@/platform/approvals";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { allApprovalTypes } from "@/platform/approvals/registry";
import { approvalDelegations, approvalRequests, approvalSteps } from "@/platform/approvals/schema";
import { assertWritable, can } from "@/platform/authz/policy";
import { employeesWithPermission } from "@/platform/approvals/resolvers";
import { DomainError, ForbiddenError } from "@/platform/errors";
import { todayIn } from "@/platform/time";
import type { Actor } from "@/platform/authz/actor";
import { employees } from "@/modules/org/schema";
import { canSeeLegalName } from "@/modules/org/legal-name";
import { decisionContext } from "./context";
import { recordSeen, seenReceiptsFor, setSharesSeen, sharesSeen } from "./seen";

/**
 * Profile-change requests can carry LEGAL name fields (BUILD-CONTRACT §9). Only the People
 * team (people.manage) decides them, even through a delegation, and anyone else who can open
 * the request sees those fields redacted.
 */
const PROFILE_CHANGE_TYPE = "org.profile_change";
const LEGAL_NAME_KEYS = ["firstName", "lastName"] as const;
export const REDACTED_VALUE = "Hidden (legal name)";

function redactLegalNames(actor: Actor, request: { type: string; subjectId: string; data: Record<string, unknown> | null }): Record<string, unknown> {
  const data = request.data ?? {};
  if (request.type !== PROFILE_CHANGE_TYPE || canSeeLegalName(actor, request.subjectId)) return data;
  const scrub = (v: unknown) => {
    if (!v || typeof v !== "object") return v;
    const copy = { ...(v as Record<string, unknown>) };
    for (const k of LEGAL_NAME_KEYS) if (k in copy) copy[k] = REDACTED_VALUE;
    return copy;
  };
  return { ...data, changes: scrub(data.changes), previous: scrub(data.previous) };
}

/**
 * Profile changes are decided by the People team only (never by a delegate without
 * people.manage); every other type follows its registered rule (e.g. payroll runs need
 * payroll.approve, expenses need expenses.approve), which the kernel also enforces.
 */
function mayDecideType(actor: Actor, type: string): boolean {
  if (type === PROFILE_CHANGE_TYPE && !can(actor, "people.manage")) return false;
  return mayDecideApprovalType(actor, type);
}

/**
 * Unified approvals inbox UI (PLAT-03) and delegation UI (PLAT-04), owner PEOPLE. Thin,
 * actor-first wrappers over the Foundation approvals kernel that add display data
 * (type labels, names, step progress). Authorization stays in the kernel.
 */

/** Plain words for the approver (DIRECTION-V3 §10): what the request is, not how the system files it. */
const PLAIN_TYPE_LABELS: Record<string, string> = {
  "leave.request": "Leave",
  "attendance.correction": "Fix to a day",
  "finance.expense": "Expense",
  "payroll.run": "Payroll",
  "org.profile_change": "Profile change",
  "proposals.review": "Proposal review",
  "specs.review": "Spec review",
  "specs.change_request": "Spec change",
};

export function approvalTypeLabel(type: string): string {
  return PLAIN_TYPE_LABELS[type] ?? allApprovalTypes.find((t) => t.type === type)?.label ?? type.split(".").slice(-1)[0].replace(/[_-]/g, " ");
}

export function listApprovalTypeOptions() {
  return allApprovalTypes.map((t) => ({ type: t.type, label: approvalTypeLabel(t.type) }));
}

async function namesFor(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map<string, { name: string; photoFileId: string | null }>();
  const rows = await db.select({ id: employees.id, name: employees.displayName, photoFileId: employees.photoFileId }).from(employees).where(inArray(employees.id, unique));
  return new Map(rows.map((r) => [r.id, { name: r.name, photoFileId: r.photoFileId }]));
}

const photo = (id: string | null | undefined) => (id ? `/api/files/${id}/avatar` : null);

export async function getInbox(actor: Actor, opts: { types?: string[] } = {}) {
  const rows = (await listApprovalInbox(actor, opts)).filter((r) => mayDecideType(actor, r.type));
  const names = await namesFor([...rows.map((r) => r.requesterId), ...rows.map((r) => r.viaDelegationFor ?? "")]);
  return rows.map((r) => ({
    ...r,
    typeLabel: approvalTypeLabel(r.type),
    requesterPhotoUrl: photo(names.get(r.requesterId)?.photoFileId),
    viaDelegationForName: r.viaDelegationFor ? (names.get(r.viaDelegationFor)?.name ?? null) : null,
  }));
}

export async function getMyRequests(actor: Actor) {
  const reqs = await db
    .select()
    .from(approvalRequests)
    .where(eq(approvalRequests.requesterId, actor.employeeId))
    .orderBy(desc(approvalRequests.createdAt))
    .limit(60);
  const steps = reqs.length
    ? await db.select().from(approvalSteps).where(inArray(approvalSteps.requestId, reqs.map((r) => r.id))).orderBy(approvalSteps.stepIndex)
    : [];
  const seen = await seenReceiptsFor(reqs.filter((r) => r.status === "pending" || r.status === "approved" || r.status === "rejected").map((r) => r.id));
  return reqs.map((r) => {
    const mine = steps.filter((s) => s.requestId === r.id);
    const receipts = seen.get(r.id) ?? [];
    return {
      id: r.id,
      type: r.type,
      typeLabel: approvalTypeLabel(r.type),
      title: r.title,
      summary: r.summary,
      status: r.status,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
      stepCount: mine.length,
      currentStepLabel: mine.find((s) => s.stepIndex === r.currentStep)?.label ?? null,
      currentStep: r.currentStep,
      seenBy: receipts.length ? { name: receipts[receipts.length - 1]!.name, at: receipts[receipts.length - 1]!.seenAt } : null,
    };
  });
}

/** Requests the actor decided (directly or as a delegate). */
export async function getDecidedByMe(actor: Actor, limit = 60) {
  const rows = await db
    .select({
      id: approvalRequests.id,
      type: approvalRequests.type,
      title: approvalRequests.title,
      status: approvalRequests.status,
      requesterName: employees.displayName,
      decision: approvalSteps.status,
      comment: approvalSteps.comment,
      decidedAt: approvalSteps.decidedAt,
      stepLabel: approvalSteps.label,
      onBehalfOf: approvalSteps.decidedOnBehalfOf,
    })
    .from(approvalSteps)
    .innerJoin(approvalRequests, eq(approvalRequests.id, approvalSteps.requestId))
    .innerJoin(employees, eq(employees.id, approvalRequests.requesterId))
    .where(eq(approvalSteps.decidedBy, actor.employeeId))
    .orderBy(desc(approvalSteps.decidedAt))
    .limit(limit);
  const names = await namesFor(rows.map((r) => r.onBehalfOf ?? ""));
  return rows.map((r) => ({ ...r, typeLabel: approvalTypeLabel(r.type), onBehalfOfName: r.onBehalfOf ? (names.get(r.onBehalfOf)?.name ?? null) : null }));
}

/** Full request with steps, approvers and the deciders' names (both identities for delegations). */
export async function getRequestDetail(actor: Actor, requestId: string) {
  const { request, steps } = await getApprovalRequest(actor, requestId);
  const ids = [request.requesterId, ...steps.flatMap((s) => [...s.approverIds, s.decidedBy ?? "", s.decidedOnBehalfOf ?? ""])];
  const names = await namesFor(ids);
  const today = todayIn(actor.timezone);
  const delegations = await db
    .select({ delegatorId: approvalDelegations.delegatorId, types: approvalDelegations.types })
    .from(approvalDelegations)
    .where(
      and(
        eq(approvalDelegations.delegateId, actor.employeeId),
        isNull(approvalDelegations.revokedAt),
        sql`${approvalDelegations.startsOn} <= ${today}`,
        sql`${approvalDelegations.endsOn} >= ${today}`,
      ),
    );
  const current = steps.find((s) => s.stepIndex === request.currentStep);
  const direct = Boolean(current?.approverIds.includes(actor.employeeId));
  const viaDelegation = !direct && current ? delegations.find((d) => current.approverIds.includes(d.delegatorId) && (!d.types?.length || d.types.includes(request.type))) : undefined;
  const canDecide =
    request.status === "pending" && request.requesterId !== actor.employeeId && (direct || Boolean(viaDelegation)) && !actor.readOnly && mayDecideType(actor, request.type);
  // D2 "Seen": an approver who can decide it now opening the request leaves one receipt (unless they opted out).
  if (canDecide) await recordSeen(actor, request.id).catch(() => undefined);
  const isRequester = request.requesterId === actor.employeeId;
  const [context, receipts] = await Promise.all([
    request.status === "pending" || isRequester ? decisionContext(actor, { type: request.type, subjectId: request.subjectId, status: request.status, summary: request.summary, data: redactLegalNames(actor, request) }) : Promise.resolve(null),
    isRequester ? seenReceiptsFor([request.id]) : Promise.resolve(new Map()),
  ]);
  return {
    request: {
      ...request,
      data: redactLegalNames(actor, request),
      typeLabel: approvalTypeLabel(request.type),
      requesterName: names.get(request.requesterId)?.name ?? "Unknown",
      requesterPhotoUrl: photo(names.get(request.requesterId)?.photoFileId),
    },
    steps: steps.map((s) => ({
      id: s.id,
      stepIndex: s.stepIndex,
      label: s.label,
      status: s.status,
      comment: s.comment,
      decidedAt: s.decidedAt,
      approvers: s.approverIds.map((id) => ({ id, name: names.get(id)?.name ?? "Former employee" })),
      decidedByName: s.decidedBy ? (names.get(s.decidedBy)?.name ?? null) : null,
      decidedOnBehalfOfName: s.decidedOnBehalfOf ? (names.get(s.decidedOnBehalfOf)?.name ?? null) : null,
    })),
    canDecide,
    canCancel: request.status === "pending" && request.requesterId === actor.employeeId && !actor.readOnly,
    viaDelegationForName: viaDelegation ? (names.get(viaDelegation.delegatorId)?.name ?? null) : null,
    context,
    /** Only for the requester: who opened it at their step, and when (D2). */
    seen: ((receipts.get(request.id) ?? []) as { name: string; seenAt: Date }[]).map((s) => ({ name: s.name, at: s.seenAt })),
    isRequester,
    isLastStep: steps.length > 0 && request.currentStep === Math.max(...steps.map((s) => s.stepIndex)),
  };
}

// ------------------------------------------------------------------ Seen receipts (V3-DECISIONS D2)

export async function getSeenSetting(actor: Actor) {
  return { shareSeen: await sharesSeen(actor.employeeId) };
}

export async function updateSeenSetting(actor: Actor, shareSeen: boolean) {
  assertWritable(actor);
  return setSharesSeen(actor, shareSeen);
}

export async function decide(actor: Actor, input: { requestId: string; decision: ApprovalDecision; comment?: string | null }) {
  return decideApproval(actor, input);
}

export async function cancelMyRequest(actor: Actor, requestId: string) {
  assertWritable(actor);
  const [req] = await db.select({ requesterId: approvalRequests.requesterId }).from(approvalRequests).where(eq(approvalRequests.id, requestId));
  if (!req || req.requesterId !== actor.employeeId) throw new ForbiddenError("Only the requester can cancel this request.");
  await db.transaction((tx) => cancelApprovalRequest(tx, actor, requestId));
}

// ------------------------------------------------------------------ delegations (PLAT-04)

export async function getDelegations(actor: Actor) {
  const rows = await db
    .select()
    .from(approvalDelegations)
    .where(and(or(eq(approvalDelegations.delegatorId, actor.employeeId), eq(approvalDelegations.delegateId, actor.employeeId))))
    .orderBy(desc(approvalDelegations.startsOn))
    .limit(50);
  const names = await namesFor(rows.flatMap((r) => [r.delegatorId, r.delegateId]));
  const today = todayIn(actor.timezone);
  return rows.map((r) => ({
    ...r,
    direction: r.delegatorId === actor.employeeId ? ("outgoing" as const) : ("incoming" as const),
    delegatorName: names.get(r.delegatorId)?.name ?? "Unknown",
    delegateName: names.get(r.delegateId)?.name ?? "Unknown",
    typeLabels: r.types?.length ? r.types.map(approvalTypeLabel) : null,
    state: r.revokedAt ? ("revoked" as const) : r.endsOn < today ? ("ended" as const) : r.startsOn > today ? ("scheduled" as const) : ("active" as const),
  }));
}

export async function delegate(actor: Actor, input: { delegateId: string; startsOn: string; endsOn: string; types?: string[] | null; reason?: string }) {
  const today = todayIn(actor.timezone);
  if (input.endsOn < today) throw new DomainError("The delegation would already be over. Pick dates from today onwards.", { endsOn: ["Must be today or later"] });
  const known = new Set(allApprovalTypes.map((t) => t.type));
  const types = input.types?.filter((t) => known.has(t)) ?? null;
  const overlap = await db
    .select({ id: approvalDelegations.id })
    .from(approvalDelegations)
    .where(
      and(
        eq(approvalDelegations.delegatorId, actor.employeeId),
        isNull(approvalDelegations.revokedAt),
        sql`${approvalDelegations.startsOn} <= ${input.endsOn}`,
        sql`${approvalDelegations.endsOn} >= ${input.startsOn}`,
        eq(approvalDelegations.delegateId, input.delegateId),
      ),
    );
  if (overlap.length) throw new DomainError("You already delegate to this person for part of those dates. Revoke that one first.");
  if (types?.includes(PROFILE_CHANGE_TYPE)) {
    const peopleTeam = await employeesWithPermission("people.manage");
    if (!peopleTeam.includes(input.delegateId)) {
      throw new DomainError("Profile changes can only be delegated to someone on the People team. Leave Profile change out, or pick someone with people management rights.", {
        types: ["Remove Profile change"],
      });
    }
  }
  // A delegation never passes a decision the delegate's own permissions do not allow
  // (payroll runs need payroll.approve, expenses expenses.approve). Naming such a type is
  // refused; "everything" stays open-ended and the kernel re-checks every decision.
  const delegateActor = await loadActorForEmployee(input.delegateId, { userId: null, sessionId: null });
  if (!delegateActor) throw new DomainError("Pick an active colleague to delegate to.", { delegateId: ["Not an active employee"] });
  const blocked = allApprovalTypes.filter((t) => t.type !== PROFILE_CHANGE_TYPE && !mayDecideType(delegateActor, t.type));
  const named = types ? blocked.filter((t) => types.includes(t.type)) : [];
  if (named.length) {
    const labels = named.map((t) => t.label).join(", ");
    throw new DomainError(`${delegateActor.name} cannot decide ${labels} with their own permissions, so you cannot delegate ${named.length === 1 ? "it" : "them"} to them. Leave ${named.length === 1 ? "it" : "them"} out, or pick someone who holds that approval permission.`, {
      types: [`Remove ${labels}`],
    });
  }
  const row = await createDelegation(actor, { ...input, types: types && types.length ? types : null });
  return { ...row, notCovered: types ? [] : blocked.map((t) => t.label) };
}

export async function revoke(actor: Actor, delegationId: string) {
  await revokeDelegation(actor, delegationId);
}
