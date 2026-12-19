/**
 * Links into the tour and the launch list (server- and client-safe, no React).
 *   tourHref()              "?tour=start"  starts the suggested tour on the current page
 *   tourHref("money")       "?tour=money"
 */
export const TOUR_PARAM = "tour";

export function tourHref(id = "start", path = ""): string {
  return `${path}?${TOUR_PARAM}=${encodeURIComponent(id)}`;
}

/**
 * The launch hub ("Launch the portal", Super Admins / settings.manage) and the member welcome
 * steps, built alongside the tour (merged together). Empty states link here when their first
 * action belongs to company setup. Their "Take the tour" step fires the same `kw:tour` event.
 */
export const LAUNCH_HUB_HREF = "/setup";
export const WELCOME_HREF = "/welcome";
