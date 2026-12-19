import Link from "next/link";
import { forbidden } from "next/navigation";
import { Section } from "@/components/shell/section";
import { UserAvatar } from "@/components/shell/user-avatar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { balanceOverview, calendarImpact } from "@/modules/leave/service";
import { CalendarImpactList, RunAccrualsButton } from "@/modules/leave/components/admin-controls";
import { formatDayNumber } from "@/modules/leave/lib/units";
import { cn } from "@/lib/utils";

export const metadata = { title: "Leave balances" };

export default async function LeaveBalancesPage() {
  const actor = await requirePageActor();
  if (!can(actor, "leave.manage")) forbidden();
  const [overview, impact] = await Promise.all([balanceOverview(actor), calendarImpact(actor)]);

  return (
    <div className="space-y-5">
      <Section
        index={1}
        title="Balances"
        count={overview.rows.length}
        description="Days left for each person this year. Open someone to see every line or to change their balance. New days are added every night at 1:15 AM company time."
        actions={!actor.readOnly ? <RunAccrualsButton /> : null}
        contentClassName="p-0"
      >
        <div className="overflow-x-auto">
          <Table className="[&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
            <caption className="sr-only">Available leave balance per person and leave type</caption>
            <TableHeader>
              <TableRow className="fine:hover:bg-transparent">
                <TableHead>Person</TableHead>
                {overview.types.map((t) => (
                  <TableHead key={t.id} className="text-right">
                    {t.name.replace(/ leave$/i, "")}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {overview.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="h-10">
                    <Link href={`/settings/leave/balances/${r.id}`} className="flex items-center gap-2.5 rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-ring fine:hover:underline">
                      <UserAvatar name={r.name} src={r.image} size="xs" />
                      <span className="min-w-0">
                        <span className="block truncate text-cell text-ink">{r.name}</span>
                        <span className="block truncate text-micro font-normal text-ink-muted">{r.code}</span>
                      </span>
                    </Link>
                  </TableCell>
                  {overview.types.map((t) => {
                    const b = r.balances[t.id];
                    if (t.unlimited) {
                      return (
                        <TableCell key={t.id} className="tabular h-10 text-right text-ink-muted">
                          {b && b.used ? `${formatDayNumber(b.used)} taken` : "—"}
                        </TableCell>
                      );
                    }
                    const avail = b?.available ?? 0;
                    return (
                      <TableCell key={t.id} className="tabular h-10 text-right">
                        <span className={cn(avail <= 0 ? "text-ink-muted" : "text-ink")}>{formatDayNumber(avail)}</span>
                        {b && b.pending > 0 && <span className="block text-micro font-normal text-ink-muted">{formatDayNumber(b.pending)} pending</span>}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section
        index={2}
        id="calendar-changes"
        title="Calendar changes"
        count={impact.length || undefined}
        description="Leave whose day count changed because a holiday was added, moved or confirmed after it was asked for. Nothing changes until you apply the recount."
        contentClassName={impact.length ? "p-0" : undefined}
        variant={impact.length ? "surface" : "flush"}
      >
        {impact.length === 0 ? <p className="text-body text-ink-muted">All leave matches the current calendars. When a provisional holiday is confirmed on a different date, affected requests appear here.</p> : <CalendarImpactList rows={impact} disabled={actor.readOnly} />}
      </Section>
    </div>
  );
}
