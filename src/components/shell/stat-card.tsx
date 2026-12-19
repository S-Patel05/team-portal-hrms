import type { LucideIcon } from "lucide-react";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export interface StatTrend {
  direction: "up" | "down" | "flat";
  label: string;
  /** true = this direction is good news (green), false = bad news (red), undefined = neutral. */
  good?: boolean;
}

/**
 * KPI figure (DIRECTION-V2 §2.7).
 *   variant="row"  (default) a list row inside a card: label and hint left, the figure right.
 *   variant="tile" a KPI tile: label, big tabular number, a delta chip and an optional sparkline.
 * `tone="attention"` marks the figure that needs a hand (amber dot on the label).
 * `href` makes the whole row or tile a link.
 */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  trend,
  href,
  tone = "default",
  className,
  unit,
  variant = "row",
  spark,
  sparkLabel,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  trend?: StatTrend;
  href?: string;
  tone?: "default" | "attention";
  className?: string;
  /** Unit beside the figure ("h", "USD"). */
  unit?: ReactNode;
  variant?: "row" | "tile";
  /** Tile only: the series behind the figure, oldest first. */
  spark?: number[];
  /** Tile only: what the sparkline covers ("last 6 months"), read by assistive tech. */
  sparkLabel?: string;
}) {
  if (variant === "tile") {
    const body = (
      <>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {Icon && (
              <span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-slab-2 text-ink-muted">
                <Icon className="size-4" aria-hidden />
              </span>
            )}
            <span className="line-clamp-2 text-ui font-medium text-ink-muted">{label}</span>
            {tone === "attention" && <span className="size-2 shrink-0 rounded-full bg-warn-dot" aria-label="needs attention" role="img" />}
          </div>
          {href && <ArrowUpRight className="size-4 shrink-0 text-ink-subtle transition-colors duration-(--dur-ui) group-hover/stat:text-ink" aria-hidden />}
        </div>
        <div className="mt-3 flex items-baseline gap-1.5">
          <span className="kw-figure tabular text-ink max-md:text-[1.5rem]">{value}</span>
          {unit && <span className="text-ui text-ink-muted">{unit}</span>}
        </div>
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {trend && <TrendChip trend={trend} />}
            {hint && <span className="min-w-0 truncate text-ui text-ink-muted">{hint}</span>}
          </div>
          {spark && spark.length > 1 && <Sparkline values={spark} label={sparkLabel ?? `${label} trend`} good={trend?.good} width={80} height={28} />}
        </div>
      </>
    );
    const cls = cn("group/stat slab block p-4 md:p-5", href && "transition-[box-shadow,border-color] duration-(--dur-ui) ease-out fine:hover:border-line-strong fine:hover:shadow-lift", className);
    return href ? (
      <Link href={href} className={cls} data-slot="stat">
        {body}
      </Link>
    ) : (
      <div className={cls} data-slot="stat">
        {body}
      </div>
    );
  }

  const body = (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        {Icon && <Icon className="size-4 shrink-0 text-ink-muted" aria-hidden />}
        <div className="min-w-0">
          <div className="flex items-center gap-2 truncate text-body text-ink">
            <span className="truncate">{label}</span>
            {tone === "attention" && <span className="size-2 shrink-0 rounded-full bg-warn-dot" aria-label="needs attention" role="img" />}
          </div>
          {hint && <div className="mt-0.5 truncate text-ui text-ink-muted">{hint}</div>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5 text-right">
        {trend && <TrendChip trend={trend} />}
        <span className="tabular text-[1.0625rem] font-semibold text-ink">{value}</span>
        {unit && <span className="text-ui text-ink-muted">{unit}</span>}
      </div>
    </>
  );
  const cls = cn("ledger-row", hint && "ledger-row--two", href && "ledger-row--link", className);
  return href ? (
    <Link href={href} className={cls} data-slot="stat">
      {body}
    </Link>
  ) : (
    <div className={cls} data-slot="stat">
      {body}
    </div>
  );
}

/** KPI tile alias for new code. */
export function KpiTile(props: Omit<React.ComponentProps<typeof StatCard>, "variant">) {
  return <StatCard {...props} variant="tile" />;
}

/** Delta chip: arrow + words, green when good, red when bad, grey when neutral. */
export function TrendChip({ trend, className }: { trend: StatTrend; className?: string }) {
  const Arrow = trend.direction === "up" ? ArrowUpRight : trend.direction === "down" ? ArrowDownRight : ArrowRight;
  const tone = trend.good === undefined || trend.direction === "flat" ? "muted" : trend.good ? "success" : "danger";
  const word = trend.direction === "up" ? "Up" : trend.direction === "down" ? "Down" : "Flat";
  return (
    <span data-tone={tone} className={cn("kw-status kw-status--sm", className)}>
      <Arrow aria-hidden />
      {word} {trend.label}
    </span>
  );
}

/**
 * Sparkline: a 2px line over a soft area, last point marked. Decorative shape only: the figure
 * beside it is the value, and `label` names the range for assistive tech.
 */
export function Sparkline({ values, label, good, className, width = 96, height = 36 }: { values: number[]; label: string; good?: boolean; className?: string; width?: number; height?: number }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;
  const pts = values.map((v, i) => [pad + (i * (width - pad * 2)) / Math.max(1, values.length - 1), pad + (1 - (v - min) / span) * (height - pad * 2)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1]![0].toFixed(1)},${height} L${pts[0]![0].toFixed(1)},${height} Z`;
  const last = pts[pts.length - 1]!;
  const color = good === undefined ? "var(--chart-1)" : good ? "var(--ok-dot)" : "var(--bad-dot)";
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={label} className={cn("shrink-0 overflow-visible", className)} style={{ "--spark": color } as CSSProperties}>
      <path d={area} fill="var(--spark)" opacity={0.12} />
      <path d={line} fill="none" stroke="var(--spark)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r={3} fill="var(--spark)" stroke="var(--slab)" strokeWidth={1.5} />
    </svg>
  );
}
