import type { ReactNode } from "react";
import { LockKeyhole } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * No permission (DIRECTION-V3 §9, §10): say what the page is for in words, and NAME who can grant
 * access ("Ask Nora Castillo (Admin)"), never a code. Routes keep their server-side authorization; this is
 * only how the refusal reads.
 */
export function PermissionState({
  title,
  description,
  whoCanHelp,
  action,
  className,
}: {
  /** "Payroll is for finance roles." */
  title: string;
  description?: ReactNode;
  /** "Nora Castillo (Admin)" — the person to ask, by work name and role. */
  whoCanHelp?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div data-slot="permission" className={cn("flex flex-col items-center gap-4 rounded-[var(--r-card)] border border-line bg-surface px-6 py-10 text-center shadow-1", className)}>
      <span aria-hidden className="grid size-12 place-items-center rounded-[var(--r-tile)] bg-a-slate-tile text-a-slate">
        <LockKeyhole className="size-6" />
      </span>
      <div className="max-w-[46ch]">
        <h2 className="kw-section text-ink">{title}</h2>
        {description && <p className="mt-1.5 text-body text-ink-2">{description}</p>}
        {whoCanHelp && <p className="mt-2 text-body font-semibold text-ink">Ask {whoCanHelp} if you need it.</p>}
      </div>
      {action && <div className="flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
