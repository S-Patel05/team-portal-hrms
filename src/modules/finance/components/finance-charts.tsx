"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatMoney, money, type Currency } from "@/platform/money";
import { cn } from "@/lib/utils";
import { useRegion } from "@/components/shell/region-context";
import { payoutCurrencyOf } from "@/platform/region";

/**
 * Finance charts (FIN-04, DIRECTION.md §5.13, dataviz): one series per chart in chart-1 blue on a light
 * grid with secondary-text axes, 4px rounded bar ends, the current month ("so far") as the paler bar,
 * a hover tooltip on every mark, and a table view beside every chart. Two measures (payroll,
 * expenses) are two small multiples on one x-axis, never a stack or a second axis (dataviz).
 *
 */
const SERIES_FILL = "var(--chart-1)";
/** The current month is partial: the same hue at reduced opacity, named "so far" in the tooltip. */
const NOW_OPACITY = 0.45;

const SERIES: ChartConfig = {
  payroll: { label: "Payroll", color: SERIES_FILL },
  expenses: { label: "Expenses", color: SERIES_FILL },
  rate: { label: "Effective rate", color: SERIES_FILL },
};

const fmt = (minor: number, c: Currency, compact = false) =>
  formatMoney(money(Math.round(minor), c), { compact: compact && Math.abs(minor) >= 100_000, display: "symbol" }).replace(/\.00$/, "");

const monthShort = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1))) + (mo === 1 ? ` ${String(y).slice(2)}` : "");
};
const monthLong = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1)));
};

/** Tooltip: a level-2 popover with the month, the figure and (for the current month) the word "so far". */
function Tip({ active, payload, label, render }: { active?: boolean; payload?: readonly { value?: unknown; payload?: unknown }[]; label?: unknown; render: (value: number, row: Record<string, unknown>) => React.ReactNode }) {
  if (!active || !payload?.length) return null;
  const row = (payload[0].payload ?? {}) as Record<string, unknown>;
  return (
    <div className="min-w-40 rounded-md bg-slab px-3 py-2 text-cell text-ink shadow-lift ring-1 ring-line-strong">
      <p className="text-ink-muted">
        {monthLong(String(label))}
        {row.now ? " · so far" : ""}
      </p>
      <div className="tabular mt-1 font-medium">{render(Number(payload[0].value ?? 0), row)}</div>
    </div>
  );
}

export interface MonthPoint {
  month: string;
  payrollUsd: number;
  payrollPkr: number;
  expensesUsd: number;
  expensesPkr: number;
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "h-7 rounded-sm border px-2.5 text-micro font-medium transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring coarse:h-11",
        selected ? "border-transparent bg-slab-2 text-ink" : "border-line-strong text-ink-muted fine:hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function SingleSeriesBars({ data, dataKey, currency, title, height = 176 }: { data: (Record<string, number | string | boolean> & { month: string; now: boolean })[]; dataKey: string; currency: Currency; title: string; height?: number }) {
  return (
    <figure>
      <figcaption className="mb-1 flex items-baseline justify-between text-cell">
        <span className="text-ink">{title}</span>
        <span className="text-ink-muted">{currency}</span>
      </figcaption>
      <ChartContainer config={SERIES} className="aspect-auto w-full [&_.recharts-cartesian-axis-tick_text]:fill-ink-muted" style={{ height }}>
        <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barCategoryGap="22%" accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="0" />
          <XAxis dataKey="month" tickFormatter={monthShort} tickLine={false} axisLine={false} tickMargin={8} interval="preserveStartEnd" minTickGap={18} />
          <YAxis tickFormatter={(v: number) => fmt(v, currency, true)} tickLine={false} axisLine={false} width={60} tickCount={4} />
          <ChartTooltip cursor={{ fill: "var(--wash)", fillOpacity: 1 }} content={(p) => <Tip {...p} render={(v) => fmt(v, currency)} />} />
          <Bar dataKey={dataKey} fill={SERIES_FILL} radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.month} fill={SERIES_FILL} fillOpacity={d.now ? NOW_OPACITY : 1} />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
    </figure>
  );
}

/** Payroll and expenses by month as two small multiples that share the month axis; in either book currency. */
export function MonthlyCostChart({ months }: { months: MonthPoint[] }) {
  const region = useRegion();
  const base: Currency = region.baseCurrency;
  const payout = payoutCurrencyOf(region);
  const [currency, setCurrency] = useState<Currency>(base);
  const last = months.length - 1;
  const data = months.map((m, i) => ({
    month: m.month,
    now: i === last,
    payroll: currency === base ? m.payrollUsd : m.payrollPkr,
    expenses: currency === base ? m.expensesUsd : m.expensesPkr,
  }));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-cell text-ink-muted">
          {currency === base ? `Payroll at gross ${base} · expenses at their ${base} value on entry` : `Payroll as ${payout} disbursed, with transfer fees · expenses at their ${payout} value on entry`} · the paler bar is this month so far
        </p>
        {payout !== base && (
          <div role="group" aria-label="Currency" className="flex gap-1">
            <Chip selected={currency === base} onClick={() => setCurrency(base)}>
              {base}
            </Chip>
            <Chip selected={currency === payout} onClick={() => setCurrency(payout)}>
              {payout}
            </Chip>
          </div>
        )}
      </div>
      <SingleSeriesBars data={data} dataKey="payroll" currency={currency} title="Payroll cost by month" height={200} />
      <SingleSeriesBars data={data} dataKey="expenses" currency={currency} title="Expenses by month" height={150} />
    </div>
  );
}

/** Effective payout-per-base rate per remittance: a 2px Ink line with 8px markers ringed in the slab colour. */
export function RateChart({ points }: { points: { month: string; rate: number }[] }) {
  const region = useRegion();
  const pair = `${payoutCurrencyOf(region)} per ${region.baseCurrency}`;
  const rates = points.map((p) => p.rate);
  const min = Math.floor(Math.min(...rates) - 0.5);
  const max = Math.ceil(Math.max(...rates) + 0.5);
  const data = points.map((p, i) => ({ ...p, now: i === points.length - 1 }));
  return (
    <figure>
      <figcaption className="mb-1 flex items-baseline justify-between text-cell">
        <span className="text-ink">Effective rate per run</span>
        <span className="text-ink-muted">{pair}</span>
      </figcaption>
      <ChartContainer config={SERIES} className="aspect-auto h-48 w-full [&_.recharts-cartesian-axis-tick_text]:fill-ink-muted">
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="0" />
          <XAxis dataKey="month" tickFormatter={monthShort} tickLine={false} axisLine={false} tickMargin={8} minTickGap={18} />
          <YAxis domain={[min, max]} tickLine={false} axisLine={false} width={48} tickCount={4} tickFormatter={(v: number) => v.toFixed(1)} />
          <ChartTooltip cursor={{ stroke: "var(--line-strong)" }} content={(p) => <Tip {...p} render={(v) => `${v.toFixed(6)} ${pair}`} />} />
          <Line dataKey="rate" type="linear" isAnimationActive={false} stroke={SERIES_FILL} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: "var(--slab)", fill: SERIES_FILL }} activeDot={{ r: 5, stroke: "var(--slab)", strokeWidth: 2, fill: SERIES_FILL }} />
        </LineChart>
      </ChartContainer>
    </figure>
  );
}
