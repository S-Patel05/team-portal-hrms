import Link from "next/link";
import { isoListDay } from "@/modules/dashboards/format";
import type { DashboardWidget } from "@/platform/dashboard";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { Ban, PenLine } from "lucide-react";
import { UserAvatar } from "@/components/shell/user-avatar";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { cityOf } from "@/components/shell/city";
import { myEodState, openTeamBlockers, teamDay } from "./service";
import { ResolveBlockerButton } from "./components/report-actions";

const fmtShort = (d: string) => isoListDay(d);
const hhmm = (d: Date | string, tz: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(typeof d === "string" ? new Date(d) : d);

/** Module "eod" dashboard widgets (async server components). Owner: WORK. */
export const widgets: DashboardWidget[] = [
  {
    id: "eod.today",
    title: "End-of-day report",
    order: 105,
    size: "sm",
    permission: "eod.self",
    roles: ["employee", "team_lead", "manager", "admin"],
    async render({ actor }) {
      const s = await myEodState(actor);
      const submitted = s.status === "submitted" || s.status === "reviewed";
      const href = s.reportId && submitted ? `/eod/reports/${s.reportId}` : "/eod";
      // The state in words, then the one sentence that says what happens next (DIRECTION.md §13.2).
      const line: { tone: StatusTone; word: string; note: string } = submitted
        ? { tone: "success", word: s.status === "reviewed" ? "Reviewed" : "Sent", note: s.submittedAt ? `Sent at ${hhmm(s.submittedAt, actor.timezone)}. Your lead sees it tonight.` : "Your lead sees it tonight." }
        : s.status === "draft"
          ? { tone: "warning", word: "Draft", note: "Saved. Finish it before you log off." }
          : s.isWorkingDay
            ? { tone: "neutral", word: "Not started", note: "It is prefilled from your items and hours, so it takes under a minute." }
            : { tone: "muted", word: "Not expected", note: "Not a working day." };
      return (
        <WidgetFrame title="End-of-day report" count={fmtShort(s.workDate)} more={submitted ? { href, label: "Open report" } : undefined}>
          <div className="space-y-2">
            <StatusBadge tone={line.tone}>{line.word}</StatusBadge>
            <p className="text-body text-ink-muted">{line.note}</p>
          </div>
          {!submitted && s.isWorkingDay && (
            <Button asChild className="mt-4">
              <Link href="/eod">
                <PenLine data-icon="inline-start" />
                {s.status === "draft" ? "Finish the report" : "Write the report"}
              </Link>
            </Button>
          )}
          {submitted && s.unreadComments > 0 && (
            <p className="mt-3 text-cell text-ink-muted">
              {s.unreadComments === 1 ? "One comment" : `${s.unreadComments} comments`} from your lead on it.
            </p>
          )}
          {(s.openBlockers > 0 || s.missingRecent.length > 0) && (
            <Ledger className="mt-4 border-t border-line">
              {s.openBlockers > 0 && (
                <LedgerRow
                  label={
                    <span className="inline-flex items-center gap-2 text-ink">
                      <Ban aria-hidden className="size-4 text-bad" />
                      {s.openBlockers === 1 ? "One blocker still open" : `${s.openBlockers} blockers still open`}
                    </span>
                  }
                  action={
                    <Button asChild variant="outline" size="sm">
                      <Link href="/eod">Open</Link>
                    </Button>
                  }
                />
              )}
              {s.missingRecent.map((d) => (
                <LedgerRow
                  key={d}
                  label={
                    <span className="inline-flex items-center gap-2 text-ink">
                      <StatusBadge tone="warning" size="sm">
                        Missing
                      </StatusBadge>
                      {fmtShort(d)}
                    </span>
                  }
                  action={
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/eod?date=${d}`}>Write it</Link>
                    </Button>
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
    id: "eod.team",
    title: "End-of-day reports",
    order: 130,
    size: "md",
    permission: "eod.team.read",
    roles: ["team_lead", "manager", "admin", "super_admin"],
    async render({ actor }) {
      const d = await teamDay(actor, {});
      const s = d.summary;
      const expected = d.rows.filter((r) => r.expected);
      const rank = (r: (typeof d.rows)[number]) => (r.report ? (r.report.openBlockers ? 0 : r.report.reviewedAt ? 3 : 2) : r.dueFrom && r.dueFrom > new Date() ? 4 : 1);
      const rows = [...expected].sort((a, b) => rank(a) - rank(b) || a.employee.name.localeCompare(b.employee.name)).slice(0, 8);
      return (
        <WidgetFrame title="End-of-day reports" description={d.isWorkingDay ? `${s.submitted} of ${s.expected} in${s.awaitingReview ? ` · ${s.awaitingReview} to review` : ""}` : "not a working day"} more={{ href: "/eod/team", label: expected.length > 8 ? `All ${expected.length}` : "Team reports" }}>
          {d.rows.length === 0 ? (
            <EmptyState compact piece="node" title="No team to review yet." description="Once people report to you or join a team you lead, their end-of-day reports land here." />
          ) : expected.length === 0 ? (
            <EmptyState compact piece="stem" title="Nothing expected today." description="On working days each report appears here as it is sent, blockers first." />
          ) : (
            <Ledger>
              {rows.map((r) => {
                const notDue = !r.report && r.dueFrom && r.dueFrom > new Date();
                const state: { tone: StatusTone; word: string } = r.report
                  ? r.report.openBlockers
                    ? { tone: "danger", word: r.report.openBlockers === 1 ? "1 blocker" : `${r.report.openBlockers} blockers` }
                    : r.report.reviewedAt
                      ? { tone: "success", word: "Reviewed" }
                      : { tone: "info", word: `Sent ${r.report.submittedAt ? hhmm(r.report.submittedAt, actor.timezone) : ""}${r.report.late ? " · late" : ""}` }
                  : notDue
                    ? { tone: "neutral", word: `Due from ${hhmm(r.dueFrom!, actor.timezone)}` }
                    : { tone: "warning", word: "Not sent" };
                return (
                  <LedgerRow
                    key={r.employee.id}
                    label={
                      <span className="flex min-w-0 items-center gap-3">
                        <UserAvatar name={r.employee.name} src={r.employee.image} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-body text-ink">{r.employee.name}</span>
                          {r.employee.timezone !== actor.timezone && <span className="block truncate text-cell text-ink-muted">{`${hhmm(new Date(), r.employee.timezone)} in ${cityOf(r.employee.timezone)}`}</span>}
                        </span>
                      </span>
                    }
                    lines={2}
                    state={
                      <StatusBadge tone={state.tone} size="sm">
                        {state.word}
                      </StatusBadge>
                    }
                    action={
                      r.report ? (
                        <Button asChild variant="link" size="sm">
                          <Link href={`/eod/reports/${r.report.id}`}>Open</Link>
                        </Button>
                      ) : undefined
                    }
                  />
                );
              })}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
  {
    id: "eod.blockers",
    title: "Open blockers",
    order: 131,
    size: "md",
    permission: "eod.team.read",
    roles: ["team_lead", "manager", "admin", "super_admin"],
    async render({ actor }) {
      const blockers = await openTeamBlockers(actor, 50);
      return (
        <WidgetFrame title="Open blockers" description={blockers.length ? `${blockers.length} from end-of-day reports, not solved yet` : undefined} more={{ href: "/eod/team#blockers", label: blockers.length > 5 ? `All ${blockers.length}` : "Team reports" }}>
          {blockers.length === 0 ? (
            <EmptyState compact piece="stem" title="Nobody is blocked." description="Blockers written in end-of-day reports stay here until someone solves them." />
          ) : (
            <Ledger>
              {blockers.slice(0, 5).map((b) => (
                <div key={b.itemId} className="grid min-h-13 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 py-2.5">
                  <span className="flex min-w-0 items-start gap-3">
                    <UserAvatar name={b.employeeName} src={b.employeeImage} size="sm" />
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-body text-ink">{b.text}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-cell text-ink-muted">
                        <span>{b.employeeName}</span>
                        <span aria-hidden>·</span>
                        <Link href={`/eod/reports/${b.reportId}`} className="rounded-xs fine:hover:text-ink fine:hover:underline">
                          Reported {fmtShort(b.workDate)}
                        </Link>
                        {b.ageDays >= 2 && (
                          <StatusBadge tone={b.ageDays >= 4 ? "danger" : "warning"} size="sm">
                            Open {b.ageDays} days
                          </StatusBadge>
                        )}
                        {b.actionItemId && (
                          <Link href={`/tasks/${b.actionItemId}`} className="rounded-xs underline-offset-[0.2em] fine:hover:text-ink fine:hover:underline">
                            Action item
                          </Link>
                        )}
                      </span>
                    </span>
                  </span>
                  <ResolveBlockerButton itemId={b.itemId} size="sm" />
                </div>
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
