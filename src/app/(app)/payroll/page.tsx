import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requirePageActor } from "@/platform/authz";
import { forbidden } from "next/navigation";
import { listOpenDiscrepancies, listRuns, payrollAccess } from "@/modules/payroll/service";
import { NewRunDialog } from "@/modules/payroll/components/new-run-dialog";
import { RunsTable } from "@/modules/payroll/components/runs-table";
import { MoneyMobileNode } from "@/modules/payroll/components/mobile-node";
import { PayrollHero, RunRoute, runSentence } from "@/modules/payroll/components/run-route";
import { dollars, isoWeekdayLabel, monthLabel, monthOnly, peopleCount, moneyCode } from "@/modules/payroll/components/format";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { UserAvatar } from "@/components/shell/user-avatar";
import { Button } from "@/components/ui/button";
import { todayIn } from "@/platform/time";

export const metadata = { title: "Payroll" };

/** Who can take the next step on the open run, the verb on its button, and the part of the run page it opens. */
const NEXT: Record<string, { permission: "prepare" | "approve" | "disburse" | "publish"; verb: string; tab?: string }> = {
  draft: { permission: "prepare", verb: "Check the draft" },
  in_review: { permission: "approve", verb: "Review and approve" },
  approved: { permission: "disburse", verb: "Record the money", tab: "remittance" },
  funded: { permission: "disburse", verb: "Pay people", tab: "transfers" },
  disbursing: { permission: "disburse", verb: "Check the balance", tab: "reconciliation" },
  reconciled: { permission: "publish", verb: "Publish salary slips" },
  published: { permission: "publish", verb: "Close the month", tab: "slips" },
};

/**
 * Payroll (SURFACE-GUIDE §11): the open month as the hero (one sentence, one action for the person who
 * can take the next step, the six steps as a route line), transfer problems people reported, then
 * every month as a table (cards on phones).
 */
export default async function PayrollPage() {
  const actor = await requirePageActor();
  const access = payrollAccess(actor);
  if (!access.staff) forbidden();
  const [runs, discrepancies] = await Promise.all([listRuns(actor), listOpenDiscrepancies(actor)]);
  const active = runs.find((r) => r.status !== "closed");
  const lastPaid = runs.find((r) => ["reconciled", "published", "closed"].includes(r.status));
  const today = todayIn(actor.timezone);
  const suggested = runs.length
    ? (() => {
        const [y, m] = runs[0].periodMonth.split("-").map(Number);
        const d = new Date(Date.UTC(y, m, 1));
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      })()
    : today.slice(0, 7);
  const suggestedMonth = monthLabel(suggested, "long").split(" ")[0];

  const next = active ? NEXT[active.status] : null;
  // Maker-checker in words: the preparer is never offered "Review and approve" (the server refuses it anyway).
  const preparedByMe = Boolean(active && active.status === "in_review" && active.preparedByName && active.preparedByName === actor.name);
  const mayAct = Boolean(active && next && actor.permissions.get(`payroll.${next.permission}`) === "org" && !actor.readOnly && !preparedByMe);
  const nextHref = active ? `/payroll/runs/${active.id}${next?.tab ? `?tab=${next.tab}` : ""}` : null;
  const copy = active ? runSentence(active.status, monthOnly(active.periodLabel)) : null;

  return (
    <div className="flex flex-col gap-6">
      {mayAct && nextHref && next ? <MoneyMobileNode label={next.verb} href={nextHref} icon="run" /> : null}
      <PageHeader
        title="Payroll"
        standfirst="Each month: prepare, approve, pay everyone with proof, then send salary slips."
        className="mb-0 lg:mb-0"
        tools={
          <>
            {access.compensationView && (
              <Button asChild variant="ghost">
                <Link href="/payroll/compensation">Pay for each person</Link>
              </Button>
            )}
            {access.settings && (
              <Button asChild variant="ghost">
                <Link href="/payroll/settings">Salary slip settings</Link>
              </Button>
            )}
            {access.prepare && active && (
              <Suspense>
                <NewRunDialog defaultMonth={suggested} variant="outline" label={`Start ${suggestedMonth}`} />
              </Suspense>
            )}
          </>
        }
      />

      {active && copy && next ? (
        <PayrollHero
          status={active.status}
          label={`${active.periodLabel} payroll`}
          sentence={copy.sentence}
          support={
            <p>
              {peopleCount(active.employees)} · <span className="tabular font-semibold text-ink">{dollars(active.net)}</span> take-home · pay date {isoWeekdayLabel(active.payDate)}. {preparedByMe ? "You prepared it, so someone else must approve it." : copy.next}
            </p>
          }
          action={
            <Button asChild variant={mayAct ? "default" : "outline"} size="lg">
              <Link href={nextHref!}>
                {mayAct ? next.verb : `Open ${monthOnly(active.periodLabel)} payroll`}
                <ArrowRight aria-hidden />
              </Link>
            </Button>
          }
          footer={<RunRoute run={{ status: active.status, preparedByName: active.preparedByName }} timeZone={actor.timezone} />}
        />
      ) : runs.length > 0 ? (
        <PayrollHero
          status="none"
          label="Payroll"
          sentence="Every month is closed."
          support={
            lastPaid ? (
              <p>
                {lastPaid.periodLabel} paid <span className="tabular font-semibold text-ink">{dollars(lastPaid.net)}</span>
                {lastPaid.pkrDisbursed.amount ? (
                  <>
                    {" "}
                    as <span className="tabular font-semibold text-ink">{moneyCode(lastPaid.pkrDisbursed)}</span>
                  </>
                ) : null}
                . Start {suggestedMonth} when you are ready.
              </p>
            ) : (
              <p>Start {suggestedMonth} when you are ready.</p>
            )
          }
          action={
            access.prepare ? (
              <Suspense>
                <NewRunDialog defaultMonth={suggested} variant="node" label={`Start ${suggestedMonth} payroll`} />
              </Suspense>
            ) : undefined
          }
        />
      ) : null}

      {discrepancies.length > 0 && (
        <Section title="People who reported a transfer problem" description="Reply to each one. They see your answer on their salary page." index={2}>
          <Ledger>
            {discrepancies.map((d) => (
              <LedgerRow
                key={d.id}
                lines={2}
                label={
                  <span className="flex items-center gap-3">
                    <UserAvatar name={d.employeeName} size="md" />
                    <span className="min-w-0">
                      <span className="block text-row font-semibold text-ink">{d.employeeName}</span>
                      <span className="block text-ink-2">
                        <DateTimeText value={d.createdAt} timeZone={actor.timezone} format="relative" /> · “{d.message}”
                      </span>
                    </span>
                  </span>
                }
                state={<StatusBadge tone="bad">Needs a reply</StatusBadge>}
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/payroll/runs/${d.runId}?tab=slips`}>
                      Reply
                      <ArrowRight aria-hidden />
                    </Link>
                  </Button>
                }
              />
            ))}
          </Ledger>
        </Section>
      )}

      <Section tour="payroll.months" title="Every month" description={runs.length ? "Open a month to see each person’s pay, the transfers and the salary slips." : undefined} variant="plain" index={3}>
        {runs.length === 0 ? (
          <EmptyState
            piece="upper"
            hue="lime"
            title="No payroll months yet."
            description="Start by recording what each person is paid. Then start the first month: it is drafted from that pay, approved by a second person, paid with proof, and sent out as salary slips."
            action={
              access.compensationView ? (
                <Button asChild variant="outline">
                  <Link href="/payroll/compensation">Record pay for each person</Link>
                </Button>
              ) : undefined
            }
            secondaryAction={
              access.prepare ? (
                <Suspense>
                  <NewRunDialog defaultMonth={suggested} variant="node" label={`Start ${suggestedMonth} payroll`} />
                </Suspense>
              ) : undefined
            }
          />
        ) : (
          <RunsTable
            openId={active?.id ?? null}
            rows={runs.map((r) => ({
              id: r.id,
              periodLabel: r.periodLabel,
              periodMonth: r.periodMonth,
              status: r.status,
              payDate: r.payDate,
              employees: r.employees,
              net: r.net,
              pkrDisbursed: r.pkrDisbursed,
              effectiveRate: r.effectiveRate,
              preparedByName: r.preparedByName,
            }))}
          />
        )}
      </Section>
    </div>
  );
}
