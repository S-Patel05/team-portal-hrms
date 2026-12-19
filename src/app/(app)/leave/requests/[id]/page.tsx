import { forbidden, notFound } from "next/navigation";
import { DateTimeText } from "@/components/shell/date-time-text";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { requirePagePermission } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { todayIn } from "@/platform/time";
import { getLeaveRequest, type LeaveRequestDetail } from "@/modules/leave/service";
import { AttachmentButton, CancelLeaveButton, DecisionPanel } from "@/modules/leave/components/request-actions";
import { Days, LeaveStatusBadge, formatIsoDate, formatPeriod, formatPeriodSpoken } from "@/modules/leave/components/leave-ui";
import { formatDayNumber, formatUnits } from "@/modules/leave/lib/units";
import { decisionContext } from "@/modules/leave/picker";
import { ApprovedCelebration } from "@/modules/leave/components/approved-celebration";
import { Users } from "lucide-react";

export const metadata = { title: "Leave request" };

const STEP: Record<string, { tone: StatusTone; word: string }> = {
  approved: { tone: "success", word: "Approved" },
  rejected: { tone: "danger", word: "Declined" },
  pending: { tone: "warning", word: "Waiting" },
  waiting: { tone: "neutral", word: "Not yet" },
  skipped: { tone: "muted", word: "Skipped" },
  cancelled: { tone: "muted", word: "Cancelled" },
};

/** "Ivy A asks for 2 days’ annual leave, Thu 4 – Fri 5 Dec. Waiting on Leah Fischer as team lead." */
function standfirst(d: LeaveRequestDetail, today: string, selfId: string) {
  const r = d.request;
  const who = r.employeeId === selfId ? "You asked" : `${r.employeeName} asks`;
  const verb = r.status === "pending" ? who : r.employeeId === selfId ? "You asked" : `${r.employeeName} asked`;
  const amount = r.units === 2 ? "one day of" : `${formatUnits(r.units)}’`;
  const what = `${verb} for ${amount} ${r.leaveTypeName.toLowerCase()}${r.paid ? "" : " (unpaid)"}, ${formatPeriodSpoken(r, today)}.`;
  const current = d.steps.find((s) => s.status === "pending");
  let state = "";
  if (r.status === "pending" && current) state = ` Waiting for ${current.approvers.map((a) => a.name).join(" or ")} (${current.label.toLowerCase()}) to decide.`;
  else if (r.status === "approved") state = ` Approved${r.decidedAt ? ` on ${formatIsoDate(r.decidedAt.toISOString().slice(0, 10), "weekday")}` : ""}. The days come out of the balance.${r.employeeId === selfId && r.endDate >= today ? " Enjoy your time off." : ""}`;
  else if (r.status === "rejected") state = " Declined. No days were taken from the balance.";
  else if (r.status === "cancelled") state = " Cancelled. The days went back to the balance.";
  return `${what}${state}`;
}

export default async function LeaveRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("leave.self");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  let detail: LeaveRequestDetail;
  try {
    detail = await getLeaveRequest(actor, id);
  } catch (err) {
    if (isAppError(err) && err.code === "NOT_FOUND") notFound();
    if (isAppError(err) && err.code === "FORBIDDEN") forbidden();
    throw err;
  }
  const { request: r, steps, permissions } = detail;
  const period = formatPeriod(r);
  const today = todayIn(actor.timezone);
  const current = steps.find((s) => s.status === "pending");
  const ctx = await decisionContext(actor, r);
  // The requester's moment (DIRECTION-V3 §8): only for their own approved leave that has not ended.
  const celebrate = permissions.isOwner && r.status === "approved" && r.endDate >= today;

  return (
    <>
      {celebrate && <ApprovedCelebration requestId={r.id} />}
      <PageHeader
        breadcrumbs={[{ label: "Leave", href: permissions.isOwner ? "/leave" : "/leave/team" }, { label: period }]}
        title={`${r.leaveTypeName}, ${period}`}
        standfirst={standfirst(detail, today, actor.employeeId)}
        meta={
          <>
            <LeaveStatusBadge status={r.status} />
            <span className="text-cell text-ink-muted">
              <Days units={r.units} />
              {r.paid ? "" : " · unpaid"}
            </span>
          </>
        }
        tools={permissions.canCancel ? <CancelLeaveButton requestId={r.id} approved={r.status === "approved"} onBehalf={!permissions.isOwner} period={period} /> : undefined}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[7fr_5fr]">
        <div className="min-w-0 space-y-5">
          {permissions.canDecide && current && (
            <Section index={1} title="Your decision" description={`You decide as ${current.label.replace(" (escalated)", "").toLowerCase()}.`}>
              <DecisionPanel requestId={r.id} stepLabel={current.label} />
            </Section>
          )}

          {(ctx.before !== null || ctx.overlap.length > 0 || permissions.canDecide) && r.status !== "cancelled" && r.status !== "rejected" && (
            <Section index={1} title={permissions.canDecide ? "Before you decide" : "Balance and team"}>
              <ul className="space-y-3">
                {ctx.before !== null && ctx.after !== null && (
                  <li className="flex items-start gap-3">
                    <span aria-hidden className="mt-1 inline-block size-2.5 shrink-0 rounded-full bg-chart-1" />
                    <p className="text-body text-ink">
                      <span className="font-semibold tabular">
                        {formatDayNumber(ctx.before)} → {formatDayNumber(ctx.after)} days
                      </span>{" "}
                      of {r.leaveTypeName.toLowerCase()} left after this{ctx.total ? `, of ${formatDayNumber(ctx.total)} for the year` : ""}.
                      {ctx.after < 0 && <span className="block font-medium text-wait-ink">This goes below zero. You can still approve it.</span>}
                    </p>
                  </li>
                )}
                <li className="flex items-start gap-3">
                  <Users aria-hidden className="mt-0.5 size-4 shrink-0 text-info-ink" />
                  {ctx.overlap.length === 0 ? (
                    <p className="text-body text-ink">Nobody else on the team is away on these days.</p>
                  ) : (
                    <div className="min-w-0 space-y-2">
                      <p className="text-body text-ink">
                        {ctx.overlap.length === 1 ? "1 teammate is" : `${ctx.overlap.length} teammates are`} also away on some of these days.
                      </p>
                      <ul className="space-y-1.5">
                        {ctx.overlap.map((o) => (
                          <li key={o.id} className="flex items-center gap-2 text-ui text-ink-2">
                            <UserAvatar name={o.name} src={o.image} size="xs" />
                            <span className="font-semibold text-ink">{o.name}</span>
                            <span className="tabular">
                              {o.dates.length === 1 ? formatIsoDate(o.dates[0]!, "weekday") : `${formatIsoDate(o.dates[0]!, "weekday")} – ${formatIsoDate(o.dates[o.dates.length - 1]!, "weekday")}`}
                            </span>
                            {o.status === "pending" && <StatusBadge tone="wait" size="sm">Asking</StatusBadge>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              </ul>
            </Section>
          )}

          <Section index={2} title="The request">
            <div className="mb-4 flex items-center gap-3 border-b border-line pb-4">
              <UserAvatar name={r.employeeName} src={r.photoFileId ? `/api/files/${r.photoFileId}/avatar` : null} size="md" />
              <div className="min-w-0">
                <p className="text-body font-medium text-ink">{r.employeeName}</p>
              </div>
            </div>
            <dl className="ledger">
              <Fact label="Type">
                {r.leaveTypeName}
                {r.paid ? "" : " · unpaid"}
              </Fact>
              <Fact label="Working days">
                <Days units={r.units} />
              </Fact>
              <Fact label="Requested">
                <DateTimeText value={r.submittedAt} timeZone={actor.timezone} />
              </Fact>
              <Fact label="Decided">{r.decidedAt ? <DateTimeText value={r.decidedAt} timeZone={actor.timezone} /> : <span className="text-ink-2">Not yet</span>}</Fact>
              <Fact label="Reason" wide>
                {r.reason ?? <span className="text-ink-muted">No reason given</span>}
              </Fact>
              {r.decisionComment && (
                <Fact label="Approver’s comment" wide>
                  {r.decisionComment}
                </Fact>
              )}
              {r.status === "cancelled" && (
                <Fact label="Cancelled" wide>
                  {r.cancelledAt ? <DateTimeText value={r.cancelledAt} timeZone={actor.timezone} /> : null}
                  {r.cancelReason ? ` · ${r.cancelReason}` : ""}
                </Fact>
              )}
              {r.hasAttachment && (
                <Fact label="Document">
                  <AttachmentButton requestId={r.id} />
                </Fact>
              )}
            </dl>
          </Section>

          <Section index={3} title="Days counted" count={r.days.length} description="Weekends and holidays are not counted." contentClassName="px-0 pb-0">
            <ul className="ledger">
              {r.days.map((d) => (
                <li key={d.date} className="ledger-row px-5">
                  <span className="tabular text-body text-ink">{formatIsoDate(d.date, "long")}</span>
                  <span className="text-cell text-ink-muted">{d.portion === "full" ? "Full day" : d.portion === "first_half" ? "Morning" : "Afternoon"}</span>
                </li>
              ))}
            </ul>
          </Section>
        </div>

        <Section index={4} title="Approval" description={steps.length ? "The team lead decides first, then the manager." : undefined} className="self-start">
          {steps.length === 0 ? (
            <p className="text-body text-ink-muted">No approval steps were recorded.</p>
          ) : (
            <ol className="ledger">
              {steps.map((s) => {
                const m = STEP[s.status] ?? STEP.waiting;
                return (
                  <li key={s.id} className="ledger-row ledger-row--two items-start py-2.5">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <div className="min-w-0">
                        <p className="text-body text-ink">{s.label}</p>
                        <p className="text-cell text-ink-muted">
                          {s.decidedByName ? (
                            <>
                              {s.decidedByName}
                              {s.onBehalfOfName ? ` on behalf of ${s.onBehalfOfName}` : ""}
                              {s.decidedAt ? (
                                <>
                                  {" · "}
                                  <DateTimeText value={s.decidedAt} timeZone={actor.timezone} />
                                </>
                              ) : null}
                            </>
                          ) : (
                            s.approvers.map((a) => a.name).join(", ")
                          )}
                        </p>
                        {s.comment && <p className="mt-1.5 border-l border-line-strong pl-3 text-body text-ink">“{s.comment}”</p>}
                      </div>
                    </div>
                    <StatusBadge tone={m.tone} size="sm">
                      {m.word}
                    </StatusBadge>
                  </li>
                );
              })}
            </ol>
          )}
        </Section>
      </div>
    </>
  );
}

function Fact({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "ledger-row ledger-row--two !grid-cols-[7rem_minmax(0,1fr)] items-start py-2" : "ledger-row !grid-cols-[7rem_minmax(0,1fr)]"}>
      <dt className="text-cell text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-body text-ink">{children}</dd>
    </div>
  );
}
