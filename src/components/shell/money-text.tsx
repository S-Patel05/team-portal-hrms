import { formatMoney, type Currency, type MoneyDTO } from "@/platform/money";
import { cn } from "@/lib/utils";

/**
 * Renders integer minor units exactly (no float math), in the amount's own currency (the base
 * currency is primary; a payout currency is shown as a secondary reference).
 */
export function MoneyText({
  value,
  amount,
  currency,
  className,
  showCode,
  signDisplay,
  compact,
  muted,
}: {
  value?: MoneyDTO | null;
  amount?: number | null;
  currency?: Currency;
  className?: string;
  showCode?: boolean;
  signDisplay?: "auto" | "always" | "exceptZero";
  compact?: boolean;
  muted?: boolean;
}) {
  const m = value ?? (amount !== undefined && amount !== null && currency ? { amount, currency } : null);
  if (!m) return <span className={cn("text-subtle-foreground", className)}>—</span>;
  const text = formatMoney(m, { display: showCode ? "code" : "symbol", signDisplay, compact });
  return (
    <span
      className={cn("tabular font-medium whitespace-nowrap", m.amount < 0 && "text-destructive", muted && "font-normal text-muted-foreground", className)}
      title={compact ? formatMoney(m, { display: "code" }) : undefined}
    >
      {text}
    </span>
  );
}
