/**
 * Build flavours of the Chrome extension (read by wxt.config.ts, the e2e tests and the README).
 *
 *  - production (`pnpm ext:build`): the Chrome Web Store package. Connects only to the production
 *    portal; no manifest `key` (the store assigns the id); `externally_connectable` and the CSP
 *    name the production origin only.
 *  - development (`pnpm ext:dev`, `pnpm ext:build:dev`): also offers a local portal
 *    (http://localhost:<port>, 3943 by default) and carries the dev `key` below, so the unpacked
 *    extension always has the id DEV_EXTENSION_ID. Put that id in the portal's EXTENSION_IDS.
 *
 * Nothing here is secret: the key is a PUBLIC key (Chrome derives the id from it).
 */

/**
 * Placeholder production origin (RFC 2606). A Web Store build MUST set WXT_PORTAL_URL to your portal's
 * https address; `wxt build`/`wxt zip` in production mode refuses to run without it (wxt.config.ts).
 */
export const DEFAULT_PRODUCTION_PORTAL = "https://portal.example.com";

/** Product name shown by the extension (manifest, titles, copy). Build-time WXT_APP_NAME or APP_NAME. */
export const DEFAULT_APP_NAME = "Team Portal";

export function appName(): string {
  const raw = (process.env.WXT_APP_NAME ?? process.env.APP_NAME ?? "").replace(/[\r\n<>"]+/g, " ").trim().slice(0, 40).trim();
  return raw || DEFAULT_APP_NAME;
}

/** True when WXT_PORTAL_URL is set (required for a production package). */
export function hasConfiguredPortal(): boolean {
  return Boolean(process.env.WXT_PORTAL_URL?.trim());
}

/** Port the local portal runs on in development unless the person picks another one in Options. */
export const DEFAULT_LOCAL_PORT = 3943;

/** The dev build's manifest `key` (SPKI, base64). Its id is DEV_EXTENSION_ID. */
export const DEV_MANIFEST_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAmO1hb5UDOZ/U77XzLhd0343JxU8FgzOTwNLL1dEgQAwTzTEPR1tvL+YCAi2+6MhczC5v+bAUx2PbHZgA7V9kCSbw/vCLJ5PaZXgNv9Xj5AVwkef//CBtbtPnIhRhot6fN+qjOGqyTAfXchfmnY7R4a5wROjiFH4klx8+1+4sMZPHiFSyzaOPCKl/8aD6eFa+pwe8YdC/MvvOG0N1QWVKgj6375+B8hdSWhY/uSpulywxzoNPDGhm+82hS/sE8lnFwBM0KSv58NaBpRRo+e9HuVf8DUcSFXnnRkjYmhMRH+nLVhsfuvf0HzQ7U1ymPDF2LwUxnsgCisw76TXGTP7E3QIDAQAB";

/** The id every development build gets (from DEV_MANIFEST_KEY). */
export const DEV_EXTENSION_ID = "gdmfoeiepoeihbmojfjppemjcgnhfdpa";

/** WXT's dev server (HMR). Never 3000: that is the portal's own dev port. */
export const WXT_DEV_SERVER_PORT = 3945;

export function productionPortal(): string {
  const raw = process.env.WXT_PORTAL_URL?.trim();
  if (!raw) return DEFAULT_PRODUCTION_PORTAL;
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("WXT_PORTAL_URL must be an https:// address");
  return url.origin;
}
