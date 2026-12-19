import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { UnitBlocks } from "@/components/shell/unit-blocks";
import { isoListDay, isoRange } from "@/modules/dashboards/format";
import type { DashboardWidget } from "@/platform/dashboard";
import { addDaysToDate, todayIn } from "@/platform/time";
import { balanceCardsFor, listMyRequests, whoIsOut } from "./service";
import { Days, balanceTotalUnits, leaveTypeColorClass } from "./components/leave-ui";
import { formatDayNumber } from "./lib/units";

/** Module "leave" dashboard widgets (async server components). Owner: LEAVE. */
export const widgets: DashboardWidget[] = [
  {
    id: "leave.balance",
    title: "Leave",
    order: 140,
    size: "sm",
    permission: "leave.self",
    async render({ actor }) {
      const [cards, requests] = await Promise.all([balanceCardsFor(actor), listMyRequests(actor)]);
      const today = todayIn(actor.timezone);
      const limited = cards.filter((c) => !c.unlimited).slice(0, 3);
      const next = requests.filter((r) => r.status === "approved" && r.endDate >= today).sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0];
      const pending = requests.filter((r) => r.status === "pending");
      const year = Number(today.slice(0, 4));
      return (
        <WidgetFrame title="Your leave" more={{ href: "/leave?new=1", label: "Request leave" }}>
          {limited.length === 0 ? (
            <EmptyState compact piece="stem" title="No leave policy on your record yet." description="Balances appear here once an admin assigns your leave types." />
          ) : (
            <div className="flex flex-col gap-4">
              {limited.map((c) => (
                <div key={c.leaveTypeId}>
                  <UnitBlocks label={c.name} left={Math.max(c.balance.available, 0) / 2} total={balanceTotalUnits(c) / 2} colorClass={leaveTypeColorClass(c.code, c.paid)} />
                  {c.balance.pending > 0 && <p className="mt-1.5 text-meta text-ink-2">{formatDayNumber(c.balance.pending)} on hold for a request that is waiting.</p>}
                </div>
              ))}
              <Link href="/leave/ledger" className="kw-control -mx-1 inline-flex min-h-6 items-center self-start rounded-[8px] px-1 text-ui font-semibold text-action-ink underline-offset-4 coarse:min-h-11 fine:hover:underline">
                Why these numbers?
              </Link>
            </div>
          )}
          <ul className="mt-4 flex flex-col border-t border-line">
            {next ? (
              <li>
                <Link href={`/leave/requests/${next.id}`} className="-mx-2 flex min-h-11 items-center gap-2.5 rounded-[var(--r-control)] px-2 py-2.5 transition-colors duration-(--dur-hover) fine:hover:bg-raised">
                  <StatusBadge tone="ok" size="sm">
                    Approved
                  </StatusBadge>
                  <span className="min-w-0 flex-1 text-ui text-ink">
                    Next: {next.leaveTypeName}, {isoRange(next.startDate, next.endDate, year)}
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
                </Link>
              </li>
            ) : (
              <li className="py-3 text-ui font-normal text-ink-2">No leave booked yet.</li>
            )}
            {pending.map((r) => (
              <li key={r.id} className="border-t border-line">
                <Link href={`/leave/requests/${r.id}`} className="-mx-2 flex min-h-11 items-center gap-2.5 rounded-[var(--r-control)] px-2 py-2.5 transition-colors duration-(--dur-hover) fine:hover:bg-raised">
                  <StatusBadge tone="wait" size="sm">
                    Waiting
                  </StatusBadge>
                  <span className="min-w-0 flex-1 text-ui text-ink">
                    {r.leaveTypeName}, {isoRange(r.startDate, r.endDate, year)}
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </WidgetFrame>
      );
    },
  },
  {
    id: "leave.out",
    title: "Who’s out this week",
    order: 150,
    size: "md",
    permission: "leave.self",
    async render({ actor }) {
      const today = todayIn(actor.timezone);
      const until = addDaysToDate(today, 6);
      const [thisMonth, nextMonth] = await Promise.all([
        whoIsOut(actor, { from: today, to: until }),
        until.slice(0, 7) !== today.slice(0, 7) ? whoIsOut(actor, { from: `${until.slice(0, 7)}-01`, to: until }) : Promise.resolve([]),
      ]);
      const byPerson = new Map<string, (typeof thisMonth)[number]>();
      for (const x of [...thisMonth, ...nextMonth]) {
        const prev = byPerson.get(x.person.id);
        if (prev) prev.days.push(...x.days.filter((d) => !prev.days.some((p) => p.date === d.date)));
        else byPerson.set(x.person.id, { ...x, days: [...x.days] });
      }
      const list = [...byPerson.values()].sort((a, b) => (a.days[0].date < b.days[0].date ? -1 : 1));
      // Everyone in is a non-event on a daily tool (DIRECTION.md §7: the day fits one screen); the slab appears when someone is out.
      if (list.length === 0) return null;
      return (
        <WidgetFrame title="Who’s out this week" description={`${list.length} ${list.length === 1 ? "person" : "people"}`} more={{ href: "/leave/calendar", label: "Calendar" }}>
          {
            <Ledger>
              {list.slice(0, 6).map((x) => {
                const days = x.days.sort((a, b) => (a.date < b.date ? -1 : 1));
                const units = days.reduce((s, d) => s + d.units, 0);
                const isToday = days[0].date <= today && days.some((d) => d.date === today);
                return (
                  <LedgerRow
                    key={x.person.id}
                    lines={2}
                    label={
                      <span className="flex min-w-0 items-center gap-3">
                        <UserAvatar name={x.person.name} src={x.person.image} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-body text-ink">{x.person.name}</span>
                          <span className="block truncate text-cell text-ink-muted">
                            {x.typeName ?? "Out"} · {isToday ? "today" : isoListDay(days[0].date)}
                            {days.length > 1 ? ` – ${isoListDay(days[days.length - 1].date)}` : ""}
                          </span>
                        </span>
                      </span>
                    }
                    value={<Days units={units} className="text-cell text-ink-muted" />}
                  />
                );
              })}
            </Ledger>
          }
        </WidgetFrame>
      );
    },
  },
];
