import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { toDataUrl } from "./html";
import { PRINT_FONTS, type PrintFont } from "./print-fonts";

/**
 * Brand assets embedded into rendered documents as data: URLs so output is deterministic
 * and the render page never touches the network (fonts pinned, PITFALLS C4).
 */
const PUBLIC = path.join(process.cwd(), "public");
const PRINT_FONT_DIR = path.join(process.cwd(), "src", "modules", "render", "assets", "fonts");

const cache = new Map<string, string>();

async function cached(key: string, load: () => Promise<string>): Promise<string> {
  const hit = cache.get(key);
  if (hit) return hit;
  const value = await load();
  cache.set(key, value);
  return value;
}

/**
 * @font-face rules for the shared STATIC print set (BUILD-CONTRACT §11, PDF-PIPELINE §6): one rule per
 * instance, a discrete weight each, `font-display: block`. Use this for every PDF (exports AND payslips):
 * Chrome embeds these as CID TrueType subsets, whereas the variable fonts become Type 3.
 */
export function printFontFaceCss(): Promise<string> {
  return cached("print-fonts", async () => {
    const files = await printFontFiles();
    return files
      .map(
        ({ font, data }) =>
          `@font-face{font-family:"${font.cssFamily}";src:url(${toDataUrl("font/ttf", data)}) format("truetype");font-weight:${font.cssWeight};font-style:normal;font-display:block}`,
      )
      .join("\n");
  });
}

let fontFiles: Promise<{ font: PrintFont; data: Buffer }[]> | null = null;

/** Bytes of the shared static set (for DOCX "brand" embedding; same files as the PDFs and demos). */
export function printFontFiles(): Promise<{ font: PrintFont; data: Buffer }[]> {
  fontFiles ??= Promise.all(PRINT_FONTS.map(async (font) => ({ font, data: await readFile(path.join(PRINT_FONT_DIR, font.file)) }))).catch((err) => {
    fontFiles = null;
    throw err;
  });
  return fontFiles;
}

/**
 * @font-face rules for the VARIABLE brand faces. Screen previews only: never use this for a PDF
 * (variable fonts are embedded as Type 3). PDFs use `printFontFaceCss()`.
 */
export function brandFontFaceCss(): Promise<string> {
  return cached("fonts", async () => {
    const [geist, bricolage] = await Promise.all([
      readFile(path.join(PUBLIC, "fonts", "Geist-Variable.ttf")),
      readFile(path.join(PUBLIC, "fonts", "BricolageGrotesque-Variable.ttf")),
    ]);
    return [
      `@font-face{font-family:"Geist";src:url(${toDataUrl("font/ttf", geist)}) format("truetype");font-weight:100 900;font-style:normal;font-display:block}`,
      `@font-face{font-family:"Bricolage Grotesque";src:url(${toDataUrl("font/ttf", bricolage)}) format("truetype");font-weight:200 800;font-style:normal;font-display:block}`,
    ].join("\n");
  });
}

export type BrandLogo = "horizontal-light" | "horizontal-dark" | "mark-light" | "mark-dark";

const LOGO_FILES: Record<BrandLogo, string> = {
  "horizontal-light": "logo-horizontal-light.svg",
  "horizontal-dark": "logo-horizontal-dark.svg",
  "mark-light": "logo-mark-light.svg",
  "mark-dark": "logo-mark-dark.svg",
};

/** A brand logo as an SVG data URL (for light paper documents use "horizontal-light"). */
export function brandLogoDataUrl(which: BrandLogo = "horizontal-light"): Promise<string> {
  return cached(`logo:${which}`, async () => toDataUrl("image/svg+xml", await readFile(path.join(PUBLIC, "brand", LOGO_FILES[which]))));
}

/** For tests. */
export function clearAssetCache() {
  cache.clear();
  fontFiles = null;
}
