"use server";

/**
 * Module "attendance" server actions. Built with `defineAction` (auth + zod + permission +
 * read-only guard); fine-grained authorization lives in the service. Owner: ATTENDANCE.
 * Return values are small, serializable summaries (never full DB rows with internals).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";
import type { AttendanceSession } from "./schema";

const source = z.enum(["dashboard", "header", "palette", "attendance_page"]).default("attendance_page");
const mode = z.enum(["office", "remote"]);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");

function summary(s: AttendanceSession) {
  return {
    id: s.id,
    workDate: s.workDate,
    clockInAt: s.clockInAt.toISOString(),
    clockOutAt: s.clockOutAt?.toISOString() ?? null,
    status: s.status,
    workMode: s.workMode,
    workedMinutes: s.workedMinutes,
    breakMinutes: s.breakMinutes,
    lateMinutes: s.flags.lateMinutes ?? null,
    earlyMinutes: s.flags.earlyMinutes ?? null,
  };
}

function refresh() {
  revalidatePath("/attendance");
  revalidatePath("/timesheets");
  revalidatePath("/dashboard");
}

export const clockInAction = defineAction({
  name: "attendance.clock_in",
  input: z.object({ mode: mode.nullish(), source }),
  permission: "attendance.self",
  handler: async ({ actor, input }) => {
    const r = await svc.clockIn(actor, { mode: input.mode ?? null, source: input.source });
    refresh();
    return { session: summary(r.session), alreadyOpen: Boolean(r.alreadyOpen), closedIncomplete: r.closedIncomplete ? summary(r.closedIncomplete) : null };
  },
});

export const clockOutAction = defineAction({
  name: "attendance.clock_out",
  input: z.object({ source }),
  permission: "attendance.self",
  handler: async ({ actor, input }) => {
    const r = await svc.clockOut(actor, { source: input.source });
    refresh();
    return { session: summary(r.session), alreadyClosed: Boolean(r.alreadyClosed), incomplete: Boolean(r.closedIncomplete) };
  },
});

export const startBreakAction = defineAction({
  name: "attendance.break_start",
  input: z.object({ kind: z.enum(["break", "lunch", "prayer"]).default("break"), source }),
  permission: "attendance.self",
  handler: async ({ actor, input }) => {
    const r = await svc.startBreak(actor, { kind: input.kind, source: input.source });
    refresh();
    return { kind: r.break.kind, startedAt: r.break.startedAt.toISOString(), alreadyOnBreak: r.alreadyOnBreak };
  },
});

export const endBreakAction = defineAction({
  name: "attendance.break_end",
  input: z.object({ source }),
  permission: "attendance.self",
  handler: async ({ actor, input }) => {
    const r = await svc.endBreak(actor, { source: input.source });
    refresh();
    return { minutes: r.minutes };
  },
});

export const setWorkModeAction = defineAction({
  name: "attendance.mode",
  input: z.object({ mode, source }),
  permission: "attendance.self",
  handler: async ({ actor, input }) => {
    const s = await svc.setWorkMode(actor, { mode: input.mode, source: input.source });
    refresh();
    return { mode: s.workMode };
  },
});

export const requestCorrectionAction = defineAction({
  name: "attendance.correction.request",
  input: z.object({
    sessionId: z.string().uuid().nullish(),
    date: isoDate,
    clockIn: hhmm,
    clockOut: hhmm,
    breakMinutes: z.coerce.number().int().min(0).max(600),
    workMode: mode,
    reason: z.string().trim().min(5, "Add a short reason").max(500),
  }),
  permission: "attendance.self",
  handler: async ({ actor, input }) => {
    const c = await svc.requestCorrection(actor, input);
    refresh();
    return { id: c.id, workDate: c.workDate };
  },
});

export const cancelCorrectionAction = defineAction({
  name: "attendance.correction.cancel",
  input: z.object({ id: z.string().uuid() }),
  permission: "attendance.self",
  handler: async ({ actor, input }) => {
    await svc.cancelCorrection(actor, input.id);
    refresh();
    revalidatePath(`/attendance/corrections/${input.id}`);
    return { id: input.id };
  },
});

export const decideCorrectionAction = defineAction({
  name: "attendance.correction.decide",
  input: z.object({ id: z.string().uuid(), decision: z.enum(["approved", "rejected"]), comment: z.string().trim().max(500).nullish() }),
  handler: async ({ actor, input }) => {
    const r = await svc.decideCorrection(actor, { correctionId: input.id, decision: input.decision, comment: input.comment ?? null });
    refresh();
    revalidatePath(`/attendance/corrections/${input.id}`);
    revalidatePath("/approvals");
    return { status: r.status };
  },
});

// ------------------------------------------------------------------ shift templates (ATT-03)

const templateInput = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters").max(60),
  description: z.string().trim().max(200).nullish(),
  timezone: z.string().min(3),
  startLocal: hhmm,
  endLocal: hhmm,
  workDays: z.array(z.number().int().min(1).max(7)).min(1, "Pick at least one day"),
  breakMinutes: z.coerce.number().int().min(0).max(240),
  graceLateMinutes: z.coerce.number().int().min(0).max(240),
  graceEarlyMinutes: z.coerce.number().int().min(0).max(240),
});

export const createShiftAction = defineAction({
  name: "attendance.shift.create",
  input: templateInput,
  permission: ["settings.manage", "people.manage"],
  handler: async ({ actor, input }) => {
    const t = await svc.createShiftTemplate(actor, input);
    revalidatePath("/attendance/shifts");
    return { id: t.id };
  },
});

export const updateShiftAction = defineAction({
  name: "attendance.shift.update",
  input: templateInput.extend({ id: z.string().uuid() }),
  permission: ["settings.manage", "people.manage"],
  handler: async ({ actor, input }) => {
    const { id, ...rest } = input;
    await svc.updateShiftTemplate(actor, id, rest);
    revalidatePath("/attendance/shifts");
    return { id };
  },
});

export const setDefaultShiftAction = defineAction({
  name: "attendance.shift.set_default",
  input: z.object({ id: z.string().uuid() }),
  permission: ["settings.manage", "people.manage"],
  handler: async ({ actor, input }) => {
    await svc.setDefaultShiftTemplate(actor, input.id);
    revalidatePath("/attendance/shifts");
    return { id: input.id };
  },
});

export const archiveShiftAction = defineAction({
  name: "attendance.shift.archive",
  input: z.object({ id: z.string().uuid() }),
  permission: ["settings.manage", "people.manage"],
  handler: async ({ actor, input }) => {
    await svc.archiveShiftTemplate(actor, input.id);
    revalidatePath("/attendance/shifts");
    return { id: input.id };
  },
});

export const assignShiftAction = defineAction({
  name: "attendance.shift.assign",
  input: z.object({ employeeIds: z.array(z.string().uuid()).min(1, "Pick at least one person"), shiftTemplateId: z.string().uuid(), effectiveFrom: isoDate, note: z.string().trim().max(200).nullish() }),
  permission: ["settings.manage", "people.manage"],
  handler: async ({ actor, input }) => {
    const r = await svc.assignShift(actor, input);
    revalidatePath("/attendance/shifts");
    return r;
  },
});

// ------------------------------------------------------------------ palette shortcuts (no-arg)

export async function paletteClockIn(modeValue: "office" | "remote" | null) {
  return clockInAction({ mode: modeValue, source: "palette" });
}
export async function paletteClockOut() {
  return clockOutAction({ source: "palette" });
}
export async function paletteStartBreak(kind: "break" | "lunch" | "prayer") {
  return startBreakAction({ kind, source: "palette" });
}
export async function paletteEndBreak() {
  return endBreakAction({ source: "palette" });
}
