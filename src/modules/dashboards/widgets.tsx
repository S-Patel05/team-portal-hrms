import { CalendarDays, Circle, CircleCheck, Eye, ShieldX, TriangleAlert } from "lucide-react";
import { isoListDay } from "./format";
import { cache } from "react";
import Link from "next/link";
import type { DashboardWidget } from "@/platform/dashboard";
import type { Actor } from "@/platform/authz/actor";
import { money } from "@/platform/money";
import { ROLE_LABELS, ROLES } from "@/platform/authz/permissions";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatCard } from "@/components/shell/stat-card";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { MoneyText } from "@/components/shell/money-text";
import { DateTimeText } from "@/components/shell/date-time-text";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getInbox } from "@/modules/approvals-ui/service";
import { humanizeAction } from "./labels";
import { CostChart } from "./components/cost-chart";
import { ApproveNow } from "./components/approve-now";
import { RUN_STATUS_LABEL, RUN_STATUS_TONE } from "@/modules/payroll/components/format";
import { formatMicros } from "@/modules/ai/types";
import { aiSpend, auditHighlights, financePulse, peopleAccess, remittanceState, specPipeline, teamWeek, type SpecPipelineRow } from "./service";
import { FigureCell, FigureStrip, Meter, NoticeRow, Stepper } from "./components/bits";
import { myRequestsWidget } from "./my-requests-widget";

/**
 * Widgets the role dashboards needed that no module exported (PLAT-08). They follow the
 * same contract as module widgets and are placed by `views.ts`. Every widget is one slab
 * (WidgetFrame) holding ledger rows, figure rows, a stepper or one chart; state is always a
 * glyph plus a word; the only orange on the team view is the first approval's Approve.
 * Owner: DASHBOARDS.
 */

// One finance read per request, shared by the trend and expense-mix widgets.
const pulseFor = cache((actor: Actor) => financePulse(actor));

const monthName = (m: string, style: "short" | "long" = "long") => {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1)));
};

const shortDate = (iso: string) => isoListDay(iso);

function pctChange(now: number, before: number | undefined | null) {
  if (!before) return null;
  return Math.round(((now - before) / before) * 100);
}

const trend = (delta: number | null, against: string): { direction: "up" | "down" | "flat"; label: string } | undefined =>
  delta === null ? undefined : { direction: delta > 0 ? "up" : delta < 0 ? "down" : "flat", label: `${Math.abs(delta)}% on ${against}` };

const RUN_STEPS = ["draft", "in_review", "approved", "funded", "disbursing", "reconciled", "published", "closed"] as const;

const STAGE_LABEL: Record<SpecPipelineRow["stage"], string> = { in_review: "In review", change_request: "Change request", draft: "Draft", baselined: "Agreed" };
const STAGE_TONE: Record<SpecPipelineRow["stage"], "warning" | "info" | "neutral" | "success"> = { in_review: "warning", change_request: "info", draft: "neutral", baselined: "success" };

const DENIAL_REASON: Record<string, string> = {
  not_provisioned: "No employee record for this address",
  wrong_domain: "Not a company Google account",
  hd_mismatch: "Not a company Google account",
  email_unverified: "Google email not verified",
  inactive: "Access was deactivated",
  sub_mismatch: "Different Google account than the one on file",
};
const denialText = (reason: string) => DENIAL_REASON[reason] ?? reason.replace(/[_-]/g, " ");

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export const widgets: DashboardWidget[] = [
  myRequestsWidget,
  // ================================================================ team
  {
    id: "dashboards.approvals",
    title: "Waiting on you",
    order: 115,
    size: "sm",
    roles: ["team_lead", "manager", "admin", "super_admin"],
    async render({ actor }) {
      const inbox = [...(await getInbox(actor))].reverse(); // oldest first: the one that has waited longest is decided first
      return (
        <WidgetFrame title="Waiting on you" count={inbox.length ? n(inbox.length, "request") : undefined} more={{ href: "/approvals", label: inbox.length > 5 ? `All ${inbox.length}` : "Inbox" }}>
          {inbox.length === 0 ? (
            <EmptyState compact piece="node" title="Nothing waiting on you." description="Leave requests, corrections and expenses from your team land here, and you’ll get a notification." />
          ) : (
            <Ledger>
              {inbox.slice(0, 5).map((r, i) => (
                <LedgerRow
                  key={r.id}
                  lines={2}
                  label={
                    <span className="flex min-w-0 items-center gap-3">
                      <UserAvatar name={r.requesterName} src={r.requesterPhotoUrl} size="sm" />
                      <span className="min-w-0">
                        <Link href={`/approvals?request=${r.id}`} className="block truncate rounded-xs text-body text-ink fine:hover:underline">
                          {r.title}
                        </Link>
                        <span className="block truncate text-cell text-ink-muted">
                          {r.typeLabel} · {r.requesterName}
                          {r.viaDelegationForName ? ` · covering ${r.viaDelegationForName}` : ""} · <DateTimeText value={r.createdAt} timeZone={actor.timezone} format="relative" />
                        </span>
                      </span>
                    </span>
                  }
                  action={
                    i === 0 ? (
                      <ApproveNow requestId={r.id} requesterName={r.requesterName} href={`/approvals?request=${r.id}`} readOnly={actor.readOnly} />
                    ) : (
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/approvals?request=${r.id}`}>Review</Link>
                      </Button>
                    )
                  }
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
  {
    id: "dashboards.team-week",
    title: "Leave, next seven days",
    order: 150,
    size: "lg",
    permission: "leave.self",
    async render({ actor }) {
      const { days, outCount } = await teamWeek(actor);
      return (
        <WidgetFrame title="Leave, next seven days" description={outCount ? n(outCount, "person", "people") + " out" : "nobody out"} more={{ href: "/leave/calendar", label: "Calendar" }}>
          <Ledger>
            {days.map((d) => {
              const dt = new Date(`${d.date}T12:00:00Z`);
              const dayLabel = isoListDay(dt.toISOString());
              const quiet = d.isWeekend && !d.holiday && d.people.length === 0;
              return (
                <div key={d.date} className={cn("ledger-row grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]", d.people.length > 1 && "ledger-row--two py-2")}>
                  <span className={cn("tabular text-cell", d.isToday ? "font-medium text-ink" : quiet ? "text-ink-muted" : "text-ink-muted")}>{d.isToday ? `Today · ${dayLabel.slice(4)}` : dayLabel}</span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                    {d.holiday && (
                      <span className="inline-flex items-center gap-1.5 text-cell text-ink">
                        <CalendarDays className="size-4 shrink-0 text-ink-subtle" aria-hidden />
                        {d.holiday.name}
                        {d.holiday.provisional && <span className="text-ink-muted"> · provisional</span>}
                      </span>
                    )}
                    {d.people.map((p) => (
                      <span key={p.id} className="inline-flex min-w-0 items-center gap-2 text-cell">
                        <UserAvatar name={p.name} src={p.image} size="xs" />
                        <span className="truncate text-ink">{p.name}</span>
                        <span className="truncate text-ink-muted">
                          {p.typeName ?? "Out"}
                          {p.half ? " · half day" : ""}
                        </span>
                      </span>
                    ))}
                    {!d.holiday && d.people.length === 0 && <span className={cn("text-cell", quiet ? "text-ink-muted" : "text-ink-muted")}>{d.isWeekend ? "Weekend" : "Everyone in"}</span>}
                  </span>
                </div>
              );
            })}
          </Ledger>
        </WidgetFrame>
      );
    },
  },

  // ================================================================ finance
  {
    id: "dashboards.finance-trend",
    title: "Cost, six months",
    order: 155,
    size: "lg",
    permission: "finance.view",
    async render({ actor }) {
      const p = await pulseFor(actor);
      const beforePayroll = p.lastPayroll ? p.months[p.months.indexOf(p.lastPayroll) - 1] : undefined;
      const payrollDelta = p.lastPayroll ? pctChange(p.lastPayroll.payrollUsd, beforePayroll?.payrollUsd) : null;
      const expDelta = pctChange(p.current.expensesUsd, p.previous?.expensesUsd);
      const hasData = p.months.some((m) => m.payrollUsd || m.expensesUsd);
      const total = p.totals.payrollUsd + p.totals.expensesUsd + p.totals.feesUsd;
      return (
        <WidgetFrame title="Cost, six months" description={`${monthName(p.range.from, "short")} to ${monthName(p.range.to, "short")} · ${p.currency}`} more={{ href: "/finance", label: "Finance" }}>
          <Ledger>
            <StatCard label={p.lastPayroll ? `Payroll, ${monthName(p.lastPayroll.month, "short")}` : "Payroll"} hint={`gross, ${p.currency}`} value={<MoneyText showCode value={money(p.lastPayroll?.payrollUsd ?? 0, p.currency)} />} trend={trend(payrollDelta, beforePayroll ? monthName(beforePayroll.month, "short") : "the month before")} />
            <StatCard label={`Expenses, ${monthName(p.current.month, "short")}`} hint="so far this month" value={<MoneyText showCode value={money(p.current.expensesUsd, p.currency)} />} trend={trend(expDelta, p.previous ? monthName(p.previous.month, "short") : "last month")} />
            <StatCard label="Six-month total" hint={p.totals.feesUsd ? "payroll, expenses and transfer fees" : "payroll and expenses"} value={<MoneyText showCode value={money(total, p.currency)} />} />
            <StatCard label="Expenses to approve" hint={p.pendingApprovals ? "waiting in the inbox" : "none waiting"} value={p.pendingApprovals} href={p.pendingApprovals ? "/approvals" : undefined} tone={p.pendingApprovals ? "attention" : "default"} />
          </Ledger>
          <div className="mt-5">
            {hasData ? (
              <>
                <p className="mb-3 text-cell text-ink-muted">Payroll and expenses together, month by month. Hover or tab to a bar for its figures.</p>
                <CostChart months={p.months} currency={p.currency} />
              </>
            ) : (
              <EmptyState
                compact
                piece="upper"
                title="No costs recorded yet."
                description="Approved payroll runs and recorded expenses build this chart month by month."
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href="/finance/expenses">Record an expense</Link>
                  </Button>
                }
              />
            )}
          </div>
        </WidgetFrame>
      );
    },
  },
  {
    id: "dashboards.remittance",
    title: "Sending salaries",
    order: 156,
    size: "lg",
    permission: "payroll.prepare",
    async render({ actor }) {
      const s = await remittanceState(actor);
      if (!s.run || !s.evidence) {
        return (
          <WidgetFrame title="Sending salaries" flush>
            <EmptyState
              compact
              piece="upper"
              title="No payroll runs yet."
              description="Create this month’s run from Payroll; the money sent and each transfer to people are tracked here."
              action={
                <Button asChild variant="outline" size="sm">
                  <Link href="/payroll">Go to Payroll</Link>
                </Button>
              }
            />
          </WidgetFrame>
        );
      }
      const { run, evidence: e } = s;
      const rem = e.activeRemittance;
      const gates = e.reconciliation.gates;
      const passed = gates.filter((g) => g.ok).length;
      const problemsHere = s.discrepancies.filter((d) => d.runId === run.id);
      const problemsElsewhere = s.discrepancies.filter((d) => d.runId !== run.id);
      const at = RUN_STEPS.indexOf(run.status as (typeof RUN_STEPS)[number]);
      return (
        <WidgetFrame
          title="Sending salaries"
          description={
            <span className="inline-flex items-center gap-2">
              <Link href={`/payroll/runs/${run.id}`} className="rounded-xs text-ink fine:hover:underline">
                {run.periodLabel}
              </Link>
              <StatusBadge tone={RUN_STATUS_TONE[run.status]}>{RUN_STATUS_LABEL[run.status]}</StatusBadge>
            </span>
          }
          more={{ href: `/payroll/runs/${run.id}?tab=remittance`, label: "Open run" }}
        >
          <Stepper stages={RUN_STEPS.map((k) => ({ key: k, label: RUN_STATUS_LABEL[k] }))} current={Math.max(0, at)} className="mb-5" />
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
            <div>
              <h3 className="text-ui text-ink">Owner’s remittance</h3>
              <Ledger className="mt-1">
                {rem ? (
                  <>
                    <LedgerRow label="Sent" value={<MoneyText showCode value={rem.usdSent} />} meta={shortDate(rem.sentOn)} lines={2} />
                    <LedgerRow label="Received" value={<MoneyText showCode value={rem.pkrReceived} />} meta={shortDate(rem.receivedOn)} lines={2} />
                    <LedgerRow label="Effective rate" value={<span className="tabular">{rem.effectiveRate}</span>} meta={`${rem.pkrReceived.currency} per ${rem.usdSent.currency}`} lines={2} />
                  </>
                ) : (
                  <LedgerRow
                    label={<span className="text-ink-muted">{["draft", "in_review"].includes(run.status) ? "Comes after the run is approved." : "Not recorded yet. Add it with the bank’s proof when the money lands."}</span>}
                  />
                )}
                {!rem && s.previous && (
                  <LedgerRow
                    lines={2}
                    label={
                      <Link href={`/payroll/runs/${s.previous.run.id}?tab=reconciliation`} className="rounded-xs text-ink fine:hover:underline">
                        Last run, {s.previous.run.periodLabel}
                      </Link>
                    }
                    meta={`${s.previous.signedOff ? "signed off" : (RUN_STATUS_LABEL[s.previous.run.status] ?? "").toLowerCase()} at ${s.previous.run.effectiveRate}${s.previous.closing ? " · closing float carried" : ""}`}
                    value={s.previous.closing ? <MoneyText showCode value={s.previous.closing} /> : undefined}
                  />
                )}
              </Ledger>
              <h3 className="mt-5 text-ui text-ink">Transfers to employees</h3>
              <Ledger className="mt-1">
                <div className="ledger-row ledger-row--two">
                  <span className="min-w-0">
                    <span className="block text-body text-ink-muted">Paid</span>
                    <Meter value={s.paid} max={run.employees} className="mt-1.5 max-w-56" />
                  </span>
                  <span className="tabular text-right text-body text-ink">
                    {s.paid} <span className="text-ink-muted">of {run.employees}</span>
                  </span>
                </div>
                <LedgerRow label="Disbursed" value={s.paid ? <MoneyText showCode value={run.pkrDisbursed} /> : <span className="text-ink-muted">{rem ? "nothing yet" : "after the remittance"}</span>} />
                {problemsHere.length + problemsElsewhere.length > 0 && (
                  <NoticeRow tone="bad" href={`/payroll/runs/${(problemsHere[0] ?? problemsElsewhere[0]).runId}?tab=transfers`} action={<span className="text-ink-muted">Open →</span>}>
                    {problemsHere.length > 0
                      ? `${n(problemsHere.length, "transfer problem")} reported on this run · ${problemsHere[0].employeeName}`
                      : `${n(problemsElsewhere.length, "unresolved transfer problem")} from ${monthName(problemsElsewhere[0].periodMonth.slice(0, 7))} · ${problemsElsewhere[0].employeeName}`}
                  </NoticeRow>
                )}
              </Ledger>
            </div>
            <div>
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-ui text-ink">Reconciliation</h3>
                <span className="tabular text-cell text-ink-muted">{e.reconciliation.signedOff ? "Signed off" : rem ? `${passed} of ${gates.length} checks pass` : "Not started"}</span>
              </div>
              {!rem ? (
                <p className="mt-2 text-body text-ink-muted">The five checks open once the money in is recorded.</p>
              ) : (
                <Ledger className="mt-1">
                  {gates.map((g) => (
                    <div key={g.key} className="ledger-row">
                      <span className="flex min-w-0 items-center gap-2.5">
                        {g.ok ? <CircleCheck role="img" aria-label="Passes" className="size-4 shrink-0 text-ok" /> : <Circle role="img" aria-label="Not yet" className="size-4 shrink-0 text-ink-subtle" />}
                        <span className="min-w-0 truncate text-body text-ink">
                          {g.label}
                          {g.detail && <span className="text-ink-muted"> · {g.detail}</span>}
                        </span>
                      </span>
                    </div>
                  ))}
                  {e.reconciliation.closing && <LedgerRow label={`Closing ${e.reconciliation.closing.currency} float`} value={<MoneyText showCode value={e.reconciliation.closing} />} />}
                </Ledger>
              )}
            </div>
          </div>
        </WidgetFrame>
      );
    },
  },
  {
    id: "dashboards.expense-mix",
    title: "Where expenses went",
    order: 157,
    size: "sm",
    permission: "finance.view",
    async render({ actor }) {
      const p = await pulseFor(actor);
      const max = Math.max(1, ...p.byCategory.map((c) => c.usd));
      return (
        <WidgetFrame title="Where expenses went" description={`six months · ${p.currency}`} more={{ href: "/finance/expenses", label: "Expenses" }}>
          {p.byCategory.length === 0 ? (
            <EmptyState compact piece="upper" title="No approved expenses in this period." description="Categories appear here as expenses are approved." />
          ) : (
            <Ledger>
              {p.byCategory.map((c) => (
                <div key={c.name} className="ledger-row ledger-row--two">
                  <span className="min-w-0">
                    <span className="block truncate text-body text-ink">{c.name}</span>
                    <Meter value={c.usd} max={max} className="mt-1.5 max-w-64" />
                  </span>
                  <span className="text-right">
                    <MoneyText showCode value={money(c.usd, p.currency)} compact={c.usd >= 100_000} className="block" />
                    <span className="tabular block text-cell text-ink-muted">{p.categoryTotalUsd ? Math.round((c.usd / p.categoryTotalUsd) * 100) : 0}%</span>
                  </span>
                </div>
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },

  // ================================================================ pipeline
  {
    id: "dashboards.spec-pipeline",
    title: "Specifications on the way to agreement",
    order: 405,
    size: "lg",
    permission: "projects.manage",
    async render({ actor }) {
      const s = await specPipeline(actor);
      return (
        <WidgetFrame title="Specifications on the way to agreement" count={n(s.total, "active spec")} more={{ href: "/specs", label: "All specs" }}>
          <FigureStrip aria-label="Specifications by stage">
            <FigureCell label="In review" value={s.counts.inReview} note="reviewers assigned" />
            <FigureCell label="Waiting to be agreed" value={s.counts.awaitingBaseline} note="draft or change request" current={s.counts.awaitingBaseline > 0} />
            <FigureCell label="Open questions" value={s.counts.openQuestions} note={s.counts.blockingQuestions ? `${s.counts.blockingQuestions} blocking` : "none blocking"} />
            <FigureCell label="Agreed" value={s.counts.baselined} note="no open change request" />
          </FigureStrip>
          {s.rows.length === 0 ? (
            <EmptyState
              compact
              piece="lower"
              className="mt-4"
              title="No specs yet."
              description="Specs written for client projects show here with their review, questions and agreed version."
              action={
                <Button asChild variant="outline" size="sm">
                  <Link href="/clients">Open a project</Link>
                </Button>
              }
            />
          ) : (
            <div className="-mx-5 mt-1 overflow-x-auto px-5 max-md:-mx-4 max-md:px-4">
              <table className="w-full min-w-[32rem] table-fixed text-cell">
                <caption className="sr-only">Specifications by stage</caption>
                <thead>
                  <tr className="border-b border-line-strong text-left text-micro font-medium text-ink-muted">
                    <th scope="col" className="h-8 pr-3 font-medium">
                      Specification
                    </th>
                    <th scope="col" className="h-8 w-36 px-3 font-medium">
                      Stage
                    </th>
                    <th scope="col" className="h-8 w-28 px-3 text-right font-medium">
                      Questions
                    </th>
                    <th scope="col" className="h-8 w-28 pl-3 text-right font-medium">
                      Updated
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((r) => (
                    <tr key={r.id} className="h-8 border-b border-line transition-colors duration-(--dur-ui) ease-out last:border-0 fine:hover:bg-wash">
                      <td className="pr-3">
                        <Link href={`/projects/${r.projectId}/specs/${r.id}`} className="block truncate rounded-xs text-ink fine:hover:underline">
                          {r.title}
                        </Link>
                        <span className="block truncate text-micro font-normal text-ink-muted">
                          {r.docCode}
                          {r.clientName ? ` · ${r.clientName}` : ""}
                        </span>
                      </td>
                      <td className="px-3 whitespace-nowrap">
                        <StatusBadge tone={STAGE_TONE[r.stage]}>{r.stage === "change_request" && r.crKey ? r.crKey : r.stage === "baselined" && r.baselineLabel ? r.baselineLabel : STAGE_LABEL[r.stage]}</StatusBadge>
                      </td>
                      <td className="tabular px-3 text-right whitespace-nowrap">
                        {r.openQuestions === 0 ? (
                          <span className="text-ink-muted">0</span>
                        ) : (
                          <Link href={`/projects/${r.projectId}/specs/${r.id}/questions`} className="rounded-xs text-ink fine:hover:underline">
                            {r.openQuestions}
                            {r.blockingQuestions > 0 && <span className="text-bad"> · {r.blockingQuestions} blocking</span>}
                          </Link>
                        )}
                      </td>
                      <td className="pl-3 text-right whitespace-nowrap text-ink-muted">
                        <DateTimeText value={r.updatedAt} timeZone={actor.timezone} format="relative" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </WidgetFrame>
      );
    },
  },

  // ================================================================ company
  {
    id: "dashboards.ai-spend",
    title: "AI spend this month",
    order: 410,
    size: "sm",
    permission: "ai.manage",
    async render({ actor }) {
      const s = await aiSpend(actor);
      const budget = s.budget.monthlyBudgetMicros;
      const pct = budget > 0 ? (s.spent / budget) * 100 : 0;
      const over = budget > 0 && s.projected !== null && s.projected > budget;
      const warn = budget > 0 && pct >= s.budget.warnAtPercent;
      return (
        <WidgetFrame title="AI spend this month" description={`${monthName(s.month, "short")} · ${n(s.calls, "call")}${s.failedCalls ? `, ${s.failedCalls} failed` : ""}`} more={{ href: "/admin/ai", label: "AI & vault" }}>
          <p className="flex items-baseline gap-2">
            <span className="kw-figure-sm text-ink">{formatMicros(s.spent)}</span>
            {budget > 0 && <span className="tabular text-cell text-ink-muted">of {formatMicros(budget)}</span>}
          </p>
          {budget > 0 && (
            <>
              <Meter value={s.spent} max={budget} className="mt-3" />
              <p className={cn("mt-2 flex items-center gap-2 text-cell", over || warn ? "text-warn" : "text-ink-muted")}>
                {(over || warn) && <TriangleAlert aria-hidden className="size-4 shrink-0" />}
                {s.projected === null ? "Too early in the month to project." : over ? `On pace for ${formatMicros(s.projected)}, over budget.` : `On pace for ${formatMicros(s.projected)} by month end.`}
              </p>
            </>
          )}
          <Ledger className="mt-4 border-t border-line">
            {s.tasks.length > 0 ? (
              s.tasks.slice(0, 5).map((t) => <LedgerRow key={t.key} label={t.label} value={formatMicros(t.micros)} />)
            ) : (
              <LedgerRow label={<span className="text-ink-muted">No AI calls yet this month.</span>} />
            )}
          </Ledger>
        </WidgetFrame>
      );
    },
  },
  {
    id: "dashboards.people-access",
    title: "People and access",
    order: 420,
    size: "lg",
    permission: "audit.read",
    async render({ actor }) {
      const p = await peopleAccess(actor);
      const roleLine = [...ROLES]
        .reverse()
        .filter((r) => p.roles[r])
        .map((r) => `${p.roles[r]} ${ROLE_LABELS[r]}${p.roles[r]! > 1 && r !== "super_admin" ? "s" : ""}`)
        .join(" · ");
      return (
        <WidgetFrame title="People and access" description={roleLine || undefined} more={{ href: "/admin/access", label: "Access" }}>
          <Ledger>
            <StatCard label="Active people" hint={`${p.inPrimaryZone} in ${p.primaryCity}, ${p.active - p.inPrimaryZone} elsewhere`} value={p.active} href="/people" />
            <StatCard label="Signed in this week" hint={p.active ? `${Math.round((p.signedInThisWeek / p.active) * 100)}% of active people` : undefined} value={p.signedInThisWeek} />
            <StatCard label="Never signed in" hint={p.neverSignedIn ? "provisioned, not yet used" : "everyone is in"} value={p.neverSignedIn} tone={p.neverSignedIn ? "attention" : "default"} href="/people" />
            <StatCard label="Deactivated" hint="record kept, no access" value={p.inactive} />
          </Ledger>
          <div className="mt-5 flex items-baseline justify-between gap-3">
            <h3 className="text-ui text-ink">Sign-ins turned away this week</h3>
            <span className="tabular text-cell text-ink-muted">{p.deniedCount}</span>
          </div>
          {p.denied.length === 0 ? (
            <p className="mt-1.5 flex items-center gap-2 text-body text-ink-muted">
              <CircleCheck aria-hidden className="size-4 shrink-0 text-ok" />
              None. Only provisioned company accounts reached the portal.
            </p>
          ) : (
            <Ledger className="mt-1">
              {p.denied.map((d) => (
                <LedgerRow
                  key={d.id}
                  lines={2}
                  label={
                    <span className="flex min-w-0 items-center gap-2.5">
                      <ShieldX role="img" aria-label="Refused" className="size-4 shrink-0 text-bad" />
                      <span className="truncate text-body text-ink">{d.email ?? "Unknown address"}</span>
                    </span>
                  }
                  meta={<span className="pl-6.5">{denialText(d.reason)}</span>}
                  value={<DateTimeText value={d.createdAt} timeZone={actor.timezone} format="relative" className="text-cell text-ink-muted" />}
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
  {
    id: "dashboards.audit-highlights",
    title: "Audit highlights",
    order: 430,
    size: "lg",
    permission: "audit.read",
    async render({ actor }) {
      const { summary, events } = await auditHighlights(actor);
      return (
        <WidgetFrame title="Audit highlights" description="sensitive reads and refusals, newest first" more={{ href: "/admin/audit", label: "Audit log" }}>
          <Ledger>
            <StatCard label="Events, last 24 hours" value={summary.last24h} href="/admin/audit" />
            <StatCard label="Sensitive, 7 days" hint="payouts, salaries, exports" value={summary.sensitive7d} href="/admin/audit" />
            <StatCard label="Refused, 7 days" hint="permission checks that said no" value={summary.denied7d} tone={summary.denied7d ? "attention" : "default"} href="/admin/audit?outcome=denied" />
          </Ledger>
          {events.length === 0 ? (
            <EmptyState compact piece="tick" className="mt-4" title="Nothing sensitive yet." description="Reveals of account numbers, salary reads, exports and refused actions appear here." />
          ) : (
            <Ledger className="mt-4 border-t border-line-strong">
              {events.map((ev) => (
                <div key={ev.id} className={cn("ledger-row", ev.impersonatorName && "ledger-row--two")}>
                  <span className="flex min-w-0 items-start gap-2.5">
                    {ev.outcome === "denied" ? <ShieldX role="img" aria-label="Refused" className="mt-0.5 size-4 shrink-0 text-bad" /> : <Eye role="img" aria-label="Sensitive" className="mt-0.5 size-4 shrink-0 text-info-ink" />}
                    <span className="min-w-0 text-body">
                      <span className="text-ink">{ev.actorName ?? "System"}</span>{" "}
                      <span className="text-ink-muted">
                        {ev.outcome === "denied" ? "was refused: " : ""}
                        {humanizeAction(ev.action)}
                        {ev.entityName ? ` · ${ev.entityName}` : ""}
                      </span>
                      {ev.impersonatorName && <span className="block text-cell text-ink-muted">while {ev.impersonatorName} was viewing as them</span>}
                    </span>
                  </span>
                  <DateTimeText value={ev.occurredAt} timeZone={actor.timezone} format="relative" className="shrink-0 text-cell text-ink-muted" />
                </div>
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
