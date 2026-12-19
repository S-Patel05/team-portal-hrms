import { Suspense } from "react";
import Link from "next/link";
import { LeaveLoadingView } from "./loading-view";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { CalendarDays, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { AreaTile } from "@/components/shell/area-tile";
import { requirePagePermission } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { todayIn } from "@/platform/time";
import { balanceCardsFor, listMyRequests, listTeamRequests } from "@/modules/leave/service";
import { requestSheetProps } from "@/modules/leave/picker";
import { upcomingHolidaysFor } from "@/modules/holidays/service";
import { BalanceBlocks } from "@/modules/leave/components/balance-cards";
import { RequestLeaveDialog } from "@/modules/leave/components/request-leave-dialog";
import { RequestsTable } from "@/modules/leave/components/requests-table";
import { Days, TypeDot, formatIsoDate, formatPeriodSpoken } from "@/modules/leave/components/leave-ui";

export const metadata = { title: "Leave" };

export default async function LeavePage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  // Access is decided here, before anything streams; balances and requests load behind the designed skeleton.
  const actor = await requirePagePermission("leave.self");
  const { new: openNew } = await searchParams;
  return (
    <Suspense fallback={<LeaveLoadingView />}>
      <LeaveBody actor={actor} openNew={openNew} />
    </Suspense>
  );
}

async function LeaveBody({ actor, openNew }: { actor: Awaited<ReturnType<typeof requirePagePermission>>; openNew?: string }) {
  const isApprover = can(actor, "leave.approve") || can(actor, "leave.manage");
  const [cards, sheet, requests, holidays, teamPending] = await Promise.all([
    balanceCardsFor(actor),
    requestSheetProps(actor),
    listMyRequests(actor),
    upcomingHolidaysFor(actor, 6),
    isApprover ? listTeamRequests(actor, { status: "pending" }) : Promise.resolve([]),
  ]);
  const today = todayIn(actor.timezone);
  const upcoming = requests.filter((r) => r.status === "pending" || (r.status === "approved" && r.endDate >= today));
  const past = requests.filter((r) => !upcoming.includes(r));
  const next = upcoming.filter((r) => r.status === "approved").sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0];
  const waiting = upcoming.filter((r) => r.status === "pending").length;

  // One sentence that says where you stand (R1): the next leave, or what is waiting, or nothing booked.
  const standfirst = next
    ? `Your next leave is ${next.leaveTypeName.toLowerCase()}, ${formatPeriodSpoken(next, today)}.${waiting ? ` ${waiting === 1 ? "One request is" : `${waiting} requests are`} waiting for a decision.` : ""}`
    : waiting
      ? `${waiting === 1 ? "One request is" : `${waiting} requests are`} waiting for a decision. You will hear as soon as it is decided.`
      : "Nothing is booked yet. Ask for time off and see what you have left. Weekends and holidays are never counted.";

  return (
    <>
      <PageHeader
        title="Leave"
        standfirst={standfirst}
        tools={
          <>
            <Button variant="ghost" asChild className="max-lg:hidden">
              <Link href="/leave/calendar">
                <CalendarDays data-icon="inline-start" />
                Team calendar
              </Link>
            </Button>
            <RequestLeaveDialog types={sheet.types} today={sheet.today} initialMonths={sheet.initialMonths} defaultOpen={openNew === "1"} />
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[7fr_5fr]">
        <div className="min-w-0 space-y-6">
          <Section
            index={1}
            tour="leave.balances"
            title={`Days left in ${today.slice(0, 4)}`}
            description="One block is one day."
            actions={
              <Link href="/leave/ledger" className="inline-flex min-h-8 items-center rounded-[8px] px-2 text-ui font-semibold text-action-ink outline-none focus-visible:outline-2 focus-visible:outline-focus fine:hover:bg-action-tint coarse:min-h-11">
                Why these numbers?
              </Link>
            }
          >
            {cards.length ? (
              <BalanceBlocks cards={cards} />
            ) : can(actor, "leave.manage") ? (
              <EmptyState
                compact
                piece="stem"
                title="No leave types yet."
                description="Create annual and sick leave once. Everyone's balances then build up on their own."
                action={
                  <Button asChild variant="outline">
                    <Link href="/settings/leave">Set up leave types</Link>
                  </Button>
                }
              />
            ) : (
              <p className="text-body text-ink-2">When your admin sets up leave types, your balances appear here.</p>
            )}
          </Section>

          <Section index={2} tour="leave.requests" title="Your requests" description={upcoming.length ? "Waiting and coming up. Open one to see who decides, or to cancel it." : undefined} variant="plain">
            <RequestsTable
              rows={upcoming}
              caption="Your requests that are waiting or coming up"
              emptyTitle="No leave booked ahead."
              emptyDescription="Your requests appear here with their dates and whether they are approved. Press Request leave to ask for days off."
            />
          </Section>

          {past.length > 0 && (
            <Section index={3} title={`Earlier in ${today.slice(0, 4)}`} variant="plain">
              <RequestsTable rows={past} caption="Your earlier leave requests this year" />
            </Section>
          )}
        </div>

        <aside className="min-w-0 space-y-6">
          {isApprover && (
            <Section
              index={4}
              title={teamPending.length ? `${teamPending.length === 1 ? "One request needs" : `${teamPending.length} requests need`} your decision` : "Nothing needs your decision"}
              description={teamPending.length ? "Each one shows the days and who else is out." : "New requests from your team land here and in your Inbox."}
              actions={
                <Link href="/leave/team" className="inline-flex min-h-8 items-center rounded-[8px] px-2 text-ui font-semibold text-action-ink outline-none focus-visible:outline-2 focus-visible:outline-focus fine:hover:bg-action-tint coarse:min-h-11">
                  Team leave
                </Link>
              }
              contentClassName={teamPending.length ? "px-0 pb-2" : undefined}
            >
              {teamPending.length > 0 && (
                <ul className="divide-y divide-line">
                  {teamPending.slice(0, 5).map((r) => (
                    <li key={r.id}>
                      <Link
                        href={`/leave/requests/${r.id}`}
                        className="flex min-h-14 items-center gap-3 px-5 py-2.5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus fine:hover:bg-raised"
                      >
                        <UserAvatar name={r.employeeName} src={r.photoFileId ? `/api/files/${r.photoFileId}/avatar` : null} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body font-semibold text-ink">{r.employeeName}</span>
                          <span className="flex items-center gap-1.5 truncate text-meta text-ink-2">
                            <TypeDot code={r.leaveTypeCode} paid={r.paid} />
                            {r.leaveTypeName} · {formatPeriodSpoken(r, today)} · <Days units={r.units} />
                          </span>
                        </span>
                        <span className="text-ui font-semibold text-action-ink">Decide</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          <Section
            index={5}
            title="Coming holidays"
            description={holidays.calendar ? `${holidays.calendar.name} calendar. These days are never counted as leave.` : undefined}
            actions={
              <Link href="/leave/calendar" className="inline-flex min-h-8 items-center rounded-[8px] px-2 text-ui font-semibold text-action-ink outline-none focus-visible:outline-2 focus-visible:outline-focus fine:hover:bg-action-tint coarse:min-h-11">
                Calendar
              </Link>
            }
            contentClassName={holidays.items.length ? "px-0 pb-2" : undefined}
          >
            {holidays.items.length ? (
              <ul className="divide-y divide-line">
                {holidays.items.map((h) => (
                  <li key={h.id} className="flex min-h-14 items-center gap-3 px-5 py-2.5">
                    <AreaTile icon={CalendarDays} hue="red" size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-semibold text-ink">{h.name}</span>
                      <span className="tabular block text-meta text-ink-2">{formatIsoDate(h.date, "long")}</span>
                    </span>
                    {h.provisional ? <StatusBadge tone="wait">Date to be confirmed</StatusBadge> : h.kind === "optional" ? <StatusBadge tone="neutral">Optional</StatusBadge> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body text-ink-2">No more holidays on your calendar yet. Your admin adds next year’s dates when they are announced.</p>
            )}
          </Section>
          <Link href="/leave/calendar" className="flex min-h-11 items-center justify-between rounded-[var(--r-tile)] border border-line bg-surface px-4 text-ui font-semibold text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus fine:hover:bg-raised lg:hidden">
            See who is out on the team calendar
            <ChevronRight aria-hidden className="size-4 text-ink-3" />
          </Link>
        </aside>
      </div>
    </>
  );
}
