import { formatMoney, money, type Currency } from "@/platform/money";
import { cn } from "@/lib/utils";

export interface CostMonth {
  month: string;
  payrollUsd: number;
  expensesUsd: number;
}

const monthShort = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1))) + (mo === 1 ? ` ${String(y).slice(2)}` : "");
};
const monthLong = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1)));
};
const fmtIn = (currency: Currency) => (minor: number, compact = false) => formatMoney(money(Math.round(minor), currency), { compact: compact && Math.abs(minor) >= 100_000, display: "symbol" }).replace(/\.00$/, "");

/** A round ceiling for the axis (1, 2, 2.5, 5 × 10ⁿ). */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

/**
 * One single-series chart (DIRECTION.md §5.13, dataviz): monthly cost (payroll + expenses) as
 * blue (chart-1) bars with 2px gaps on a light grid, Muted axes, the current month marked by weight, a
 * per-bar hover/focus tooltip, and the same figures as a table underneath. Server-rendered SVG:
 * nothing to download, nothing to hydrate.
 */
export function CostChart({ months, currency, className }: { months: CostMonth[]; currency: Currency; className?: string }) {
  const usd = fmtIn(currency);
  const W = 640;
  const H = 200;
  const padL = 44;
  const padR = 8;
  const padT = 20;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const totals = months.map((m) => m.payrollUsd + m.expensesUsd);
  const max = niceMax(Math.max(...totals, 1));
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const slot = plotW / Math.max(1, months.length);
  const barW = Math.min(36, slot - 2);
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const last = months.length - 1;

  return (
    <figure className={cn("min-w-0", className)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Monthly cost, ${monthLong(months[0]?.month ?? "")} to ${monthLong(months[last]?.month ?? "")}`} className="block h-auto w-full text-chart-1">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
            <text x={padL - 8} y={y(t)} dy="0.35em" textAnchor="end" fontSize={12} fill="var(--ink-muted)" className="tabular">
              {usd(t, true)}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const v = totals[i];
          const x = padL + i * slot + (slot - barW) / 2;
          const top = y(v);
          const h = padT + plotH - top;
          const current = i === last;
          return (
            <g key={m.month} role="img" className="group rounded-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" tabIndex={0} aria-label={`${monthLong(m.month)}: ${usd(v)} (payroll ${usd(m.payrollUsd)}, expenses ${usd(m.expensesUsd)})`}>
              <title>{`${monthLong(m.month)} · ${usd(v)} · payroll ${usd(m.payrollUsd)} · expenses ${usd(m.expensesUsd)}`}</title>
              <rect x={padL + i * slot} y={padT} width={slot} height={plotH} fill="transparent" />
              <rect x={x} y={top} width={barW} height={Math.max(0, h)} rx={4} fill="currentColor" fillOpacity={current ? 1 : 0.55} className="transition-[fill-opacity] duration-(--dur-ui) ease-out group-hover:fill-opacity-100 group-focus-visible:fill-opacity-100" />
              <text x={x + barW / 2} y={top - 6} textAnchor="middle" fontSize={11} fill="var(--ink)" className="tabular opacity-0 transition-opacity duration-(--dur-ui) ease-out group-hover:opacity-100 group-focus-visible:opacity-100">
                {usd(v, true)}
              </text>
              <text x={x + barW / 2} y={H - 7} textAnchor="middle" fontSize={11} fill={current ? "var(--ink)" : "var(--ink-muted)"} fontWeight={current ? 500 : 400}>
                {monthShort(m.month)}
              </text>
            </g>
          );
        })}
      </svg>
      <details className="group/table mt-2">
        <summary className="kw-control inline-flex cursor-pointer list-none items-center gap-1.5 rounded-xs text-cell text-ink-muted underline-offset-[0.2em] decoration-line-strong fine:hover:text-ink fine:hover:underline [&::-webkit-details-marker]:hidden">
          <span className="group-open/table:hidden">Show as a table</span>
          <span className="hidden group-open/table:inline">Hide the table</span>
        </summary>
        <table className="mt-2 w-full text-cell">
          <caption className="sr-only">Cost per month, {currency}</caption>
          <thead>
            <tr className="border-b border-line-strong text-left text-micro font-medium text-ink-muted">
              <th scope="col" className="h-8 pr-2 font-medium">
                Month
              </th>
              <th scope="col" className="h-8 px-2 text-right font-medium">
                Payroll
              </th>
              <th scope="col" className="h-8 px-2 text-right font-medium">
                Expenses
              </th>
              <th scope="col" className="h-8 pl-2 text-right font-medium">
                Cost
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((m, i) => (
              <tr key={m.month} className="h-8 border-b border-line last:border-0">
                <th scope="row" className="pr-2 text-left font-normal text-ink">
                  {monthLong(m.month)}
                </th>
                <td className="tabular px-2 text-right text-ink-muted">{usd(m.payrollUsd)}</td>
                <td className="tabular px-2 text-right text-ink-muted">{usd(m.expensesUsd)}</td>
                <td className="tabular pl-2 text-right text-ink">{usd(totals[i])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
