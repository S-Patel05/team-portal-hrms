import Link from "next/link";
import { SHEET_INK } from "@/modules/specs/components/sheet-ink";
import { versionWord } from "@/modules/specs/components/words";
import { EmptyState } from "@/components/shell/empty-state";
import { StateGlyph } from "@/components/shell/glyphs";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { cn } from "@/lib/utils";
import { loadProposal, orNotFound } from "@/modules/proposals/page-data";
import { getNarrativeVersion, latestDraftRun, listNarrativeVersions } from "@/modules/proposals/service";
import { NarrativeView } from "@/modules/proposals/components/narrative-view";
import { DraftButton, NarrativeEditor } from "@/modules/proposals/components/narrative-editor";
import { narrativeLabels, setupLabel } from "@/modules/proposals/model";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "Document text" };

/**
 * The client document's text (DIRECTION.md §11.11): read it on a US-Letter paper sheet, edit
 * it in the same measure, with every version as a ledger row in the rail.
 */
export default async function ProposalDocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; proposalId: string }>;
  searchParams: Promise<{ v?: string; mode?: string }>;
}) {
  const actor = await requirePageActor();
  const companyName = (await loadCompanySettings()).name;
  const { id, proposalId } = await params;
  const sp = await searchParams;
  const p = await loadProposal(actor, proposalId);
  const [versions, lastRun] = await Promise.all([orNotFound(listNarrativeVersions(actor, p.id)), orNotFound(latestDraftRun(actor, p.id))]);
  const requested = sp.v && /^\d+$/.test(sp.v) ? Number(sp.v) : null;
  const viewing = requested && requested !== p.narrative?.versionNo ? await orNotFound(getNarrativeVersion(actor, p.id, requested)) : p.narrative;
  const isOld = Boolean(viewing && p.narrative && viewing.versionNo !== p.narrative.versionNo);
  const editing = p.caps.canEdit && !isOld && sp.mode !== "preview";
  const base = `/projects/${id}/proposals/${p.id}/document`;
  const brief = p.setup.docKind === "brief";
  const labels = narrativeLabels(p.setup.docKind, p.setup.versionsMode);
  const noun = brief ? "brief" : "proposal";
  const flags = viewing?.priceFlags.length ?? 0;

  const standfirst = !p.narrative
    ? `Not written yet. ${p.caps.canDraft ? "AI drafts it from the agreed specification and the versions. It never sees or writes prices or terms." : "A manager drafts it from the specification and the versions."}`
    : `Version ${viewing!.versionNo}${isOld ? ` of ${p.narrative.versionNo}` : ""}${viewing!.priceFlags.length ? ` · ${flags} passage${flags === 1 ? " looks" : "s look"} like a price` : " · no prices in the text"}${p.narrative.fitsSetup ? "" : ` · written for ${p.narrative.writtenFor ?? "another setup"}`}. ${brief ? "The words around the requirements. The requirements themselves come straight from the agreed specification." : "In house order: summary, understanding, solution per version, comparison, timeline, assumptions and terms."}`;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-5">
        <div className="kw-settle flex flex-col gap-3 md:flex-row md:items-end md:justify-between" style={{ "--i": 1 } as React.CSSProperties}>
          <div className="max-w-[72ch]">
            <h3 className="kw-sub text-ink">{brief ? "Brief text" : "Proposal text"}</h3>
            <p className="mt-1 text-body text-ink-muted">{standfirst}</p>
          </div>
          {p.caps.canDraft && <DraftButton proposalId={p.id} projectId={id} run={lastRun} hasNarrative={Boolean(p.narrative)} />}
        </div>

        {p.narrative && !p.narrative.fitsSetup && !isOld && (
          <p role="alert" className="flex max-w-[72ch] items-start gap-2 text-cell">
            <StateGlyph shape="half" color="warn" size={8} className="mt-1.5 shrink-0" />
            <span>
              <span className="text-warn">This text was written for {p.narrative.writtenFor ?? "another setup"}.</span>{" "}
              <span className="text-ink-muted">
                The document is now {setupLabel(p.setup)}. {p.caps.canDraft ? "Redraft it with AI, or read it and save it yourself to confirm it fits." : "Read it and save it yourself to confirm it fits."} It cannot be marked ready until then.
              </span>
            </span>
          </p>
        )}

        {viewing && viewing.priceFlags.length > 0 && (
          <div role="alert" className="flex max-w-[72ch] items-start gap-2 text-cell">
            <StateGlyph shape="half" color="warn" size={8} className="mt-1.5 shrink-0" />
            <div>
              <p className="text-warn">
                {flags} passage{flags === 1 ? " looks" : "s look"} like a price. Prices live only in the Pricing tab; the document cannot be marked ready until the text has no prices.
              </p>
              <ul className="mt-1 space-y-0.5 text-ink-muted">
                {viewing.priceFlags.map((f, i) => (
                  <li key={i}>
                    <span className="text-ink">{f.section} · </span>
                    {f.excerpt}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {p.caps.canEdit && !isOld ? (
            <div className="flex gap-1" role="group" aria-label="Document mode">
              {(
                [
                  ["Edit", base, editing],
                  ["Read", `${base}?mode=preview`, !editing],
                ] as const
              ).map(([label, href, active]) => (
                <Link
                  key={label}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex h-[1.875rem] items-center rounded-sm border px-3 text-cell transition-colors duration-(--dur-ui) ease-out",
                    active ? "border-line-strong bg-slab-2 text-ink" : "border-transparent text-ink-muted fine:hover:text-ink",
                  )}
                >
                  {label}
                </Link>
              ))}
            </div>
          ) : (
            <span />
          )}
          {isOld && (
            <p className="text-cell text-ink-muted">
              Reading version {viewing!.versionNo}.{" "}
              <Link href={base} className="rounded-xs text-ink underline-offset-[0.2em] fine:hover:underline">
                Back to the current version
              </Link>
            </p>
          )}
        </div>

        {editing ? (
          <Section index={2}>
            <NarrativeEditor
              key={p.narrative?.versionNo ?? 0}
              proposalId={p.id}
              tiers={p.tiers.map((t) => ({ key: t.key, name: t.name }))}
              narrative={p.narrative?.sections ?? null}
              versionNo={p.narrative?.versionNo ?? null}
              docKind={p.setup.docKind}
              versionsMode={p.setup.versionsMode}
              outOfDate={Boolean(p.narrative && !p.narrative.fitsSetup)}
            />
          </Section>
        ) : viewing ? (
          <PaperSheet
            className={SHEET_INK}
            index={2}
            size="letter"
            kicker={{ left: `${companyName} · ${brief ? "Requirements brief" : "Proposal"} · ${p.reference}`, right: `Text version ${viewing.versionNo} · built on the agreed ${versionWord(p.spec.baselineLabel)}` }}
          >
            <div className="mb-10">
              <h1 className="kw-display text-balance text-[2rem] text-ink">{p.title}</h1>
              <p className="mt-3 text-body text-ink-muted">{setupLabel(p.setup)}</p>
            </div>
            <NarrativeView narrative={viewing.sections} tiers={p.tiers} comparison={p.comparison} recommendedTierId={p.recommendedTierId} labels={labels} />
          </PaperSheet>
        ) : (
          <EmptyState
            piece="lower"
            title={`The ${noun} is not written yet.`}
            description={p.caps.canDraft ? "Ask AI for a first draft from the specification and the versions, then edit it here." : "A manager will draft it from the specification and the versions."}
          />
        )}
      </div>

      <aside aria-label="Versions">
        <Section title="Versions" count={versions.length || undefined} index={3} contentClassName="pt-0">
          {versions.length === 0 ? (
            <p className="py-3 text-cell text-ink-muted">Each draft and save becomes a version you can come back to.</p>
          ) : (
            <Ledger>
              {versions.map((v) => {
                const current = v.versionNo === p.narrative?.versionNo;
                const active = v.versionNo === viewing?.versionNo;
                return (
                  <LedgerRow
                    key={v.versionNo}
                    href={current ? base : `${base}?v=${v.versionNo}`}
                    lines={2}
                    className={cn(active && "bg-slab-2 -mx-2 px-2 rounded-sm")}
                    label={<span className={cn(active ? "text-ink" : "text-ink")}>Version {v.versionNo}</span>}
                    meta={
                      <>
                        {v.createdByName ?? "System"} · <DateTimeText value={v.createdAt} timeZone={actor.timezone} format="relative" />
                        {v.note && ` · ${v.note}`}
                      </>
                    }
                    state={
                      <span className="flex items-center gap-2">
                        {v.source === "ai" && <StatusBadge tone="ai">AI draft</StatusBadge>}
                        {v.flags > 0 && (
                          <StatusBadge tone="warning">
                            {v.flags} flag{v.flags === 1 ? "" : "s"}
                          </StatusBadge>
                        )}
                      </span>
                    }
                  />
                );
              })}
            </Ledger>
          )}
        </Section>
      </aside>
    </div>
  );
}
