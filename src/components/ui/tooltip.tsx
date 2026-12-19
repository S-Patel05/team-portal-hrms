"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Tooltip as TooltipPrimitive } from "radix-ui"

/**
 * Tooltip (DIRECTION-V3 §7): names an icon-only button and shows its shortcut on keyboard devices.
 * Inverse ink (--tooltip-bg / --tooltip-ink, 12:1 or better in every mode), 13px, no arrow.
 * Anything with a visible label does not need one.
 */
function TooltipProvider({
  delayDuration = 300,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 6,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 inline-flex w-fit max-w-xs origin-(--radix-tooltip-content-transform-origin) items-center gap-1.5 rounded-[8px] bg-tooltip-bg px-2.5 py-1.5 text-meta font-medium text-tooltip-ink shadow-2 [animation-duration:125ms] [&_[data-slot=kbd]]:border-transparent [&_[data-slot=kbd]]:bg-[color-mix(in_oklab,var(--tooltip-ink)_18%,transparent)] [&_[data-slot=kbd]]:text-tooltip-ink [&_[data-slot=kbd]]:shadow-none data-[state=delayed-open]:animate-pop data-open:animate-pop data-closed:animate-pop-out has-data-[slot=kbd]:pr-1.5",
          className
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
