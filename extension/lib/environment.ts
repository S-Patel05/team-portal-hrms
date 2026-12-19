/**
 * The portal origin to use right now: the connected one, else an admin-pinned one (Workspace
 * policy, `storage.managed` → `portalUrl`), else the person's choice in Options.
 */
import { browser } from "wxt/browser";
import { managedOrigin, portalOrigin } from "./portal";
import { connectionItem, getSettings } from "./storage";

/** Managed storage can be slow to answer (or never answer) without a policy: never wait long. */
const MANAGED_TIMEOUT_MS = 1200;

/** The portal an administrator pinned through Chrome policy, if any (and allowed in this build). */
export async function readManagedOrigin(): Promise<string | null> {
  try {
    const got = (await Promise.race([
      browser.storage.managed.get("portalUrl"),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), MANAGED_TIMEOUT_MS)),
    ])) as { portalUrl?: unknown } | null;
    return managedOrigin(got?.portalUrl);
  } catch {
    // No policy, or managed storage is unavailable (unpacked builds without a policy).
    return null;
  }
}

/** Where Connect should go. */
export async function targetPortalOrigin(): Promise<{ origin: string; pinned: boolean }> {
  const managed = await readManagedOrigin();
  if (managed) return { origin: managed, pinned: true };
  return { origin: portalOrigin(await getSettings()), pinned: false };
}

/** The connected portal, else where Connect would go. */
export async function currentPortalOrigin(): Promise<string> {
  const conn = await connectionItem.getValue();
  return conn?.origin ?? (await targetPortalOrigin()).origin;
}
