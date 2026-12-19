import Link from "next/link";
import { forbidden } from "next/navigation";
import { Building2, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { listAssignablePeople, listClientOptions, listClients, listProjects } from "@/modules/clients/service";
import { ClientFormDialog } from "@/modules/clients/components/client-form-dialog";
import { ProjectFormDialog } from "@/modules/clients/components/project-form-dialog";
import { ClientsTable, ProjectsTable } from "@/modules/clients/components/engine-tables";
import { cn } from "@/lib/utils";

export const metadata = { title: "Clients and projects" };

/** Operate (DIRECTION.md §11.9): the engine's front door. One node: New project. */
export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const actor = await requirePageActor();
  if (!can(actor, "projects.read") && !can(actor, "clients.manage")) forbidden();
  const { view: rawView, q } = await searchParams;
  const view = rawView === "clients" ? "clients" : "projects";
  const canClients = can(actor, "clients.manage");
  const canProjects = can(actor, "projects.manage");

  const [projectRows, clientRows, clientOptions, people] = await Promise.all([
    listProjects(actor, { q }),
    listClients(actor, { includeArchived: view === "clients", q }),
    canProjects ? listClientOptions(actor) : Promise.resolve([]),
    canProjects ? listAssignablePeople(actor) : Promise.resolve([]),
  ]);
  const projectsByClient = new Map<string, number>();
  for (const p of projectRows) projectsByClient.set(p.clientId, (projectsByClient.get(p.clientId) ?? 0) + 1);
  const seeAll = can(actor, "projects.manage") || actor.permissions.get("projects.read") === "org";
  const live = projectRows.filter((p) => p.status !== "on_hold" && p.status !== "closed").length;
  const inProposal = projectRows.filter((p) => p.status === "proposal").length;
  const clientsLive = clientRows.filter((c) => c.status !== "archived").length;
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

  const standfirst = seeAll
    ? `${n(live, "active project")} for ${n(clientsLive, "client")}.${inProposal ? ` ${inProposal} ${inProposal === 1 ? "is" : "are"} waiting for the client to decide.` : ""}`
    : projectRows.length
      ? `You are on ${n(projectRows.length, "client project")}. Each one holds its files, chat and specification.`
      : "Client projects you work on show up here.";

  const chip = (active: boolean) =>
    cn(
      "inline-flex h-[2.125rem] items-center gap-1.5 rounded-[9px] px-3.5 text-ui transition-[background-color,color,box-shadow] duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus coarse:h-[2.375rem]",
      active ? "bg-surface font-semibold text-ink shadow-1" : "font-medium text-ink-2 fine:hover:text-ink",
    );

  return (
    <>
      <PageHeader
        title="Clients and projects"
        standfirst={standfirst}
        tools={
          <>
            {canClients && (
              <ClientFormDialog
                trigger={
                  <Button variant="outline">
                    <Building2 data-icon="inline-start" />
                    New client
                  </Button>
                }
              />
            )}
            {canProjects && (
              <ProjectFormDialog
                clients={clientOptions}
                people={people}
                trigger={
                  <Button variant="node">
                    <Plus data-icon="inline-start" />
                    New project
                  </Button>
                }
              />
            )}
          </>
        }
      />

      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <nav aria-label="View" className="inline-flex h-10 items-center gap-0.5 self-start rounded-[var(--r-control)] bg-raised p-[3px] ring-1 ring-inset ring-line coarse:h-11">
          <Link href="/clients" aria-current={view === "projects" ? "page" : undefined} className={chip(view === "projects")}>
            Projects <span className="tabular text-meta text-ink-2">{projectRows.length}</span>
          </Link>
          <Link href="/clients?view=clients" aria-current={view === "clients" ? "page" : undefined} className={chip(view === "clients")}>
            Clients <span className="tabular text-meta text-ink-2">{clientRows.length}</span>
          </Link>
        </nav>
        <form className="relative w-full md:max-w-xs" role="search">
          {view === "clients" && <input type="hidden" name="view" value="clients" />}
          <label htmlFor="clients-q" className="sr-only">
            {view === "projects" ? "Search projects" : "Search clients"}
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" aria-hidden />
          <Input id="clients-q" name="q" type="search" defaultValue={q ?? ""} placeholder={view === "projects" ? "Project, code or client" : "Client name"} className="pl-9" />
        </form>
      </div>

      {view === "projects" ? (
        projectRows.length === 0 ? (
          <EmptyState
            piece="lower"
            title={q ? `No project matches “${q}”.` : seeAll ? "No client projects yet." : "You’re not on a client project yet."}
            description={
              q
                ? "Try the client’s name or the project code."
                : canProjects
                  ? "Start a project for a client, add the people working on it, then give AI the call notes, documents and spreadsheets to read."
                  : "When a manager adds you to one, it appears here with its files and team chat. You don’t need to do anything."
            }
            action={canProjects && !q ? <ProjectFormDialog clients={clientOptions} people={people} trigger={<Button variant="outline">New project</Button>} /> : undefined}
          />
        ) : (
          <ProjectsTable
            timeZone={actor.timezone}
            rows={projectRows.map((p) => ({
              id: p.id,
              name: p.name,
              code: p.code,
              type: p.type,
              status: p.status,
              clientName: p.clientName,
              deadline: p.deadline,
              ownerName: p.ownerName,
              sourceCount: p.sourceCount,
              memberCount: p.memberCount,
              updatedAt: p.updatedAt.toISOString(),
            }))}
          />
        )
      ) : clientRows.length === 0 ? (
        <EmptyState
          icon={Building2} hue="blue"
          title={q ? `No client matches “${q}”.` : "No clients yet."}
          description={canClients ? "Add the companies you are talking to. Projects, contacts and notes hang off each client." : "Clients appear here once you are on one of their projects."}
          action={canClients && !q ? <ClientFormDialog trigger={<Button variant="outline">New client</Button>} /> : undefined}
        />
      ) : (
        <ClientsTable
          rows={clientRows.map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status,
            industry: c.industry,
            location: c.location,
            primaryContact: c.primaryContact,
            projectCount: seeAll ? c.activeProjectCount : (projectsByClient.get(c.id) ?? 0),
          }))}
        />
      )}
    </>
  );
}
