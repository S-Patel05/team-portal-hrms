import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Input (DIRECTION-V3 §9): label above, help under the label, never only a placeholder. 40px (44 on
 * touch), surface fill, 1px --line-control border (3:1, WCAG 1.4.11), radius 12, 15px text (16px on
 * touch so iOS never zooms). Focus = action border + the focus ring. Error = red border; the message
 * and how to fix it live under the field.
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-sm border border-line-control bg-surface px-3.5 py-1 text-body text-ink transition-[border-color,background-color,box-shadow] duration-(--dur-hover) ease-out outline-none coarse:h-11 file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-ui file:text-ink placeholder:text-ink-3 focus-visible:border-action focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-disabled-line disabled:bg-disabled-fill disabled:text-disabled-ink aria-invalid:border-bad-solid",
        className
      )}
      {...props}
    />
  )
}

export { Input }
