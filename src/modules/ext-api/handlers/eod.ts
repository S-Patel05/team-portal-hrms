import "server-only";
import { getMyDay, saveReport, type PrefillLine } from "@/modules/eod/service";
import { EOD_KIND_LABELS } from "@/modules/eod/validation";
import type { ExtHandlers } from "../types";

const FROM: Record<PrefillLine["source"], string> = {
  completed: "Completed today",
  in_progress: "In progress",
  blocked: "Blocked",
  due: "Due soon",
  plan: "From your last plan",
  priority: "High priority",
};

/** The end-of-day report, prefilled exactly like the portal's form (EXT-08). */
export const eodHandlers: Pick<ExtHandlers, "eodGet" | "eodSave"> = {
  async eodGet({ actor }) {
    const day = await getMyDay(actor);
    const report = day.report;
    return {
      workDate: day.workDate,
      editable: day.editable,
      isWorkingDay: day.isWorkingDay,
      status: !report ? "not_started" : report.reviewedAt ? "reviewed" : report.status,
      submittedAt: report?.submittedAt ? report.submittedAt.toISOString() : null,
      late: report?.late ?? false,
      lines: (report?.lines ?? []).map((l) => ({ kind: l.kind, text: l.text, actionItemId: l.actionItemId })),
      minutesWorked: report?.minutesWorked ?? null,
      notes: report?.notes ?? null,
      prefill: day.prefill
        ? {
            lines: day.prefill.lines.map((l) => ({ kind: l.kind, text: l.text, actionItemId: l.actionItemId ?? null, from: FROM[l.source] })),
            minutesWorked: day.prefill.minutesWorked,
          }
        : null,
      attendanceMinutes: day.attendanceMinutes,
      kindLabels: EOD_KIND_LABELS,
      href: "/eod",
    };
  },

  async eodSave({ actor, body }) {
    const r = await saveReport(actor, {
      workDate: body.workDate,
      lines: body.lines.map((l) => ({ kind: l.kind, text: l.text, actionItemId: l.actionItemId ?? null })),
      minutesWorked: body.minutesWorked,
      notes: body.notes ?? null,
      submit: body.submit,
    });
    const status = r.status === "submitted" ? "submitted" : "draft";
    return { id: r.id, status, message: status === "submitted" ? "Report sent. Your lead can read it now." : "Draft saved. Send it when you’re ready." };
  },
};
