import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/**
 * Badge (DIRECTION-V3 §4.4): a 24px tag for facts (Must, Build, v2, Carried). Tinted variants carry
 * meaning with their own ink on their own tint (4.5:1 or better in every mode, 7:1 in High contrast);
 * for a workflow state use StatusBadge, which adds the icon and the adjective. Never clickable.
 */
const badgeVariants = cva(
  "group/badge inline-flex h-6 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[8px] border px-2 text-badge whitespace-nowrap transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&>svg]:pointer-events-none [&>svg]:size-3.5!",
  {
    variants: {
      variant: {
        default: "border-transparent bg-neutral-bg text-neutral-ink",
        secondary: "border-transparent bg-neutral-bg text-neutral-ink",
        destructive: "border-transparent bg-bad-bg text-bad-ink",
        success: "border-transparent bg-ok-bg text-ok-ink",
        warning: "border-transparent bg-wait-bg text-wait-ink",
        info: "border-transparent bg-info-bg text-info-ink",
        ai: "border-transparent bg-ai-bg text-ai-ink",
        outline: "border-line-strong bg-surface text-ink-2",
        ghost: "border-transparent text-ink-2",
        link: "border-transparent text-action-ink underline-offset-[0.2em] fine:hover:underline",
      },
    },
    defaultVariants: {
      variant: "outline",
    },
  }
)

function Badge({
  className,
  variant = "outline",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
