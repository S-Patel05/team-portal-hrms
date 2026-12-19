"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Dialog as SheetPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { CloseWatch } from "@/components/ui/close-watcher"
import { XIcon } from "lucide-react"

/**
 * Sheet (DIRECTION-V3 §9): on desktop a right drawer 580px wide, inset 12px with radius 24; on phones
 * (< 640px) full screen. Slides 24px-ish from its edge in 240ms, leaves in 180ms. Esc and Android back
 * close it (CloseWatcher). Long jobs put named steps in the header ("Step 2 of 3 · Dates") and a sticky
 * SheetFooter in the thumb zone whose primary names the result. `side="bottom"` is the phone action
 * sheet (radius 24 on top, a handle; a downward drag past 96px closes it).
 */
function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-scrim data-open:animate-fade data-closed:animate-fade-out",
        className
      )}
      {...props}
    />
  )
}

const SIDE = {
  right: "inset-y-0 right-0 h-full w-full border-line data-open:animate-drawer-right data-closed:animate-drawer-right-out sm:inset-y-3 sm:right-3 sm:h-[calc(100%-1.5rem)] sm:w-[min(36.25rem,calc(100vw-1.5rem))] sm:rounded-2xl sm:border",
  left: "inset-y-0 left-0 h-full w-full border-line data-open:animate-drawer-left data-closed:animate-drawer-left-out sm:inset-y-3 sm:left-3 sm:h-[calc(100%-1.5rem)] sm:w-[min(36.25rem,calc(100vw-1.5rem))] sm:rounded-2xl sm:border",
  top: "inset-x-0 top-0 h-auto border-b border-line data-open:animate-drawer-top data-closed:animate-drawer-top-out",
  bottom:
    "inset-x-0 bottom-0 h-auto max-h-[88dvh] rounded-t-2xl border-t border-line pb-[env(safe-area-inset-bottom)] data-open:animate-drawer-bottom data-closed:animate-drawer-bottom-out",
} as const

/** Drag-to-dismiss for the phone sheet: the handle follows the thumb; past the threshold it closes. */
function useDragToClose(enabled: boolean) {
  const ref = React.useRef<HTMLDivElement>(null)
  const start = React.useRef<number | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if (!enabled) return
    start.current = e.clientY
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (ref.current) ref.current.style.transition = "none"
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!enabled || start.current === null || !ref.current) return
    const dy = Math.max(0, e.clientY - start.current)
    ref.current.style.transform = `translateY(${dy}px)`
  }
  const onPointerUp = (e: React.PointerEvent) => {
    if (!enabled || start.current === null || !ref.current) return
    const dy = Math.max(0, e.clientY - start.current)
    start.current = null
    const el = ref.current
    el.style.transition = `transform var(--dur-drawer) var(--ease-drawer)`
    if (dy > 96) {
      el.style.transform = "translateY(100%)"
      window.setTimeout(() => el.querySelector<HTMLElement>("[data-slot=sheet-close]")?.click(), 200)
    } else {
      el.style.transform = ""
    }
  }
  return { ref, handleProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } }
}

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
}) {
  const drag = useDragToClose(side === "bottom")
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        ref={drag.ref}
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          "fixed z-50 flex flex-col gap-4 overflow-hidden bg-overlay bg-clip-padding text-body text-ink shadow-3 outline-none",
          SIDE[side],
          className
        )}
        {...props}
      >
        <CloseWatch />
        {side === "bottom" && (
          <div className="flex touch-none justify-center pt-2 pb-1" {...drag.handleProps} aria-hidden>
            <span className="h-1 w-10 rounded-full bg-line-strong" />
          </div>
        )}
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close data-slot="sheet-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-3 right-3 text-ink-2"
              size="icon"
            >
              <XIcon />
              <span className="sr-only">Close</span>
            </Button>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1 px-6 pt-5 pr-14", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("sticky bottom-0 mt-auto flex flex-col gap-2 border-t border-line bg-overlay px-6 py-4", className)}
      {...props}
    />
  )
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("kw-section text-ink", className)}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-body text-ink-2", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
