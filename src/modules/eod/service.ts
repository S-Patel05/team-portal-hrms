import "server-only";

/**
 * Module "eod" service (Actor-first DAL) — end-of-day reports, EOD-01..04. Owner: WORK.
 *
 * Rules:
 * - One report per employee per work date (unique index). The work date comes from the
 *   employee's shift (attendance) or a 09:00–18:00 default in their own zone — never UTC.
 * - Owners write today's report and backfill up to 7 days; a reviewed report is frozen (DB trigger).
 * - Readers: the owner, plus `eod.team.read` in scope (team leads: their team; managers/admins: org).
 * - Blocker lines stay "open" on the team dashboard until someone resolves them, or the linked
 *   action item leaves "blocked" (outbox subscriber).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can, scopedEmployeeIds, scopeOf } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { logger } from "@/platform/logger";
import { addDaysToDate, isWorkingDay, todayIn, type IsoDate, type ShiftDefinition } from "@/platform/time";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import { companySettings } from "@/modules/settings/schema";
import { dayActivityFor, ownItemIds, visibleItemTitles } from "@/modules/tasks/service";
import { eodComments, eodItems, eodReports, type EodItemKind, type EodStatus } from "./schema";
import { getOwnerEmployeeId } from "@/platform/authz/owner";
import { attendanceMinutesFor, holidaysFor, onLeave, shiftFromAttendance } from "./integrations";
import {
  canWriteFor,
  defaultShift,
  editableDates,
  isLateSubmission,
  isReminderDue,
  nextWorkingDate,
  reminderWindow,
  workDateAt,
  workDateWindow,
} from "./timing";
import { eodCommentSchema, resolveBlockerSchema, saveReportSchema, teamDayFilterSchema, type EodLineInput } from "./validation";
import type { z } from "zod";

// ---------------------------------------------------------------- types

export interface EodLine {
  id: string;
  kind: EodItemKind;
  text: string;
  actionItemId: string | null;
  actionItemTitle: string | null;
  actionItemStatus: string | null;
  resolvedAt: Date | null;
  resolvedByName: string | null;
  resolutionNote: string | null;
}

export interface PrefillLine extends EodLineInput {
  /** Where the suggestion came from (shown as a small hint in the form). */
  source: "completed" | "in_progress" | "blocked" | "due" | "plan" | "priority";
}

export interface EodCommentDTO {
  id: string;
  body: string;
  authorId: string;
  authorName: string;
  authorImage: string | null;
  createdAt: Date;
}

export interface EodReportDTO {
  id: string;
  employee: { id: string; name: string; designation: string; image: string | null; timezone: string };
  workDate: IsoDate;
  timezone: string;
  status: EodStatus;
  minutesWorked: number | null;
  attendanceMinutes: number | null;
  notes: string | null;
  submittedAt: Date | null;
  late: boolean;
  editedAfterSubmitAt: Date | null;
  reviewedAt: Date | null;
  reviewedByName: string | null;
  lines: EodLine[];
  comments: EodCommentDTO[];
  isMine: boolean;
  canReview: boolean;
  canComment: boolean;
  canResolveBlockers: boolean;
}

export interface MyEodDay {
  workDate: IsoDate;
  currentWorkDate: IsoDate;
  editableDates: IsoDate[];
  editable: boolean;
  isWorkingDay: boolean;
  report: EodReportDTO | null;
  prefill: { lines: PrefillLine[]; minutesWorked: number | null } | null;
  attendanceMinutes: number | null;
  /** Open blockers from earlier reports (resolve or keep). */
  earlierBlockers: OpenBlocker[];
  shift: ShiftDefinition;
  shiftIsDefault: boolean;
}

export interface OpenBlocker {
  itemId: string;
  reportId: string;
  employeeId: string;
  employeeName: string;
  employeeImage: string | null;
  workDate: IsoDate;
  text: string;
  actionItemId: string | null;
  reportedAt: Date;
  ageDays: number;
}

// ---------------------------------------------------------------- helpers

const avatar = (photo: string | null) => (photo ? `/api/files/${photo}/avatar` : null);
/** Always-qualified outer reference for correlated subqueries (drizzle drops the table name in single-table selects). */
const REPORT_ID = sql.raw(`"eod_reports"."id"`);

async function companyWorkWeek(conn: DbOrTx = db): Promise<number[]> {
  const [row] = await conn.select({ workWeek: companySettings.workWeek }).from(companySettings).limit(1);
  return row?.workWeek?.length ? row.workWeek : [1, 2, 3, 4, 5];
}

async function resolveShift(employeeId: string, timezone: string, date: IsoDate): Promise<{ shift: ShiftDefinition; isDefault: boolean }> {
  const s = await shiftFromAttendance(employeeId, date);
  return s ? { shift: s, isDefault: false } : { shift: defaultShift(timezone), isDefault: true };
}

/** The work date the employee is in right now (shift-aware). */
export async function currentWorkDate(employeeId: string, timezone: string, now: Date = new Date()): Promise<IsoDate> {
  const { shift } = await resolveShift(employeeId, timezone, todayIn(timezone, now));
  return workDateAt(now, shift);
}

function canReadReport(actor: Actor, ownerId: string): boolean {
  return ownerId === actor.employeeId || can(actor, "eod.team.read", { employeeId: ownerId });
}

/** People who should hear about an employee's blockers: reporting manager + leads of their teams. */
async function reviewersOf(employeeId: string, conn: DbOrTx = db): Promise<string[]> {
  const [emp] = await conn.select({ managerId: employees.reportingManagerId }).from(employees).where(eq(employees.id, employeeId)).limit(1);
  const leads = await conn.execute<{ id: string }>(sql`
    select distinct lead.employee_id as id
    from team_memberships mine
    join team_memberships lead on lead.team_id = mine.team_id and lead.is_lead and lead.left_at is null
    join teams t on t.id = mine.team_id and t.archived_at is null
    where mine.employee_id = ${employeeId} and mine.left_at is null
  `);
  return [...new Set([emp?.managerId, ...leads.rows.map((r) => r.id)].filter((x): x is string => !!x && x !== employeeId))];
}

const reviewer = alias(employees, "reviewer");
const resolver = alias(employees, "resolver");

async function loadReport(actor: Actor, where: SQL | undefined): Promise<EodReportDTO | null> {
  const [r] = await db
    .select({
      report: eodReports,
      empName: employees.displayName,
      empDesignation: employees.designation,
      empPhoto: employees.photoFileId,
      empTz: employees.timezone,
      reviewedByName: reviewer.displayName,
    })
    .from(eodReports)
    .innerJoin(employees, eq(employees.id, eodReports.employeeId))
    .leftJoin(reviewer, eq(reviewer.id, eodReports.reviewedById))
    .where(where)
    .limit(1);
  if (!r) return null;
  if (!canReadReport(actor, r.report.employeeId)) return null;
  const author = alias(employees, "author");
  const [lines, comments] = await Promise.all([
    db
      .select({ item: eodItems, resolvedByName: resolver.displayName })
      .from(eodItems)
      .leftJoin(resolver, eq(resolver.id, eodItems.resolvedById))
      .where(eq(eodItems.reportId, r.report.id))
      .orderBy(asc(eodItems.kind), asc(eodItems.position)),
    db
      .select({
        id: eodComments.id,
        body: eodComments.body,
        authorId: eodComments.authorId,
        authorName: author.displayName,
        authorPhoto: author.photoFileId,
        createdAt: eodComments.createdAt,
      })
      .from(eodComments)
      .innerJoin(author, eq(author.id, eodComments.authorId))
      .where(eq(eodComments.reportId, r.report.id))
      .orderBy(asc(eodComments.createdAt)),
  ]);
  const titles = await visibleItemTitles(actor, lines.map((l) => l.item.actionItemId).filter((x): x is string => !!x));
  const isMine = r.report.employeeId === actor.employeeId;
  const inScope = !isMine && can(actor, "eod.team.read", { employeeId: r.report.employeeId });
  return {
    id: r.report.id,
    employee: { id: r.report.employeeId, name: r.empName, designation: r.empDesignation, image: avatar(r.empPhoto), timezone: r.empTz },
    workDate: r.report.workDate,
    timezone: r.report.timezone,
    status: r.report.status,
    minutesWorked: r.report.minutesWorked,
    attendanceMinutes: r.report.attendanceMinutes,
    notes: r.report.notes,
    submittedAt: r.report.submittedAt,
    late: r.report.late,
    editedAfterSubmitAt: r.report.editedAfterSubmitAt,
    reviewedAt: r.report.reviewedAt,
    reviewedByName: r.reviewedByName,
    lines: lines.map(({ item, resolvedByName }) => {
      const t = item.actionItemId ? titles.get(item.actionItemId) : undefined;
      return {
        id: item.id,
        kind: item.kind,
        text: item.text,
        actionItemId: t ? item.actionItemId : null,
        actionItemTitle: t?.title ?? null,
        actionItemStatus: t?.status ?? null,
        resolvedAt: item.resolvedAt,
        resolvedByName: item.resolvedAt ? (resolvedByName ?? "System") : null,
        resolutionNote: item.resolutionNote,
      };
    }),
    comments: comments.map((c) => ({ ...c, authorImage: avatar(c.authorPhoto) })),
    isMine,
    canReview: inScope && r.report.status === "submitted" && !actor.readOnly,
    canComment: (isMine || inScope) && r.report.status !== "draft" && !actor.readOnly,
    canResolveBlockers: (isMine || inScope) && !actor.readOnly,
  };
}

// ---------------------------------------------------------------- prefill (EOD-01)

/** Build the suggested report for a work date from action items, attendance and yesterday's plan. */
export async function buildPrefill(actor: Actor, workDate: IsoDate, shift: ShiftDefinition): Promise<{ lines: PrefillLine[]; minutesWorked: number | null }> {
  authorize(actor, "eod.self");
  const workWeek = await companyWorkWeek();
  const window = workDateWindow(workDate, shift);
  const planDate = nextWorkingDate(workDate, workWeek);
  const [activity, minutes, prev, openEarlier] = await Promise.all([
    dayActivityFor(actor, { from: window.from, to: window.to, planDate }),
    attendanceMinutesFor(actor.employeeId, workDate),
    db
      .select({ id: eodReports.id })
      .from(eodReports)
      .where(and(eq(eodReports.employeeId, actor.employeeId), lt(eodReports.workDate, workDate), ne(eodReports.status, "draft")))
      .orderBy(desc(eodReports.workDate))
      .limit(1),
    openBlockerItemIdsFor(actor.employeeId, workDate),
  ]);
  const prevPlan = prev[0]
    ? await db
        .select({ text: eodItems.text, actionItemId: eodItems.actionItemId })
        .from(eodItems)
        .where(and(eq(eodItems.reportId, prev[0].id), eq(eodItems.kind, "tomorrow")))
        .orderBy(asc(eodItems.position))
    : [];

  const lines: PrefillLine[] = [];
  const seen = new Set<string>();
  const push = (l: PrefillLine) => {
    if (l.actionItemId) {
      if (seen.has(l.actionItemId)) return;
      seen.add(l.actionItemId);
    }
    lines.push(l);
  };
  for (const d of activity.done) push({ kind: "done", text: d.title, actionItemId: d.id, source: "completed" });
  for (const p of activity.inProgress) push({ kind: "in_progress", text: p.title, actionItemId: p.id, source: "in_progress" });
  // Free-text plan lines from the last report become today's starting point.
  for (const p of prevPlan) if (!p.actionItemId) push({ kind: "in_progress", text: p.text, actionItemId: null, source: "plan" });
  for (const b of activity.blocked) {
    if (openEarlier.has(b.id)) continue; // still open on an earlier report; shown separately
    push({ kind: "blocker", text: b.reason ? `${b.title}: ${b.reason}` : b.title, actionItemId: b.id, source: "blocked" });
  }
  for (const u of activity.upcoming) {
    if (seen.has(u.id)) continue;
    // Not added to `seen` beyond this list: plan lines may repeat an in-progress item intentionally.
    lines.push({ kind: "tomorrow", text: u.title, actionItemId: u.id, source: u.dueDate && u.dueDate <= planDate ? "due" : "priority" });
  }
  return { lines, minutesWorked: minutes };
}

async function openBlockerItemIdsFor(employeeId: string, beforeDate: IsoDate): Promise<Set<string>> {
  const rows = await db
    .select({ actionItemId: eodItems.actionItemId })
    .from(eodItems)
    .innerJoin(eodReports, eq(eodReports.id, eodItems.reportId))
    .where(
      and(
        eq(eodReports.employeeId, employeeId),
        lt(eodReports.workDate, beforeDate),
        ne(eodReports.status, "draft"),
        eq(eodItems.kind, "blocker"),
        isNull(eodItems.resolvedAt),
      ),
    );
  return new Set(rows.map((r) => r.actionItemId).filter((x): x is string => !!x));
}

// ---------------------------------------------------------------- my reports

/** The EOD page for the actor: current/selected work date, saved report or prefill. */
export async function getMyDay(actor: Actor, requestedDate?: IsoDate): Promise<MyEodDay> {
  authorize(actor, "eod.self");
  const current = await currentWorkDate(actor.employeeId, actor.timezone);
  const workDate = requestedDate && requestedDate <= current ? requestedDate : current;
  const [{ shift, isDefault }, workWeek, holidayMap] = await Promise.all([
    resolveShift(actor.employeeId, actor.timezone, workDate),
    companyWorkWeek(),
    holidaysFor([actor.employeeId], workDate, workDate),
  ]);
  const holiday = holidayMap.get(actor.employeeId)?.get(workDate) ?? null;
  const report = await loadReport(actor, and(eq(eodReports.employeeId, actor.employeeId), eq(eodReports.workDate, workDate)));
  const writable = canWriteFor(workDate, current) && !actor.readOnly && report?.status !== "reviewed";
  const [prefill, attendanceMinutes, earlierBlockers] = await Promise.all([
    writable && (!report || report.status === "draft") ? buildPrefill(actor, workDate, shift) : Promise.resolve(null),
    attendanceMinutesFor(actor.employeeId, workDate),
    listOpenBlockersFor(actor, actor.employeeId, workDate),
  ]);
  return {
    workDate,
    currentWorkDate: current,
    editableDates: editableDates(current),
    editable: writable,
    isWorkingDay: isWorkingDay(workDate, { workWeek }) && !holiday,
    report,
    prefill,
    attendanceMinutes,
    earlierBlockers,
    shift,
    shiftIsDefault: isDefault,
  };
}

async function listOpenBlockersFor(actor: Actor, employeeId: string, beforeDate: IsoDate): Promise<OpenBlocker[]> {
  const rows = await db
    .select({
      itemId: eodItems.id,
      reportId: eodReports.id,
      employeeId: eodReports.employeeId,
      employeeName: employees.displayName,
      employeePhoto: employees.photoFileId,
      workDate: eodReports.workDate,
      text: eodItems.text,
      actionItemId: eodItems.actionItemId,
      reportedAt: eodItems.createdAt,
    })
    .from(eodItems)
    .innerJoin(eodReports, eq(eodReports.id, eodItems.reportId))
    .innerJoin(employees, eq(employees.id, eodReports.employeeId))
    .where(
      and(
        eq(eodReports.employeeId, employeeId),
        lt(eodReports.workDate, beforeDate),
        ne(eodReports.status, "draft"),
        eq(eodItems.kind, "blocker"),
        isNull(eodItems.resolvedAt),
      ),
    )
    .orderBy(asc(eodReports.workDate))
    .limit(20);
  const today = todayIn(actor.timezone);
  return rows.map((r) => toOpenBlocker(r, today));
}

function toOpenBlocker(
  r: { itemId: string; reportId: string; employeeId: string; employeeName: string; employeePhoto: string | null; workDate: string; text: string; actionItemId: string | null; reportedAt: Date },
  today: IsoDate,
): OpenBlocker {
  return {
    itemId: r.itemId,
    reportId: r.reportId,
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    employeeImage: avatar(r.employeePhoto),
    workDate: r.workDate,
    text: r.text,
    actionItemId: r.actionItemId,
    reportedAt: r.reportedAt,
    ageDays: Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.workDate}T00:00:00Z`)) / 86_400_000)),
  };
}

const lineKey = (l: { kind: string; text: string; actionItemId?: string | null }) => `${l.kind}\u0000${l.text.trim()}\u0000${l.actionItemId ?? ""}`;

/** Save a draft or submit/update the report (EOD-01). Idempotent per (employee, work date). */
export async function saveReport(actor: Actor, raw: z.input<typeof saveReportSchema>): Promise<{ id: string; status: EodStatus }> {
  assertWritable(actor);
  authorize(actor, "eod.self");
  const input = saveReportSchema.parse(raw);
  const now = new Date();
  const current = await currentWorkDate(actor.employeeId, actor.timezone, now);
  if (!canWriteFor(input.workDate, current)) {
    throw new DomainError("You can write reports for today and the past 7 days only.", { workDate: ["Pick a date within the last week"] });
  }
  const { shift } = await resolveShift(actor.employeeId, actor.timezone, input.workDate);
  const linkIds = input.lines.map((l) => l.actionItemId).filter((x): x is string => !!x);
  const [owned, attendanceMinutes] = await Promise.all([ownItemIds(actor, linkIds), attendanceMinutesFor(actor.employeeId, input.workDate)]);
  const lines = input.lines.map((l, i) => ({
    kind: l.kind,
    text: l.text.trim(),
    actionItemId: l.actionItemId && owned.has(l.actionItemId) ? l.actionItemId : null,
    position: i,
  }));

  const result = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(eodReports)
      .where(and(eq(eodReports.employeeId, actor.employeeId), eq(eodReports.workDate, input.workDate)))
      .for("update")
      .limit(1);
    if (existing?.reviewedAt) throw new ConflictError("This report was already reviewed by your lead and can’t be changed. Add a comment instead.");
    const wasSubmitted = existing?.status === "submitted";
    const submitting = input.submit || wasSubmitted;
    const status: EodStatus = submitting ? "submitted" : "draft";
    const values = {
      employeeId: actor.employeeId,
      workDate: input.workDate,
      timezone: shift.timezone,
      status,
      minutesWorked: input.minutesWorked,
      attendanceMinutes,
      notes: input.notes,
      submittedAt: existing?.submittedAt ?? (submitting ? now : null),
      late: existing?.submittedAt ? existing.late : submitting ? isLateSubmission(now, input.workDate, shift) : false,
      editedAfterSubmitAt: wasSubmitted ? now : (existing?.editedAfterSubmitAt ?? null),
    };
    let reportId: string;
    if (existing) {
      await tx.update(eodReports).set(values).where(eq(eodReports.id, existing.id));
      reportId = existing.id;
    } else {
      const [ins] = await tx
        .insert(eodReports)
        .values(values)
        .onConflictDoNothing({ target: [eodReports.employeeId, eodReports.workDate] })
        .returning({ id: eodReports.id });
      if (!ins) throw new ConflictError("This report was just saved in another tab. Reload to see the latest version.");
      reportId = ins.id;
    }

    // Diff lines so blocker resolutions survive edits.
    const old = existing ? await tx.select().from(eodItems).where(eq(eodItems.reportId, reportId)) : [];
    const pool = new Map<string, (typeof old)[number][]>();
    for (const o of old) {
      const k = lineKey(o);
      pool.set(k, [...(pool.get(k) ?? []), o]);
    }
    const newBlockers: string[] = [];
    for (const l of lines) {
      const match = pool.get(lineKey(l))?.shift();
      if (match) {
        if (match.position !== l.position) await tx.update(eodItems).set({ position: l.position }).where(eq(eodItems.id, match.id));
      } else {
        await tx.insert(eodItems).values({ reportId, ...l });
        if (l.kind === "blocker") newBlockers.push(l.text);
      }
    }
    const leftovers = [...pool.values()].flat().map((o) => o.id);
    if (leftovers.length) await tx.delete(eodItems).where(inArray(eodItems.id, leftovers));

    if (submitting) {
      await audit(
        actor,
        wasSubmitted ? "eod.update" : "eod.submit",
        { type: "eod_report", id: reportId },
        { workDate: input.workDate, lines: lines.length, blockers: lines.filter((l) => l.kind === "blocker").length, late: values.late },
        { tx },
      );
      if (newBlockers.length) {
        const to = await reviewersOf(actor.employeeId, tx);
        await notify(
          {
            to,
            type: "eod.blocker_reported",
            title: `${actor.name} reported ${newBlockers.length === 1 ? "a blocker" : `${newBlockers.length} blockers`}`,
            body: newBlockers[0].length > 140 ? `${newBlockers[0].slice(0, 137)}…` : newBlockers[0],
            href: `/eod/reports/${reportId}`,
            entity: { type: "eod_report", id: reportId },
            actorId: actor.employeeId,
          },
          tx,
        );
      }
    }
    return { id: reportId, status };
  });
  return result;
}

export async function getReport(actor: Actor, id: string): Promise<EodReportDTO> {
  if (!scopeOf(actor, "eod.self") && !scopeOf(actor, "eod.team.read")) throw new ForbiddenError();
  const r = await loadReport(actor, eq(eodReports.id, id));
  if (!r) throw new NotFoundError("That report doesn’t exist or isn’t shared with you.");
  if (!r.isMine && r.status === "draft") throw new NotFoundError("That report hasn’t been submitted yet.");
  return r;
}

export interface EodHistoryRow {
  id: string;
  workDate: IsoDate;
  status: EodStatus;
  minutesWorked: number | null;
  submittedAt: Date | null;
  late: boolean;
  done: number;
  blockers: number;
  openBlockers: number;
  comments: number;
}

export async function listMyReports(actor: Actor, limit = 30): Promise<EodHistoryRow[]> {
  authorize(actor, "eod.self");
  return listReportsFor(eq(eodReports.employeeId, actor.employeeId), limit);
}

async function listReportsFor(where: SQL | undefined, limit: number): Promise<EodHistoryRow[]> {
  return db
    .select({
      id: eodReports.id,
      workDate: eodReports.workDate,
      status: eodReports.status,
      minutesWorked: eodReports.minutesWorked,
      submittedAt: eodReports.submittedAt,
      late: eodReports.late,
      done: sql<number>`(select count(*)::int from ${eodItems} i where i.report_id = ${REPORT_ID} and i.kind = 'done')`,
      blockers: sql<number>`(select count(*)::int from ${eodItems} i where i.report_id = ${REPORT_ID} and i.kind = 'blocker')`,
      openBlockers: sql<number>`(select count(*)::int from ${eodItems} i where i.report_id = ${REPORT_ID} and i.kind = 'blocker' and i.resolved_at is null)`,
      comments: sql<number>`(select count(*)::int from ${eodComments} c where c.report_id = ${REPORT_ID})`,
    })
    .from(eodReports)
    .where(where)
    .orderBy(desc(eodReports.workDate))
    .limit(Math.min(limit, 120));
}

/** A team member's report history (owner or reader in scope). */
export async function listReportsOf(actor: Actor, employeeId: string, limit = 30): Promise<EodHistoryRow[]> {
  if (!canReadReport(actor, employeeId)) throw new ForbiddenError("You can only view reports from your own team.");
  return listReportsFor(and(eq(eodReports.employeeId, employeeId), employeeId === actor.employeeId ? undefined : ne(eodReports.status, "draft")), limit);
}

// ---------------------------------------------------------------- team review (EOD-03)

export interface TeamDayRow {
  employee: { id: string; name: string; designation: string; image: string | null; timezone: string; role: string };
  /** The work date this row is judged for (in "today" mode: the person's own current one). */
  workDate: IsoDate;
  expected: boolean;
  onLeave: boolean;
  /** Public/company holiday on the person's own calendar for `workDate`. */
  holiday: string | null;
  /** "Today" mode: the report is not due yet (reminder window opens at this instant). */
  dueFrom: Date | null;
  report: {
    id: string;
    status: EodStatus;
    submittedAt: Date | null;
    late: boolean;
    minutesWorked: number | null;
    reviewedAt: Date | null;
    done: number;
    inProgress: number;
    openBlockers: number;
    comments: number;
    highlights: string[];
  } | null;
}

export interface TeamDay {
  date: IsoDate;
  /** "today": each person's own current work date; "date": an explicit calendar date. */
  mode: "today" | "date";
  isWorkingDay: boolean;
  rows: TeamDayRow[];
  summary: { people: number; expected: number; submitted: number; missing: number; notDueYet: number; reviewed: number; awaitingReview: number; openBlockers: number };
  teams: { id: string; name: string }[];
}

/**
 * Employees in the actor's eod.team.read scope (active, excluding self and the Owner).
 * Super Admins who work on a team (e.g. a developer who is also a Super Admin) file EODs
 * like everyone else, so their lead sees them; only the Owner is never expected to.
 */
async function scopedPeople(actor: Actor, teamId?: string) {
  const scope = scopedEmployeeIds(actor, "eod.team.read");
  if (scope !== "all" && scope.length === 0) return [];
  const ownerId = await getOwnerEmployeeId();
  const conds = [eq(employees.status, "active"), ne(employees.id, actor.employeeId)];
  if (ownerId) conds.push(ne(employees.id, ownerId));
  if (scope !== "all") conds.push(inArray(employees.id, scope));
  if (teamId) {
    conds.push(
      sql`exists (select 1 from ${teamMemberships} tm where tm.employee_id = ${employees.id} and tm.team_id = ${teamId} and tm.left_at is null)`,
    );
  }
  return db
    .select({
      id: employees.id,
      name: employees.displayName,
      designation: employees.designation,
      photo: employees.photoFileId,
      timezone: employees.timezone,
      role: employees.role,
    })
    .from(employees)
    .where(and(...conds))
    .orderBy(asc(employees.displayName));
}

/** Teams the reader can filter by (org scope: all; team scope: teams they lead). */
async function reviewTeams(actor: Actor) {
  const scope = scopeOf(actor, "eod.team.read");
  if (scope === "org") return db.select({ id: teams.id, name: teams.name }).from(teams).where(isNull(teams.archivedAt)).orderBy(asc(teams.name));
  if (!actor.ledTeamIds.length) return [];
  return db.select({ id: teams.id, name: teams.name }).from(teams).where(and(inArray(teams.id, [...actor.ledTeamIds]), isNull(teams.archivedAt))).orderBy(asc(teams.name));
}

export async function teamDay(actor: Actor, raw: z.input<typeof teamDayFilterSchema> = {}, now: Date = new Date()): Promise<TeamDay> {
  authorize(actor, "eod.team.read");
  const f = teamDayFilterSchema.parse(raw);
  // Explicit ?date= mode: everyone is checked against that calendar date. Default ("today")
  // mode: each person against THEIR current work date (night / US-hours shifts are on a
  // different one than the reviewer), and only counted missing once their reminder is due.
  const mode: TeamDay["mode"] = f.date ? "date" : "today";
  const date = f.date ?? (await currentWorkDate(actor.employeeId, actor.timezone, now));
  const [people, workWeek, teamList] = await Promise.all([scopedPeople(actor, f.teamId), companyWorkWeek(), reviewTeams(actor)]);
  const working = isWorkingDay(date, { workWeek });
  const ids = people.map((p) => p.id);

  const perPerson = await Promise.all(
    people.map(async (p) => {
      if (mode === "date") return { workDate: date, dueFrom: null as Date | null };
      const { shift } = await resolveShift(p.id, p.timezone, todayIn(p.timezone, now));
      const workDate = workDateAt(now, shift);
      return { workDate, dueFrom: reminderWindow(workDate, shift).from };
    }),
  );
  const dates = [...new Set(perPerson.map((x) => x.workDate))].sort();
  const holidayMaps = await holidaysFor(ids, dates[0] ?? date, dates[dates.length - 1] ?? date);

  const reports = ids.length
    ? await db
        .select({
          id: eodReports.id,
          employeeId: eodReports.employeeId,
          workDate: eodReports.workDate,
          status: eodReports.status,
          submittedAt: eodReports.submittedAt,
          late: eodReports.late,
          minutesWorked: eodReports.minutesWorked,
          reviewedAt: eodReports.reviewedAt,
          done: sql<number>`(select count(*)::int from ${eodItems} i where i.report_id = ${REPORT_ID} and i.kind = 'done')`,
          inProgress: sql<number>`(select count(*)::int from ${eodItems} i where i.report_id = ${REPORT_ID} and i.kind = 'in_progress')`,
          openBlockers: sql<number>`(select count(*)::int from ${eodItems} i where i.report_id = ${REPORT_ID} and i.kind = 'blocker' and i.resolved_at is null)`,
          comments: sql<number>`(select count(*)::int from ${eodComments} c where c.report_id = ${REPORT_ID})`,
          highlights: sql<string[]>`coalesce((select array_agg(i.text order by i.position) from (select text, position from ${eodItems} i2 where i2.report_id = ${REPORT_ID} and i2.kind = 'done' order by i2.position limit 3) i), '{}')`,
        })
        .from(eodReports)
        .where(and(inArray(eodReports.employeeId, ids), inArray(eodReports.workDate, dates), ne(eodReports.status, "draft")))
    : [];
  const byEmpDate = new Map(reports.map((r) => [`${r.employeeId}:${r.workDate}`, r]));
  const rows: TeamDayRow[] = await Promise.all(
    people.map(async (p, i) => {
      const { workDate, dueFrom } = perPerson[i];
      const holiday = holidayMaps.get(p.id)?.get(workDate) ?? null;
      const workingForPerson = isWorkingDay(workDate, { workWeek }) && !holiday;
      const leave = workingForPerson ? await onLeave(p.id, workDate) : false;
      const notDueYet = mode === "today" && dueFrom !== null && now < dueFrom;
      const r = byEmpDate.get(`${p.id}:${workDate}`);
      return {
        employee: { id: p.id, name: p.name, designation: p.designation, image: avatar(p.photo), timezone: p.timezone, role: p.role },
        workDate,
        expected: workingForPerson && !leave && !notDueYet,
        onLeave: leave,
        holiday,
        dueFrom: notDueYet && workingForPerson && !leave ? dueFrom : null,
        report: r
          ? {
              id: r.id,
              status: r.status,
              submittedAt: r.submittedAt,
              late: r.late,
              minutesWorked: r.minutesWorked,
              reviewedAt: r.reviewedAt,
              done: r.done,
              inProgress: r.inProgress,
              openBlockers: r.openBlockers,
              comments: r.comments,
              highlights: r.highlights ?? [],
            }
          : null,
      };
    }),
  );
  // Missing first, then awaiting review, then reviewed, then not due yet / not expected.
  const rank = (r: TeamDayRow) => (!r.report ? (r.expected ? 0 : r.dueFrom ? 3 : 4) : r.report.status === "submitted" ? 1 : 2);
  rows.sort((a, b) => rank(a) - rank(b) || a.employee.name.localeCompare(b.employee.name));
  const submitted = rows.filter((r) => r.report).length;
  return {
    date,
    mode,
    isWorkingDay: working,
    rows,
    teams: teamList,
    summary: {
      people: rows.length,
      expected: rows.filter((r) => r.expected || r.report).length,
      submitted,
      missing: rows.filter((r) => r.expected && !r.report).length,
      notDueYet: rows.filter((r) => !r.report && r.dueFrom).length,
      reviewed: rows.filter((r) => r.report?.status === "reviewed").length,
      awaitingReview: rows.filter((r) => r.report?.status === "submitted").length,
      openBlockers: rows.reduce((n, r) => n + (r.report?.openBlockers ?? 0), 0),
    },
  };
}

/** Manager acknowledges a team member's report (EOD-03). Freezes the report row. */
export async function markReviewed(actor: Actor, reportId: string): Promise<void> {
  assertWritable(actor);
  authorize(actor, "eod.team.read");
  await db.transaction(async (tx) => {
    const [r] = await tx.select().from(eodReports).where(eq(eodReports.id, reportId)).for("update").limit(1);
    if (!r || !canReadReport(actor, r.employeeId) || r.status === "draft") throw new NotFoundError("That report doesn’t exist or isn’t shared with you.");
    if (r.employeeId === actor.employeeId) throw new ForbiddenError("You can’t review your own report.");
    if (!can(actor, "eod.team.read", { employeeId: r.employeeId })) throw new ForbiddenError("You can only review reports from your team.");
    if (r.status === "reviewed") return;
    await tx.update(eodReports).set({ status: "reviewed", reviewedAt: new Date(), reviewedById: actor.employeeId }).where(eq(eodReports.id, r.id));
    await audit(actor, "eod.review", { type: "eod_report", id: r.id }, { employeeId: r.employeeId, workDate: r.workDate }, { tx });
    await notify(
      {
        to: [r.employeeId],
        type: "eod.reviewed",
        title: `${actor.name} reviewed your EOD for ${fmtDate(r.workDate)}`,
        href: `/eod/reports/${r.id}`,
        entity: { type: "eod_report", id: r.id },
        actorId: actor.employeeId,
      },
      tx,
    );
  });
}

function fmtDate(d: IsoDate) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}

export async function addReportComment(actor: Actor, raw: z.input<typeof eodCommentSchema>): Promise<{ id: string }> {
  assertWritable(actor);
  const input = eodCommentSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(eodReports).where(eq(eodReports.id, input.reportId)).limit(1);
    if (!r || !canReadReport(actor, r.employeeId) || (r.status === "draft" && r.employeeId !== actor.employeeId)) {
      throw new NotFoundError("That report doesn’t exist or isn’t shared with you.");
    }
    if (r.status === "draft") throw new DomainError("Submit the report before starting a discussion on it.");
    const [c] = await tx.insert(eodComments).values({ reportId: r.id, authorId: actor.employeeId, body: input.body }).returning({ id: eodComments.id });
    let to: string[];
    if (r.employeeId === actor.employeeId) {
      const others = await tx.selectDistinct({ id: eodComments.authorId }).from(eodComments).where(and(eq(eodComments.reportId, r.id), ne(eodComments.authorId, actor.employeeId)));
      to = others.length ? others.map((o) => o.id) : await reviewersOf(r.employeeId, tx);
    } else {
      to = [r.employeeId];
    }
    await notify(
      {
        to,
        type: "eod.commented",
        title: `${actor.name} commented on ${r.employeeId === actor.employeeId ? "their" : "your"} EOD for ${fmtDate(r.workDate)}`,
        body: input.body.length > 140 ? `${input.body.slice(0, 137)}…` : input.body,
        href: `/eod/reports/${r.id}#comments`,
        entity: { type: "eod_report", id: r.id },
        actorId: actor.employeeId,
      },
      tx,
    );
    return { id: c.id };
  });
}

// ---------------------------------------------------------------- blockers (EOD-04)

/** Open blockers across the actor's eod.team.read scope (excluding their own), oldest first. */
export async function openTeamBlockers(actor: Actor, limit = 50): Promise<OpenBlocker[]> {
  authorize(actor, "eod.team.read");
  const scope = scopedEmployeeIds(actor, "eod.team.read");
  if (scope !== "all" && scope.length === 0) return [];
  const rows = await db
    .select({
      itemId: eodItems.id,
      reportId: eodReports.id,
      employeeId: eodReports.employeeId,
      employeeName: employees.displayName,
      employeePhoto: employees.photoFileId,
      workDate: eodReports.workDate,
      text: eodItems.text,
      actionItemId: eodItems.actionItemId,
      reportedAt: eodItems.createdAt,
    })
    .from(eodItems)
    .innerJoin(eodReports, eq(eodReports.id, eodItems.reportId))
    .innerJoin(employees, eq(employees.id, eodReports.employeeId))
    .where(
      and(
        eq(eodItems.kind, "blocker"),
        isNull(eodItems.resolvedAt),
        ne(eodReports.status, "draft"),
        ne(eodReports.employeeId, actor.employeeId),
        eq(employees.status, "active"),
        scope === "all" ? undefined : inArray(eodReports.employeeId, scope),
      ),
    )
    .orderBy(asc(eodReports.workDate), asc(eodItems.position))
    .limit(Math.min(limit, 200));
  const today = todayIn(actor.timezone);
  return rows.map((r) => toOpenBlocker(r, today));
}

export async function resolveBlocker(actor: Actor, raw: z.input<typeof resolveBlockerSchema>): Promise<void> {
  assertWritable(actor);
  const input = resolveBlockerSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ item: eodItems, employeeId: eodReports.employeeId, status: eodReports.status, workDate: eodReports.workDate })
      .from(eodItems)
      .innerJoin(eodReports, eq(eodReports.id, eodItems.reportId))
      .where(eq(eodItems.id, input.itemId))
      .for("update", { of: eodItems })
      .limit(1);
    if (!row || row.item.kind !== "blocker" || !canReadReport(actor, row.employeeId) || (row.status === "draft" && row.employeeId !== actor.employeeId)) {
      throw new NotFoundError("That blocker doesn’t exist or isn’t shared with you.");
    }
    if (row.item.resolvedAt) return;
    await tx
      .update(eodItems)
      .set({ resolvedAt: new Date(), resolvedById: actor.employeeId, resolutionNote: input.note || null })
      .where(eq(eodItems.id, row.item.id));
    await audit(actor, "eod.blocker.resolve", { type: "eod_item", id: row.item.id }, { employeeId: row.employeeId, workDate: row.workDate }, { tx });
    if (row.employeeId !== actor.employeeId) {
      await notify(
        {
          to: [row.employeeId],
          type: "eod.blocker_resolved",
          title: `${actor.name} resolved your blocker`,
          body: input.note ? `${row.item.text} · ${input.note}` : row.item.text,
          href: `/eod/reports/${row.item.reportId}`,
          entity: { type: "eod_report", id: row.item.reportId },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
  });
}

/**
 * Outbox subscriber body: when an action item leaves "blocked", the EOD blockers that point
 * at it are resolved automatically (no actor: resolved_by stays null = system).
 */
export async function autoResolveBlockersForItem(actionItemId: string, toStatus: string): Promise<number> {
  if (toStatus === "blocked") return 0;
  const res = await db
    .update(eodItems)
    .set({ resolvedAt: new Date(), resolutionNote: toStatus === "done" ? "Action item completed" : "Action item unblocked" })
    .where(and(eq(eodItems.actionItemId, actionItemId), eq(eodItems.kind, "blocker"), isNull(eodItems.resolvedAt)))
    .returning({ id: eodItems.id });
  return res.length;
}

// ---------------------------------------------------------------- widgets

export interface MyEodState {
  workDate: IsoDate;
  isWorkingDay: boolean;
  status: EodStatus | "missing";
  reportId: string | null;
  submittedAt: Date | null;
  reviewed: boolean;
  unreadComments: number;
  openBlockers: number;
  missingRecent: IsoDate[];
}

export async function myEodState(actor: Actor): Promise<MyEodState> {
  authorize(actor, "eod.self");
  const workDate = await currentWorkDate(actor.employeeId, actor.timezone);
  const workWeek = await companyWorkWeek();
  const since = addDaysToDate(workDate, -7);
  const recent = await db
    .select({ id: eodReports.id, workDate: eodReports.workDate, status: eodReports.status, submittedAt: eodReports.submittedAt, reviewedAt: eodReports.reviewedAt })
    .from(eodReports)
    .where(and(eq(eodReports.employeeId, actor.employeeId), gte(eodReports.workDate, since)));
  const today = recent.find((r) => r.workDate === workDate);
  const [blockers] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(eodItems)
    .innerJoin(eodReports, eq(eodReports.id, eodItems.reportId))
    .where(and(eq(eodReports.employeeId, actor.employeeId), eq(eodItems.kind, "blocker"), isNull(eodItems.resolvedAt), ne(eodReports.status, "draft")));
  const [comments] = today
    ? await db
        .select({ n: sql<number>`count(*)::int` })
        .from(eodComments)
        .where(and(eq(eodComments.reportId, today.id), ne(eodComments.authorId, actor.employeeId)))
    : [{ n: 0 }];
  const submittedDates = new Set(recent.filter((r) => r.status !== "draft").map((r) => r.workDate));
  // Only nag about gaps after the person's first report (so adopting the portal mid-week isn't "missing").
  const [first] = await db
    .select({ d: sql<string | null>`min(${eodReports.workDate})::text` })
    .from(eodReports)
    .where(and(eq(eodReports.employeeId, actor.employeeId), ne(eodReports.status, "draft")));
  const floor = first?.d && first.d > since ? first.d : first?.d ? since : workDate;
  // Public holidays on the person's own calendar and approved full-day leave are not gaps.
  const holidays = (await holidaysFor([actor.employeeId], since, workDate)).get(actor.employeeId) ?? new Map<string, string>();
  const holidayDates = [...holidays.keys()];
  const missingRecent: IsoDate[] = [];
  for (let d = addDaysToDate(workDate, -1); d >= floor; d = addDaysToDate(d, -1)) {
    if (!isWorkingDay(d, { workWeek, holidays: holidayDates }) || submittedDates.has(d)) continue;
    if (await onLeave(actor.employeeId, d)) continue;
    missingRecent.push(d);
  }
  return {
    workDate,
    isWorkingDay: isWorkingDay(workDate, { workWeek, holidays: holidayDates }),
    status: today ? today.status : "missing",
    reportId: today?.id ?? null,
    submittedAt: today?.submittedAt ?? null,
    reviewed: !!today?.reviewedAt,
    unreadComments: comments?.n ?? 0,
    openBlockers: blockers?.n ?? 0,
    missingRecent: missingRecent.slice(0, 3),
  };
}

// ---------------------------------------------------------------- reminders (EOD-02)

/**
 * Worker job body: remind each active employee whose shift ends around now and who hasn't
 * submitted today's EOD. Runs every 15 min (UTC); all time math is per employee zone/shift.
 * Deduped per work date, so at most one reminder per person per day.
 */
export async function sendDueReminders(now: Date = new Date()): Promise<number> {
  const [people, workWeek] = await Promise.all([
    db
      .select({ id: employees.id, name: employees.displayName, timezone: employees.timezone })
      .from(employees)
      .where(eq(employees.status, "active")),
    companyWorkWeek(),
  ]);
  const ownerId = await getOwnerEmployeeId();
  let sent = 0;
  for (const p of people) {
    if (p.id === ownerId) continue;
    try {
      const { shift } = await resolveShift(p.id, p.timezone, todayIn(p.timezone, now));
      const workDate = workDateAt(now, shift);
      if (!isWorkingDay(workDate, { workWeek })) continue;
      if (!isReminderDue(now, workDate, shift)) continue;
      if ((await holidaysFor([p.id], workDate, workDate)).get(p.id)?.has(workDate)) continue;
      const [r] = await db
        .select({ status: eodReports.status })
        .from(eodReports)
        .where(and(eq(eodReports.employeeId, p.id), eq(eodReports.workDate, workDate)))
        .limit(1);
      if (r && r.status !== "draft") continue;
      if (await onLeave(p.id, workDate)) continue;
      sent += await notify({
        to: [p.id],
        type: "eod.reminder",
        title: r ? "Your EOD draft is waiting" : "Time for your end-of-day report",
        body: "It’s prefilled from today’s action items and attendance; review and submit in under a minute.",
        href: `/eod?date=${workDate}`,
        dedupeKey: `eod-reminder:${workDate}`,
      });
    } catch (err) {
      logger.error({ err, employeeId: p.id }, "eod reminder failed for employee");
    }
  }
  return sent;
}
