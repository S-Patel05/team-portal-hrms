"use server";

/**
 * Module "payroll" server actions — thin `defineAction` wrappers; every rule and every
 * authorization check lives in the service. Owner: PAYROLL.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import * as svc from "./service";

const id = z.string().uuid();
const amount = z.string().max(32);
const lines = z.array(z.object({ lineTypeId: id, amount, note: z.string().max(300).nullish() })).max(60);
const formData = z.instanceof(FormData);

function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
}

function refreshRun(runId?: string) {
  revalidatePath("/payroll");
  if (runId) revalidatePath(`/payroll/runs/${runId}`);
}

// ------------------------------------------------------------------ runs

export const createRunAction = defineAction({
  name: "payroll.run.create",
  permission: "payroll.prepare",
  input: z.object({ period: z.string().regex(/^\d{4}-\d{2}/), payDate: z.string().nullish(), notes: z.string().max(1000).nullish() }),
  handler: async ({ actor, input }) => {
    const r = await svc.createRun(actor, input);
    refreshRun();
    return r;
  },
});

export const regenerateRunAction = defineAction({
  name: "payroll.run.regenerate",
  permission: "payroll.prepare",
  input: z.object({ runId: id }),
  handler: async ({ actor, input }) => {
    const r = await svc.regenerateRun(actor, input.runId);
    refreshRun(input.runId);
    return r;
  },
});

export const updateRunItemAction = defineAction({
  name: "payroll.item.update",
  permission: "payroll.prepare",
  input: z.object({ runId: id, itemId: id, lopDays: z.string().max(8), note: z.string().max(500).nullish(), lines }),
  handler: async ({ actor, input }) => {
    const r = await svc.updateRunItem(actor, input);
    refreshRun(input.runId);
    return { net: r.net };
  },
});

export const removeRunItemAction = defineAction({
  name: "payroll.item.remove",
  permission: "payroll.prepare",
  input: z.object({ runId: id, itemId: id, reason: z.string().max(500) }),
  handler: async ({ actor, input }) => {
    await svc.removeRunItem(actor, input.itemId, input.reason);
    refreshRun(input.runId);
  },
});

export const addRunItemAction = defineAction({
  name: "payroll.item.add",
  permission: "payroll.prepare",
  input: z.object({ runId: id, employeeId: id }),
  handler: async ({ actor, input }) => {
    const r = await svc.addRunItem(actor, input.runId, input.employeeId);
    refreshRun(input.runId);
    return r;
  },
});

export const deleteDraftRunAction = defineAction({
  name: "payroll.run.delete",
  permission: "payroll.prepare",
  input: z.object({ runId: id }),
  handler: async ({ actor, input }) => {
    await svc.deleteDraftRun(actor, input.runId);
    refreshRun();
  },
});

export const submitRunAction = defineAction({
  name: "payroll.run.submit",
  permission: "payroll.prepare",
  input: z.object({ runId: id }),
  handler: async ({ actor, input }) => {
    const r = await svc.submitRun(actor, input.runId);
    refreshRun(input.runId);
    return r;
  },
});

export const withdrawRunAction = defineAction({
  name: "payroll.run.withdraw",
  permission: "payroll.prepare",
  input: z.object({ runId: id }),
  handler: async ({ actor, input }) => {
    await svc.withdrawRun(actor, input.runId);
    refreshRun(input.runId);
  },
});

export const decideRunAction = defineAction({
  name: "payroll.run.decide",
  permission: "payroll.approve",
  input: z.object({ runId: id, decision: z.enum(["approved", "rejected"]), comment: z.string().max(1000).nullish() }),
  handler: async ({ actor, input }) => {
    const r = await svc.decideRun(actor, input);
    refreshRun(input.runId);
    revalidatePath("/approvals");
    return { status: r.status };
  },
});

// ------------------------------------------------------------------ evidence

export const recordRemittanceAction = defineAction({
  name: "payroll.remittance.record",
  permission: "payroll.disburse",
  input: formData,
  handler: async ({ actor, input: fd }) => {
    const runId = str(fd, "runId");
    const r = await svc.recordRemittance(
      actor,
      {
        runId,
        sentOn: str(fd, "sentOn"),
        usdSent: str(fd, "usdSent"),
        usdFees: str(fd, "usdFees"),
        receivedOn: str(fd, "receivedOn"),
        pkrReceived: str(fd, "pkrReceived"),
        pkrFees: str(fd, "pkrFees"),
        bankReference: str(fd, "bankReference"),
        purposeCode: str(fd, "purposeCode"),
        prcNumber: str(fd, "prcNumber"),
        bankQuotedRate: str(fd, "bankQuotedRate"),
        referenceRate: str(fd, "referenceRate"),
        senderLabel: str(fd, "senderLabel"),
        recipientLabel: str(fd, "recipientLabel"),
        notes: str(fd, "notes"),
      },
      await fileFromFormData(fd, "proof"),
    );
    refreshRun(runId);
    return r;
  },
});

export const voidRemittanceAction = defineAction({
  name: "payroll.remittance.void",
  permission: "payroll.disburse",
  input: z.object({ runId: id, remittanceId: id, reason: z.string().max(500) }),
  handler: async ({ actor, input }) => {
    await svc.voidRemittance(actor, input);
    refreshRun(input.runId);
  },
});

export const recordDisbursementAction = defineAction({
  name: "payroll.disbursement.record",
  permission: "payroll.disburse",
  input: formData,
  handler: async ({ actor, input: fd }) => {
    const runId = str(fd, "runId");
    const rail = str(fd, "rail") as svc.Rail;
    const r = await svc.recordDisbursement(
      actor,
      {
        itemId: str(fd, "itemId"),
        pkrAmount: str(fd, "pkrAmount"),
        fees: str(fd, "fees"),
        transferredOn: str(fd, "transferredOn"),
        rail: ["bank_transfer", "instant", "wire", "money_transfer", "cash", "cheque", "other"].includes(rail) ? rail : "bank_transfer",
        reference: str(fd, "reference"),
        varianceNote: str(fd, "varianceNote"),
        duplicateProofReason: str(fd, "duplicateProofReason"),
      },
      await fileFromFormData(fd, "proof"),
    );
    refreshRun(runId);
    return r;
  },
});

export const voidDisbursementAction = defineAction({
  name: "payroll.disbursement.void",
  permission: "payroll.disburse",
  input: z.object({ runId: id, disbursementId: id, reason: z.string().max(500) }),
  handler: async ({ actor, input }) => {
    await svc.voidDisbursement(actor, input);
    refreshRun(input.runId);
  },
});

export const reconcileRunAction = defineAction({
  name: "payroll.run.reconcile",
  permission: "payroll.disburse",
  input: z.object({ runId: id, statedClosing: z.string().max(32), notes: z.string().max(1000).nullish() }),
  handler: async ({ actor, input }) => {
    await svc.reconcileRun(actor, input);
    refreshRun(input.runId);
  },
});

export const publishRunAction = defineAction({
  name: "payroll.run.publish",
  permission: "payroll.publish",
  input: z.object({ runId: id }),
  handler: async ({ actor, input }) => {
    const r = await svc.publishRun(actor, input.runId);
    refreshRun(input.runId);
    return r;
  },
});

export const closeRunAction = defineAction({
  name: "payroll.run.close",
  permission: "payroll.publish",
  input: z.object({ runId: id }),
  handler: async ({ actor, input }) => {
    await svc.closeRun(actor, input.runId);
    refreshRun(input.runId);
  },
});

export const retrySlipRenderAction = defineAction({
  name: "payroll.slip.render_retry",
  permission: "payroll.publish",
  input: z.object({ runId: id, slipId: id }),
  handler: async ({ actor, input }) => {
    await svc.retrySlipRender(actor, input.slipId);
    refreshRun(input.runId);
  },
});

export const issueSlipCorrectionAction = defineAction({
  name: "payroll.slip.correct",
  permission: "payroll.publish",
  input: z.object({ runId: id, slipId: id, reason: z.string().max(1000), lines }),
  handler: async ({ actor, input }) => {
    const r = await svc.issueSlipCorrection(actor, input);
    refreshRun(input.runId);
    return r;
  },
});

export const resolveDiscrepancyAction = defineAction({
  name: "payroll.discrepancy.resolve",
  permission: ["payroll.disburse", "payroll.approve"],
  input: z.object({ runId: id, ackId: id, resolution: z.string().max(1000) }),
  handler: async ({ actor, input }) => {
    await svc.resolveDiscrepancy(actor, input);
    refreshRun(input.runId);
  },
});

/** Mint a 60-second download link on click (never during render). */
export const getSlipUrlAction = defineAction({
  name: "payroll.slip.url",
  input: z.object({ slipId: id }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.getSlipDownloadUrl(actor, input.slipId),
});

export const getEvidenceUrlAction = defineAction({
  name: "payroll.evidence.url",
  input: z.object({ kind: z.enum(["remittance", "disbursement"]), id }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.getEvidenceDownloadUrl(actor, input),
});

export const verifySlipAction = defineAction({
  name: "payroll.slip.verify",
  input: z.object({ payslipNo: z.string().max(40), code: z.string().max(20) }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.verifySlip(actor, input),
});

// ------------------------------------------------------------------ employee

export const acknowledgeDisbursementAction = defineAction({
  name: "payroll.ack.create",
  permission: "salary.self",
  input: z.object({ disbursementId: id, kind: z.enum(["received", "discrepancy"]), statedPkr: z.string().max(32).nullish(), message: z.string().max(1000).nullish() }),
  handler: async ({ actor, input }) => {
    const r = await svc.acknowledgeDisbursement(actor, input);
    revalidatePath("/my/salary");
    return r;
  },
});

// ------------------------------------------------------------------ compensation + settings

export const createCompensationAction = defineAction({
  name: "compensation.create",
  permission: "compensation.manage",
  input: z.object({
    employeeId: id,
    effectiveFrom: z.string(),
    reason: z.enum(["initial", "raise", "promotion", "adjustment", "correction"]),
    note: z.string().max(500).nullish(),
    lines: z.array(z.object({ lineTypeId: id, amount })).max(60),
  }),
  handler: async ({ actor, input }) => {
    const r = await svc.createCompensationRecord(actor, input);
    revalidatePath("/payroll/compensation");
    revalidatePath(`/payroll/compensation/${input.employeeId}`);
    return r;
  },
});

const showFlags = z.object({ zeroLines: z.boolean(), attendance: z.boolean(), ytd: z.boolean(), pkrReference: z.boolean(), bankDetails: z.boolean(), signature: z.boolean() });

export const updatePayrollSettingsAction = defineAction({
  name: "payroll.settings.update",
  permission: ["settings.manage", "compensation.manage"],
  input: z.object({
    slipTitle: z.string().max(60),
    footerNote: z.string().max(800),
    signatoryName: z.string().max(80),
    signatoryTitle: z.string().max(120),
    show: showFlags,
    lopBasis: z.enum(["working_days", "calendar_30"]),
    rateDeviationBps: z.coerce.number().int().min(0).max(5000),
    openingFloat: z.string().max(32),
  }),
  handler: async ({ actor, input }) => {
    await svc.updatePayrollSettings(actor, input);
    revalidatePath("/payroll/settings");
  },
});

export const updateLineTypeAction = defineAction({
  name: "payroll.line_type.update",
  permission: ["settings.manage", "compensation.manage"],
  input: z.object({ id, label: z.string().max(80), sortOrder: z.coerce.number().int().min(0).max(10_000), taxable: z.boolean(), lopBase: z.boolean(), archived: z.boolean(), description: z.string().max(300).nullish() }),
  handler: async ({ actor, input }) => {
    await svc.updateLineType(actor, input);
    revalidatePath("/payroll/settings");
  },
});

export const createLineTypeAction = defineAction({
  name: "payroll.line_type.create",
  permission: ["settings.manage", "compensation.manage"],
  input: z.object({ label: z.string().max(80), kind: z.enum(["earning", "deduction"]), taxable: z.boolean(), recurring: z.boolean() }),
  handler: async ({ actor, input }) => {
    const r = await svc.createLineType(actor, input);
    revalidatePath("/payroll/settings");
    return r;
  },
});

export const uploadSlipAssetAction = defineAction({
  name: "payroll.slip_asset.upload",
  permission: ["settings.manage", "compensation.manage"],
  input: formData,
  handler: async ({ actor, input: fd }) => {
    const kind = str(fd, "kind") === "stamp" ? "stamp" : "signature";
    const r = await svc.uploadSlipAsset(actor, kind, await fileFromFormData(fd, "file"));
    revalidatePath("/payroll/settings");
    return r;
  },
});

export const removeSlipAssetAction = defineAction({
  name: "payroll.slip_asset.remove",
  permission: ["settings.manage", "compensation.manage"],
  input: z.object({ kind: z.enum(["signature", "stamp"]) }),
  handler: async ({ actor, input }) => {
    await svc.removeSlipAsset(actor, input.kind);
    revalidatePath("/payroll/settings");
  },
});
