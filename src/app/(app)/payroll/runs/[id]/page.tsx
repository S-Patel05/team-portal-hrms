import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { forbidden, notFound } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { todayIn } from "@/platform/time";
import { getRunEvidence, getRunSummary, listAddableEmployees, listLineTypes, listRunSlips } from "@/modules/payroll/service";
import { LANES, RunSwimlane, laneOf, type RunLane } from "@/modules/payroll/components/run-lifecycle";
import { RunActions } from "@/modules/payroll/components/run-actions";
import { RunItems } from "@/modules/payroll/components/run-items";
import { RemittanceForm, RemittanceView } from "@/modules/payroll/components/remittance-panel";
import { TransfersPanel } from "@/modules/payroll/components/transfers-panel";
import { ReconPanel } from "@/modules/payroll/components/recon-panel";
import { SlipsPanel } from "@/modules/payroll/components/slips-panel";
import { dollars, isoWeekdayLabel, monthOnly, peopleCount, moneyCode, splitPayrollName } from "@/modules/payroll/components/format";
import { PayrollHero, RunRoute, runSentence } from "@/modules/payroll/components/run-route";
import { PublishedMoment } from "@/modules/payroll/components/published-moment";
import { PageHeader } from "@/components/shell/page-header";
import { Banner } from "@/components/shell/banner";
import { Section } from "@/components/shell/section";
import { Button } from "@/components/ui/button";
import { asCurrency, toMajorString } from "@/platform/money";

export const metadata = { title: "Payroll month" };

export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { tab: rawTab } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tab: RunLane = (LANES.find((t) => t.id === rawTab)?.id ?? "overview") as RunLane;

  let summary: Awaited<ReturnType<typeof getRunSummary>>;
  try {
    summary = await getRunSummary(actor, id);
  } catch (err) {
    if (isAppError(err) && err.code === "NOT_FOUND") notFound();
    if (isAppError(err) && err.code === "FORBIDDEN") forbidden();
    throw err;
  }
  const { run, items, totals, permissions: p, slips: slipAgg } = summary;
  const [evidence, catalogue, slips, addable] = await Promise.all([
    getRunEvidence(actor, id),
    listLineTypes(actor, { includeArchived: false }),
    tab === "slips" ? listRunSlips(actor, id) : Promise.resolve([]),
    run.status === "draft" && p.prepare ? listAddableEmployees(actor, id) : Promise.resolve([]),
  ]);
  const today = todayIn(actor.timezone);
  const base = asCurrency(run.currency);
  const payout = asCurrency(run.payoutCurrency, base);
  const active = evidence.activeRemittance;
  const lifecycle = [
    { status: "draft" as const, by: run.preparedByName, at: run.preparedAt },
    { status: "in_review" as const, at: run.submittedAt },
    { status: "approved" as const, by: run.approvedByName, at: run.approvedAt },
    { status: "funded" as const, at: run.fundedAt },
    { status: "disbursing" as const, at: run.disbursingAt },
    { status: "reconciled" as const, by: run.reconciledByName, at: run.reconciledAt },
    { status: "published" as const, by: run.publishedByName, at: run.publishedAt },
    { status: "closed" as const, by: run.closedByName, at: run.closedAt },
  ];
  const activeDisb = evidence.disbursements.filter((d) => !d.voided);
  const payable = items.filter((i) => i.net.amount > 0).length;
  const catalogueDTO = catalogue.map((c) => ({ id: c.id, code: c.code, label: c.label, kind: c.kind, recurring: c.recurring }));
  const month = monthOnly(run.periodLabel);
  const copy = runSentence(run.status, month);
  const lane = LANES.find((l) => l.id === tab)!;
  const liveLane = laneOf(run.status);
  const moments = {
    status: run.status,
    preparedByName: run.preparedByName ? splitPayrollName(run.preparedByName).work : null,
    preparedAt: run.preparedAt,
    submittedAt: run.submittedAt,
    approvedByName: run.approvedByName ? splitPayrollName(run.approvedByName).work : null,
    approvedAt: run.approvedAt,
    fundedAt: run.fundedAt,
    disbursingAt: run.disbursingAt,
    reconciledAt: run.reconciledAt,
    publishedByName: run.publishedByName ? splitPayrollName(run.publishedByName).work : null,
    publishedAt: run.publishedAt,
    closedByName: run.closedByName ? splitPayrollName(run.closedByName).work : null,
    closedAt: run.closedAt,
  };
  void lifecycle;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        breadcrumbs={[{ label: "Payroll", href: "/payroll" }, { label: run.periodLabel }]}
        title={`${run.periodLabel} payroll`}
        standfirst={`Pay date ${isoWeekdayLabel(run.payDate)} · ${run.workingDays} working days · ${peopleCount(items.length)}.`}
        className="mb-0 lg:mb-0"
        meta={
          run.approvalComment || run.notes ? (
            <>
              {run.approvalComment && (
                <span className="text-ink-2">
                  {run.status === "draft" ? "Sent back with this note" : "Approver’s note"}: <span className="text-ink">{run.approvalComment}</span>
                </span>
              )}
              {run.notes && (
                <span className="text-ink-2">
                  Preparer’s note: <span className="text-ink">{run.notes}</span>
                </span>
              )}
            </>
          ) : undefined
        }
      />

      {run.status === "published" && <PublishedMoment runId={run.id} count={slipAgg.total || items.length} month={month} />}

      <div data-tour="payroll-run.hero" className="min-w-0">
      <PayrollHero
        status={run.status}
        label={`${run.periodLabel} payroll`}
        sentence={copy.sentence}
        support={<p>{run.status === "in_review" && (p.isPreparer || p.isContributor) ? "We let the approvers know. You can take it back to draft until they decide." : copy.next}</p>}
        action={<RunActions runId={run.id} status={run.status} periodLabel={run.periodLabel} employees={items.length} permissions={p} slipsPending={slipAgg.total - slipAgg.rendered} />}
        footer={<RunRoute run={moments} timeZone={actor.timezone} />}
      />
      </div>

      <Section tour="payroll-run.totals" title="What we’re sending" index={2}>
        <div className="grid gap-x-8 gap-y-5 lg:grid-cols-3">
          <div className="min-w-0">
            <p className="text-label text-ink-2">Take-home for {peopleCount(items.length)}</p>
            <p className="kw-figure-sm mt-1 text-ink">{dollars(totals.net)}</p>
            <p className="tabular mt-1 text-meta text-ink-2">
              {dollars(totals.gross)} before deductions − {dollars(totals.deductions)} deductions
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-label text-ink-2">In {payout}</p>
            {active ? (
              <>
                <p className="kw-figure-sm mt-1 text-ink">{moneyCode(active.pkrReceived)}</p>
                <p className="tabular mt-1 text-meta text-ink-2">
                  {dollars(active.usdSent)} arrived at {Number(active.effectiveRate).toFixed(2)} {payout} per {base}
                </p>
              </>
            ) : (
              <p className="mt-1 text-ui text-ink-2">Worked out when the money arrives. The rate comes from the two amounts, never typed.</p>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-label text-ink-2">Paid so far</p>
            <p className="kw-figure-sm mt-1 text-ink">
              {activeDisb.length} <span className="text-body font-medium text-ink-2">of {payable}</span>
            </p>
            <p className="mt-1 text-meta text-ink-2">
              {slipAgg.total ? `${slipAgg.rendered} of ${slipAgg.total} salary slips ready as PDF` : "Salary slips are made when you publish"}
            </p>
          </div>
        </div>
      </Section>

      <div className="flex flex-col gap-4">
        <div data-tour="payroll-run.lanes" className="min-w-0">
          <RunSwimlane runId={run.id} status={run.status} current={tab} />
        </div>
        <Section
          id="lane"
          tour="payroll-run.lane"
          index={3}
          title={lane.label}
          description={tab === liveLane && run.status !== "closed" ? `${lane.verb}. This is where the month is now.` : lane.verb}
          actions={
            tab !== liveLane && run.status !== "closed" ? (
              <Button asChild variant="outline" size="sm">
                <Link href={liveLane === "overview" ? `/payroll/runs/${run.id}` : `/payroll/runs/${run.id}?tab=${liveLane}`}>
                  Go to where the month is now
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            ) : undefined
          }
        >
          {tab === "overview" && (
            <>
              {summary.uncompensated.length > 0 && (
                <Banner
                  tone="wait"
                  className="mb-4"
                  title={`${summary.uncompensated.length === 1 ? "1 active person has" : `${summary.uncompensated.length} active people have`} no pay recorded for ${run.periodLabel}, so they are not in this month.`}
                  action={
                    p.prepare ? (
                      <Button asChild variant="outline" size="sm">
                        <Link href="/payroll/compensation">Record their pay</Link>
                      </Button>
                    ) : undefined
                  }
                >
                  {summary.uncompensated.map((u) => `${u.name} (${u.code})`).join(", ")}. Record their pay and redraft, or leave them out if they should not be paid this month.
                </Banner>
              )}
              <p className="mb-3 text-meta text-ink-2">“Name on slip” is the legal name. It shows only on payroll screens and salary slips.</p>
              <RunItems runId={run.id} items={items} catalogue={catalogueDTO} editable={run.status === "draft" && p.prepare} addable={addable} selfEmployeeId={actor.employeeId} />
            </>
          )}

          {tab === "remittance" && (
            <>
              {active ? (
                <RemittanceView r={active} runId={run.id} canVoid={p.disburse && run.status === "funded"} />
              ) : run.status === "approved" && p.disburse ? (
                <RemittanceForm runId={run.id} suggestedUsd={toMajorString(totals.net)} today={today} base={base} payout={payout} />
              ) : (
                <p className="text-body text-ink-muted">
                  {["draft", "in_review"].includes(run.status)
                    ? base === payout
                      ? `The funds are confirmed after the run is approved: the ${base} set aside to pay everyone, with proof.`
                      : `The remittance is recorded after the run is approved: the ${base} sent from the company account and the ${payout} credited to the disbursing account. The run rate is derived from those two figures, never typed.`
                    : "Only payroll disbursers record the money in."}
                </p>
              )}
              {evidence.remittances.filter((r) => r.voided).length > 0 && (
                <div className="mt-8 border-t border-line pt-5">
                  <h3 className="kw-sub kw-sub--dense mb-4 text-ink">Voided entries</h3>
                  <div className="space-y-6">
                    {evidence.remittances
                      .filter((r) => r.voided)
                      .map((r) => (
                        <RemittanceView key={r.id} r={r} runId={run.id} canVoid={false} />
                      ))}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === "transfers" && (
            <TransfersPanel
              runId={run.id}
              payout={payout}
              rate={active?.effectiveRate ?? null}
              canRecord={p.disburse && ["funded", "disbursing"].includes(run.status)}
              thresholdBps={evidence.rateDeviationBps}
              today={today}
              rows={items.map((i) => {
                const d = activeDisb.find((x) => x.itemId === i.id);
                return {
                  itemId: i.id,
                  name: i.name,
                  employeeCode: i.employeeCode,
                  bankName: i.bankName,
                  accountLast4: i.accountLast4,
                  net: i.net,
                  disbursement: d
                    ? {
                        id: d.id,
                        expected: d.expected,
                        paid: d.paid,
                        rateUsed: d.rateUsed,
                        deviationBps: d.deviationBps,
                        fees: d.fees,
                        transferredOn: d.transferredOn,
                        rail: d.rail,
                        reference: d.reference,
                        varianceNote: d.varianceNote,
                        duplicateProofReason: d.duplicateProofReason,
                        recordedByName: d.recordedByName,
                        locked: d.locked,
                      }
                    : null,
                  voided: evidence.disbursements.filter((x) => x.voided && x.itemId === i.id).map((x) => ({ id: x.id, reason: x.voidReason, paid: x.paid })),
                };
              })}
            />
          )}

          {tab === "reconciliation" && (
            <ReconPanel
              runId={run.id}
              base={base}
              payout={payout}
              lines={evidence.reconciliation.lines.map((l) => ({ key: l.key, label: l.label, amount: l.amount, hint: l.hint }))}
              gates={evidence.reconciliation.gates}
              closing={evidence.reconciliation.closing}
              signedOff={evidence.reconciliation.signedOff}
              canReconcile={p.disburse && run.status === "disbursing"}
              fundingToExplain={evidence.reconciliation.fundingToExplain}
            />
          )}

          {tab === "slips" && (
            <SlipsPanel
              runId={run.id}
              slips={slips.map((s) => ({
                id: s.id,
                employeeName: s.employeeName,
                employeeCode: s.employeeCode,
                payslipNo: s.payslipNo,
                revision: s.revision,
                supersededBy: s.supersededBy,
                correctionReason: s.correctionReason,
                net: s.net,
                verifyCode: s.verifyCode,
                rendered: s.rendered,
                renderError: s.renderError,
                ack: s.ack ? { id: s.ack.id, kind: s.ack.kind, resolved: s.ack.resolved, message: s.ack.message } : null,
                lines: s.lines,
              }))}
              catalogue={catalogueDTO}
              canPublish={p.publish && ["published", "closed"].includes(run.status)}
              canResolve={p.disburse || p.approve}
            />
          )}
        </Section>

      </div>
    </div>
  );
}
