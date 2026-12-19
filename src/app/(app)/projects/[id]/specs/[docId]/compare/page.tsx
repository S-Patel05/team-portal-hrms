import { notFound } from "next/navigation";
import { versionOptionLabel, versionWord } from "@/modules/specs/components/words";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePagePermission } from "@/platform/authz";
import { isUuid } from "@/platform/ids";
import { compareVersions } from "@/modules/specs/service";
import { loadDocContext, loadVersions, orNotFound } from "@/modules/specs/server/page-data";
import { ComparePicker, DiffView } from "@/modules/specs/components/diff-view";

export const metadata = { title: "Compare versions" };

export default async function ComparePage({ params, searchParams }: { params: Promise<{ id: string; docId: string }>; searchParams: Promise<{ a?: string; b?: string }> }) {
  const { id, docId } = await params;
  const sp = await searchParams;
  const actor = await requirePagePermission("specs.read");
  await loadDocContext(actor, id, docId);
  const versions = await loadVersions(actor, docId);
  const base = `/projects/${id}/specs/${docId}`;
  const valid = (r: string | undefined) => r === "draft" || (r !== undefined && isUuid(r));
  if ((sp.a && !valid(sp.a)) || (sp.b && !valid(sp.b))) notFound();

  if (versions.length === 0) {
    return <EmptyState piece="lower" hue="teal" title="Nothing to compare yet" description="Save a version of the draft first. Then you can read any two versions, or a version and the draft, side by side." />;
  }
  // default: current baseline (or latest version) → working draft
  const baselined = versions.find((v) => v.state === "baselined");
  const a = sp.a ?? (baselined ?? versions[0]).id;
  const b = sp.b ?? "draft";
  const result = await orNotFound(compareVersions(actor, docId, a, b));
  const options = [
    { ref: "draft", label: "The draft (latest)" },
    ...versions.map((v) => ({ ref: v.id, label: versionOptionLabel({ ...v, note: null }) })),
  ];
  const s = result.diff.stats;
  const changed = s.added + s.modified + s.removed;
  const la = versionWord(result.a.label, true);
  const lb = versionWord(result.b.label);
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <ComparePicker base={base} a={a} b={b} options={options} />
        <p className="text-body text-ink">
          {result.diff.identical
            ? `${la} and ${lb} are the same.`
            : `From ${la} to ${lb}: ${changed} part${changed === 1 ? "" : "s"} changed${s.moved ? `, ${s.moved} moved` : ""}.`}
        </p>
      </div>
      <DiffView diff={result.diff} labels={{ a: la, b: lb }} />
    </div>
  );
}
