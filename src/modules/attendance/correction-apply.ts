import "server-only";

/**
 * Applies attendance-correction decisions inside the approvals kernel's transaction
 * (ATT-05). Approval creates a NEW session (source `correction`, `supersedes_id` →
 * original) and marks the original `superseded`; the original's facts are never edited.
 * Kept separate from service.ts so the approval registry does not import the service
 * (which imports the approvals kernel). Owner: ATTENDANCE.
 */
import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/platform/db/client";
import type { Actor } from "@/platform/authz/actor";
import type { ApprovalDecision, ApprovalRequestRow } from "@/platform/approvals/types";
import { audit } from "@/platform/audit";
import { ConflictError, NotFoundError } from "@/platform/errors";
import { attendanceCorrections, attendanceEvents, attendanceSessions } from "./schema";
import { findOverlappingSession, flagsForClosed, lockEmployee, publishAttendance, refreshDayFlags, templateById, toRule } from "./internal";
import { workedMinutes } from "./rules";

export const CORRECTION_APPROVAL_TYPE = "attendance.correction";

export async function applyCorrectionDecision(
  tx: DbOrTx,
  ctx: { request: ApprovalRequestRow; decision: ApprovalDecision; actor: Actor; comment: string | null },
) {
  const [c] = await tx.select().from(attendanceCorrections).where(eq(attendanceCorrections.id, ctx.request.subjectId)).for("update");
  if (!c) throw new NotFoundError("Correction request not found.");
  if (c.status !== "pending") throw new ConflictError("This correction has already been decided.");
  const now = new Date();

  if (ctx.decision === "rejected") {
    await tx
      .update(attendanceCorrections)
      .set({ status: "rejected", decidedBy: ctx.actor.employeeId, decidedAt: now, decisionComment: ctx.comment })
      .where(eq(attendanceCorrections.id, c.id));
    await audit(ctx.actor, "attendance.correction.reject", { type: "attendance_correction", id: c.id }, { employeeId: c.employeeId, workDate: c.workDate }, { tx });
    await publishAttendance(tx, c.employeeId, c.sessionId);
    return;
  }

  await lockEmployee(tx, c.employeeId);
  let original = null;
  if (c.sessionId) {
    const [s] = await tx.select().from(attendanceSessions).where(eq(attendanceSessions.id, c.sessionId)).for("update");
    if (!s) throw new NotFoundError("The session being corrected no longer exists.");
    if (s.status === "superseded") throw new ConflictError("That session was already corrected by another request.");
    if (s.status === "open") throw new ConflictError("That session is still open; it must be closed before it can be corrected.");
    original = s;
  }
  // Re-check under the lock: another correction approved (or a session recorded) since
  // this request was made may already cover these hours. Never count them twice.
  if (await findOverlappingSession(tx, c.employeeId, c.requestedClockInAt, c.requestedClockOutAt, original?.id ?? null)) {
    throw new ConflictError("These times now overlap another recorded session. Reject this request and ask for a new one with the right times.");
  }

  const template = await templateById(tx, original?.shiftTemplateId ?? c.shiftTemplateId);
  const rule = template ? toRule(template) : null;
  const worked = workedMinutes(c.requestedClockInAt, c.requestedClockOutAt, c.requestedBreakMinutes);
  const flags = flagsForClosed(rule, { workDate: c.workDate, clockInAt: c.requestedClockInAt, flags: {} }, c.requestedClockOutAt);

  const [corrected] = await tx
    .insert(attendanceSessions)
    .values({
      employeeId: c.employeeId,
      workDate: c.workDate,
      shiftTemplateId: c.shiftTemplateId ?? original?.shiftTemplateId ?? null,
      timezone: c.timezone,
      shiftStartAt: c.shiftStartAt ?? original?.shiftStartAt ?? null,
      shiftEndAt: c.shiftEndAt ?? original?.shiftEndAt ?? null,
      clockInAt: c.requestedClockInAt,
      clockOutAt: c.requestedClockOutAt,
      workMode: c.requestedWorkMode,
      status: "closed",
      breakMinutes: c.requestedBreakMinutes,
      workedMinutes: worked,
      flags,
      source: "correction",
      supersedesId: original?.id ?? null,
      correctionId: c.id,
    })
    .returning();

  if (original) {
    await tx.update(attendanceSessions).set({ status: "superseded", supersededById: corrected.id }).where(eq(attendanceSessions.id, original.id));
  }
  // Split days: late/early are judged on the first/last on-shift session of the date.
  await refreshDayFlags(tx, c.employeeId, c.workDate);
  if (original && original.workDate !== c.workDate) await refreshDayFlags(tx, c.employeeId, original.workDate);
  await tx.insert(attendanceEvents).values({
    employeeId: c.employeeId,
    sessionId: corrected.id,
    kind: "correction_applied",
    at: now,
    workMode: c.requestedWorkMode,
    source: "correction",
    actorEmployeeId: ctx.actor.employeeId,
    meta: {
      correctionId: c.id,
      supersedesId: original?.id ?? null,
      clockInAt: c.requestedClockInAt.toISOString(),
      clockOutAt: c.requestedClockOutAt.toISOString(),
      breakMinutes: c.requestedBreakMinutes,
    },
  });
  await tx
    .update(attendanceCorrections)
    .set({ status: "approved", decidedBy: ctx.actor.employeeId, decidedAt: now, decisionComment: ctx.comment, resultingSessionId: corrected.id })
    .where(eq(attendanceCorrections.id, c.id));
  await audit(
    ctx.actor,
    "attendance.correction.apply",
    { type: "attendance_session", id: corrected.id },
    { correctionId: c.id, supersedesId: original?.id ?? null, employeeId: c.employeeId, workDate: c.workDate },
    { tx },
  );
  await publishAttendance(tx, c.employeeId, corrected.id);
}

export async function applyCorrectionCancelled(tx: DbOrTx, ctx: { request: ApprovalRequestRow; actor: Actor | null }) {
  await tx
    .update(attendanceCorrections)
    .set({ status: "cancelled", decidedAt: new Date(), decidedBy: ctx.actor?.employeeId ?? null })
    .where(eq(attendanceCorrections.id, ctx.request.subjectId));
}
