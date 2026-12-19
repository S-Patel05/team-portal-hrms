import { requirePageActor, can } from "@/platform/authz";
import { todayIn } from "@/platform/time";
import { getDecidedByMe, getDelegations, getInbox, getMyRequests, getSeenSetting, listApprovalTypeOptions } from "@/modules/approvals-ui/service";
import { listEmployeeOptions } from "@/modules/org/service";
import { ApprovalsView } from "@/modules/approvals-ui/components/approvals-view";

export const metadata = { title: "Approvals" };

const TABS = ["inbox", "mine", "decided", "delegation"];

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ tab?: string; request?: string }> }) {
  const actor = await requirePageActor();
  const sp = await searchParams;
  const [inbox, mine, decided, delegations, people, seen] = await Promise.all([
    getInbox(actor),
    getMyRequests(actor),
    getDecidedByMe(actor),
    getDelegations(actor),
    can(actor, "people.read") ? listEmployeeOptions(actor) : Promise.resolve([]),
    getSeenSetting(actor),
  ]);
  const tab = sp.tab && TABS.includes(sp.tab) ? sp.tab : "inbox";
  const request = sp.request && /^[0-9a-f-]{36}$/i.test(sp.request) ? sp.request : null;
  return (
    <ApprovalsView
      inbox={inbox}
      mine={mine}
      decided={decided}
      delegations={delegations}
      people={people.filter((p) => p.id !== actor.employeeId).map((p) => ({ id: p.id, name: p.name }))}
      types={listApprovalTypeOptions()}
      timeZone={actor.timezone}
      today={todayIn(actor.timezone)}
      initialTab={tab}
      initialRequest={request}
      shareSeen={seen.shareSeen}
    />
  );
}
