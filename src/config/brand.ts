/**
 * Product identity (open-source default: "Team Portal"). Safe to import from server, worker and
 * client code.
 *
 * - The PRODUCT name comes from the `APP_NAME` environment variable. `next.config.ts` copies it
 *   into `NEXT_PUBLIC_APP_NAME` at build time so client bundles see the same value; the worker
 *   and scripts read `APP_NAME` directly.
 * - The COMPANY's own name, legal name, logo, domain and address are NOT configured here: they
 *   live in the organisation's settings (Settings, Brand kit, Launch hub) and are read from the
 *   database at runtime.
 */
export const DEFAULT_APP_NAME = "Team Portal";

/** Trimmed, single-line, header-safe product name (or undefined when blank). */
export function cleanAppName(v: string | undefined | null): string | undefined {
  const t = v?.replace(/[\r\n<>"]+/g, " ").trim().slice(0, 60).trim();
  return t ? t : undefined;
}

/** The product name shown in titles, the shell, emails, documents and the Chrome extension. */
export const APP_NAME: string = cleanAppName(process.env.NEXT_PUBLIC_APP_NAME) ?? cleanAppName(process.env.APP_NAME) ?? DEFAULT_APP_NAME;

/** Display name of the Chrome extension ("Team Portal for Chrome"). */
export const EXTENSION_NAME = `${APP_NAME} for Chrome`;

/**
 * Neutral default brand assets in `public/brand/`. An organisation's uploaded logo (Settings or
 * Brand kit) replaces these wherever a company logo is shown.
 */
export const DEFAULT_LOGO = {
  horizontalLight: "/brand/logo-horizontal-light.svg",
  horizontalDark: "/brand/logo-horizontal-dark.svg",
  markLight: "/brand/logo-mark-light.svg",
  markDark: "/brand/logo-mark-dark.svg",
  /** Raster wordmark for email clients that do not render SVG. */
  horizontalLightPng: "/brand/logo-horizontal-light.png",
} as const;

/**
 * Prefix of every issued document number ("DOC-SRS-TABL", "DOC-PRP-SHTABLP1", "DOC-BP-BWY"), printed on
 * exported PDFs and DOCX files. Numbers already issued keep the prefix they were issued with.
 */
export const DOCUMENT_NUMBER_PREFIX = "DOC";
