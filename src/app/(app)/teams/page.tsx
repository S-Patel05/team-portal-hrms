import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { ChevronRight, UsersRound } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cityOf } from "@/components/shell/city";
import { requirePagePermission, can } from "@/platform/authz";
import { listTeamTypes, listTeams } from "@/modules/org/service";
import { NewTeamPanel, TeamTypesManager } from "@/modules/org/components/team-forms";

export const metadata = { title: "Teams" };

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ archived?: string }> }) {
  const actor = await requirePagePermission("people.read");
  const showArchived = (await searchParams).archived === "1";
  const canManage = can(actor, "teams.manage");
  const [teams, types] = await Promise.all([listTeams(actor, { includeArchived: showArchived && canManage }), listTeamTypes(actor)]);
  const byType = new Map<string, typeof teams>();
  for (const t of teams) byType.set(t.typeName, [...(byType.get(t.typeName) ?? []), t]);
  const live = teams.filter((t) => !t.archivedAt);
  const largest = live.length ? live.reduce((a, b) => (b.memberCount > a.memberCount ? b : a)) : null;
  const unled = live.filter((t) => t.leads.length === 0).length;
  const standfirst =
    live.length === 0
      ? canManage
        ? "No teams yet. Create the first one, then add people to it; leads approve their team’s requests."
        : "No teams yet. They appear here once an admin or manager creates them."
      : `Who works together, and who leads them. ${live.length} ${live.length === 1 ? "team" : "teams"}${largest ? `; ${largest.name} is the largest with ${largest.memberCount} people` : ""}${unled ? `; ${unled} without a lead` : ""}.`;

  return (
    <>
      <PageHeader title="Teams" standfirst={standfirst} tools={canManage ? <NewTeamPanel types={types} /> : undefined} />
      <div className="kw-settle min-w-0 space-y-8" style={{ "--i": 1 } as React.CSSProperties}>
        {teams.length === 0 ? (
          <EmptyState icon={UsersRound} hue="blue" title="No teams yet." description={canManage ? "Create the first team with New team, then add people to it. Team leads approve their team’s requests." : "Teams appear here once an admin or manager creates them."} />
        ) : (
          [...byType.entries()].map(([typeName, list]) => (
            <section key={typeName} aria-labelledby={`type-${typeName}`} className="space-y-3">
              <h2 id={`type-${typeName}`} className="flex items-baseline gap-2 text-section text-ink">
                {typeName} <span className="tabular text-meta font-normal text-ink-2">{list.length === 1 ? "1 team" : `${list.length} teams`}</span>
              </h2>
              <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {list.map((t) => {
                  const faces = t.members.slice(0, 3);
                  return (
                    <li key={t.id}>
                      <Link
                        href={`/teams/${t.id}`}
                        className="kw-card kw-press flex h-full min-h-36 flex-col gap-4 p-5 transition-shadow duration-(--dur-hover) ease-out fine:hover:shadow-2"
                      >
                        <span className="flex items-start gap-3">
                          <AreaTile icon={UsersRound} hue="blue" size="md" />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-row text-ink">{t.name}</span>
                              {t.archivedAt && (
                                <StatusBadge tone="neutral" size="sm">
                                  Archived
                                </StatusBadge>
                              )}
                            </span>
                            <span className="mt-0.5 block text-body text-ink-2">{t.leads.length ? `Led by ${t.leads.map((l) => l.name).join(" and ")}` : "No lead yet"}</span>
                          </span>
                          <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-ink-3" />
                        </span>
                        {t.description && <span className="line-clamp-2 text-body text-ink-2">{t.description}</span>}
                        <span className="mt-auto flex items-center gap-3">
                          <span className="flex -space-x-2" aria-hidden>
                            {faces.map((m) => (
                              <UserAvatar key={m.employeeId} name={m.name} src={m.photoUrl} size="sm" className="ring-2 ring-surface" />
                            ))}
                          </span>
                          <span className="tabular text-meta text-ink-2">
                            {t.memberCount === 1 ? "1 person" : `${t.memberCount} people`}
                            {t.timezones.length > 0 && ` · ${t.timezones.map((z) => cityOf(z)).join(" and ")}`}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
        {canManage && (
          <p>
            <Link href={showArchived ? "/teams" : "/teams?archived=1"} className="inline-flex min-h-11 items-center text-ui font-semibold text-action-ink underline-offset-[0.2em] fine:min-h-8 fine:hover:underline">
              {showArchived ? "Hide archived teams" : "Show archived teams"}
            </Link>
          </p>
        )}
        {canManage && (
          <Section title="Kinds of team" description="Used to group the teams above, for example Engineering or Client Pod." index={2} className="max-w-2xl">
            <TeamTypesManager types={types} canManage={canManage} />
          </Section>
        )}
      </div>
    </>
  );
}
