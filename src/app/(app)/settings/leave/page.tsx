import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { todayIn } from "@/platform/time";
import { getSettings, listLeaveTypes, listPolicyHistory } from "@/modules/leave/service";
import { formatUnits } from "@/modules/leave/lib/units";
import { TypeDot } from "@/modules/leave/components/leave-ui";
import { EditPolicyDialog, EditTypeDialog, NewTypeDialog } from "@/modules/leave/components/policy-dialogs";
import { LeaveSettingsForm } from "@/modules/leave/components/admin-controls";
import { formatIsoDate } from "@/modules/leave/components/leave-ui";
import type { PolicyRow } from "@/modules/leave/internal";
import { needsLaunchReview } from "@/modules/leave/review";

export const metadata = { title: "Leave policies" };

function policySummary(p: PolicyRow): string[] {
  const out: string[] = [];
  if (p.unlimited) out.push("No balance limit");
  else if (p.accrualMethod === "none") out.push("Granted by admins only");
  else out.push(`${formatUnits(p.annualUnits)} a year, ${p.accrualMethod === "monthly" ? "accrued monthly" : "granted on 1 January"}${p.prorateJoiners ? ", pro-rated for joiners" : ""}`);
  if (!p.unlimited) out.push(p.carryOverCapUnits > 0 ? `Carry over up to ${formatUnits(p.carryOverCapUnits)}${p.carryOverExpiryMonths ? `, use within ${p.carryOverExpiryMonths} months` : ""}` : "Unused days lapse at year end");
  out.push(p.halfDayAllowed ? "Half days allowed" : "Full days only");
  if (p.minNoticeDays) out.push(`${p.minNoticeDays} days’ notice`);
  if (p.maxBackdateDays) out.push(`Can be recorded up to ${p.maxBackdateDays} days after`);
  if (p.maxConsecutiveUnits) out.push(`At most ${formatUnits(p.maxConsecutiveUnits)} per request`);
  if (p.requiresAttachment) out.push(p.attachmentAfterUnits ? `Document needed over ${formatUnits(p.attachmentAfterUnits)}` : "Document always needed");
  return out;
}

export default async function LeavePoliciesPage() {
  const actor = await requirePageActor();
  if (!can(actor, "leave.manage")) redirect("/settings/leave/holidays");
  const [types, settings] = await Promise.all([listLeaveTypes(actor, { includeInactive: true }), getSettings(actor)]);
  const histories = await Promise.all(types.map((t) => listPolicyHistory(actor, t.id)));
  const today = todayIn(actor.timezone);

  return (
    <div className="space-y-5">
      <Section index={1} title="Leave types" count={types.length} description="Each type has its own rules. When you change them, a new version starts from the date you pick; days people already earned stay as they are." actions={actor.readOnly ? null : <NewTypeDialog today={today} />} contentClassName="px-0 pb-0">
        <ul className="ledger">
          {types.map((t, i) => {
            const history = histories[i];
            return (
              <li key={t.id} className="px-5 py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-body font-semibold text-ink">{t.name}</span>
                      <TypeDot code={t.code} paid={t.paid} />
                      {!t.paid && <Badge variant="outline">Unpaid</Badge>}
                      {!t.active && <StatusBadge status="inactive" />}
                      {t.active && needsLaunchReview(t.policy?.note) && <StatusBadge tone="warning">Review before launch</StatusBadge>}
                    </p>
                    {t.description && <p className="max-w-[68ch] text-body text-ink-muted">{t.description}</p>}
                    {t.policy ? (
                      <p className="text-cell text-ink-muted">{policySummary(t.policy).join(" · ")}</p>
                    ) : (
                      <StatusBadge tone="warning">No policy yet · no one can request this type until one is set</StatusBadge>
                    )}
                    {history.length > 0 && (
                      <details className="group text-cell text-ink-muted">
                        <summary className="w-fit cursor-pointer rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-ring fine:hover:text-ink">
                          Version {t.policy?.version ?? history[0].policy.version}, effective {formatIsoDate(t.policy?.effectiveFrom ?? history[0].policy.effectiveFrom)}
                          {history.length > 1 ? ` · ${history.length - 1} earlier ${history.length === 2 ? "version" : "versions"}` : ""}
                        </summary>
                        <ol className="mt-2 space-y-1 border-l border-line-strong pl-3">
                          {history.map((h) => (
                            <li key={h.policy.id}>
                              v{h.policy.version}: {formatIsoDate(h.policy.effectiveFrom)} – {h.policy.effectiveTo ? formatIsoDate(h.policy.effectiveTo) : "now"}
                              {h.createdByName ? ` · by ${h.createdByName}` : ""} · {policySummary(h.policy)[0]}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </div>
                  {!actor.readOnly && (
                    <div className="flex shrink-0 items-center gap-1">
                      <EditTypeDialog type={{ id: t.id, name: t.name, description: t.description, paid: t.paid, color: t.color, active: t.active }} />
                      <EditPolicyDialog leaveTypeId={t.id} typeName={t.name} policy={t.policy} today={today} />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section index={2} title="Approvals and privacy" description="Who decides each request, and what colleagues see on the team calendar">
        <LeaveSettingsForm initial={{ approvalRouting: settings.approvalRouting, escalateAfterDays: settings.escalateAfterDays, showTypeToTeam: settings.showTypeToTeam }} disabled={actor.readOnly} />
      </Section>
    </div>
  );
}
