import Link from "next/link";
import { EmptyState } from "@/components/shell/empty-state";
import { StateGlyph } from "@/components/shell/glyphs";
import { Section } from "@/components/shell/section";
import { requirePagePermission } from "@/platform/authz";
import { loadDocContext } from "@/modules/specs/server/page-data";
import { traceabilityMatrix } from "@/modules/specs/model/export";
import { PRIORITY_LABEL } from "@/modules/specs/model/blocks";
import { ClassificationBadge, ProvenanceBadge, ReqKey } from "@/modules/specs/components/badges";
import { cn } from "@/lib/utils";

export const metadata = { title: "Requirement map" };

const KIND = { requirement: "Functional", user_story: "User story", nfr: "Quality target" } as const;
const HEADS = ["Key", "Title", "Type", "Section", "Approach", "Priority", "Came from", "Criteria", "Links to", "Linked from"];

/** The traceability matrix as an operate table (DIRECTION.md §11.10): 32px rows, 13px cells, glyphs for links, never colour cells. */
export default async function TraceabilityPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  const spec = await loadDocContext(actor, id, docId);
  const rows = traceabilityMatrix({ blocks: spec.blocks });
  const base = `/projects/${id}/specs/${docId}`;

  if (rows.length === 0) {
    return <EmptyState piece="lower" hue="teal" title="No requirements yet" description="Each requirement, user story and quality target appears here with its section, module, approach, where it came from and its links." />;
  }
  const unresolved = rows.flatMap((r) => r.traces.filter((t) => !t.resolved).map((t) => `${r.reqKey ?? "New"} → ${t.key}`));
  const linked = rows.filter((r) => r.traces.length > 0 || r.tracedBy.length > 0).length;
  return (
    <div className="space-y-5">
      <p className="kw-settle max-w-[72ch] text-body text-pretty text-ink" style={{ "--i": 1 } as React.CSSProperties}>
        {rows.length} requirements in the draft, {linked} linked to another.{" "}
        {unresolved.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-warn">
            <StateGlyph shape="half" color="warn" size={8} />
            {unresolved.length} link{unresolved.length === 1 ? "" : "s"} point to keys that do not exist ({unresolved.slice(0, 3).join(", ")}).
          </span>
        ) : (
          "Every link points to a real requirement. Keys never change, and withdrawn items stay listed."
        )}
      </p>
      <Section index={2} contentClassName="overflow-x-auto p-0">
        <table className="w-full min-w-[72rem] border-collapse text-left text-cell text-ink">
          <caption className="sr-only">Requirement map</caption>
          <thead>
            <tr>
              {HEADS.map((h) => (
                <th key={h} scope="col" className="h-10 border-b border-line bg-slab-2 px-3 text-micro font-semibold whitespace-nowrap text-ink-muted first:pl-5 last:pr-5">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.blockId} className={cn("border-b border-line align-top last:border-b-0 fine:hover:bg-slab-2", r.status === "withdrawn" && "text-ink-muted")}>
                <td className="px-3 py-2 whitespace-nowrap first:pl-5">
                  <Link href={`${base}#block-${r.blockId}`} className="rounded-xs underline-offset-[0.2em] fine:hover:underline">
                    <ReqKey value={r.reqKey} withdrawn={r.status === "withdrawn"} />
                  </Link>
                </td>
                <td className="max-w-[18rem] min-w-[11rem] px-3 py-2 font-medium">
                  {r.title}
                  {r.status === "withdrawn" && <span className="ml-1 text-ink-muted">(withdrawn)</span>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{KIND[r.kind]}</td>
                <td className="min-w-[13rem] px-3 py-2">
                  <span className="tabular text-ink-muted">{r.sectionNumber}</span> {r.sectionTitle}
                  {r.module && r.module !== r.sectionTitle && <span className="block text-ink-muted">{r.module}</span>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{r.classification ? <ClassificationBadge value={r.classification} /> : <span className="text-ink-muted">—</span>}</td>
                <td className="px-3 py-2 whitespace-nowrap">{PRIORITY_LABEL[r.priority]}</td>
                <td className="px-3 py-2">
                  <ProvenanceBadge provenance={{ kind: r.provenance }} />
                  {r.sourceRef && <span className="mt-0.5 block max-w-[12rem] truncate text-ink-muted">{r.sourceRef}</span>}
                </td>
                <td className="tabular px-3 py-2">{r.kind === "user_story" ? r.acceptanceCriteria : <span className="text-ink-muted">—</span>}</td>
                <td className="tabular px-3 py-2">
                  {r.traces.length === 0 ? (
                    <span className="text-ink-muted">—</span>
                  ) : (
                    r.traces.map((t) => (
                      <span key={t.key} className={cn("flex items-center gap-1.5 whitespace-nowrap", !t.resolved && "text-warn")}>
                        <StateGlyph shape={t.resolved ? "tick" : "half"} color={t.resolved ? "ok" : "warn"} size={t.resolved ? 10 : 8} />
                        {t.key}
                        {!t.resolved && " missing"}
                      </span>
                    ))
                  )}
                </td>
                <td className="tabular px-3 py-2 last:pr-5">{r.tracedBy.length ? r.tracedBy.join(", ") : <span className="text-ink-muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  );
}
