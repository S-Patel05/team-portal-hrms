import Link from "next/link";
import { forbidden } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { addDaysToDate, todayIn } from "@/platform/time";
import { listTeamRequests } from "@/modules/leave/service";
import { RequestsTable } from "@/modules/leave/components/requests-table";

export const metadata = { title: "Team leave" };

const WORDS = ["No one", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const word = (n: number) => WORDS[n] ?? String(n);

export default async function TeamLeavePage() {
  const actor = await requirePageActor();
  if (!can(actor, "leave.approve") && !can(actor, "leave.manage")) forbidden();
  const [pending, upcoming, recent] = await Promise.all([
    listTeamRequests(actor, { status: "pending" }),
    listTeamRequests(actor, { status: "upcoming" }),
    listTeamRequests(actor, { limit: 100 }),
  ]);
  const decided = recent.filter((r) => r.status !== "pending");
  const today = todayIn(actor.timezone);
  const weekEnd = addDaysToDate(today, 6);
  const nextWeekEnd = addDaysToDate(today, 13);
  const thisWeek = new Set(upcoming.filter((r) => r.startDate <= weekEnd && r.endDate >= today).map((r) => r.employeeId)).size;
  const nextWeek = new Set(upcoming.filter((r) => r.startDate <= nextWeekEnd && r.endDate > weekEnd).map((r) => r.employeeId)).size;
  const scope = can(actor, "leave.manage") ? "across the company" : "for the people you lead";
  const standfirst = `${word(thisWeek)} away this week, ${word(nextWeek).toLowerCase()} next week ${scope}.${pending.length ? ` ${word(pending.length)} ${pending.length === 1 ? "request is" : "requests are"} waiting on you.` : " Nothing is waiting on you."}`;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Leave", href: "/leave" }, { label: "Team" }]}
        title="Team leave"
        standfirst={standfirst}
        tools={
          <>
            <Link href="/leave/calendar" className="inline-flex min-h-6 items-center text-ui text-ink underline-offset-[0.2em] decoration-line-strong coarse:min-h-11 fine:hover:underline">
              Calendar
            </Link>
            <Link href="/approvals" className="inline-flex min-h-6 items-center text-ui text-ink underline-offset-[0.2em] decoration-line-strong coarse:min-h-11 fine:hover:underline">
              Approvals
            </Link>
          </>
        }
      />
      <div className="space-y-6">
        <Section index={1} title="Waiting for a decision" count={pending.length || undefined} variant="plain">
          <RequestsTable rows={pending} variant="team" caption="Pending team leave requests" emptyTitle="Nothing waiting." emptyDescription="When someone you approve for requests leave, it appears here and in your approvals inbox." />
        </Section>
        <Section index={2} title="Approved and coming up" count={upcoming.length || undefined} variant="plain">
          <RequestsTable rows={upcoming} variant="team" caption="Upcoming approved team leave" emptyTitle="No one is planning time off." emptyDescription="Approved leave that hasn’t ended yet shows here, soonest first." />
        </Section>
        <Section index={3} title="Recently decided" count={decided.length || undefined} variant="plain">
          <RequestsTable rows={decided} variant="team" caption="Recently decided team leave" emptyTitle="No decisions yet." emptyDescription="Approved, rejected and cancelled requests appear here." />
        </Section>
      </div>
    </>
  );
}
