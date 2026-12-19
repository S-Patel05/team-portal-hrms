import "server-only";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { authorize, can, hasAny } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { addDaysToDate, todayIn } from "@/platform/time";
import { otherOfficeZone } from "@/platform/region";
import { loadRegion } from "@/modules/settings/region";
import { cityOf } from "@/components/shell/city";
import { employees } from "@/modules/org/schema";
import { signInAttempts } from "@/modules/identity/schema";
import { aiUsageEvents } from "@/modules/ai/schema";
import { getBudgetSettings } from "@/modules/ai/settings";
import { AI_TASKS, monthKey } from "@/modules/ai/types";
import { getInbox } from "@/modules/approvals-ui/service";
import { auditSummary, queryAuditLog } from "@/modules/audit-ui/service";
import { unreadCount } from "@/platform/notifications";
import { myItemsDigest } from "@/modules/tasks/service";
import { getMyDay, getWorkingNow } from "@/modules/attendance/service";
import { pipelineSummary } from "@/modules/engine/service";
import { myEodState, openTeamBlockers, teamDay } from "@/modules/eod/service";
import { latestMySlip, listOpenDiscrepancies, listRuns, getRunEvidence } from "@/modules/payroll/service";
import { getFinanceDashboard } from "@/modules/finance/service";
import { whoIsOut } from "@/modules/leave/service";
import { upcomingHolidaysFor } from "@/modules/holidays/service";
import { listDocuments, loadBlocks } from "@/modules/specs/service";
import { listMyReviews } from "@/modules/specs/server/workflow";

/**
 * Role-dashboard read models (PLAT-08). Actor-first: every function authorizes before it
 * reads and composes other modules through their public services, so their scoping and
 * audit rules still apply. Owner: DASHBOARDS.
 */

// ===================================================================== attention

export type AttentionTone = "signal" | "danger" | "warning" | "neutral";
export interface AttentionItem {
  key: string;
  /** What is waiting, without the count ("Approval waiting"). */
  label: string;
  /** How many of it: the row's figure. */
  count: number;
  /** One Cell-size fact after the label ("Expense above threshold · from Ivy A"). */
  meta?: string;
  href: string;
  tone: AttentionTone;
  /** The verb on the row's quiet action (Review · Open · Finish · Confirm). */
  action: string;
}

function fmtDay(iso: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/** Ignore one failing source rather than losing the whole ledger. */
async function settle<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

/**
 * "Needs attention": everything across modules the actor can act on now, most urgent first,
 * as ledger rows with counts (DIRECTION.md §13 addendum). Only things the actor can act on,
 * and only the ones that are actually outstanding.
 */
export async function attentionDigest(actor: Actor): Promise<{ items: AttentionItem[]; unread: number }> {
  const [inbox, tasks, eod, slip, reviews, blockers, unread] = await Promise.all([
    settle(getInbox(actor)),
    can(actor, "tasks.self") ? settle(myItemsDigest(actor, 8)) : null,
    can(actor, "eod.self") ? settle(myEodState(actor)) : null,
    can(actor, "salary.self") ? settle(latestMySlip(actor)) : null,
    can(actor, "specs.review") ? settle(listMyReviews(actor)) : null,
    can(actor, "eod.team.read") && actor.role !== "employee" ? settle(openTeamBlockers(actor, 50)) : null,
    settle(unreadCount(actor)),
  ]);
  const items: AttentionItem[] = [];
  if (inbox?.length) {
    const oldest = inbox[inbox.length - 1];
    items.push({
      key: "approvals",
      label: inbox.length === 1 ? "Approval waiting" : "Approvals waiting",
      count: inbox.length,
      meta: inbox.length === 1 ? `${oldest.typeLabel} · from ${oldest.requesterName}` : `Oldest from ${oldest.requesterName}`,
      href: "/approvals",
      tone: "signal",
      action: "Review",
    });
  }
  // Name the item so the card says what is late (DIRECTION-V2 §2.7: actionable attention cards).
  const today = todayIn(actor.timezone);
  const firstOverdue = tasks?.top.find((i) => i.status !== "done" && i.dueDate && i.dueDate < today);
  const firstToday = tasks?.top.find((i) => i.status !== "done" && i.dueDate === today);
  if (tasks?.overdue)
    items.push({
      key: "tasks-overdue",
      label: tasks.overdue === 1 ? "Overdue item" : "Overdue items",
      count: tasks.overdue,
      meta: firstOverdue ? (tasks.overdue === 1 ? firstOverdue.title : `Oldest: ${firstOverdue.title}`) : undefined,
      href: tasks.overdue === 1 && firstOverdue ? `/tasks/${firstOverdue.id}` : "/tasks",
      tone: "danger",
      action: "Open",
    });
  if (eod) {
    for (const d of eod.missingRecent.slice(0, 2)) items.push({ key: `eod-${d}`, label: `EOD missing for ${fmtDay(d)}`, count: 1, href: `/eod?date=${d}`, tone: "warning", action: "Write it" });
    if (eod.status === "draft") items.push({ key: "eod-draft", label: "Today’s EOD is still a draft", count: 1, href: "/eod", tone: "warning", action: "Finish" });
  }
  if (blockers?.length)
    items.push({
      key: "blockers",
      label: blockers.length === 1 ? "Open blocker on your team" : "Open blockers on your team",
      count: blockers.length,
      meta: `${blockers[0].employeeName}: ${blockers[0].text}`,
      href: "/eod/team#blockers",
      tone: "danger",
      action: "Open",
    });
  if (reviews) {
    const open = reviews.mine.filter((r) => r.status === "assigned" || r.status === "in_progress");
    const overdue = open.filter((r) => r.overdue).length;
    if (open.length)
      items.push({
        key: "reviews",
        label: overdue ? (overdue === 1 ? "Spec review overdue" : "Spec reviews overdue") : open.length === 1 ? "Spec review assigned" : "Spec reviews assigned",
        count: overdue || open.length,
        meta: open[0].documentTitle,
        href: "/reviews",
        tone: overdue ? "danger" : "neutral",
        action: "Review",
      });
  }
  if (tasks?.dueToday)
    items.push({
      key: "tasks-today",
      label: tasks.dueToday === 1 ? "Item due today" : "Items due today",
      count: tasks.dueToday,
      meta: firstToday?.title,
      href: tasks.dueToday === 1 && firstToday ? `/tasks/${firstToday.id}` : "/tasks",
      tone: "neutral",
      action: "Open",
    });
  if (slip?.pkr && !slip.acknowledged) items.push({ key: "slip-ack", label: `${slip.periodLabel} pay landed`, count: 1, meta: "Confirm you received it", href: `/my/salary?slip=${slip.id}`, tone: "neutral", action: "Confirm" });
  return { items, unread: unread ?? 0 };
}

// ===================================================================== standfirst

const hhmm = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(d);
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const word = (n: number) => (n < WORDS.length ? WORDS[n] : String(n));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (xs: string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")}, and ${xs[xs.length - 1]}`);

function minutesWord(mins: number) {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} m` : `${h} hour${h === 1 ? "" : "s"}`;
}

export type StandfirstView = "day" | "team" | "finance" | "pipeline" | "company";

/**
 * The standfirst (DIRECTION.md §12): one sentence in the company's voice that says what is
 * true right now for this view. Every source is settled, so a slow module never blanks it;
 * the two clocks are the fallback sentence.
 */
export async function standfirstFor(actor: Actor, view: StandfirstView, now = new Date()): Promise<string> {
  const other = otherOfficeZone(actor.timezone, await loadRegion());
  const clocks = other ? `It’s ${hhmm(now, actor.timezone)} in ${cityOf(actor.timezone)} and ${hhmm(now, other)} in ${cityOf(other)}.` : `It’s ${hhmm(now, actor.timezone)} in ${cityOf(actor.timezone)}.`;

  if (view === "day") {
    const [day, tasks, eod] = await Promise.all([
      can(actor, "attendance.self") ? settle(getMyDay(actor, now)) : null,
      can(actor, "tasks.self") ? settle(myItemsDigest(actor, 8)) : null,
      can(actor, "eod.self") ? settle(myEodState(actor)) : null,
    ]);
    const parts: string[] = [];
    if (day?.open) {
      const late = day.open.flags?.lateMinutes ?? 0;
      parts.push(`You clocked in at ${hhmm(day.open.clockInAt, day.timezone)}${late ? `, ${minutesWord(late)} after shift start` : ", on time"}${day.open.openBreak ? ", and you’re on a break" : ""}.`);
    } else if (day) {
      const last = [...day.sessionsToday].reverse().find((s) => s.clockOutAt);
      if (last?.clockOutAt) parts.push(`You clocked out at ${hhmm(last.clockOutAt, day.timezone)} after ${minutesWord(day.workedMinutesToday)}.`);
      else if (day.shift?.isShiftDay) {
        const diff = (day.shift.start.getTime() - now.getTime()) / 60_000;
        parts.push(
          diff > 0
            ? `You haven’t clocked in yet. Your shift starts at ${hhmm(day.shift.start, day.timezone)}, in ${minutesWord(diff)}.`
            : `You haven’t clocked in yet. Your shift started at ${hhmm(day.shift.start, day.timezone)}, ${minutesWord(-diff)} ago.`,
        );
      } else parts.push(day.shift ? "Not a scheduled day for you." : "You haven’t clocked in yet.");
    }
    const work: string[] = [];
    if (tasks?.overdue) work.push(`${word(tasks.overdue)} item${tasks.overdue === 1 ? " is" : "s are"} overdue`);
    if (tasks?.dueToday) work.push(`${word(tasks.dueToday)} ${tasks.dueToday === 1 ? "is" : "are"} due today`);
    if (eod) {
      if (eod.status === "submitted" || eod.status === "reviewed") work.push("your end-of-day report is in");
      else if (eod.status === "draft") work.push("your end-of-day report is still a draft");
      else if (eod.isWorkingDay) work.push("your end-of-day report is still to write");
    }
    if (work.length) parts.push(cap(list(work)) + ".");
    return parts.length ? parts.join(" ") : clocks;
  }

  if (view === "team") {
    const [rows, inbox, team, blockers] = await Promise.all([
      can(actor, "attendance.team.read") ? settle(getWorkingNow(actor, {}, now)) : null,
      settle(getInbox(actor)),
      can(actor, "eod.team.read") ? settle(teamDay(actor, {}, now)) : null,
      can(actor, "eod.team.read") ? settle(openTeamBlockers(actor, 50)) : null,
    ]);
    const parts: string[] = [];
    if (rows) {
      const others = rows.filter((r) => r.employeeId !== actor.employeeId);
      const on = others.filter((r) => r.state === "working" || r.state === "on_break").length;
      if (others.length) parts.push(`${cap(word(on))} of ${word(others.length)} ${on === 1 ? "is" : "are"} working right now.`);
    }
    const rest: string[] = [];
    if (inbox?.length) rest.push(`${word(inbox.length)} request${inbox.length === 1 ? " is" : "s are"} waiting on you`);
    if (team?.isWorkingDay && team.summary.expected) rest.push(`${word(team.summary.submitted)} of ${word(team.summary.expected)} EOD${team.summary.expected === 1 ? " is" : "s are"} in`);
    if (blockers?.length) rest.push(`${word(blockers.length)} blocker${blockers.length === 1 ? " is" : "s are"} open`);
    if (rest.length) parts.push(cap(list(rest)) + ".");
    return parts.length ? parts.join(" ") : clocks;
  }

  if (view === "finance") {
    const runs = hasAny(actor, ["payroll.prepare", "payroll.approve", "payroll.disburse", "payroll.publish"]) ? await settle(listRuns(actor)) : null;
    const open = runs?.find((r) => r.status !== "closed") ?? null;
    const state: Record<string, string> = {
      draft: "is being prepared",
      in_review: "is prepared and waiting on approval",
      approved: "is approved and waiting on the remittance",
      funded: "is funded; transfers are next",
      disbursing: "is being paid out",
      reconciled: "is reconciled and ready to publish",
      published: "is published; close it once confirmations are in",
    };
    if (open) return `${clocks} ${open.periodLabel} payroll ${state[open.status] ?? open.status}.`;
    return runs ? `${clocks} Every payroll run is closed.` : clocks;
  }

  if (view === "pipeline") {
    const [pipe, specs] = await Promise.all([
      can(actor, "projects.manage") ? settle(pipelineSummary(actor)) : null,
      can(actor, "specs.read") ? settle(specPipeline(actor, { limit: 0 })) : null,
    ]);
    const parts: string[] = [];
    if (pipe) {
      const open = pipe.byStage.filter((s) => s.status !== "closed").reduce((n, s) => n + s.n, 0);
      parts.push(`${cap(word(open))} open client project${open === 1 ? "" : "s"}${pipe.active.length ? `, ${word(pipe.active.length)} run${pipe.active.length === 1 ? "" : "s"} going right now` : ""}.`);
    }
    if (specs) parts.push(`${cap(word(specs.counts.inReview))} spec${specs.counts.inReview === 1 ? " is" : "s are"} in review and ${word(specs.counts.awaitingBaseline)} ${specs.counts.awaitingBaseline === 1 ? "is" : "are"} waiting for a baseline.`);
    return parts.length ? parts.join(" ") : clocks;
  }

  const p = can(actor, "audit.read") ? await settle(peopleAccess(actor)) : null;
  return p ? `${cap(word(p.active))} people can sign in, ${word(p.signedInThisWeek)} did this week, and ${word(p.deniedCount)} ${p.deniedCount === 1 ? "attempt was" : "attempts were"} turned away.` : clocks;
}

// ===================================================================== team week

export interface WeekPerson {
  id: string;
  name: string;
  image: string | null;
  typeName: string | null;
  half: boolean;
}
export interface WeekDay {
  date: string;
  isToday: boolean;
  isWeekend: boolean;
  holiday: { name: string; provisional: boolean } | null;
  people: WeekPerson[];
}

/** Seven-day leave glance from today: who is out each day, plus public holidays. */
export async function teamWeek(actor: Actor): Promise<{ days: WeekDay[]; outCount: number }> {
  authorize(actor, "leave.self");
  const today = todayIn(actor.timezone);
  const until = addDaysToDate(today, 6);
  const sameMonth = until.slice(0, 7) === today.slice(0, 7);
  const [a, b, hol] = await Promise.all([
    whoIsOut(actor, { from: today, to: until }),
    sameMonth ? Promise.resolve([]) : whoIsOut(actor, { from: `${until.slice(0, 7)}-01`, to: until }),
    upcomingHolidaysFor(actor, 10),
  ]);
  const holidays = new Map(hol.items.map((h) => [h.date, { name: h.name, provisional: h.provisional }]));
  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDaysToDate(today, i);
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    days.push({ date, isToday: i === 0, isWeekend: dow === 0 || dow === 6, holiday: holidays.get(date) ?? null, people: [] });
  }
  const byDate = new Map(days.map((d) => [d.date, d]));
  const people = new Set<string>();
  for (const x of [...a, ...b]) {
    for (const d of x.days) {
      const day = byDate.get(d.date);
      if (!day || day.people.some((p) => p.id === x.person.id)) continue;
      day.people.push({ id: x.person.id, name: x.person.name, image: x.person.image, typeName: x.typeName ?? null, half: d.units < 2 });
      people.add(x.person.id);
    }
  }
  for (const d of days) d.people.sort((p, q) => p.name.localeCompare(q.name));
  return { days, outCount: people.size };
}

// ===================================================================== finance

/** Six-month cost trend plus the expense mix (FIN-04 summary for the finance view). */
export async function financePulse(actor: Actor) {
  authorize(actor, "finance.view");
  const d = await getFinanceDashboard(actor, { months: 6 });
  const current = d.months[d.months.length - 1];
  const previous = d.months[d.months.length - 2] ?? null;
  const lastPayroll = [...d.months].reverse().find((m) => m.payrollUsd > 0) ?? null;
  const latestFx = d.fx.length ? d.fx[d.fx.length - 1] : null;
  return {
    currency: d.currency,
    months: d.months,
    totals: d.totals,
    current,
    previous,
    lastPayroll,
    latestFx,
    byCategory: d.byCategory.slice(0, 5),
    categoryTotalUsd: d.byCategory.reduce((s, c) => s + c.usd, 0),
    pendingApprovals: d.pendingApprovals,
    range: d.range,
  };
}

/**
 * Remittance and reconciliation state of the payroll run in flight (or the latest run):
 * owner's USD remittance, PKR transfers to employees, reconciliation gates, and
 * transfer problems employees reported.
 */
export async function remittanceState(actor: Actor) {
  if (!hasAny(actor, ["payroll.prepare", "payroll.disburse", "payroll.approve", "payroll.publish"])) authorize(actor, "payroll.prepare");
  const runs = await listRuns(actor);
  const run = runs.find((r) => r.status !== "closed") ?? runs[0] ?? null;
  if (!run) return { run: null, evidence: null, paid: 0, discrepancies: [], previous: null };
  const [evidence, discrepancies] = await Promise.all([getRunEvidence(actor, run.id), listOpenDiscrepancies(actor)]);
  const paid = new Set(evidence.disbursements.filter((d) => !d.voided).map((d) => d.itemId)).size;
  // Before this run is funded, the last remitted run is the useful reference (rate, float, sign-off).
  const prevRun = evidence.activeRemittance ? null : runs.find((r) => r.id !== run.id && r.effectiveRate && ["reconciled", "published", "closed"].includes(r.status));
  const prevEvidence = prevRun ? await getRunEvidence(actor, prevRun.id) : null;
  return {
    run,
    evidence,
    paid,
    discrepancies: discrepancies.map((d) => ({ id: d.id, runId: d.runId, employeeName: d.employeeName, periodMonth: d.periodMonth })),
    previous: prevRun && prevEvidence ? { run: prevRun, signedOff: prevEvidence.reconciliation.signedOff, closing: prevEvidence.reconciliation.closing } : null,
  };
}

// ===================================================================== pipeline

export interface SpecPipelineRow {
  id: string;
  projectId: string;
  title: string;
  clientName: string | null;
  docCode: string;
  stage: "draft" | "in_review" | "change_request" | "baselined";
  baselineLabel: string | null;
  crKey: string | null;
  openReviews: number;
  openQuestions: number;
  blockingQuestions: number;
  updatedAt: string;
}

const STAGE_RANK: Record<SpecPipelineRow["stage"], number> = { in_review: 0, change_request: 1, draft: 2, baselined: 3 };

/** Specs grouped by where they are on the way to a baseline, with open-question counts from each working draft. */
export async function specPipeline(actor: Actor, opts: { limit?: number } = {}) {
  authorize(actor, "specs.read");
  const docs = (await listDocuments(actor, { limit: 40 })).filter((d) => d.kind === "srs");
  const sample = docs.slice(0, opts.limit ?? 8);
  const questions = await Promise.all(
    sample.map(async (d) => {
      const r = await settle(loadBlocks(actor, d.id, "draft"));
      const open = (r?.blocks ?? []).filter((b) => b.type === "open_question" && b.status === "open");
      return { open: open.length, blocking: open.filter((b) => b.type === "open_question" && b.blocking).length };
    }),
  );
  const rows: SpecPipelineRow[] = sample.map((d, i) => ({
    id: d.id,
    projectId: d.projectId,
    title: d.title,
    clientName: d.clientName,
    docCode: d.docCode,
    stage: d.openReviews > 0 ? "in_review" : d.activeCr ? "change_request" : d.currentBaseline ? "baselined" : "draft",
    baselineLabel: d.currentBaseline?.label ?? null,
    crKey: d.activeCr?.key ?? null,
    openReviews: d.openReviews,
    openQuestions: questions[i].open,
    blockingQuestions: questions[i].blocking,
    updatedAt: d.updatedAt,
  }));
  rows.sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || b.blockingQuestions - a.blockingQuestions || (a.updatedAt < b.updatedAt ? 1 : -1));
  return {
    rows,
    total: docs.length,
    counts: {
      inReview: docs.filter((d) => d.openReviews > 0).length,
      awaitingBaseline: docs.filter((d) => !d.currentBaseline || d.activeCr).length,
      baselined: docs.filter((d) => d.currentBaseline && !d.activeCr).length,
      openQuestions: questions.reduce((s, q) => s + q.open, 0),
      blockingQuestions: questions.reduce((s, q) => s + q.blocking, 0),
    },
  };
}

// ===================================================================== AI spend

/** This month's AI spend against the budget, by task (Super Admin / `ai.manage`). */
export async function aiSpend(actor: Actor) {
  authorize(actor, "ai.manage");
  const month = monthKey();
  const [budget, byTask, calls] = await Promise.all([
    getBudgetSettings(),
    db
      .select({ task: aiUsageEvents.taskKey, micros: sql<string>`coalesce(sum(${aiUsageEvents.costMicros}),0)` })
      .from(aiUsageEvents)
      .where(eq(aiUsageEvents.month, month))
      .groupBy(aiUsageEvents.taskKey),
    db
      .select({ n: sql<number>`count(*)::int`, failed: sql<number>`count(*) filter (where ${aiUsageEvents.outcome} <> 'ok')::int` })
      .from(aiUsageEvents)
      .where(eq(aiUsageEvents.month, month)),
  ]);
  const labels = new Map<string, string>(AI_TASKS.map((t) => [t.key, t.label]));
  const tasks = byTask.map((r) => ({ key: r.task, label: labels.get(r.task) ?? r.task, micros: Number(r.micros) })).sort((a, b) => b.micros - a.micros);
  const spent = tasks.reduce((s, t) => s + t.micros, 0);
  // Linear month-end projection from the share of the month elapsed (UTC, like the budget bucket).
  const now = new Date();
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsed = (now.getUTCDate() - 1 + now.getUTCHours() / 24) / daysInMonth;
  const projected = elapsed > 0.05 ? Math.round(spent / elapsed) : null;
  return { month, spent, projected, budget, tasks, calls: calls[0]?.n ?? 0, failedCalls: calls[0]?.failed ?? 0 };
}

// ===================================================================== company

/** People and access at a glance: who can sign in, who has, and who was turned away. */
export async function peopleAccess(actor: Actor) {
  authorize(actor, "audit.read");
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const region = await loadRegion();
  const [[counts], [active7d], denied, roles] = await Promise.all([
    db
      .select({
        active: sql<number>`count(*) filter (where ${employees.status} = 'active')::int`,
        inactive: sql<number>`count(*) filter (where ${employees.status} = 'inactive')::int`,
        // Every sign-in decision is recorded (AUTH-04); an allowed one means the person got in at least once.
        // Correlated on purpose with explicit names: drizzle leaves columns unqualified inside sql``.
        neverSignedIn: sql<number>`count(*) filter (where employees.status = 'active' and not exists (select 1 from sign_in_attempts a where a.employee_id = employees.id and a.outcome = 'allowed'))::int`,
        primary: sql<number>`count(*) filter (where ${employees.status} = 'active' and ${employees.timezone} = ${region.defaultTimezone})::int`,
      })
      .from(employees)
      .where(isNull(employees.archivedAt)),
    db
      .select({ n: sql<number>`count(distinct ${signInAttempts.employeeId})::int` })
      .from(signInAttempts)
      .innerJoin(employees, eq(employees.id, signInAttempts.employeeId))
      .where(and(eq(signInAttempts.outcome, "allowed"), gte(signInAttempts.createdAt, weekAgo), eq(employees.status, "active"))),
    db
      .select({ id: signInAttempts.id, email: signInAttempts.email, reason: signInAttempts.reason, method: signInAttempts.method, createdAt: signInAttempts.createdAt })
      .from(signInAttempts)
      .where(and(eq(signInAttempts.outcome, "denied"), gte(signInAttempts.createdAt, weekAgo)))
      .orderBy(desc(signInAttempts.createdAt))
      .limit(20),
    db
      .select({ role: employees.role, n: sql<number>`count(*)::int` })
      .from(employees)
      .where(and(eq(employees.status, "active"), isNull(employees.archivedAt)))
      .groupBy(employees.role),
  ]);
  return {
    active: counts?.active ?? 0,
    inactive: counts?.inactive ?? 0,
    neverSignedIn: counts?.neverSignedIn ?? 0,
    /** Active people working in the primary office zone, and that zone's city. */
    inPrimaryZone: counts?.primary ?? 0,
    primaryCity: cityOf(region.defaultTimezone),
    signedInThisWeek: active7d?.n ?? 0,
    denied: denied.slice(0, 3),
    deniedCount: denied.length,
    roles: Object.fromEntries(roles.map((r) => [r.role, r.n])) as Partial<Record<Actor["role"], number>>,
  };
}

/** Audit log highlights: volume, sensitive reads and denials this week, and the latest sensitive events. */
export async function auditHighlights(actor: Actor) {
  authorize(actor, "audit.read");
  const [summary, sensitive, denied] = await Promise.all([
    auditSummary(actor),
    queryAuditLog(actor, { sensitivity: "sensitive" }, { limit: 6 }),
    queryAuditLog(actor, { outcome: "denied" }, { limit: 3 }),
  ]);
  const events = [...sensitive.rows, ...denied.rows]
    .filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)
    .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
    .slice(0, 6);
  return { summary, events };
}
