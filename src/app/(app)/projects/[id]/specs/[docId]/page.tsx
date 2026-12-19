import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTimeText } from "@/components/shell/date-time-text";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { isUuid } from "@/platform/ids";
import { listThreads, loadSpec } from "@/modules/specs/service";
import { loadDocContext, loadVersions, orNotFound } from "@/modules/specs/server/page-data";
import { SpecReader } from "@/modules/specs/components/spec-reader";
import { SpecOverview } from "@/modules/specs/components/overview";
import { VersionSwitcher } from "@/modules/specs/components/version-switcher";
import { VersionStateBadge } from "@/modules/specs/components/badges";
import { requirementCounts } from "@/modules/specs/model/export";
import { versionOptionLabel, versionWord } from "@/modules/specs/components/words";
import { Columns2, Info } from "lucide-react";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "Specification" };

export default async function SpecReaderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; docId: string }>;
  searchParams: Promise<{ v?: string; thread?: string }>;
}) {
  const { id, docId } = await params;
  const { v, thread } = await searchParams;
  const actor = await requirePagePermission("specs.read");
  const companyName = (await loadCompanySettings()).name;
  const ctx = await loadDocContext(actor, id, docId);
  if (v && !isUuid(v)) notFound();
  const spec = v ? await orNotFound(loadSpec(actor, docId, { versionId: v })) : ctx;
  const [versions, threads] = await Promise.all([loadVersions(actor, docId), listThreads(actor, docId, spec.blocks)]);
  const base = `/projects/${id}/specs/${docId}`;
  const viewingVersion = spec.viewing.kind === "version" ? spec.viewing.version : null;
  const options = [
    { ref: "draft", label: "The draft (latest)" },
    ...versions.map((x) => ({ ref: x.id, label: versionOptionLabel({ ...x, note: null }) })),
  ];
  const doc = ctx.document;
  const counts = requirementCounts(spec.blocks);
  const total = counts.requirements + counts.stories + counts.nfrs;
  const viewingLabel = viewingVersion ? versionWord(viewingVersion.label, true) : "The draft";
  const kicker = {
    left: `${companyName} · for ${doc.clientName ?? doc.projectName}`,
    right: (
      <>
        {viewingLabel} · <DateTimeText value={viewingVersion ? viewingVersion.createdAt : ctx.draft.updatedAt} timeZone={actor.timezone} format="date" />
      </>
    ),
  };

  return (
    <div>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <VersionSwitcher base={base} value={viewingVersion?.id ?? "draft"} options={options} />
        <div className="flex flex-wrap items-center gap-2">
          {viewingVersion && <VersionStateBadge state={viewingVersion.state} baselineNo={viewingVersion.baselineNo} />}
          {viewingVersion && (
            <Button variant="outline" size="sm" asChild>
              <Link href={`${base}/compare?a=${viewingVersion.id}&b=draft`}>
                <Columns2 data-icon="inline-start" /> Compare with the draft
              </Link>
            </Button>
          )}
        </div>
      </div>

      {viewingVersion && (
        <p className="-mt-2 mb-5 flex items-start gap-2 text-ui text-ink-2">
          <Info className="mt-0.5 size-4 shrink-0 text-info-ink" aria-hidden />
          <span>
            You are reading <span className="font-semibold text-ink">{versionWord(viewingVersion.label)}</span>
            {viewingVersion.note ? ` (${viewingVersion.note})` : ""}, saved by {viewingVersion.createdByName}. A saved version never changes.
          </span>
        </p>
      )}

      {/* A brief's or proposal's client document carries no requirement blocks (they are tables written from the
          spec), so the requirement counts and completeness gates of a specification do not apply to it. */}
      {ctx.document.kind !== "proposal" && (
        <div className="mb-6">
          <SpecOverview blocks={spec.blocks} gates={spec.gates} questionsHref={`${base}/questions`} showGates={!viewingVersion} index={2} />
        </div>
      )}

      <SpecReader
        documentId={docId}
        blocks={spec.blocks}
        threads={threads}
        viewingLabel={viewingVersion ? versionWord(viewingVersion.label, true) : "Draft"}
        canComment={spec.capabilities.canComment}
        canSeePricing={spec.capabilities.canViewPricing}
        initialThreadId={thread ?? null}
        kicker={kicker}
        facts={`${viewingLabel} · ${total} requirement${total === 1 ? "" : "s"}`}
      />
    </div>
  );
}
