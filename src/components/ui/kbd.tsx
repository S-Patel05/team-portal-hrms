import { cn } from "@/lib/utils"

/**
 * Keycap (DIRECTION-V3 §9, R12): radius 7, 13px Geist 600, Line-strong border with a 1.5px bottom edge.
 * Never on touch: globals.css hides every keycap on coarse pointers; `KbdGroup` also hides on non-fine pointers.
 */
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn("kw-kbd pointer-events-none select-none [&_svg:not([class*='size-'])]:size-3", className)}
      {...props}
    />
  )
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("hidden items-center gap-1 fine:inline-flex", className)}
      {...props}
    />
  )
}

export { Kbd, KbdGroup }
