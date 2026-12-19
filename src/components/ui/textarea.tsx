import * as React from "react"
import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-24 w-full rounded-sm border border-line-control bg-surface px-3.5 py-2.5 text-body leading-relaxed text-ink transition-[border-color,background-color] duration-(--dur-hover) ease-out outline-none placeholder:text-ink-3 focus-visible:border-action focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:border-disabled-line disabled:bg-disabled-fill disabled:text-disabled-ink aria-invalid:border-bad-solid",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
