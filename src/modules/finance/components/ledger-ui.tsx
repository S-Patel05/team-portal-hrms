import Link from "next/link";
import type { ReactNode } from "react";
import { isWholeUnitCurrency, formatMoney, money, type Currency } from "@/platform/money";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";

/**
 * Shared presentation for the cash book (FINX-02..10): the Finance sub-navigation, money
 * formatting with the currency code first ("USD 1,250.00", "INR 348,375"), and plain-English
 * state words with distinct status colours. Server-safe.
 */
export const FINANCE_TABS = [
  { href: "/finance", label: "Overview" },
  { href: "/finance/transactions", label: "Transactions" },
  { href: "/finance/accounts", label: "Accounts" },
  { href: "/finance/invoices", label: "Invoices" },
  { href: "/finance/retainers", label: "Retainers" },
  { href: "/finance/bills", label: "Bills" },
  { href: "/finance/expenses", label: "Expenses" },
  { href: "/finance/recurring", label: "Recurring", manage: true },
  { href: "/finance/costs", label: "Costs" },
  { href: "/finance/reports", label: "Reports" },
  { href: "/finance/settings", label: "Settings", manage: true },
] as const;

/** The one Finance tab bar. Tabs marked `manage` (Recurring, Settings) need finance.manage. */

export function FinanceTabs({ current, manage = true }: { current: (typeof FINANCE_TABS)[number]["href"]; manage?: boolean }) {
  return (
    <nav aria-label="Finance" data-tour="finance.tabs" className="-mx-1 mb-5 overflow-x-auto px-1 [scrollbar-width:none]">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {FINANCE_TABS.filter((t) => manage || !("manage" in t && t.manage)).map((t) => {
          const active = t.href === current;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative inline-flex h-10 items-center rounded-t-md px-3 text-ui font-medium transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring coarse:h-11",
                  active ? "text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary" : "text-ink-muted fine:hover:text-ink",
                )}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** "USD 1,250.00" · compact "USD 12.4K" · whole-unit currencies without decimals when whole. */
export function fmt(minor: number, currency: Currency, opts: { compact?: boolean; sign?: boolean } = {}): string {
  const body = formatMoney(money(Math.abs(Math.round(minor)), currency), { display: "none", compact: opts.compact && Math.abs(minor) >= 1_000_000 });
  const trimmed = isWholeUnitCurrency(currency) || opts.compact ? body.replace(/\.00$/, "") : body;
  const sign = minor < 0 ? "−" : opts.sign && minor > 0 ? "+" : "";
  return `${sign}${currency} ${trimmed}`;
}

/** A formatter for amounts in the reporting (base) currency: `const usd = baseMoney(region.baseCurrency)`. */
export const baseMoney = (currency: Currency) => (minor: number, opts: { compact?: boolean; sign?: boolean } = {}) => fmt(minor, currency, opts);

/** A figure in tabular numerals; money out can be shown muted or signed. */
export function Amount({ minor, currency, sign, className, strong }: { minor: number; currency: Currency; sign?: boolean; className?: string; strong?: boolean }) {
  return <span className={cn("tabular whitespace-nowrap", strong && "font-semibold", className)}>{fmt(minor, currency, { sign })}</span>;
}

export const INVOICE_STATE: Record<string, { word: string; tone: StatusTone }> = {
  draft: { word: "Draft", tone: "muted" },
  open: { word: "Not paid yet", tone: "info" },
  partly_paid: { word: "Part paid", tone: "info" },
  overdue: { word: "Overdue", tone: "bad" },
  paid: { word: "Paid", tone: "ok" },
  written_off: { word: "Written off", tone: "muted" },
  void: { word: "Cancelled", tone: "muted" },
};

export function InvoiceState({ state, daysLate }: { state: string; daysLate?: number }) {
  const s = INVOICE_STATE[state] ?? { word: state, tone: "neutral" as StatusTone };
  return (
    <StatusBadge tone={s.tone} size="sm">
      {state === "overdue" && daysLate ? `${daysLate} ${daysLate === 1 ? "day" : "days"} late` : s.word}
    </StatusBadge>
  );
}

export const KIND_LABEL: Record<string, string> = { one_off: "Project", milestone: "Milestone", retainer: "Retainer" };
export const ACCOUNT_KIND_LABEL: Record<string, string> = { bank: "Bank account", wallet: "Online wallet", card: "Company card", cash: "Cash" };

export function dateLabel(iso: string | null | undefined, opts: { year?: boolean; weekday?: boolean } = {}): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", ...(opts.year ? { year: "numeric" } : {}), ...(opts.weekday ? { weekday: "short" } : {}), timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}

export function monthName(ym: string, style: "short" | "long" = "long"): string {
  const [y, m] = ym.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** A small labelled figure for a summary strip (not a card grid). */
export function Figure({ label, value, note, tone = "default" }: { label: string; value: ReactNode; note?: ReactNode; tone?: "default" | "bad" | "good" | "wait" }) {
  return (
    <div className="min-w-0">
      <dt className="text-cell text-ink-muted">{label}</dt>
      <dd className={cn("tabular mt-1 text-figure leading-tight font-semibold tracking-[-0.015em]", tone === "bad" ? "text-bad-ink" : tone === "good" ? "text-ok-ink" : tone === "wait" ? "text-wait-ink" : "text-ink")}>{value}</dd>
      {note && <dd className="mt-0.5 text-cell text-ink-muted">{note}</dd>}
    </div>
  );
}

export function FigureStrip({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("slab grid grid-cols-2 gap-x-6 gap-y-5 px-5 py-4 md:grid-cols-4", className)}>{children}</dl>;
}
