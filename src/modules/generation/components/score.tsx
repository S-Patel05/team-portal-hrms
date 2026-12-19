import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { AREA_READY_THRESHOLD, BANDS, METRICS, type AreaScore, type ProjectScore } from "../model/scoring";
import type { ScorePoint } from "../model/dto";

const BAND_MARK: Record<AreaScore["band"], { tone: StatusTone; fill: string }> = {
  ready: { tone: "success", fill: "bg-ok-dot" },
  needs_answers: { tone: "warning", fill: "bg-warn-dot" },
  not_ready: { tone: "danger", fill: "bg-bad-dot" },
};
export const bandLabel = (band: AreaScore["band"]) => BANDS.find((b) => b.id === band)?.label ?? band;
const bandOf = (v: number): AreaScore["band"] => (v <= 15 ? "ready" : v <= 35 ? "needs_answers" : "not_ready");

const AREA_LABEL: Record<string, string> = {
  goals: "Goals",
  scope: "Scope",
  people: "People and roles",
  data: "Data",
  integrations: "Links to other systems",
  nfr: "Speed, security and reliability",
  operations: "Operations",
  general: "General",
};
export const areaLabel = (a: string) => AREA_LABEL[a] ?? a;

/** Band as a coloured status badge, icon + word: green ready, amber needs answers, red not ready. */
export function BandWord({ band, className }: { band: AreaScore["band"]; className?: string }) {
  return (
    <StatusBadge tone={BAND_MARK[band].tone} size="sm" className={cn("whitespace-nowrap", className)}>
      {bandLabel(band)}
    </StatusBadge>
  );
}

/**
 * The ambiguity meter: a track tinted by zone (green ready up to 15, amber needs answers up to
 * 35, red beyond) with the value as a bar in its band's colour; number and band word sit beside it.
 */
export function AmbiguityMeter({ value, label }: { value: number; label: string }) {
  const v = Math.max(1, Math.min(100, value));
  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full" role="img" aria-label={label}>
      <span aria-hidden className="absolute inset-y-0 left-0 w-[15%] bg-ok-soft" />
      <span aria-hidden className="absolute inset-y-0 left-[15%] w-[20%] bg-warn-soft" />
      <span aria-hidden className="absolute inset-y-0 right-0 left-[35%] bg-bad-soft" />
      <span className={cn("absolute inset-y-0 left-0 rounded-full", BAND_MARK[bandOf(value)].fill)} style={{ width: `${v}%` }} />
      <span aria-hidden className="absolute inset-y-0 w-px bg-slab" style={{ left: "15%" }} />
      <span aria-hidden className="absolute inset-y-0 w-px bg-slab" style={{ left: "35%" }} />
    </div>
  );
}

/** Headline figure: ambiguity 0–100 (lower is better), the band as glyph + word, the meter under it. */
export function ScoreHeadline({ score, label = "Ambiguity" }: { score: ProjectScore; label?: string }) {
  const band = bandOf(score.overall);
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="kw-figure-sm text-ink">{score.overall}</span>
        <span className="text-cell text-ink-muted">out of 100 · lower is clearer</span>
        <BandWord band={band} />
      </div>
      <div className="mt-3">
        <AmbiguityMeter value={score.overall} label={`${label} ${score.overall} of 100, ${bandLabel(band).toLowerCase()}`} />
        <p className="tabular mt-1.5 flex justify-between text-cell text-ink-muted">
          <span>0</span>
          <span>Ready up to {BANDS[0].max}</span>
          <span>Needs answers up to {BANDS[1].max}</span>
          <span>100</span>
        </p>
      </div>
      <p className="mt-3 text-cell text-ink-muted">
        {score.worstArea ? `Least clear area: ${areaLabel(score.worstArea)}.` : "No area is less clear than the rest."} An area is ready at {AREA_READY_THRESHOLD} or less.
      </p>
    </div>
  );
}

function inputsText(inputs: Record<string, number>) {
  return Object.entries(inputs)
    .map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()} ${v}`)
    .join(", ");
}

/** Per-area breakdown as ledger rows with a 6px bar each; open a row for its measures, inputs and formula. */
export function AreaTable({ score }: { score: ProjectScore }) {
  const areas = [...score.areas].sort((a, b) => b.ambiguity - a.ambiguity);
  return (
    <ul className="ledger">
      {areas.map((a) => (
        <li key={a.area}>
          <details className="group">
            <summary className="grid min-h-10 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-1.5 [&::-webkit-details-marker]:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:grid-cols-[9rem_minmax(0,1fr)_2.5rem_8rem]">
              <span className="truncate text-body text-ink">{areaLabel(a.area)}</span>
              <span className="hidden sm:block">
                <AmbiguityMeter value={a.ambiguity} label={`${areaLabel(a.area)} ${a.ambiguity} of 100`} />
              </span>
              <span className="tabular hidden text-right text-body text-ink sm:block">{a.ambiguity}</span>
              <span className="flex items-center justify-end gap-3 sm:justify-end">
                <span className="tabular text-body text-ink sm:hidden">{a.ambiguity}</span>
                <BandWord band={a.band} />
              </span>
            </summary>
            <div className="overflow-x-auto rounded-sm bg-slab-2 px-4 py-3">
              {a.rows.length === 0 ? (
                <p className="text-cell text-ink-muted">No measures apply to this area yet.</p>
              ) : (
                <table className="w-full min-w-[34rem] text-cell">
                  <thead>
                    <tr className="border-b border-line-strong text-left text-micro text-ink-muted">
                      <th scope="col" className="py-1.5 pr-3 font-medium">
                        Measure
                      </th>
                      <th scope="col" className="py-1.5 pr-3 font-medium">
                        Inputs
                      </th>
                      <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                        Penalty
                      </th>
                      <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                        Weight
                      </th>
                      <th scope="col" className="py-1.5 text-right font-medium">
                        Points
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.rows.map((r) => (
                      <tr key={r.metric} className="border-t border-line align-top first:border-0">
                        <td className="py-1.5 pr-3">
                          <span className="text-ink">{r.label}</span>
                          <span className="block text-ink-muted">{r.formula}</span>
                        </td>
                        <td className="py-1.5 pr-3 text-ink-muted">{inputsText(r.inputs)}</td>
                        <td className="tabular py-1.5 pr-3 text-right">{Math.round(r.penalty * 100)}%</td>
                        <td className="tabular py-1.5 pr-3 text-right">{r.weight}</td>
                        <td className="tabular py-1.5 text-right text-ink">{r.contribution}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}

/** The published formula (ENG-06): weights and formulas exactly as the code computes them. */
export function FormulaCard() {
  return (
    <div className="space-y-3">
      <p className="max-w-[60ch] text-body text-ink">
        Each area scores 0 to 100, lower is better. Every measure gives a penalty between 0 and 1; the area score is the weighted average of the penalties that apply, times 100. The overall score averages the areas, weighted by how many items each holds. I never decide a score: code computes it from the register, the understanding and the spec.
      </p>
      <ul className="ledger">
        {Object.entries(METRICS).map(([id, m]) => (
          <li key={id} className="ledger-row ledger-row--two">
            <span className="min-w-0">
              <span className="block truncate text-body text-ink">{m.label}</span>
              <span className="block truncate text-cell text-ink-muted">{m.formula}</span>
            </span>
            <span className="tabular text-cell text-ink-muted">weight {m.weight}</span>
          </li>
        ))}
      </ul>
      <p className="text-cell text-ink-muted">Bands: ready at 15 or below, needs answers up to 35, not ready above 35.</p>
    </div>
  );
}

/**
 * Score history (dataviz): one chart-1 series on a light grid, the ready line dashed in green, the latest point
 * marked; the list under it is the table view.
 */
export function ScoreHistory({ points, timeZone }: { points: ScorePoint[]; timeZone: string }) {
  if (points.length < 2) return <p className="text-cell text-ink-muted">The history appears after the score changes.</p>;
  const w = 320;
  const h = 72;
  const xs = (i: number) => 6 + (i / (points.length - 1)) * (w - 12);
  const ys = (v: number) => 6 + ((100 - v) / 100) * (h - 12);
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${xs(i).toFixed(1)},${ys(p.overall).toFixed(1)}`).join(" ");
  const first = points[0];
  const last = points[points.length - 1];
  const fmt = (iso: string) => new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone }).format(new Date(iso));
  return (
    <figure>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-20 w-full text-chart-1" role="img" aria-label={`Ambiguity went from ${first.overall} on ${fmt(first.at)} to ${last.overall} on ${fmt(last.at)} over ${points.length} changes.`}>
        {[25, 50, 75].map((g) => (
          <line key={g} x1="0" x2={w} y1={ys(g)} y2={ys(g)} className="stroke-line" />
        ))}
        <line x1="0" x2={w} y1={ys(15)} y2={ys(15)} className="stroke-ok-dot" strokeDasharray="3 3" />
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={i} cx={xs(i)} cy={ys(p.overall)} r={i === points.length - 1 ? 4 : 2.5} className={cn("stroke-current", i === points.length - 1 ? "fill-current" : "fill-slab")} strokeWidth="1.5">
            <title>{`${fmt(p.at)}: ${p.overall} (${p.reason})`}</title>
          </circle>
        ))}
      </svg>
      <figcaption className="tabular mt-1 flex justify-between text-cell text-ink-muted">
        <span>
          {fmt(first.at)} · {first.overall}
        </span>
        <span>ready line at 15</span>
        <span>
          {fmt(last.at)} · {last.overall}
        </span>
      </figcaption>
      <details className="mt-2">
        <summary className="inline-flex min-h-8 cursor-pointer items-center text-cell text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">What changed the score</summary>
        <ol className="ledger mt-1">
          {[...points].reverse().slice(0, 12).map((p, i) => (
            <li key={i} className="ledger-row min-h-8 text-cell">
              <span className="truncate text-ink">{p.reason}</span>
              <span className="tabular shrink-0 text-ink-muted">{p.overall}</span>
            </li>
          ))}
        </ol>
      </details>
    </figure>
  );
}
