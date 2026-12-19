/**
 * The portal action each extension write mirrors in the audit log (EXT-10). Pure (types only),
 * so the contract tests can check it without loading the services.
 *
 * Services that audit on their own (leave requests and cancellations, approval decisions,
 * submitted EOD reports) write the real row; it carries `via: "extension"` and the connection
 * through the request's audit context, and the router then adds nothing. For every other write
 * the router writes the entry below. Every bearer write route must have an entry (tested); a
 * write without one would still be audited, as `ext.<route>`.
 */
import type { AuditMirrors } from "./types";

const self = (type: string) => (ctx: { actor: { employeeId: string } }) => ({ type, id: ctx.actor.employeeId });

export const auditMirrors: AuditMirrors = {
  statusSet: { action: "presence.set", entity: self("employee"), meta: (c) => ({ status: c.body.status, expiry: c.body.expiry }) },
  statusClear: { action: "presence.clear", entity: self("employee") },
  clockIn: { action: "attendance.clock_in", entity: (_c, r) => ({ type: "attendance_session", id: r.sessionId }), meta: (_c, r) => ({ unchanged: r.unchanged }) },
  clockOut: { action: "attendance.clock_out", entity: (_c, r) => ({ type: "attendance_session", id: r.sessionId }), meta: (_c, r) => ({ unchanged: r.unchanged }) },
  breakStart: { action: "attendance.break_start", entity: (_c, r) => ({ type: "attendance_session", id: r.sessionId }), meta: (c) => ({ kind: c.body.kind }) },
  breakEnd: { action: "attendance.break_end", entity: (_c, r) => ({ type: "attendance_session", id: r.sessionId }) },
  taskCreate: { action: "tasks.create", entity: (_c, r) => ({ type: "action_item", id: r.task.id }) },
  taskCapture: { action: "tasks.create", entity: (_c, r) => ({ type: "action_item", id: r.task.id }), meta: () => ({ captured: true }) },
  taskComplete: { action: "tasks.status", entity: (c) => ({ type: "action_item", id: c.params.id }), meta: () => ({ status: "done" }) },
  taskReopen: { action: "tasks.status", entity: (c) => ({ type: "action_item", id: c.params.id }), meta: () => ({ status: "todo" }) },
  leaveRequest: { action: "leave.request.create", entity: (_c, r) => ({ type: "leave_request", id: r.request.id }) },
  leaveCancel: { action: "leave.request.cancel", entity: (c) => ({ type: "leave_request", id: c.params.id }) },
  approvalDecide: { action: "approval.decide", entity: (c) => ({ type: "approval_request", id: c.params.id }), meta: (c) => ({ decision: c.body.decision }) },
  notificationsMark: { action: "notifications.read", entity: self("employee"), meta: (c) => ({ count: c.body.ids.length, read: c.body.read }) },
  notificationsMarkAll: { action: "notifications.read_all", entity: self("employee") },
  eodSave: { action: "eod.save", entity: (_c, r) => ({ type: "eod_report", id: r.id }), meta: (c, r) => ({ workDate: c.body.workDate, status: r.status }) },
  // My space is private (ME-01): the row says only that the person used their own space from a
  // connected browser. No item id, no kind, no title, no time, no URL.
  myspaceCapture: { action: "myspace.use", entity: self("employee") },
  myspaceTodoDone: { action: "myspace.use", entity: self("employee") },
  myspaceTodoReopen: { action: "myspace.use", entity: self("employee") },
  myspaceReminderLater: { action: "myspace.use", entity: self("employee") },
  myspaceReminderDone: { action: "myspace.use", entity: self("employee") },
};
