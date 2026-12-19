/**
 * Which portal this browser talks to (EXT-11). Production builds know one portal; development
 * builds may also use a local portal on http://localhost:<port>. A free-text address cannot work:
 * `externally_connectable` and the page CSP are fixed when the extension is built.
 */
import { DEFAULT_LOCAL_PORT, IS_DEV_BUILD, PRODUCTION_PORTAL } from "./env";

export type PortalChoice = "production" | "local";

export interface PortalSettings {
  portal: PortalChoice;
  localPort: number;
}

export function isValidPort(port: unknown): port is number {
  return typeof port === "number" && Number.isInteger(port) && port >= 1024 && port <= 65535;
}

/** The origin for a choice; production when local is not allowed in this build. */
export function portalOrigin(s: PortalSettings, devBuild = IS_DEV_BUILD): string {
  if (s.portal === "local" && devBuild) return `http://localhost:${isValidPort(s.localPort) ? s.localPort : DEFAULT_LOCAL_PORT}`;
  return PRODUCTION_PORTAL;
}

/** Is `origin` a portal this build may connect to? */
export function isAllowedPortalOrigin(origin: string, devBuild = IS_DEV_BUILD): boolean {
  if (origin === PRODUCTION_PORTAL) return true;
  if (!devBuild) return false;
  const m = /^http:\/\/localhost:(\d{2,5})$/.exec(origin);
  return Boolean(m && isValidPort(Number(m[1])));
}

/** Admin-pinned portal (Chrome policy → storage.managed `portalUrl`), when it is one this build allows. */
export function managedOrigin(raw: unknown, devBuild = IS_DEV_BUILD): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const origin = new URL(raw.trim()).origin;
    return isAllowedPortalOrigin(origin, devBuild) ? origin : null;
  } catch {
    return null;
  }
}

/** "portal.example.com", "localhost:3943". */
export function portalHost(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

/** Absolute portal URL for a contract `href` ("/tasks/…"); anything that is not a portal path stays on the portal root. */
export function portalUrl(origin: string, href: string | null | undefined): string {
  const path = typeof href === "string" && href.startsWith("/") && !href.startsWith("//") ? href : "/dashboard";
  return `${origin}${path}`;
}
