"use client";

import { useSyncExternalStore } from "react";

/** A media query as React state (no effect, no flash after hydration beyond the server value). */
export function useMediaQuery(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/** A device with a mouse or trackpad: keycaps and keyboard-only help show only here (DIRECTION-V3 R12). */
export function useFinePointer(): boolean {
  return useMediaQuery("(hover: hover) and (pointer: fine)", true);
}

/** A value read from localStorage, kept in sync across tabs and with same-tab writes that dispatch `event`. */
export function useStoredValue<T>(read: () => T, serverValue: T, event?: string): T {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("storage", onChange);
      if (event) window.addEventListener(event, onChange);
      return () => {
        window.removeEventListener("storage", onChange);
        if (event) window.removeEventListener(event, onChange);
      };
    },
    read,
    () => serverValue,
  );
}
