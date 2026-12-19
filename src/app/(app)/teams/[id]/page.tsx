import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { cityOf } from "@/components/shell/city";
import { requirePagePermission, can } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { getTeam, listEmployeeOptions, listTeamTypes } from "@/modules/org/service";
import { ArchiveTeamButton, EditTeamToggle, TeamMembersManager } from "@/modules/org/components/team-forms";

export const metadata = { title: "Team" };

export default async function TeamPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const actor = await requirePagePermission("people.read");
  const team = await getTeam(actor, id).catch((e) => {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const canManage = can(actor, "teams.manage");
  const [types, people] = await Promise.all([listTeamTypes(actor), canManage ? listEmployeeOptions(actor) : Promise.resolve([])]);
  const leads = team.members.filter((m) => m.isLead);
  const cities = [...new Set(team.members.map((m) => cityOf(m.timezone)))];
  const n = team.members.length;
  const standfirst = `${team.typeName} · ${n} ${n === 1 ? "member" : "members"}${cities.length ? ` in ${cities.join(" and ")}` : ""} · ${leads.length ? `led by ${leads.map((l) => l.name).join(", ")}` : "no lead yet"}${team.archivedAt ? " · archived" : ""}.`;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Teams", href: "/teams" }, { label: team.name }]}
        title={team.name}
        clocks
        standfirst={standfirst}
        meta={
          <>
            {team.description && <span className="text-cell text-ink-muted">{team.description}</span>}
            {team.archivedAt && <StatusBadge status="archived" />}
          </>
        }
        tools={
          canManage ? (
            <>
              {!team.archivedAt && <EditTeamToggle types={types} team={{ id: team.id, name: team.name, teamTypeId: team.teamTypeId, description: team.description }} />}
              <ArchiveTeamButton teamId={team.id} teamName={team.name} archived={Boolean(team.archivedAt)} />
            </>
          ) : undefined
        }
      />
      <Section
        title="Members"
        count={n || undefined}
        description={canManage ? "Leads receive this team’s approvals. Each person has one primary team, used for routing and reports." : "Leads receive this team’s approvals."}
        index={1}
      >
        <TeamMembersManager
          teamId={team.id}
          teamName={team.name}
          members={team.members}
          candidates={people.map((p) => ({ id: p.id, name: p.name, designation: p.designation }))}
          canManage={canManage && !team.archivedAt}
          initialIso={new Date().toISOString()}
        />
      </Section>
    </>
  );
}
