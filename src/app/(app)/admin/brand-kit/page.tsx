import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { AreaTile } from "@/components/shell/area-tile";
import { requirePagePermission } from "@/platform/authz";
import { canEditSignedCopyIssuers, getKitOverview, signedCopyIssuerCandidates } from "@/modules/brandkit/service";
import { KitEditor } from "@/modules/brandkit/components/kit-editor";
import { ActiveKit } from "@/modules/brandkit/components/kit-overview";
import { StartDraftButton } from "@/modules/brandkit/components/start-draft-button";
import { OutputList, OutputRow, dayText } from "@/modules/exports/components/output-row";
import { Palette } from "lucide-react";

export const metadata = { title: "Brand and legal kit" };
export const dynamic = "force-dynamic";

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Brand and legal kit (SURFACE-GUIDE §14, §15): the page header says which version is in use and
 * what is in progress (once: no badge repeats it), the draft editor with its sticky action bar,
 * the version in use with paper previews, then the history in the shared row anatomy.
 */
export default async function BrandKitPage() {
  const actor = await requirePagePermission("brandkit.manage");
  const { active, draft, history, draftProblems } = await getKitOverview(actor);
  const writable = !actor.readOnly;
  const [issuerCandidates, canEditIssuers] = draft ? await Promise.all([signedCopyIssuerCandidates(actor), canEditSignedCopyIssuers(actor)]) : [[], false];

  const standfirst = active ? (
    <>
      Version {active.version} has been in use since {dayText(active.publishedAt!, actor.timezone)}, on {n(active.usage.exports, "file")} and {n(active.usage.shareLinks, "client link")}.{" "}
      {draft
        ? `Draft version ${draft.version} is in progress${draftProblems.length ? ` with ${n(draftProblems.length, "thing")} left to finish` : " and ready to publish"}.`
        : "Every new file and link uses it until you publish the next version."}
    </>
  ) : draft ? (
    `First-time setup is in progress${draftProblems.length ? `: ${n(draftProblems.length, "thing")} left before it can be published` : " and ready to publish"}.`
  ) : (
    "Nothing is published yet. Exports and client links need it: company details, logo and terms, and if you like the seal and a signature."
  );

  return (
    <>
      <PageHeader
        title="Brand and legal kit"
        standfirst={standfirst}
        meta={
          <>
            {!active && <StatusBadge tone="wait">Not set up</StatusBadge>}
            {draft && <StatusBadge tone="neutral">Draft · not used yet</StatusBadge>}
          </>
        }
        tools={active && !draft && writable ? <StartDraftButton label={`Start version ${active.version + 1}`} phoneNode /> : null}
      />

      {!active && !draft && (
        <EmptyState
          icon={Palette}
          hue="gold"
          title="Set up the brand and legal kit"
          description="Company details, logo and terms, and if you like the seal and a signature. It takes about 5 minutes. Every file and client link remembers the version it used."
          action={writable ? <StartDraftButton label="Start setup" /> : undefined}
        />
      )}

      {draft && (
        <Section index={1} variant="plain" id="draft" title={active ? `Draft version ${draft.version}` : "First-time setup"} className="mb-10">
          <KitEditor draft={draft} problems={draftProblems} previousVersion={active?.version ?? null} issuers={{ candidates: issuerCandidates, canEdit: canEditIssuers && writable }} />
        </Section>
      )}

      {active && (
        <Section index={draft ? 2 : 1} variant="plain" id="active" title={`In use · version ${active.version}`} className="mb-10">
          <ActiveKit kit={active} timeZone={actor.timezone} />
        </Section>
      )}

      {history.length > 0 && (
        <Section index={draft && active ? 3 : 2} title="Version history" count={history.length} description="Published versions never change. Older files and client links keep the version they were made with.">
          <OutputList label="Published versions">
            {history.map((k) => (
              <OutputRow
                key={k.id}
                lead={<AreaTile icon={Palette} hue={k.isActive ? "gold" : "slate"} size="sm" />}
                title={
                  <>
                    Version {k.version} <span className="font-normal text-ink-2">· {k.changeNote || (k.version === 1 ? "First published version" : "No note about what changed")}</span>
                  </>
                }
                sentence={
                  <span className="tabular">
                    Published {dayText(k.publishedAt!, actor.timezone)} by {k.publishedByName ?? "someone no longer here"} · used by {n(k.usage.exports, "file")} and {n(k.usage.shareLinks, "client link")}
                  </span>
                }
                status={k.isActive ? <StatusBadge tone="ok">In use</StatusBadge> : <StatusBadge tone="neutral">Replaced</StatusBadge>}
              />
            ))}
          </OutputList>
        </Section>
      )}
    </>
  );
}
