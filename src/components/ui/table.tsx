"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * Operate table primitives (DIRECTION.md §5.8): 32px rows, 13px cells, 12px sentence-case
 * column heads in Muted, hairline rows, hover wash on fine pointers only, selected row Slab 2
 * with a 2px Ink inset tick. Figures are tabular (globals.css sets it on every <table>).
 */
function Table({
  className,
  containerProps,
  ...props
}: React.ComponentProps<"table"> & {
  /**
   * Props for the scrolling container. A table that can scroll sideways needs a keyboard way in:
   * pass `{ tabIndex: 0, role: "region", "aria-label": "…" }` (WCAG 2.1.1, axe scrollable-region-focusable).
   */
  containerProps?: Omit<React.ComponentProps<"div">, "children">
}) {
  return (
    <div
      {...containerProps}
      data-slot="table-container"
      className={cn("relative w-full overflow-x-auto", containerProps?.className)}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-cell", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b [&_tr]:border-line", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t border-line bg-slab-2/50 font-semibold [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "relative border-b border-line transition-colors duration-(--dur-ui) ease-out fine:hover:bg-[color-mix(in_oklab,var(--slab-2)_70%,transparent)] has-aria-expanded:bg-slab-2 data-[state=selected]:bg-signal-soft data-[state=selected]:shadow-[inset_3px_0_0_var(--signal)] aria-selected:bg-signal-soft aria-selected:shadow-[inset_3px_0_0_var(--signal)]",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 bg-slab-2/70 px-3 text-left align-middle text-colhead font-semibold whitespace-nowrap text-ink-muted first:pl-4 last:pr-4 [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-11 px-3 py-0 align-middle whitespace-nowrap text-ink first:pl-4 last:pr-4 [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-3 text-cell text-ink-muted", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
