import type { ReactNode } from "react";
import { narrativeLabels, type Narrative, type ComparisonRow } from "../model";
import type { TierDTO } from "../dto";
import { ComparisonTable } from "./comparison-table";

function Paragraphs({ text }: { text: string }) {
  const parts = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return <p className="text-ink-muted italic">Not written yet.</p>;
  return (
    <>
      {parts.map((p, i) => (
        <p key={i} className="whitespace-pre-line">
          {p}
        </p>
      ))}
    </>
  );
}

function DocSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-24 border-t border-line pt-8 first:border-t-0 first:pt-0">
      <h2 id={`${id}-h`} className="kw-head text-[1.625rem]">
        {title}
      </h2>
      <div className="mt-3 space-y-3 kw-read text-ink">{children}</div>
    </section>
  );
}

/**
 * The proposal document in house order: summary, understanding, solution per tier,
 * comparison, timeline, assumptions, terms. Price-free by type: `extraComparisonRows` is the
 * only way a caller can add rows, and only the pricing page does.
 */
export function NarrativeView({
  narrative,
  tiers,
  comparison,
  recommendedTierId,
  extraComparisonRows,
  showEffort = true,
  labels = narrativeLabels("proposal", tiers.length > 1 ? "multiple" : "single"),
}: {
  narrative: Narrative;
  tiers: TierDTO[];
  comparison: ComparisonRow[];
  recommendedTierId?: string | null;
  extraComparisonRows?: { label: string; cells: ReactNode[]; emphasis?: boolean }[];
  showEffort?: boolean;
  /** Section titles for the document type (Brief or Proposal) and versions mode. */
  labels?: ReturnType<typeof narrativeLabels>;
}) {
  return (
    <article className="mx-auto max-w-[72ch] space-y-8">
      <DocSection id="summary" title={labels.summary}>
        <Paragraphs text={narrative.summary} />
      </DocSection>
      <DocSection id="understanding" title={labels.understanding}>
        <Paragraphs text={narrative.understanding} />
      </DocSection>
      <DocSection id="solution" title={labels.solutions}>
        <div className="space-y-6">
          {tiers.map((t) => (
            <div key={t.id}>
              <h3 className="kw-sub kw-sub--dense">
                {t.name}
                {t.tagline && <span className="font-normal text-ink-muted"> · {t.tagline}</span>}
              </h3>
              <div className="mt-2 space-y-3">
                <Paragraphs text={narrative.solutions[t.key] ?? ""} />
              </div>
            </div>
          ))}
        </div>
      </DocSection>
      <section id="comparison" aria-labelledby="comparison-h" className="scroll-mt-24 border-t border-line pt-8">
        <h2 id="comparison-h" className="kw-head text-[1.625rem]">
          {tiers.length > 1 ? "Comparison" : "Scope"}
        </h2>
        <div className="mt-3 -mx-1">
          <ComparisonTable tiers={tiers} rows={comparison} recommendedTierId={recommendedTierId} extraRows={extraComparisonRows} showEffort={showEffort} />
        </div>
      </section>
      <DocSection id="timeline" title={labels.timeline}>
        <Paragraphs text={narrative.timeline} />
        <dl className="grid gap-3 pt-2 sm:grid-cols-3">
          {tiers.map((t) => (
            <div key={t.id} className="border-t border-line pt-2.5">
              <dt className="text-micro text-ink-muted">{t.name}</dt>
              <dd className="tabular mt-0.5 font-semibold">{t.weeks} weeks</dd>
              <dd className="mt-1 text-cell text-ink-muted">{t.phases.map((p) => `${p.name} ${p.weeks}w`).join(" · ")}</dd>
            </div>
          ))}
        </dl>
      </DocSection>
      <DocSection id="assumptions" title={labels.assumptions}>
        {narrative.assumptions.length ? (
          <ul className="list-disc space-y-1.5 pl-5">
            {narrative.assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted italic">No assumptions listed.</p>
        )}
      </DocSection>
      <DocSection id="terms" title={labels.terms}>
        <div className="space-y-3 text-[0.875rem] text-ink-muted">
          <Paragraphs text={narrative.terms} />
        </div>
      </DocSection>
    </article>
  );
}
