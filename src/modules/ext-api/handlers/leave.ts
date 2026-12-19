import "server-only";
import { z } from "zod";
import { LEAVE_STATUS_VALUES, leaveRequestView } from "@/contracts/ext";
import { balanceCardsFor, cancelLeaveRequest, createLeaveRequest, getLeaveRequest, listLeaveTypes, listMyRequests, previewLeave } from "@/modules/leave/service";
import { requestPeriodLabel } from "@/modules/leave/internal";
import { unitsToDays } from "@/modules/leave/lib/units";
import type { Actor } from "@/platform/authz/actor";
import { todayIn } from "@/platform/time";
import type { ExtHandlers } from "../types";

type LeaveRequestView = z.input<typeof leaveRequestView>;
type Status = (typeof LEAVE_STATUS_VALUES)[number];

const STATUS_LABEL: Record<Status, string> = { pending: "Waiting for approval", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" };

interface RequestRow {
  id: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveTypeColor: string;
  startDate: string;
  endDate: string;
  startPortion: "full" | "first_half" | "second_half";
  endPortion: "full" | "first_half" | "second_half";
  units: number;
  status: Status;
  reason: string | null;
  submittedAt: Date;
  decidedAt: Date | null;
}

/** One of the person's own leave requests (EXT-05). Cancel follows the portal rule for the requester. */
export function leaveRequestViewOf(r: RequestRow, today: string): LeaveRequestView {
  return {
    id: r.id,
    leaveTypeId: r.leaveTypeId,
    leaveTypeName: r.leaveTypeName,
    color: r.leaveTypeColor,
    startDate: r.startDate,
    endDate: r.endDate,
    startPortion: r.startPortion,
    endPortion: r.endPortion,
    days: unitsToDays(r.units),
    periodText: requestPeriodLabel(r),
    status: r.status,
    statusLabel: STATUS_LABEL[r.status],
    reason: r.reason,
    submittedAt: r.submittedAt.toISOString(),
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    canCancel: r.status === "pending" || (r.status === "approved" && r.startDate > today),
    href: `/leave/requests/${r.id}`,
  };
}

async function myRequest(actor: Actor, id: string): Promise<LeaveRequestView> {
  const { request } = await getLeaveRequest(actor, id);
  return leaveRequestViewOf(request, todayIn(actor.timezone));
}

const PORTAL_LEAVE = "/leave";

/** One date has one portion: a half day is sent as `startPortion` only. */
function normalized(body: { leaveTypeId: string; startDate: string; endDate: string; startPortion: "full" | "first_half" | "second_half"; endPortion: "full" | "first_half" | "second_half"; reason?: string | null }) {
  return { ...body, endPortion: body.startDate === body.endDate ? body.startPortion : body.endPortion, reason: body.reason ?? null };
}

export const leaveHandlers: Pick<ExtHandlers, "leaveBalances" | "leaveRequests" | "leavePreview" | "leaveRequest" | "leaveCancel"> = {
  async leaveBalances({ actor }) {
    const [cards, types] = await Promise.all([balanceCardsFor(actor), listLeaveTypes(actor)]);
    const policyOf = new Map(types.map((t) => [t.id, t.policy]));
    return {
      year: Number(todayIn(actor.timezone).slice(0, 4)),
      items: cards.map((c) => {
        const p = policyOf.get(c.leaveTypeId) ?? null;
        return {
          leaveTypeId: c.leaveTypeId,
          code: c.code,
          name: c.name,
          color: c.color,
          paid: c.paid,
          unlimited: c.unlimited,
          availableDays: unitsToDays(c.balance.available),
          pendingDays: unitsToDays(c.balance.pending),
          usedDays: unitsToDays(c.balance.used),
          entitlementDays: c.unlimited || c.accrualMethod === "none" ? 0 : unitsToDays(c.annualUnits),
          halfDayAllowed: p?.halfDayAllowed ?? true,
          minNoticeDays: p?.minNoticeDays ?? 0,
          documentNeededAboveDays: p?.requiresAttachment ? (p.attachmentAfterUnits === null ? 0 : unitsToDays(p.attachmentAfterUnits)) : null,
        };
      }),
    };
  },

  async leaveRequests({ actor }) {
    const today = todayIn(actor.timezone);
    const rows = await listMyRequests(actor);
    return { items: rows.map((r) => leaveRequestViewOf(r as RequestRow, today)) };
  },

  async leavePreview({ actor, body }) {
    const p = await previewLeave(actor, normalized(body));
    return {
      ok: p.ok,
      days: unitsToDays(p.units),
      workingDays: p.days.map((d) => ({ date: d.date, portion: d.portion })),
      excluded: p.excluded.map((e) => ({ date: e.date, reason: e.reason === "weekend" ? "Weekend" : "Public holiday", name: e.name ?? null })),
      checks: p.checks.map((c) => ({ level: c.level, message: c.message, ...(c.field ? { field: c.field } : {}) })),
      balanceBeforeDays: p.balanceBefore === null ? null : unitsToDays(p.balanceBefore),
      balanceAfterDays: p.balanceAfter === null ? null : unitsToDays(p.balanceAfter),
      unlimited: p.unlimited,
      documentNeeded: p.attachmentRequired,
      portalHref: PORTAL_LEAVE,
    };
  },

  async leaveRequest({ actor, body }) {
    // Requests that need a supporting document are refused by the service with a clear message:
    // uploads happen in the portal only (`documentNeeded` in the preview says so up front).
    const req = await createLeaveRequest(actor, normalized(body), null);
    return { request: await myRequest(actor, req.id), message: "Leave requested. Your approver has been told." };
  },

  async leaveCancel({ actor, params, body }) {
    await cancelLeaveRequest(actor, params.id!, body.reason ?? null);
    return { request: await myRequest(actor, params.id!), message: "Request cancelled." };
  },
};
