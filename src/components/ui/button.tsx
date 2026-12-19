import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/**
 * Buttons (DIRECTION-V3 §9). Orange means "you can press this", and a screen has at most ONE filled
 * orange button per viewport (R1):
 *   primary  (`default`, `node` are v2 names for it)  solid --action: the one main action
 *   tonal                                             --action-tint: Approve on lists, Take a break
 *   outline  (v3 "secondary")                         surface + --line-strong: every other action
 *   ghost / quiet                                     text with a hover fill: Add a line, toolbars
 *   danger                                            red outline on pages
 *   destructive                                       solid --danger-fill, ONLY inside a confirm
 *   secondary                                         a soft raised fill (v2 name, kept)
 *   link                                              --action-ink text
 * Heights 32 / 40 / 44, and 44 on touch for the default and large sizes. Press scales to 0.97 in
 * 100ms. Disabled and pending are tokens, never opacity; pass `aria-disabled` while pending so the
 * button stays focusable, and say why a button is disabled in a line under it.
 * `data-variant` carries the v3 role (primary · tonal · secondary · ghost · danger · link) so the
 * measurement script can count filled buttons per viewport.
 */
const buttonVariants = cva(
  "group/button kw-press relative inline-flex shrink-0 items-center justify-center rounded-sm border border-transparent bg-clip-padding text-ui font-semibold whitespace-nowrap outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:pointer-events-none aria-disabled:pointer-events-none aria-invalid:border-bad-solid [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[1.125rem] [&_svg]:stroke-2 disabled:border-disabled-line disabled:bg-disabled-fill disabled:text-disabled-ink disabled:shadow-none aria-disabled:border-disabled-line aria-disabled:bg-disabled-fill aria-disabled:text-disabled-ink aria-disabled:shadow-none",
  {
    variants: {
      variant: {
        default: "bg-action text-on-action shadow-1 fine:hover:bg-action-hover active:bg-action-press",
        primary: "bg-action text-on-action shadow-1 fine:hover:bg-action-hover active:bg-action-press",
        node: "bg-action text-on-action shadow-1 fine:hover:bg-action-hover active:bg-action-press",
        tonal: "bg-action-tint text-action-tint-ink fine:hover:bg-[color-mix(in_oklab,var(--action-tint),var(--action)_12%)] aria-expanded:bg-[color-mix(in_oklab,var(--action-tint),var(--action)_12%)]",
        outline: "border-line-strong bg-surface text-ink shadow-1 fine:hover:bg-raised aria-expanded:bg-raised",
        secondary: "bg-raised text-ink fine:hover:bg-[color-mix(in_oklab,var(--raised),var(--ink)_6%)] aria-expanded:bg-[color-mix(in_oklab,var(--raised),var(--ink)_6%)]",
        ghost: "text-ink-2 fine:hover:bg-raised fine:hover:text-ink aria-expanded:bg-raised aria-expanded:text-ink",
        quiet: "font-medium text-ink fine:hover:bg-raised aria-expanded:bg-raised",
        danger: "border-[color-mix(in_oklab,var(--bad-solid)_55%,var(--line-strong))] bg-surface text-bad-ink fine:hover:bg-bad-bg aria-expanded:bg-bad-bg",
        destructive: "bg-danger-fill text-on-danger shadow-1 fine:hover:shadow-2 active:shadow-none",
        link: "font-semibold text-action-ink underline-offset-[0.2em] fine:hover:underline",
      },
      size: {
        default: "h-10 gap-2 px-4 has-data-[icon=inline-end]:pr-3.5 has-data-[icon=inline-start]:pl-3.5 coarse:h-11",
        xs: "h-7 gap-1 rounded-[8px] px-2.5 text-meta has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8 gap-1.5 rounded-[10px] px-3 text-ui has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5 coarse:h-10 [&_svg:not([class*='size-'])]:size-4",
        lg: "h-11 gap-2 px-5 text-body has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        icon: "size-10 coarse:size-11",
        "icon-xs": "size-7 rounded-[8px] [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 rounded-[10px] coarse:size-10 [&_svg:not([class*='size-'])]:size-4",
        "icon-lg": "size-11",
      },
    },
    compoundVariants: [
      { variant: "quiet", size: ["default", "sm"], className: "h-8 px-2.5 coarse:h-10" },
      { variant: "link", className: "h-auto px-0.5 py-0.5" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type Variant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>

/** The v3 role each variant plays (for `data-variant`, High contrast edges and the measurement script). */
const ROLE: Record<Variant, string> = {
  default: "primary",
  primary: "primary",
  node: "primary",
  tonal: "tonal",
  outline: "secondary",
  secondary: "soft",
  ghost: "ghost",
  quiet: "ghost",
  danger: "danger",
  destructive: "destructive",
  link: "link",
}

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={ROLE[(variant ?? "default") as Variant]}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
