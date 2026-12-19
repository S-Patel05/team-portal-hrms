import { forbidden, notFound } from "next/navigation";
import { Section } from "@/components/shell/section";
import { UserAvatar } from "@/components/shell/user-avatar";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { isUuid } from "@/platform/ids";
import { balanceCardsFor, balanceOverview, ledgerFor } from "@/modules/leave/service";
import { BalanceCards } from "@/modules/leave/components/balance-cards";
import { LedgerTable } from "@/modules/leave/components/ledger-table";
import { AdjustBalanceDialog } from "@/modules/leave/components/admin-controls";
import { UrlSelect } from "@/modules/leave/components/type-filter";

export const metadata = { title: "Leave balance" };

export default async function EmployeeLeaveBalancePage({ params, searchParams }: { params: Promise<{ employeeId: string }>; searchParams: Promise<{ type?: string }> }) {
  const actor = await requirePageActor();
  if (!can(actor, "leave.manage")) forbidden();
  const { employeeId } = await params;
  const { type } = await searchParams;
  if (!isUuid(employeeId)) notFound();
  const overview = await balanceOverview(actor);
  const person = overview.rows.find((r) => r.id === employeeId);
  if (!person) notFound();
  const cards = await balanceCardsFor(actor, employeeId);
  const typeId = cards.some((c) => c.leaveTypeId === type) ? type! : null;
  const rows = await ledgerFor(actor, employeeId, { leaveTypeId: typeId ?? undefined });
  const base = `/settings/leave/balances/${employeeId}`;

  return (
    <div className="space-y-5">
      <Section
        index={1}
        title={
          <span className="inline-flex items-center gap-3">
            <UserAvatar name={person.name} src={person.image} size="sm" />
            {person.name}
          </span>
        }
        description={person.designation}
        actions={<AdjustBalanceDialog employeeId={employeeId} employeeName={person.name} types={cards.map((c) => ({ id: c.leaveTypeId, name: c.name, available: c.unlimited ? null : c.balance.available }))} disabled={actor.readOnly} />}
      >
        <BalanceCards cards={cards} ledgerHref={base} />
      </Section>
      <Section
        index={2}
        title="Ledger"
        count={rows.length || undefined}
        description="Every entry behind these balances, newest first; entries are never edited, corrections are new lines"
        actions={<UrlSelect param="type" value={typeId} label="Filter by leave type" allLabel="All leave types" options={cards.map((c) => ({ value: c.leaveTypeId, label: c.name }))} />}
        variant="plain"
      >
        <LedgerTable rows={rows} />
      </Section>
    </div>
  );
}
