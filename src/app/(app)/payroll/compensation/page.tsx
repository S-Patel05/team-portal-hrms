import Link from "next/link";
import { requirePagePermission } from "@/platform/authz";
import { getOwnerEmployeeId } from "@/platform/authz/owner";
import { listCompensationOverview } from "@/modules/payroll/service";
import { CompensationTable } from "@/modules/payroll/components/compensation-table";
import { dollars, peopleCount, splitPayrollName } from "@/modules/payroll/components/format";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Banner } from "@/components/shell/banner";
import { Button } from "@/components/ui/button";
import { sum } from "@/platform/money";
import { loadRegion } from "@/modules/settings/region";

export const metadata = { title: "Pay for each person" };

/**
 * What each person is paid (SURFACE-GUIDE §11): one sentence with the monthly total, a banner naming
 * anyone with no pay recorded (they would be left out of the month), then the people as a table.
 */
export default async function CompensationPage() {
  const actor = await requirePagePermission("compensation.view");
  const [rows, ownerId] = await Promise.all([listCompensationOverview(actor), getOwnerEmployeeId().catch(() => null)]);
  const active = rows.filter((r) => r.status === "active");
  // The Owner is not on payroll: no pay on file is expected, not a gap to warn about.
  const missing = active.filter((r) => !r.gross && r.employeeId !== ownerId);
  const { baseCurrency } = await loadRegion();
  const monthly = sum(
    active.filter((r) => r.gross && r.gross.currency === baseCurrency).map((r) => r.gross!),
    baseCurrency,
  );
  const standfirst =
    rows.length === 0
      ? "Nobody to pay yet. Add people first, then record what each one is paid."
      : `${peopleCount(active.length)} active · ${dollars(monthly)} a month before deductions. Every change is kept as a new record from its start date.`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader breadcrumbs={[{ label: "Payroll", href: "/payroll" }, { label: "Pay for each person" }]} title="Pay for each person" standfirst={standfirst} className="mb-0 lg:mb-0" />
      {missing.length > 0 && (
        <Banner tone="wait" title={`${missing.length === 1 ? "1 person has" : `${missing.length} people have`} no pay recorded, so they will be left out of the month.`}>
          {missing.map((m, i) => (
            <span key={m.employeeId}>
              {i > 0 && ", "}
              <Link href={`/payroll/compensation/${m.employeeId}`} className="font-semibold text-action-ink underline underline-offset-[0.2em]">
                {splitPayrollName(m.name).work}
              </Link>
            </span>
          ))}
          . Open each one to record their pay.
        </Banner>
      )}
      <Section title="People" description="“Name on slip” is the legal name. It shows only on payroll screens and salary slips." variant="plain" index={1}>
        {rows.length === 0 ? (
          <EmptyState
            piece="upper"
            hue="lime"
            title="No people yet."
            description="Add people first. Then record what each one is paid here, from the date it starts."
            action={
              <Button asChild variant="outline">
                <Link href="/people">Go to People</Link>
              </Button>
            }
          />
        ) : (
          <CompensationTable rows={rows.map((r) => ({ ...r }))} />
        )}
      </Section>
    </div>
  );
}
