import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { isAppError } from "@/platform/errors";
import { getProject } from "@/modules/clients/service";
import { PROJECT_STATUS_HINTS, PROJECT_STATUS_LABELS, PROJECT_STATUS_TONES, PROJECT_TYPE_LABELS } from "@/modules/clients/labels";
import { dueRisk, dueWords, fmtProjectDay } from "@/modules/clients/format";
import { ProjectTabs, type ProjectTab } from "@/modules/clients/components/project-tabs";

/** Up to five visible tabs; the rest go under More (DIRECTION-V3 §9: six or fewer, plus More). */
const VISIBLE = 5;

/**
 * Shared project frame (SURFACE-GUIDE §13): the client's square avatar beside the project name, one
 * sentence on what the project is and where it stands, the stage badge and the faces of the people on
 * it, then at most six tabs with the rest under More. Team chat is the human channel (CHAT-01); Engine
 * owns Overview, Sources, Ask AI, AI activity and Connected systems; Specs, Proposals and Exports are
 * routes owned by the documents modules. Every route stays where it was.
 */
export default async function ProjectLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let data;
  try {
    data = await getProject(actor, id);
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const { project, client, owner, members, access } = data;

  // Daily order: what people open most comes first; permission rules are unchanged.
  const all: ProjectTab[] = [
    { key: "overview", label: "Overview", segment: "" },
    ...(access.isMember || access.manage ? [{ key: "team", label: "Team chat", segment: "team", hint: "Talk with everyone on this project." } as const] : []),
    { key: "sources", label: "Sources", segment: "sources", hint: "Files, notes and transcripts from the client." },
    ...(can(actor, "specs.read") ? [{ key: "specs", label: "Specs", segment: "specs", hint: "What we agreed to build, version by version." } as const] : []),
    ...(can(actor, "proposals.read") ? [{ key: "proposals", label: "Proposals", segment: "proposals", hint: "Offers and prices we send to the client." } as const] : []),
    { key: "chat", label: "Ask AI", segment: "chat", hint: "Ask questions about this project’s sources." },
    ...(access.contribute
      ? ([
          { key: "elicitation", label: "Analysis", segment: "elicitation", hint: "What AI understood, open questions and spec readiness." },
          { key: "blueprint", label: "Plan", segment: "blueprint", hint: "The one-page plan (Build Blueprint) we walk the client through." },
        ] as const)
      : []),
    ...(can(actor, "exports.create") ? [{ key: "exports", label: "Exports", segment: "exports", hint: "PDF and Word files, and click-through demos." } as const] : []),
    { key: "runs", label: "AI activity", segment: "runs", hint: "Every job AI ran here, step by step." },
    ...(access.manage ? [{ key: "connectors", label: "Connected systems", segment: "connectors", hint: "Client systems AI may read, never change." } as const] : []),
  ];
  // With one hidden section left over, show it instead of a one-item More menu.
  const cut = all.length <= VISIBLE + 1 ? all.length : VISIBLE;
  const tabs = all.map((t, i) => ({ ...t, more: i >= cut }));

  const now = new Date();
  const risk = dueRisk(project.deadline, project.status, now);
  const people = [...members].sort((a, b) => (a.employeeId === project.ownerId ? -1 : b.employeeId === project.ownerId ? 1 : 0));
  const faces = people.slice(0, 4);
  const extra = people.length - faces.length;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "Clients and projects", href: "/clients" },
          ...(can(actor, "clients.manage") || actor.permissions.get("projects.read") === "org" ? [{ label: client.name, href: `/clients/${client.id}` }] : [{ label: client.name }]),
        ]}
        title={
          <span className="flex items-center gap-3">
            <UserAvatar name={client.name} shape="project" size="md" className="max-sm:hidden" />
            <span className="min-w-0">{project.name}</span>
          </span>
        }
        standfirst={
          <>
            {PROJECT_TYPE_LABELS[project.type]} for {client.name}. {PROJECT_STATUS_HINTS[project.status]}
          </>
        }
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <StatusBadge tone={PROJECT_STATUS_TONES[project.status]}>{PROJECT_STATUS_LABELS[project.status]}</StatusBadge>
            {project.deadline && (
              <span className="inline-flex items-center gap-1.5 text-meta text-ink-2">
                {risk ? (
                  <>
                    <StatusBadge tone={risk === "late" ? "danger" : "warning"}>{dueWords(project.deadline, now)}</StatusBadge>
                    <span className="tabular">· {fmtProjectDay(project.deadline, now)}</span>
                  </>
                ) : (
                  <span className="tabular">Due {fmtProjectDay(project.deadline, now)}</span>
                )}
              </span>
            )}
            {!access.contribute && <StatusBadge tone="muted">View only</StatusBadge>}
            {people.length > 0 && (
              <span className="inline-flex items-center gap-2 text-meta text-ink-2">
                <span className="flex -space-x-0.5" aria-hidden>
                  {faces.map((m) => (
                    <UserAvatar key={m.employeeId} name={m.name} src={m.photoFileId ? `/api/files/${m.photoFileId}/avatar` : null} size="xs" className="rounded-full ring-2 ring-canvas" />
                  ))}
                  {extra > 0 && <span className="grid size-[1.625rem] place-items-center rounded-full bg-raised text-count text-ink-2 ring-2 ring-canvas">+{extra}</span>}
                </span>
                <span>
                  {owner?.name ? `${owner.name} owns it` : "No owner yet"} · {people.length} {people.length === 1 ? "person" : "people"}
                </span>
              </span>
            )}
            {people.length === 0 && owner?.name && <span className="text-meta text-ink-2">{owner.name} owns it</span>}
            <span className="tabular text-meta text-ink-3">{project.code}</span>
          </span>
        }
      />
      <div data-tour="project.tabs" className="min-w-0">
        <ProjectTabs projectId={project.id} tabs={tabs} />
      </div>
      {children}
    </>
  );
}
