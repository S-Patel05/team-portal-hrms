import { cn } from "@/lib/utils"

/**
 * Loading placeholder (DIRECTION-V3 §9 Skeleton): shaped like the content, shown only after 300ms so a
 * fast answer never flashes, a soft shimmer that holds still under reduced motion. Size it to the final
 * row so loading never shifts layout; put `aria-busy` on the surface that is loading, not on each bar.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden
      className={cn("kw-bar", className)}
      {...props}
    />
  )
}

export { Skeleton }
