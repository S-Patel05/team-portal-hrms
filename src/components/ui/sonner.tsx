"use client"

import * as React from "react"
import { useTheme } from "next-themes"
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert } from "lucide-react"
import { toast, Toaster as Sonner, type ExternalToast, type ToasterProps } from "sonner"

/**
 * Toasts (DIRECTION-V3 §9 Toast, §11.4): an overlay card with a coloured icon per outcome, a title
 * "{Noun} {past tense}" in six words or fewer, one sentence, and Undo (or up to two actions). At most
 * three. Bottom-right on desktop, top-centre on phones (so they never cover the bottom bar). Undo
 * toasts carry a 2px line that drains over the Undo window and pauses while the pointer or focus is on
 * the stack. Anything that registered a safe area (`useToastSafeArea`: action bars, composers,
 * decision panes) pushes the stack up so a toast never covers it.
 */
function usePhone() {
  const [phone, setPhone] = React.useState(false)
  React.useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)")
    const sync = () => setPhone(mq.matches)
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [])
  return phone
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme = "light" } = useTheme()
  const phone = usePhone()

  return (
    <Sonner
      theme={resolvedTheme as ToasterProps["theme"]}
      className="toaster group"
      position={phone ? "top-center" : "bottom-right"}
      duration={5000}
      visibleToasts={3}
      gap={10}
      containerAriaLabel="Notifications"
      offset={{ bottom: "calc(var(--toast-safe-bottom, 0px) + 24px)", right: 24, top: 16 }}
      mobileOffset={{ top: "calc(var(--appbar-h) + 8px)", left: 12, right: 12, bottom: "calc(var(--bottombar-h) + var(--toast-safe-bottom, 0px) + 12px)" }}
      icons={{
        success: <CircleCheck className="size-5 text-ok-solid" aria-hidden />,
        info: <Info className="size-5 text-info-solid" aria-hidden />,
        warning: <TriangleAlert className="size-5 text-wait-solid" aria-hidden />,
        error: <CircleAlert className="size-5 text-bad-solid" aria-hidden />,
        loading: <LoaderCircle className="size-5 animate-spin text-ink-2 motion-reduce:animate-none" aria-hidden />,
      }}
      style={
        {
          "--normal-bg": "var(--overlay)",
          "--normal-text": "var(--ink)",
          "--normal-border": "var(--line)",
          "--border-radius": "var(--r-overlay)",
          "--width": "24rem",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast !shadow-3 !text-ui !font-sans !gap-3 !px-4 !py-3.5",
          title: "!text-ui !font-semibold !text-ink",
          description: "!text-ui !font-normal !text-ink-2",
          actionButton: "!h-9 coarse:!h-11 !rounded-[10px] !bg-action-tint !px-3.5 !text-ui !font-semibold !text-action-tint-ink",
          cancelButton: "!h-9 coarse:!h-11 !rounded-[10px] !bg-transparent !px-2.5 !text-ui !font-medium !text-ink-2",
          closeButton: "!bg-overlay !border-line !text-ink-2",
        },
      }}
      {...props}
    />
  )
}

/**
 * A reversible action happened: say so, offer Undo for 8 s (10 s for clock and status changes), and
 * draw the draining line. `onUndo` must restore the previous state; side effects (emails,
 * notifications) belong after the window.
 */
function toastUndo(
  title: string,
  { onUndo, clock = false, ...options }: ExternalToast & { onUndo: () => void; clock?: boolean },
) {
  const ms = clock ? 10_000 : 8_000
  return toast.success(title, {
    duration: ms,
    ...options,
    className: ["kw-undo-toast", options.className].filter(Boolean).join(" "),
    style: { ...(options.style ?? {}), "--kw-undo-ms": `${ms}ms` } as React.CSSProperties,
    action: { label: "Undo", onClick: onUndo },
  })
}

/**
 * Register a bar that toasts must never cover (a sticky action bar, a chat composer, a decision pane's
 * buttons). While mounted, the toast stack sits above it.
 */
function useToastSafeArea(ref: React.RefObject<HTMLElement | null>, active = true) {
  React.useEffect(() => {
    const el = ref.current
    if (!active || !el || typeof ResizeObserver === "undefined") return
    const root = document.documentElement
    const update = () => {
      const r = el.getBoundingClientRect()
      const fromBottom = Math.max(0, window.innerHeight - r.top)
      root.style.setProperty("--toast-safe-bottom", `${Math.round(fromBottom)}px`)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener("resize", update)
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", update)
      root.style.removeProperty("--toast-safe-bottom")
    }
  }, [ref, active])
}

export { Toaster, toastUndo, useToastSafeArea }
