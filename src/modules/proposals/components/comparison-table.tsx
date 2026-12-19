import type { ReactNode } from "react";
import { StateGlyph } from "@/components/shell/glyphs";
import { cn } from "@/lib/utils";
import { CLASSIFICATION_LABEL, personDays, type ComparisonRow } from "../model";
import type { TierDTO } from "../dto";

/**
 * Tier comparison (PROP-02 "comparison table"). Price-free: the pricing page passes its own
 * rows through `extraRows`, so this component never knows prices exist.
 */
export function ComparisonTable({
  tiers,
  rows,
  recommendedTierId,
  extraRows = [],
  caption = "What each version includes",
  showEffort = true,
}: {
  tiers: Pick<TierDTO, "id" | "name" | "tagline" | "weeks" | "effort" | "deliverables">[];
  rows: ComparisonRow[];
  recommendedTierId?: string | null;
  extraRows?: { label: string; cells: ReactNode[]; emphasis?: boolean }[];
  caption?: string;
  showEffort?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] border-collapse text-body">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="w-[38%] border-b border-line-strong py-2.5 pr-4 text-left align-top text-micro text-ink-muted">
              Area
            </th>
            {tiers.map((t) => (
              <th key={t.id} scope="col" className="border-b border-line-strong px-3 py-2.5 text-left align-top">
                <span className="flex items-center gap-2">
                  <span className="kw-sub kw-sub--dense">{t.name}</span>
                  {tiers.length > 1 && recommendedTierId === t.id && (
                    <span className="text-micro text-ink">Recommended</span>
                  )}
                </span>
                {t.tagline && <span className="mt-0.5 block max-w-[24ch] text-cell font-normal text-ink-muted">{t.tagline}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.groupId} className="border-b border-line">
              <th scope="row" className="py-2.5 pr-4 text-left font-normal">
                <span className="text-ink">{r.title}</span>
                {r.classification && <span className="ml-2 text-cell text-ink-muted">{CLASSIFICATION_LABEL[r.classification]}</span>}
              </th>
              {r.cells.map((c) => (
                <td key={c.tierId} className="px-3 py-2.5">
                  {c.coverage === "full" ? (
                    <span className="inline-flex items-center gap-1.5 text-ink">
                      <StateGlyph shape="tick" color="ok" size={10} />
                      Included
                    </span>
                  ) : c.coverage === "partial" ? (
                    <span className="inline-flex items-center gap-1.5 text-ink">
                      <span className="tabular">{c.included}</span>
                      <span className="text-ink-muted">of {c.total}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-ink-muted">
                      <StateGlyph shape="dash" color="muted" size={8} />
                      Not included
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-b border-line">
            <th scope="row" className="py-2.5 pr-4 text-left font-medium">
              Timeline
            </th>
            {tiers.map((t) => (
              <td key={t.id} className="tabular px-3 py-2.5">
                {t.weeks} weeks
              </td>
            ))}
          </tr>
          {showEffort && (
            <tr className="border-b border-line">
              <th scope="row" className="py-2.5 pr-4 text-left font-medium">
                Effort
              </th>
              {tiers.map((t) => (
                <td key={t.id} className="tabular px-3 py-2.5">
                  {personDays(t.effort.totalTenths)}
                  {t.effort.unestimated > 0 && <span className="block text-cell text-warn">{t.effort.unestimated} not estimated</span>}
                </td>
              ))}
            </tr>
          )}
          <tr className={cn(extraRows.length > 0 && "border-b border-line")}>
            <th scope="row" className="py-2.5 pr-4 text-left align-top font-medium">
              Deliverables
            </th>
            {tiers.map((t) => (
              <td key={t.id} className="px-3 py-2.5 align-top">
                <ul className="space-y-1 text-cell text-ink-muted">
                  {t.deliverables.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </td>
            ))}
          </tr>
          {extraRows.map((r) => (
            <tr key={r.label} className="border-b border-line last:border-0">
              <th scope="row" className={cn("py-2.5 pr-4 text-left", r.emphasis ? "font-semibold" : "font-medium")}>
                {r.label}
              </th>
              {r.cells.map((c, i) => (
                <td key={tiers[i]?.id ?? i} className={cn("px-3 py-2.5", r.emphasis && "kw-sub kw-sub--dense")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
