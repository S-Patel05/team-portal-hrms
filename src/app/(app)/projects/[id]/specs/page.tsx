import { notFound } from "next/navigation";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { isUuid } from "@/platform/ids";
import { SPEC_LIST_KINDS, getProjectInfo, listDocuments } from "@/modules/specs/service";
import { CreateSpecDialog } from "@/modules/specs/components/dialogs";
import { SpecRows, SpecSearch } from "@/modules/specs/components/spec-list";

export const metadata = { title: "Project specifications" };
export const dynamic = "force-dynamic";

export default async function ProjectSpecsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ q?: string; archived?: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const actor = await requirePagePermission("specs.read");
  const q = (sp.q ?? "").slice(0, 100);
  const includeArchived = sp.archived === "1";
  const [project, docs] = await Promise.all([getProjectInfo(actor, id), listDocuments(actor, { projectId: id, q, includeArchived, kinds: SPEC_LIST_KINDS })]);
  const canCreate = actor.permissions.has("specs.edit") && !actor.readOnly;
  const baselined = docs.filter((d) => d.currentBaseline).length;
  const reviews = docs.filter((d) => d.openReviews > 0).length;

  const create = canCreate ? (
    <CreateSpecDialog
      projectId={id}
      projectName={project?.name}
      clientName={project?.clientName}
      trigger={
        <Button variant="node" size="lg" className="hidden md:inline-flex">
          New specification
        </Button>
      }
    />
  ) : null;

  return (
    <div className="space-y-5">
      {/* Inside the project frame: the section's own head is a Sub title and one sentence of state. */}
      <div className="kw-settle flex flex-col gap-3 md:flex-row md:items-end md:justify-between" style={{ "--i": 1 } as React.CSSProperties}>
        <div className="max-w-[72ch]">
          <h2 className="kw-sub text-ink">Specifications</h2>
          <p className="mt-1 text-body text-pretty text-ink">
            {docs.length === 0
              ? "Nothing written for this project yet."
              : `${docs.length === 1 ? "1 specification" : `${docs.length} specifications`}, ${baselined} agreed with the client${reviews ? `, ${reviews} in review` : ""}. Every version, past and present, stays readable.`}
          </p>
        </div>
        {docs.length > 0 && create}
      </div>
      <SpecSearch q={q} includeArchived={includeArchived} action={`/projects/${id}/specs`} />
      {docs.length === 0 ? (
        <EmptyState
          piece="lower"
          hue="teal"
          title={q ? `No specification matches “${q}”` : "No specifications for this project yet"}
          description={q ? "Try another title, or include archived documents." : "Write the first draft from the sources you added, or start from the portal outline. Each requirement gets its key as you write."}
          action={q ? undefined : create ?? undefined}
        />
      ) : (
        <Section index={2} contentClassName="p-0">
          <SpecRows docs={docs} timeZone={actor.timezone} showProject={false} />
        </Section>
      )}
    </div>
  );
}
