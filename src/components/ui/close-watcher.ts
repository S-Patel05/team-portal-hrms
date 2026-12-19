"use client"

import * as React from "react"

type CloseWatcherLike = { onclose: (() => void) | null; destroy: () => void }
type CloseWatcherCtor = new () => CloseWatcherLike

/**
 * Android back (and the browser's own "close" request) closes the TOP overlay, not the page
 * (DIRECTION-V3 §9 Sheet, §11.7). Chrome on Android exposes this as `CloseWatcher`; every Radix
 * overlay already closes on Escape, so the watcher simply sends one Escape to the document while the
 * overlay is mounted. Browsers without CloseWatcher keep Escape and the close button.
 */
export function useCloseWatcher(active = true) {
  React.useEffect(() => {
    if (!active || typeof window === "undefined") return
    const Ctor = (window as unknown as { CloseWatcher?: CloseWatcherCtor }).CloseWatcher
    if (!Ctor) return
    let watcher: CloseWatcherLike | null = null
    try {
      watcher = new Ctor()
    } catch {
      return
    }
    watcher.onclose = () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }))
    }
    return () => watcher?.destroy()
  }, [active])
}

/**
 * Render this INSIDE an overlay's Content element, which only mounts while the overlay is open, so the
 * watcher exists exactly as long as the overlay does (a closed dialog never swallows Android back).
 */
export function CloseWatch(): null {
  useCloseWatcher(true)
  return null
}
