import { cn } from "@/lib/utils";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ""));

/**
 * Unit blocks (DIRECTION-V3 §9): a leave balance you can count. One block per day: filled = left,
 * hollow = used, a split block for a half day, and the sentence beside it in words ("6.5 days left of
 * 14"). Totals above 20 days use a meter plus the number. The words are the accessible text; the
 * blocks are decoration.
 */
export function UnitBlocks({
  left,
  total,
  unit = "day",
  label,
  className,
  colorClass = "text-chart-1",
}: {
  left: number;
  total: number;
  /** Singular noun ("day"). */
  unit?: string;
  /** What the balance is of ("Annual leave"); shown before the numbers when given. */
  label?: string;
  className?: string;
  /** Text colour class for the filled blocks (follows the leave type's chart slot). */
  colorClass?: string;
}) {
  const safeTotal = Math.max(0, total);
  const safeLeft = Math.min(Math.max(0, left), safeTotal);
  const words = `${fmt(safeLeft)} ${unit}${safeLeft === 1 ? "" : "s"} left of ${fmt(safeTotal)}`;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-ui">
        {label && <span className="font-semibold text-ink">{label}</span>}
        <span className="tabular font-semibold text-ink">
          {fmt(safeLeft)} {unit}
          {safeLeft === 1 ? "" : "s"} left <span className="font-normal text-ink-2">of {fmt(safeTotal)}</span>
        </span>
      </p>
      {safeTotal > 20 ? (
        <span aria-hidden className={cn("block h-2.5 overflow-hidden rounded-full bg-raised ring-1 ring-inset ring-line", colorClass)}>
          <span className="block h-full rounded-full bg-current" style={{ width: `${safeTotal ? (safeLeft / safeTotal) * 100 : 0}%` }} />
        </span>
      ) : (
        <span aria-hidden className={cn("flex flex-wrap gap-1", colorClass)} title={words}>
          {Array.from({ length: Math.ceil(safeTotal) }).map((_, i) => {
            const fill = Math.min(1, Math.max(0, safeLeft - i));
            return (
              <span
                key={i}
                className="h-4 w-3.5 rounded-[4px] border-[1.5px] border-current"
                style={fill > 0 && fill < 1 ? { background: "linear-gradient(90deg, currentColor 50%, transparent 50%)" } : fill >= 1 ? { background: "currentColor" } : undefined}
              />
            );
          })}
        </span>
      )}
    </div>
  );
}
