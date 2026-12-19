"use server";

/**
 * Module "leave" server actions (defineAction: auth + zod + coarse permission + read-only
 * guard). Fine-grained checks live in the service. Owner: LEAVE.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { createFileUrl, fileFromFormData } from "@/platform/storage";
import { DomainError, NotFoundError } from "@/platform/errors";
import * as leave from "./service";
import { ACCRUAL_METHODS } from "./schema";
import { pickerMonth } from "./picker";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const portion = z.enum(["full", "first_half", "second_half"]);

const requestInput = z.object({
  leaveTypeId: z.string().uuid("Choose a leave type"),
  startDate: isoDate,
  endDate: isoDate,
  startPortion: portion.default("full"),
  endPortion: portion.default("full"),
  reason: z.string().max(1000).optional().nullable(),
});

function revalidateLeave() {
  revalidatePath("/leave", "layout");
  revalidatePath("/settings/leave", "layout");
  revalidatePath("/dashboard");
  revalidatePath("/approvals");
}

export const previewLeaveAction = defineAction({
  name: "leave.request.preview",
  input: requestInput,
  permission: "leave.self",
  allowReadOnly: true,
  handler: ({ actor, input }) => leave.previewLeave(actor, input),
});

export const requestLeaveAction = defineAction({
  name: "leave.request.create",
  input: z.custom<FormData>((v) => v instanceof FormData, "Invalid form"),
  permission: "leave.self",
  async handler({ actor, input }) {
    const parsed = requestInput.parse({
      leaveTypeId: input.get("leaveTypeId"),
      startDate: input.get("startDate"),
      endDate: input.get("endDate"),
      startPortion: input.get("startPortion") || "full",
      endPortion: input.get("endPortion") || "full",
      reason: (input.get("reason") as string | null) || null,
    });
    const attachment = await fileFromFormData(input, "attachment");
    const req = await leave.createLeaveRequest(actor, parsed, attachment);
    revalidateLeave();
    return { id: req.id };
  },
});

/** Read-only: one month for the request sheet's calendar (holidays, teammates away, your own days). */
export const leavePickerMonthAction = defineAction({
  name: "leave.picker.month",
  input: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/, "Choose a month") }),
  permission: "leave.self",
  allowReadOnly: true,
  handler: ({ actor, input }) => pickerMonth(actor, input.month),
});

export const cancelLeaveAction = defineAction({
  name: "leave.request.cancel",
  input: z.object({ requestId: z.string().uuid(), reason: z.string().max(500).optional().nullable() }),
  permission: ["leave.self", "leave.manage"],
  async handler({ actor, input }) {
    const res = await leave.cancelLeaveRequest(actor, input.requestId, input.reason);
    revalidateLeave();
    return res;
  },
});

export const decideLeaveAction = defineAction({
  name: "leave.request.decide",
  input: z.object({ requestId: z.string().uuid(), decision: z.enum(["approved", "rejected"]), comment: z.string().max(1000).optional().nullable() }),
  permission: "leave.approve",
  async handler({ actor, input }) {
    const res = await leave.decideLeaveRequest(actor, input.requestId, input.decision, input.comment);
    revalidateLeave();
    return res;
  },
});

export const leaveAttachmentUrlAction = defineAction({
  name: "leave.attachment.url",
  input: z.object({ requestId: z.string().uuid() }),
  permission: ["leave.self", "leave.approve", "leave.manage"],
  allowReadOnly: true,
  async handler({ actor, input }) {
    const detail = await leave.getLeaveRequest(actor, input.requestId);
    if (!detail.request.attachmentFileId) throw new NotFoundError("This request has no attachment.");
    return { url: await createFileUrl(actor, detail.request.attachmentFileId) };
  },
});

export const adjustBalanceAction = defineAction({
  name: "leave.balance.adjust",
  input: z.object({
    employeeId: z.string().uuid(),
    leaveTypeId: z.string().uuid("Choose a leave type"),
    days: z.coerce.number().refine((d) => Number.isInteger(d * 2) && d !== 0, "Use whole or half days, not zero"),
    reason: z.string().min(5, "Explain the adjustment").max(500),
  }),
  permission: "leave.manage",
  async handler({ actor, input }) {
    const res = await leave.adjustBalance(actor, { employeeId: input.employeeId, leaveTypeId: input.leaveTypeId, units: Math.round(input.days * 2), reason: input.reason });
    revalidateLeave();
    return res;
  },
});

const policyInput = z.object({
  accrualMethod: z.enum(ACCRUAL_METHODS),
  annualDays: z.coerce.number().min(0).max(365),
  unlimited: z.boolean(),
  carryOverCapDays: z.coerce.number().min(0).max(365),
  carryOverExpiryMonths: z.coerce.number().int().min(1).max(11).nullable(),
  halfDayAllowed: z.boolean(),
  minNoticeDays: z.coerce.number().int().min(0).max(365),
  maxBackdateDays: z.coerce.number().int().min(0).max(90),
  maxConsecutiveDays: z.coerce.number().min(0.5).max(365).nullable(),
  requiresAttachment: z.boolean(),
  attachmentAfterDays: z.coerce.number().min(0).max(365).nullable(),
  prorateJoiners: z.boolean(),
  note: z.string().max(500).optional().nullable(),
});

function toUnits(days: number, field: string) {
  const u = Math.round(days * 2);
  if (Math.abs(u / 2 - days) > 1e-9) throw new DomainError("Use whole or half days.", { [field]: ["Whole or half days"] });
  return u;
}

function policyFromInput(p: z.output<typeof policyInput>): leave.PolicyInput {
  return {
    accrualMethod: p.unlimited ? "none" : p.accrualMethod,
    annualUnits: p.unlimited ? 0 : toUnits(p.annualDays, "annualDays"),
    unlimited: p.unlimited,
    carryOverCapUnits: toUnits(p.carryOverCapDays, "carryOverCapDays"),
    carryOverExpiryMonths: p.carryOverCapDays > 0 ? p.carryOverExpiryMonths : null,
    halfDayAllowed: p.halfDayAllowed,
    minNoticeDays: p.minNoticeDays,
    maxBackdateDays: p.maxBackdateDays,
    maxConsecutiveUnits: p.maxConsecutiveDays === null ? null : toUnits(p.maxConsecutiveDays, "maxConsecutiveDays"),
    requiresAttachment: p.requiresAttachment,
    attachmentAfterUnits: p.requiresAttachment && p.attachmentAfterDays !== null ? toUnits(p.attachmentAfterDays, "attachmentAfterDays") : null,
    prorateJoiners: p.prorateJoiners,
    note: p.note,
  };
}

const typeColor = z.enum(["info", "success", "warning", "signal", "neutral"]);

export const createLeaveTypeAction = defineAction({
  name: "leave.type.create",
  input: z.object({
    code: z.string().min(2).max(30),
    name: z.string().min(2, "Give it a name").max(80),
    description: z.string().max(500).optional().nullable(),
    paid: z.boolean(),
    color: typeColor,
    effectiveFrom: isoDate,
    policy: policyInput,
  }),
  permission: "leave.manage",
  async handler({ actor, input }) {
    const res = await leave.createLeaveType(actor, { ...input, policy: policyFromInput(input.policy) });
    revalidateLeave();
    return { id: res.type.id };
  },
});

export const updateLeaveTypeAction = defineAction({
  name: "leave.type.update",
  input: z.object({
    id: z.string().uuid(),
    name: z.string().min(2, "Give it a name").max(80),
    description: z.string().max(500).optional().nullable(),
    paid: z.boolean(),
    color: typeColor,
    active: z.boolean(),
  }),
  permission: "leave.manage",
  async handler({ actor, input }) {
    const { id, ...rest } = input;
    await leave.updateLeaveType(actor, id, rest);
    revalidateLeave();
    return { id };
  },
});

export const updatePolicyAction = defineAction({
  name: "leave.policy.update",
  input: z.object({ leaveTypeId: z.string().uuid(), effectiveFrom: isoDate, policy: policyInput }),
  permission: "leave.manage",
  async handler({ actor, input }) {
    const row = await leave.updatePolicy(actor, input.leaveTypeId, { ...policyFromInput(input.policy), effectiveFrom: input.effectiveFrom });
    revalidateLeave();
    return { id: row.id, version: row.version };
  },
});

export const updateLeaveSettingsAction = defineAction({
  name: "leave.settings.update",
  input: z.object({
    approvalRouting: z.enum(["lead_then_manager", "manager_only", "lead_only"]),
    escalateAfterDays: z.coerce.number().int().min(0).max(30),
    showTypeToTeam: z.boolean(),
  }),
  permission: "leave.manage",
  async handler({ actor, input }) {
    await leave.updateSettings(actor, input);
    revalidateLeave();
    return { ok: true };
  },
});

export const runAccrualsAction = defineAction({
  name: "leave.accrual.run",
  input: z.object({}),
  permission: "leave.manage",
  async handler({ actor }) {
    const res = await leave.runAccrualsNow(actor);
    revalidateLeave();
    return res;
  },
});

export const applyCalendarAdjustmentAction = defineAction({
  name: "leave.request.recount",
  input: z.object({ requestId: z.string().uuid() }),
  permission: "leave.manage",
  async handler({ actor, input }) {
    const res = await leave.applyCalendarAdjustment(actor, input.requestId);
    revalidateLeave();
    return res;
  },
});
