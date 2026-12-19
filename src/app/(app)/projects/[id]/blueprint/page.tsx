import { Blocks } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ClassificationIcon, type ClassificationKind } from "@/modules/generation/components/classification-icon";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { PaperSheet, SheetBlock } from "@/components/shell/paper-sheet";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { can, requirePageActor } from "@/platform/authz";
import { SPEC_LIST_KINDS, listDocuments } from "@/modules/specs/service";
import { projectOr404 } from "@/modules/clients/page-guard";
import { getProject } from "@/modules/clients/service";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { EngineMobileNode } from "@/modules/engine/components/engine-mobile-node";
import { getBlueprint } from "@/modules/generation/service";
import { startBlueprintAction } from "@/modules/generation/actions";
import { StartRunButton } from "@/modules/generation/components/estimate";
import { ActiveRunPanel } from "@/modules/generation/components/active-run";
import { BlueprintEditToggle } from "@/modules/generation/components/blueprint";
import { BlueprintExport } from "@/modules/generation/components/blueprint-export";
import type { BlueprintOutput } from "@/modules/generation/model/schemas";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "Plan for the client" };
export const dynamic = "force-dynamic";

const BASIS_LABEL = { client_stated: "The client said it", inferred: "AI worked it out", assumption: "Our assumption" } as const;
type Basis = keyof typeof BASIS_LABEL;

/** Provenance chip (award bar 3): where an item came from, as a tag, never a tint. */
function BasisChip({ basis }: { basis: Basis }) {
  return <Badge variant={basis === "client_stated" ? "info" : basis === "inferred" ? "ai" : "outline"}>{BASIS_LABEL[basis]}</Badge>;
}

/** One of the five ruled lines of the Blueprint, with its coloured classification icon (DIRECTION-V2 §2.4). */
function Line({ kind, title, text, children }: { kind: ClassificationKind; title: string; text?: string; children?: React.ReactNode }) {
  return (
    <SheetBlock
      title={
        <span className="flex items-center gap-3">
          <ClassificationIcon kind={kind} />
          {title}
        </span>
      }
    >
      {text && <p>{text}</p>}
      {children}
    </SheetBlock>
  );
}

function Items({ items, detail }: { items: { item: string; basis: Basis }[]; detail?: (x: never) => React.ReactNode }) {
  if (items.length === 0) return <p className="text-sheet-muted">Nothing here yet.</p>;
  return (
    <ul className="mt-3 space-y-3">
      {items.map((x, i) => (
        <li key={i} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2">
          <span aria-hidden className="mt-[0.7em] h-px w-2 bg-sheet-muted" />
          <span>
            <span>{x.item}</span>
            {detail?.(x as never)}
            <span className="mt-1 flex flex-wrap gap-1.5">
              <BasisChip basis={x.basis} />
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Read (DIRECTION.md §11.9): the company's free first deliverable as a paper sheet. Five ruled
 * lines, each with its mark piece; every item shows where it came from. The facts, export and
 * history sit beside the sheet as support.
 */
export default async function BlueprintPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ v?: string }> }) {
  const actor = await requirePageActor();
  const companyName = (await loadCompanySettings()).name;
  const { id } = await params;
  const { v } = await searchParams;
  const version = v && /^\d+$/.test(v) ? Number(v) : undefined;
  const data = await projectOr404(id, () => getBlueprint(actor, id, version));
  const [{ client }, specDocs] = await Promise.all([
    getProject(actor, id),
    can(actor, "specs.read") ? listDocuments(actor, { projectId: id, kinds: SPEC_LIST_KINDS, limit: 20 }).catch(() => []) : Promise.resolve([]),
  ]);
  // An agreed specification already says what to build: the plan is optional then, not blocked.
  const agreedSpec = specDocs.find((d) => d.currentBaseline);
  const cur = data.current;
  const latest = data.versions[0]?.version;
  const bp: BlueprintOutput | null = cur?.data ?? null;
  const items = bp ? [...bp.keep.items, ...bp.connect.items, ...bp.automate.items, ...bp.build.items] : [];
  const basisCounts = items.reduce<Record<string, number>>((m, x) => ({ ...m, [x.basis]: (m[x.basis] ?? 0) + 1 }), {});
  const APPROACH = { rules: "Rules", ai: "AI", rules_and_ai: "Rules and AI" } as const;

  return (
    <div className="space-y-5">
      <ProjectLive projectId={id} types={["generation.changed", "run.changed"]} />
      {data.activeRun && <ActiveRunPanel actor={actor} projectId={id} runId={data.activeRun.id} />}

      {!cur || !bp ? (
        <EmptyState
          icon={Blocks} hue="blue"
          title="No plan for the client yet."
          description={
            data.hasUnderstanding
              ? "The plan (our Build Blueprint) is our free first deliverable: one page on what to keep, what to connect, where automation fits, what may need building, what still needs discovery, and the next step."
              : agreedSpec?.currentBaseline
                ? `Version ${agreedSpec.currentBaseline.versionNo} of the specification is already agreed with the client, so the plan is optional here. It is the short first deliverable for projects that start from a discovery call.`
                : "AI writes the plan from what it understood about the project, so the analysis comes first."
          }
          action={
            data.hasUnderstanding && data.canRun ? (
              <StartRunButton
                label="Write the Blueprint"
                title="Write the Build Blueprint"
                description="One page in the owner’s words, built from what AI understood, the answered questions and the team’s notes. You can edit it afterwards, and every version is kept."
                estimate={data.estimate}
                action={startBlueprintAction}
                input={{ projectId: id }}
                projectId={id}
                variant="node"
                disabled={Boolean(data.activeRun)}
              />
            ) : !data.hasUnderstanding && agreedSpec ? (
              <Button variant="outline" asChild>
                <Link href={`/projects/${id}/specs/${agreedSpec.id}`}>Open the agreed specification</Link>
              </Button>
            ) : !data.hasUnderstanding ? (
              <Button variant="outline" asChild>
                <Link href={`/projects/${id}/elicitation`}>Go to Analysis</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          {data.canExport && data.document && <EngineMobileNode label="Export" href={`/projects/${id}/exports`} icon="export" />}
          <div className="min-w-0">
            <BlueprintEditToggle projectId={id} data={bp} canEdit={data.canRun && cur.version === latest}>
              <PaperSheet
                index={1}
                aria-label="Build Blueprint"
                className="md:min-h-[calc(760px*11/8.5)]"
                kicker={{
                  left: `${companyName} · Build Blueprint for ${client.name}`,
                  right: (
                    <>
                      v{cur.version} · <DateTimeText value={cur.createdAt} timeZone={actor.timezone} format="date" />
                    </>
                  ),
                }}
              >
                <h2 className="kw-head text-[1.625rem] text-sheet-ink">{bp.headline}</h2>
                <div className="kw-read mt-6 text-sheet-ink">
                  <SheetBlock title="Where you are today">
                    <p>{bp.situation}</p>
                  </SheetBlock>
                  <Line kind="keep" title="What to keep" text={bp.keep.text}>
                    <Items items={bp.keep.items} />
                  </Line>
                  <Line kind="connect" title="What to connect" text={bp.connect.text}>
                    <Items items={bp.connect.items} />
                  </Line>
                  <Line kind="automate" title="Where automation or AI fits" text={bp.automate.text}>
                    <Items
                      items={bp.automate.items}
                      detail={(x: BlueprintOutput["automate"]["items"][number]) => (
                        <span className="mt-0.5 block text-[0.9375rem] text-sheet-muted">
                          {APPROACH[x.approach]}
                          {x.humanCheck ? ` · a person decides: ${x.humanCheck}` : ""}
                        </span>
                      )}
                    />
                  </Line>
                  <Line kind="build" title="What may need building" text={bp.build.text}>
                    <Items items={bp.build.items} detail={(x: BlueprintOutput["build"]["items"][number]) => (x.condition ? <span className="mt-0.5 block text-[0.9375rem] text-sheet-muted">Only if {x.condition}</span> : null)} />
                  </Line>
                  <Line kind="discover" title="What still needs discovery">
                    {bp.discovery.length === 0 ? (
                      <p className="text-sheet-muted">Nothing left to discover.</p>
                    ) : (
                      <ul className="space-y-2">
                        {bp.discovery.map((d, i) => (
                          <li key={i} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2">
                            <span aria-hidden className="mt-[0.7em] h-px w-2 bg-sheet-muted" />
                            <span>{d}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Line>
                  <SheetBlock title="The proposed next step">
                    <p>{bp.nextStep}</p>
                  </SheetBlock>
                </div>
                <p className="mt-10 border-t border-sheet-line pt-4 text-cell text-sheet-muted">Not a technical specification, prototype, or fixed quote. {companyName} · keep, connect, automate, or build.</p>
              </PaperSheet>
            </BlueprintEditToggle>
          </div>

          <aside className="min-w-0 space-y-5">
            <Section title={`Version ${cur.version}`} count={cur.version === latest ? "latest" : undefined} index={2}>
              <Ledger>
                <LedgerRow label="Written by" value={cur.origin === "engine" ? "AI" : (cur.createdByName ?? "The team")} />
                <LedgerRow label="On" value={<DateTimeText value={cur.createdAt} timeZone={actor.timezone} format="date" />} />
                <LedgerRow label="Length" value={`${cur.wordCount} words`} state={cur.budgetIssues.length ? <StatusBadge tone="warning">Over one page</StatusBadge> : <StatusBadge tone="success">Fits one page</StatusBadge>} />
                {Object.entries(basisCounts).map(([k, n]) => (
                  <LedgerRow key={k} label={BASIS_LABEL[k as Basis]} value={n} />
                ))}
              </Ledger>
              {cur.budgetIssues.length > 0 && <p className="mt-3 text-cell text-warn">{cur.budgetIssues.join("; ")}.</p>}
              {cur.downgraded > 0 && (
                <p className="mt-3 text-cell text-ink-muted">
                  {cur.downgraded} {cur.downgraded === 1 ? "item" : "items"} cited evidence that is not the client’s own words, so the label was changed to Inferred.
                </p>
              )}
            </Section>
            <Section title="Export and share" index={3}>
              <BlueprintExport
                projectId={id}
                documentId={data.document?.id ?? null}
                documentNumber={data.document?.documentNumber ?? null}
                issuedLabel={cur.issuedLabel}
                specVersionId={cur.specVersionId}
                canExport={data.canExport}
                canShare={data.canShare}
                canPrepare={data.canRun && cur.version === latest}
              />
            </Section>
            {data.canRun && (
              <div className="px-1">
                <StartRunButton
                  label="Write a new version with AI"
                  title="Write a new Blueprint version"
                  description="AI writes a fresh version from the latest analysis and answers. The current version stays in the history."
                  estimate={data.estimate}
                  action={startBlueprintAction}
                  input={{ projectId: id }}
                  projectId={id}
                  variant="outline"
                  disabled={Boolean(data.activeRun) || !data.hasUnderstanding}
                />
              </div>
            )}
            <Section title="History" count={data.versions.length} index={4}>
              <Ledger>
                {data.versions.map((x) => (
                  <LedgerRow
                    key={x.id}
                    href={`/projects/${id}/blueprint?v=${x.version}`}
                    lines={2}
                    className={x.version === cur.version ? "bg-slab-2 -mx-2 px-2 rounded-xs" : undefined}
                    label={
                      <span className="tabular">
                        v{x.version} <span className="text-ink-muted">· {x.origin === "engine" ? "AI" : (x.createdByName ?? "edit")}</span>
                      </span>
                    }
                    meta={x.note}
                    value={<DateTimeText value={x.createdAt} timeZone={actor.timezone} format="date" />}
                  />
                ))}
              </Ledger>
            </Section>
          </aside>
        </div>
      )}
    </div>
  );
}
