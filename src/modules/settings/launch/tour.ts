/**
 * "Take the tour" from the welcome steps. CLIENT-SAFE. The app tour listens for the `kw:tour` window
 * event and marks itself present with `data-kw-tour` on <html>; until a tour is mounted, the button
 * opens Help on the map of pages instead, so the step always leads somewhere useful.
 */
import { openHelp } from "@/components/shell/help-events";

export const TOUR_EVENT = "kw:tour";

/** Start the app tour; returns false when there is no tour on this page and Help opened instead. */
export function startAppTour(source = "welcome"): boolean {
  if (typeof window === "undefined") return false;
  const ready = document.documentElement.hasAttribute("data-kw-tour");
  window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: { source } }));
  if (!ready) openHelp("find");
  return ready;
}
