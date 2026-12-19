import { notFound } from "next/navigation";
import { requirePagePermission } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { can } from "@/platform/authz/policy";
import { todayIn } from "@/platform/time";
import { toMajorString } from "@/platform/money";
import { getCompensationHistory, listLineTypes } from "@/modules/payroll/service";
import { CompensationForm } from "@/modules/payroll/components/compensation-form";
import { dollars, isoDateLabel, splitPayrollName } from "@/modules/payroll/components/format";
import { UserAvatar } from "@/components/shell/user-avatar";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { MoneyText } from "@/components/shell/money-text";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";

export const metadata = { title: "Pay history" };

const REASON: Record<string, string> = { initial: "Starting pay", raise: "Raise", promotion: "Promotion", adjustment: "Adjustment", correction: "Correction" };

export default async function CompensationHistoryPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const actor = await requirePagePermission("compensation.view");
  const { employeeId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(employeeId)) notFound();
  let data: Awaited<ReturnType<typeof getCompensationHistory>>;
  try {
    data = await getCompensationHistory(actor, employeeId);
  } catch (err) {
    if (isAppError(err) && err.code === "NOT_FOUND") notFound();
    throw err;
  }
  const catalogue = await listLineTypes(actor);
  const current = data.records.find((r) => r.current) ?? data.records[0];
  const prefill = Object.fromEntries((current?.lines ?? []).map((l) => [l.lineTypeId, toMajorString(l.amount)]));
  const canManage = can(actor, "compensation.manage", { employeeId });
  const standfirst = current
    ? `${dollars(current.gross)} a month before deductions since ${isoDateLabel(current.effectiveFrom)}. Usual take-home ${dollars(current.net)}.`
    : "No pay recorded yet. Record the starting pay so this person is included in the month.";

  return (
    <div>
      <PageHeader
        className="mb-6"
        breadcrumbs={[
          { label: "Payroll", href: "/payroll" },
          { label: "Pay for each person", href: "/payroll/compensation" },
          { label: splitPayrollName(data.employee.name).work },
        ]}
        title={
          <span className="flex items-center gap-3">
            <UserAvatar name={splitPayrollName(data.employee.name).work} size="md" />
            {splitPayrollName(data.employee.name).work}
          </span>
        }
        folio={`Name on slip: ${splitPayrollName(data.employee.name).legal} · ${data.employee.designation} · ${data.employee.department} · joined ${isoDateLabel(data.employee.dateOfJoining)}`}
        standfirst={standfirst}
        meta={
          <>
            {current ? <StatusBadge tone="success">Pay recorded</StatusBadge> : <StatusBadge tone="wait" fix>Pay not recorded</StatusBadge>}
            <span className="text-ink-2">The name on the slip shows only on salary slips, contracts and HR letters.</span>
          </>
        }
      />

      {canManage && (
        <div className="mb-8">
          <CompensationForm
            employeeId={employeeId}
            personName={data.employee.name}
            catalogue={catalogue.map((c) => ({ id: c.id, code: c.code, label: c.label, kind: c.kind, recurring: c.recurring }))}
            current={prefill}
            today={todayIn(actor.timezone)}
          />
        </div>
      )}

      <Section id="history" title="Pay history" count={data.records.length ? `${data.records.length}` : undefined} index={2} variant={data.records.length ? "surface" : "plain"} contentClassName={data.records.length ? "slab__body pt-1" : undefined}>
        {data.records.length === 0 ? (
          <EmptyState compact piece="upper" hue="lime" title="Nothing recorded yet." description="The starting pay, every raise and every correction appear here, with who recorded them and when." />
        ) : (
          <ol className="ledger">
            {data.records.map((r) => (
              <li key={r.id} className={cn("py-3", !r.current && "text-ink-muted")}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                  <div className="min-w-0">
                    <p className={cn("text-body", r.current ? "font-medium text-ink" : "text-ink")}>
                      {REASON[r.reason.split(" ")[0]] ?? r.reason} · from {isoDateLabel(r.effectiveFrom)}
                      {r.effectiveTo ? ` to ${isoDateLabel(r.effectiveTo)}` : ""}
                    </p>
                    <p className="mt-0.5 text-cell text-ink-muted">
                      Recorded {isoDateLabel(r.createdAt.toISOString().slice(0, 10))}
                      {r.createdByName ? ` by ${r.createdByName}` : ""}
                      {r.note ? ` · ${r.note}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    {r.current ? <StatusBadge tone="success">Current</StatusBadge> : <StatusBadge tone="muted">Replaced</StatusBadge>}
                    <span className="tabular text-right text-body text-ink">
                      {dollars(r.gross)} before deductions · <span className="font-semibold">{dollars(r.net)}</span> take-home
                    </span>
                  </div>
                </div>
                <details className="group mt-2">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-xs text-cell text-ink-muted underline-offset-[0.2em] fine:hover:text-ink fine:hover:underline">
                    <span className="group-open:hidden">Show {r.lines.length} lines</span>
                    <span className="hidden group-open:inline">Hide lines</span>
                  </summary>
                  <dl className="mt-2 grid gap-x-10 border-t border-line pt-1 sm:grid-cols-2">
                    {r.lines.map((l) => (
                      <div key={l.lineTypeId} className="flex min-h-8 items-center justify-between gap-3 border-b border-line text-cell">
                        <dt className="text-ink-muted">
                          {l.label}
                          {l.kind === "deduction" && <span className="sr-only"> (deduction)</span>}
                        </dt>
                        <dd className="tabular text-ink">
                          {l.kind === "deduction" ? "−" : ""}
                          <MoneyText value={l.amount} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}
