"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

type PaletteContextValue = {
  open: boolean;
  setOpen: (o: boolean) => void;
  /**
   * The element that had focus when the palette opened. The palette is opened through context
   * (trigger button, ⌘K), not a Radix DialogTrigger, so Radix has nothing to return focus to on
   * close and would drop it on <body> (WCAG 2.4.3). The dialog restores this element instead.
   */
  returnFocusRef: RefObject<HTMLElement | null>;
};

const PaletteContext = createContext<PaletteContextValue | null>(null);

/**
 * `listenForShortcut`: open on Cmd/Ctrl+K here. The app frame turns it off because the shortcut
 * registry owns that key there (and lets people change it).
 */
export function PaletteProvider({ children, listenForShortcut = true }: { children: ReactNode; listenForShortcut?: boolean }) {
  const [open, setOpenState] = useState(false);
  const openRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const setOpen = useCallback((o: boolean) => {
    if (o && !openRef.current) {
      const el = document.activeElement;
      returnFocusRef.current = el instanceof HTMLElement && el !== document.body ? el : null;
    }
    openRef.current = o;
    setOpenState(o);
  }, []);

  useEffect(() => {
    if (!listenForShortcut) return;
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!openRef.current);
        return;
      }
      // "/" opens search too (DIRECTION-V3 §9), never while typing, and only if the page did not use it.
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing && !e.defaultPrevented && !typing(e.target) && !openRef.current) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen, listenForShortcut]);

  const value = useMemo(() => ({ open, setOpen, returnFocusRef }), [open, setOpen]);
  return <PaletteContext.Provider value={value}>{children}</PaletteContext.Provider>;
}

export function usePalette() {
  const ctx = useContext(PaletteContext);
  if (!ctx) throw new Error("usePalette must be used inside PaletteProvider");
  return ctx;
}

/** `onCloseAutoFocus` for the palette dialog: put focus back where it was before the palette opened. */
export function restorePaletteFocus(returnFocusRef: RefObject<HTMLElement | null>) {
  return (event: Event) => {
    const el = returnFocusRef.current;
    returnFocusRef.current = null;
    if (el && el.isConnected) {
      event.preventDefault();
      el.focus({ preventScroll: true });
    }
  };
}
