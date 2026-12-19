import { Suspense } from "react";
import { Wallet } from "lucide-react";
import type { Actor } from "@/platform/authz/actor";
import { requirePagePermission } from "@/platform/authz";
import { listMySalary } from "@/modules/payroll/service";
import { getEvidenceUrlAction, getSlipUrlAction } from "@/modules/payroll/actions";
import { AckActions, SlipDownloadNode } from "@/modules/payroll/components/ack-actions";
import { DownloadButton } from "@/modules/payroll/components/form-kit";
import { Conversion, SalaryHero, SalarySkeleton, SlipHistory, SlipSheet, SLIP_STATE, TransferMessages, railWords, slipState } from "@/modules/payroll/components/salary-view";
import { isoWeekdayLabel } from "@/modules/payroll/components/format";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "My salary" };

/**
 * My salary (SURFACE-GUIDE §10). The hero says where the latest month stands in one sentence and, only
 * while a transfer waits on the person, offers "Yes, I received it" (the one filled button). The slip
 * sits on a light sheet in every mode; the month list and the transfer with its proof sit beside it
 * on desktop and under it on phones.
 */
export default async function MySalaryPage({ searchParams }: { searchParams: Promise<{ slip?: string }> }) {
  // Access is decided before anything streams (tests/unit/route-status); the slips then stream in under a skeleton shaped like the page.
  const actor = await requirePagePermission("salary.self");
  const { slip: focus } = await searchParams;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My salary" standfirst="Your salary slips, what reached your bank, and proof of every transfer." className="mb-0 lg:mb-0" />
      <Suspense key={focus ?? ""} fallback={<SalarySkeleton />}>
        <SalaryBody actor={actor} focus={focus} />
      </Suspense>
    </div>
  );
}

async function SalaryBody({ actor, focus }: { actor: Actor; focus?: string }) {
  const companyName = (await loadCompanySettings()).name;
  const slips = await listMySalary(actor);
  const current = slips.filter((s) => !s.supersededBy);
  const latest = current[0];
  const shown = slips.find((s) => s.id === focus) ?? latest;
  const firstName = actor.name.split(" ")[0] || actor.name;

  // The oldest transfer still waiting is the one to confirm first; otherwise the hero talks about the latest month.
  const waiting = current.filter((s) => slipState(s) === "waiting");
  const heroSlip = waiting.at(-1) ?? latest;
  const heroWaits = heroSlip ? slipState(heroSlip) === "waiting" || slipState(heroSlip) === "replied" : false;
  const previous = shown ? current.find((s) => s.periodMonth < shown.periodMonth) : undefined;
  const shownState = shown ? slipState(shown) : null;

  return (
    <>
      {/* Phones: the sticky action is Download only when nothing waits on the person (the hero owns the primary then). */}
      {shown && !heroWaits && <SlipDownloadNode getUrl={getSlipUrlAction.bind(null, { slipId: shown.id })} />}

      {!latest || !shown || !shownState ? (
        <EmptyState
          icon={Wallet}
          hue="lime"
          title="Your first salary slip appears here after payday."
          description="You get a message in your Inbox when it is ready. You will see your take-home pay, the amount that reaches your bank, and proof of the transfer."
        />
      ) : (
        <>
          {heroSlip && (
            <SalaryHero
              slip={heroSlip}
              firstName={firstName}
              actions={
                heroWaits && heroSlip.transfer ? (
                  <AckActions
                    disbursementId={heroSlip.transfer.id}
                    pkr={heroSlip.transfer.pkr}
                    period={heroSlip.periodLabel}
                    canConfirm
                    canReport={!heroSlip.transfer.acks.some((a) => a.kind === "discrepancy" && !a.resolvedAt)}
                    primary
                  />
                ) : undefined
              }
            />
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="flex min-w-0 flex-col gap-3">
              {/* The toolbar sits on the page, not the sheet: the sheet stays a light document in every mode, the controls follow the theme. */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {shown.supersededBy ? (
                  <StatusBadge tone="neutral">Replaced</StatusBadge>
                ) : (
                  <StatusBadge tone={SLIP_STATE[shownState].tone}>{SLIP_STATE[shownState].word}</StatusBadge>
                )}
                {/* One download: on phones the bottom bar's node does it, so the page button is desktop-only there. */}
                <DownloadButton getUrl={getSlipUrlAction.bind(null, { slipId: shown.id })} label="Download PDF" variant="outline" size="default" className={!heroWaits ? "max-lg:hidden" : undefined} />
              </div>
              <SlipSheet slip={shown} previous={previous} timeZone={actor.timezone} companyName={companyName} />
            </div>

            <div className="flex min-w-0 flex-col gap-6 lg:sticky lg:top-[calc(var(--topbar-h)+1.25rem)]">
              {shown.transfer ? (
                <section aria-labelledby="transfer-title" className="slab">
                  <div className="slab__head">
                    <h2 id="transfer-title" className="kw-sub text-ink">
                      Transfer to your bank
                    </h2>
                  </div>
                  <div className="slab__body flex flex-col gap-4">
                    <p className="text-ui text-ink-2">
                      Sent by {railWords(shown.transfer.rail)} on {isoWeekdayLabel(shown.transfer.transferredOn)}. Reference <span className="tabular font-medium text-ink">{shown.transfer.reference}</span>.
                    </p>
                    <Conversion net={shown.net} pkr={shown.transfer.pkr} rate={shown.transfer.rate} />
                    <TransferMessages slip={shown} timeZone={actor.timezone} />
                    <div className="flex flex-wrap gap-2">
                      <DownloadButton getUrl={getEvidenceUrlAction.bind(null, { kind: "disbursement", id: shown.transfer.id })} label="See proof of transfer" icon="file" variant="outline" size="default" />
                    </div>
                    {!shown.supersededBy && !(heroWaits && shown.id === heroSlip?.id) && (
                      <AckActions
                        disbursementId={shown.transfer.id}
                        pkr={shown.transfer.pkr}
                        period={shown.periodLabel}
                        canConfirm={!shown.transfer.acks.some((a) => a.kind === "received")}
                        canReport={!shown.transfer.acks.some((a) => a.kind === "discrepancy" && !a.resolvedAt)}
                      />
                    )}
                  </div>
                </section>
              ) : (
                <section aria-labelledby="transfer-title" className="slab">
                  <div className="slab__head">
                    <h2 id="transfer-title" className="kw-sub text-ink">
                      Transfer to your bank
                    </h2>
                  </div>
                  <p className="slab__body text-ui text-ink-2">Not sent yet. When payroll records it, you will see the amount sent, the rate and proof here.</p>
                </section>
              )}

              <SlipHistory slips={slips} currentId={shown.id} />
            </div>
          </div>
        </>
      )}
    </>
  );
}
