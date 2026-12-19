import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { requirePageActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { zoneAbbreviation } from "@/platform/time";
import { getCorrection, type CorrectionDetail } from "@/modules/attendance/service";
import { CorrectionDecision, WithdrawCorrection } from "@/modules/attendance/components/correction-decision";
import { SessionFlags } from "@/modules/attendance/components/session-flags";
import { workedMinutes } from "@/modules/attendance/rules";
import { fmtDay, fmtDayLong, fmtDuration, fmtTime } from "@/modules/attendance/components/format";

export const metadata = { title: "Fix to a day" };

/**
 * Before / after as a ledger row (DIRECTION.md §11.5): label in Muted, the recorded value
 * struck when it changes, the requested value in Ink. Reads in greyscale: the change is the
 * strike and the weight, never a colour.
 */
function ChangeRow({ label, before, after, changed }: { label: string; before: ReactNode; after: ReactNode; changed: boolean }) {
  return (
    <div className="grid min-h-10 grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-4 border-b border-line py-1.5 text-body last:border-0 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)]">
      <span className="text-cell text-ink-muted">{label}</span>
      <span className={cn("tabular min-w-0", changed ? "text-ink-muted line-through decoration-line-strong" : "text-ink-muted")}>{before}</span>
      <span className={cn("tabular min-w-0", changed ? "font-medium text-ink" : "text-ink")}>
        {after}
        {changed && <span className="sr-only"> (changed)</span>}
      </span>
    </div>
  );
}

export default async function CorrectionPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let d: CorrectionDetail;
  try {
    d = await getCorrection(actor, id);
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const c = d.correction;
  const tz = d.employee.timezone;
  const zone = zoneAbbreviation(tz, c.requestedClockInAt);
  const o = d.original;
  const requestedWorked = workedMinutes(c.requestedClockInAt, c.requestedClockOutAt, c.requestedBreakMinutes);
  const t = (v: Date | null | undefined) => (v ? fmtTime(v, tz) : <StatusBadge tone="danger">No clock-out</StatusBadge>);
  const isMine = c.employeeId === actor.employeeId;
  const first = d.employee.name.split(" ")[0];
  const who = isMine ? "You" : first;

  // The standfirst says what is asked and where it stands.
  const asks = `${who} ask${isMine ? "" : "s"} for ${fmtDay(c.workDate)} to read ${fmtTime(c.requestedClockInAt, tz)}–${fmtTime(c.requestedClockOutAt, tz)} ${zone}, ${fmtDuration(requestedWorked)} worked`;
  const record = o ? `; the record shows ${fmtTime(o.clockInAt, tz)}–${o.clockOutAt ? fmtTime(o.clockOutAt, tz) : "no clock-out"}` : "; there was no session on record";
  const pendingStep = d.steps.find((s) => s.status === "pending");
  const stands =
    c.status === "pending"
      ? pendingStep
        ? ` Waiting on ${pendingStep.approverNames.join(" or ") || pendingStep.label}.`
        : " Waiting on approval."
      : c.status === "approved"
        ? " Approved. The fixed times are the ones that count."
        : c.status === "rejected"
          ? " Declined. The original record stays."
          : c.status === "cancelled"
            ? " Withdrawn; the original record stays."
            : "";
  const stepIndex = pendingStep ? d.steps.indexOf(pendingStep) + 1 : 0;

  return (
    <>
      <PageHeader
        title={isMine ? "Your fix to a day" : `${d.employee.name.split(" ")[0]} asked to fix a day`}
        standfirst={`${asks}${record}.${stands}`}
        folio={`${fmtDayLong(c.workDate)} · times in ${isMine ? "your" : `${first}’s`} zone (${zone})`}
        breadcrumbs={[{ label: "Attendance", href: "/attendance" }, { label: "Fix to a day" }]}
        meta={<StatusBadge status={c.status} />}
        tools={d.canCancel ? <WithdrawCorrection correctionId={c.id} /> : undefined}
      />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-5 lg:col-span-7">
          <Section id="change" index={1} title={o ? "What we have now, and the change asked for" : "The day to add"} description={o ? "Approving adds the fixed times. The original stays on record." : "There was no clock-in that day. Approving adds this one."}>
            <div>
              <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-x-4 border-b border-line-strong pb-1.5 text-colhead text-ink-muted sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)]" aria-hidden>
                <span />
                <span>Recorded</span>
                <span>Asked for</span>
              </div>
              <ChangeRow label="Clock in" before={o ? t(o.clockInAt) : "—"} after={t(c.requestedClockInAt)} changed={!o || o.clockInAt.getTime() !== c.requestedClockInAt.getTime()} />
              <ChangeRow label="Clock out" before={o ? t(o.clockOutAt) : "—"} after={t(c.requestedClockOutAt)} changed={!o || o.clockOutAt?.getTime() !== c.requestedClockOutAt.getTime()} />
              <ChangeRow label="Breaks" before={o ? fmtDuration(o.breakMinutes) : "—"} after={fmtDuration(c.requestedBreakMinutes)} changed={!o || o.breakMinutes !== c.requestedBreakMinutes} />
              <ChangeRow
                label="Worked"
                before={o ? (o.status === "incomplete" ? "Not counted" : fmtDuration(o.workedMinutes)) : "—"}
                after={fmtDuration(requestedWorked)}
                changed={!o || o.workedMinutes !== requestedWorked || o.status === "incomplete"}
              />
              <ChangeRow label="Where" before={o ? (o.workMode === "office" ? "Office" : "Remote") : "—"} after={c.requestedWorkMode === "office" ? "Office" : "Remote"} changed={!o || o.workMode !== c.requestedWorkMode} />
            </div>
            {/* The reason, as a provenance quote: a 1px Muted rule on the left, Body text. */}
            <figure className="mt-5 border-l border-ink-muted pl-4">
              <blockquote className="text-body whitespace-pre-line text-ink">{c.reason}</blockquote>
              <figcaption className="mt-1.5 text-cell text-ink-muted">
                {isMine ? "Your reason" : `${first}’s reason`} · {fmtDay(c.createdAt.toISOString().slice(0, 10))}
              </figcaption>
            </figure>
          </Section>

          {(o || d.resulting) && (
            <Section id="records" index={2} title="On record" description="Both are kept. Only the current one counts.">
              <Ledger>
                {o && <LedgerRow label="Original" meta={`${fmtTime(o.clockInAt, tz)}–${o.clockOutAt ? fmtTime(o.clockOutAt, tz) : "no clock-out"} ${zone}`} lines={2} state={<SessionFlags s={{ ...o, pendingCorrectionId: null }} />} />}
                {d.resulting && (
                  <LedgerRow
                    label="Fixed"
                    meta={`${fmtTime(d.resulting.clockInAt, tz)}–${d.resulting.clockOutAt ? fmtTime(d.resulting.clockOutAt, tz) : "no clock-out"} ${zone}`}
                    lines={2}
                    state={<SessionFlags s={{ ...d.resulting, pendingCorrectionId: null, correctionId: null }} />}
                  />
                )}
              </Ledger>
            </Section>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:col-span-5">
          {d.canDecide && (
            <Section id="decision" index={o || d.resulting ? 3 : 2} title="Your decision" description="Check the times against what you know of the day. Declining needs a reason.">
              <CorrectionDecision correctionId={c.id} stepLabel={stepIndex ? `Step ${stepIndex} of ${d.steps.length}` : undefined} />
            </Section>
          )}
          <Section id="steps" index={(o || d.resulting ? 3 : 2) + (d.canDecide ? 1 : 0)} title="Approval" count={d.steps.length ? `${d.steps.filter((s) => s.status === "approved").length} of ${d.steps.length}` : undefined}>
            {d.steps.length === 0 ? (
              <p className="py-1 text-body text-ink-muted">No approval steps were recorded for this request.</p>
            ) : (
              <Ledger>
                {d.steps.map((s, i) => (
                  <LedgerRow
                    key={i}
                    label={
                      <span>
                        <span className="tabular mr-2 text-ink-muted">{i + 1}</span>
                        {s.label}
                      </span>
                    }
                    meta={
                      <>
                        {s.decidedByName ? `${s.decidedByName}${s.onBehalfOfName ? ` for ${s.onBehalfOfName}` : ""}` : s.approverNames.join(", ") || "Unassigned"}
                        {s.decidedAt && ` · ${fmtDay(s.decidedAt.toISOString().slice(0, 10))} ${fmtTime(s.decidedAt, actor.timezone)}`}
                        {s.comment && (
                          <span className="mt-1 block truncate text-ink" title={s.comment}>
                            “{s.comment}”
                          </span>
                        )}
                      </>
                    }
                    lines={2}
                    state={<StatusBadge status={s.status} />}
                  />
                ))}
              </Ledger>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
