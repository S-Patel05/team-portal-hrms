import { notFound } from "next/navigation";
import { ExternalLink, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { UserAvatar } from "@/components/shell/user-avatar";
import { dueRisk, dueWords, fmtProjectDay } from "@/modules/clients/format";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { isAppError } from "@/platform/errors";
import { getClient, listAssignablePeople } from "@/modules/clients/service";
import { CLIENT_STATUS_LABELS, PROJECT_STATUS_LABELS, PROJECT_STATUS_TONES, PROJECT_TYPE_LABELS } from "@/modules/clients/labels";
import { ClientFormDialog } from "@/modules/clients/components/client-form-dialog";
import { ContactsPanel } from "@/modules/clients/components/contacts-panel";
import { ProjectFormDialog } from "@/modules/clients/components/project-form-dialog";

export const metadata = { title: "Client" };

/** Operate (DIRECTION.md §11.9): client facts ledger + projects ledger. One node: New project. */
export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let data;
  try {
    data = await getClient(actor, id);
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const { client, contacts, projects, owner, canManage } = data;
  const canProjects = can(actor, "projects.manage");
  const people = canProjects ? await listAssignablePeople(actor) : [];
  const live = projects.filter((p) => p.status !== "on_hold" && p.status !== "closed").length;
  const primary = contacts.find((c) => c.isPrimary);
  const facts = [client.industry, client.location].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Clients and projects", href: "/clients?view=clients" }, { label: client.name }]}
        title={
          <span className="flex items-center gap-3">
            <UserAvatar name={client.name} shape="project" size="md" className="max-sm:hidden" />
            <span className="min-w-0">{client.name}</span>
          </span>
        }
        standfirst={
          <>
            {facts ? `${facts}. ` : ""}
            {live === 0 ? "No active projects" : `${live} active ${live === 1 ? "project" : "projects"}`}
            {primary ? `; ${primary.name} is the main contact.` : "."}
          </>
        }
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <StatusBadge status={client.status}>{CLIENT_STATUS_LABELS[client.status]}</StatusBadge>
            <span className="text-meta text-ink-2">
              Client since <DateTimeText value={client.createdAt} timeZone={actor.timezone} format="date" />
            </span>
          </span>
        }
        tools={
          <>
            {canManage && (
              <ClientFormDialog
                initial={{
                  id: client.id,
                  name: client.name,
                  industry: client.industry ?? "",
                  website: client.website ?? "",
                  location: client.location ?? "",
                  status: client.status,
                  notes: client.notes ?? "",
                }}
                trigger={
                  <Button variant="outline">
                    <Pencil data-icon="inline-start" />
                    Edit client
                  </Button>
                }
              />
            )}
            {canProjects && client.status !== "archived" && (
              <ProjectFormDialog
                clients={[{ id: client.id, name: client.name }]}
                defaultClientId={client.id}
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="min-w-0 space-y-6">
          {projects.length === 0 ? (
            <EmptyState piece="lower" title="No projects for this client yet." description="Start a project when the client has a problem to solve. Its files, chat and specification live on the project." />
          ) : (
            <Section title="Projects" count={projects.length} index={1}>
              <Ledger>
                {projects.map((p) => (
                  <LedgerRow
                    key={p.id}
                    href={`/projects/${p.id}`}
                    lines={2}
                    label={p.name}
                    meta={
                      <span className="inline-flex items-center gap-1.5">
                        <UserAvatar name={p.ownerName} size="2xs" />
                        {p.ownerName} owns it · {PROJECT_TYPE_LABELS[p.type]}
                      </span>
                    }
                    state={<StatusBadge tone={PROJECT_STATUS_TONES[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</StatusBadge>}
                    value={
                      p.deadline ? (
                        dueRisk(p.deadline, p.status) ? (
                          <StatusBadge tone={dueRisk(p.deadline, p.status) === "late" ? "danger" : "warning"} size="sm">
                            {dueWords(p.deadline)}
                          </StatusBadge>
                        ) : (
                          <span className="tabular">Due {fmtProjectDay(p.deadline)}</span>
                        )
                      ) : (
                        <span className="text-ink-2">No deadline</span>
                      )
                    }
                  />
                ))}
              </Ledger>
            </Section>
          )}
          <Section title="Notes" index={2}>
            {client.notes ? <p className="max-w-[68ch] text-body whitespace-pre-wrap text-ink">{client.notes}</p> : <p className="text-body text-ink-2">Nothing noted yet. Edit the client to add what the team should know.</p>}
          </Section>
        </div>
        <div className="min-w-0 space-y-6">
          <Section title="Company" index={3}>
            <KeyValueGrid
              columns={1}
              items={[
                {
                  label: "Website",
                  value: client.website ? (
                    <a href={client.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
                      {client.website.replace(/^https?:\/\//, "")}
                      <ExternalLink className="size-3 stroke-[1.5]" aria-hidden />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                  ) : null,
                },
                {
                  label: "Account owner",
                  value: owner?.name ? (
                    <span className="inline-flex items-center gap-2">
                      <UserAvatar name={owner.name} size="xs" />
                      {owner.name}
                    </span>
                  ) : null,
                },
              ]}
            />
          </Section>
          <ContactsPanel
            clientId={client.id}
            canManage={canManage}
            contacts={contacts.map((c) => ({ id: c.id, name: c.name, title: c.title, email: c.email, phone: c.phone, isPrimary: c.isPrimary }))}
          />
        </div>
      </div>
    </>
  );
}
