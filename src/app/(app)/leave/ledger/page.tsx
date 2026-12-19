import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { requirePagePermission } from "@/platform/authz";
import { todayIn } from "@/platform/time";
import { balanceCardsFor, ledgerFor, listLeaveTypes } from "@/modules/leave/service";
import { BalanceBlocks } from "@/modules/leave/components/balance-cards";
import { LedgerTable } from "@/modules/leave/components/ledger-table";
import { UrlSelect } from "@/modules/leave/components/type-filter";

export const metadata = { title: "Leave balance history" };

export default async function LeaveLedgerPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const actor = await requirePagePermission("leave.self");
  const { type } = await searchParams;
  const types = await listLeaveTypes(actor);
  const typeId = types.some((t) => t.id === type) ? type! : null;
  const [rows, cards] = await Promise.all([ledgerFor(actor, actor.employeeId, { leaveTypeId: typeId ?? undefined }), balanceCardsFor(actor)]);
  const year = todayIn(actor.timezone).slice(0, 4);
  const shown = typeId ? cards.filter((c) => c.leaveTypeId === typeId) : cards;
  const typeName = typeId ? types.find((t) => t.id === typeId)?.name.toLowerCase() : null;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Leave", href: "/leave" }, { label: "Balance history" }]}
        title="Why these numbers?"
        standfirst={`Every day you earned, used or had changed in ${year}${typeName ? `, for ${typeName.toLowerCase()} only` : ""}. Your balance is these ${rows.length} lines added up. Lines are never changed, only added.`}
        tools={<UrlSelect param="type" value={typeId} label="Filter by leave type" allLabel="All leave types" options={types.map((t) => ({ value: t.id, label: t.name }))} />}
      />
      <div className="space-y-5">
        <Section index={1} title="What you have now" description="One block is one day.">
          <BalanceBlocks cards={shown} ledgerHref="/leave/ledger" />
        </Section>
        <Section index={2} title="Line by line" count={rows.length || undefined} description="Newest first. The last column is your balance after each line." variant="plain">
          <LedgerTable rows={rows} />
        </Section>
      </div>
    </>
  );
}
