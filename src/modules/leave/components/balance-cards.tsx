import Link from "next/link";
import { cn } from "@/lib/utils";
import type { BalanceCard } from "../service";
import { formatDayNumber } from "../lib/units";
import { UnitBlocks } from "@/components/shell/unit-blocks";
import { ChevronRight } from "lucide-react";
import { Days, balanceTotalUnits, leaveTypeColorClass } from "./leave-ui";

/**
 * v3 balances (DIRECTION-V3 §9 Unit blocks, R6): one row per leave type you can COUNT. A block per day
 * in the type's colour (filled = left, hollow = used, split = a half day), "6.5 days left of 14" in
 * words, and a plain line of where the figure comes from. Each row opens "Why these numbers?" (the
 * ledger filtered to that type).
 */
export function BalanceBlocks({ cards, ledgerHref = "/leave/ledger", className }: { cards: BalanceCard[]; ledgerHref?: string; className?: string }) {
  const href = (id: string) => `${ledgerHref}${ledgerHref.includes("?") ? "&" : "?"}type=${id}`;
  const ordered = [...cards.filter((c) => !c.unlimited), ...cards.filter((c) => c.unlimited)];
  return (
    <ul className={cn("divide-y divide-line", className)}>
      {ordered.map((c) => {
        const b = c.balance;
        const facts: string[] = [];
        if (b.used) facts.push(`${formatDayNumber(b.used)} used`);
        if (b.pending) facts.push(`${formatDayNumber(b.pending)} waiting for a decision`);
        if (!c.unlimited && c.accrualMethod === "monthly") facts.push(`${formatDayNumber(b.accrued)} earned so far this year`);
        if (b.carriedIn) facts.push(`${formatDayNumber(b.carriedIn)} carried over from last year`);
        if (b.adjusted) facts.push(`${b.adjusted > 0 ? "+" : "−"}${formatDayNumber(Math.abs(b.adjusted))} changed by an admin`);
        if (!c.paid) facts.push("unpaid");
        return (
          <li key={c.leaveTypeId}>
            <Link
              href={href(c.leaveTypeId)}
              aria-label={`${c.name}: ${c.unlimited ? `no limit, ${formatDayNumber(b.used)} days taken` : `${formatDayNumber(Math.max(b.available, 0))} days left of ${formatDayNumber(balanceTotalUnits(c))}`}. Why these numbers?`}
              className="group flex items-center gap-4 py-3.5 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus first:pt-1"
            >
              <span className="min-w-0 flex-1">
                {c.unlimited ? (
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-ui">
                    <span className="font-semibold text-ink">{c.name}</span>
                    <span className="tabular font-semibold text-ink">
                      No limit <span className="font-normal text-ink-2">· <Days units={b.used} /> taken</span>
                    </span>
                  </span>
                ) : (
                  <UnitBlocks label={c.name} left={Math.max(b.available, 0) / 2} total={balanceTotalUnits(c) / 2} colorClass={leaveTypeColorClass(c.code, c.paid)} />
                )}
                <span className="mt-1.5 block text-meta text-ink-2">{facts.length ? facts.join(" · ") : "Nothing taken yet"}</span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3 transition-transform duration-(--dur-hover) ease-out fine:group-hover:translate-x-0.5" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Leave balances as ledger rows (DIRECTION.md §5.16): label · the leave meter (one 6px Ink
 * bar on a Line track, the value typed beside it) · a Cell line saying where the figure comes
 * from. Each row links to the ledger filtered to that type ("why is it 7.5?"). No colour by
 * category, no tiles.
 */
export function BalanceCards({ cards, ledgerHref = "/leave/ledger", className, index }: { cards: BalanceCard[]; ledgerHref?: string; className?: string; index?: number }) {
  const href = (id: string) => `${ledgerHref}${ledgerHref.includes("?") ? "&" : "?"}type=${id}`;
  const ordered = [...cards.filter((c) => !c.unlimited), ...cards.filter((c) => c.unlimited)];
  return (
    <ul className={cn("ledger", index !== undefined && "kw-settle", className)} style={index !== undefined ? ({ "--i": index } as React.CSSProperties) : undefined}>
      {ordered.map((c) => {
        const b = c.balance;
        const total = Math.max(c.annualUnits + b.carriedIn + b.adjusted, b.available + b.used + b.pending, 0);
        const left = Math.max(b.available, 0);
        const pct = total > 0 ? Math.min(100, Math.round((left / total) * 100)) : 0;
        const facts: string[] = [];
        if (b.used) facts.push(`${formatDayNumber(b.used)} used`);
        if (b.pending) facts.push(`${formatDayNumber(b.pending)} pending`);
        if (!c.unlimited) facts.push(c.accrualMethod === "monthly" ? `${formatDayNumber(b.accrued)} accrued so far` : `${formatDayNumber(b.accrued)} granted`);
        if (b.carriedIn) facts.push(`${formatDayNumber(b.carriedIn)} carried in`);
        if (b.adjusted) facts.push(`${b.adjusted > 0 ? "+" : "−"}${formatDayNumber(Math.abs(b.adjusted))} adjusted`);
        if (!c.paid) facts.push("unpaid");
        return (
          <li key={c.leaveTypeId}>
            <Link href={href(c.leaveTypeId)} className="ledger-row ledger-row--two ledger-row--link gap-x-6 py-1.5 md:grid-cols-[minmax(0,1fr)_minmax(10rem,14rem)_auto]">
              <span className="min-w-0">
                <span className="block truncate text-body text-ink">{c.name}</span>
                <span className="block truncate text-cell text-ink-muted">{facts.length ? facts.join(" · ") : "Nothing taken yet"}</span>
              </span>
              {c.unlimited ? (
                <span className="hidden text-right text-cell text-ink-muted md:block">No limit</span>
              ) : (
                <span className="hidden h-1.5 w-full overflow-hidden rounded-full bg-line md:block" aria-hidden>
                  <span className="block h-full rounded-full bg-chart-1 transition-[width] duration-(--dur-settle) ease-settle" style={{ width: `${pct}%` }} />
                </span>
              )}
              <span className="tabular text-right text-body text-ink">
                {c.unlimited ? (
                  <>
                    <Days units={b.used} /> <span className="text-ink-muted">taken</span>
                  </>
                ) : (
                  <>
                    {formatDayNumber(left)} <span className="text-ink-muted">of {formatDayNumber(total)} days</span>
                  </>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
