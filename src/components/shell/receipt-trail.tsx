import type { ReactNode } from "react";
import { Check, CheckCheck, CircleCheck, CircleX } from "lucide-react";
import { cn } from "@/lib/utils";

export type ReceiptState = "sent" | "seen" | "approved" | "declined";

export interface Receipt {
  state: ReceiptState;
  /** The whole line, with the person and the time ("Seen by Leah, 10:40 AM"). */
  label: ReactNode;
}

const LOOK: Record<ReceiptState, { Icon: typeof Check; className: string }> = {
  sent: { Icon: Check, className: "text-ink-3" },
  seen: { Icon: CheckCheck, className: "text-info-solid" },
  approved: { Icon: CircleCheck, className: "text-ok-solid" },
  declined: { Icon: CircleX, className: "text-bad-solid" },
};

/**
 * Receipt trail (DIRECTION-V3 §9): requests behave like messages people already understand.
 * ✓ Sent (grey) → ✓✓ Seen (blue) → Approved (green) / Declined (red, with the reason and Fix and resend),
 * each with the person and the time. The words carry the meaning; the ticks only echo them.
 * "Seen" ships only after decision D2 (DIRECTION-V3 §17): callers decide whether to include it.
 */
export function ReceiptTrail({ receipts, className }: { receipts: Receipt[]; className?: string }) {
  if (receipts.length === 0) return null;
  return (
    <ul className={cn("flex flex-col gap-1", className)} aria-label="Request progress">
      {receipts.map((r, i) => {
        const { Icon, className: tone } = LOOK[r.state];
        return (
          <li key={`${r.state}-${i}`} className="flex items-center gap-2 text-meta text-ink-2">
            <Icon className={cn("size-4 shrink-0 stroke-[2.4]", tone)} aria-hidden />
            <span className="min-w-0">{r.label}</span>
          </li>
        );
      })}
    </ul>
  );
}
