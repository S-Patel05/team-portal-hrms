import { PageHeader } from "@/components/shell/page-header";
import { requirePagePermission, can } from "@/platform/authz";
import { ROLE_LABELS } from "@/platform/authz/permissions";
import { listAccessOverview, listAllowlist, listSignInAttempts, listViewAsHistory } from "@/modules/org/service";
import { AccessView } from "@/modules/org/components/access-view";

export const metadata = { title: "Access and roles" };

const TABS = ["people", "matrix", "allowlist", "viewas", "attempts"];

export default async function AccessPage({ searchParams }: { searchParams: Promise<{ tab?: string; employee?: string }> }) {
  const actor = await requirePagePermission("roles.manage");
  const sp = await searchParams;
  const canImpersonate = can(actor, "impersonate");
  const [people, allowlist, attempts, history] = await Promise.all([
    listAccessOverview(actor),
    listAllowlist(actor),
    listSignInAttempts(actor, { limit: 100 }),
    canImpersonate ? listViewAsHistory(actor) : Promise.resolve([]),
  ]);
  const tab = sp.tab && TABS.includes(sp.tab) && (sp.tab !== "viewas" || canImpersonate) ? sp.tab : "people";
  const exceptions = people.reduce((n, p) => n + p.overrides.length, 0);
  const admins = people.filter((p) => p.role === "super_admin" || p.role === "admin").length;
  const owner = people.find((p) => p.isOwner);
  const refused = attempts.filter((a) => a.outcome !== "allowed").length;
  const standfirst = `${people.length} people · ${admins} ${admins === 1 ? "admin" : "admins"} · ${exceptions} individual ${exceptions === 1 ? "exception" : "exceptions"}${owner ? ` · ${owner.name} is the Owner` : " · no Owner recorded"}${refused ? ` · ${refused} refused sign-${refused === 1 ? "in" : "ins"} in the last 100` : ""}.`;
  return (
    <>
      <PageHeader title="Access and roles" standfirst={standfirst} meta={<span className="text-meta text-ink-2">You are {/^[AEIOU]/.test(ROLE_LABELS[actor.role]) ? "an" : "a"} {ROLE_LABELS[actor.role]}. A role gives a set of permissions; you can add or take away single permissions for one person. Changes apply the next time they open a page and are recorded in the audit log.</span>} />
      <AccessView
        people={people}
        viewer={{ id: actor.employeeId, role: actor.role, permissions: [...actor.permissions.keys()] }}
        timeZone={actor.timezone}
        initialEmployee={sp.employee && /^[0-9a-f-]{36}$/i.test(sp.employee) ? sp.employee : null}
        initialTab={tab}
        allowlist={allowlist}
        attempts={attempts.map((a) => ({ id: a.id, email: a.email, method: a.method, outcome: a.outcome, reason: a.reason, hostedDomain: a.hostedDomain, employeeName: a.employeeName, ipAddress: a.ipAddress, createdAt: a.createdAt }))}
        viewAsHistory={history}
        canImpersonate={canImpersonate}
        canManagePeople={can(actor, "people.manage")}
      />
    </>
  );
}
