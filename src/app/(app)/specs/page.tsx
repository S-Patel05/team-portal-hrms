import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { UserAvatar } from "@/components/shell/user-avatar";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { SPEC_LIST_KINDS, listDocuments } from "@/modules/specs/service";
import { CreateSpecDialog } from "@/modules/specs/components/dialogs";
import { SpecRows, SpecSearch } from "@/modules/specs/components/spec-list";

export const metadata = { title: "Specifications" };
export const dynamic = "force-dynamic";

/** "9 specifications · 2 awaiting review · 1 change request proposed." */
function standfirst(docs: { openReviews: number; activeCr: { status: string } | null; currentBaseline: unknown }[], q: string) {
  if (q) return `${docs.length} match${docs.length === 1 ? "es" : ""} “${q}”.`;
  const reviews = docs.filter((d) => d.openReviews > 0).length;
  const crs = docs.filter((d) => d.activeCr).length;
  const baselined = docs.filter((d) => d.currentBaseline).length;
  if (docs.length === 0) return "Requirement documents for client projects live here.";
  const parts = [`${docs.length === 1 ? "1 specification" : `${docs.length} specifications`}, ${baselined} agreed with the client`];
  if (reviews) parts.push(`${reviews} in review`);
  if (crs) parts.push(`${crs} with a change being made`);
  return `${parts.join(", ")}.`;
}

export default async function AllSpecsPage({ searchParams }: { searchParams: Promise<{ q?: string; archived?: string }> }) {
  const sp = await searchParams;
  const actor = await requirePagePermission("specs.read");
  const q = (sp.q ?? "").slice(0, 100);
  const includeArchived = sp.archived === "1";
  const docs = await listDocuments(actor, { q, includeArchived, kinds: SPEC_LIST_KINDS });
  const canCreate = actor.permissions.has("specs.edit") && !actor.readOnly;

  // group by project, most recently updated first
  const groups = new Map<string, { name: string; client: string | null; projectId: string; docs: typeof docs }>();
  for (const d of docs) {
    const g = groups.get(d.projectId) ?? { name: d.projectName, client: d.clientName, projectId: d.projectId, docs: [] };
    g.docs.push(d);
    groups.set(d.projectId, g);
  }

  return (
    <div>
      <PageHeader
        title="Specifications"
        standfirst={standfirst(docs, q)}
        tools={
          canCreate ? (
            <CreateSpecDialog
              trigger={
                <Button variant="node" size="lg" className="hidden md:inline-flex">
                  New specification
                </Button>
              }
            />
          ) : null
        }
      />
      <div className="kw-settle mb-6" style={{ "--i": 1 } as React.CSSProperties}>
        <SpecSearch q={q} includeArchived={includeArchived} action="/specs" />
      </div>
      {docs.length === 0 ? (
        <EmptyState
          piece="lower"
          hue="teal"
          title={q ? `No specification matches “${q}”` : "No specifications yet"}
          description={
            q
              ? "Try a project or client name, or include archived documents."
              : "Specifications you write or are asked to review appear here, grouped by project. Start one from a client project, or create one now."
          }
          action={
            q ? (
              <Button variant="outline" asChild>
                <Link href="/specs">Clear the search</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          {[...groups.values()].map((g, i) => (
            <Section
              key={g.projectId}
              id={`proj-${g.projectId}`}
              index={i + 2}
              title={
                <span className="flex items-center gap-2.5">
                  <UserAvatar name={g.client ?? g.name} shape="project" size="xs" />
                  <Link href={g.docs.length === 1 ? `/projects/${g.projectId}/specs/${g.docs[0]!.id}` : `/projects/${g.projectId}/specs`} className="rounded-[6px] fine:hover:underline">
                    {g.name}
                  </Link>
                </span>
              }
              description={g.client ?? undefined}
              contentClassName="p-0"
            >
              <SpecRows docs={g.docs} timeZone={actor.timezone} showProject={false} />
            </Section>
          ))}
        </div>
      )}
    </div>
  );
}
