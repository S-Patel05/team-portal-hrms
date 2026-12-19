/**
 * The shared static the portal font set (BUILD-CONTRACT §11, DOC-STYLE D3/D8, PDF-PIPELINE §6), built by
 * `scripts/make-print-fonts.py` into `src/modules/render/assets/fonts/`. Pure manifest (no fs) so DOCX and
 * tests can read it; bytes are loaded by `printFontFaceCss()` / `printFontFiles()` in `assets.ts`.
 *
 * Each file is a static instance with its own unique family name (DOCX applies emphasis by font name), and
 * the PDF @font-face rules map them onto the two CSS families the stylesheets use ("Geist" and
 * "Bricolage Grotesque") by discrete weight, so D3's roles resolve by weight alone:
 *   Geist 400 / 500 / 600; Bricolage 600 = H2 (wdth 95, opsz 24), 650 = H1 (wdth 92, opsz 48),
 *   700 = cover title (wdth 88, opsz 96).
 */

export interface PrintFont {
  file: string;
  /** Family the PDF stylesheets ask for. */
  cssFamily: "Geist" | "Bricolage Grotesque";
  /** Discrete weight this file answers for in CSS. */
  cssWeight: 400 | 500 | 600 | 650 | 700;
  /** Internal (unique) family name: what Word/LibreOffice match when the file is embedded in a DOCX. */
  docxFamily: string;
}

export const PRINT_FONTS: readonly PrintFont[] = [
  { file: "KW-Geist-Regular.ttf", cssFamily: "Geist", cssWeight: 400, docxFamily: "Geist" },
  { file: "KW-Geist-Medium.ttf", cssFamily: "Geist", cssWeight: 500, docxFamily: "Geist Medium" },
  { file: "KW-Geist-SemiBold.ttf", cssFamily: "Geist", cssWeight: 600, docxFamily: "Geist SemiBold" },
  { file: "KW-Bricolage-Heading.ttf", cssFamily: "Bricolage Grotesque", cssWeight: 600, docxFamily: "Bricolage Grotesque Heading" },
  { file: "KW-Bricolage-Display.ttf", cssFamily: "Bricolage Grotesque", cssWeight: 650, docxFamily: "Bricolage Grotesque Display" },
  { file: "KW-Bricolage-Cover.ttf", cssFamily: "Bricolage Grotesque", cssWeight: 700, docxFamily: "Bricolage Grotesque Cover" },
];

/** OFL 1.1 licence texts shipped next to the instances. */
export const PRINT_FONT_LICENSES = ["OFL-Geist.txt", "OFL-BricolageGrotesque.txt"] as const;
