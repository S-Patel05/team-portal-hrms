import Link from "next/link";
import type { DashboardWidget } from "@/platform/dashboard";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StateGlyph } from "@/components/shell/glyphs";
import { MoneyText } from "@/components/shell/money-text";
import { isoListDay } from "@/modules/dashboards/format";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { StatusBadge } from "@/components/shell/status-badge";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { latestMySlip, listOpenDiscrepancies, listRuns } from "./service";
import { RUN_STATUS_LABEL, RUN_STATUS_TONE, moneyCode } from "./components/format";

/** What the run needs next, who can do it, and the verb on the node (DIRECTION.md §11.3, §11.8). */
const NEXT: Record<string, { sentence: string; permission: "payroll.prepare" | "payroll.approve" | "payroll.disburse" | "payroll.publish"; verb: string; tab?: string }> = {
  draft: { sentence: "Check each person’s lines, then send it for approval.", permission: "payroll.prepare", verb: "Check the draft" },
  in_review: { sentence: "Someone other than the preparer must approve it.", permission: "payroll.approve", verb: "Review and approve" },
  approved: { sentence: "When the money arrives, record what was sent and what landed.", permission: "payroll.disburse", verb: "Record the money", tab: "remittance" },
  funded: { sentence: "Pay each person and keep the proof.", permission: "payroll.disburse", verb: "Pay people", tab: "transfers" },
  disbursing: { sentence: "Finish the transfers, then check the balance.", permission: "payroll.disburse", verb: "Check the balance", tab: "reconciliation" },
  reconciled: { sentence: "Everyone gets an email and sees their slip on Home.", permission: "payroll.publish", verb: "Publish salary slips" },
  published: { sentence: "Close the month once everyone has confirmed.", permission: "payroll.publish", verb: "Close the month" },
};

/** Module "payroll" dashboard widgets (async server components). Owner: PAYROLL. */
export const widgets: DashboardWidget[] = [
  {
    id: "payroll.my-latest-slip",
    title: "Payslip",
    order: 140,
    size: "sm",
    permission: "salary.self",
    async render({ actor }) {
      const slip = await latestMySlip(actor);
      if (!slip) {
        return (
          <WidgetFrame title="Payslip" flush>
            <EmptyState compact piece="upper" title="No slips yet." description="Your salary slip appears here as a paper sheet once payroll publishes it." />
          </WidgetFrame>
        );
      }
      // The only paper object on the dashboard (DIRECTION.md §11.3): kicker, net as the figure, four ruled lines, one quiet action.
      return (
        <PaperSheet as="section" aria-labelledby="payslip-title" kicker={{ left: `Salary slip · ${slip.periodLabel}`, right: slip.payslipNo }} className="px-5 py-5 md:px-7 md:py-6">
          <h2 id="payslip-title" className="sr-only">
            Payslip, {slip.periodLabel}
          </h2>
          <p className="flex items-baseline gap-2">
            <span className="kw-figure-sm text-sheet-ink">
              <MoneyText showCode value={slip.net} className="font-medium" />
            </span>
            <span className="text-cell text-sheet-muted">net, {slip.net.currency}</span>
          </p>
          <dl className="mt-5 border-t border-sheet-line">
            {[
              ["Paid as", slip.pkr ? moneyCode(slip.pkr) : "Transfer pending"],
              ["Transfer", slip.pkr ? (slip.acknowledged ? "Received, confirmed by you" : "Sent · waiting on your confirmation") : "Not yet sent"],
              ["Slip", slip.payslipNo],
            ].map(([k, v]) => (
              <div key={k} className="flex min-h-9 items-center justify-between gap-4 border-b border-sheet-line text-cell">
                <dt className="text-sheet-muted">{k}</dt>
                <dd className="tabular flex items-center gap-1.5 text-right text-sheet-ink">
                  {k === "Transfer" && slip.pkr && <StateGlyph shape={slip.acknowledged ? "tick" : "half"} color={slip.acknowledged ? "ok" : "warn"} size={8} />}
                  {v}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {slip.pkr && !slip.acknowledged && (
              <Button asChild variant="outline" size="sm">
                <Link href={`/my/salary?slip=${slip.id}`}>Yes, I received it</Link>
              </Button>
            )}
            <Link href="/my/salary" className="rounded-xs text-cell text-sheet-muted underline-offset-[0.2em] fine:hover:text-sheet-ink fine:hover:underline">
              Open slip →
            </Link>
          </div>
        </PaperSheet>
      );
    },
  },
  {
    id: "payroll.current-run",
    title: "Payroll",
    order: 150,
    size: "md",
    permission: "payroll.prepare",
    async render({ actor }) {
      const [runs, issues] = await Promise.all([listRuns(actor), listOpenDiscrepancies(actor)]);
      const open = runs.find((r) => r.status !== "closed");
      if (!open) {
        return (
          <WidgetFrame title="Payroll" flush>
            <EmptyState
              compact
              piece="upper"
              title={runs.length === 0 ? "No payroll months yet." : "Every run is closed."}
              description={
                runs.length === 0
                  ? "Start the first month from the payroll page once salaries are in; its state, headcount and next step show here."
                  : "Start next month’s run from the payroll page; its state, headcount and next step show here."
              }
              action={
                <Button asChild variant="quiet" size="sm">
                  <Link href="/payroll">Open payroll</Link>
                </Button>
              }
            />
          </WidgetFrame>
        );
      }
      const next = NEXT[open.status];
      const mayAct = next && actor.permissions.has(next.permission) && !actor.readOnly;
      const href = `/payroll/runs/${open.id}${next?.tab ? `?tab=${next.tab}` : ""}`;
      return (
        <WidgetFrame title="Payroll" count={open.periodLabel} more={{ href: "/payroll", label: runs.length > 1 ? `All runs, ${runs.length}` : "All runs" }}>
          <Ledger>
            <LedgerRow label="Status" state={<StatusBadge tone={RUN_STATUS_TONE[open.status]}>{RUN_STATUS_LABEL[open.status]}</StatusBadge>} />
            <LedgerRow label="People" value={<span className="tabular">{open.employees}</span>} />
            <LedgerRow label="Take-home" value={<MoneyText showCode value={open.net} />} />
            <LedgerRow label="Money sent" value={open.effectiveRate ? <span className="tabular">
                    at {open.effectiveRate} {open.pkrDisbursed.currency} per {open.net.currency}
                  </span> : <span className="text-ink-muted">Not yet</span>} />
            <LedgerRow label="Pay date" value={<span className="tabular">{isoListDay(open.payDate)}</span>} />
            {issues.length > 0 && (
              <LedgerRow
                label={
                  <span className="inline-flex items-center gap-2 text-bad">
                    <StateGlyph shape="slash" color="bad" size={8} />
                    {issues.length === 1 ? "One transfer problem reported" : `${issues.length} transfer problems reported`}
                  </span>
                }
                action={
                  <Button asChild variant="quiet" size="sm">
                    <Link href={`/payroll/runs/${issues[0].runId}?tab=transfers`}>Open</Link>
                  </Button>
                }
              />
            )}
          </Ledger>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="min-w-0 text-cell text-ink-muted">{next?.sentence ?? "Waiting."}</p>
            {mayAct ? (
              // Phones: the bottom bar's raised node is the screen's orange, so this one falls back to Ink there (one orange per screen).
              <Button asChild variant="tonal" size="sm">
                <Link href={href}>{next.verb}</Link>
              </Button>
            ) : (
              <Button asChild variant="outline" size="sm">
                <Link href={href}>Open run</Link>
              </Button>
            )}
          </div>
        </WidgetFrame>
      );
    },
  },
];
