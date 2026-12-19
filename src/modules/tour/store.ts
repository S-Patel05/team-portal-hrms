"use client";

/**
 * The tour's shared browser state: the person's progress (from the server, then kept in step
 * locally) and the running tour. A tiny external store so Help, the command bar, empty states and
 * the overlay read the same thing without a provider around the whole shell. Start a tour from
 * anywhere with `startTour()` (a window event, like `openHelp()`), or link to `?tour=start`.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { RunState } from "./state";
import type { TourAudience, TourProgressMap } from "./types";

export interface TourSnapshot {
  ready: boolean;
  audience: TourAudience | null;
  progress: TourProgressMap;
  run: RunState | null;
  /** True in "view as": tours run, nothing is saved. */
  readOnly: boolean;
  /**
   * How many on-screen onboarding cards own "Take the tour" right now (the Home welcome card). While
   * any does, the floating first-run tour offer is not shown, so Home has one onboarding surface.
   */
  welcomeHeld: number;
}

const EMPTY: TourSnapshot = { ready: false, audience: null, progress: {}, run: null, readOnly: false, welcomeHeld: 0 };
let snapshot: TourSnapshot = EMPTY;
const listeners = new Set<() => void>();

export const tourStore = {
  get: () => snapshot,
  set(patch: Partial<TourSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const l of listeners) l();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Tests only. */
  reset() {
    snapshot = EMPTY;
  },
};

export function useTourSnapshot(): TourSnapshot {
  return useSyncExternalStore(tourStore.subscribe, tourStore.get, () => EMPTY);
}

/** Hold back the floating first-run tour offer while `active` (a card on the page offers the tour itself). */
export function useHoldWelcomeOffer(active: boolean) {
  useEffect(() => {
    if (!active) return;
    tourStore.set({ welcomeHeld: tourStore.get().welcomeHeld + 1 });
    return () => tourStore.set({ welcomeHeld: Math.max(0, tourStore.get().welcomeHeld - 1) });
  }, [active]);
}

export { TOUR_PARAM, tourHref } from "./links";
export const TOUR_EVENT = "kw:tour";

export type TourRequest = { id?: string; step?: number };

/** Start (or resume) a tour from anywhere: Help, an empty state, the launch list. No id = the suggested tour. */
export function startTour(id?: string, step?: number) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<TourRequest>(TOUR_EVENT, { detail: { id, step } }));
}

