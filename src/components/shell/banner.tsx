import type { ReactNode } from "react";
import { CircleAlert, Info, TriangleAlert, WifiOff, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "info" | "wait" | "bad" | "neutral";

const TONE: Record<Tone, { box: string; icon: string; Icon: LucideIcon }> = {
  info: { box: "bg-info-bg border-[color-mix(in_oklab,var(--info-solid)_30%,transparent)]", icon: "text-info-ink", Icon: Info },
  wait: { box: "bg-wait-bg border-[color-mix(in_oklab,var(--wait-solid)_35%,transparent)]", icon: "text-wait-ink", Icon: TriangleAlert },
  bad: { box: "bg-bad-bg border-[color-mix(in_oklab,var(--bad-solid)_35%,transparent)]", icon: "text-bad-ink", Icon: CircleAlert },
  neutral: { box: "bg-raised border-line", icon: "text-ink-2", Icon: WifiOff },
};

/**
 * Banner (DIRECTION-V3 §9): tinted, an icon, ONE bold sentence, one line of why, and one fix button.
 * Red only for blockers. Used for "Last week isn't submitted", delegation active, offline, view-as.
 * `live` announces it politely when it appears (offline, reconnecting).
 */
export function Banner({
  tone = "info",
  title,
  children,
  action,
  icon,
  live = false,
  className,
}: {
  tone?: Tone;
  /** The one bold sentence. */
  title: ReactNode;
  /** One line of why. */
  children?: ReactNode;
  /** One fix button (or link). */
  action?: ReactNode;
  icon?: LucideIcon;
  live?: boolean;
  className?: string;
}) {
  const t = TONE[tone];
  const Icon = icon ?? t.Icon;
  return (
    <div
      data-slot="banner"
      role={live ? "status" : undefined}
      className={cn("flex flex-col gap-3 rounded-[var(--r-tile)] border px-4 py-3 sm:flex-row sm:items-center", t.box, className)}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon className={cn("mt-0.5 size-5 shrink-0", t.icon)} aria-hidden />
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink">{title}</p>
          {children && <p className="mt-0.5 text-ui font-normal text-ink-2">{children}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2 pl-8 sm:pl-0">{action}</div>}
    </div>
  );
}
