import type { ReactNode } from "react";
import { Ban, Banknote, Bell, Clock, FileText, Inbox, ListChecks, Plane, Radar, ReceiptText, ShieldAlert, Sparkles, UserCheck, Users, type LucideIcon } from "lucide-react";
import type { Actor } from "@/platform/authz/actor";
import { can } from "@/platform/authz/policy";
import { money } from "@/platform/money";
import { unreadCount } from "@/platform/notifications";
import { StatCard, type StatTrend } from "@/components/shell/stat-card";
import { MoneyText } from "@/components/shell/money-text";
import { myItemsDigest } from "@/modules/tasks/service";
import { getMyDay, getWorkingNow } from "@/modules/attendance/service";
import { openTeamBlockers } from "@/modules/eod/service";
import { getInbox } from "@/modules/approvals-ui/service";
import { formatMicros } from "@/modules/ai/types";
import { aiSpend, auditHighlights, financePulse, peopleAccess, specPipeline, teamWeek } from "../service";
import type { DashboardViewId } from "../views";

/**
 * KPI tiles (DIRECTION-V2 §2.7): the second band of every dashboard view, after "Needs your
 * attention" and before the charts and lists. Each tile is a big tabular number, a label, a
 * delta or a hint, and a sparkline where a series exists. Reads only existing, already-authorized
 * service functions; any source the actor can't read (or that fails) simply drops its tile.
 */
interface Kpi {
  key: string;
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  hint?: ReactNode;
  trend?: StatTrend;
  href?: string;
  attention?: boolean;
  spark?: number[];
  sparkLabel?: string;
}

async function settle<T>(p: Promise<T> | (() => Promise<T>)): Promise<T | null> {
  try {
    return await (typeof p === "function" ? p() : p);
  } catch {
    return null;
  }
}

const hm = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;

function pct(now: number, before: number | null | undefined): StatTrend | undefined {
  if (!before) return undefined;
  const d = Math.round(((now - before) / before) * 100);
  return { direction: d > 0 ? "up" : d < 0 ? "down" : "flat", label: `${Math.abs(d)}% vs last month` };
}

async function dayKpis(actor: Actor): Promise<Kpi[]> {
  const [day, items, unread] = await Promise.all([
    can(actor, "attendance.self") ? settle(() => getMyDay(actor)) : null,
    can(actor, "tasks.self") ? settle(() => myItemsDigest(actor, 0)) : null,
    settle(() => unreadCount(actor)),
  ]);
  const out: Kpi[] = [];
  if (day) out.push({ key: "worked", label: "Worked today", value: hm(day.workedMinutesToday), icon: Clock, hint: day.open ? "clocked in now" : "not clocked in", href: "/attendance" });
  if (items) out.push({ key: "items", label: "Open action items", value: items.open, icon: ListChecks, hint: items.overdue ? `${items.overdue} overdue` : `${items.dueToday} due today`, attention: items.overdue > 0, href: "/tasks" });
  if (items && items.blocked) out.push({ key: "blocked", label: "Blocked items", value: items.blocked, icon: Ban, hint: "waiting on someone", attention: true, href: "/tasks" });
  if (unread !== null) out.push({ key: "unread", label: "Unread updates", value: unread, icon: Bell, hint: unread ? "in your inbox" : "all read", href: "/notifications" });
  return out;
}

async function teamKpis(actor: Actor): Promise<Kpi[]> {
  const [now, week, blockers, inbox] = await Promise.all([
    can(actor, "attendance.team.read") ? settle(() => getWorkingNow(actor)) : null,
    can(actor, "leave.self") ? settle(() => teamWeek(actor)) : null,
    can(actor, "eod.team.read") ? settle(() => openTeamBlockers(actor)) : null,
    settle(() => getInbox(actor)),
  ]);
  const out: Kpi[] = [];
  if (now) {
    const working = now.filter((r) => r.state === "working").length;
    const onBreak = now.filter((r) => r.state === "on_break").length;
    out.push({ key: "working", label: "Working now", value: working, icon: Radar, hint: `${onBreak} on a break · ${now.length} in view`, href: "/team/now" });
  }
  if (week) out.push({ key: "out", label: "Out this week", value: week.outCount, icon: Plane, hint: "on leave in the next 7 days", href: "/leave/calendar" });
  if (blockers) out.push({ key: "blockers", label: "Open blockers", value: blockers.length, icon: Ban, hint: blockers.length ? "from EOD reports" : "nothing blocked", attention: blockers.length > 0, href: "/eod/team" });
  if (inbox) out.push({ key: "approvals", label: "Approvals waiting", value: inbox.length, icon: Inbox, hint: inbox.length ? "your decision" : "inbox clear", attention: inbox.length > 0, href: "/approvals" });
  return out;
}

async function financeKpis(actor: Actor): Promise<Kpi[]> {
  if (!can(actor, "finance.view")) return [];
  const p = await settle(() => financePulse(actor));
  if (!p) return [];
  const months = p.months;
  return [
    {
      key: "payroll",
      label: "Payroll, last run",
      value: <MoneyText showCode value={money(p.lastPayroll?.payrollUsd ?? 0, p.currency)} />,
      icon: Banknote,
      hint: `gross, ${p.currency}`,
      spark: months.map((m) => m.payrollUsd),
      sparkLabel: "Payroll over the last six months",
      href: "/payroll",
    },
    {
      key: "expenses",
      label: "Expenses this month",
      value: <MoneyText showCode value={money(p.current.expensesUsd, p.currency)} />,
      icon: ReceiptText,
      trend: pct(p.current.expensesUsd, p.previous?.expensesUsd) && { ...pct(p.current.expensesUsd, p.previous?.expensesUsd)!, good: p.current.expensesUsd <= (p.previous?.expensesUsd ?? 0) },
      spark: months.map((m) => m.expensesUsd),
      sparkLabel: "Expenses over the last six months",
      href: "/finance/expenses",
    },
    { key: "pending", label: "Expenses to approve", value: p.pendingApprovals, icon: Inbox, hint: p.pendingApprovals ? "waiting in the inbox" : "none waiting", attention: p.pendingApprovals > 0, href: "/approvals" },
  ];
}

async function pipelineKpis(actor: Actor): Promise<Kpi[]> {
  const [specs, ai] = await Promise.all([can(actor, "specs.read") ? settle(() => specPipeline(actor, { limit: 1 })) : null, can(actor, "ai.manage") ? settle(() => aiSpend(actor)) : null]);
  const out: Kpi[] = [];
  if (specs) {
    out.push({ key: "specs", label: "Specifications", value: specs.total, icon: FileText, hint: `${specs.counts.baselined} baselined`, href: "/specs" });
    out.push({ key: "review", label: "In review", value: specs.counts.inReview, icon: UserCheck, hint: `${specs.counts.awaitingBaseline} awaiting baseline`, href: "/reviews" });
    out.push({ key: "questions", label: "Open questions", value: specs.counts.openQuestions, icon: ShieldAlert, hint: `${specs.counts.blockingQuestions} blocking`, attention: specs.counts.blockingQuestions > 0, href: "/specs" });
  }
  if (ai) out.push({ key: "ai", label: "AI spend this month", value: formatMicros(ai.spent), icon: Sparkles, hint: ai.budget.monthlyBudgetMicros > 0 ? `of ${formatMicros(ai.budget.monthlyBudgetMicros)} budget` : `${ai.calls} calls`, href: "/admin/ai" });
  return out;
}

async function companyKpis(actor: Actor): Promise<Kpi[]> {
  const [people, audit, ai] = await Promise.all([
    can(actor, "audit.read") ? settle(() => peopleAccess(actor)) : null,
    can(actor, "audit.read") ? settle(() => auditHighlights(actor)) : null,
    can(actor, "ai.manage") ? settle(() => aiSpend(actor)) : null,
  ]);
  const out: Kpi[] = [];
  if (people) {
    out.push({ key: "active", label: "Active people", value: people.active, icon: Users, hint: `${people.inPrimaryZone} in ${people.primaryCity} · ${people.active - people.inPrimaryZone} elsewhere`, href: "/people" });
    out.push({ key: "signed-in", label: "Signed in this week", value: people.signedInThisWeek, icon: UserCheck, hint: people.active ? `${Math.round((people.signedInThisWeek / people.active) * 100)}% of active people` : undefined });
  }
  if (audit) out.push({ key: "refused", label: "Refused access, 7 days", value: audit.summary.denied7d, icon: ShieldAlert, hint: `${audit.summary.sensitive7d} sensitive events`, attention: audit.summary.denied7d > 0, href: "/admin/audit?outcome=denied" });
  if (ai) out.push({ key: "ai", label: "AI spend this month", value: formatMicros(ai.spent), icon: Sparkles, hint: ai.budget.monthlyBudgetMicros > 0 ? `of ${formatMicros(ai.budget.monthlyBudgetMicros)} budget` : `${ai.calls} calls`, href: "/admin/ai" });
  return out;
}

const BY_VIEW: Record<DashboardViewId, (a: Actor) => Promise<Kpi[]>> = {
  day: dayKpis,
  team: teamKpis,
  finance: financeKpis,
  pipeline: pipelineKpis,
  company: companyKpis,
};

export async function KpiRow({ actor, view }: { actor: Actor; view: DashboardViewId }) {
  const kpis = (await settle(() => BY_VIEW[view](actor))) ?? [];
  if (kpis.length === 0) return null;
  const cols = kpis.length >= 4 ? "xl:grid-cols-4" : kpis.length === 3 ? "lg:grid-cols-3" : "";
  return (
    <section aria-label="Key figures" className={`grid grid-cols-2 gap-3 md:gap-4 ${cols}`}>
      {kpis.slice(0, 4).map((k) => (
        <StatCard
          key={k.key}
          variant="tile"
          label={k.label}
          value={k.value}
          icon={k.icon}
          hint={k.hint}
          trend={k.trend}
          href={k.href}
          tone={k.attention ? "attention" : "default"}
          spark={k.spark}
          sparkLabel={k.sparkLabel}
        />
      ))}
    </section>
  );
}

export function KpiRowSkeleton() {
  return (
    <div aria-hidden className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="slab p-5">
          <span className="kw-bar w-28" />
          <span className="kw-bar mt-4 h-7 w-20" />
          <span className="kw-bar mt-3 w-32" />
        </div>
      ))}
    </div>
  );
}
