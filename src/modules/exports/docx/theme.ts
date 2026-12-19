/**
 * the portal DOCX theme: page geometry, colours, fonts and type scale (DOC-03).
 * Pure constants. Units: DXA (twentieths of a point, 1440 per inch) for geometry,
 * half-points for font sizes (22 = 11 pt), eighths of a point for borders.
 */

export type PageSizeName = "letter" | "a4";

export const PAGE = {
  letter: { width: 12240, height: 15840 },
  a4: { width: 11906, height: 16838 },
} as const;

/** 1 inch margins all round; header/footer sit 0.5 in from the edge. */
export const MARGIN = { top: 1440, right: 1440, bottom: 1440, left: 1440, header: 708, footer: 708 } as const;

export function contentWidth(size: PageSizeName): number {
  return PAGE[size].width - MARGIN.left - MARGIN.right;
}

/** DXA → CSS pixels at 96 dpi (ImageRun transformation is in px). */
export const dxaToPx = (dxa: number) => Math.floor((dxa / 1440) * 96);

/**
 * Brand colours (hex without #), design v3 "Warm and clear" light tokens (DIRECTION-V3 §4, src/app/tokens.css). Orange is the single
 * accent: logo, draft mark, warning labels. Ratios on white: ink 16.5:1, muted 8.1:1, accentText 6.0:1.
 */
export const COLOR = {
  ink: "241E1A",
  graphite: "1F2937",
  muted: "564E48",
  orange: "C43E01",
  /** Subtle fill for table heads and callouts (v3 --raised; ink 14.8:1, muted 7.3:1 on it). */
  paper: "F5F2EE",
  paperTint: "F9FAFB",
  rule: "D4CEC8",
  white: "FFFFFF",
  /** Accent as TEXT on white (v3 --action-ink). */
  accentText: "B53700",
} as const;

/**
 * Font strategy.
 * - "safe" (default): Arial everywhere. Installed on every Windows and macOS machine, mapped to the
 *   metric-compatible Liberation Sans by LibreOffice, and in the page estimator's width tables, so
 *   TOC page numbers are exact. Brand character comes from the logo, colour and layout, not the face.
 * - "brand": Bricolage Grotesque (headings) + Geist (body), both OFL, EMBEDDED in the .docx. Word for
 *   Windows and Mac (16.17+) and LibreOffice honour embedded TrueType fonts; Google Docs, Pages and
 *   Word Online ignore them and substitute. The files are variable fonts, so Word draws the default
 *   instance and synthesises bold. Use only when the recipient is known to use desktop Word.
 */
export type FontMode = "safe" | "brand";

export interface FontPair {
  heading: string;
  body: string;
  mono: string;
}

export const FONTS: Record<FontMode, FontPair> = {
  safe: { heading: "Arial", body: "Arial", mono: "Courier New" },
  brand: { heading: "Bricolage Grotesque", body: "Geist", mono: "Courier New" },
};

/** Type scale in half-points. Body stays at 11 pt (docx skill: 11–12 pt, never shrink to fit). */
export const SIZE = {
  title: 60, // 30 pt cover title
  h1: 36, // 18 pt
  h2: 28, // 14 pt
  h3: 24, // 12 pt
  body: 22, // 11 pt
  table: 20, // 10 pt inside tables
  small: 18, // 9 pt captions, labels, header/footer
  eyebrow: 18,
} as const;

/** Line spacing 1.15 (240 = single). */
export const LINE = 276;

export const BORDER = {
  hair: { style: "single", size: 4, color: COLOR.rule },
  none: { style: "nil", size: 0, color: "auto" },
} as const;

/**
 * Callout tone → panel fill, border and label colour (DOC-STYLE-KIT B5 / D6: no coloured side bars).
 * note/info/warning: paper panel with a hairline box; warning's label is accent text (#B53700, 5.4:1 on the fill).
 * decision: white panel with a 1 pt ink box. The label is the callout's own leading bold sentence when it has
 * one ("Decision OQ-007."), otherwise the fallback label below.
 */
export const CALLOUT_TONE = {
  note: { fill: COLOR.paper, border: COLOR.rule, borderSize: 4, labelColor: COLOR.ink, label: "Note" },
  info: { fill: COLOR.paper, border: COLOR.rule, borderSize: 4, labelColor: COLOR.ink, label: "Implementation note" },
  warning: { fill: COLOR.paper, border: COLOR.rule, borderSize: 4, labelColor: COLOR.accentText, label: "Warning" },
  decision: { fill: COLOR.white, border: COLOR.ink, borderSize: 8, labelColor: COLOR.ink, label: "Decision" },
} as const;
