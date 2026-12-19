"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatMoney, money, type Currency } from "@/platform/money";
import { useRegion } from "@/components/shell/region-context";

/**
 * Cash-book charts (FINX-09/10, dataviz): money in is chart-1 blue, money out chart-2 orange
 * (validated pair, ΔE 27 normal / 9 CVD), always with a legend and a table view beside the chart;
 * one axis; 4px rounded bar ends with a 2px gap; the current month is the paler bar ("so far").
 * Payroll is a single series in chart-1. Text never wears a series colour.
 */
const IN = "var(--chart-1)";
const OUT = "var(--chart-2)";
const NOW_OPACITY = 0.5;

const CONFIG: ChartConfig = { inUsd: { label: "Money in", color: IN }, outUsd: { label: "Money out", color: OUT }, usd: { label: "Payroll", color: IN } };

/** Axis and tooltip formatters in the reporting (base) currency. */
function useBaseFormatters() {
  const currency: Currency = useRegion().baseCurrency;
  const compact = (minor: number) => formatMoney(money(Math.round(minor), currency), { display: "none", compact: Math.abs(minor) >= 100_000 }).replace(/\.00$/, "");
  const full = (minor: number) => `${currency} ${formatMoney(money(Math.round(minor), currency), { display: "none" })}`;
  return { currency, compact, full };
}
const monthShort = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1))) + (mo === 1 ? ` ${String(y).slice(2)}` : "");
};
const monthLong = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1)));
};

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-cell text-ink-muted" aria-hidden>
      {items.map((i) => (
        <li key={i.label} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={{ background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

type FlowPoint = { month: string; inUsd: number; outUsd: number; netUsd: number };

export function CashFlowChart({ flows, currentMonth, height = 220 }: { flows: FlowPoint[]; currentMonth: string; height?: number }) {
  const { currency, compact, full } = useBaseFormatters();
  const data = flows.map((f) => ({ ...f, now: f.month === currentMonth }));
  return (
    <figure className="space-y-2">
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <Legend items={[{ label: "Money in", color: IN }, { label: "Money out", color: OUT }]} />
        <span className="text-cell text-ink-muted">{currency} · transfers between accounts left out</span>
      </figcaption>
      <ChartContainer config={CONFIG} className="aspect-auto w-full [&_.recharts-cartesian-axis-tick_text]:fill-ink-muted" style={{ height }}>
        <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barCategoryGap="24%" barGap={2} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="month" tickFormatter={monthShort} tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
          <YAxis tickFormatter={compact} tickLine={false} axisLine={false} width={56} tickCount={4} />
          <ChartTooltip
            cursor={{ fill: "var(--wash)", fillOpacity: 1 }}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as FlowPoint & { now: boolean };
              return (
                <div className="min-w-48 rounded-md bg-slab px-3 py-2 text-cell text-ink shadow-lift ring-1 ring-line-strong">
                  <p className="text-ink-muted">
                    {monthLong(String(label))}
                    {row.now ? " · so far" : ""}
                  </p>
                  <dl className="tabular mt-1 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
                    <dt className="inline-flex items-center gap-1.5">
                      <span className="size-2 rounded-[2px]" style={{ background: IN }} />
                      In
                    </dt>
                    <dd className="text-right">{full(row.inUsd)}</dd>
                    <dt className="inline-flex items-center gap-1.5">
                      <span className="size-2 rounded-[2px]" style={{ background: OUT }} />
                      Out
                    </dt>
                    <dd className="text-right">{full(row.outUsd)}</dd>
                    <dt className="font-medium">Net</dt>
                    <dd className="text-right font-medium">{(row.netUsd < 0 ? "−" : "+") + full(Math.abs(row.netUsd))}</dd>
                  </dl>
                </div>
              );
            }}
          />
          <Bar dataKey="inUsd" fill={IN} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} shape={barShape(IN)} />
          <Bar dataKey="outUsd" fill={OUT} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} shape={barShape(OUT)} />
        </BarChart>
      </ChartContainer>
    </figure>
  );
}

/** Bars keep their hue; the current (partial) month is paler. */
function barShape(fill: string) {
  return function Shape(props: unknown) {
    const p = props as { x: number; y: number; width: number; height: number; payload: { now: boolean } };
    if (!p.height || p.height < 0) return <g />;
    const r = Math.min(4, p.width / 2, p.height);
    const { x, y, width: w, height: h } = p;
    const d = `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
    return <path d={d} fill={fill} fillOpacity={p.payload.now ? NOW_OPACITY : 1} />;
  };
}

export function PayrollTrendChart({ points, currentMonth }: { points: { month: string; usd: number }[]; currentMonth: string }) {
  const { currency, compact, full } = useBaseFormatters();
  const data = points.map((p) => ({ ...p, now: p.month === currentMonth }));
  return (
    <figure className="space-y-2">
      <figcaption className="text-cell text-ink-muted">Salaries paid plus transfer fees, in {currency} at each run&apos;s rate</figcaption>
      <ChartContainer config={CONFIG} className="aspect-auto h-44 w-full [&_.recharts-cartesian-axis-tick_text]:fill-ink-muted">
        <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barCategoryGap="22%" accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="month" tickFormatter={monthShort} tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
          <YAxis tickFormatter={compact} tickLine={false} axisLine={false} width={56} tickCount={4} />
          <ChartTooltip
            cursor={{ fill: "var(--wash)", fillOpacity: 1 }}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <div className="rounded-md bg-slab px-3 py-2 text-cell text-ink shadow-lift ring-1 ring-line-strong">
                  <p className="text-ink-muted">{monthLong(String(label))}</p>
                  <p className="tabular mt-1 font-medium">{full(Number(payload[0].value ?? 0))}</p>
                </div>
              ) : null
            }
          />
          <Bar dataKey="usd" fill={IN} isAnimationActive={false} maxBarSize={40} shape={barShape(IN)} />
        </BarChart>
      </ChartContainer>
    </figure>
  );
}
