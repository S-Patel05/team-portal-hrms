"use client"

import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { cn } from "@/lib/utils"
import { Dialog as DialogPrimitive } from "radix-ui"
import { SearchIcon } from "lucide-react"

import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { CloseWatch } from "@/components/ui/close-watcher"

/**
 * Command bar (DIRECTION.md §5.9): the primary action surface. 640px, level 2 + a Line-strong
 * ring, radius 8, opens with NO animation (it is used a hundred times a day), scrim Ground@60%.
 * Rows 32px, group heads 12px sentence case, keycaps on the right on fine pointers.
 */
function Command({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        "flex size-full flex-col overflow-hidden rounded-2xl bg-overlay text-ink",
        className
      )}
      {...props}
    />
  )
}

function CommandDialog({
  title = "Command bar",
  description = "Search or do something",
  children,
  className,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & {
  title?: string
  description?: string
  className?: string
  showCloseButton?: boolean
  /** Forwarded to the content: where focus goes on close when there is no DialogTrigger. */
  onCloseAutoFocus?: React.ComponentProps<typeof DialogPrimitive.Content>["onCloseAutoFocus"]
}) {
  return (
    <DialogPrimitive.Root data-slot="command-dialog" {...props}>
      <DialogPrimitive.Portal>
        {/* No animation on the command bar (§9). */}
        <DialogPrimitive.Overlay data-slot="command-overlay" className="fixed inset-0 z-50 bg-scrim" />
        <DialogPrimitive.Content
          data-slot="command-content"
          onCloseAutoFocus={onCloseAutoFocus}
          className={cn(
            "fixed top-[max(0.5rem,10vh)] left-1/2 z-50 w-full max-w-[min(42rem,calc(100vw-1rem))] -translate-x-1/2 overflow-hidden rounded-2xl bg-overlay p-0 text-ink shadow-3 ring-1 ring-line outline-none",
            className
          )}
        >
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <DialogDescription className="sr-only">{description}</DialogDescription>
          <CloseWatch />
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function CommandInput({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div data-slot="command-input-wrapper" className="flex h-14 items-center gap-3 border-b border-line px-5">
      <SearchIcon className="size-5 shrink-0 text-ink-2" aria-hidden />
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "h-full w-full bg-transparent text-read text-ink outline-hidden placeholder:text-ink-3 disabled:cursor-not-allowed",
          className
        )}
        {...props}
      />
    </div>
  )
}

function CommandList({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        "max-h-[min(28rem,62vh)] scroll-py-2 overflow-x-hidden overflow-y-auto p-2 outline-none",
        className
      )}
      {...props}
    />
  )
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn("px-4 py-8 text-center text-body text-ink-2", className)}
      {...props}
    />
  )
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "overflow-hidden py-1 text-ink **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:pt-2.5 **:[[cmdk-group-heading]]:pb-1.5 **:[[cmdk-group-heading]]:text-label **:[[cmdk-group-heading]]:text-ink-2",
        className
      )}
      {...props}
    />
  )
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      className={cn("-mx-1 my-1 h-px bg-line", className)}
      {...props}
    />
  )
}

function CommandItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "group/command-item relative flex min-h-11 cursor-default items-center gap-3 rounded-[12px] px-3 py-2 text-ui font-medium text-ink outline-hidden select-none coarse:min-h-12 data-[disabled=true]:pointer-events-none data-[disabled=true]:text-ink-3 data-selected:bg-raised [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:text-ink-2 [&_svg:not([class*='size-'])]:size-[1.125rem] data-selected:[&_svg]:text-ink",
        className
      )}
      {...props}
    >
      {children}
    </CommandPrimitive.Item>
  )
}

/** The consequence of a result, in Muted ("Clock out · ends 8 h 38 m"). */
function CommandMeta({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="command-meta" className={cn("min-w-0 truncate text-meta text-ink-2", className)} {...props} />
}

function CommandShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        "ml-auto hidden shrink-0 gap-1 fine:inline-flex",
        className
      )}
      {...props}
    />
  )
}

/** Footer: who actions run as, and the two keys that matter. */
function CommandFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="command-footer"
      className={cn("flex min-h-10 items-center gap-3 border-t border-line bg-raised px-5 py-2 text-meta text-ink-2", className)}
      {...props}
    />
  )
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandMeta,
  CommandShortcut,
  CommandFooter,
  CommandSeparator,
}
